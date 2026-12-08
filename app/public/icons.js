// 이펙트 종류별 아이콘 (플러그인 이름으로 종류를 추정)
// 각 아이콘은 24x24 선 그림. 제조사 로고나 제품 이미지는 쓰지 않습니다.
const ICONS = {
  eq: '<path d="M2 15c3 0 4-8 7-8s3 10 6 10 4-6 7-6"/>',
  comp: '<path d="M4 4v16M20 4v16"/><path d="M8 7l4 4 4-4M8 17l4-4 4 4"/>',
  limiter: '<path d="M3 6h18"/><path d="M3 18c2-6 4-12 5-12h8c1 0 3 6 5 12"/>',
  reverb: '<circle cx="12" cy="12" r="2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4M16.2 7.8a6 6 0 0 1 0 8.4M4.9 4.9a10 10 0 0 0 0 14.2M19.1 4.9a10 10 0 0 1 0 14.2"/>',
  delay: '<circle cx="5" cy="12" r="2.4"/><circle cx="12" cy="12" r="1.8" opacity=".7"/><circle cx="18" cy="12" r="1.2" opacity=".45"/><circle cx="22" cy="12" r=".6" opacity=".3"/>',
  mod: '<path d="M2 9c2.5-4 5-4 7.5 0s5 4 7.5 0 4-3 5-2"/><path d="M2 15c2.5-4 5-4 7.5 0s5 4 7.5 0 4-3 5-2" opacity=".5"/>',
  filter: '<path d="M2 8h9c4 0 5 1 7 5l4 7"/><path d="M2 20h20" opacity=".35"/>',
  tape: '<circle cx="7" cy="11" r="4"/><circle cx="17" cy="11" r="4"/><circle cx="7" cy="11" r="1"/><circle cx="17" cy="11" r="1"/><path d="M3 19h18M7 15l2 4M17 15l-2 4"/>',
  sat: '<path d="M2 12c2-5 3-7 5-7s3 7 5 7 3-7 5-7 3 2 5 7"/><path d="M2 5h20M2 19h20" opacity=".4"/>',
  strip: '<path d="M6 3v18M12 3v18M18 3v18"/><rect x="4" y="13" width="4" height="3" rx="1"/><rect x="10" y="6" width="4" height="3" rx="1"/><rect x="16" y="10" width="4" height="3" rx="1"/>',
  pitch: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',
  multiband: '<path d="M4 20V11M9 20V6M14 20V13M19 20V8"/>',
  fx: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
  plug: '<path d="M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4"/>',
};

const CATEGORY_RULES = [
  ["multiband", /Pro-MB|Multiband|A-Type/i],
  ["limiter", /Pro-L|Limiter|Bus PEAK|Mastering Comp/i],
  ["mod", /Chorus|Flanger|Phaser|PhaseMistress|Rotary|Tremol|Vibe|Waterfall|MicroShift|PanMan|Studio D|Twin|Dimension/i],
  ["delay", /Delay|Echo|Tap\b|PrimalTap|Timeless|ETERNITY|BRIGADE/i],
  ["reverb", /Rev\b|Reverb|Plate|Chamber|Verb|Lexicon|Pro-R|SpaceBlender|INTENSITY|SPRING/i],
  ["tape", /Tape|ATR|A800|Oxide|MELLO|Machines/i],
  ["eq", /\bEQ|Pultec|Pro-Q|Sie-Q|Passive/i],
  ["comp", /Comp\b|Compressor|1176|LA-?2|LA-3|Fairchild|Distressor|dbx|17[56]|Pro-C|Pro-G|Pro-DS|Bus FORCE|DIODE|TUBE-STA/i],
  ["filter", /Filter|Freak|Volcano|Simplon|^Micro$/i],
  ["sat", /Decapitator|Radiator|Saturn|Dist|Devil|EXCITER|CULTURE|COLDFIRE|Crush|Saturation/i],
  ["strip", /Pre\b|Preamp|Strip|Helios|Avalon|Century|Showtime|Amp|1973|TridA|Sound City|Mic Collection/i],
  ["pitch", /Alter|Pitch|Crystallizer|Key Finder|Vocal|VOG/i],
  ["fx", /HalfTime|ShaperBox|EffectRack|Efx|Serum|Omnisphere|FRAGMENTS|MOTIONS|REFRACT/i],
];

function categoryOf(name = "") {
  const hit = CATEGORY_RULES.find(([, re]) => re.test(name));
  return hit ? hit[0] : "plug";
}

function iconSvg(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[categoryOf(name)]}</svg>`;
}

// 종류별 색 (회사 페이지 안에서도 색으로 종류를 구분)
const CATEGORY_COLOR = {
  eq: "#2563eb", comp: "#d97706", limiter: "#64748b", multiband: "#0d9488",
  reverb: "#7c3aed", delay: "#0891b2", mod: "#db2777", filter: "#16a34a",
  tape: "#92400e", sat: "#dc2626", strip: "#4338ca", pitch: "#c026d3",
  fx: "#ca8a04", plug: "#4b5563",
};
const categoryColor = (name) => CATEGORY_COLOR[categoryOf(name)];
