// DAW Deck 컴패니언 서버 (맥에서 실행)
//   node server.js            -> 실제로 Studio Pro에 키 입력
//   DRY_RUN=1 node server.js  -> 키 입력 없이 로그만 (테스트용)
// 외부 패키지 없이 Node 내장 모듈만 사용합니다.
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");

const PORT = Number(process.env.PORT || 8420);
const DRY_RUN = !!process.env.DRY_RUN;
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const DATA = path.join(ROOT, "data");
const MAPPING = process.env.MAPPING || path.join(ROOT, "..", "out", "mapping.json");
const LAYOUT = path.join(DATA, "layout.json");
const DAW_BUNDLE_ID = process.env.DAW_BUNDLE_ID || "com.fender.studioapp"; // Studio Pro 8

// macOS 가상 키코드 (Carbon Events.h)
const KEY_CODES = {
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109,
  F11: 103, F12: 111, F13: 105, F14: 107, F15: 113, F16: 106, F17: 64, F18: 79, F19: 80, F20: 90,
};
const MODIFIERS = { Command: "command down", Shift: "shift down", Option: "option down", Control: "control down" };

function loadMapping() {
  try {
    return JSON.parse(fs.readFileSync(MAPPING, "utf8"));
  } catch (e) {
    console.error("mapping.json을 읽지 못했습니다:", MAPPING, e.message);
    return [];
  }
}

// "Command+Control+F19" -> AppleScript
function keyScript(combo) {
  const parts = combo.split("+");
  const key = parts.pop();
  const code = KEY_CODES[key];
  if (code === undefined || !parts.every((m) => MODIFIERS[m])) return null;
  const using = parts.length ? ` using {${parts.map((m) => MODIFIERS[m]).join(", ")}}` : "";
  return [
    `tell application id "${DAW_BUNDLE_ID}" to activate`,
    `delay 0.05`,
    `tell application "System Events" to key code ${code}${using}`,
  ];
}

let queue = Promise.resolve(); // 키 입력은 한 번에 하나씩
function pressKey(combo) {
  const lines = keyScript(combo);
  if (!lines) return Promise.reject(new Error("지원하지 않는 키: " + combo));
  if (DRY_RUN) {
    console.log("[DRY_RUN]", combo);
    return Promise.resolve();
  }
  const args = lines.flatMap((l) => ["-e", l]);
  const execution = queue.then(
    () =>
      new Promise((resolve, reject) =>
        execFile("osascript", args, { timeout: 5000 }, (err, _o, stderr) =>
          err ? reject(new Error(stderr.trim() || err.message)) : resolve()
        )
      )
  );
  // 다음 키 입력은 직전 실행의 성공 여부와 무관하게 순서를 기다린다.
  queue = execution.then(() => undefined, () => undefined);
  return execution;
}

function readLayout() {
  try {
    return fs.readFileSync(LAYOUT, "utf8");
  } catch (e) {
    if (e.code === "ENOENT") return null;
    throw e;
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let s = "";
    req.on("data", (c) => {
      s += c;
      if (s.length > 2e6) req.destroy();
    });
    req.on("end", () => {
      try {
        resolve(s ? JSON.parse(s) : {});
      } catch (e) {
        reject(e);
      }
    });
  });
}

function send(res, code, body, type = "application/json; charset=utf-8") {
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store" });
  res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

const MIME = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json", ".webmanifest": "application/manifest+json", ".svg": "image/svg+xml", ".png": "image/png",
};

const server = http.createServer(async (req, res) => {
  try {
    let url;
    try {
      url = new URL(req.url, "http://x");
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      return send(res, 400, { ok: false, error: "잘못된 요청 URL" });
    }
    if (url.pathname === "/api/plugins" && req.method === "GET") {
      return send(res, 200, loadMapping());
    }
    if (url.pathname === "/api/layout" && req.method === "GET") {
      return send(res, 200, readLayout());
    }
    if (url.pathname === "/api/layout" && req.method === "PUT") {
      const patch = await readBody(req);
      const devices = Object.keys(patch ?? {});
      const [device] = devices;
      const layout = patch?.[device];
      if (devices.length !== 1 || !["phone", "tablet"].includes(device) ||
          !Number.isFinite(layout?.cols) || !Number.isFinite(layout?.rows) ||
          !Array.isArray(layout?.pages) || !layout.pages.length ||
          !layout.pages.every((page) => Array.isArray(page?.slots))) {
        return send(res, 400, { ok: false, error: "기기 한 종류의 올바른 배치를 보내세요" });
      }
      // 본문을 받은 후 읽기·병합·교체를 동기 수행해 다른 요청이 중간에 끼어들지 않는다.
      const saved = JSON.parse(readLayout()) || {};
      const layouts = saved.pages ? {} : saved; // 이전 단일 배치는 처음 저장한 기기가 승계한다.
      layouts[device] = layout;
      fs.mkdirSync(DATA, { recursive: true });
      const pending = LAYOUT + ".tmp";
      fs.writeFileSync(pending, JSON.stringify(layouts, null, 1));
      fs.renameSync(pending, LAYOUT);
      return send(res, 200, { ok: true });
    }
    if (url.pathname === "/api/press" && req.method === "POST") {
      const { key } = await readBody(req);
      // mapping.json에 있는 키만 허용
      const item = loadMapping().find((m) => m.key === key);
      if (!item) return send(res, 400, { ok: false, error: "매핑에 없는 키" });
      const t = Date.now();
      await pressKey(key);
      console.log(`▶ ${item.name} (${key}) ${Date.now() - t}ms`);
      return send(res, 200, { ok: true });
    }
    // 정적 파일
    let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, "");
    if (p === "/" || p === "\\") p = "/index.html";
    const file = path.join(PUBLIC, p);
    if (!file.startsWith(PUBLIC) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
      return send(res, 404, "not found", "text/plain");
    return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || "application/octet-stream");
  } catch (e) {
    console.error(e);
    return send(res, 500, { ok: false, error: e.message });
  }
});

server.listen(PORT, "0.0.0.0", () => {
  const ips = Object.values(os.networkInterfaces()).flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal).map((i) => i.address);
  console.log(`DAW Deck 실행 중${DRY_RUN ? " (DRY_RUN: 키 입력 안 함)" : ""}`);
  console.log(`  플러그인 ${loadMapping().length}개 로드 (${MAPPING})`);
  console.log(`  폰/아이패드에서 접속:`);
  console.log(`    http://${os.hostname().replace(/\.local$/, "")}.local:${PORT}`);
  ips.forEach((ip) => console.log(`    http://${ip}:${PORT}`));
});
