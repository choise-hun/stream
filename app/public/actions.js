// 동작 종류 13종 (V1-D2): 동작 목록·설정 폼·단계 편집 창·폴더 바·기기 동작 실행.
// icons.js 다음, edit.js·app.js 앞에서 불러온다. 전역 S·call·render·makeId 등은 호출 시점에 다른 파일에서 가져온다.
"use strict";
const ACTION_GROUPS = [
  { id: "basic", name: "기본", types: ["command", "folder", "profile", "page", "pageIndicator", "website"] },
  { id: "bundle", name: "묶음·전환", types: ["multi", "multiSwitch", "random", "hotkeySwitch"] },
  { id: "device", name: "기기", types: ["timer", "brightness", "sleep"] },
];
const BRIGHTNESS = [100, 75, 50, 25];
const MAX_FOLDERS = 50, MAX_STEPS = 20, MAX_DELAY_SUM = 10000;
const EXAMPLE_URL = "https://example.com/";
const STEP_TITLES = { multi: "다중 동작 단계 편집", multiSwitch: "다중 동작 스위치 단계 편집", random: "무작위 동작 후보 편집" };
const deepCopy = (v) => JSON.parse(JSON.stringify(v));
const folderList = () => (S.layout.folders || (S.layout.folders = []));
const groupById = (id) => [...S.layout.pages, ...folderList()].find((g) => g.id === id);
const cmdList = () => [...S.cmds.values()];
const availableCmds = () => cmdList().filter((c) => c.available);
const isVscode = () => S.profile.adapter === "vscode";
// 이 폴더를 가리키는 폴더 버튼 수(폴더 버튼은 페이지에만 놓을 수 있다)
const folderRefs = (id) => S.layout.pages.reduce((n, p) => n + p.slots.filter((b) => b && b.action.type === "folder" && b.action.folderId === id).length, 0);

// 지금 보이는(편집하는) 칸 묶음: 폴더 안이면 그 폴더, 아니면 현재 페이지. 없어진 폴더면 페이지로 돌아간다.
function activeGroup() {
  if (S.folderId) {
    const f = folderList().find((x) => x.id === S.folderId);
    if (f) return f;
    S.folderId = null;
  }
  return pageOf();
}

// ---------- 입력 검사 (서버 profiles.js와 같은 규칙) ----------
function urlError(raw) {
  const v = String(raw).trim();
  if (!v) return "웹사이트 주소를 넣으세요.";
  if (v.length > 2048 || /[\u0000-\u001f\u007f]/.test(v)) return "웹사이트 주소가 올바르지 않아요.";
  let u;
  try { u = new URL(v); } catch { return "웹사이트 주소 형식이 올바르지 않아요. https://로 시작해야 해요."; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return "http 또는 https 주소만 쓸 수 있어요.";
  if (u.username || u.password) return "주소에 사용자 정보를 넣을 수 없어요.";
  if (u.href.length > 2048) return "웹사이트 주소가 너무 길어요.";
  return "";
}
const timerError = (raw) => {
  const n = Number(raw);
  return String(raw).trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 86400 ? "" : "시간은 1~86400 사이 정수(초)여야 해요.";
};
function fmtTime(ms) {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  const two = (n) => String(n).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${two(m)}:${two(s % 60)}`;
}

// ---------- 배치할 때의 초기값 (서버 검사를 바로 통과하는 값, D2-D6) ----------
function defaultStep(skip = 0) {
  const cmds = isVscode() ? [] : availableCmds();
  const c = cmds[skip] || cmds[0];
  return c ? { type: "command", cid: c.cid, repoId: null } : { type: "website", url: EXAMPLE_URL };
}
// 폴더 버튼을 놓는다. 폴더가 50개면 새로 만들지 않고 기존 폴더에 연결한다(D2-D7).
function newAction(type) {
  const L = S.layout;
  switch (type) {
    case "command": {
      const list = cmdList(), c = list.find((x) => x.available) || list[0];
      return c ? { action: { type, cid: c.cid, repoId: null } } : { err: "이 프로파일에서 쓸 수 있는 명령이 없어요." };
    }
    case "folder": {
      if (S.folderId) return { err: "폴더 안에는 폴더를 넣을 수 없어요." };
      const fs = folderList();
      if (fs.length >= MAX_FOLDERS) {
        const target = fs.find((f) => !folderRefs(f.id)) || fs[0];
        return { action: { type, folderId: target.id }, note: "폴더가 최대(50개)여서 기존 폴더에 연결했어요." };
      }
      const f = { id: makeId("f", takenIds(L)), name: `폴더 ${fs.length + 1}`, slots: [] };
      fs.push(f);
      return { action: { type, folderId: f.id } };
    }
    case "profile": return { action: { type, profileId: (S.profiles.find((p) => p.id !== S.profile.id) || S.profile).id } };
    case "page": return { action: { type, pageId: (L.pages.find((p) => p.id !== S.pageId) || pageOf()).id } };
    case "pageIndicator": case "sleep": return { action: { type } };
    case "multi": return { action: { type, steps: [defaultStep()] } };
    case "multiSwitch": return { action: { type, first: [defaultStep()], second: [defaultStep()] } };
    case "random": return { action: { type, choices: [defaultStep(), defaultStep(1)] } };
    case "timer": return { action: { type, seconds: 60 } };
    case "brightness": return { action: { type, level: 75 } };
    case "website": return { action: { type, url: EXAMPLE_URL } };
    case "hotkeySwitch": {
      if (isVscode()) return { err: "VS Code 프로파일에서는 쓸 수 없는 동작이에요." };
      const av = availableCmds();
      return av.length ? { action: { type, firstCid: av[0].cid, secondCid: (av[1] || av[0]).cid } } : { err: "이 프로파일에서 쓸 수 있는 명령이 없어요." };
    }
  }
  return { err: "모르는 동작이에요." };
}

// ---------- 동작 목록(Q1-A: 3그룹, 기본만 펼침) ----------
// 열린 설정은 항상 하나다(E3-D8). 동작을 들고 있으면 그 동작 아래에 안내, 아니면 선택한 칸의 동작 아래에 설정.
const listedType = (t) => ACTION_GROUPS.some((g) => g.types.includes(t)) && !(t === "hotkeySwitch" && isVscode());
const groupOf = (t) => ACTION_GROUPS.find((g) => g.types.includes(t));
function settingsHost() {
  if (S.armed) return { type: S.armed, form: false, visible: true, html: '<div class="settings" role="group" aria-label="넣을 칸 안내" data-align-group="actionslot:left,width"><p class="note">넣을 칸을 고르세요.</p></div>' };
  const b = selectedButton();
  if (!b) return null;
  const visible = !listedType(b.action.type) || !!S.groupsOpen[groupOf(b.action.type)?.id];
  return { type: b.action.type, form: true, visible, html: settingsForm(b, visible) };
}
// 칸을 고르거나 배치·동작을 들 때: 그 동작의 그룹을 펼치고 한 번만 화면 안으로 가져온다
function revealAction(type) {
  const g = groupOf(type);
  if (g) S.groupsOpen[g.id] = true;
  S.reveal = true;
}
function actionListView(host) {
  const groups = ACTION_GROUPS.map((g) => {
    const items = g.types.filter((t) => !(t === "hotkeySwitch" && isVscode())).map((t) => {
      const off = t === "folder" && S.folderId, open = host?.type === t;
      return `<button type="button" class="action" data-act="arm" data-type="${t}" data-f="arm:${t}" aria-pressed="${S.armed === t}" aria-expanded="${open}"${open ? ' data-align-group="actionslot:left,width"' : ""}${off ? ' disabled title="폴더 안에는 폴더를 넣을 수 없어요."' : ""}>${iconSvg(TYPE_ICONS[t])}${TYPE_NAMES[t]}</button>${open ? host.html : ""}`;
    }).join("");
    return `<details class="agroup" data-group="${g.id}"${S.groupsOpen[g.id] ? " open" : ""}><summary>${g.name}</summary><div class="alist">${items}</div></details>`;
  }).join("");
  return groups + (host && !listedType(host.type) ? host.html : ""); // 모르는 종류: 설정을 잃지 않게 맨 아래에 둔다
}
// 접기·펼치기 상태는 다시 그려도 유지한다(toggle은 거품이 일지 않아 캡처로 받는다)
document.addEventListener("toggle", (e) => {
  const d = e.target;
  if (!d.classList?.contains("agroup")) return;
  const id = d.dataset.group;
  if (Boolean(S.groupsOpen[id]) === d.open) return;
  S.groupsOpen[id] = d.open;
  if (S.mode === "edit" && selectedButton()) render();
}, true);

// ---------- 설정 폼 (사이드바) ----------
const selectField = (label, change, options, cur) => {
  const opts = options.map(([v, t]) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(t)}</option>`);
  if (!options.some(([v]) => v === cur)) opts.unshift(`<option value="${esc(cur)}" selected>(찾을 수 없음)</option>`);
  return `<label>${label}<select data-change="${change}" data-f="${change}">${opts.join("")}</select></label>`;
};
const cmdOptions = () => cmdList().map((c) => [c.cid, c.name + (c.available ? "" : " (이 PC에서 사용 불가)")]);
const draftValue = (b, key, saved) => (S.draft && S.draft.bid === b.id && S.draft.key === key ? S.draft.value : saved);
const sumDelay = (list) => list.reduce((n, s) => n + (s.type === "delay" && Number.isFinite(s.ms) ? s.ms : 0), 0);

function actionForm(b) {
  const a = b.action, L = S.layout;
  switch (a.type) {
    case "folder": {
      const has = folderList().some((f) => f.id === a.folderId), off = has ? "" : " disabled";
      return `<button type="button" data-act="folder-open" data-f="folder-open"${off}>폴더 열기</button>${selectField("대상 폴더", "folderId", folderList().map((f) => [f.id, f.name]), a.folderId)}<button type="button" data-act="folder-del" data-f="folder-del"${off}>폴더 삭제</button>`;
    }
    case "profile": return selectField("대상 프로파일", "profileId", S.profiles.map((p) => [p.id, p.name]), a.profileId);
    case "page": return selectField("대상 페이지", "pageId", L.pages.map((p) => [p.id, p.name]), a.pageId);
    case "pageIndicator": return `<p class="note">현재 페이지 번호를 보여 줘요.</p>`;
    case "sleep": return `<p class="note">화면을 검게 가리고 첫 입력으로 깨워요.</p>`;
    case "multi": case "multiSwitch": case "random": {
      const sum = a.type === "multi" ? `${a.steps.length}단계 · 지연 ${sumDelay(a.steps)}ms` : a.type === "multiSwitch" ? `1쪽 ${a.first.length}단계 · 2쪽 ${a.second.length}단계` : `후보 ${a.choices.length}개`;
      return `<p class="note">${sum}</p><button type="button" data-act="steps-edit" data-f="steps-edit">${a.type === "random" ? "후보 편집" : "단계 편집"}</button>`;
    }
    case "timer": {
      const v = draftValue(b, "seconds", String(a.seconds)), err = timerError(v);
      return `<label>시간(초)<input type="number" min="1" max="86400" step="1" inputmode="numeric" data-field="seconds" data-f="seconds" value="${esc(v)}"${err ? ' aria-invalid="true"' : ""}></label><p class="note mono" data-preview>${err ? "" : fmtTime(Number(v) * 1000)}</p><p class="negative" data-err="seconds" role="status">${err && S.draft ? err : ""}</p>`;
    }
    case "brightness": return selectField("밝기 단계", "level", BRIGHTNESS.map((n) => [String(n), `${n}%`]), String(a.level));
    case "website": {
      const v = draftValue(b, "url", a.url), err = urlError(v);
      return `<label>웹사이트 주소<input type="url" maxlength="2048" data-field="url" data-f="url" value="${esc(v)}"${err ? ' aria-invalid="true"' : ""}></label><p class="negative" data-err="url" role="status">${err && S.draft ? err : ""}</p>`;
    }
    case "hotkeySwitch": return selectField("첫 번째 명령", "firstCid", cmdOptions(), a.firstCid) + selectField("두 번째 명령", "secondCid", cmdOptions(), a.secondCid);
  }
  return "";
}

// 설정 칸에서 고른 값을 반영한다. 처리했으면 true
const SELECT_KEYS = { folderId: "folder", profileId: "profile", pageId: "page", level: "brightness", firstCid: "hotkeySwitch", secondCid: "hotkeySwitch" };
function actionChange(k, t, b) {
  if (!SELECT_KEYS[k]) return false;
  if (b.action.type !== SELECT_KEYS[k]) return true;
  touch(); b.action[k] = k === "level" ? Number(t.value) : t.value;
  delete S.sw[b.id]; // 명령이 바뀌면 서버도 처음 쪽부터 다시 시작하므로 '다음: n쪽' 표시를 지운다
  markDirty(); render();
  return true;
}
// 시간·주소 입력: 서버 규칙을 어긴 중간값은 저장하지 않고 인라인 오류만 보인다(자동 저장 400 방지)
function actionInput(t) {
  const m = S.modal;
  if (m && m.kind === "steps" && t.dataset.step) return stepInput(m, t), true;
  const k = t.dataset.field;
  if (!k) return false;
  const b = selectedButton();
  if (!b) return true;
  const err = k === "seconds" ? timerError(t.value) : urlError(t.value);
  const box = root.querySelector(`[data-err="${k}"]`);
  if (box) box.textContent = err;
  t.toggleAttribute("aria-invalid", !!err);
  if (err) { S.draft = { bid: b.id, key: k, value: t.value }; return true; }
  S.draft = null; touch();
  if (k === "seconds") { b.action.seconds = Number(t.value); const pv = root.querySelector("[data-preview]"); if (pv) pv.textContent = fmtTime(b.action.seconds * 1000); } else b.action.url = t.value.trim();
  const name = root.querySelector(`[data-f="cell:${S.sel.i}"] strong`);
  if (name) name.textContent = keyName(b);
  markDirty();
  return true;
}

// ---------- 단계 편집 창 (Q2-A) ----------
const curKey = (m) => (m.mode === "multiSwitch" ? m.tab : "list");
const curList = (m) => m.lists[curKey(m)];
function openSteps() {
  const b = selectedButton(), a = b?.action;
  if (!a) return;
  const lists = a.type === "multi" ? { list: a.steps } : a.type === "multiSwitch" ? { first: a.first, second: a.second } : { list: a.choices };
  const legacy = new Set(); // 저장돼 있던 긴 옛 주소: 그대로 두면 서버가 허용한다(storedUrls)
  for (const l of Object.values(lists)) for (const s of l) if (s.type === "website" && s.url.length > 2048) legacy.add(s.url);
  openModal({ kind: "steps", back: '[data-f="steps-edit"]', bid: b.id, mode: a.type, lists: deepCopy(lists), legacy, tab: "first", err: "", errF: "" });
  S.focus = '[data-f="close"]'; render();
}
function stepTypes(m) {
  return [["command", "명령 실행"], ["website", "웹사이트"], ["delay", "지연"]].filter(([t]) => !(t === "delay" && m.mode === "random") && !(t === "command" && isVscode()));
}
function stepRow(m, s, i, n, min) {
  const err = (f) => (m.errF === f ? ' aria-invalid="true"' : "");
  const types = stepTypes(m).map(([t, name]) => `<option value="${t}"${t === s.type ? " selected" : ""}>${name}</option>`).join("");
  let val;
  if (s.type === "command") {
    const opts = cmdOptions().map(([v, t]) => `<option value="${esc(v)}"${v === s.cid ? " selected" : ""}>${esc(t)}</option>`);
    if (!S.cmds.has(s.cid)) opts.unshift(`<option value="${esc(s.cid)}" selected>${esc(s.cid)} (찾을 수 없음)</option>`);
    val = `<select data-step="cid" data-i="${i}" data-f="step-val:${i}" aria-label="${i + 1}번째 명령">${opts.join("")}</select>`;
  } else if (s.type === "website") {
    val = `<input type="url" maxlength="2048" data-step="url" data-i="${i}" data-f="step-val:${i}" aria-label="${i + 1}번째 웹사이트 주소" placeholder="https://" value="${esc(s.url)}"${err(`step-val:${i}`)}>`;
  } else {
    val = `<span class="with-unit"><input type="number" min="0" max="5000" step="1" inputmode="numeric" data-step="ms" data-i="${i}" data-f="step-val:${i}" aria-label="${i + 1}번째 지연(ms)" value="${Number.isFinite(s.ms) ? s.ms : ""}"${err(`step-val:${i}`)}><span class="unit">ms</span></span>`;
  }
  return `<li class="step" role="group" tabindex="0" data-step-i="${i}" data-f="step:${i}" aria-label="${i + 1}번째. Alt와 위·아래 화살표로 순서를 바꿀 수 있어요."><span class="step-no">${i + 1}</span>
    <div class="step-body"><select data-step="type" data-i="${i}" data-f="step-type:${i}" aria-label="${i + 1}번째 종류">${types}</select>${val}</div>
    <button class="iconbtn" type="button" aria-label="${i + 1}번째 삭제" title="${i + 1}번째 삭제" data-act="step-del" data-i="${i}" data-f="step-del:${i}"${n <= min ? " disabled" : ""}>${iconSvg("trash")}</button></li>`;
}
function stepsDialog(m) {
  const rand = m.mode === "random", list = curList(m), min = rand ? 2 : 1;
  const tabs = m.mode === "multiSwitch" ? `<div class="tabs" role="group" aria-label="쪽 선택">${["first", "second"].map((k, i) => `<button type="button" data-act="steps-tab" data-tab="${k}" data-f="tab:${k}" aria-pressed="${m.tab === k}">${i + 1}쪽 (${m.lists[k].length})</button>`).join("")}</div>` : "";
  const sum = sumDelay(list);
  const delay = rand ? "" : `<span class="mono${sum > MAX_DELAY_SUM ? " negative" : ""}" data-delay-sum>지연 합계: ${sum.toLocaleString("en-US")} / 10,000ms</span>`;
  return dlg(STEP_TITLES[m.mode], `${tabs}<ol class="steps" aria-label="${rand ? "후보" : "단계"} 목록">${list.map((s, i) => stepRow(m, s, i, list.length, min)).join("")}</ol>
    <div class="steps-foot"><button type="button" data-act="step-add" data-f="step-add"${list.length >= MAX_STEPS ? " disabled" : ""}>${rand ? "+ 후보 추가" : "+ 단계 추가"}</button>${delay}</div>
    ${m.err ? `<p class="negative" role="status">${esc(m.err)}</p>` : ""}<div class="foot"><button class="primary" type="button" data-act="steps-apply" data-f="steps-apply">적용</button></div>`);
}
// 종류를 직접 고른 경우(explicit)에는 쓸 수 없는 명령뿐이어도 명령 종류를 유지한다(서버가 검증한다)
function newStep(type, explicit = false) {
  if (type === "delay") return { type, ms: 500 };
  if (type === "website") return { type, url: EXAMPLE_URL };
  if (explicit && !isVscode()) {
    const list = cmdList(), c = list.find((x) => x.available) || list[0];
    if (c) return { type: "command", cid: c.cid, repoId: null };
  }
  return defaultStep();
}
function stepInput(m, t) {
  const s = curList(m)[Number(t.dataset.i)];
  if (!s) return;
  if (t.dataset.step === "url") s.url = t.value;
  if (t.dataset.step === "ms") {
    s.ms = t.value === "" ? NaN : Number(t.value);
    const el = root.querySelector("[data-delay-sum]"), sum = sumDelay(curList(m));
    if (el) { el.textContent = `지연 합계: ${sum.toLocaleString("en-US")} / 10,000ms`; el.classList.toggle("negative", sum > MAX_DELAY_SUM); }
  }
}
function stepChange(m, t) {
  const list = curList(m), i = Number(t.dataset.i), s = list[i];
  if (!s) return;
  if (t.dataset.step === "type") list[i] = newStep(t.value, true);
  else if (t.dataset.step === "cid") s.cid = t.value;
  S.focus = `[data-f="${t.dataset.f}"]`; render();
}
function stepsClick(act, el, m) {
  const list = curList(m);
  if (act === "steps-tab") { m.tab = el.dataset.tab; S.focus = `[data-f="tab:${m.tab}"]`; return render(); }
  if (act === "step-add") { if (list.length < MAX_STEPS) list.push(newStep(stepTypes(m)[0][0])); S.focus = `[data-f="step-val:${list.length - 1}"]`; return render(); }
  if (act === "step-del") {
    const i = Number(el.dataset.i);
    if (list.length > (m.mode === "random" ? 2 : 1)) list.splice(i, 1);
    S.focus = `[data-f="step:${Math.min(i, list.length - 1)}"]`; return render();
  }
  if (act === "steps-apply") return applySteps(m);
}
function stepsFirstError(m) {
  const rand = m.mode === "random", keys = m.mode === "multiSwitch" ? ["first", "second"] : ["list"];
  for (const k of keys) {
    const list = m.lists[k], pre = m.mode === "multiSwitch" ? `${k === "first" ? 1 : 2}쪽 ` : "", min = rand ? 2 : 1;
    if (list.length < min || list.length > MAX_STEPS) return { k, msg: `${pre}${rand ? "후보" : "단계"}는 ${min}~${MAX_STEPS}개여야 해요.`, f: "step-add" };
    for (let i = 0; i < list.length; i++) {
      const s = list[i], at = `${pre}${i + 1}번째: `;
      if (s.type === "website" && !m.legacy.has(s.url) && urlError(s.url)) return { k, msg: at + urlError(s.url), f: `step-val:${i}` };
      if (s.type === "delay" && !(Number.isInteger(s.ms) && s.ms >= 0 && s.ms <= 5000)) return { k, msg: `${at}지연은 0~5000ms 정수여야 해요.`, f: `step-val:${i}` };
      if (s.type === "command" && (isVscode() || !s.cid)) return { k, msg: `${at}이 프로파일에서는 명령을 묶음에 넣을 수 없어요.`, f: `step-type:${i}` };
    }
    if (!rand && sumDelay(list) > MAX_DELAY_SUM) return { k, msg: `${pre}지연 합계가 10,000ms를 넘어요.`, f: `step-val:${list.findIndex((s) => s.type === "delay")}` };
  }
  return null;
}
function applySteps(m) {
  const bad = stepsFirstError(m);
  if (bad) {
    m.err = bad.msg; m.errF = bad.f;
    if (m.mode === "multiSwitch") m.tab = bad.k;
    S.focus = `[data-f="${bad.f}"]`; return render();
  }
  const b = findButton(m.bid);
  if (!b) return closeModal();
  const clean = (l) => l.map((s) => (s.type === "command" ? { type: "command", cid: s.cid, repoId: null } : s.type === "website" ? { type: "website", url: s.url.trim() } : { type: "delay", ms: s.ms }));
  touch();
  if (m.mode === "multi") b.action.steps = clean(m.lists.list);
  else if (m.mode === "random") b.action.choices = clean(m.lists.list);
  else { b.action.first = clean(m.lists.first); b.action.second = clean(m.lists.second); delete S.sw[b.id]; }
  markDirty(); closeModal();
}

// 순서 바꾸기: 행을 끌어 놓기(Pointer Events: 마우스·터치 공통). 입력칸·선택칸·버튼 위에서는 시작하지 않는다.
// 터치는 순번을 잡아야 끌린다(행 전체를 막으면 목록을 스크롤할 수 없다).
let drag = null;
const board = document.getElementById("root"); // app.js의 root와 같은 요소(이 파일이 먼저 실행되므로 직접 찾는다)
function moveStep(m, from, dest) {
  const list = curList(m);
  list.splice(dest, 0, list.splice(from, 1)[0]);
  S.focus = `[data-f="step:${dest}"]`; render();
}
function endDrag(apply) {
  const d = drag; drag = null;
  if (!d) return;
  d.list.querySelectorAll(".dragging, .drop-before, .drop-after").forEach((e) => e.classList.remove("dragging", "drop-before", "drop-after"));
  if (!apply || !d.moved || S.modal?.kind !== "steps") return;
  const dest = d.to > d.from ? d.to - 1 : d.to;
  if (dest !== d.from) moveStep(S.modal, d.from, dest);
}
board.addEventListener("pointerdown", (e) => {
  const row = S.modal?.kind === "steps" && e.target.closest?.(".step");
  if (!row || e.target.closest("input, select, button") || (e.pointerType === "mouse" && e.button !== 0)) return;
  drag = { from: Number(row.dataset.stepI), to: Number(row.dataset.stepI), id: e.pointerId, row, list: row.parentElement, y0: e.clientY, moved: false };
  row.setPointerCapture?.(e.pointerId);
});
board.addEventListener("pointermove", (e) => {
  if (!drag || e.pointerId !== drag.id || (!drag.moved && Math.abs(e.clientY - drag.y0) < 4)) return;
  drag.moved = true; drag.row.classList.add("dragging");
  const rows = [...drag.list.children];
  let to = rows.length;
  for (let i = 0; i < rows.length; i++) { const r = rows[i].getBoundingClientRect(); if (e.clientY < r.top + r.height / 2) { to = i; break; } }
  drag.to = to;
  rows.forEach((r, i) => { r.classList.toggle("drop-before", i === to); r.classList.toggle("drop-after", to === rows.length && i === rows.length - 1); });
});
board.addEventListener("pointerup", (e) => { if (drag && e.pointerId === drag.id) endDrag(true); });
board.addEventListener("pointercancel", (e) => { if (drag && e.pointerId === drag.id) endDrag(false); });
// 키보드: 행에 초점이 있을 때 Alt+↑/↓
document.addEventListener("keydown", (e) => {
  const m = S.modal;
  if (!m || m.kind !== "steps" || !e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
  const row = e.target.closest?.("[data-step-i]");
  if (!row) return;
  e.preventDefault();
  const from = Number(row.dataset.stepI), dest = from + (e.key === "ArrowUp" ? -1 : 1);
  if (dest >= 0 && dest < curList(m).length) moveStep(m, from, dest);
});

// ---------- 폴더 ----------
function folderBar(edit) {
  const f = activeGroup();
  const items = [["folder-rename", "폴더 이름 변경"], ["folder-delete", "폴더 삭제"]];
  const menu = S.menu === "page" ? `<div class="menu" role="menu">${items.map(([a, t]) => `<button type="button" role="menuitem" data-act="${a}">${t}</button>`).join("")}</div>` : "";
  const tools = edit ? `<div class="page-tools">${iconBtn("more", "폴더 메뉴", "menu-btn", `aria-haspopup="menu" aria-expanded="${S.menu === "page"}"`)}${menu}</div>` : "";
  return `<nav class="pages folder-bar" aria-label="폴더"${edit ? ' data-align-group="deck:top"' : ""}>${iconBtn("chevL", "페이지로 돌아가기", "folder-back")}<strong class="folder-title">${esc(f.name)}</strong>${tools}</nav>`;
}
function enterFolder(id, ret) {
  S.folderId = id; S.folderRet = ret; S.hint = ""; resetEdit(false);
  S.focus = '[data-f="folder-back"]'; render();
}
function leaveFolder() {
  S.folderId = null; S.hint = ""; resetEdit(false);
  S.focus = S.folderRet || ""; render();
}
function openFolderDialog(kind, back) {
  const f = folderList().find((x) => x.id === (S.folderId || selectedButton()?.action.folderId));
  if (!f) return;
  S.menu = "";
  if (kind === "frename") { openModal({ kind, back, folderId: f.id, value: f.name, err: "" }); S.focus = '[data-f="name"]'; }
  else { openModal({ kind, back, folderId: f.id, count: f.slots.filter(Boolean).length, refs: folderRefs(f.id) }); S.focus = '[data-f="close"]'; }
  render();
}
function applyFolderDelete(m) {
  const L = S.layout, id = m.folderId, wasIn = S.folderId === id, i = S.sel?.i;
  touch();
  L.folders = folderList().filter((f) => f.id !== id);
  for (const p of L.pages) p.slots.forEach((b, k) => { if (b && b.action.type === "folder" && b.action.folderId === id) p.slots[k] = null; });
  if (wasIn) S.folderId = null;
  resetEdit(false); markDirty();
  closeModal(false);
  S.focus = wasIn ? `[data-f="page:${S.pageId}"]` : i != null ? `[data-f="cell:${i}"]` : ""; render();
}
function folderDialog(m) {
  if (m.kind === "frename") return dlg("폴더 이름 변경", `<form data-form="frename"><label>폴더 이름<input data-f="name" name="name" maxlength="41" required value="${esc(m.value)}"></label>${m.err ? `<p class="negative" role="status">${esc(m.err)}</p>` : ""}<div class="foot"><button class="primary">이름 변경</button></div></form>`);
  return dlg("폴더를 삭제할까요?", `<p>이 폴더의 버튼 ${m.count}개가 사라지고, 이 폴더를 가리키는 버튼 ${m.refs}개도 비웁니다.</p><div class="foot"><button class="primary" type="button" data-act="folder-apply" data-f="folder-apply">폴더 삭제</button></div>`);
}
function actionSubmit(e) {
  if (e.target.dataset.form !== "frename") return false;
  e.preventDefault();
  const m = S.modal, value = String(new FormData(e.target).get("name") || ""), name = value.trim();
  if (!name || name.length > 40) { m.err = "폴더 이름은 앞뒤 공백을 뺀 1~40자여야 해요."; m.value = value; S.focus = '[data-f="name"]'; render(); return true; }
  const f = folderList().find((x) => x.id === m.folderId);
  if (f) { touch(); f.name = name; markDirty(); }
  closeModal();
  return true;
}
// 편집 창의 종류별 그리기·클릭 (edit.js가 부른다). 처리했으면 true
function actionDialog(m) {
  if (m.kind === "steps") return stepsDialog(m);
  if (m.kind === "frename" || m.kind === "fdel") return folderDialog(m);
  return null;
}
function actionClick(act, el, m) {
  switch (act) {
    case "folder-back": return leaveFolder(), true;
    case "folder-open": { const b = selectedButton(); if (b?.action.type === "folder") enterFolder(b.action.folderId, `[data-f="cell:${S.sel.i}"]`); return true; }
    case "folder-del": return openFolderDialog("fdel", '[data-f="folder-del"]'), true;
    case "folder-rename": return openFolderDialog("frename", '[data-f="menu-btn"]'), true;
    case "folder-delete": return openFolderDialog("fdel", '[data-f="menu-btn"]'), true;
    case "folder-apply": return applyFolderDelete(m), true;
    case "steps-edit": return openSteps(), true;
    case "steps-tab": case "step-add": case "step-del": case "steps-apply": return m?.kind === "steps" && (stepsClick(act, el, m), true);
  }
  return false;
}

// ---------- 사용 모드: 기기에서 처리하는 동작 7종 ----------
const DEVICE_ONLY = ["folder", "profile", "page", "pageIndicator", "timer", "brightness", "sleep"];
const keyRef = (b) => `[data-f="key:${b.id}"]`;
// 누를 수 없는 이유(없으면 null). 기기 동작은 오프라인에서도 쓴다(profile만 다른 프로파일이면 서버가 필요).
function deviceOff(a) {
  const lost = (reason) => ({ text: "연결 안 됨", reason });
  if (a.type === "folder" && !folderList().some((f) => f.id === a.folderId)) return lost("대상 폴더를 찾을 수 없어요.");
  if (a.type === "page" && !S.layout.pages.some((p) => p.id === a.pageId)) return lost("대상 페이지를 찾을 수 없어요.");
  if (a.type === "profile") {
    if (!S.profiles.some((p) => p.id === a.profileId)) return lost("대상 프로파일을 찾을 수 없어요.");
    if (a.profileId !== S.profile.id && S.offline) return { text: "PC 연결 끊김", reason: "에이전트에 연결되지 않았어요. 다시 연결하세요." };
  }
  return null;
}
// 이름 아래 보조 문구(실행 결과 문구가 없을 때)
function deviceText(b) {
  const a = b.action;
  if (a.type === "pageIndicator") return `${S.layout.pages.findIndex((p) => p.id === S.pageId) + 1} / ${S.layout.pages.length}`;
  if (a.type === "timer") {
    const t = S.timers[b.id];
    if (!t) return fmtTime(a.seconds * 1000);
    if (t.status === "done") return "완료";
    return t.status === "paused" ? `${fmtTime(t.remainMs)} · 일시정지` : fmtTime(t.endAt - Date.now());
  }
  if ((a.type === "multiSwitch" || a.type === "hotkeySwitch") && b.id in S.sw) return `다음: ${S.sw[b.id] === 1 ? 2 : 1}쪽`;
  return "";
}
function pressDevice(b) {
  const a = b.action;
  S.hint = "";
  switch (a.type) {
    case "folder": return enterFolder(a.folderId, keyRef(b));
    case "page": return gotoPage(a.pageId);
    case "profile": return pressProfile(b);
    case "timer": return pressTimer(b);
    case "brightness": {
      S.dimLevel = a.level;
      const mine = (S.run[b.id] = { state: "ok", text: "적용됨" });
      setTimeout(() => { if (S.run[b.id] === mine) { delete S.run[b.id]; render(); } }, 2000);
      return render();
    }
    case "sleep": S.asleep = true; S.sleepBack = keyRef(b); S.focus = '[data-f="wake"]'; return render();
  }
}

// 타이머: 끝나는 시각(endAt) 기준으로 계산한다. 실행 중인 타이머가 있을 때만 1초 틱을 유지한다.
let tickId = 0;
function syncTick() {
  const any = Object.values(S.timers).some((t) => t.status === "running");
  if (any && !tickId) tickId = setInterval(tick, 1000);
  if (!any && tickId) { clearInterval(tickId); tickId = 0; }
}
function tick() {
  let ended = false;
  for (const t of Object.values(S.timers)) if (t.status === "running" && t.endAt - Date.now() <= 0) { t.status = "done"; t.remainMs = 0; ended = true; }
  if (ended) { syncTick(); return render(); }
  for (const [id, t] of Object.entries(S.timers)) {
    if (t.status !== "running") continue;
    const el = root.querySelector(`[data-f="key:${id}"] .key-state`);
    if (el) el.textContent = fmtTime(t.endAt - Date.now());
  }
}
function stopAllTimers() { S.timers = {}; syncTick(); }
function pressTimer(b) {
  const t = S.timers[b.id], now = Date.now(), total = b.action.seconds * 1000;
  if (!t) S.timers[b.id] = { status: "running", endAt: now + total, remainMs: total };
  else if (t.status === "running") { t.remainMs = Math.max(0, t.endAt - now); t.status = t.remainMs ? "paused" : "done"; }
  else if (t.status === "paused") { t.status = "running"; t.endAt = now + t.remainMs; }
  else delete S.timers[b.id];
  syncTick(); render();
}
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && S.phase === "board") tick(); });

// 잠자기: 첫 클릭·키 입력은 깨우기만 하고 아래 키로 넘기지 않는다(D2 §5.3).
function wake() { S.asleep = false; S.focus = S.sleepBack; render(); }
for (const type of ["click", "keydown"]) {
  document.addEventListener(type, (e) => {
    if (!S.asleep) return;
    e.preventDefault(); e.stopPropagation();
    if (!(type === "keydown" && e.repeat)) wake(); // 키를 누르고 있는 반복 입력은 깨우지 않는다
  }, true);
}
function overlaysView() {
  const dim = S.dimLevel < 100 ? `<div class="dim-overlay" aria-hidden="true" style="opacity: ${(100 - S.dimLevel) / 100}"></div>` : "";
  const sleep = S.asleep ? `<div class="sleep-overlay" role="dialog" aria-modal="true" aria-label="잠자기 화면. 화면을 누르거나 아무 키를 눌러 깨우세요." tabindex="0" data-f="wake"></div>` : "";
  return dim + sleep;
}

// 프로파일 전환: 느린 이전 응답은 순번으로 버린다(frontend-state).
let profileSeq = 0;
async function pressProfile(b) {
  const id = b.action.profileId;
  if (id === S.profile.id) { ++profileSeq; S.folderId = null; S.run = {}; return gotoPage(S.layout.pages[0]?.id || null); }
  const seq = ++profileSeq, mine = (S.run[b.id] = { state: "busy", text: "" });
  render();
  const stale = () => seq !== profileSeq || S.mode !== "use";
  const drop = () => { if (S.run[b.id] === mine) { delete S.run[b.id]; render(); } };
  const fail = (text, hint) => { if (S.run[b.id] === mine) { mine.state = "fail"; mine.text = text; } if (hint) S.hint = hint; render(); };
  await guard(async () => {
    const p = await call("GET", `/api/v1/profiles/${id}`);
    if (stale()) return drop();
    if (p.status === 404) return fail("연결 안 됨", "대상 프로파일을 찾을 수 없어요.");
    if (p.status !== 200) return fail("실행 실패", p.body.error || "프로파일을 읽지 못했어요.");
    const next = p.body.profile, lay = next.layouts[S.device];
    if (!lay) return fail("연결 안 됨", "대상 프로파일에 이 기기 종류의 배치가 없어요.");
    const cm = await fetchCommands(next);
    if (stale()) return drop();
    stopAllTimers();
    S.profile = next; S.layout = lay; Object.assign(S, cm); S.editDevice = S.device;
    localStorage.setItem(PROFILE_KEY, next.id);
    S.folderId = null; S.pageId = lay.pages[0]?.id || null; S.run = {}; S.sw = {}; S.hint = ""; resetEdit(true);
    if (S.modal) { S.modal = null; if (history.state?.modal) history.back(); } // 이전 프로파일 버튼의 확인 창을 닫는다
    render();
  }, () => { if (!stale()) { fail("PC 연결 끊김"); goOffline(); } });
}
