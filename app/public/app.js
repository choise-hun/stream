// DAW Deck 웹앱 — 틀·연결·사용 모드 (V1-D1a). 화면은 /api/v1만 쓴다(명세 V1-D1 D1-D1).
// 버튼은 버튼 ID로만 실행한다. 키 이름·단축키 문자열은 이 화면이 모른다.
"use strict";
const root = document.getElementById("root");
const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const NET = { net: true }; // 네트워크 오류(서버가 응답하지 못함)
const STOP = { stop: true }; // 연결 전 상태로 넘어가 이어 처리하지 않음
const PROFILE_KEY = "sds.profileId";
// 기기에서 처리하는 동작 7종(DEVICE_ONLY)과 동작 목록·설정 폼은 actions.js
const TYPE_NAMES = { command: "명령 실행", folder: "폴더", profile: "프로파일 전환", page: "페이지로 이동", pageIndicator: "페이지 표시기", multi: "다중 동작", multiSwitch: "다중 동작 스위치", random: "무작위 동작", timer: "타이머", brightness: "밝기", sleep: "잠자기", website: "웹사이트", hotkeySwitch: "단축키 전환" };
const TYPE_ICONS = { command: "command", folder: "folder", profile: "profile", page: "page", pageIndicator: "gauge", multi: "layers", multiSwitch: "layers", random: "layers", timer: "timer", brightness: "sun", sleep: "moon", website: "link", hotkeySwitch: "command" };

const S = {
  phase: "checking", slow: false, error: "", // checking·pair·connFail·loading·corrupt·noProfile·board
  code: "", pairBusy: false, pairMsg: "", pairErr: false,
  profile: null, profiles: [], layout: null, device: detectDevice(), editDevice: null, cmds: new Map(), repos: null, reposError: "",
  pageId: null, mode: "use", offline: false, hint: "", run: {}, modal: null, focus: "",
  sel: null, armed: false, swap: false, undo: null, menu: "", // "" | "page"(페이지·폴더 ⋯) | "profile"(프로파일 메뉴) / 편집 모드(edit.js)
  folderId: null, folderRet: "", draft: null, groupsOpen: { basic: true, bundle: false, device: false }, // 폴더·설정 입력 중간값·동작 목록 펼침(actions.js)
  timers: {}, sw: {}, dimLevel: 100, asleep: false, sleepBack: "", // 기기 동작 상태: 타이머·스위치 다음 쪽·밝기·잠자기
  save: { state: "idle", dirty: false, inflight: false, timer: 0, msg: "", rev: 0 },
};
let slowTimer = 0;

// A1 §3.4: 짧은 변 600px 미만 phone, 그 밖에 마우스·트랙패드 desktop, 아니면 tablet. 화면을 연 순간 한 번 정한다(D1-D4).
// 창 짧은 변으로 잰다(분할 보기의 iPad는 phone 배치를 쓴다).
function detectDevice() {
  if (Math.min(innerWidth, innerHeight) < 600) return "phone";
  return matchMedia("(hover: hover) and (pointer: fine)").matches ? "desktop" : "tablet";
}

// crypto.randomUUID는 보안 컨텍스트 전용이라 http LAN에서 못 쓴다. getRandomValues는 쓸 수 있다(MDN, D1-D8).
function uuid() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

// ---------- 서버 ----------
async function call(method, path, body) {
  let r;
  try {
    r = await fetch(path, { method, credentials: "same-origin", headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw NET;
  }
  const json = await r.json().catch(() => ({}));
  if (r.status === 401 && json.code === "NOT_PAIRED") { goPair(); throw STOP; }
  return { status: r.status, body: json };
}
// 화면 동작 하나를 감싼다. 연결 전 이동(STOP)은 조용히 끝내고, 네트워크 오류는 onNet으로 돌린다.
async function guard(fn, onNet) {
  try { return await fn(); } catch (e) {
    if (e === STOP) return;
    if (e === NET) { if (onNet) onNet(); return; }
    throw e;
  }
}

// ---------- 상태 이동 ----------
function enter(phase, error = "") {
  if (phase !== "board") { ++editProfileSeq; ++profileSeq; }
  S.phase = phase; S.error = error; S.slow = false;
  clearTimeout(slowTimer);
  if (phase === "checking" || phase === "loading") slowTimer = setTimeout(() => { S.slow = true; render(); }, 1000);
  render();
}
function goPair() { S.run = {}; S.modal = null; S.offline = false; S.pairBusy = false; S.focus = '[data-f="code"]'; enter("pair"); }

async function boot() {
  enter("checking");
  await guard(async () => {
    const { body } = await call("GET", "/api/v1/status");
    if (body.paired) return loadAll();
    goPair();
  }, () => enter("connFail"));
}

async function loadAll(attempt = 0) {
  enter("loading");
  await guard(async () => {
    const list = await call("GET", "/api/v1/profiles");
    if (list.body.code === "STORAGE_CORRUPT") return enter("corrupt", list.body.error);
    if (list.status !== 200) return enter("corrupt", list.body.error || "프로파일 목록을 읽지 못했어요.");
    const profiles = list.body.profiles || [];
    if (!profiles.length) return enter("noProfile");
    S.profiles = profiles;
    const saved = localStorage.getItem(PROFILE_KEY);
    const id = (profiles.find((p) => p.id === saved) || profiles[0]).id;
    const p = await call("GET", `/api/v1/profiles/${id}`);
    if (p.status === 404 && attempt < 2) { localStorage.removeItem(PROFILE_KEY); return loadAll(attempt + 1); }
    if (p.status !== 200) return enter("corrupt", p.body.error || "프로파일을 읽지 못했어요.");
    S.profile = p.body.profile;
    S.layout = S.profile.layouts[S.device];
    if (!S.layout) return enter("corrupt", "이 기기 종류의 배치가 없어요.");
    localStorage.setItem(PROFILE_KEY, S.profile.id);
    await loadCommands();
    stopAllTimers(); S.folderId = null; S.sw = {};
    S.pageId = S.layout.pages[0]?.id || null; S.mode = "use"; S.editDevice = S.device; S.run = {}; S.hint = ""; S.offline = false;
    resetEdit(true);
    enter("board");
  }, () => enter("connFail"));
}

// 명령 목록과 저장소 목록(④). 저장소 목록이 손상이면 저장소가 필요한 버튼만 "연결 안 됨"이 된다.
async function fetchCommands(profile) {
  const c = await call("GET", `/api/v1/commands?adapter=${encodeURIComponent(profile.adapter)}`);
  const out = { ok: c.status === 200, cmds: new Map((c.body.commands || []).map((x) => [x.cid, x])), repos: null, reposError: "" };
  if (profile.adapter === "vscode") {
    const r = await call("GET", "/api/v1/repos");
    out.repos = r.status === 200 ? new Map((r.body.repos || []).map((x) => [x.repoId, x.name])) : null;
    out.reposError = r.status === 200 ? "" : String(r.body.error || "저장소 목록을 읽지 못했어요.");
  }
  return out;
}
let cmdsSeq = 0, cmdsInflight = null;
async function loadCommands() {
  const profile = S.profile;
  ++cmdsSeq;
  const { cmds, repos, reposError } = await fetchCommands(profile);
  if (S.profile === profile) Object.assign(S, { cmds, repos, reposError });
}
// 명령·저장소 목록만 다시 읽는다(E3-D6). 배치·선택·저장 상태는 건드리지 않고, 자동 실행하지 않는다.
function refreshCommands() {
  if (S.phase !== "board" || S.offline || S.profile?.adapter !== "vscode") return Promise.resolve();
  if (cmdsInflight) return cmdsInflight; // 연타로 조회가 쌓이지 않게 한다
  const profile = S.profile, seq = ++cmdsSeq;
  const task = guard(async () => {
    const got = await fetchCommands(profile);
    if (S.profile !== profile || cmdsSeq !== seq || S.phase !== "board") return; // 늦은 응답은 버린다
    if (!got.ok) return; // 기존 목록 유지
    S.cmds = got.cmds; S.repos = got.repos; S.reposError = got.reposError;
    const el = document.activeElement;
    if (S.mode === "edit" && el && root.contains(el) && /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)) return; // 입력 중에는 그리지 않는다
    render();
  }, () => { if (S.profile === profile) goOffline(); }).finally(() => { if (cmdsInflight === task) cmdsInflight = null; });
  cmdsInflight = task;
  return task;
}
// 배치를 다시 읽는다(③). 자동으로 다시 실행하지 않는다.
async function reloadLayout() {
  if (S.mode === "edit" || S.save.dirty) return; // 편집 중에는 저장되지 않은 편집을 덮지 않는다(충돌은 저장 경로가 처리)
  const profile = S.profile, layout = S.layout, seq = profileSeq;
  const current = () => S.phase === "board" && S.mode === "use" && profileSeq === seq && S.profile === profile && S.layout === layout;
  await guard(async () => {
    const p = await call("GET", `/api/v1/profiles/${profile.id}`);
    if (!current()) return;
    if (p.status === 404) { localStorage.removeItem(PROFILE_KEY); return loadAll(); }
    if (p.status !== 200) return;
    S.profile = p.body.profile; S.layout = S.profile.layouts[S.mode === "edit" ? S.editDevice : S.device];
    if (!S.layout.pages.some((x) => x.id === S.pageId)) S.pageId = S.layout.pages[0]?.id || null;
    render();
  }, () => { if (current()) goOffline(); });
}
function goOffline() { S.offline = true; render(); }

// 다시 연결(D1-D10): 끊김 중일 때만 한 번 확인한다.
async function reconnect() {
  if (S.phase === "connFail") return boot();
  if (!S.offline) return;
  await guard(async () => {
    const { body } = await call("GET", "/api/v1/status");
    if (!body.paired) return goPair();
    await loadCommands();
    S.offline = false; // 필요한 요청이 모두 끝난 뒤에만 끊김 상태를 푼다
    for (const [id, r] of Object.entries(S.run)) if (r.stalled) { r.stalled = false; poll(id, r); }
    render();
    if (S.save.dirty && S.save.state === "fail") flushSave(); // 저장 안 된 편집은 다시 보낸다
  }, () => { S.offline = true; render(); }); // 중간에 끊기면 다시 시도할 수 있게 유지
}
addEventListener("online", reconnect);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") reconnect(); });

// ---------- 키 판정 ----------
const pageOf = () => S.layout.pages.find((p) => p.id === S.pageId) || S.layout.pages[0];
const findButton = (id) => [...S.layout.pages, ...(S.layout.folders || [])].flatMap((g) => g.slots).find((b) => b && b.id === id);

function keyName(b) {
  if (b.label) return b.label;
  const a = b.action;
  if (a.type === "command") return S.cmds.get(a.cid)?.name || a.cid;
  if (a.type === "folder") return folderList().find((f) => f.id === a.folderId)?.name || TYPE_NAMES.folder;
  if (a.type === "profile") return S.profiles.find((p) => p.id === a.profileId)?.name || TYPE_NAMES.profile;
  if (a.type === "page") return S.layout.pages.find((p) => p.id === a.pageId)?.name || TYPE_NAMES.page;
  if (a.type === "brightness") return `밝기 ${a.level}%`;
  if (a.type === "website") { try { return new URL(a.url).hostname; } catch { return TYPE_NAMES.website; } }
  return TYPE_NAMES[a.type] || a.type;
}
// 누를 수 없는 이유: { text: 키 안 짧은 문구, reason: 안내 줄 문장 } 또는 null
function disabledInfo(b) {
  const a = b.action;
  if (DEVICE_ONLY.includes(a.type)) return deviceOff(a);
  if (S.offline) return { text: "PC 연결 끊김", reason: "에이전트에 연결되지 않았어요. 다시 연결하세요." };
  if (a.type === "command") {
    const cmd = S.cmds.get(a.cid);
    if (!cmd || !cmd.available) return unavailableInfo(cmd);
    if (S.profile.adapter === "vscode" && a.repoId && !(S.repos && S.repos.has(a.repoId))) return { text: "연결 안 됨", reason: "고른 저장소를 이 PC에서 찾을 수 없어요." };
    if (cmd.needsRepo === true && !a.repoId) return { text: "저장소 미선택", reason: "편집 모드에서 이 버튼의 저장소를 고르세요." };
  }
  return null;
}

const NO_REPOS_TEXT = "쓸 수 있는 저장소가 없어요. Mac 메뉴바 아이콘 → 저장소 관리…에서 + 저장소 추가…를 눌러 git 폴더를 고르세요.";
const REASONS = {
  CLI_OR_SKILL_MISSING: { text: "도구 미설치", reason: "PR 리뷰에 필요한 도구(gh·AI CLI·pr-review-fix 스킬) 중 이 PC에 없는 것이 있어요. 설치한 뒤 다시 누르세요." },
  CONFIG_DIR_MISSING: { text: "config 없음", reason: "PC에 ~/config 폴더(또는 SDS_CONFIG_DIR)가 없어 실행할 수 없어요. 폴더를 준비한 뒤 다시 누르세요." },
};
// 명령을 쓸 수 없는 사유(E3b §5.2). reason이 없거나 모르는 코드면 일반 문구다.
function unavailableInfo(cmd) {
  const code = cmd && cmd.reason;
  if (code === "NO_REPOS") return S.reposError ? { text: "연결 안 됨", reason: S.reposError } : { text: "저장소 없음", reason: NO_REPOS_TEXT };
  if (typeof code === "string" && Object.hasOwn(REASONS, code)) return REASONS[code];
  return { text: "연결 안 됨", reason: "이 PC에서 지금 쓸 수 없는 명령이에요." };
}

// ---------- 실행 ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FAIL_TEXT = { LAYOUT_CONFLICT: "배치를 다시 불러왔어요", NOT_FOUND: "배치를 다시 불러왔어요", COMMAND_UNAVAILABLE: "연결 안 됨", ADAPTER_MISMATCH: "연결 안 됨", ALREADY_RUNNING: "이미 실행 중", QUEUE_FULL: "잠시 뒤 다시", TARGET_NOT_FOREGROUND: "키를 보내지 않았어요", INPUT_FAILED: "입력 실패", EXECUTION_TIMEOUT: "시간 초과" };

async function press(id, confirmToken) {
  if (S.mode === "edit") return; // 편집 모드의 칸 선택은 edit.js
  const b = findButton(id);
  if (!b) return;
  const off = disabledInfo(b);
  if (off) {
    S.hint = off.reason; render();
    if (b.action.type === "command") await recheckHint(id, off.reason);
    return;
  }
  if (S.run[id]?.state === "busy" && !confirmToken) return; // 같은 키 연타 방지(S-14)
  if (DEVICE_ONLY.includes(b.action.type)) return pressDevice(b); // 기기 동작은 서버로 보내지 않는다
  S.hint = "";
  const mine = (S.run[id] = { state: "busy", text: "" });
  setTimeout(() => { if (S.run[id] === mine && mine.state === "busy" && !mine.text) { mine.text = "처리 중"; render(); } }, 1000);
  render();
  const req = { profileId: S.profile.id, device: S.device, buttonId: id, revision: S.layout.revision, requestId: uuid() };
  if (confirmToken) req.confirmToken = confirmToken;
  await guard(async () => {
    const { status, body } = await call("POST", "/api/v1/press", req);
    if (S.run[id] !== mine) return;
    await settle(id, mine, status, body, !!confirmToken);
  }, () => {
    if (S.run[id] !== mine) return;
    mine.state = "fail"; mine.text = "PC 연결 끊김";
    if (S.modal?.id === id) closeModal(false);
    goOffline();
  });
}

async function settle(id, mine, status, body, wasConfirm) {
  const fail = (text, hint) => { mine.state = "fail"; mine.text = text; if (hint) S.hint = hint; };
  if (status === 200) {
    mine.state = "ok"; mine.text = "실행됨";
    if (body.state === 0 || body.state === 1) S.sw[id] = body.state; // 스위치가 다음에 실행할 쪽
    setTimeout(() => { if (S.run[id] === mine && mine.text === "실행됨") { delete S.run[id]; render(); } }, 2000);
  } else if (status === 202) {
    if (S.modal?.id === id) closeModal(false);
    mine.runId = body.runId; mine.text = "";
    poll(id, mine);
  } else if (body.code === "CONFIRM_REQUIRED") {
    delete S.run[id];
    if (S.mode === "edit") return render(); // 편집 모드로 바뀐 뒤 도착한 확인 요청은 열지 않는다
    const c = body.confirm || {};
    const next = { id, token: c.token, title: body.error, files: c.files || [], note: wasConfirm ? "변경 내용이 바뀌었어요. 다시 확인하세요." : "", busy: false };
    if (wasConfirm) S.modal = next; else openModal(next);
    S.focus = '[data-f="close"]';
  } else {
    if (S.modal?.id === id) closeModal(false);
    const code = body.code;
    if (code === "NOT_PAIRED") return;
    if (code === "STEP_FAILED") fail(`${body.failedStep}단계 실패`, body.error);
    else fail(FAIL_TEXT[code] || "실행 실패", code === "LAYOUT_CONFLICT" || code === "NOT_FOUND" ? "배치가 바뀌어 최신 배치를 불러왔어요. 다시 누르세요." : body.error);
    if (code === "LAYOUT_CONFLICT" || code === "NOT_FOUND") reloadLayout();
    if (code === "COMMAND_UNAVAILABLE" || code === "ADAPTER_MISMATCH") unavailableRecheck(id, mine);
  }
  render();
}

// 실행이 COMMAND_UNAVAILABLE로 거절되면 목록을 다시 읽고, 키가 비활성이면 짧은 사유를 보인다(실패 표시를 지운다).
async function unavailableRecheck(id, mine) {
  if (S.profile.adapter !== "vscode") return guard(async () => { await loadCommands(); render(); }, goOffline); // 사유가 없는 어댑터는 기존 그대로
  await refreshCommands();
  const b = findButton(id);
  const off = b && b.action.type === "command" ? disabledInfo(b) : null;
  if (!off || S.run[id] !== mine) return;
  delete S.run[id]; S.hint = off.reason; render();
}
// 비활성 키를 누른 뒤 목록을 다시 읽어 안내를 새 사유로 바꾼다. 풀렸어도 자동 실행하지 않는다.
async function recheckHint(id, shown) {
  const profile = S.profile;
  await refreshCommands();
  if (S.profile !== profile || S.hint !== shown) return; // 그 사이 다른 안내로 바뀌었다
  const b = findButton(id);
  if (!b) return;
  const off = disabledInfo(b);
  const next = off ? off.reason : "이제 쓸 수 있어요. 다시 누르세요.";
  if (next !== shown) { S.hint = next; render(); }
}

// Git 진행(⑦): 1초마다 확인한다.
async function poll(id, mine) {
  while (S.run[id] === mine && !mine.stalled) {
    await sleep(1000);
    if (S.run[id] !== mine) return;
    let r;
    try { r = await call("GET", `/api/v1/runs/${mine.runId}`); } catch (e) {
      if (e === NET) { mine.stalled = true; goOffline(); }
      return;
    }
    if (r.status === 404) { mine.state = "fail"; mine.text = "결과를 확인할 수 없어요"; return render(); }
    const run = r.body.run;
    if (!run) return;
    mine.text = run.message || "";
    if (run.status === "succeeded") mine.state = "ok";
    if (run.status === "failed") mine.state = "fail";
    render();
    if (run.status !== "running") return;
  }
}

// ---------- 확인 창 ----------
const backFocus = (m) => (m.back || `[data-f="key:${m.id}"]`);
function openModal(m) {
  if (S.mode === "edit") ++editProfileSeq;
  if (!history.state?.modal) history.pushState({ modal: 1 }, "");
  S.modal = m;
}
function closeModal(restore = true) {
  const m = S.modal;
  if (m?.kind === "delprofile" && m.busy) return; // 삭제와 대체 배치 조회가 끝날 때까지 편집을 막는다
  if (m?.prev) { S.modal = m.prev; S.focus = backFocus(m); return render(); } // 겹친 창은 아래 창으로 돌아간다
  S.modal = null;
  if (history.state?.modal) history.back();
  if (restore && m) S.focus = backFocus(m);
  render();
}
addEventListener("popstate", () => {
  const m = S.modal;
  if (!m) return;
  if (m.kind === "delprofile" && m.busy) {
    if (!history.state?.modal) history.pushState({ modal: 1 }, "");
    return;
  }
  S.focus = backFocus(m.prev || m); S.modal = null; render();
});
function confirmRun() {
  const m = S.modal;
  if (!m || m.busy) return;
  m.busy = true; m.note = "";
  render();
  press(m.id, m.token);
}

// ---------- 그리기 ----------
const iconBtn = (name, label, act, extra = "") => `<button class="iconbtn" type="button" aria-label="${label}" title="${label}" data-act="${act}" data-f="${act}" ${extra}>${iconSvg(name)}</button>`;

function pairView() {
  return `<main class="center"><h2>PC에 연결</h2><p>PC에서 에이전트를 열어 콘솔에 표시된 6자리 코드를 확인하세요.</p>
    <form data-form="pair"><label>연결 코드
      <input id="code" data-f="code" aria-describedby="pair-message" name="code" inputmode="numeric" autocomplete="off" pattern="[0-9]{6}" minlength="6" maxlength="6" required value="${esc(S.code)}"></label>
      <button class="primary" ${S.pairBusy ? "disabled" : ""}>연결</button></form>
    <p id="pair-message" class="${S.pairErr ? "negative" : ""}" role="status">${esc(S.pairMsg)}</p></main>`;
}
function messageView(title, text, buttonLabel, act) {
  return `<main class="center"><h2>${esc(title)}</h2><p role="status">${esc(text)}</p>${buttonLabel ? `<button class="primary" type="button" data-act="${act}" data-f="${act}">${buttonLabel}</button>` : ""}</main>`;
}
function frame(bodyHtml, withToggle) {
  const edit = S.mode === "edit";
  const toggle = withToggle ? iconBtn(edit ? "panel" : "pencil", edit ? "사이드바 접기 · 사용 모드" : "사이드바 펼치기 · 편집 모드", "toggle", `aria-expanded="${edit}"`) : "";
  const head = edit && withToggle ? editHeader() : !edit && S.profile && withToggle ? `<strong class="profile">${esc(S.profile.name)}</strong>` : "";
  return `<div class="app${edit ? " is-edit" : ""}"><header class="bar">${toggle}${head}</header>${bodyHtml}</div>`;
}
function keyView(b, i) {
  if (S.mode === "edit") return editKeyView(b, i);
  if (!b) return `<button class="key empty" type="button" disabled aria-label="${i + 1}번 빈 칸" data-align-group="keys:height"></button>`;
  const r = S.run[b.id];
  const off = disabledInfo(b);
  const dev = deviceText(b);
  const bare = b.action.type === "pageIndicator" && !b.label && !r; // 이름이 없는 표시기는 번호만 크게 보인다
  const text = bare ? "" : r ? r.text : off?.text || dev;
  const busy = r?.state === "busy";
  const aria = off || busy ? ' aria-disabled="true"' : "";
  const icon = TYPE_ICONS[b.action.type] || "action";
  return `<button class="key" type="button" data-act="key" data-id="${esc(b.id)}" data-f="key:${esc(b.id)}"${aria}${r ? ` data-run="${r.state}"` : ""} data-align-group="keys:height">
    ${iconSvg(icon)}<span class="key-copy"><strong${bare ? ' class="mono"' : ""}>${esc(bare ? dev : keyName(b))}</strong>${text ? `<span class="key-state"${text === dev ? "" : ' role="status"'}>${esc(text)}</span>` : ""}</span></button>`;
}
function boardView() {
  const page = pageOf(), group = activeGroup(), inFolder = !!S.folderId;
  const { cols, rows } = S.layout;
  const edit = S.mode === "edit";
  const cells = Array.from({ length: cols * rows }, (_, i) => keyView(group?.slots[i] || null, i)).join("");
  const empty = !group || !group.slots.some(Boolean);
  const hint = S.hint || (empty ? (inFolder ? (edit ? "이 폴더는 비어 있어요. 빈 칸을 누르고 동작을 고르세요." : "이 폴더는 비어 있어요. 사이드바를 열어 동작을 넣으세요.") : edit ? "빈 칸을 누르고 ‘명령 실행’을 고르세요." : "사이드바를 열어 첫 동작을 넣으세요.") : edit ? "편집 중 — 칸을 눌러 설정 (실행 안 됨)" : "");
  const notice = (S.offline ? `<div class="notice"><span class="negative">에이전트에 연결되지 않았어요.</span><button type="button" data-act="reconnect" data-f="reconnect">다시 연결</button></div>` : "") + (edit ? undoView() : "");
  const tabs = S.layout.pages.map((p, i) => `<button type="button" title="${esc(p.name)}" aria-label="${esc(p.name)}" data-act="page" data-id="${esc(p.id)}" data-f="page:${esc(p.id)}"${p.id === page?.id ? ' aria-current="page"' : ""}>${String(i + 1).padStart(2, "0")}</button>`).join("");
  const pages = inFolder ? folderBar(edit) : `<nav class="pages" aria-label="페이지"${edit ? ' data-align-group="deck:top"' : ""}><div class="page-wrap"><button class="rail left" type="button" aria-label="이전 페이지 목록" title="이전 페이지 목록" data-act="rail-left" hidden>${iconSvg("chevL")}</button><div class="page-list">${tabs}</div><button class="rail right" type="button" aria-label="다음 페이지 목록" title="다음 페이지 목록" data-act="rail-right" hidden>${iconSvg("chevR")}</button></div>${edit ? pageTools() : ""}</nav>`;
  const palette = edit ? paletteView() : "";
  return frame(`<div class="layout">${palette}<div class="work">${pages}<div class="surface">${notice}${hint ? `<p class="instruction${edit ? " band" : ""}" role="status">${esc(hint)}</p>` : ""}<div class="keys" style="--cols:${cols}" aria-label="버튼 격자">${cells}</div></div></div></div>`, true);
}
function modalView() {
  const m = S.modal;
  if (!m) return "";
  if (m.kind) return editDialog(m);
  const list = m.files.length ? `<ul>${m.files.map((f) => `<li>${esc(f)}</li>`).join("")}</ul>` : "";
  return `<div class="overlay"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title"><div class="dialog-head"><h3 id="dlg-title">${esc(m.title)}</h3>${iconBtn("close", "닫기", "modal-close").replace('data-f="modal-close"', 'data-f="close"')}</div>
    ${list}${m.note ? `<p class="negative" role="status">${esc(m.note)}</p>` : ""}<div class="foot"><button class="primary" type="button" data-act="confirm-run" data-f="confirm-run" ${m.busy ? "disabled" : ""}>${m.busy ? "저장하는 중…" : "원격에 저장"}</button></div></section></div>`;
}

function render() {
  const reveal = S.reveal; S.reveal = false; // 칸 선택·배치·동작 들기 직후 한 번만 화면 안으로(자동 저장 렌더는 스크롤하지 않는다)
  const active = document.activeElement;
  const focusKey = active && root.contains(active) ? active.dataset.f : "";
  const caret = active && active.setSelectionRange && active.selectionStart != null ? [active.selectionStart, active.selectionEnd] : null;
  const scroll = root.querySelector(".page-list")?.scrollLeft || 0;
  const wait = (text) => frame(`<main class="center"><p class="wait" role="status">${S.slow ? text : ""}</p></main>`, false);
  let html;
  switch (S.phase) {
    case "pair": html = pairView(); break;
    case "connFail": html = messageView("PC에 연결하지 못했어요", "PC에 연결하지 못했어요. 에이전트가 켜져 있는지 확인하세요.", "다시 연결", "reconnect"); break;
    case "corrupt": html = messageView("저장 파일을 읽지 못했어요", S.error, "다시 시도", "retry"); break;
    case "noProfile": html = messageView("프로파일이 없어요", "사용할 수 있는 프로파일이 없어요. PC 에이전트의 프로파일 저장 폴더를 확인한 뒤 다시 시도하세요.", "다시 시도", "retry"); break;
    case "board": html = boardView(); break;
    case "loading": html = wait("배치를 불러오는 중…"); break;
    default: html = `<main class="center"><p class="wait" role="status">${S.slow ? "PC에 연결하는 중…" : ""}</p></main>`;
  }
  root.innerHTML = `<div id="shell"${S.modal || S.asleep ? " inert" : ""}>${html}</div>${modalView()}${overlaysView()}`;
  const list = root.querySelector(".page-list");
  if (list) {
    list.scrollLeft = scroll;
    list.querySelector("[aria-current]")?.scrollIntoView({ inline: "nearest", block: "nearest" });
    list.addEventListener("scroll", updateRails, { passive: true });
    updateRails();
  }
  const target = (S.focus && root.querySelector(S.focus)) || (focusKey ? [...root.querySelectorAll("[data-f]")].find((e) => e.dataset.f === focusKey) : null);
  S.focus = "";
  if (reveal) { const st = root.querySelector(".palette .settings"); if (st) { st.scrollIntoView({ block: "nearest" }); st.previousElementSibling?.scrollIntoView({ block: "nearest" }); } }
  (target && !target.disabled ? target : root.querySelector(".dialog button:not(:disabled), .dialog input:not(:disabled)"))?.focus({ preventScroll: true });
  if (caret && target?.dataset.f === focusKey && target.setSelectionRange) try { target.setSelectionRange(...caret); } catch { /* 숫자 입력 등은 선택 범위가 없다 */ }
}
// 가로 레일: 이동할 수 있는 쪽의 원형 버튼만 보인다.
function updateRails() {
  const list = root.querySelector(".page-list");
  if (!list) return;
  const max = list.scrollWidth - list.clientWidth;
  root.querySelector(".rail.left").hidden = list.scrollLeft <= 1;
  root.querySelector(".rail.right").hidden = max <= 1 || list.scrollLeft >= max - 1;
}
addEventListener("resize", () => S.phase === "board" && updateRails());

// ---------- 이벤트 ----------
root.addEventListener("click", (e) => {
  const el = e.target.closest("[data-act]");
  if (!el) return;
  const act = el.dataset.act;
  if (act === "key") return press(el.dataset.id);
  if (act === "page") return gotoPage(el.dataset.id);
  if (act === "toggle") return toggleMode();
  if (act === "reconnect") return reconnect();
  if (act === "retry") return loadAll();
  if (act === "modal-close") return closeModal();
  if (act === "confirm-run") return confirmRun();
  if (act === "rail-left" || act === "rail-right") {
    const list = root.querySelector(".page-list");
    list.scrollBy({ left: (act === "rail-left" ? -1 : 1) * list.clientWidth * 0.8, behavior: "smooth" });
    return;
  }
  editClick(act, el);
});
const menuTrigger = () => S.menu === "profile" ? '[data-f="profile"]' : '[data-f="menu-btn"]';
function closeMenu() { S.focus = menuTrigger(); S.menu = ""; render(); }
// 메뉴 밖의 빈 곳을 눌러도 닫는다
root.addEventListener("click", (e) => { if (S.menu && !e.target.closest("[data-act], .menu")) closeMenu(); });
root.addEventListener("change", (e) => editChange(e.target));
root.addEventListener("input", (e) => { if (e.target.id === "code") S.code = e.target.value; else editInput(e.target); });
root.addEventListener("submit", async (e) => {
  if (e.target.dataset.form !== "pair") return editSubmit(e);
  e.preventDefault();
  S.pairBusy = true; S.pairMsg = "연결하는 중…"; S.pairErr = false; render();
  const fail = (text) => { S.pairBusy = false; S.pairMsg = text; S.pairErr = true; S.focus = '[data-f="code"]'; render(); };
  await guard(async () => {
    const { status, body } = await call("POST", "/api/v1/pair", { code: S.code, deviceName: deviceName() });
    if (status !== 200) return fail(body.error || "연결하지 못했어요.");
    S.code = ""; S.pairBusy = false; S.pairMsg = ""; loadAll();
  }, () => fail("PC에 연결하지 못했어요. 에이전트가 켜져 있는지 확인하세요."));
});
document.addEventListener("keydown", (e) => {
  if (!S.modal) {
    if (e.key === "Escape" && S.menu) { e.preventDefault(); closeMenu(); return; }
    const trigger = e.target.closest('[data-f="profile"], [data-f="menu-btn"]');
    const arrow = e.key === "ArrowDown" || e.key === "ArrowUp";
    if (arrow && trigger && trigger.getAttribute("aria-expanded") === "false") {
      trigger.click();
      if (e.key === "ArrowUp") [...root.querySelectorAll('.menu [role^="menuitem"]')].at(-1)?.focus();
      e.preventDefault();
      return;
    }
    if (!S.menu || (!trigger && !e.target.closest(".menu")) || (!arrow && e.key !== "Home" && e.key !== "End")) return;
    const items = [...root.querySelectorAll('.menu [role^="menuitem"]')];
    if (!items.length) return;
    const i = items.indexOf(document.activeElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? items.length - 1
      : e.key === "ArrowDown" ? (i + 1) % items.length : (i <= 0 ? items.length - 1 : i - 1);
    e.preventDefault();
    items[next].focus();
    return;
  }
  if (e.key === "Escape") { e.preventDefault(); return closeModal(); }
  if (e.key !== "Tab") return; // 창 안에서만 Tab이 돈다(S-03)
  const items = [...root.querySelectorAll(".dialog button:not(:disabled), .dialog input:not(:disabled), .dialog select:not(:disabled), .dialog [data-step-i]")];
  if (!items.length) return;
  const i = items.indexOf(document.activeElement);
  const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i === items.length - 1 ? 0 : i + 1);
  e.preventDefault(); items[next].focus();
});
function deviceName() {
  const ua = navigator.userAgent || "";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Macintosh|Mac OS X/.test(ua)) return "Mac"; // iPad가 Mac으로 보일 수 있다
  if (/Windows/.test(ua)) return "Windows";
  return "기기";
}

boot();
