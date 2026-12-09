"use strict";
// 명령 등록부(실행할 수 있는 것의 목록)와 직렬 대기열.
const { ApiError, abortError } = require("./http-guard");

// macOS 가상 키코드 (Carbon Events.h)
const KEY_CODES = {
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109,
  F11: 103, F12: 111, F13: 105, F14: 107, F15: 113, F16: 106, F17: 64, F18: 79, F19: 80, F20: 90,
};
const MODIFIERS = { Command: "command down", Shift: "shift down", Option: "option down", Control: "control down" };
const own = (table, name) => Object.prototype.hasOwnProperty.call(table, name);

// "Command+Control+F19" -> AppleScript 줄. 표의 자기 속성으로만 이뤄진 조합이 아니면 null.
function keyScript(combo, dawBundleId) {
  if (typeof combo !== "string") return null;
  const parts = combo.split("+");
  const key = parts.pop();
  if (!own(KEY_CODES, key) || !parts.every((m) => own(MODIFIERS, m))) return null;
  const using = parts.length ? ` using {${parts.map((m) => MODIFIERS[m]).join(", ")}}` : "";
  return [
    `tell application id "${dawBundleId}" to activate`,
    `delay 0.05`,
    `tell application "System Events" to key code ${KEY_CODES[key]}${using}`,
  ];
}

function createRegistry({ loadMapping }) {
  const items = () => {
    const mapping = loadMapping();
    return Array.isArray(mapping) ? mapping.filter((m) => m && typeof m === "object") : [];
  };
  return {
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

module.exports = { KEY_CODES, MODIFIERS, keyScript, createRegistry, createQueue };
