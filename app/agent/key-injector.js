"use strict";
// OS 키 주입(명세 V1-C1b §3). macOS는 osascript 1회 호출, Windows는 상주 PowerShell 도우미.
// 이 모듈은 DAW 이름만 받고 DAW별 로직을 갖지 않는다. 키는 다시 보내지 않는다(성공 여부를 알 수 없어서).
const path = require("path");
const { spawn: nodeSpawn } = require("child_process");
const { ApiError } = require("./http-guard");
const {
  WIN_VK, WIN_MODIFIERS, validBundleId, normalizeProcessName, parseCombo, keyScript, MAC_OSA_ARGS,
} = require("./execution");

const EXEC_TIMEOUT_MS = 5000;
const READY_TIMEOUT_MS = 10000;
const STDERR_KEEP = 2048;

const MSG = {
  TARGET_NOT_FOREGROUND: "DAW가 꺼져 있거나 앞으로 오지 않았어요. DAW를 켜고 다시 누르세요.",
  EXECUTION_TIMEOUT: "키 입력이 5초 안에 끝나지 않았어요. 입력이 전달됐는지 확인하고 필요하면 다시 누르세요.",
  INPUT_MAC: "키를 보내지 못했어요. 시스템 설정 > 개인정보 보호 > 접근성에서 이 에이전트를 실행한 앱(터미널 등)을 허용하세요.",
  INPUT_MAC_OTHER: "키를 보내지 못했어요. 접근성·자동화 권한과 osascript 동작을 확인하세요.",
  INPUT_WIN: "키를 보내지 못했어요. DAW를 관리자 권한 없이 실행했는지, PowerShell 실행이 허용돼 있는지 확인하세요.",
  MODIFIER_HELD: "Shift, Ctrl, Alt, Windows 키에서 손을 떼고 다시 누르세요.",
};
const fail = (code, message) => new ApiError(code === "EXECUTION_TIMEOUT" ? 504 : 502, code, message);

function createInjector(options = {}) {
  const platform = options.platform || process.platform;
  const execFile = options.execFile;
  const spawn = options.spawn || nodeSpawn;
  const log = options.log || console;
  const execTimeout = options.execTimeoutMs || EXEC_TIMEOUT_MS;
  const readyTimeout = options.readyTimeoutMs || READY_TIMEOUT_MS;
  const helperPath = options.helperPath || path.join(__dirname, "win-input.ps1");
  const dawBundleId = options.dawBundleId;
  const targetLabel = options.targetLabel || "DAW";
  const macTargetError = targetLabel === "DAW" ? MSG.TARGET_NOT_FOREGROUND
    : `대상 앱(${targetLabel})이 꺼져 있거나 앞으로 오지 않았어요. 앱을 켜고 다시 누르세요.`;
  const dawProcess = options.dawProcess ? normalizeProcessName(options.dawProcess) : null;
  if (dawBundleId !== undefined && !validBundleId(dawBundleId)) {
    throw new Error("DAW_BUNDLE_ID 형식이 올바르지 않습니다(영문·숫자·하이픈을 점으로 이은 형태, 128자 이하)");
  }
  if (options.dawProcess && !dawProcess) {
    throw new Error("DAW_PROCESS 형식이 올바르지 않습니다(영문·숫자·공백·점·밑줄·하이픈, 64자 이하)");
  }

  const unavailable = (why) => new ApiError(409, "COMMAND_UNAVAILABLE", why);

  // 실행 전에 조합을 검사한다. 허용되지 않으면 ApiError를 던진다(대기열에 넣지 않는다).
  function parse(combo) {
    if (platform === "darwin") {
      if (!keyScript(combo, dawBundleId)) throw unavailable("이 PC(macOS)에서 쓸 수 없는 키입니다");
      return null;
    }
    if (platform === "win32") {
      const parsed = parseCombo(WIN_VK, WIN_MODIFIERS, combo);
      if (!parsed) throw unavailable("이 PC(Windows)에서 쓸 수 없는 키입니다");
      if (!dawProcess) throw unavailable("DAW 프로세스 이름이 설정돼 있지 않아요(DAW_PROCESS)");
      return parsed;
    }
    throw unavailable("이 운영체제는 키 입력을 지원하지 않아요");
  }

  // ---------- macOS ----------
  function pressMac(combo) {
    const args = [...MAC_OSA_ARGS, ...keyScript(combo, dawBundleId).flatMap((l) => ["-e", l])];
    return new Promise((resolve, reject) => {
      execFile("osascript", args, { timeout: execTimeout }, (err, _o, stderr) => {
        if (!err) return resolve();
        const text = String(stderr || err.message || "");
        if (err.killed) return reject(fail("EXECUTION_TIMEOUT", MSG.EXECUTION_TIMEOUT));
        if (text.includes("TARGET_NOT_FOREGROUND")) return reject(fail("TARGET_NOT_FOREGROUND", macTargetError));
        log.error("osascript 실패:", text.trim());
        // 1002: 접근성(키스트로크 전송) 권한 없음. 그 밖의 실패는 권한 문제로 단정하지 않는다.
        if (text.includes("(1002)")) return reject(fail("INPUT_FAILED", MSG.INPUT_MAC));
        return reject(fail("INPUT_FAILED", MSG.INPUT_MAC_OTHER));
      });
    });
  }

  // ---------- Windows ----------
  let helper = null; // { child, ready: Promise, exited, stderr, pending }
  let nextId = 1;

  function dropHelper(h) {
    if (helper === h) helper = null;
  }

  function startHelper() {
    const h = { child: null, exited: false, stderr: "", pending: null, buf: "" };
    h.ready = new Promise((resolve, reject) => {
      let timer = null;
      const settle = (fn, v) => { clearTimeout(timer); fn(v); };
      h.onReady = () => settle(resolve);
      h.onDead = () => settle(reject, fail("INPUT_FAILED", MSG.INPUT_WIN));
      timer = setTimeout(() => {
        log.error("PowerShell 도우미가 준비되지 않았습니다");
        killHelper(h);
        settle(reject, fail("INPUT_FAILED", MSG.INPUT_WIN));
      }, readyTimeout);
    });
    h.ready.catch(() => {}); // 처리되지 않은 거절 방지. 호출한 쪽이 따로 받는다.
    let child;
    try {
      child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-File", helperPath], {
        windowsHide: true,
        stdio: "pipe",
      });
    } catch (e) {
      log.error("PowerShell 도우미를 시작하지 못했습니다:", e.message);
      h.exited = true;
      h.onDead();
      return h;
    }
    h.child = child;
    const onExit = () => {
      if (h.exited) return;
      h.exited = true;
      dropHelper(h);
      h.onDead();
      if (h.pending) h.pending.reject(fail("INPUT_FAILED", MSG.INPUT_WIN));
    };
    child.on("exit", onExit);
    child.on("error", (e) => { log.error("PowerShell 도우미 오류:", e.message); onExit(); });
    child.stdin.on("error", () => {}); // 끊어진 파이프는 exit에서 처리한다
    child.stderr?.setEncoding?.("utf8");
    child.stderr?.on("data", (d) => { h.stderr = (h.stderr + d).slice(-STDERR_KEEP); });
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (d) => {
      h.buf += d;
      let i;
      while ((i = h.buf.indexOf("\n")) >= 0) {
        const line = h.buf.slice(0, i).trim();
        h.buf = h.buf.slice(i + 1);
        let msg;
        try { msg = JSON.parse(line); } catch (e) { continue; }
        if (!msg || typeof msg !== "object") continue;
        if (msg.ready === true) h.onReady();
        else if (h.pending && msg.id === h.pending.id) h.pending.resolve(msg);
      }
    });
    return h;
  }

  function killHelper(h) {
    if (!h || h.exited) return;
    h.exited = true;
    dropHelper(h);
    try { h.child.kill(); } catch (e) { /* 이미 끝남 */ }
    h.onDead();
  }

  async function pressWin(parsed) {
    if (!helper || helper.exited) helper = startHelper();
    const h = helper;
    try {
      await h.ready;
    } catch (e) {
      if (h.stderr) log.error("PowerShell 도우미 표준 오류:", h.stderr.trim());
      throw e;
    }
    if (h.exited) throw fail("INPUT_FAILED", MSG.INPUT_WIN);
    const id = nextId++;
    const line = JSON.stringify({ id, target: dawProcess, mods: parsed.mods, key: parsed.key }) + "\n";
    const reply = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        h.pending = null;
        killHelper(h); // 시간이 지난 응답은 버린다. 다음 요청에서 새로 시작한다
        reject(fail("EXECUTION_TIMEOUT", MSG.EXECUTION_TIMEOUT));
      }, execTimeout);
      h.pending = {
        id,
        resolve: (m) => { clearTimeout(timer); h.pending = null; resolve(m); },
        reject: (e) => { clearTimeout(timer); h.pending = null; reject(e); },
      };
      try { h.child.stdin.write(line); } catch (e) { h.pending.reject(fail("INPUT_FAILED", MSG.INPUT_WIN)); }
    });
    if (reply.ok === true) return;
    if (reply.detail) log.error("키 입력 실패:", String(reply.detail).slice(0, 200));
    if (reply.code === "TARGET_NOT_FOREGROUND") throw fail("TARGET_NOT_FOREGROUND", MSG.TARGET_NOT_FOREGROUND);
    if (reply.code === "INPUT_FAILED" && reply.detail === "modifier held") throw fail("INPUT_FAILED", MSG.MODIFIER_HELD);
    throw fail("INPUT_FAILED", MSG.INPUT_WIN);
  }

  return {
    check: parse,
    async press(combo) {
      const parsed = parse(combo);
      return platform === "darwin" ? pressMac(combo) : pressWin(parsed);
    },
    close() {
      const h = helper;
      if (!h || h.exited) return;
      helper = null;
      try { h.child.stdin.end(); } catch (e) { /* 이미 닫힘 */ }
      const t = setTimeout(() => killHelper(h), 1000);
      t.unref?.();
      h.child.once?.("exit", () => clearTimeout(t));
    },
  };
}

module.exports = { createInjector, EXEC_TIMEOUT_MS, READY_TIMEOUT_MS };
