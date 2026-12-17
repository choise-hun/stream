// 프로파일 통합 메뉴·모달 (V1-D3): 전환 · 새 프로파일 · 수정(이름 변경·삭제) · 불러오기/내보내기.
// actions.js 다음, edit.js보다 먼저 불러온다. 전역 S·call·render·openModal 등은 호출 시점에 가져온다.
"use strict";
const ADAPTER_LABELS = { "studio-one": "Studio One", vscode: "VS Code" };
const adapterLabel = (a) => ADAPTER_LABELS[a] || String(a);
const NAME_ERR = "프로파일 이름은 앞뒤 공백을 뺀 1~40자여야 해요.";
const DIRTY_ERR = "저장되지 않은 편집이 있어요. 먼저 저장하거나 충돌을 해결하세요.";
const OFFLINE_HINT = "에이전트에 연결되지 않았어요. 다시 연결하세요.";
const NET_ERR = "PC에 연결하지 못했어요.";
const IMPORT_MAX = 2 * 1024 * 1024;
const PROFILE_BTN = '[data-f="profile"]';
const badName = (n) => !n || n.length > 40;

// 서버가 지우는 금지 문자(<>:"/\|?*)와 제어 문자는 _로 바꾼다. 비면 profile.
const safeFileName = (name) => String(name).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").trim() || "profile";
const sortProfiles = (list) => list.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)); // 서버 정렬과 같다
function putProfile(p) {
  const row = { id: p.id, name: p.name, adapter: p.adapter }, i = S.profiles.findIndex((x) => x.id === p.id);
  if (i < 0) S.profiles.push(row); else S.profiles[i] = row;
  sortProfiles(S.profiles);
}
const layoutSummary = (layouts) => ["phone", "tablet", "desktop"].map((d) => `${DEVICE_LABELS[d]} ${Array.isArray(layouts?.[d]?.pages) ? layouts[d].pages.length : 0}페이지`).join(" · ");
function layoutCounts(layouts) {
  let pages = 0, buttons = 0;
  for (const L of Object.values(layouts)) {
    pages += L.pages.length;
    for (const g of [...L.pages, ...(L.folders || [])]) buttons += g.slots.filter(Boolean).length;
  }
  return { pages, buttons };
}

// ---------- 활성화 (D3-D4) ----------
// 전환·생성·불러오기·삭제 뒤 활성화가 모두 같은 순번을 쓴다. 느린 이전 응답은 순번이 달라 버려진다.
let editProfileSeq = 0;
async function activateProfile(next, seq, modal = null) {
  const cm = await fetchCommands(next);
  if (seq !== editProfileSeq || S.phase !== "board" || S.mode !== "edit" || (modal && S.modal !== modal)) return false;
  const lay = next.layouts[S.editDevice];
  if (!lay) { S.hint = "이 프로파일에는 이 기기 종류의 배치가 없어요."; render(); return false; }
  // 요청이 느리던 사이 편집이 생겼으면 교체하지 않는다. 이 검사와 교체 사이에는 await가 없다.
  if (S.save.dirty || S.save.inflight) { S.hint = "편집 중이라 전환을 취소했어요. 저장된 뒤 다시 고르세요."; render(); return false; }
  stopAllTimers(); S.profile = next; S.layout = lay; S.cmds = cm.cmds; S.repos = cm.repos; S.reposError = cm.reposError;
  localStorage.setItem(PROFILE_KEY, next.id);
  S.pageId = lay.pages[0]?.id || null; S.folderId = null; S.sw = {}; S.run = {}; S.hint = ""; resetEdit(true);
  render();
  return true;
}
async function switchProfile(id) {
  const seq = ++editProfileSeq;
  if (id === S.profile.id) return;
  const saved = await flushNow();
  if (seq !== editProfileSeq) return;
  if (!saved) { S.hint = DIRTY_ERR; return render(); }
  await guard(async () => {
    const p = await call("GET", `/api/v1/profiles/${id}`);
    if (seq !== editProfileSeq) return;
    if (p.status !== 200) { S.hint = p.body.error || "프로파일을 불러오지 못했어요."; return render(); }
    await activateProfile(p.body.profile, seq);
  }, () => { if (seq === editProfileSeq) { S.hint = NET_ERR; goOffline(); } });
}
// 새로 생긴 프로파일을 목록에 넣고 바로 연다. 창이 이미 닫혔으면 열지 않는다. 끝나면 창을 닫고 안내를 남긴다.
async function finishAdd(m, profile, done) {
  if (S.phase !== "board") return;
  putProfile(profile);
  const live = S.modal === m, seq = live ? ++editProfileSeq : editProfileSeq; // 닫힌 창은 활성화하지 않으니 진행 중인 전환의 순번을 건드리지 않는다
  let ok = false;
  if (live) { try { ok = await activateProfile(profile, seq, m); } catch (e) { if (e !== NET && e !== STOP) throw e; } }
  if (S.phase !== "board") return;
  if (S.modal === m) closeModal(false);
  if (!S.modal && S.mode === "edit" && seq === editProfileSeq) {
    S.hint = ok ? done : `${done} 메뉴에서 골라 전환하세요.`; S.focus = PROFILE_BTN;
  }
  render();
}
const modalFailed = (m, text) => { m.busy = false; m.err = text; if (S.modal === m) render(); };

// ---------- 그리기 ----------
function profileTools() {
  const cur = S.profile.id;
  const rows = S.profiles.map((p) => `<button type="button" role="menuitemradio" aria-checked="${p.id === cur}" data-act="profile-switch" data-id="${esc(p.id)}"><span class="check" aria-hidden="true">${p.id === cur ? "✓" : ""}</span>${esc(p.name)}</button>`).join("");
  const menu = S.menu === "profile" ? `<div class="menu profile-menu" role="menu" aria-label="프로파일" data-layout-ignore="G1 G8: 헤더 아래로 펼쳐지는 드롭다운 팝오버"><div class="menu-profiles">${rows}</div><div class="menu-sep" role="separator"></div><button type="button" role="menuitem" data-act="profile-new">새 프로파일 만들기</button><button type="button" role="menuitem" data-act="profile-edit">프로파일 수정</button><button type="button" role="menuitem" data-act="profile-io">불러오기/내보내기</button></div>` : "";
  return `<div class="profile-ctl"><button class="hsel profile-trigger" type="button" aria-label="프로파일: ${esc(S.profile.name)}" aria-haspopup="menu" aria-expanded="${S.menu === "profile"}" data-act="profile-menu-btn" data-f="profile"><span class="profile-trigger-name">${esc(S.profile.name)}</span><span class="caret" aria-hidden="true">▾</span></button>${menu}</div>`;
}
const errLine = (t) => (t ? `<p class="negative" role="status">${esc(t)}</p>` : "");
const nameField = (v) => `<label>프로파일 이름<input data-f="pname" name="name" maxlength="41" autocomplete="off" value="${esc(v)}"></label>`;
const okBtn = (f, text, off) => `<div class="foot"><button class="primary" data-f="${f}"${off ? " disabled" : ""}>${text}</button></div>`;

function profileDialog(m) {
  if (m.kind === "pcreate") {
    const head = m.loading ? "<p>프리셋을 불러오는 중…</p>" : m.loadErr ? `${errLine(m.loadErr)}<button type="button" data-act="preset-retry" data-f="preset-retry">다시 시도</button>`
      : `<div class="preset-list" role="radiogroup" aria-label="프리셋">${m.presets.map((p) => `<button type="button" class="preset-item" role="radio" aria-checked="${p.id === m.presetId}" data-act="preset-pick" data-id="${esc(p.id)}" data-f="preset:${esc(p.id)}"><span>${esc(p.name)}</span><span class="import-meta">${esc(adapterLabel(p.adapter))}</span></button>`).join("")}</div>${nameField(m.name)}`;
    const off = m.loading || !!m.loadErr || m.busy;
    return dlg("새 프로파일 만들기", `<form data-form="pcreate" novalidate>${head}${errLine(m.err)}${okBtn("pcreate-ok", m.busy ? "만드는 중…" : "만들기", off)}</form>`);
  }
  if (m.kind === "pedit") {
    return dlg("프로파일 수정", `<section><form data-form="prename" novalidate><label>프로파일 이름<input data-f="name" name="name" maxlength="41" autocomplete="off" value="${esc(m.value)}"></label>${errLine(m.err)}${okBtn("prename-ok", m.busy ? "변경하는 중…" : "이름 변경", m.busy)}</form></section>
      <section class="danger-zone"><h4>프로파일 삭제</h4><p>이 프로파일(${esc(adapterLabel(m.adapter))})의 페이지 ${m.pages}개·버튼 ${m.buttons}개가 모든 기기에서 사라집니다.</p>${m.last ? '<p class="negative" role="status">마지막 프로파일은 지울 수 없어요.</p>' : ""}${errLine(m.delErr)}<div class="foot"><button type="button" data-act="profile-del-open" data-f="profile-del-open"${m.last || m.busy ? " disabled" : ""}>프로파일 삭제</button></div></section>`);
  }
  if (m.kind === "delprofile") {
    const off = m.busy || m.confirmText.trim() !== m.name;
    return dlg(`${m.name} 프로파일을 삭제할까요?`, `<form data-form="pdel" novalidate><p>이 프로파일의 모든 기기 배치가 영구 삭제되며 되돌릴 수 없어요. 다른 프로파일의 전환 버튼은 ‘연결 안 됨’으로 표시됩니다.</p><label>계속하려면 <strong>${esc(m.name)}</strong>을 입력하세요<input data-f="del-confirm" data-input="del-confirm" autocomplete="off" value="${esc(m.confirmText)}"${m.busy ? " readonly" : ""}></label>${errLine(m.err)}${okBtn("profile-del-ok", m.busy ? "삭제하는 중…" : "삭제", off)}</form>`, m.busy);
  }
  if (m.kind !== "pio") return null;
  const tab = (k, t) => `<button type="button" aria-pressed="${m.tab === k}" data-act="pio-tab" data-tab="${k}" data-f="tab-${k}">${t}</button>`;
  const cur = S.profile;
  const body = m.tab === "import"
    ? `<form data-form="pimport" novalidate><label>프로파일 파일(.json)<input type="file" accept=".json,application/json" data-change="import-file" data-f="import-file"></label>${m.parsed ? `<div class="import-meta"><strong>${esc(m.fileName)}</strong><span>${esc(m.summary)}</span></div>${nameField(m.name)}` : ""}${errLine(m.err)}${okBtn("pimport-ok", m.busy ? "불러오는 중…" : "불러오기", !m.parsed || m.busy)}</form>`
    : `<section><p>${esc(cur.name)} (${esc(adapterLabel(cur.adapter))}) · ${esc(layoutSummary(cur.layouts))}</p>${errLine(m.err)}${m.exportMsg ? `<p class="positive" role="status">${esc(m.exportMsg)}</p>` : ""}<div class="foot"><button class="primary" type="button" data-act="profile-export" data-f="profile-export"${m.busy ? " disabled" : ""}>${m.busy ? "내보내는 중…" : "JSON 파일로 내보내기"}</button></div></section>`;
  return dlg("불러오기/내보내기", `<div class="tabs" role="group" aria-label="불러오기 또는 내보내기">${tab("import", "불러오기")}${tab("export", "내보내기")}</div>${body}`);
}

// ---------- 열기 ----------
function offlineBlocked() {
  if (!S.offline) return false;
  S.menu = ""; S.hint = OFFLINE_HINT; S.focus = PROFILE_BTN; render();
  return true;
}
// 서버 작업 전에 미저장 편집을 먼저 보낸다. 실패·충돌이면 중단하고 안내한다(D3-D5).
async function flushOrWarn() {
  if (await flushNow()) return true;
  S.hint = DIRTY_ERR; S.focus = PROFILE_BTN; render();
  return false;
}
async function openCreate() {
  S.menu = "";
  const seq = ++editProfileSeq;
  if (offlineBlocked() || !(await flushOrWarn()) || S.modal || seq !== editProfileSeq) return;
  const m = { kind: "pcreate", back: PROFILE_BTN, loading: true, presets: [], presetId: "", name: "", autoName: "", busy: false, err: "", loadErr: "" };
  openModal(m); S.focus = '[data-f="close"]'; render();
  loadPresets(m);
}
async function loadPresets(m) {
  m.loading = true; m.loadErr = "";
  const done = () => { m.loading = false; if (S.modal === m) render(); };
  await guard(async () => {
    const r = await call("GET", "/api/v1/presets");
    if (S.modal !== m) return;
    if (r.status !== 200) m.loadErr = r.body.error || "프리셋 목록을 불러오지 못했어요.";
    else {
      m.presets = r.body.presets || [];
      if (!m.presets.length) m.loadErr = "사용할 수 있는 프리셋이 없어요.";
      else if (!m.presets.some((p) => p.id === m.presetId)) { m.presetId = m.presets[0].id; if (!m.name.trim() || m.name === m.autoName) m.name = m.autoName = m.presets[0].name; }
    }
    done();
  }, () => { m.loadErr = "프리셋 목록을 불러오지 못했어요."; done(); });
}
function openEdit() {
  S.menu = "";
  if (offlineBlocked()) return;
  const p = S.profile, { pages, buttons } = layoutCounts(p.layouts);
  openModal({ kind: "pedit", back: PROFILE_BTN, profileId: p.id, name: p.name, value: p.name, adapter: p.adapter, pages, buttons, last: S.profiles.length <= 1, busy: false, err: "", delErr: "" });
  S.focus = '[data-f="name"]'; render();
}
async function openIO() {
  S.menu = "";
  const seq = ++editProfileSeq;
  if (offlineBlocked() || !(await flushOrWarn()) || S.modal || seq !== editProfileSeq) return;
  openModal({ kind: "pio", back: PROFILE_BTN, tab: "import", fileName: "", parsed: null, name: "", summary: "", fileSeq: 0, busy: false, err: "", exportMsg: "" });
  S.focus = '[data-f="tab-import"]'; render();
}

// ---------- 만들기·수정·삭제·불러오기·내보내기 ----------
async function submitCreate(m) {
  if (m.busy || m.loading || m.loadErr) return;
  const name = m.name.trim();
  if (badName(name)) { m.err = NAME_ERR; S.focus = '[data-f="pname"]'; return render(); }
  m.busy = true; m.err = ""; render();
  await guard(async () => {
    const r = await call("POST", "/api/v1/profiles", { presetId: m.presetId, name });
    if (r.status !== 201) return modalFailed(m, r.body.error || "프로파일을 만들지 못했어요.");
    await finishAdd(m, r.body.profile, "새 프로파일을 만들었어요.");
  }, () => modalFailed(m, NET_ERR));
}
async function submitRename(m) {
  if (m.busy) return;
  const name = m.value.trim();
  if (badName(name)) { m.err = NAME_ERR; S.focus = '[data-f="name"]'; return render(); }
  m.busy = true; m.err = ""; render();
  await guard(async () => {
    const r = await call("PATCH", `/api/v1/profiles/${m.profileId}`, { name });
    if (r.status !== 200) return modalFailed(m, r.body.error || "이름을 바꾸지 못했어요.");
    putProfile(r.body.profile);
    if (S.profile.id === m.profileId) S.profile.name = r.body.profile.name;
    S.hint = "프로파일 이름을 바꿨어요.";
    if (S.modal === m) closeModal(); else render();
  }, () => modalFailed(m, NET_ERR));
}
async function openDelete(m) {
  if (m.busy || m.last) return;
  m.delErr = "";
  if (!(await flushNow())) { m.delErr = DIRTY_ERR; return S.modal === m && render(); }
  if (S.modal !== m) return;
  S.modal = { kind: "delprofile", prev: m, back: '[data-f="profile-del-open"]', profileId: m.profileId, name: m.name, confirmText: "", busy: false, err: "" };
  S.focus = '[data-f="del-confirm"]'; render();
}
async function submitDelete(m) {
  if (m.busy || m.confirmText.trim() !== m.name) return;
  m.busy = true; m.err = ""; S.focus = '[data-f="del-confirm"]'; render();
  await guard(async () => {
    const r = await call("DELETE", `/api/v1/profiles/${m.profileId}`);
    if (r.status !== 200) return modalFailed(m, r.body.error || "프로파일을 삭제하지 못했어요.");
    S.profiles = S.profiles.filter((p) => p.id !== m.profileId);
    if (S.modal === m) await afterDelete(m);
  }, () => modalFailed(m, NET_ERR));
}
// 지운 프로파일 대신 남은 첫 프로파일을 연다. 못 열면 처음부터 다시 읽는다.
async function afterDelete(m) {
  const seq = ++editProfileSeq;
  let ok = false;
  if (S.profiles.length) await guard(async () => {
    const p = await call("GET", `/api/v1/profiles/${S.profiles[0].id}`);
    if (seq === editProfileSeq && p.status === 200) ok = await activateProfile(p.body.profile, seq, m);
  }, () => { ok = null; });
  if (seq !== editProfileSeq || S.modal !== m) return;
  S.modal = null; if (history.state?.modal) history.back();
  S.focus = PROFILE_BTN;
  if (ok === null) return enter("connFail");
  if (!ok) return loadAll();
  S.hint = "프로파일을 삭제했어요."; render();
}
async function pickImportFile(t) {
  const m = S.modal;
  if (!m || m.kind !== "pio" || m.busy) return;
  const seq = ++m.fileSeq, file = t.files?.[0];
  m.parsed = null; m.fileName = ""; m.summary = ""; m.err = "";
  const fail = (text) => { if (S.modal === m && m.fileSeq === seq) { m.err = text; render(); } };
  if (!file) return render();
  if (file.size > IMPORT_MAX) return fail("파일이 2MB를 넘어 불러올 수 없어요.");
  let data;
  try { data = JSON.parse(await file.text()); } catch { return fail("올바른 JSON 파일이 아니에요."); }
  if (!data || typeof data !== "object" || data.format !== "streamdeckstyle.profile" || data.version !== 1 || !data.profile || typeof data.profile !== "object" || !data.profile.layouts) return fail("DAW Deck 프로파일 파일이 아니에요.");
  if (S.modal !== m || m.fileSeq !== seq) return;
  m.parsed = data; m.fileName = file.name; m.name = typeof data.profile.name === "string" ? data.profile.name : "";
  m.summary = `${adapterLabel(data.profile.adapter)} · ${layoutSummary(data.profile.layouts)}`;
  S.focus = '[data-f="pname"]'; render();
}
async function submitImport(m) {
  if (m.busy || !m.parsed) return;
  const name = m.name.trim();
  if (badName(name)) { m.err = NAME_ERR; S.focus = '[data-f="pname"]'; return render(); }
  m.busy = true; m.err = ""; render();
  await guard(async () => {
    const r = await call("POST", "/api/v1/profiles/import", { ...m.parsed, profile: { ...m.parsed.profile, name } }); // 원본 파일 사본의 이름만 바꾼다(D3-D7)
    if (r.status !== 201) return modalFailed(m, r.body.error || "프로파일을 불러오지 못했어요.");
    await finishAdd(m, r.body.profile, "프로파일을 불러왔어요.");
  }, () => modalFailed(m, NET_ERR));
}
async function exportProfile(m) {
  if (m.busy) return;
  m.busy = true; m.err = ""; m.exportMsg = ""; render();
  const { id, name } = S.profile;
  await guard(async () => {
    if (!(await flushNow())) return modalFailed(m, DIRTY_ERR);
    const r = await call("GET", `/api/v1/profiles/${id}/export`);
    if (r.status !== 200) return modalFailed(m, r.body.error || "프로파일을 내보내지 못했어요.");
    if (S.modal !== m) return;
    const file = `${safeFileName(name)}.json`, url = URL.createObjectURL(new Blob([JSON.stringify(r.body, null, 2)], { type: "application/json" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: file });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    m.busy = false; m.exportMsg = `${file} 파일을 저장했어요.`; render();
  }, () => modalFailed(m, NET_ERR));
}

// ---------- 이벤트 (edit.js가 위임한다) ----------
function profileClick(act, el, m) {
  const switchTo = () => { S.menu = ""; S.focus = PROFILE_BTN; render(); };
  switch (act) {
    case "profile-menu-btn": S.menu = S.menu === "profile" ? "" : "profile"; S.focus = S.menu ? '.profile-menu [role="menuitemradio"]' : PROFILE_BTN; render(); return true;
    case "profile-switch":
      switchTo();
      if (!offlineBlocked()) switchProfile(el.dataset.id);
      return true;
    case "profile-new": openCreate(); return true;
    case "profile-edit": openEdit(); return true;
    case "profile-io": openIO(); return true;
    case "preset-retry": loadPresets(m); render(); return true;
    case "preset-pick": {
      const p = m.presets.find((x) => x.id === el.dataset.id);
      if (!p) return true;
      m.presetId = p.id;
      if (!m.name.trim() || m.name === m.autoName) { m.name = p.name; m.autoName = p.name; }
      S.focus = `[data-f="preset:${p.id}"]`; render(); return true;
    }
    case "profile-del-open": openDelete(m); return true;
    case "pio-tab": if (!m.busy) { m.tab = el.dataset.tab; m.err = ""; m.exportMsg = ""; S.focus = `[data-f="tab-${m.tab}"]`; render(); } return true;
    case "profile-export": exportProfile(m); return true;
  }
  return false;
}
function profileChange(t) {
  if (t.dataset.change !== "import-file") return false;
  pickImportFile(t);
  return true;
}
function profileInput(t) {
  const m = S.modal;
  if (!m) return false;
  if (t.dataset.f === "pname" && (m.kind === "pcreate" || m.kind === "pio")) { m.name = t.value; return true; }
  if (t.dataset.f === "name" && m.kind === "pedit") { m.value = t.value; return true; }
  if (t.dataset.input === "del-confirm" && m.kind === "delprofile") {
    m.confirmText = t.value;
    const b = root.querySelector('[data-f="profile-del-ok"]');
    if (b) b.disabled = m.busy || t.value.trim() !== m.name;
    return true;
  }
  return false;
}
function profileSubmit(e) {
  const m = S.modal, f = e.target.dataset.form;
  if (!m || !["pcreate", "prename", "pimport", "pdel"].includes(f)) return false;
  e.preventDefault();
  const v = new FormData(e.target).get("name");
  if (v != null) { if (f === "prename") m.value = String(v); else m.name = String(v); }
  if (f === "pcreate") submitCreate(m);
  else if (f === "prename") submitRename(m);
  else if (f === "pimport") submitImport(m);
  else submitDelete(m);
  return true;
}
