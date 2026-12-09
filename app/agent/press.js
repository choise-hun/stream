"use strict";
// POST /api/v1/press의 처리: 필드 검사 → 중복 요청 방지 → 프로파일·버튼 찾기 → 동작 종류별 실행(명세 §6.1).
const { ApiError } = require("./http-guard");
const { UUID_RE, ID_RE, DEVICES } = require("./profiles");

const DEDUP_MS = 60000;
const DEDUP_MAX = 200;
const DEVICE_ONLY = ["folder", "profile", "page", "pageIndicator", "timer", "brightness", "sleep"];
const bad = (m) => new ApiError(400, "INVALID_REQUEST", m);

const errorBody = (e) => ({ ok: false, error: e.message, code: e.code, ...e.extra });

function findButton(layout, buttonId) {
  for (const group of [...layout.pages, ...(layout.folders || [])]) {
    const hit = group.slots.find((b) => b && b.id === buttonId);
    if (hit) return hit;
  }
  return null;
}

// 돌려주는 값은 { status, body }다. 같은 기기의 같은 requestId는 첫 결과를 그대로 다시 준다.
function createPress({ store, adapters, now = Date.now }) {
  const seen = new Map(); // deviceId -> Map(requestId -> { at, result: Promise })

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
    if (action.type !== "command") throw new ApiError(409, "COMMAND_UNAVAILABLE", "아직 지원하지 않는 동작입니다"); // TODO(stub): C2b 웹사이트·묶음·스위치

    const owner = adapters.ownerOf(action.cid);
    if (!owner) throw new ApiError(409, "COMMAND_UNAVAILABLE", "이 PC에 없는 명령입니다");
    if (owner !== profile.adapter) throw new ApiError(400, "ADAPTER_MISMATCH", "이 프로파일의 프로그램에서 쓸 수 없는 명령입니다");
    const result = await adapters.get(profile.adapter).execute(action.cid, {
      repoId: action.repoId, confirmToken: r.confirmToken, deviceId: r.deviceId, signal: r.signal,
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

module.exports = { createPress };
