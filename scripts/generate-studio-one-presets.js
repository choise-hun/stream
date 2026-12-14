"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { validateLayout } = require("../app/agent/profiles");
const categories = require("../app/presets/studio-one-categories.json");

const PRESETS_DIR = path.join(__dirname, "../app/presets");
const GRIDS = { phone: [4, 6], tablet: [8, 4], desktop: [8, 4] };
const CATEGORY_ORDER = [
  "Comp", "EQ", "Preamp & Strip", "Reverb", "Delay", "Modulation",
  "Saturation & Tape", "Filter", "Creative & Vocal", "Utility & Mic", "미분류",
];
const compareText = (a, b) => a.localeCompare(b, "en", { sensitivity: "base" });
const compareExact = (a, b) => (a < b ? -1 : Number(a > b));
const getVendor = (item) => (typeof item.vendor === "string" && item.vendor.trim().replace(/\s+/g, " ")) || "기타";

function getCategory({ cid }) {
  const entry = categories[cid];
  return entry?.basis?.trim() && CATEGORY_ORDER.includes(entry.category) ? entry.category : "미분류";
}

function chunks(items, size) {
  const result = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

function limitName(name, max = 40) {
  if (name.length <= max) return name;
  // UTF-16 길이 검사를 따르면서 잘린 보조 평면 문자를 남기지 않는다.
  return name.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

function groupItems(items, key) {
  const groups = new Map();
  for (const item of items) {
    const name = key(item);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(item);
  }
  return groups;
}

function makeLayout(groups, name, cols, rows, expectedCids) {
  const cap = cols * rows;
  const folders = [];
  let buttonNumber = 0;
  for (const [group, items] of groups) {
    const parts = chunks(items, cap);
    parts.forEach((part, i) => {
      const suffix = parts.length === 1 ? "" : ` (${i + 1}/${parts.length})`;
      folders.push({
        id: `f${folders.length + 1}`,
        name: limitName(group, 40 - suffix.length) + suffix,
        slots: part.map(({ name, cid }) => ({
          id: `b${++buttonNumber}`,
          label: limitName(name),
          action: { type: "command", cid, repoId: null },
        })),
      });
    });
  }
  const pageParts = chunks(folders, cap);
  const pages = pageParts.map((part, i) => ({
    id: `p${i + 1}`,
    name: pageParts.length === 1 ? name : `${name} ${i + 1}`,
    slots: part.map((folder) => ({
      id: `b${++buttonNumber}`,
      label: folder.name,
      action: { type: "folder", folderId: folder.id },
    })),
  }));
  const layout = validateLayout({ cols, rows, pages, folders }, { adapter: "studio-one", ownerOf: () => null });
  if ([...layout.pages, ...layout.folders].some((group) => group.slots.length > cap)) {
    throw new Error(`페이지 또는 폴더가 격자 용량(${cap}칸)을 초과합니다`);
  }
  const byId = new Map(layout.folders.map((folder) => [folder.id, folder]));
  const reached = new Set();
  for (const page of layout.pages) {
    for (const button of page.slots) {
      const folder = byId.get(button.action.folderId);
      for (const slot of folder.slots) {
        const { cid } = slot.action;
        if (!expectedCids.has(cid) || reached.has(cid)) throw new Error(`CID 도달 검증 실패: ${cid}`);
        reached.add(cid);
      }
    }
  }
  if (reached.size !== expectedCids.size) throw new Error("격자에서 도달할 수 없는 CID가 있습니다");
  return layout;
}

function generatePresets(mapping) {
  if (!Array.isArray(mapping) || mapping.length === 0) throw new Error("mapping.json은 비어 있지 않은 배열이어야 합니다");
  const expectedCids = new Set();
  const items = mapping.map((item, i) => {
    const cid = item?.cid;
    const name = typeof item?.name === "string" ? item.name.trim() : "";
    if (typeof cid !== "string" || !cid.trim() || cid.length > 128 || !name) {
      throw new Error(`mapping.json 항목 ${i + 1}의 cid 또는 name이 올바르지 않습니다`);
    }
    if (expectedCids.has(cid)) throw new Error(`mapping.json에 중복 CID가 있습니다: ${cid}`);
    expectedCids.add(cid);
    return { cid, name, vendor: getVendor(item) };
  });
  items.sort((a, b) => compareText(a.name, b.name) || a.cid.localeCompare(b.cid, "en") || compareExact(a.cid, b.cid));
  const vendors = groupItems(items, ({ vendor }) => vendor);
  const vendorNames = [...vendors.keys()].filter((name) => name !== "기타").sort((a, b) => compareText(a, b) || compareExact(a, b));
  const byCategory = groupItems(items, getCategory);

  function makePreset(key, name, groups, order) {
    const ordered = order.filter((group) => groups.has(group)).map((group) => [group, groups.get(group)]);
    const layouts = Object.fromEntries(Object.entries(GRIDS).map(([device, [cols, rows]]) =>
      [device, makeLayout(ordered, name, cols, rows, expectedCids)]));
    return {
      format: "streamdeckstyle.profile",
      version: 1,
      presetId: `studio-one-by-${key}`,
      sourceProfileId: null,
      profile: { name: `Studio One — ${name}`, adapter: "studio-one", layouts },
    };
  }

  return {
    vendor: makePreset("vendor", "제조사별", vendors, [...vendorNames, "기타"]),
    category: makePreset("category", "분류별", byCategory, CATEGORY_ORDER),
  };
}

if (require.main === module) {
  const [option, mappingPath, ...rest] = process.argv.slice(2);
  try {
    if (option !== "--mapping" || !mappingPath || rest.length) {
      throw new Error('사용법: node scripts/generate-studio-one-presets.js --mapping "<mapping.json 경로>"');
    }
    const mapping = JSON.parse(fs.readFileSync(mappingPath, "utf8"));
    const presets = generatePresets(mapping);
    for (const [key, preset] of Object.entries(presets)) {
      fs.writeFileSync(path.join(PRESETS_DIR, `studio-one-${key}.json`), JSON.stringify(preset, null, 1) + "\n");
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { generatePresets };
