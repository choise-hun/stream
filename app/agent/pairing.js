"use strict";
// 연결 코드·기기 토큰·기기 파일(app/data/devices.json). 파일에는 토큰의 SHA-256만 저장한다.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { ApiError } = require("./http-guard");

const CODE_TTL_MS = 2 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const LAST_SEEN_INTERVAL_MS = 5 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f]/;

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

function validDevice(d) {
  return d && typeof d === "object" && typeof d.id === "string" && typeof d.name === "string" &&
    typeof d.tokenHash === "string" && typeof d.createdAt === "string" && typeof d.lastSeenAt === "string";
}

function createPairing({ dataDir, now = Date.now, log = console }) {
  const file = path.join(dataDir, "devices.json");
  let devices = [];
  let corrupt = false;
  let code = null; // { value, expiresAt, attempts, locked }

  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.devices) || !parsed.devices.every(validDevice)) {
      throw new Error("shape");
    }
    devices = parsed.devices;
  } catch (e) {
    if (e.code !== "ENOENT") corrupt = true; // 읽기 실패·JSON 오류·모양 오류. 빈 목록으로 간주하거나 덮어쓰지 않는다.
  }

  const storageGuard = () => {
    if (corrupt) {
      throw new ApiError(500, "STORAGE_CORRUPT", "기기 파일을 읽을 수 없습니다. PC에서 파일을 옮긴 뒤 에이전트를 다시 켜세요.");
    }
  };

  // 임시 파일에 쓰고 이름을 바꾼다. 실패하면 호출한 쪽이 메모리를 바꾸지 않는다.
  function save(list) {
    fs.mkdirSync(dataDir, { recursive: true });
    const pending = file + ".tmp";
    fs.writeFileSync(pending, JSON.stringify({ version: 1, devices: list }, null, 1), { mode: 0o600 });
    fs.renameSync(pending, file);
  }

  function findByToken(token) {
    if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
    const hash = sha256(token);
    return devices.find((d) => d.tokenHash === hash) || null;
  }

  return {
    get corrupt() { return corrupt; },

    issueCode() {
      code = {
        value: String(crypto.randomInt(0, 1000000)).padStart(6, "0"),
        expiresAt: now() + CODE_TTL_MS,
        attempts: 0,
        locked: false,
      };
      return { code: code.value, expiresAt: new Date(code.expiresAt).toISOString() };
    },

    // 필드 검사 뒤 await 없이 한 번에 처리한다(같은 코드의 동시 요청 중 하나만 성공).
    pair({ code: input, deviceName, currentToken }) {
      storageGuard();
      if (typeof input !== "string" || !/^\d{6}$/.test(input)) {
        throw new ApiError(400, "INVALID_REQUEST", "연결 코드는 숫자 6자리입니다");
      }
      const name = typeof deviceName === "string" ? deviceName.trim() : "";
      if (!name || name.length > 40 || CONTROL_CHARS.test(name)) {
        throw new ApiError(400, "INVALID_REQUEST", "기기 이름은 1~40자여야 합니다");
      }
      const invalid = () => new ApiError(401, "PAIR_CODE_INVALID", "연결 코드가 맞지 않거나 만료되었어요. PC 콘솔의 코드를 다시 확인하세요.");
      if (!code) throw invalid();
      if (code.locked) throw new ApiError(429, "TOO_MANY_ATTEMPTS", "시도 횟수를 넘었어요. PC에서 새 코드를 받으세요.");
      if (now() >= code.expiresAt) throw invalid();
      const a = Buffer.from(input);
      const b = Buffer.from(code.value);
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        code.attempts += 1;
        if (code.attempts >= MAX_ATTEMPTS) {
          code.locked = true;
          throw new ApiError(429, "TOO_MANY_ATTEMPTS", "시도 횟수를 넘었어요. PC에서 새 코드를 받으세요.");
        }
        throw invalid();
      }
      const token = crypto.randomBytes(32).toString("base64url");
      const stamp = new Date(now()).toISOString();
      const device = { id: crypto.randomUUID(), name, tokenHash: sha256(token), createdAt: stamp, lastSeenAt: stamp };
      const previous = findByToken(currentToken);
      const next = devices.filter((d) => d !== previous).concat(device);
      try {
        save(next);
      } catch (e) {
        log.error("기기 파일 저장 실패:", e.code || e.name);
        throw new ApiError(500, "INTERNAL", "연결 정보를 저장하지 못했어요");
      }
      devices = next;
      code = null;
      return { deviceId: device.id, token };
    },

    // 유효하면 기기, 아니면 null. 저장소가 손상됐으면 500.
    authenticate(token) {
      storageGuard();
      const device = findByToken(token);
      if (!device) return null;
      const seen = now();
      if (seen - Date.parse(device.lastSeenAt) >= LAST_SEEN_INTERVAL_MS) {
        const updated = { ...device, lastSeenAt: new Date(seen).toISOString() };
        const next = devices.map((d) => (d === device ? updated : d));
        try {
          save(next);
          devices = next;
          return updated;
        } catch (e) {
          log.error("lastSeenAt 저장 실패:", e.code || e.name);
        }
      }
      return device;
    },

    list(currentId) {
      storageGuard();
      return devices.map((d) => ({ id: d.id, name: d.name, lastSeenAt: d.lastSeenAt, current: d.id === currentId }));
    },

    remove(id) {
      storageGuard();
      const target = devices.find((d) => d.id === id);
      if (!target) throw new ApiError(404, "NOT_FOUND", "없는 기기입니다");
      const next = devices.filter((d) => d !== target);
      try {
        save(next);
      } catch (e) {
        log.error("기기 파일 저장 실패:", e.code || e.name);
        throw new ApiError(500, "INTERNAL", "기기를 해제하지 못했어요");
      }
      devices = next;
    },
  };
}

module.exports = { createPairing };
