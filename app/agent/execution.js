"use strict";
// 명령 등록부(실행할 수 있는 것의 목록)와 직렬 대기열.
const { ApiError, abortError } = require("./http-guard");

// macOS 가상 키코드 (Carbon Events.h)
const KEY_CODES = {
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109,
  F11: 103, F12: 111, F13: 105, F14: 107, F15: 113, F16: 106, F17: 64, F18: 79, F19: 80, F20: 90,
  A: 0, S: 1, D: 2, F: 3, H: 4, G: 5, Z: 6, X: 7, C: 8, V: 9, B: 11, Q: 12, W: 13, E: 14,
  R: 15, Y: 16, T: 17, O: 31, U: 32, I: 34, P: 35, L: 37, J: 38, K: 40, N: 45, M: 46,
  Backquote: 50, Slash: 44, Comma: 43, Period: 47, BracketLeft: 33, BracketRight: 30, Backslash: 42,
  Minus: 27, Equal: 24, Space: 49, Return: 36, Tab: 48, Escape: 53,
};
const MODIFIERS = { Command: "command down", Shift: "shift down", Option: "option down", Control: "control down" };
const own = (table, name) => Object.prototype.hasOwnProperty.call(table, name);

// Windows 가상 키 코드 (Virtual-Key Codes). Win 키는 뺀다(시스템 예약 조합 때문).
const WIN_VK = Object.fromEntries(Array.from({ length: 20 }, (_, i) => ["F" + (i + 1), 0x70 + i]));
const WIN_MODIFIERS = { Ctrl: 0xa2, Shift: 0xa0, Alt: 0xa4 };

const BUNDLE_ID_RE = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const PROCESS_NAME_RE = /^[A-Za-z0-9 ._-]{1,64}$/;
const validBundleId = (v) => typeof v === "string" && v.length <= 128 && BUNDLE_ID_RE.test(v);
const validProcessName = (v) => typeof v === "string" && PROCESS_NAME_RE.test(v);
// 끝의 .exe를 떼고 돌려준다. 형식이 틀리면 null.
function normalizeProcessName(v) {
  if (!validProcessName(v)) return null;
  const name = v.replace(/\.exe$/i, "");
  return validProcessName(name) ? name : null;
}

// "Ctrl+Shift+F19" -> { mods: [수식 값...], key: 값 }. 표의 자기 속성만 인정하고 같은 수식은 두 번 쓸 수 없다. 아니면 null.
function parseCombo(keys, modifiers, combo) {
  if (typeof combo !== "string") return null;
  const parts = combo.split("+");
  const key = parts.pop();
  if (!own(keys, key) || new Set(parts).size !== parts.length || !parts.every((m) => own(modifiers, m))) return null;
  return { mods: parts.map((m) => modifiers[m]), key: keys[key] };
}

// "Command+Control+F19" -> JXA(JavaScript for Automation) 줄. 조합이나 번들 ID가 허용되지 않으면 null.
// AppleScript 대신 JXA를 쓴다: macOS 27에서 `osascript` AppleScript 구성요소가 열리지 않는 PC가 있었다(2026-12-09 실측).
// osascript는 ["-l", "JavaScript", "-e", 줄, ...]로 부른다(MAC_OSA_ARGS).
function keyScript(combo, dawBundleId) {
  if (!validBundleId(dawBundleId)) return null;
  const parsed = parseCombo(KEY_CODES, MODIFIERS, combo);
  if (!parsed) return null;
  const using = parsed.mods.length ? `, { using: ${JSON.stringify(parsed.mods)} }` : "";
  const id = JSON.stringify(dawBundleId);
  return [
    `const id = ${id}, se = Application("System Events"), cur = Application.currentApplication();`,
    `cur.includeStandardAdditions = true;`,
    `if (se.processes.whose({ bundleIdentifier: id }).length === 0) throw new Error("TARGET_NOT_FOREGROUND");`,
    `Application(id).activate();`,
    `let front = "";`,
    `for (let i = 0; i < 10 && front !== id; i++) { front = se.processes.whose({ frontmost: true })[0].bundleIdentifier(); if (front !== id) cur.delay(0.05); }`,
    `if (front !== id) throw new Error("TARGET_NOT_FOREGROUND");`,
    `se.keyCode(${parsed.key}${using});`,
  ];
}
const MAC_OSA_ARGS = ["-l", "JavaScript"];

function createRegistry({ loadMapping }) {
  const items = () => {
    const mapping = loadMapping();
    return Array.isArray(mapping) ? mapping.filter((m) => m && typeof m === "object") : [];
  };
  return {
    list: items,
    findByKey(key) {
      if (typeof key !== "string") return null;
      return items().find((m) => m.key === key) || null;
    },
    // 문자열이 아니거나, 없거나, 같은 cid가 둘 이상이면 null. 중복 중 하나를 고르지 않는다.
    findByCid(cid) {
      if (typeof cid !== "string") return null;
      const found = items().filter((m) => m.cid === cid);
      return found.length === 1 ? found[0] : null;
    },
  };
}

// 한 번에 하나씩 들어온 순서대로 실행한다. 실행 중 1개와 별도로 maxWaiting개까지 대기한다.
function createQueue({ maxWaiting }) {
  const waiting = [];
  let running = false;

  function pump() {
    if (running) return;
    const entry = waiting.shift();
    if (!entry) return;
    running = true;
    if (entry.signal) entry.signal.removeEventListener("abort", entry.onAbort);
    Promise.resolve()
      .then(entry.task)
      .then(entry.resolve, entry.reject)
      .finally(() => {
        running = false;
        pump();
      });
  }

  return {
    enqueue(task, { signal } = {}) {
      return new Promise((resolve, reject) => {
        if (signal && signal.aborted) return reject(abortError());
        if (waiting.length >= maxWaiting && (running || waiting.length > 0)) {
          return reject(new ApiError(429, "QUEUE_FULL", "대기 중인 입력이 너무 많아요. 잠시 뒤 다시 누르세요."));
        }
        const entry = { task, resolve, reject, signal };
        // 대기 중 연결이 끊긴 항목은 건너뛰고 대기 개수에서도 뺀다.
        entry.onAbort = () => {
          const i = waiting.indexOf(entry);
          if (i >= 0) {
            waiting.splice(i, 1);
            reject(abortError());
          }
        };
        if (signal) signal.addEventListener("abort", entry.onAbort, { once: true });
        waiting.push(entry);
        pump();
      });
    },
  };
}

module.exports = {
  MAC_OSA_ARGS,
  KEY_CODES, MODIFIERS, WIN_VK, WIN_MODIFIERS, validBundleId, validProcessName, normalizeProcessName,
  parseCombo, keyScript, createRegistry, createQueue,
};
