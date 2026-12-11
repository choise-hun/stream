"use strict";
// Studio One 어댑터: 명령 목록(mapping.json + PC의 OS별 키 파일)과 키 입력 실행.
// 키 표·injector는 이 파일 안에만 있다. child_process·git-runner·다른 어댑터를 가져오지 않는다(H-ARCH-09).
const { ApiError } = require("../http-guard");
const { KEY_CODES, MODIFIERS, WIN_VK, WIN_MODIFIERS, parseCombo } = require("../execution");

const OS_TABLES = {
  darwin: { os: "mac", keys: KEY_CODES, mods: MODIFIERS },
  win32: { os: "win", keys: WIN_VK, mods: WIN_MODIFIERS },
};
const own = (obj, name) => Object.prototype.hasOwnProperty.call(obj, name);
const unavailable = (why) => new ApiError(409, "COMMAND_UNAVAILABLE", why);

// 키 한 번을 대기열에 넣어 실행한다. 기존 POST /api/press와 어댑터가 같은 함수를 쓴다.
function createKeyRunner({ injector, keyQueue, dryRun, log = console }) {
  const check = (combo) => {
    if (dryRun) {
      if (!parseCombo(KEY_CODES, MODIFIERS, combo) && !parseCombo(WIN_VK, WIN_MODIFIERS, combo)) {
        throw unavailable("쓸 수 없는 키 조합입니다");
      }
    } else {
      injector.check(combo); // 이 PC에서 쓸 수 없는 조합은 대기열에 넣지 않고 409
    }
  };
  const send = (combo) => {
    if (dryRun) {
      log.log("[DRY_RUN]", combo);
      return undefined;
    }
    return injector.press(combo);
  };
  function runKey(combo, signal) {
    check(combo);
    return keyQueue.enqueue(() => send(combo), { signal });
  }
  // 이미 키 대기열 작업 안에서 도는 묶음이 쓴다. 대기열에 다시 넣으면 자기 자신을 기다려 멈춘다.
  runKey.direct = (combo) => {
    check(combo);
    return send(combo);
  };
  runKey.check = check;
  return runKey;
}

function createStudioOneAdapter(deps) {
  const { registry, loadBindings, platform, log = console } = deps;
  const runKey = deps.runKey || createKeyRunner(deps);
  const logged = new Set(); // 같은 경고는 한 번만 남긴다
  const warn = (msg) => {
    if (!logged.has(msg)) {
      logged.add(msg);
      log.error(msg);
    }
  };

  // combo가 있으면 실행할 수 있다. 매번 파일을 다시 읽는다.
  function resolve() {
    const target = OS_TABLES[platform];
    const bindings = loadBindings();
    const byCid = new Map();
    const signatureOwners = new Map();
    for (const item of registry.list()) {
      const { cid } = item;
      if (typeof cid !== "string" || !cid) continue;
      let e = byCid.get(cid);
      if (e) {
        e.dup = true;
      } else {
        e = { item, dup: false, combo: null, reason: "" };
        byCid.set(cid, e);
      }
      if (!target) {
        e.reason = "이 운영체제는 키 입력을 지원하지 않아요";
        continue;
      }
      const entry = bindings && own(bindings, cid) && bindings[cid] && typeof bindings[cid] === "object" ? bindings[cid] : null;
      let combo;
      if (target.os === "mac") combo = entry && entry.mac !== undefined ? entry.mac : item.key;
      else combo = entry ? entry.win : undefined; // Windows 키는 자동 변환하지 않는다
      if (combo === undefined) {
        e.reason = `이 PC(${target.os})에 설정된 키가 없어요`;
        continue;
      }
      const parsed = parseCombo(target.keys, target.mods, combo);
      if (!parsed) {
        e.reason = `이 PC(${target.os})에서 쓸 수 없는 키 형식이에요`;
        warn(`${cid}: ${target.os} 키 형식이 올바르지 않아 무시합니다`);
        continue;
      }
      e.combo = combo;
      const sig = `${parsed.mods.slice().sort().join(",")}|${parsed.key}`;
      if (!signatureOwners.has(sig)) signatureOwners.set(sig, new Set());
      signatureOwners.get(sig).add(e);
    }
    for (const group of signatureOwners.values()) {
      if (group.size < 2) continue; // 같은 조합이 다른 cid 둘 이상: 어느 명령인지 알 수 없어 모두 막는다(C2-D5)
      warn(`같은 키 조합이 여러 cid에 있습니다: ${[...group].map((e) => e.item.cid).join(", ")}`);
      for (const e of group) {
        e.combo = null;
        e.reason = "같은 키가 다른 명령에도 설정돼 있어요";
      }
    }
    // 중복 CID의 모든 적용 키를 충돌 검사에 포함한 뒤 그 CID의 실행을 막는다.
    for (const [cid, e] of byCid) {
      if (!e.dup) continue;
      e.combo = null;
      e.reason = "같은 cid가 mapping.json에 두 번 이상 있어요";
      warn(`cid 중복: ${cid}`);
    }
    return byCid;
  }

  const text = (v) => (typeof v === "string" ? v : "");
  const requireCombo = (cid) => {
    const e = resolve().get(cid);
    if (!e) throw unavailable("이 PC에 없는 명령입니다");
    if (!e.combo) throw unavailable(e.reason);
    return e.combo;
  };

  return {
    id: "studio-one",
    commands() {
      return [...resolve().entries()].map(([cid, e]) => ({
        cid,
        adapter: "studio-one",
        name: typeof e.item.name === "string" ? e.item.name : cid,
        vendor: text(e.item.vendor),
        format: text(e.item.format),
        available: !!e.combo,
        needsConfirm: false,
        needsRepo: false,
      }));
    },
    check(cid) {
      runKey.check(requireCombo(cid));
    },
    async execute(cid, ctx = {}) {
      const combo = requireCombo(cid);
      await (ctx.direct ? runKey.direct(combo) : runKey(combo, ctx.signal));
      return { kind: "done" };
    },
  };
}

module.exports = { createStudioOneAdapter, createKeyRunner };
