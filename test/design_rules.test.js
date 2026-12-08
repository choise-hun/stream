// 디자인 규칙 정적 검사 (.team_docs/rules/frontend-design.md §4)
// app/public 아래 모든 CSS를 본다. 새 CSS 파일도 자동으로 포함된다.
// 외부 의존성 없이 Node 내장 모듈만 사용한다.
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const CSS_ROOT = path.join(ROOT, 'app', 'public');
const LEGACY_STYLE = 'app/public/style.css';
const ROOT_RULE = /(?:^|\n):root\s*\{([^{}]*)\}/;

function walkCss(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkCss(p, out);
    else if (e.name.endsWith('.css')) out.push(p);
  }
  return out;
}

const cssFiles = walkCss(CSS_ROOT)
  .map((abs) => ({
    rel: path.relative(ROOT, abs).split(path.sep).join('/'),
    // 주석 안의 예시 값은 검사하지 않는다
    src: fs.readFileSync(abs, 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''),
  }))
  .sort((a, b) => a.rel.localeCompare(b.rel));

const ALLOWED_RADIUS = new Set([
  '0', '0px', '50%', '9999px',
  'var(--radius-pill)', 'var(--radius-block)', 'var(--radius-card)', 'var(--radius-card, 0)',
]);

// V1-A2 디자인 확정 전까지 기존 화면의 선언만 한정해 허용한다.
const LEGACY_RADII = [
  '10px', '9px', '8px', 'calc(var(--g) * 1.8)', 'calc(var(--k) * .2)', 'inherit',
  '14px', '20px 20px 0 0', '2px', '10px', '10px', '12px',
];
const LEGACY_FONT_SIZES = ['max(9px, calc(var(--k) * .115))', 'calc(var(--k) * .32)', '22px'];
const KNOWN_RAW_COLORS = { [LEGACY_STYLE]: 28 };
const KNOWN_PURE_WHITE = { [LEGACY_STYLE]: 2 };

function consumeLegacy(remaining, value) {
  const index = remaining.indexOf(value);
  if (index < 0) return false;
  remaining.splice(index, 1);
  return true;
}

function countRawColors(src) {
  const hex = src.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  const fn = src.match(/\b(?:rgba?|hsla?)\(/g) || [];
  return hex.length + fn.length;
}

test('DR-1: 검사 대상 CSS가 실제로 수집된다', () => {
  const style = cssFiles.find((f) => f.rel === LEGACY_STYLE);
  assert.ok(style, LEGACY_STYLE + '가 검사 대상에 없음');
  const tokens = style.src.match(ROOT_RULE)?.[1];
  assert.ok(tokens, LEGACY_STYLE + '의 :root 토큰이 없음');
  for (const name of ['bg', 'panel', 'panel-2', 'line', 'text', 'muted', 'accent', 'ok', 'err', 'k', 'g']) {
    assert.match(tokens, new RegExp(`--${name}\\s*:`));
  }
});

test('DR-2: 허용 곡률과 기존 선언만 쓴다', () => {
  const bad = [];
  for (const { rel, src } of cssFiles) {
    const remaining = rel === LEGACY_STYLE ? [...LEGACY_RADII] : [];
    for (const m of src.matchAll(/border(?:-[a-z]+){0,2}-radius\s*:\s*([^;!}]+)/gi)) {
      const val = m[1].trim();
      if (!ALLOWED_RADIUS.has(val) && !consumeLegacy(remaining, val)) bad.push(rel + ' → ' + m[0].trim());
    }
    assert.deepEqual(remaining, [], '제거된 기존 곡률을 LEGACY_RADII에서 뺀다');
  }
  assert.deepEqual(bad, [], '허용되지 않은 곡률');
});

test('DR-3: 순백(#fff/#ffffff)이 늘어나지 않는다', () => {
  for (const { rel, src } of cssFiles) {
    const count = (src.match(/#(?:ffffff|fff)\b/gi) || []).length;
    assert.equal(count, KNOWN_PURE_WHITE[rel] || 0, rel + '의 순백 사용 수가 허용 목록과 다름');
  }
});

test('DR-4: 토큰 밖에서 hex·rgb()·hsl() 사용이 늘어나지 않는다', () => {
  const over = [];
  const stale = [];
  for (const { rel, src } of cssFiles) {
    const n = countRawColors(rel === LEGACY_STYLE ? src.replace(ROOT_RULE, '') : src);
    const allowed = KNOWN_RAW_COLORS[rel] || 0;
    if (n > allowed) over.push(rel + ' → ' + n + '개 (허용 ' + allowed + ')');
    if (n < allowed) stale.push(rel + ' → 실제 ' + n + '개, 표는 ' + allowed);
  }
  assert.deepEqual(over, [], '토큰 밖 색이 늘었다. CSS 변수나 color-mix()를 쓴다');
  assert.deepEqual(stale, [], '토큰 밖 색이 줄었다. KNOWN_RAW_COLORS의 숫자를 실제 값으로 내린다');
  for (const rel of Object.keys(KNOWN_RAW_COLORS)) {
    assert.ok(cssFiles.some((f) => f.rel === rel), 'KNOWN_RAW_COLORS에 없는 파일이 적혀 있음: ' + rel);
  }
});

// 글자 크기 단계 (.team_docs/rules/frontend-design.md §3)
const FONT_STEPS = new Set([
  '12px', '13px', '14px', '15px', '16px', '17px', '18px', '24px', '32px',
  'clamp(24px, 5vw, 38px)', 'clamp(36px, 7vw, 56px)', 'clamp(48px, 10vw, 96px)',
]);
const SMALL_TEXT = new Set(['6px', '8px', '9px', '10px', '11px']);
// 11px 이하는 다이어그램·썸네일·요일 칸처럼 공간이 정해진 표기에만 쓴다.
// 본문용으로 이 표에 파일을 추가하거나 숫자를 올리지 않는다.
const KNOWN_SMALL_TEXT = { [LEGACY_STYLE]: 2 };

test('DR-6: 글자 크기는 단계 값만 쓰고 11px 이하는 허용 표의 파일에만 있다', () => {
  const offStep = [];
  const shorthand = [];
  const over = [];
  const stale = [];
  for (const { rel, src } of cssFiles) {
    const remaining = rel === LEGACY_STYLE ? [...LEGACY_FONT_SIZES] : [];
    let small = 0;
    for (const m of src.matchAll(/(?:^|[\s;{])font-size\s*:\s*([^;}]+)/g)) {
      const val = m[1].replace(/!important/i, '').trim().replace(/\s+/g, ' ');
      if (SMALL_TEXT.has(val)) small += 1;
      else if (!FONT_STEPS.has(val) && !consumeLegacy(remaining, val)) offStep.push(rel + ' → font-size: ' + val);
    }
    assert.deepEqual(remaining, [], '제거된 기존 글자 크기를 LEGACY_FONT_SIZES에서 뺀다');
    let legacyBodyFont = rel === LEGACY_STYLE;
    for (const m of src.matchAll(/(?:^|[\s;{])font\s*:\s*([^;}]+)/g)) {
      if (legacyBodyFont && m[1].trim().startsWith('14px/1.3 -apple-system,')) {
        legacyBodyFont = false;
        continue;
      }
      if (/\d(?:px|rem|em|pt|%)/.test(m[1])) shorthand.push(rel + ' → font: ' + m[1].trim());
    }
    const allowed = KNOWN_SMALL_TEXT[rel] || 0;
    if (small > allowed) over.push(rel + ' → ' + small + '개 (허용 ' + allowed + ')');
    if (small < allowed) stale.push(rel + ' → 실제 ' + small + '개, 표는 ' + allowed);
  }
  assert.deepEqual(offStep, [], '단계 밖 글자 크기. 12·13·14·15·16·17·18·24·32px 또는 정해진 clamp() 3가지만 쓴다');
  assert.deepEqual(shorthand, [], 'font: 축약으로 글자 크기를 정하지 않는다');
  assert.deepEqual(over, [], '11px 이하 글자가 늘었다. 본문은 12px 이상으로 쓴다');
  assert.deepEqual(stale, [], '11px 이하 글자가 줄었다. KNOWN_SMALL_TEXT의 숫자를 실제 값으로 내린다');
  for (const rel of Object.keys(KNOWN_SMALL_TEXT)) {
    assert.ok(cssFiles.some((f) => f.rel === rel), 'KNOWN_SMALL_TEXT에 없는 파일이 적혀 있음: ' + rel);
  }
});

test('DR-7: 정의하지 않은 CSS 변수를 쓰지 않는다', () => {
  const defined = new Set();
  for (const { src } of cssFiles) {
    for (const m of src.matchAll(/(?:^|[\s;{])(--[\w-]+)\s*:/g)) defined.add(m[1]);
  }

  const bad = [];
  for (const { rel, src } of cssFiles) {
    for (const m of src.matchAll(/var\(\s*(--[\w-]+)/g)) {
      if (!defined.has(m[1])) bad.push(rel + ' → ' + m[1]);
    }
  }
  assert.deepEqual(bad, [], '정의되지 않은 CSS 변수');
});
