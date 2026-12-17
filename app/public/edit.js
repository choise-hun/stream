// 편집 모드 (V1-D1b): 사이드바·배치·자리 바꾸기·비우기·자동 저장·충돌·페이지·설정·전환.
// app.js보다 먼저 불러온다. 전역 S·call·render 등은 호출 시점에 app.js에서 가져온다.
"use strict";
const DEVICE_LABELS = { phone: "폰", tablet: "태블릿", desktop: "데스크탑" };
const MAX_PAGES = 50;
const ID_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const isLoopback = () => ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);
const selectedGroup = () => { const g = activeGroup(); return S.sel && g && S.sel.groupId === g.id ? g : null; };
const selectedButton = () => selectedGroup()?.slots[S.sel.i] || null;

// ---------- ID·배치 도우미 ----------
function takenIds(L) {
  const ids = new Set();
  for (const g of [...L.pages, ...(L.folders || [])]) { ids.add(g.id); for (const b of g.slots) if (b) ids.add(b.id); }
  return ids;
}
function makeId(prefix, taken) {
  for (;;) {
    const id = prefix + [...crypto.getRandomValues(new Uint8Array(10))].map((x) => ID_CHARS[x % 62]).join("");
    if (!taken.has(id)) { taken.add(id); return id; }
  }
}
const ensure = (page, i) => { while (page.slots.length <= i) page.slots.push(null); };
// 살아 있는 페이지(validIds)를 가리키지 않는 page 동작 버튼들. skipPageId 페이지 자신의 버튼은 센 대상이 아니다.
function danglingRefs(L, validIds, skipPageId) {
  const out = [];
  for (const g of [...L.pages, ...(L.folders || [])]) {
    if (g.id === skipPageId) continue;
    g.slots.forEach((b, i) => { if (b && b.action.type === "page" && !validIds.has(b.action.pageId)) out.push({ g, i }); });
  }
  return out;
}
const clearDangling = (L) => { const refs = danglingRefs(L, new Set(L.pages.map((p) => p.id))); refs.forEach(({ g, i }) => { g.slots[i] = null; }); return refs.length; };

// ---------- 편집 상태 ----------
function resetEdit(all) {
  S.sel = null; S.armed = false; S.swap = false; S.undo = null; S.menu = ""; S.draft = null;
  if (all) { clearTimeout(S.save.timer); S.save = { state: "idle", dirty: false, inflight: false, timer: 0, msg: "", rev: 0, p: null }; }
}
const touch = () => { S.undo = null; S.hint = ""; root.querySelector(".undo")?.remove(); };

// ---------- 자동 저장 (D1-D6·D1-D7) ----------
let editChangeSeq = 0;
function markDirty() {
  ++editChangeSeq;
  const sv = S.save;
  sv.dirty = true;
  if (sv.state === "conflict") return paintSave(); // 자동으로 덮지 않는다. 새 편집은 막지 않고 저장만 멈춘다
  sv.state = "saving";
  clearTimeout(sv.timer);
  sv.timer = setTimeout(flushSave, 500);
  paintSave();
}
function flushSave() {
  const sv = S.save;
  if (sv.inflight || !sv.dirty || sv.state === "conflict") return sv.p || Promise.resolve();
  return (sv.p = doSave(sv));
}
async function doSave(sv) {
  clearTimeout(sv.timer);
  const pid = S.profile.id, dev = S.editDevice, target = S.profile.layouts[dev];
  const { revision, ...rest } = target;
  sv.dirty = false; sv.inflight = true; sv.state = "saving";
  paintSave();
  let res;
  try { res = await call("PUT", `/api/v1/profiles/${pid}/layouts/${dev}`, { baseRevision: revision, layout: rest }); } catch (e) {
    sv.inflight = false;
    if (e === STOP || sv !== S.save) return;
    if (e !== NET) throw e;
    sv.dirty = true; sv.state = "fail"; sv.msg = "";
    return goOffline();
  }
  sv.inflight = false;
  if (sv !== S.save) return;
  const { status, body } = res;
  if (status === 200) {
    target.revision = body.revision;
    if (sv.dirty) return flushSave(); // 저장 중에 바뀐 것은 새 리비전으로 다시 보낸다
    sv.state = "saved"; sv.msg = "";
  } else if (status === 409 && body.code === "LAYOUT_CONFLICT") {
    sv.dirty = true; sv.state = "conflict"; sv.rev = body.revision;
  } else { sv.dirty = true; sv.state = "fail"; sv.msg = body.error || ""; }
  paintSave();
}
// 전환 전에 남은 저장을 모두 보낸다. 실패·충돌이면 false(전환하지 않는다).
async function flushNow() {
  const sv = S.save;
  for (let n = 0; n < 6; n++) {
    if (sv.inflight) await sv.p;
    else if (sv.dirty && sv.state !== "conflict") await flushSave();
    if (S.phase !== "board" || sv !== S.save) return false;
    if (sv.state === "conflict" || sv.state === "fail") return false;
    if (!sv.dirty && !sv.inflight) return true;
  }
  return false;
}
function saveView() {
  const sv = S.save;
  if (sv.state === "saving") return "<p>저장 중…</p>";
  if (sv.state === "saved") return "<p>저장됨</p>";
  if (sv.state === "fail") return `<p class="negative">저장에 실패했어요. 편집 내용은 남아 있어요.${sv.msg ? ` ${esc(sv.msg)}` : ""}</p><button type="button" data-act="save-retry" data-f="save-retry">다시 저장</button>`;
  if (sv.state === "conflict") return `<p class="negative">다른 화면에서 먼저 저장했어요.</p><button type="button" data-act="conflict-reload" data-f="conflict-reload">최신 배치 불러오기</button><button type="button" data-act="conflict-apply" data-f="conflict-apply">내 편집 다시 적용</button>`;
  return "";
}
// 저장 줄만 다시 그린다(입력 중인 칸을 건드리지 않는다)
function paintSave() {
  const el = root.querySelector(".save-status");
  if (!el) return;
  const had = el.contains(document.activeElement) ? document.activeElement.dataset.f : "";
  el.innerHTML = saveView();
  if (had) el.querySelector(`[data-f="${had}"]`)?.focus();
}
async function conflictReload() {
  const sv = S.save, seq = editChangeSeq;
  const isCurrent = () => S.phase === "board" && S.mode === "edit" && sv === S.save && sv.state === "conflict";
  await guard(async () => {
    const p = await call("GET", `/api/v1/profiles/${S.profile.id}`);
    if (!isCurrent()) return;
    if (seq !== editChangeSeq) { S.hint = "새 편집이 있어 배치를 다시 불러오지 않았어요."; return render(); }
    if (p.status !== 200) { S.save.msg = p.body.error || ""; S.save.state = "fail"; return paintSave(); }
    S.profile = p.body.profile; S.layout = S.profile.layouts[S.editDevice];
    if (!S.layout.pages.some((x) => x.id === S.pageId)) S.pageId = S.layout.pages[0]?.id || null;
    resetEdit(true); S.hint = ""; render();
  }, () => { if (isCurrent() && seq === editChangeSeq) goOffline(); });
}
function conflictApply() {
  ++editChangeSeq;
  const sv = S.save;
  S.profile.layouts[S.editDevice].revision = sv.rev; // 내 배치 전체로 최신 리비전을 덮어쓴다(Q4)
  sv.state = "saving"; sv.dirty = true;
  flushSave();
}

// ---------- 모드·페이지·기기 전환 (프로파일 전환은 profiles.js) ----------
async function toggleMode() {
  S.menu = "";
  if (S.mode === "edit") {
    if (!(await flushNow())) return render();
    S.mode = "use"; S.editDevice = S.device; S.layout = S.profile.layouts[S.device];
    if (!S.layout.pages.some((x) => x.id === S.pageId)) S.pageId = S.layout.pages[0]?.id || null;
    resetEdit(false);
    if (S.save.state === "saved") S.save.state = "idle";
  } else {
    ++profileSeq;
    S.mode = "edit"; S.editDevice = S.device;
    stopAllTimers(); S.asleep = false; // 편집 중 타이머 정합성·잠자기 해제(D2-D12·D14). 밝기는 유지한다
    if (S.modal) closeModal(false); // 열려 있던 확인 창은 닫는다
    refreshCommands(); // 저장소를 새로 등록했을 수 있다. 화면 전환을 기다리게 하지 않는다
  }
  ++editProfileSeq;
  S.hint = "";
  for (const [id, r] of Object.entries(S.run)) if (r.state !== "busy") delete S.run[id];
  render();
}
function gotoPage(id) {
  S.pageId = id; S.folderId = null; S.sw = {}; S.hint = ""; resetEdit(false);
  for (const [k, r] of Object.entries(S.run)) if (r.state !== "busy") delete S.run[k];
  render();
}
async function switchDevice(d) {
  if (d === S.editDevice) return;
  if (!(await flushNow())) return render();
  const lay = S.profile.layouts[d];
  if (!lay) { S.hint = "이 기기 종류의 배치가 없어요."; return render(); }
  S.editDevice = d; S.layout = lay; S.pageId = lay.pages[0]?.id || null; S.folderId = null; S.sw = {}; S.hint = ""; resetEdit(false);
  if (S.save.state === "saved") S.save.state = "idle";
  render();
}
// ---------- 칸 조작 ----------
function editCell(i) {
  const g = activeGroup();
  if (!g) return;
  const b = g.slots[i] || null;
  S.menu = "";
  if (S.swap && S.sel) {
    const from = S.sel.i;
    S.swap = false; S.hint = "";
    if (from !== i) {
      touch(); ensure(g, Math.max(from, i));
      [g.slots[from], g.slots[i]] = [g.slots[i], g.slots[from]];
      S.sel = { groupId: g.id, i }; markDirty();
    }
    S.focus = `[data-f="cell:${i}"]`;
    return render();
  }
  if (S.armed && !b) return place(i, S.armed);
  S.armed = false; S.hint = ""; S.draft = null; S.sel = { groupId: g.id, i };
  if (b) revealAction(b.action.type);
  S.focus = `[data-f="cell:${i}"]`;
  render();
}
// 동작을 칸에 넣는다. 서버 검사를 바로 통과하는 초기값으로 넣고 버튼 이름 칸으로 초점을 옮긴다(D1-D12·D2-D6).
function place(i, type = "command") {
  const g = activeGroup(), made = newAction(type);
  S.armed = false;
  if (made.err) { S.hint = made.err; return render(); }
  touch(); ensure(g, i);
  g.slots[i] = { id: makeId("b", takenIds(S.layout)), label: "", action: made.action };
  S.sel = { groupId: g.id, i }; S.draft = null; S.focus = '[data-f="label"]';
  revealAction(type);
  if (made.note) S.hint = made.note;
  markDirty(); render();
}
function armAction(type = "command") {
  S.swap = false;
  if (selectedGroup() && !selectedButton()) return place(S.sel.i, type);
  S.armed = S.armed === type ? false : type; S.hint = S.armed ? "넣을 칸을 고르세요." : "";
  if (S.armed) revealAction(type);
  render();
}
function clearCell() {
  const g = selectedGroup(), b = selectedButton();
  if (!b) return;
  touch(); S.swap = false;
  S.undo = { groupId: g.id, i: S.sel.i, b };
  g.slots[S.sel.i] = null;
  S.focus = `[data-f="cell:${S.sel.i}"]`;
  markDirty(); render();
}
function undoClear() {
  const u = S.undo, g = groupById(u?.groupId);
  S.undo = null;
  if (g && !g.slots[u.i]) {
    ensure(g, u.i); g.slots[u.i] = u.b;
    if (activeGroup()?.id === g.id) S.sel = { groupId: g.id, i: u.i };
    S.focus = `[data-f="cell:${u.i}"]`;
    markDirty();
  }
  render();
}

// ---------- 페이지 ----------
function addPage() {
  const L = S.layout;
  if (L.pages.length >= MAX_PAGES) return;
  touch();
  const p = { id: makeId("p", takenIds(L)), name: `페이지 ${L.pages.length + 1}`, slots: [] };
  L.pages.push(p);
  S.pageId = p.id; resetEdit(false); S.focus = '[data-f="page-add"]';
  markDirty(); render();
}
function openPageDialog(kind) {
  S.menu = "";
  const L = S.layout, page = pageOf(), back = '[data-f="menu-btn"]';
  if (kind === "rename") openModal({ kind, back, value: page.name, err: "" });
  if (kind === "delpage") openModal({ kind, back, pageId: page.id, count: page.slots.filter(Boolean).length, refs: danglingRefs(L, new Set(L.pages.filter((p) => p.id !== page.id).map((p) => p.id)), page.id).length });
  if (kind === "auto") {
    const built = buildAuto();
    const refs = danglingRefs(L, new Set(built.pages.map((p) => p.id)), null).filter((r) => (L.folders || []).includes(r.g));
    openModal({ kind, back, built, buttons: L.pages.reduce((n, p) => n + p.slots.filter(Boolean).length, 0), folders: new Set(refs.map((r) => r.g.id)).size });
  }
  S.focus = kind === "rename" ? '[data-f="name"]' : '[data-f="close"]';
  render();
}
// 회사별 자동 배치(Q5): 사용할 수 있는 명령을 회사별로 묶어 페이지를 새로 만든다.
function buildAuto() {
  const L = S.layout, n = L.cols * L.rows, groups = new Map();
  for (const c of S.cmds.values()) {
    if (!c.available) continue;
    const v = (c.vendor || "").split(/[ (]/)[0] || "기타";
    if (!groups.has(v)) groups.set(v, []);
    groups.get(v).push(c);
  }
  const taken = new Set();
  for (const f of L.folders || []) { taken.add(f.id); for (const b of f.slots) if (b) taken.add(b.id); }
  const pages = [];
  for (const [v, list] of groups) {
    const chunks = Math.ceil(list.length / n);
    for (let k = 0; k < chunks; k++) {
      pages.push({
        id: makeId("p", taken), name: (chunks > 1 ? `${v} ${k + 1}` : v).slice(0, 40),
        slots: list.slice(k * n, (k + 1) * n).map((c) => ({ id: makeId("b", taken), label: "", action: { type: "command", cid: c.cid, repoId: null } })),
      });
    }
  }
  return { pages: pages.slice(0, MAX_PAGES), cut: Math.max(0, pages.length - MAX_PAGES) };
}
function applyPageDialog(m) {
  const L = S.layout;
  touch();
  if (m.kind === "delpage") {
    const idx = L.pages.findIndex((p) => p.id === m.pageId);
    if (idx < 0 || L.pages.length < 2) return closeModal();
    L.pages.splice(idx, 1);
    S.pageId = (L.pages[idx] || L.pages[idx - 1]).id;
  } else if (m.kind === "auto") {
    if (!m.built.pages.length) return;
    L.pages = m.built.pages; S.pageId = L.pages[0].id;
  }
  clearDangling(L); // 없는 페이지를 가리키는 page 동작은 저장 전에 비운다(서버는 INVALID_ACTION으로 거절)
  resetEdit(false); markDirty();
  closeModal(false);
  S.focus = '[data-f="menu-btn"]'; render();
}

// ---------- 설정 창 ----------
function openSettings() {
  const m = { kind: "settings", back: '[data-f="settings"]', devices: null, loading: true, err: "", gridErr: "", code: null, codeErr: "" };
  openModal(m); S.focus = '[data-f="close"]'; render();
  loadDevices(m);
}
async function loadDevices(m) {
  m.loading = true;
  await guard(async () => {
    const r = await call("GET", "/api/v1/devices");
    m.loading = false;
    if (r.status === 200) { m.devices = r.body.devices || []; m.err = ""; } else m.err = r.body.error || "연결된 기기를 불러오지 못했어요.";
    if (S.modal === m) render();
  }, () => { m.loading = false; m.err = "PC에 연결하지 못했어요."; if (S.modal === m) render(); });
}
async function releaseDevice(m) {
  if (m.busy) return;
  m.busy = true; m.err = ""; render();
  await guard(async () => {
    const r = await call("DELETE", `/api/v1/devices/${m.dev.id}`);
    if (r.status !== 200) { m.busy = false; m.err = r.body.error || "해제하지 못했어요."; return render(); }
    if (m.dev.current) { S.modal = null; if (history.state?.modal) history.back(); return goPair(); }
    S.modal = m.prev; S.focus = '[data-f="close"]'; render(); loadDevices(m.prev);
  }, () => { m.busy = false; m.err = "PC에 연결하지 못했어요."; render(); });
}
async function newCode(m) {
  await guard(async () => {
    const r = await call("POST", "/api/v1/pairing-codes");
    if (r.status === 201) { m.code = r.body; m.codeErr = ""; } else m.codeErr = r.body.error || "연결 코드를 만들지 못했어요.";
    render();
  }, () => { m.codeErr = "PC에 연결하지 못했어요."; render(); });
}

// ---------- 이벤트 ----------
function editClick(act, el) {
  if (S.menu && act !== "menu-btn" && act !== "profile-menu-btn" && !el.closest(".menu")) S.menu = "";
  const m = S.modal;
  switch (act) {
    case "cell": return editCell(+el.dataset.i);
    case "arm": return armAction(el.dataset.type);
    case "swap": S.swap = !S.swap; S.armed = false; S.hint = S.swap ? "옮길 자리를 고르세요." : ""; return render();
    case "clear": return clearCell();
    case "undo": return undoClear();
    case "save-retry": return flushSave();
    case "conflict-reload": return conflictReload();
    case "conflict-apply": return conflictApply();
    case "page-add": return addPage();
    case "menu-btn": S.menu = S.menu === "page" ? "" : "page"; S.focus = S.menu ? '.menu [role="menuitem"]' : '[data-f="menu-btn"]'; return render();
    case "page-rename": return openPageDialog("rename");
    case "page-delete": return openPageDialog("delpage");
    case "page-auto": return openPageDialog("auto");
    case "page-apply": return applyPageDialog(m);
    case "settings": return openSettings();
    case "dev-del": {
      const dev = m.devices.find((d) => d.id === el.dataset.id);
      S.modal = { kind: "unpair", dev, prev: m, back: `[data-f="dev:${dev.id}"]`, busy: false, err: "" };
      S.focus = '[data-f="close"]'; return render();
    }
    case "unpair-ok": return releaseDevice(m);
    case "newcode": return newCode(m);
    default: if (!profileClick(act, el, m)) actionClick(act, el, m);
  }
}
function editChange(t) {
  if (profileChange(t)) return;
  if (S.modal?.kind === "steps" && t.dataset.step) { if (t.dataset.step === "type" || t.dataset.step === "cid") stepChange(S.modal, t); return; }
  const k = t.dataset.change;
  if (!k) return;
  if (k === "device") return switchDevice(t.value);
  const b = selectedButton();
  if (!b || actionChange(k, t, b) || b.action.type !== "command") return;
  touch();
  if (k === "cid") { b.action.cid = t.value; b.action.repoId = null; }
  if (k === "repo") b.action.repoId = t.value || null;
  markDirty(); render();
}
function editInput(t) {
  if (profileInput(t)) return;
  if (t.dataset.f === "name" && S.modal && (S.modal.kind === "rename" || S.modal.kind === "frename")) { S.modal.value = t.value; return; } // 배경 렌더가 입력 중 이름을 지우지 않게
  if (actionInput(t) || t.dataset.input !== "label") return;
  const b = selectedButton();
  if (!b) return;
  touch();
  b.label = t.value.slice(0, 40);
  const name = root.querySelector(`[data-f="cell:${S.sel.i}"] strong`);
  if (name) name.textContent = keyName(b);
  markDirty();
}
function editSubmit(e) {
  if (actionSubmit(e) || profileSubmit(e)) return;
  e.preventDefault();
  const m = S.modal, f = new FormData(e.target);
  if (e.target.dataset.form === "rename") {
    const name = String(f.get("name") || "").trim();
    if (!name || name.length > 40) { m.err = "페이지 이름은 앞뒤 공백을 뺀 1~40자여야 해요."; m.value = String(f.get("name") || ""); S.focus = '[data-f="name"]'; return render(); }
    touch(); pageOf().name = name; markDirty();
    return closeModal();
  }
  if (e.target.dataset.form === "grid") {
    const cols = Number(f.get("cols")), rows = Number(f.get("rows"));
    if (![cols, rows].every((n) => Number.isInteger(n) && n >= 2 && n <= 10)) { m.gridErr = "열과 행은 2~10 사이 숫자예요."; S.focus = '[data-f="cols"]'; return render(); }
    touch(); S.layout.cols = cols; S.layout.rows = rows; markDirty();
    return closeModal();
  }
}

// ---------- 그리기 ----------
function editHeader() {
  const devs = Object.entries(DEVICE_LABELS).map(([k, v]) => `<option value="${k}"${k === S.editDevice ? " selected" : ""}>${v}${k === S.device ? " (이 기기)" : ""}</option>`).join("");
  return `<div class="hgroup">${profileTools()}<select class="hsel" aria-label="편집할 기기" data-change="device" data-f="device">${devs}</select></div>${iconBtn("gear", "설정", "settings")}`;
}
function pageTools() {
  const full = S.layout.pages.length >= MAX_PAGES;
  const items = [["page-rename", "페이지 이름 변경"], ["page-delete", "페이지 삭제"]];
  if (S.profile.adapter === "studio-one") items.push(["page-auto", "회사별 자동 배치"]);
  const menu = S.menu === "page" ? `<div class="menu" role="menu">${items.map(([a, t]) => `<button type="button" role="menuitem" data-act="${a}">${t}</button>`).join("")}</div>` : "";
  return `<div class="page-tools">${iconBtn("plus", full ? "페이지 추가 (최대 50개)" : "페이지 추가", "page-add", full ? "disabled" : "")}${iconBtn("more", "페이지 메뉴", "menu-btn", `aria-haspopup="menu" aria-expanded="${S.menu === "page"}"`)}${menu}</div>`;
}
const undoView = () => (S.undo ? `<div class="notice undo"><span role="status">비웠어요</span><button type="button" data-act="undo" data-f="undo">되돌리기</button></div>` : "");

function editKeyView(b, i) {
  const sel = S.sel && S.sel.groupId === activeGroup()?.id && S.sel.i === i ? ' aria-pressed="true"' : "";
  const common = `data-act="cell" data-i="${i}" data-f="cell:${i}" data-align-group="keys:height"${sel}`;
  if (!b) return `<button class="key empty" type="button" aria-label="${i + 1}번 빈 칸" ${common}></button>`;
  return `<button class="key" type="button" ${common}>${iconSvg(TYPE_ICONS[b.action.type] || "action")}<span class="key-copy"><strong>${esc(keyName(b))}</strong></span></button>`;
}
function settingsForm(b, showSave = true) {
  const i = S.sel.i, a = b.action, cmd = S.cmds.get(a.cid);
  let extra = actionForm(b);
  if (a.type === "command") {
    const opts = [...S.cmds.values()].map((c) => `<option value="${esc(c.cid)}"${c.cid === a.cid ? " selected" : ""}>${esc(c.name)}${c.available ? "" : " (이 PC에서 사용 불가)"}</option>`);
    if (!cmd) opts.unshift(`<option value="${esc(a.cid)}" selected>${esc(a.cid)} (이 PC에서 사용 불가)</option>`);
    extra = `<label>명령<select data-change="cid" data-f="cid">${opts.join("")}</select></label>`;
    if (cmd?.needsRepo) {
      const repos = [...(S.repos || new Map()).entries()].map(([id, name]) => `<option value="${esc(id)}"${id === a.repoId ? " selected" : ""}>${esc(name)}</option>`);
      if (a.repoId && !(S.repos && S.repos.has(a.repoId))) repos.unshift(`<option value="${esc(a.repoId)}" selected>${esc(a.repoId)} (찾을 수 없음)</option>`);
      extra += `<label>저장소<select data-change="repo" data-f="repo"><option value="">저장소 고르기</option>${repos.join("")}</select></label>`;
      if (!S.repos || !S.repos.size) extra += `<p class="note" role="status">${esc(S.reposError || NO_REPOS_TEXT)}</p>`;
    }
  }
  return `<div class="settings" role="group" aria-labelledby="sel-title" data-align-group="actionslot:left,width"><p class="sel-title" id="sel-title">${i + 1}번 칸 · ${esc(TYPE_NAMES[a.type] || a.type)}</p>
    <label>버튼 이름<input data-input="label" data-f="label" maxlength="40" placeholder="${esc(keyName({ ...b, label: "" }))}" value="${esc(b.label || "")}"></label>${extra}
    <button type="button" data-act="swap" data-f="swap" aria-pressed="${S.swap}">자리 바꾸기</button><button type="button" data-act="clear" data-f="clear">비우기</button>${showSave ? `<div class="save-status" aria-live="polite">${saveView()}</div>` : ""}</div>`;
}
function paletteView() {
  const host = settingsHost();
  const note = host ? "" : selectedGroup() ? `<p class="sel-note">${S.sel.i + 1}번 칸 · 비어 있어요</p>` : '<p class="sel-note">칸을 누르면 설정이 나와요.</p>';
  const tail = host?.form && host.visible ? "" : `<div class="save-status" aria-live="polite">${saveView()}</div>`; // 저장 줄은 항상 하나(E3-D9)
  return `<aside class="palette" aria-label="편집 사이드바" data-align-group="deck:top"><h3>동작</h3>
    ${note}${actionListView(host)}${tail}</aside>`;
}

const dlgClose = (locked) => iconBtn("close", "닫기", "modal-close", locked ? "disabled" : "").replace('data-f="modal-close"', 'data-f="close"');
const dlg = (title, inner, locked = false) => `<div class="overlay"><section class="dialog" role="dialog" aria-modal="true" aria-labelledby="dlg-title"><div class="dialog-head"><h3 id="dlg-title">${esc(title)}</h3>${dlgClose(locked)}</div>${inner}</section></div>`;
function editDialog(m) {
  const L = S.layout, own = actionDialog(m) || profileDialog(m);
  if (own) return own;
  if (m.kind === "rename") {
    return dlg("페이지 이름 변경", `<form data-form="rename"><label>페이지 이름<input data-f="name" name="name" maxlength="41" required value="${esc(m.value)}"></label>${m.err ? `<p class="negative" role="status">${esc(m.err)}</p>` : ""}<div class="foot"><button class="primary">이름 변경</button></div></form>`);
  }
  if (m.kind === "delpage") {
    const last = L.pages.length < 2;
    return dlg("페이지를 삭제할까요?", `<p>이 페이지의 버튼 ${m.count}개가 사라지고, 이 페이지를 가리키는 버튼${m.refs ? ` ${m.refs}개` : ""}도 비웁니다.</p>${last ? '<p class="negative" role="status">마지막 페이지는 지울 수 없어요.</p>' : ""}<div class="foot"><button class="primary" type="button" data-act="page-apply" data-f="page-apply"${last ? " disabled" : ""}>페이지 삭제</button></div>`);
  }
  if (m.kind === "auto") {
    const n = m.built.pages.length;
    return dlg("회사별 자동 배치", `<p>이 기기 배치의 페이지 ${L.pages.length}개·버튼 ${m.buttons}개를 모두 바꿉니다. 사용할 수 있는 명령을 회사별 ${n}개 페이지로 새로 배치해요.</p>${m.built.cut ? `<p>페이지가 ${MAX_PAGES}개를 넘어 ${m.built.cut}개 페이지 분량은 빠져요.</p>` : ""}${m.folders ? `<p>${m.folders}개 폴더의 페이지 이동 버튼도 비웁니다.</p>` : ""}${n ? "" : '<p class="negative" role="status">배치할 수 있는 명령이 없어요.</p>'}<div class="foot"><button class="primary" type="button" data-act="page-apply" data-f="page-apply"${n ? "" : " disabled"}>자동 배치</button></div>`);
  }
  if (m.kind === "unpair") {
    return dlg(m.dev.current ? "이 기기 연결을 해제할까요?" : `${m.dev.name} 연결을 해제할까요?`, `${m.dev.current ? "<p>이 기기 연결이 끊깁니다.</p>" : ""}${m.err ? `<p class="negative" role="status">${esc(m.err)}</p>` : ""}<div class="foot"><button class="primary" type="button" data-act="unpair-ok" data-f="unpair-ok"${m.busy ? " disabled" : ""}>${m.busy ? "해제하는 중…" : "해제"}</button></div>`);
  }
  // settings
  const devs = m.loading ? "<p>불러오는 중…</p>" : m.err ? `<p class="negative" role="status">${esc(m.err)}</p>` : `<ul class="devices">${(m.devices || []).map((d) => `<li><span>${esc(d.name)}${d.current ? " (이 기기)" : ""}</span><button type="button" data-act="dev-del" data-id="${esc(d.id)}" data-f="dev:${esc(d.id)}" aria-label="${esc(d.name)} 연결 해제">해제</button></li>`).join("")}</ul>`;
  const code = isLoopback() ? `<button type="button" data-act="newcode" data-f="newcode">새 연결 코드</button>${m.code ? `<p role="status">연결 코드 <strong class="mono">${esc(m.code.code)}</strong> · ${esc(new Date(m.code.expiresAt).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" }))}까지</p>` : ""}${m.codeErr ? `<p class="negative" role="status">${esc(m.codeErr)}</p>` : ""}` : "";
  return dlg("설정", `<section><h4>격자 크기 · ${DEVICE_LABELS[S.editDevice]}</h4><form data-form="grid" class="grid-form" novalidate><label>열<input data-f="cols" name="cols" type="number" min="2" max="10" inputmode="numeric" value="${L.cols}"></label><label>행<input data-f="rows" name="rows" type="number" min="2" max="10" inputmode="numeric" value="${L.rows}"></label><button>격자 크기 적용</button></form>${m.gridErr ? `<p class="negative" role="status">${esc(m.gridErr)}</p>` : ""}</section>
    <section><h4>연결된 기기</h4>${devs}${code}</section>`);
}
