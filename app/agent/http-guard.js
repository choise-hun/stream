"use strict";
// HTTP 입구 검사: Host·Origin·본문·정적 경로. 외부 패키지 없이 Node 내장 모듈만 쓴다.
const fs = require("fs");
const path = require("path");

class ApiError extends Error {
  constructor(status, code, message, extra) {
    super(message);
    if (extra) this.extra = extra; // 새 API 오류에 더하는 필드(revision·confirm·failedStep)
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

function abortError() {
  const e = new Error("요청이 중단되었습니다");
  e.name = "AbortError";
  return e;
}

const HOST_PATTERN = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(?::(\d+))?$/i;
const LOOPBACK_V4 = /^127(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;

// names: 소문자 허용 이름 목록(localhost, [::1], 이 PC의 IP, <호스트명>.local). 127.0.0.0/8은 여기서 판정한다.
function checkHost(req, names) {
  const header = req.headers && req.headers.host;
  if (typeof header !== "string") return false;
  const m = HOST_PATTERN.exec(header);
  if (!m) return false;
  const name = m[1].toLowerCase();
  const port = m[2] === undefined ? 80 : Number(m[2]);
  const localPort = req.socket && req.socket.localPort;
  if (!Number.isInteger(localPort) || port !== localPort) return false;
  return LOOPBACK_V4.test(name) || names.includes(name);
}

// 상태를 바꾸는 요청은 Origin이 "http://" + Host와 같아야 한다. checkHost를 먼저 통과한 요청에만 쓴다.
function checkOrigin(req) {
  const origin = req.headers && req.headers.origin;
  const host = req.headers && req.headers.host;
  if (typeof origin !== "string" || typeof host !== "string") return false;
  return origin.toLowerCase() === "http://" + host.toLowerCase();
}

function isLoopbackAddress(addr) {
  if (typeof addr !== "string") return false;
  const a = addr.toLowerCase().replace(/^::ffff:/, "");
  return a === "::1" || LOOPBACK_V4.test(a);
}

// 같은 이름의 쿠키가 정확히 하나일 때만 값을 돌려준다.
function readCookie(req, name) {
  const header = req.headers && req.headers.cookie;
  if (typeof header !== "string") return null;
  const values = [];
  for (const part of header.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) values.push(part.slice(i + 1).trim());
  }
  return values.length === 1 ? values[0] : null;
}

function jsonContentType(req) {
  const raw = req.headers && req.headers["content-type"];
  if (typeof raw !== "string") return false;
  const [type, ...params] = raw.split(";").map((s) => s.trim());
  if (type.toLowerCase() !== "application/json") return false;
  return params.every((p) => /^charset\s*=\s*"?utf-8"?$/i.test(p));
}

// 본문을 바이트로 모두 모은 뒤 한 번에 해석한다. 전송이 끊기면 AbortError로 끝낸다.
function readJson(req, limit, { emptyAs } = {}) {
  return new Promise((resolve, reject) => {
    if (!jsonContentType(req)) {
      return reject(new ApiError(415, "JSON_REQUIRED", "Content-Type은 application/json이어야 합니다"));
    }
    const tooLarge = () => new ApiError(413, "BODY_TOO_LARGE", "요청 본문이 너무 큽니다");
    const declared = req.headers["content-length"];
    if (declared !== undefined && Number(declared) > limit) return reject(tooLarge());

    const chunks = [];
    let size = 0;
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("aborted", onAbort);
      req.off("close", onClose);
      fn(value);
    };
    const onData = (chunk) => {
      size += chunk.length;
      if (size > limit) return finish(reject, tooLarge());
      chunks.push(chunk);
    };
    const onEnd = () => {
      const text = Buffer.concat(chunks).toString("utf8");
      if (!text.trim()) {
        if (emptyAs !== undefined) return finish(resolve, emptyAs);
        return finish(reject, new ApiError(400, "INVALID_JSON", "본문이 비어 있습니다"));
      }
      let value;
      try {
        value = JSON.parse(text);
      } catch {
        return finish(reject, new ApiError(400, "INVALID_JSON", "본문이 올바른 JSON이 아닙니다"));
      }
      if (value === null || typeof value !== "object" || Array.isArray(value)) {
        return finish(reject, new ApiError(400, "INVALID_REQUEST", "본문은 JSON 객체여야 합니다"));
      }
      finish(resolve, value);
    };
    const onAbort = () => finish(reject, abortError());
    const onClose = () => {
      if (!req.complete) onAbort();
    };
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("aborted", onAbort);
    req.on("close", onClose);
    req.on("error", onAbort);
  });
}

const BAD_SEGMENT = /[\\:\0]/;

// 파일의 절대 경로 또는 null(없음·거절은 같은 404). 잘못된 % 인코딩만 ApiError 400이다.
function resolveStatic(publicDir, pathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    throw new ApiError(400, "INVALID_REQUEST", "잘못된 요청 URL");
  }
  if (decoded === "/") decoded = "/index.html";
  if (!decoded.startsWith("/")) return null;
  const segments = decoded.slice(1).split("/");
  if (segments.some((s) => s === "" || s.startsWith(".") || BAD_SEGMENT.test(s))) return null;
  const inside = (base, target) => {
    const rel = path.relative(base, target);
    return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
  };
  const file = path.join(publicDir, ...segments);
  if (!inside(publicDir, file)) return null;
  try {
    const realRoot = fs.realpathSync(publicDir);
    const realFile = fs.realpathSync(file);
    if (!inside(realRoot, realFile) || !fs.statSync(realFile).isFile()) return null;
    return realFile;
  } catch {
    return null;
  }
}

module.exports = {
  ApiError, abortError, checkHost, checkOrigin, isLoopbackAddress, readCookie, readJson, resolveStatic,
};
