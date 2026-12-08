// DAW Deck 웹앱
// 버튼은 플러그인 ID(cid)로 저장합니다. 생성기를 다시 돌려 단축키가 바뀌어도 버튼 배치는 유지됩니다.
const $ = (s) => document.querySelector(s);

const VENDOR_STYLE = [
  [/arturia/i, "Arturia", "#2f6fd6"],
  [/fabfilter/i, "FabFilter", "#d9861c"],
  [/soundtoys/i, "Soundtoys", "#c93a3a"],
  [/universal audio|uad/i, "UAD", "#6a4fc9"],
  [/cableguys/i, "Cableguys", "#17996b"],
  [/spectrasonics/i, "Spectra", "#b23a82"],
  [/xfer/i, "Xfer", "#14879a"],
];
function vendorInfo(v = "") {
  const hit = VENDOR_STYLE.find(([re]) => re.test(v));
  return hit ? { short: hit[1], color: hit[2] } : { short: v.split(/[ (]/)[0], color: "#4b5563" };
}
const shortName = (n) => n
  .replace(/^UADx\s+/, "")
  .replace(/\bCompressor\b/, "Comp")
  .replace(/\bChannel Strip\b/, "Ch Strip")
  .replace(/\bPreamp and EQ\b/, "Pre/EQ")
  .replace(/\bTape Recorder\b/, "Tape");

let plugins = [];            // mapping.json
let byCid = new Map();
let store = {};              // 서버에 저장되는 전체: { phone: layout, tablet: layout }
let layout = null;           // 이 기기 종류의 배치 { cols, rows, pages: [{ name, slots: [{cid,label}|null] }] }
// 폰과 태블릿은 화면 크기가 달라 배치를 따로 저장합니다
const DEVICE = Math.min(screen.width, screen.height) < 600 ? "phone" : "tablet";
let pageIdx = 0;
let editing = false;
let editSlot = null;         // 편집 중인 칸 번호
let moveFrom = null;         // 바꾸기 시작한 칸 번호

const slotCount = () => layout.cols * layout.rows;
const page = () => layout.pages[pageIdx];

function defaultLayout() {
  return DEVICE === "phone"
    ? { cols: 4, rows: 6, pages: [{ name: "메인", slots: [] }] }
    : { cols: 8, rows: 4, pages: [{ name: "메인", slots: [] }] };
}

// ---------- 서버 ----------
async function api(path, opts) {
  const r = await fetch(path, opts);
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.json();
}
let saveTimer;
function saveLayout() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    api("/api/layout", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(store) })
      .then(() => setStatus(true))
      .catch(() => { setStatus(false); toast("저장 실패: 서버 연결을 확인하세요"); });
  }, 300);
}
function setStatus(on) { $("#status").className = "status " + (on ? "on" : "off"); }

let toastTimer;
function toast(msg, ms = 1800) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), ms);
}

// ---------- 그리기 ----------
function goPage(i) {
  pageIdx = (i + layout.pages.length) % layout.pages.length;
  moveFrom = null; render();
}

function renderPager() {
  $("#pageName").textContent = page().name;
  const dots = $("#dots");
  dots.innerHTML = "";
  layout.pages.forEach((p, i) => {
    const b = document.createElement("button");
    b.className = "dot" + (i === pageIdx ? " active" : "");
    b.textContent = i + 1;
    b.title = p.name;
    b.onclick = () => goPage(i);
    dots.appendChild(b);
  });
  dots.querySelector(".active")?.scrollIntoView({ inline: "center", block: "nearest" });
  const single = layout.pages.length < 2;
  $("#prevBtn").style.visibility = $("#nextBtn").style.visibility = single ? "hidden" : "visible";
}

// 키 하나의 모양 (덱과 검색 목록에서 같이 씀)
function keyFace(el, p, label) {
  el.style.setProperty("--c", p ? categoryColor(p.name) : "#3a3c41");
  if (!p) el.classList.add("missing");
  el.innerHTML = `<span class="ic">${iconSvg(p ? p.name : "")}</span><span class="label"></span>`;
  el.querySelector(".label").textContent = label;
}

// 화면에 꽉 차는 정사각형 키 크기 계산
function fit() {
  const st = $("#stage");
  const W = st.clientWidth - 28, H = st.clientHeight - 16;
  const r = 0.16; // 간격 = 키 크기 x r
  const { cols, rows } = layout;
  const pad = 2 * r; // 덱 안쪽 여백(간격과 같음)
  const k = Math.floor(Math.min(W / (cols + (cols - 1) * r + pad), H / (rows + (rows - 1) * r + pad), 150));
  document.documentElement.style.setProperty("--k", k + "px");
  document.documentElement.style.setProperty("--g", Math.round(k * r) + "px");
}

function renderGrid() {
  const grid = $("#grid");
  grid.style.gridTemplateColumns = `repeat(${layout.cols}, var(--k))`;
  grid.innerHTML = "";
  for (let i = 0; i < slotCount(); i++) {
    const slot = page().slots[i];
    const p = slot && byCid.get(slot.cid);
    const b = document.createElement("button");
    b.className = "key";
    if (!slot) b.classList.add("empty");
    else keyFace(b, p, slot.label || (p ? shortName(p.name) : "설치 안 됨"));
    if (moveFrom === i) b.classList.add("moving");
    b.onclick = () => onKey(i, b);
    grid.appendChild(b);
  }
}

function render() {
  document.body.classList.toggle("editing", editing);
  $("#editBar").hidden = !editing;
  $("#editBtn").classList.toggle("on", editing);
  $("#colsInput").value = layout.cols;
  $("#rowsInput").value = layout.rows;
  fit();
  renderPager();
  renderGrid();
}
addEventListener("resize", () => layout && fit());

// ---------- 버튼 누르기 ----------
async function onKey(i, el) {
  if (editing) {
    if (moveFrom !== null) {
      const s = page().slots;
      [s[moveFrom], s[i]] = [s[i] || null, s[moveFrom] || null];
      moveFrom = null; saveLayout(); render(); return;
    }
    return openSheet(i);
  }
  const slot = page().slots[i];
  if (!slot) return;
  const p = byCid.get(slot.cid);
  if (!p) return toast("이 플러그인은 현재 매핑에 없습니다");
  navigator.vibrate?.(8);
  try {
    await api("/api/press", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ key: p.key }) });
    flash(el, "flash-ok"); setStatus(true);
  } catch (e) {
    flash(el, "flash-err"); setStatus(false); toast("실패: " + e.message);
  }
}
function flash(el, cls) { el.classList.add(cls); setTimeout(() => el.classList.remove(cls), 220); }

// ---------- 편집 시트 ----------
function openSheet(i) {
  editSlot = i;
  const slot = page().slots[i];
  $("#labelInput").value = slot?.label || "";
  $("#search").value = "";
  renderResults();
  $("#sheet").hidden = false;
  if (innerWidth > 700) $("#search").focus();
}
function closeSheet() {
  const slot = page().slots[editSlot];
  if (slot) {
    const label = $("#labelInput").value.trim();
    if (label) slot.label = label; else delete slot.label;
    saveLayout();
  }
  $("#sheet").hidden = true; editSlot = null; render();
}
function renderResults() {
  const q = $("#search").value.trim().toLowerCase();
  const cur = page().slots[editSlot]?.cid;
  const ul = $("#results");
  ul.innerHTML = "";
  if (page().slots[editSlot]) {
    const li = document.createElement("li");
    const b = document.createElement("button");
    b.className = "swap";
    b.textContent = "↔ 다른 칸과 자리 바꾸기";
    b.onclick = () => { moveFrom = editSlot; $("#sheet").hidden = true; editSlot = null; render(); toast("바꿀 칸을 누르세요"); };
    li.appendChild(b); ul.appendChild(li);
  }
  let lastVendor = null;
  plugins
    .filter((p) => !q || (p.name + " " + p.vendor).toLowerCase().includes(q))
    .forEach((p) => {
      const v = vendorInfo(p.vendor).short;
      if (v !== lastVendor) {
        const g = document.createElement("li");
        g.className = "group"; g.textContent = v; ul.appendChild(g); lastVendor = v;
      }
      const li = document.createElement("li");
      const b = document.createElement("button");
      if (p.cid === cur) b.className = "current";
      const mini = document.createElement("span");
      mini.className = "key mini";
      keyFace(mini, p, "");
      const nm = document.createElement("span");
      nm.className = "nm"; nm.textContent = shortName(p.name);
      const fmt = document.createElement("small");
      fmt.textContent = p.format;
      b.append(mini, nm, fmt);
      b.onclick = () => {
        const old = page().slots[editSlot];
        page().slots[editSlot] = { cid: p.cid, ...(old?.label && old.cid === p.cid ? { label: old.label } : {}) };
        $("#labelInput").value = page().slots[editSlot].label || "";
        closeSheet();
      };
      li.appendChild(b); ul.appendChild(li);
    });
}

// ---------- 회사별 자동 배치 ----------
function autoLayout() {
  if (!confirm("현재 페이지를 모두 지우고 회사별 페이지로 다시 배치할까요?")) return;
  const n = slotCount();
  const groups = new Map();
  for (const p of plugins) {
    const v = vendorInfo(p.vendor).short;
    if (!groups.has(v)) groups.set(v, []);
    groups.get(v).push(p);
  }
  const pages = [];
  for (const [v, list] of groups) {
    const chunks = Math.ceil(list.length / n);
    for (let c = 0; c < chunks; c++) {
      pages.push({
        name: chunks > 1 ? `${v} ${c + 1}` : v,
        slots: list.slice(c * n, (c + 1) * n).map((p) => ({ cid: p.cid })),
      });
    }
  }
  layout.pages = pages.length ? pages : [{ name: "메인", slots: [] }];
  pageIdx = 0; saveLayout(); render();
  toast(`${plugins.length}개를 ${layout.pages.length}페이지에 배치했습니다`);
}

// ---------- 이벤트 ----------
$("#editBtn").onclick = () => { editing = !editing; moveFrom = null; render(); };
$("#sheetClose").onclick = closeSheet;
$("#sheet").onclick = (e) => { if (e.target.id === "sheet") closeSheet(); };
$("#search").oninput = renderResults;
$("#clearBtn").onclick = () => { page().slots[editSlot] = null; saveLayout(); $("#sheet").hidden = true; editSlot = null; render(); };
$("#autoBtn").onclick = autoLayout;
$("#prevBtn").onclick = () => goPage(pageIdx - 1);
$("#nextBtn").onclick = () => goPage(pageIdx + 1);
$("#addPageBtn").onclick = () => {
  const name = prompt("새 페이지 이름", `페이지 ${layout.pages.length + 1}`);
  if (!name) return;
  layout.pages.push({ name, slots: [] }); pageIdx = layout.pages.length - 1; saveLayout(); render();
};
$("#renamePageBtn").onclick = () => {
  const name = prompt("페이지 이름", page().name);
  if (name) { page().name = name; saveLayout(); render(); }
};
$("#delPageBtn").onclick = () => {
  if (layout.pages.length === 1) return toast("마지막 페이지는 지울 수 없습니다");
  if (!confirm(`'${page().name}' 페이지를 삭제할까요?`)) return;
  layout.pages.splice(pageIdx, 1); pageIdx = Math.max(0, pageIdx - 1); saveLayout(); render();
};
for (const [id, k] of [["#colsInput", "cols"], ["#rowsInput", "rows"]]) {
  $(id).onchange = (e) => {
    const v = Math.min(10, Math.max(2, Number(e.target.value) || layout[k]));
    layout[k] = v; saveLayout(); render();
  };
}

// 페이지 좌우 스와이프
let sx = null;
$("#grid").addEventListener("touchstart", (e) => (sx = e.touches[0].clientX), { passive: true });
$("#grid").addEventListener("touchend", (e) => {
  if (sx === null || editing) return;
  const dx = e.changedTouches[0].clientX - sx; sx = null;
  if (Math.abs(dx) < 70) return;
  goPage(pageIdx + (dx < 0 ? 1 : -1));
});

// ---------- 시작 ----------
(async function init() {
  try {
    plugins = await api("/api/plugins");
    store = (await api("/api/layout")) || {};
    if (store.pages) store = { [DEVICE]: store }; // 예전 형식
    layout = store[DEVICE] || (store[DEVICE] = defaultLayout());
    setStatus(true);
  } catch (e) {
    setStatus(false);
    layout = store[DEVICE] = defaultLayout();
    toast("서버에 연결할 수 없습니다", 4000);
  }
  byCid = new Map(plugins.map((p) => [p.cid, p]));
  render();
  if (!layout.pages.some((p) => p.slots.some(Boolean)) && plugins.length) {
    toast("편집 › 회사별 자동 배치로 한 번에 채울 수 있어요", 4000);
  }
})();
