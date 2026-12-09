"use strict";
// POST /api/v1/press의 처리: 필드 검사 → 중복 요청 방지 → 프로파일·버튼 찾기 → 동작 종류별 실행(명세 §6.1).
const crypto = require("crypto");
const { ApiError, abortError } = require("./http-guard");
const { UUID_RE, ID_RE, DEVICES, cleanUrl } = require("./profiles");

const DEDUP_MS = 60000;
const DEDUP_MAX = 200;
const DEVICE_ONLY = ["folder", "profile", "page", "pageIndicator", "timer", "brightness", "sleep"];
const bad = (m) => new ApiError(400, "INVALID_REQUEST", m);

const unavailable = (m) => new ApiError(409, "COMMAND_UNAVAILABLE", m);
const storedUrl = (url) => cleanUrl(url, { legacy: true });
const OPEN_TIMEOUT_MS = 5000;
const hashOf = (v) => crypto.createHash("sha1").update(JSON.stringify(v)).digest("hex");

// 저장된 웹사이트 주소를 PC 기본 브라우저로 연다. 셸 없이 인자 배열로만 넘긴다(명세 §7).
function createUrlOpener({ execFile, platform = process.platform }) {
  const [file, args] = platform === "win32" ? ["rundll32.exe", ["url.dll,FileProtocolHandler"]]
    : platform === "darwin" ? ["/usr/bin/open", []] : ["xdg-open", []];
  return (url) => new Promise((resolve, reject) => {
    execFile(file, [...args, url], { timeout: OPEN_TIMEOUT_MS, windowsHide: true }, (err) => {
      if (!err) return resolve();
      if (err.killed || err.signal) return reject(new ApiError(504, "EXECUTION_TIMEOUT", "브라우저 열기가 5초를 넘었어요"));
      reject(new ApiError(502, "INPUT_FAILED", "브라우저를 열지 못했어요"));
    });
  });
}

const wait = (ms, signal) => new Promise((resolve, reject) => {
  if (signal && signal.aborted) return reject(abortError());
  const onAbort = () => {
    clearTimeout(timer);
    reject(abortError());
  };
  const timer = setTimeout(() => {
    if (signal) signal.removeEventListener("abort", onAbort);
    resolve();
  }, ms);
  if (signal) signal.addEventListener("abort", onAbort, { once: true });
});

const errorBody = (e) => ({ ok: false, error: e.message, code: e.code, ...e.extra });

function findButton(layout, buttonId) {
  for (const group of [...layout.pages, ...(layout.folders || [])]) {
    const hit = group.slots.find((b) => b && b.id === buttonId);
    if (hit) return hit;
  }
  return null;
}

// 돌려주는 값은 { status, body }다. 같은 기기의 같은 requestId는 첫 결과를 그대로 다시 준다.
// keyQueue: 묶음을 작업 하나로 넣는 키 대기열. openUrl(url): 기본 브라우저 열기. random(): 0 이상 1 미만.
function createPress({ store, adapters, keyQueue, openUrl, random = Math.random, sleep = wait, now = Date.now }) {
  const seen = new Map(); // deviceId -> Map(requestId -> { at, result: Promise })
  const switches = new Map(); // "프로파일|기기|버튼" -> { next, actionHash }. 메모리에만 둔다

  const switchNext = (key, action) => {
    const e = switches.get(key);
    return e && e.actionHash === hashOf(action) ? e.next : 0; // 동작이 바뀌면 처음부터
  };

  // 묶음에 들어가는 명령 하나가 이 PC에서 지금 실행될 수 있는지 본다(C2-D11).
  function checkCommand(cid, adapter) {
    const owner = adapters.ownerOf(cid);
    if (!owner) throw unavailable("이 PC에 없는 명령이 있어요");
    if (owner !== adapter) throw new ApiError(400, "ADAPTER_MISMATCH", "이 프로파일의 프로그램에서 쓸 수 없는 명령입니다");
    const target = adapters.get(adapter);
    const c = target.commands().find((x) => x.cid === cid);
    if (!c || !c.available) throw unavailable("이 PC에서 지금 쓸 수 없는 명령이 있어요");
    if (c.needsConfirm || owner === "vscode") throw new ApiError(400, "INVALID_ACTION", "Git 명령은 묶음에 넣을 수 없습니다");
    target.check?.(cid);
  }

  function precheck(steps, adapter) {
    for (const s of steps) {
      if (s.type === "website") storedUrl(s.url); // 저장 뒤 파일이 바뀌었을 수 있어 다시 검사한다
      else if (s.type === "command") checkCommand(s.cid, adapter);
    }
  }

  const runStep = (s, r, adapter, direct) => {
    if (s.type === "delay") return sleep(s.ms, r.signal);
    if (s.type === "website") return openUrl(storedUrl(s.url));
    return adapters.get(adapter).execute(s.cid, { repoId: null, deviceId: r.deviceId, signal: r.signal, direct });
  };

  // 단계를 키 대기열의 작업 하나로 차례로 실행한다. 중간 실패는 멈추고 되돌리지 않는다.
  function bundle(pickSteps, r, adapter) {
    return keyQueue.enqueue(async () => {
      const steps = pickSteps();
      for (let i = 0; i < steps.length; i++) {
        if (r.signal && r.signal.aborted) throw abortError();
        try {
          await runStep(steps[i], r, adapter, true);
        } catch (e) {
          if (e.name === "AbortError") throw e;
          throw new ApiError(502, "STEP_FAILED", `${i + 1}단계 실패: ${e instanceof ApiError ? e.message : "알 수 없는 오류"}`, { failedStep: i + 1 });
        }
      }
    }, { signal: r.signal });
  }

  const pcDone = (state = null) => ({ status: 200, body: { ok: true, state } });

  async function pcAction(action, profile, r, switchKey) {
    const adapter = profile.adapter;
    switch (action.type) {
      case "website":
        await openUrl(storedUrl(action.url));
        return pcDone();
      case "multi":
        precheck(action.steps, adapter);
        await bundle(() => action.steps, r, adapter);
        return pcDone();
      case "multiSwitch": {
        precheck([...action.first, ...action.second], adapter);
        let next = 0;
        await bundle(() => {
          next = switchNext(switchKey, action);
          return next === 0 ? action.first : action.second;
        }, r, adapter);
        const after = 1 - next;
        switches.set(switchKey, { next: after, actionHash: hashOf(action) }); // 전부 성공했을 때만 넘긴다
        return pcDone(after);
      }
      case "hotkeySwitch": {
        const cmds = [{ type: "command", cid: action.firstCid }, { type: "command", cid: action.secondCid }];
        precheck(cmds, adapter);
        let next = 0;
        await bundle(() => {
          next = switchNext(switchKey, action);
          return [cmds[next]];
        }, r, adapter);
        const after = 1 - next;
        switches.set(switchKey, { next: after, actionHash: hashOf(action) });
        return pcDone(after);
      }
      case "random": {
        precheck(action.choices, adapter);
        const pick = action.choices[Math.min(action.choices.length - 1, Math.floor(random() * action.choices.length))];
        await runStep(pick, r, adapter, false); // 실패해도 다른 것을 대신 실행하지 않고 그 오류를 그대로 낸다
        return pcDone();
      }
      default:
        throw new ApiError(400, "INVALID_ACTION", "기기에서 처리하는 동작입니다");
    }
  }

  async function run(r) {
    const profile = store.get(r.profileId);
    const layout = profile.layouts[r.device];
    if (layout.revision !== r.revision) {
      throw new ApiError(409, "LAYOUT_CONFLICT", "배치가 바뀌었어요. 다시 불러오세요.", { revision: layout.revision });
    }
    const button = findButton(layout, r.buttonId);
    if (!button) throw new ApiError(404, "NOT_FOUND", "없는 버튼입니다");
    const action = button.action;
    if (DEVICE_ONLY.includes(action.type)) throw new ApiError(400, "INVALID_ACTION", "기기에서 처리하는 동작입니다");
    if (action.type !== "command") return pcAction(action, profile, r, `${r.profileId}|${r.device}|${r.buttonId}`);

    const owner = adapters.ownerOf(action.cid);
    if (!owner) throw new ApiError(409, "COMMAND_UNAVAILABLE", "이 PC에 없는 명령입니다");
    if (owner !== profile.adapter) throw new ApiError(400, "ADAPTER_MISMATCH", "이 프로파일의 프로그램에서 쓸 수 없는 명령입니다");
    const result = await adapters.get(profile.adapter).execute(action.cid, {
      repoId: action.repoId, confirmToken: r.confirmToken, deviceId: r.deviceId, signal: r.signal,
      profileId: r.profileId, buttonId: r.buttonId,
    });
    return result.kind === "run" ? { status: 202, body: { ok: true, runId: result.runId } } : { status: 200, body: { ok: true, state: null } };
  }

  async function settle(r) {
    try {
      return await run(r);
    } catch (e) {
      if (e instanceof ApiError) return { status: e.status, body: errorBody(e) };
      throw e;
    }
  }

  return function press(r) {
    if (typeof r.profileId !== "string" || !UUID_RE.test(r.profileId)) throw bad("profileId가 올바르지 않습니다");
    if (!DEVICES.includes(r.device)) throw bad("device가 올바르지 않습니다");
    if (typeof r.buttonId !== "string" || !ID_RE.test(r.buttonId)) throw bad("buttonId가 올바르지 않습니다");
    if (!Number.isInteger(r.revision) || r.revision < 1) throw bad("revision이 올바르지 않습니다");
    if (typeof r.requestId !== "string" || !UUID_RE.test(r.requestId)) throw bad("requestId가 올바르지 않습니다");
    if (r.confirmToken !== undefined && typeof r.confirmToken !== "string") throw bad("confirmToken이 올바르지 않습니다");

    const t = now();
    let byRequest = seen.get(r.deviceId);
    if (!byRequest) seen.set(r.deviceId, (byRequest = new Map()));
    const prior = byRequest.get(r.requestId);
    if (prior && t - prior.at < DEDUP_MS) return prior.result;

    const record = { at: t, result: settle(r) };
    byRequest.delete(r.requestId);
    byRequest.set(r.requestId, record);
    while (byRequest.size > DEDUP_MAX) byRequest.delete(byRequest.keys().next().value);
    // 예상 밖 오류나 끊긴 연결은 기록하지 않아 다시 누르면 새로 실행된다.
    record.result.catch(() => {
      if (byRequest.get(r.requestId) === record) byRequest.delete(r.requestId);
    });
    return record.result;
  };
}

module.exports = { createPress, createUrlOpener };
