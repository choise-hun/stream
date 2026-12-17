// DAW Deck 컴패니언 서버 (맥에서 실행)
//   node server.js            -> 실제로 Studio Pro에 키 입력
//   DRY_RUN=1 node server.js  -> 키 입력 없이 로그만 (테스트용)
// 외부 패키지 없이 Node 내장 모듈만 사용합니다.
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile: nodeExecFile } = require("child_process");
const guard = require("./agent/http-guard");
const { createPairing } = require("./agent/pairing");
const { createRegistry, createQueue } = require("./agent/execution");
const { createInjector } = require("./agent/key-injector");
const { createKeyRunner } = require("./agent/adapters/studio-one");
const { createGitRunner, createGroupExecFile } = require("./agent/git-runner");
const { createAdapters } = require("./agent/adapters");
const { createProfileStore, UUID_RE } = require("./agent/profiles");
const { createPress, createUrlOpener } = require("./agent/press");

const { ApiError } = guard;
const COOKIE_NAME = "sds_device";
const COOKIE_ATTRS = "Path=/; HttpOnly; SameSite=Strict";
const BODY_LIMIT = 2e6;
const PAIR_BODY_LIMIT = 4096;
const MAX_WAITING = 20;

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png",
};

function createAgent(options = {}) {
  const root = __dirname;
  const publicDir = options.publicDir || path.join(root, "public");
  const dataDir = options.dataDir || path.join(root, "data");
  const mappingPath = options.mappingPath || process.env.MAPPING || path.join(root, "..", "out", "mapping.json");
  const vscodeBundleId = options.vscodeBundleId || process.env.SDS_VSCODE_BUNDLE_ID || "com.microsoft.VSCode";
  const dawBundleId = options.dawBundleId || process.env.DAW_BUNDLE_ID || "com.fender.studioapp"; // Studio Pro 8
  const dryRun = options.dryRun !== undefined ? !!options.dryRun : !!process.env.DRY_RUN;
  const dawProcess = options.dawProcess || process.env.DAW_PROCESS || undefined; // Windows: 대상 프로세스 이름(기본값 없음)
  const execFile = options.execFile || nodeExecFile;
  const now = options.now || Date.now;
  const networkInterfaces = options.networkInterfaces || os.networkInterfaces;
  const hostname = options.hostname || os.hostname;
  const log = options.log || console;
  const presetsDir = options.presetsDir || path.join(root, "presets");
  const layoutPath = path.join(dataDir, "layout.json");
  const bindingsPath = path.join(dataDir, "bindings", "studio-one.json");
  const reposPath = path.join(dataDir, "repos.json");
  const platform = options.platform || process.platform;
  const gitExecFile = options.gitExecFile || nodeExecFile;
  // config 폴더와 bash는 PC 설정(환경 변수)이다. API로 받지 않는다(C2-D10).
  const configDir = options.configDir || process.env.SDS_CONFIG_DIR || path.join(os.homedir(), "config");
  const bashPath = options.bashPath || process.env.SDS_BASH || (platform === "win32" ? "C:\Program Files\Git\bin\bash.exe" : "bash");

  function loadMapping() {
    try {
      return JSON.parse(fs.readFileSync(mappingPath, "utf8"));
    } catch (e) {
      log.error("mapping.json을 읽지 못했습니다:", mappingPath, e.message);
      return [];
    }
  }

  const registry = createRegistry({ loadMapping });
  // 잘못된 DAW_BUNDLE_ID·DAW_PROCESS는 여기서 예외로 시작을 막는다.
  const injector = createInjector({ platform: options.platform, execFile, spawn: options.spawn, dawBundleId, dawProcess, log });
  const vscodeInjector = createInjector({ platform, execFile, dawBundleId: vscodeBundleId, targetLabel: "VS Code", log });
  const keyQueue = createQueue({ maxWaiting: MAX_WAITING });
  const git = createGitRunner({ execFile: gitExecFile, execManaged: options.gitExecFile || createGroupExecFile(), queue: createQueue({ maxWaiting: MAX_WAITING }), now, uuid: options.uuid, log });
  const openUrl = options.openUrl || createUrlOpener({ execFile: options.openExecFile || nodeExecFile, platform });
  const pairing = createPairing({ dataDir, now, log });
  const runKey = createKeyRunner({ injector, keyQueue, dryRun, log });
  const runShortcut = createKeyRunner({ injector: vscodeInjector, keyQueue, dryRun, log });

  // PC의 OS별 키 파일. 없으면 {}, 읽을 수 없으면 null(mapping.json의 mac 키만 쓴다). 파일은 고치지 않는다.
  function loadBindings() {
    try {
      const file = JSON.parse(fs.readFileSync(bindingsPath, "utf8"));
      const b = file && file.bindings;
      if (b && typeof b === "object" && !Array.isArray(b)) return b;
      log.error("키 파일 모양이 올바르지 않습니다:", bindingsPath);
    } catch (e) {
      if (e.code === "ENOENT") return {};
      log.error("키 파일을 읽지 못했습니다:", bindingsPath, e.message);
    }
    return null;
  }

  // 저장소 목록(repos.json)은 사용자가 직접 고친다. 없으면 빈 목록, JSON이 아니면 STORAGE_CORRUPT.
  function loadRepos() {
    try {
      return JSON.parse(fs.readFileSync(reposPath, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return { repos: [] };
      if (e instanceof SyntaxError) throw new ApiError(500, "STORAGE_CORRUPT", "저장소 목록 파일을 읽을 수 없어요. 파일을 옮기거나 고친 뒤 다시 시도하세요.");
      throw e;
    }
  }

  const adapters = createAdapters({
    studioOne: { registry, loadBindings, injector, keyQueue, platform, dryRun, log, runKey },
    vscode: { git, loadRepos, configDir, bashPath, exists: fs.existsSync, platform, dryRun, runShortcut, now, log },
  });
  const store = createProfileStore({ dataDir, presetsDir, adapters, uuid: options.uuid, log });
  const press = createPress({ store, adapters, keyQueue, openUrl, random: options.random, now });

  // 콘솔에 보여 주는 주소와 Host 허용 목록은 같은 함수에서 만든다. 요청마다 다시 읽는다.
  function hostNames() {
    const ips = Object.values(networkInterfaces()).flat()
      .filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
    const mdns = hostname().replace(/\.local$/i, "") + ".local";
    return { ips, mdns, names: ["localhost", "[::1]", mdns.toLowerCase(), ...ips] };
  }

  function readLayout() {
    try {
      return fs.readFileSync(layoutPath, "utf8");
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
  }

  function send(res, code, body, type = "application/json; charset=utf-8", extra = {}) {
    if (res.headersSent) return;
    res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", ...extra });
    res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  }

  // kind: "v1"(새 API, code 포함) · "api"(기존 API) · "static"(text/plain)
  const kindOf = (target) => (/^\/api\/v1(?:[/?]|$)/.test(target) ? "v1" : /^\/api(?:[/?]|$)/.test(target) ? "api" : "static");

  function sendError(res, kind, err, extra) {
    if (kind === "static") return send(res, err.status, err.message, "text/plain; charset=utf-8", extra);
    const body = kind === "v1" ? { ok: false, error: err.message, code: err.code, ...err.extra } : { ok: false, error: err.message };
    return send(res, err.status, body, undefined, extra);
  }

  const cookieValue = (token) => `${COOKIE_NAME}=${token}; Max-Age=31536000; ${COOKIE_ATTRS}`;
  const clearCookie = `${COOKIE_NAME}=; Max-Age=0; ${COOKIE_ATTRS}`;

  async function handle(req, res) {
    let kind = kindOf(req.url || "");
    try {
      if (!guard.checkHost(req, hostNames().names)) {
        throw new ApiError(403, "ORIGIN_DENIED", "허용되지 않은 접속 주소입니다");
      }
      const target = req.url || "";
      if (!target.startsWith("/") || target.startsWith("//")) throw new ApiError(400, "INVALID_REQUEST", "잘못된 요청 URL");
      let url;
      try {
        url = new URL(target, "http://x");
      } catch (e) {
        if (!(e instanceof TypeError)) throw e;
        throw new ApiError(400, "INVALID_REQUEST", "잘못된 요청 URL");
      }
      kind = kindOf(url.pathname);

      if (kind === "static") {
        if (req.method !== "GET" && req.method !== "HEAD") throw new ApiError(404, "NOT_FOUND", "not found");
        const file = guard.resolveStatic(publicDir, url.pathname);
        if (!file) throw new ApiError(404, "NOT_FOUND", "not found");
        const body = fs.readFileSync(file);
        return send(res, 200, req.method === "HEAD" ? "" : body, MIME[path.extname(file)] || "application/octet-stream");
      }

      let segments;
      try {
        segments = decodeURIComponent(url.pathname).split("/");
      } catch {
        throw new ApiError(400, "INVALID_REQUEST", "잘못된 요청 URL");
      }
      const method = req.method;
      if (["POST", "PUT", "PATCH", "DELETE"].includes(method) && !guard.checkOrigin(req)) {
        throw new ApiError(403, "ORIGIN_DENIED", "허용되지 않은 요청 출처입니다");
      }

      const route = `${method} ${url.pathname}`;
      const isPublic = route === "GET /api/v1/status" || route === "POST /api/v1/pair";
      const token = guard.readCookie(req, COOKIE_NAME);
      const device = pairing.authenticate(token);
      if (!isPublic && !device) throw new ApiError(401, "NOT_PAIRED", "PC에 연결되지 않았습니다");

      const controller = new AbortController();
      res.on("close", () => {
        if (!res.writableFinished) controller.abort();
      });

      // ----- 새 API -----
      if (route === "GET /api/v1/status") return send(res, 200, { ok: true, paired: !!device, apiVersion: 1 });
      if (route === "POST /api/v1/pair") {
        const body = await guard.readJson(req, PAIR_BODY_LIMIT);
        const result = pairing.pair({ code: body.code, deviceName: body.deviceName, currentToken: token });
        return send(res, 200, { ok: true, deviceId: result.deviceId }, undefined, { "Set-Cookie": cookieValue(result.token) });
      }
      if (route === "POST /api/v1/pairing-codes") {
        if (!guard.isLoopbackAddress(req.socket.remoteAddress)) {
          throw new ApiError(403, "LOCAL_ONLY", "연결 코드는 PC에서 localhost 주소로 열어 받으세요");
        }
        return send(res, 201, { ok: true, ...pairing.issueCode() });
      }
      if (route === "GET /api/v1/devices") return send(res, 200, { ok: true, devices: pairing.list(device.id) });
      if (method === "DELETE" && segments.length === 5 && segments[1] === "api" && segments[2] === "v1" && segments[3] === "devices") {
        pairing.remove(segments[4]);
        return send(res, 200, { ok: true }, undefined, segments[4] === device.id ? { "Set-Cookie": clearCookie } : {});
      }

      const seg = segments.slice(3); // /api/v1/<seg...>
      const profileId = seg[0] === "profiles" ? seg[1] : undefined;
      const isDevicesPath = seg.length === 4 && seg[2] === "layouts";
      if (route === "GET /api/v1/commands") {
        const adapterId = url.searchParams.get("adapter");
        if (!adapters.ids.includes(adapterId)) throw new ApiError(400, "INVALID_REQUEST", "adapter가 올바르지 않습니다");
        return send(res, 200, { ok: true, commands: adapters.get(adapterId).commands() });
      }
      if (route === "GET /api/v1/repos") {
        return send(res, 200, { ok: true, repos: adapters.get("vscode").repos().map(({ repoId, name }) => ({ repoId, name })) });
      }
      if (seg[0] === "runs" && seg.length === 2 && method === "GET") {
        const run = UUID_RE.test(seg[1]) ? git.get(seg[1]) : null;
        if (!run) throw new ApiError(404, "NOT_FOUND", "없는 실행입니다");
        return send(res, 200, { ok: true, run });
      }
      if (route === "GET /api/v1/presets") return send(res, 200, { ok: true, presets: store.presets() });
      if (route === "GET /api/v1/profiles") return send(res, 200, { ok: true, profiles: store.list() });
      if (route === "POST /api/v1/profiles") {
        const body = await guard.readJson(req, BODY_LIMIT);
        return send(res, 201, { ok: true, profile: store.create({ presetId: body.presetId, name: body.name }) });
      }
      if (route === "POST /api/v1/profiles/import") {
        return send(res, 201, { ok: true, profile: store.import(await guard.readJson(req, BODY_LIMIT)) });
      }
      if (seg[0] === "profiles" && seg.length === 2 && method === "GET") return send(res, 200, { ok: true, profile: store.get(profileId) });
      if (seg[0] === "profiles" && seg.length === 2 && method === "PATCH") {
        const body = await guard.readJson(req, BODY_LIMIT);
        return send(res, 200, { ok: true, profile: store.rename(profileId, body.name) });
      }
      if (seg[0] === "profiles" && seg.length === 2 && method === "DELETE") {
        store.remove(profileId);
        return send(res, 200, { ok: true });
      }
      if (seg[0] === "profiles" && seg.length === 3 && seg[2] === "export" && method === "GET") return send(res, 200, store.export(profileId));
      if (seg[0] === "profiles" && isDevicesPath && method === "PUT") {
        const body = await guard.readJson(req, BODY_LIMIT);
        return send(res, 200, { ok: true, revision: store.saveLayout(profileId, seg[3], body.baseRevision, body.layout) });
      }
      if (route === "POST /api/v1/press") {
        const body = await guard.readJson(req, BODY_LIMIT);
        const result = await press({ ...body, deviceId: device.id, signal: controller.signal });
        return send(res, result.status, result.body);
      }

      // ----- 기존 API -----
      if (route === "GET /api/plugins") return send(res, 200, loadMapping());
      if (route === "GET /api/layout") return send(res, 200, readLayout());
      if (route === "PUT /api/layout") {
        const patch = await guard.readJson(req, BODY_LIMIT, { emptyAs: {} });
        const devices = Object.keys(patch);
        const [kindOfDevice] = devices;
        const layout = patch[kindOfDevice];
        if (devices.length !== 1 || !["phone", "tablet"].includes(kindOfDevice) ||
            !Number.isFinite(layout?.cols) || !Number.isFinite(layout?.rows) ||
            !Array.isArray(layout?.pages) || !layout.pages.length ||
            !layout.pages.every((page) => Array.isArray(page?.slots))) {
          throw new ApiError(400, "INVALID_REQUEST", "기기 한 종류의 올바른 배치를 보내세요");
        }
        // 본문을 받은 후 읽기·병합·교체를 동기 수행해 다른 요청이 중간에 끼어들지 않는다.
        const saved = JSON.parse(readLayout()) || {};
        const layouts = saved.pages ? {} : saved; // 이전 단일 배치는 처음 저장한 기기가 승계한다.
        layouts[kindOfDevice] = layout;
        fs.mkdirSync(dataDir, { recursive: true });
        const pending = layoutPath + ".tmp";
        fs.writeFileSync(pending, JSON.stringify(layouts, null, 1));
        fs.renameSync(pending, layoutPath);
        return send(res, 200, { ok: true });
      }
      if (route === "POST /api/press") {
        const { key } = await guard.readJson(req, BODY_LIMIT, { emptyAs: {} });
        // mapping.json에 있는 키만 허용
        const item = registry.findByKey(key);
        if (!item) throw new ApiError(400, "INVALID_REQUEST", "매핑에 없는 키");
        const t = now();
        await runKey(key, controller.signal);
        log.log(`▶ ${item.name} (${key}) ${now() - t}ms`);
        return send(res, 200, { ok: true });
      }
      throw new ApiError(404, "NOT_FOUND", "없는 경로입니다");
    } catch (e) {
      // 중복 누르기가 공유한 실행의 취소는 연결이 살아 있으면 일반 오류 응답으로 처리한다.
      if (e.name === "AbortError" && res.destroyed) return;
      if (e instanceof ApiError) {
        // 본문 상한 초과는 응답 뒤 연결을 닫는다. 남은 본문은 버린다.
        if (e.status === 413) {
          sendError(res, kind, e, { Connection: "close" });
          req.resume();
          return;
        }
        return sendError(res, kind, e);
      }
      log.error(e);
      // 새 API와 연결 전 요청에는 내부 메시지를 보내지 않는다. 기존 API는 기존 메시지를 유지한다.
      return sendError(res, kind, new ApiError(500, "INTERNAL", kind === "api" ? e.message : "서버 내부 오류"));
    }
  }

  const server = http.createServer(handle);
  server.on("close", () => {
    injector.close();
    vscodeInjector.close();
    git.close();
  });

  function issueStartupCode() {
    return pairing.issueCode();
  }

  function describe(port) {
    const { ips, mdns } = hostNames();
    return { addresses: [`http://${mdns}:${port}/`, ...ips.map((ip) => `http://${ip}:${port}/`)] };
  }

  return { server, issueStartupCode, describe, pairing, mappingPath, loadMapping, stopJobs: git.close };
}

module.exports = { createAgent };

if (require.main === module) {
  const STOP_LIMIT_MS = 3000;
  const PORT = Number(process.env.PORT || 8420);
  const dataDir = process.env.SDS_DATA_DIR || path.join(__dirname, "data");
  const agent = createAgent({ dataDir });
  // Mac 앱의 서버 재시작·새 코드 발급·종료는 SIGTERM을 보낸다. AI는 별도 프로세스 그룹이라 여기서 멈춰야 남지 않는다.
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    agent.server.close();
    setTimeout(() => process.exit(), STOP_LIMIT_MS);
    agent.stopJobs().finally(() => process.exit());
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(signal, stop);
  agent.server.listen(PORT, "0.0.0.0", () => {
    console.log(`DAW Deck 실행 중${process.env.DRY_RUN ? " (DRY_RUN: 키 입력 안 함)" : ""}`);
    console.log(`  플러그인 ${agent.loadMapping().length}개 로드 (${agent.mappingPath})`);
    if (agent.pairing.corrupt) {
      console.log(`  기기 파일(${path.join(dataDir, "devices.json")})을 읽을 수 없어 연결할 수 없습니다. 파일을 옮긴 뒤 다시 켜세요.`);
    } else {
      const { code } = agent.issueStartupCode();
      console.log(`  연결 코드: ${code} (2분 동안 한 번만 사용)`);
    }
    console.log(`  폰/아이패드에서 접속:`);
    agent.describe(PORT).addresses.forEach((a) => console.log(`    ${a}`));
  });
}
