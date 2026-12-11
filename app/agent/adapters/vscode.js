"use strict";
// VS Code 어댑터: 등록된 Git 명령 두 개(원격 기준 최신화, config 변경 원격 저장). 명령 목록은 코드에 고정돼 있다.
// Git 실행은 주입받은 git(git-runner)만 쓴다. key-injector·다른 어댑터를 가져오지 않는다(H-ARCH-09).
const crypto = require("crypto");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("path");
const { ApiError } = require("../http-guard");
const { StepError } = require("../git-runner");

const SYNC = "vscode.sync-remote";
const SAVE = "vscode.save-config";
const REPO_RE = /^[a-z0-9-]{1,32}$/;
const SECRET_RE = [/^\.env$/i, /^\.env\..+$/i, /\.pem$/i, /\.key$/i, /^credentials.*\.json$/i, /^settings\.local\.json$/i];
const CONFIRM_MS = 60000;
const OS_NAME = { win32: "win", darwin: "mac" };

const unavailable = (why) => new ApiError(409, "COMMAND_UNAVAILABLE", why);

// git status --porcelain=v1 -z: 항목은 "XY 경로\0"이고, 이름 바꾸기·복사(R·C)는 뒤에 원래 경로가 한 칸 더 온다("to\0from\0").
function readStatusPaths(out) {
  const parts = out.split("\0");
  const files = [];
  const untracked = [];
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    files.push(entry.slice(3));
    if (entry.startsWith("?? ")) untracked.push(entry.slice(3));
    if (entry[0] === "R" || entry[0] === "C" || entry[1] === "R" || entry[1] === "C") {
      i++;
      if (parts[i]) files.push(parts[i]);
    }
  }
  return { files: [...new Set(files)], untracked };
}

const parseStatus = (out) => readStatusPaths(out).files;
const literalPath = (file) => `:(literal)${file}`;

const isSecret = (file) => SECRET_RE.some((re) => re.test(path.posix.basename(file.replace(/\\/g, "/"))));

async function captureFile(root, file, snapshot, replacedByDirectory = false) {
  const source = path.join(root, file);
  let stat, contents;
  try {
    const parent = await fs.realpath(path.dirname(source));
    const relative = path.relative(root, parent);
    if (relative.split(path.sep)[0] === ".." || path.isAbsolute(relative)) throw new StepError("변경 파일이 config 폴더 밖에 있어요");
    stat = await fs.lstat(source);
    if (stat.isDirectory() && replacedByDirectory) return null;
    if (!stat.isFile() && !stat.isSymbolicLink()) throw new StepError("저장할 수 없는 종류의 파일이 있어요");
    contents = stat.isSymbolicLink() ? await fs.readlink(source, { encoding: "buffer" }) : await fs.readFile(source);
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return null;
    if (e instanceof StepError) throw e;
    throw new StepError("변경 파일을 읽지 못했어요");
  }
  if (snapshot) {
    const dest = path.join(snapshot, file);
    await fs.mkdir(path.dirname(dest), { recursive: true });
    if (stat.isSymbolicLink()) await fs.symlink(contents, dest);
    else await fs.writeFile(dest, contents, { mode: 0o600 | (stat.mode & 0o111) });
  }
  return [stat.isSymbolicLink() ? "link" : stat.mode & 0o111, crypto.createHash("sha256").update(contents).digest("hex")];
}

function createVscodeAdapter({ git, loadRepos, configDir, bashPath, exists = () => true, isWorkTree = git.isWorkTree, platform = process.platform, now = Date.now, randomToken = () => crypto.randomBytes(32).toString("hex"), log = console }) {
  const tokens = new Map(); // token -> { deviceId, scope, digest, expiresAt }

  // 같은 repoId가 둘 이상이면 모두 뺀다. 절대 경로가 아닌 항목도 뺀다. 파일이 JSON이 아니면 loadRepos가 STORAGE_CORRUPT를 던진다.
  function repos() {
    const raw = loadRepos();
    const list = Array.isArray(raw && raw.repos) ? raw.repos : [];
    const count = new Map();
    for (const r of list) if (r && typeof r.repoId === "string") count.set(r.repoId, (count.get(r.repoId) || 0) + 1);
    const out = [];
    for (const r of list) {
      if (!r || typeof r !== "object" || typeof r.repoId !== "string" || !REPO_RE.test(r.repoId)) continue;
      if (count.get(r.repoId) > 1) {
        log.error("repos.json: repoId가 겹쳐 모두 뺍니다:", r.repoId);
        continue;
      }
      if (typeof r.path !== "string" || !path.isAbsolute(r.path)) {
        log.error("repos.json: 절대 경로가 아니라 뺍니다:", r.repoId);
        continue;
      }
      if (!isWorkTree(r.path)) continue;
      out.push({ repoId: r.repoId, name: typeof r.name === "string" && r.name ? r.name : r.repoId, path: r.path });
    }
    return out;
  }

  const configReady = () => !!configDir && exists(configDir);
  const bashReady = () => !!bashPath && (bashPath === "bash" || exists(bashPath));
  const safeRepos = () => {
    try {
      return repos();
    } catch {
      return [];
    }
  };

  // ---------- 명령 목록 ----------
  function commands() {
    return [
      { cid: SYNC, adapter: "vscode", name: "원격 기준으로 최신화", vendor: "", format: "", available: configReady() && bashReady() && safeRepos().length > 0, needsConfirm: false, needsRepo: true },
      { cid: SAVE, adapter: "vscode", name: "config 변경 원격 저장", vendor: "", format: "", available: configReady(), needsConfirm: true, needsRepo: false },
    ];
  }

  const keyOf = (cid, repoId) => `${cid}|${repoId || ""}`;
  const guardRunning = (key) => {
    if (git.isActive(key)) throw new ApiError(409, "ALREADY_RUNNING", "같은 작업이 이미 실행 중이에요");
  };
  const run = (cwd, args, label) => git.exec("git", args, { cwd, label });
  const stepFail = (msg) => { throw new StepError(msg); };
  // 실패를 고정 안내로 바꾼다. 시간 초과는 코드(EXECUTION_TIMEOUT)를 잃지 않게 그대로 둔다.
  const orFail = (msg) => (e) => {
    if (e instanceof StepError && e.code === "EXECUTION_TIMEOUT") throw e;
    return stepFail(msg);
  };

  // ---------- 원격 기준 최신화 ----------
  function sync(repoId) {
    if (typeof repoId !== "string") throw unavailable("버튼에서 저장소를 먼저 고르세요");
    const repo = safeRepos().find((r) => r.repoId === repoId);
    if (!repo) throw unavailable("이 PC에 등록되지 않은 저장소예요");
    if (!configReady() || !bashReady()) throw unavailable("이 PC에서 config 폴더나 bash를 찾지 못했어요");
    const key = keyOf(SYNC, repoId);
    guardRunning(key);
    const attempt = async (setStep, step, message, fn, failMessage) => {
      setStep(step, message);
      try {
        await fn();
      } catch (e) {
        if (e instanceof StepError && e.code === "GIT_FAILED") throw new StepError(failMessage);
        throw e;
      }
    };
    return git.start(key, async (setStep) => {
      await attempt(setStep, 1, "브랜치 확인 중", async () => {
        if (!isWorkTree(repo.path)) stepFail("등록한 Git 작업 트리를 찾지 못했어요");
        await run(repo.path, ["symbolic-ref", "-q", "HEAD"]).catch(orFail("브랜치가 아니에요(분리된 HEAD)"));
        await run(repo.path, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"]).catch(orFail("추적 브랜치가 없어요"));
      }, "브랜치를 확인하지 못했어요");
      await attempt(setStep, 2, "원격에서 가져와 합치는 중", async () => {
        await run(repo.path, ["fetch"]);
        await run(repo.path, ["merge", "--ff-only", "@{u}"]).catch(orFail("그대로 합칠 수 없어요(로컬 커밋이나 겹치는 변경). 직접 정리하세요"));
      }, "가져오지 못했어요");
      await attempt(setStep, 3, "config 최신화 중", () => run(configDir, ["pull", "--ff-only"]),
        "config를 그대로 합칠 수 없어요. 직접 정리하세요");
      await attempt(setStep, 4, "규칙 파일 동기화 중", () => git.exec(bashPath, [path.join(configDir, "setup.sh"), repo.path], { cwd: configDir, label: "setup.sh" }),
        "setup.sh가 실패했어요");
      setStep(4, "최신화 완료");
    });
  }

  // ---------- config 변경 원격 저장 ----------
  const gitCount = async (range) => {
    const { stdout } = await run(configDir, ["rev-list", "--count", range]).catch(orFail("추적 브랜치가 없어요"));
    const count = Number(stdout.trim());
    if (!/^\d+$/.test(stdout.trim()) || !Number.isSafeInteger(count)) stepFail("커밋 수를 확인하지 못했어요");
    return count;
  };

  async function readRefs() {
    const branch = (await run(configDir, ["symbolic-ref", "-q", "HEAD"]).catch(orFail("브랜치가 아니에요(분리된 HEAD)"))).stdout.trim();
    const [head, upstream] = (await run(configDir, ["rev-parse", "HEAD", "@{u}"]).catch(orFail("추적 브랜치가 없어요"))).stdout.trim().split("\n");
    const [remote, upstreamRef] = (await run(configDir, ["for-each-ref", "--format=%(upstream:remotename)%00%(upstream:remoteref)", branch])).stdout.trim().split("\0");
    if (!head || !upstream || !remote || !upstreamRef) stepFail("추적 브랜치를 확인하지 못했어요");
    return { branch, head, upstream, remote, upstreamRef };
  }

  // 실행 직전에는 해시에 쓰는 바이트를 임시 작업 트리에도 담는다. Git은 그 사본만 읽는다.
  async function readState(snapshot, confirmedFiles) {
    const { files, untracked } = readStatusPaths((await run(configDir, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], "status")).stdout);
    const ahead = await gitCount("@{u}..HEAD");
    const selected = new Set(confirmedFiles || files);
    if (!selected.size && ahead === 0) return { files, ahead };
    const secret = [...selected].find(isSecret);
    if (secret) throw unavailable(`비밀값일 수 있는 파일이 있어 멈췄어요: ${secret}`);
    const refs = await readRefs();
    const root = await fs.realpath(configDir).catch(() => stepFail("config 폴더를 읽지 못했어요"));
    const currentFiles = new Set(files);
    const newFiles = new Set(untracked);
    const attributeFiles = new Set();
    const entries = [];
    for (const file of [...selected].sort()) {
      if (!currentFiles.has(file)) continue;
      if (path.isAbsolute(file) || file.split("/").includes("..")) stepFail("변경 파일 경로를 확인하지 못했어요");
      const replacedByDirectory = files.some((other) => other.startsWith(file + "/"));
      entries.push([file, newFiles.has(file), await captureFile(root, file, snapshot, replacedByDirectory)]);
      // Git은 각 디렉터리의 attributes를 이용해 커밋할 데이터를 변환한다.
      for (let dir = path.posix.dirname(file); ; dir = path.posix.dirname(dir)) {
        attributeFiles.add(path.posix.join(dir, ".gitattributes"));
        if (dir === ".") break;
      }
    }
    const attributes = [];
    for (const file of [...attributeFiles].sort()) {
      if (selected.has(file)) continue;
      attributes.push([file, await captureFile(root, file, snapshot)]);
    }
    const digest = crypto.createHash("sha256").update(JSON.stringify({ refs, ahead, entries, attributes })).digest("hex");
    return { files, untracked, ahead, refs, digest };
  }

  async function save(ctx) {
    if (ctx.repoId !== null && ctx.repoId !== undefined) throw new ApiError(400, "INVALID_ACTION", "이 명령은 저장소를 고르지 않아요");
    if (!configReady()) throw unavailable("이 PC에서 config 폴더를 찾지 못했어요");
    const key = keyOf(SAVE, null);
    guardRunning(key);
    const given = typeof ctx.confirmToken === "string" ? tokens.get(ctx.confirmToken) : undefined;
    if (given) tokens.delete(ctx.confirmToken); // 같은 토큰으로 상태를 두 번 조회하지 않는다.
    let state;
    try {
      state = await git.inQueue(() => readState());
    } catch (e) {
      if (e instanceof StepError && e.code === "EXECUTION_TIMEOUT") throw new ApiError(504, e.code, e.message);
      if (e instanceof StepError) throw unavailable(e.message);
      throw e;
    }
    const { files, ahead, digest, refs } = state;
    if (!files.length && ahead === 0) return { kind: "run", runId: git.finished("succeeded", "저장할 변경 없음") };

    const scope = `${ctx.deviceId}|${ctx.profileId}|${ctx.buttonId}`;
    const t = now();
    for (const [tok, v] of tokens) if (v.expiresAt <= t) tokens.delete(tok);
    if (!given || given.expiresAt <= t || given.scope !== scope || given.digest !== digest) {
      const token = randomToken();
      const expiresAt = t + CONFIRM_MS;
      tokens.set(token, { scope, digest, expiresAt });
      const what = files.length ? `파일 ${files.length}개` : "";
      const pushOnly = ahead ? `push하지 않은 커밋 ${ahead}개` : "";
      throw new ApiError(409, "CONFIRM_REQUIRED", `${[what, pushOnly].filter(Boolean).join("와 ")}를 원격에 저장할까요?`, {
        confirm: { token, files, expiresAt: new Date(expiresAt).toISOString() },
      });
    }

    const target = OS_NAME[platform] || "linux";
    return {
      kind: "run",
      runId: git.start(key, async (setStep) => {
        setStep(1, "원격 확인 중");
        await run(configDir, ["fetch", "--", refs.remote]).catch(orFail("원격에 연결하지 못했어요"));
        const behind = await gitCount("HEAD..@{u}");
        if (behind > 0) stepFail("원격에 새 커밋이 있어요. 먼저 최신화하세요");
        const changed = () => new StepError("확인한 변경이 달라졌어요. 버튼을 다시 눌러 확인하세요", "CONFIRM_REQUIRED");
        const snapshot = files.length ? await fs.mkdtemp(path.join(os.tmpdir(), "sds-config-")) : null;
        let commit = refs.head;
        try {
          const current = await readState(snapshot, files);
          if (current.digest !== digest) throw changed();
          if (snapshot) {
            const workTree = `--work-tree=${snapshot}`;
            setStep(2, "변경 파일 담는 중");
            const untracked = current.untracked.filter((file) => files.includes(file));
            if (untracked.length) {
              if (JSON.stringify(await readRefs()) !== JSON.stringify(refs)) throw changed();
              await run(configDir, [workTree, "add", "--intent-to-add", "--", ...untracked.map(literalPath)]);
            }
            const beforeCommit = await readRefs();
            if (JSON.stringify(beforeCommit) !== JSON.stringify(refs)) throw changed();
            setStep(3, "커밋 중");
            await run(configDir, [workTree, "commit", "--only", "-m", `chore(config): 변경 저장 (${target})`, "--", ...files.map(literalPath)]);
            const [saved, parent] = (await run(configDir, ["rev-parse", "HEAD", "HEAD^"])).stdout.trim().split("\n");
            if (!saved || parent !== refs.head || (await readRefs()).branch !== refs.branch) throw changed();
            commit = saved;
          }
        } finally {
          if (snapshot) await fs.rm(snapshot, { recursive: true, force: true });
        }
        setStep(4, "원격에 올리는 중");
        await run(configDir, ["push", "--", refs.remote, `${commit}:${refs.upstreamRef}`]).catch(orFail("PC에는 저장됨, 원격에는 실패했어요. 다시 누르면 다시 올려요"));
        setStep(4, "원격 저장 완료");
      }),
    };
  }

  return {
    id: "vscode",
    commands,
    repos,
    async execute(cid, ctx = {}) {
      if (cid === SYNC) return { kind: "run", runId: sync(ctx.repoId === undefined ? null : ctx.repoId) };
      if (cid === SAVE) return save(ctx);
      throw unavailable("이 PC에 없는 명령입니다");
    },
  };
}

module.exports = { createVscodeAdapter, parseStatus, isSecret };
