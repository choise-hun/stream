"use strict";
// 프로파일 모델: 배치 검사, 파일 저장, 옛 layout.json 이전, 가져오기·내보내기(명세 §5).
// 배치에는 cid만 저장한다. 키는 어댑터가 누를 때 찾는다(H-ARCH-08).
const nodeFs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { ApiError } = require("./http-guard");

const DEVICES = ["phone", "tablet", "desktop"];
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const REPO_RE = /^[a-z0-9-]{1,32}$/;
const CONTROL_RE = /[\u0000-\u001f\u007f]/;
const URL_LIMIT = 2048;
const LEGACY_URL_LIMIT = URL_LIMIT * 10; // 직렬화 전 길이만 검사한 파일의 UTF-8 퍼센트 인코딩을 수용한다.
const PRESET_ID = "studio-one-default";
const PRESET_ORDER = new Map(
  ["studio-one-by-vendor", "studio-one-by-category", PRESET_ID, "vscode-dev"].map((id, i) => [id, i]),
);

const bad = (m) => new ApiError(400, "INVALID_REQUEST", m);
const badAction = (m) => new ApiError(400, "INVALID_ACTION", m);
const corrupt = () => new ApiError(500, "STORAGE_CORRUPT", "저장된 파일을 읽을 수 없어요. 파일을 옮기거나 고친 뒤 다시 시도하세요.");
const notFound = (m = "없는 항목입니다") => new ApiError(404, "NOT_FOUND", m);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;
const clone = (v) => JSON.parse(JSON.stringify(v));

function cleanName(v, what = "프로파일") {
  const t = typeof v === "string" ? v.trim() : "";
  if (t.length < 1 || t.length > 40) throw bad(`${what} 이름은 앞뒤 공백을 뺀 1~40자여야 합니다`);
  return t;
}

function cleanUrl(v, { legacy = false } = {}) {
  const limit = legacy ? LEGACY_URL_LIMIT : URL_LIMIT;
  if (typeof v !== "string" || v.length > limit || CONTROL_RE.test(v)) throw badAction("웹사이트 주소가 올바르지 않습니다");
  let u;
  try {
    u = new URL(v);
  } catch {
    throw badAction("웹사이트 주소가 올바르지 않습니다");
  }
  if ((u.protocol !== "http:" && u.protocol !== "https:") || u.username || u.password) {
    throw badAction("http·https 주소만 쓸 수 있고 사용자 정보는 넣을 수 없습니다");
  }
  if (u.href.length > limit) throw badAction("웹사이트 주소가 너무 길어요");
  return u.href;
}

function checkCid(cid, c, inBundle) {
  if (typeof cid !== "string" || cid.length < 1 || cid.length > 128) throw bad("cid는 1~128자 문자열이어야 합니다");
  const owner = c.ownerOf(cid);
  if (owner && owner !== c.adapter) throw new ApiError(400, "ADAPTER_MISMATCH", "이 프로파일의 프로그램에서 쓸 수 없는 명령입니다");
  if (inBundle && owner === "vscode") throw badAction("Git 명령은 묶음에 넣을 수 없습니다");
  return cid;
}

// 묶음 한쪽의 단계 목록. 지연 합계는 10초 이하.
function cleanList(list, c, mode, min, max) {
  if (!Array.isArray(list) || list.length < min || list.length > max) throw bad(`동작은 ${min}~${max}개여야 합니다`);
  const out = list.map((a) => cleanAction(a, c, mode));
  if (out.reduce((sum, a) => sum + (a.type === "delay" ? a.ms : 0), 0) > 10000) throw bad("지연의 합은 10초 이하여야 합니다");
  return out;
}

// mode: top(버튼 동작) · step(multi 단계) · choice(random 후보). 모르는 필드는 버린다.
function cleanAction(a, c, mode = "top") {
  if (!isObj(a) || typeof a.type !== "string") throw badAction("동작 종류가 없습니다");
  const t = a.type;
  if (mode === "step" && !["command", "website", "delay"].includes(t)) throw badAction(`묶음에 넣을 수 없는 동작입니다: ${t}`);
  if (mode === "choice" && !["command", "website"].includes(t)) throw badAction(`무작위 후보에 넣을 수 없는 동작입니다: ${t}`);
  const inBundle = mode !== "top";
  switch (t) {
    case "command": {
      const cid = checkCid(a.cid, c, inBundle);
      const repoId = a.repoId === undefined ? null : a.repoId;
      const okRepo = c.adapter === "vscode" ? repoId === null || (typeof repoId === "string" && REPO_RE.test(repoId)) : repoId === null;
      if (!okRepo) throw bad("repoId가 올바르지 않습니다");
      return { type: t, cid, repoId };
    }
    case "folder":
      if (c.inFolder) throw badAction("폴더 안에 폴더를 넣을 수 없습니다");
      if (!c.folderIds.has(a.folderId)) throw badAction("배치에 없는 폴더입니다");
      return { type: t, folderId: a.folderId };
    case "page":
      if (!c.pageIds.has(a.pageId)) throw badAction("배치에 없는 페이지입니다");
      return { type: t, pageId: a.pageId };
    case "profile":
      if (typeof a.profileId !== "string" || !UUID_RE.test(a.profileId)) throw bad("profileId가 올바르지 않습니다");
      return { type: t, profileId: a.profileId };
    case "pageIndicator":
    case "sleep":
      return { type: t };
    case "timer":
      if (!isInt(a.seconds, 1, 86400)) throw bad("타이머는 1~86400초여야 합니다");
      return { type: t, seconds: a.seconds };
    case "brightness":
      if (![100, 75, 50, 25].includes(a.level)) throw bad("밝기는 100·75·50·25 중 하나여야 합니다");
      return { type: t, level: a.level };
    case "website":
      return { type: t, url: cleanUrl(a.url, { legacy: c.legacyUrls === true || c.legacyUrls?.has(a.url) }) };
    case "delay":
      if (!isInt(a.ms, 0, 5000)) throw bad("지연은 0~5000ms여야 합니다");
      return { type: t, ms: a.ms };
    case "multi":
      return { type: t, steps: cleanList(a.steps, c, "step", 1, 20) };
    case "multiSwitch":
      return { type: t, first: cleanList(a.first, c, "step", 1, 20), second: cleanList(a.second, c, "step", 1, 20) };
    case "random":
      return { type: t, choices: cleanList(a.choices, c, "choice", 2, 20) };
    case "hotkeySwitch":
      if (c.adapter === "vscode") throw badAction("VS Code 프로파일에서는 쓸 수 없는 동작입니다");
      return { type: t, firstCid: checkCid(a.firstCid, c, false), secondCid: checkCid(a.secondCid, c, false) };
    default:
      throw badAction(`모르는 동작 종류입니다: ${t}`);
  }
}

// 저장·가져오기·이전에 공통으로 쓰는 검사. 정리된 배치({ cols, rows, pages, folders })를 돌려준다.
function validateLayout(layout, { adapter, ownerOf, legacyUrls }) {
  if (!isObj(layout)) throw bad("배치는 객체여야 합니다");
  if (!isInt(layout.cols, 2, 10) || !isInt(layout.rows, 2, 10)) throw bad("cols·rows는 2~10의 정수여야 합니다");
  const rawFolders = layout.folders === undefined ? [] : layout.folders;
  if (!Array.isArray(layout.pages) || layout.pages.length < 1 || layout.pages.length > 50) throw bad("페이지는 1~50개여야 합니다");
  if (!Array.isArray(rawFolders) || rawFolders.length > 50) throw bad("폴더는 0~50개여야 합니다");

  const used = new Set(); // 페이지·폴더 ID는 배치 안에서 유일
  const head = (x, what) => {
    if (!isObj(x) || typeof x.id !== "string" || !ID_RE.test(x.id) || used.has(x.id)) throw bad(`${what} ID가 올바르지 않거나 겹칩니다`);
    used.add(x.id);
    if (!Array.isArray(x.slots) || x.slots.length > 100) throw bad(`${what}의 칸은 최대 100개입니다`);
    return { id: x.id, name: cleanName(x.name, what) };
  };
  const pages = layout.pages.map((p) => ({ ...head(p, "페이지"), raw: p.slots }));
  const folders = rawFolders.map((f) => ({ ...head(f, "폴더"), raw: f.slots }));

  const ctx = { adapter, ownerOf, legacyUrls, pageIds: new Set(pages.map((p) => p.id)), folderIds: new Set(folders.map((f) => f.id)), inFolder: false };
  const buttonIds = new Set();
  const slots = (raw, inFolder) => raw.map((b) => {
    if (b === null) return null;
    if (!isObj(b) || typeof b.id !== "string" || !ID_RE.test(b.id) || buttonIds.has(b.id)) throw bad("버튼 ID가 올바르지 않거나 겹칩니다");
    buttonIds.add(b.id);
    const label = b.label === undefined ? "" : b.label;
    if (typeof label !== "string" || label.length > 40) throw bad("버튼 이름은 0~40자여야 합니다");
    return { id: b.id, label, action: cleanAction(b.action, { ...ctx, inFolder }) };
  });
  return {
    cols: layout.cols,
    rows: layout.rows,
    pages: pages.map((p) => ({ id: p.id, name: p.name, slots: slots(p.raw, false) })),
    folders: folders.map((f) => ({ id: f.id, name: f.name, slots: slots(f.raw, true) })),
  };
}

function storedUrls(layout) {
  const urls = new Set();
  function collect(action) {
    if (action.type === "website" && action.url.length > URL_LIMIT) urls.add(action.url);
    if (action.type === "multi") action.steps.forEach(collect);
    if (action.type === "multiSwitch") {
      action.first.forEach(collect);
      action.second.forEach(collect);
    }
    if (action.type === "random") action.choices.forEach(collect);
  }
  for (const group of [...layout.pages, ...layout.folders]) {
    for (const button of group.slots) if (button) collect(button.action);
  }
  return urls;
}

// 가져오기·프리셋용: 페이지·폴더·버튼 ID와 참조를 새로 만들고, 자기 자신을 가리키는 profile 동작을 새 ID로 바꾼다.
function renumber(layout, newProfileId, sourceProfileId) {
  const pageMap = new Map(layout.pages.map((p, i) => [p.id, `p${i + 1}`]));
  const folderMap = new Map(layout.folders.map((f, i) => [f.id, `f${i + 1}`]));
  let n = 0;
  const slots = (list) => list.map((b) => {
    if (b === null) return null;
    const action = { ...b.action };
    if (action.type === "page") action.pageId = pageMap.get(action.pageId);
    if (action.type === "folder") action.folderId = folderMap.get(action.folderId);
    if (action.type === "profile" && action.profileId === sourceProfileId) action.profileId = newProfileId;
    return { id: `b${++n}`, label: b.label, action };
  });
  return {
    cols: layout.cols,
    rows: layout.rows,
    pages: layout.pages.map((p) => ({ id: pageMap.get(p.id), name: p.name, slots: slots(p.slots) })),
    folders: layout.folders.map((f) => ({ id: folderMap.get(f.id), name: f.name, slots: slots(f.slots) })),
  };
}

function createProfileStore({ dataDir, presetsDir, adapters, uuid = crypto.randomUUID, log = console, fs = nodeFs }) {
  const profilesDir = path.join(dataDir, "profiles");
  const migratingDir = path.join(dataDir, "profiles.migrating");
  const legacyPath = path.join(dataDir, "layout.json");
  const fileOf = (id) => path.join(profilesDir, `${id}.json`);

  function readJsonFile(file) {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8"));
    } catch (e) {
      if (e.code === "ENOENT") return undefined;
      throw e instanceof SyntaxError ? corrupt() : e;
    }
  }

  function writeJsonFile(file, value) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const pending = `${file}.tmp`;
    fs.writeFileSync(pending, JSON.stringify(value, null, 1));
    fs.renameSync(pending, file);
  }

  // ---------- 프리셋 ----------
  function loadPresets() {
    const found = new Map();
    let names = [];
    try {
      names = fs.readdirSync(presetsDir).filter((n) => n.endsWith(".json"));
    } catch {
      return found;
    }
    for (const n of names) {
      try {
        const f = JSON.parse(fs.readFileSync(path.join(presetsDir, n), "utf8"));
        if (f.format === "streamdeckstyle.profile" && typeof f.presetId === "string") found.set(f.presetId, f);
      } catch (e) {
        log.error("프리셋을 읽지 못했습니다:", n, e.message);
      }
    }
    return found;
  }

  // ---------- 가져오기 (프리셋·파일 공통) ----------
  function build(file, name) {
    if (!isObj(file) || file.format !== "streamdeckstyle.profile" || file.version !== 1) throw bad("프로파일 파일 형식이 아닙니다");
    const src = file.profile;
    if (!isObj(src) || !isObj(src.layouts)) throw bad("프로파일 내용이 없습니다");
    if (!adapters.ids.includes(src.adapter)) throw bad("알 수 없는 프로그램입니다");
    if (file.sourceProfileId !== null && typeof file.sourceProfileId !== "string") throw bad("sourceProfileId가 올바르지 않습니다");
    const checked = cleanName(name === undefined ? src.name : name);
    const ownerOf = adapters.snapshot();
    const id = uuid();
    const layouts = {};
    for (const d of DEVICES) {
      layouts[d] = { revision: 1, ...renumber(validateLayout(src.layouts[d], { adapter: src.adapter, ownerOf }), id, file.sourceProfileId) };
    }
    return { schemaVersion: 1, id, name: checked, adapter: src.adapter, layouts };
  }

  // ---------- 이전 (옛 layout.json -> 프로파일) ----------
  function convertLegacy(l, ownerOf) {
    try {
      if (!isObj(l) || !Array.isArray(l.pages)) throw corrupt();
      let n = 0;
      const pages = l.pages.map((p, i) => {
        if (!isObj(p) || !Array.isArray(p.slots)) throw corrupt();
        const slots = p.slots.map((s) => {
          if (s === null) return null;
          if (!isObj(s) || typeof s.cid !== "string") throw corrupt();
          return { id: `b${++n}`, label: s.label === undefined ? "" : s.label, action: { type: "command", cid: s.cid, repoId: null } };
        });
        return { id: `p${i + 1}`, name: p.name, slots };
      });
      return validateLayout({ cols: l.cols, rows: l.rows, pages, folders: [] }, { adapter: "studio-one", ownerOf });
    } catch (e) {
      throw e instanceof ApiError ? corrupt() : e;
    }
  }

  function migrate() {
    const preset = loadPresets().get(PRESET_ID);
    if (!preset) throw new Error(`프리셋 ${PRESET_ID}을 찾을 수 없습니다 (${presetsDir})`);
    const profile = build(preset, "Studio One");
    const saved = readJsonFile(legacyPath);
    if (saved !== undefined) {
      if (!isObj(saved)) throw corrupt();
      const ownerOf = adapters.snapshot();
      const side = Array.isArray(saved.pages) ? { phone: saved, tablet: saved } : saved;
      for (const d of ["phone", "tablet"]) {
        if (side[d] !== undefined) profile.layouts[d] = { revision: 1, ...convertLegacy(side[d], ownerOf) };
      }
      profile.layouts.desktop = clone(profile.layouts.tablet);
    }
    fs.rmSync(migratingDir, { recursive: true, force: true });
    try {
      fs.mkdirSync(migratingDir, { recursive: true });
      fs.writeFileSync(path.join(migratingDir, `${profile.id}.json`), JSON.stringify(profile, null, 1));
      fs.renameSync(migratingDir, profilesDir);
    } catch (e) {
      fs.rmSync(migratingDir, { recursive: true, force: true });
      throw e;
    }
    log.log("layout.json을 프로파일로 옮겼습니다:", profile.id);
  }

  const ensure = () => {
    if (!fs.existsSync(profilesDir)) migrate();
  };

  // ---------- 읽기·쓰기 ----------
  function read(id) {
    if (typeof id !== "string" || !UUID_RE.test(id)) throw notFound("없는 프로파일입니다"); // 파일 시스템을 보기 전에 거른다
    ensure();
    const p = readJsonFile(fileOf(id));
    if (p === undefined) throw notFound("없는 프로파일입니다");
    if (!isObj(p) || p.schemaVersion !== 1 || p.id !== id || !adapters.ids.includes(p.adapter) || !isObj(p.layouts)) throw corrupt();
    try {
      cleanName(p.name);
      for (const device of DEVICES) {
        const layout = p.layouts[device];
        if (!isObj(layout) || !Number.isInteger(layout.revision) || layout.revision < 1 || !Array.isArray(layout.folders)) throw corrupt();
        // 현재 PC의 명령 등록 상태는 저장 파일의 구조와 별개다. 어댑터 소유권은 저장·실행 시 검사한다.
        validateLayout(layout, { adapter: p.adapter, ownerOf: () => undefined, legacyUrls: true });
      }
    } catch (e) {
      throw e instanceof ApiError ? corrupt() : e;
    }
    return p;
  }

  function list() {
    ensure();
    const out = [];
    for (const n of fs.readdirSync(profilesDir)) {
      const id = n.endsWith(".json") ? n.slice(0, -5) : "";
      if (!UUID_RE.test(id)) continue;
      try {
        out.push(read(id));
      } catch (e) {
        if (!(e instanceof ApiError)) throw e;
        log.error("프로파일 파일을 건너뜁니다:", n);
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  }

  const summary = (p) => ({ id: p.id, name: p.name, adapter: p.adapter });

  return {
    presets() {
      const rank = (id) => PRESET_ORDER.get(id) ?? PRESET_ORDER.size;
      return [...loadPresets().values()]
        .map((f) => ({ id: f.presetId, name: f.profile.name, adapter: f.profile.adapter }))
        .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
    },
    list: () => list().map(summary),
    get: read,
    create({ presetId, name }) {
      ensure();
      const preset = typeof presetId === "string" ? loadPresets().get(presetId) : null;
      if (!preset) throw notFound("없는 프리셋입니다");
      const p = build(preset, name);
      writeJsonFile(fileOf(p.id), p);
      return p;
    },
    import(file) {
      ensure();
      const p = build(file);
      writeJsonFile(fileOf(p.id), p);
      return p;
    },
    rename(id, name) {
      const p = read(id);
      p.name = cleanName(name);
      writeJsonFile(fileOf(id), p);
      return p;
    },
    remove(id) {
      read(id);
      if (list().length <= 1) throw new ApiError(409, "LAST_PROFILE", "마지막 프로파일은 지울 수 없어요");
      fs.unlinkSync(fileOf(id));
    },
    // 읽기·검사·쓰기를 동기로 한다. 같은 baseRevision의 둘째 저장은 LAYOUT_CONFLICT다.
    saveLayout(id, device, baseRevision, layout) {
      if (!DEVICES.includes(device)) throw bad("기기 종류가 올바르지 않습니다");
      if (!Number.isInteger(baseRevision)) throw bad("baseRevision이 올바르지 않습니다");
      const p = read(id);
      const legacyUrls = storedUrls(p.layouts[device]);
      const clean = validateLayout(layout, { adapter: p.adapter, ownerOf: adapters.snapshot(), legacyUrls });
      const current = p.layouts[device].revision;
      if (baseRevision !== current) throw new ApiError(409, "LAYOUT_CONFLICT", "다른 곳에서 먼저 바뀌었어요. 다시 불러오세요.", { revision: current });
      p.layouts[device] = { revision: current + 1, ...clean };
      writeJsonFile(fileOf(id), p);
      return current + 1;
    },
    export(id) {
      const p = read(id);
      const layouts = {};
      for (const d of DEVICES) {
        const { revision, ...rest } = p.layouts[d]; // eslint-disable-line no-unused-vars
        layouts[d] = rest;
      }
      return { format: "streamdeckstyle.profile", version: 1, sourceProfileId: p.id, profile: { name: p.name, adapter: p.adapter, layouts } };
    },
  };
}

module.exports = { validateLayout, createProfileStore, cleanUrl, DEVICES, UUID_RE, ID_RE };
