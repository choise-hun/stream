// 동작 종류 13종 시험 (V1-D2 명세 §9 AC2~AC15). 가짜 API는 support/deck-mock.js
'use strict';
const { test, expect } = require('@playwright/test');
const { mockApp } = require('./support/mock-app');
const { deckRoutes, profileOf, PID, uuidN } = require('./support/deck-mock');
const { validateLayout } = require('../../app/agent/profiles');

const GROUP = { command: 'basic', folder: 'basic', profile: 'basic', page: 'basic', pageIndicator: 'basic', website: 'basic', multi: 'bundle', multiSwitch: 'bundle', random: 'bundle', hotkeySwitch: 'bundle', timer: 'device', brightness: 'device', sleep: 'device' };
const ownerOf = (cid) => (cid.startsWith('vscode') ? 'vscode' : 'studio-one');
const OTHER = uuidN(2);
const OTHERS = [{ id: PID, name: 'Studio One', adapter: 'studio-one' }, { id: OTHER, name: '둘째', adapter: 'studio-one' }];

async function open(page, o = {}, edit = true) {
  const d = deckRoutes(o);
  await mockApp(page, { auth: 'user', routes: d.routes });
  await page.goto('/');
  await page.locator('.keys').waitFor();
  if (edit) {
    await page.getByRole('button', { name: /편집 모드/ }).click();
    await expect(page.locator('.palette')).toBeVisible();
  }
  return d;
}
const puts = (d) => d.calls.filter((c) => c.method === 'PUT');
const presses = (d) => d.calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/press');
const cell = (page, i) => page.locator(`[data-act="cell"][data-i="${i}"]`);
const key = (page, id) => page.locator(`[data-act="key"][data-id="${id}"]`);
const status = (page) => page.locator('.save-status');
const lastLayout = (d) => puts(d).at(-1).body.layout;
// 서버 검사를 그대로 돌린다. 가짜 배치의 긴 이름(80자)은 자르고, only를 주면 그 칸(1페이지)만 검사한다
function valid(layout, adapter = 'studio-one', only = null) {
  const L = JSON.parse(JSON.stringify(layout));
  for (const g of [...L.pages, ...L.folders]) g.slots = g.slots.map((b) => (b && b.label.length > 40 ? { ...b, label: b.label.slice(0, 40) } : b));
  if (only !== null) L.pages.forEach((p, pi) => { p.slots = pi === 0 ? p.slots.map((b, i) => (i === only ? b : null)) : []; });
  return validateLayout(L, { adapter, ownerOf });
}
async function arm(page, type) {
  const g = page.locator(`details[data-group="${GROUP[type]}"]`);
  if (!(await g.evaluate((e) => e.open))) await g.locator('summary').click();
  await page.locator(`[data-f="arm:${type}"]`).click();
}
// 데스크탑 배치를 고친 프로파일
function custom(fn, o = {}) {
  const p = profileOf(o);
  fn(p.layouts.desktop, p);
  return p;
}
const btn = (id, action, label = '') => ({ id, label, action });

test('AC2 동작 목록은 3그룹이고 기본만 펼쳐 있다. 폴더 밖 12종 + 명령을 배치하면 저장 본문이 서버 검사를 통과한다', async ({ page }) => {
  const d = await open(page, { profiles: OTHERS });
  await expect(page.locator('details[data-group="basic"]')).toHaveJSProperty('open', true);
  await expect(page.locator('details[data-group="bundle"]')).toHaveJSProperty('open', false);
  await expect(page.locator('details[data-group="device"]')).toHaveJSProperty('open', false);
  await expect(page.locator('[data-f="arm:hotkeySwitch"]')).toBeHidden();
  const types = Object.keys(GROUP);
  for (let k = 0; k < types.length; k++) {
    await cell(page, 7 + k).click();
    await arm(page, types[k]);
    await expect(page.locator('[data-f="label"]')).toBeFocused(); // 배치 뒤 버튼 이름 입력
  }
  await expect(status(page)).toContainText('저장됨');
  await expect.poll(() => puts(d).at(-1).body.layout.pages[0].slots.filter(Boolean).length).toBe(7 + types.length);
  const L = lastLayout(d);
  const placed = L.pages[0].slots.slice(7).map((b) => b.action);
  expect(placed.map((a) => a.type)).toEqual(types);
  expect(() => valid(L)).not.toThrow();
  expect(placed.find((a) => a.type === 'profile').profileId).toBe(OTHER);
  expect(placed.find((a) => a.type === 'timer')).toEqual({ type: 'timer', seconds: 60 });
  expect(placed.find((a) => a.type === 'brightness')).toEqual({ type: 'brightness', level: 75 });
  expect(placed.find((a) => a.type === 'hotkeySwitch')).toEqual({ type: 'hotkeySwitch', firstCid: 'transport.play', secondCid: 'transport.record' });
  expect(placed.find((a) => a.type === 'random').choices).toHaveLength(2);
  // 펼침 상태는 다시 그려도 유지된다
  await expect(page.locator('details[data-group="device"]')).toHaveJSProperty('open', true);
});

test('AC2 VS Code: 단축키 전환은 목록에 없고, 폴더 안에서는 폴더가 비활성이다', async ({ page }) => {
  const d = await open(page, { profile: profileOf({ adapter: 'vscode', name: 'VS Code', pages: 1 }) });
  await page.locator('details[data-group="bundle"] summary').click();
  await expect(page.locator('[data-f="arm:multi"]')).toBeVisible();
  await expect(page.locator('[data-f="arm:hotkeySwitch"]')).toHaveCount(0);
  await cell(page, 10).click();
  await arm(page, 'multi');
  expect(d.calls.filter((c) => c.method === 'PUT')).toHaveLength(0);
  await expect(status(page)).toContainText('저장됨');
  expect(lastLayout(d).pages[0].slots[10].action.steps).toEqual([{ type: 'website', url: 'https://example.com/' }]); // 묶음에는 Git 명령을 넣을 수 없다
  expect(() => valid(lastLayout(d), 'vscode', 10)).not.toThrow();
});

test('AC3 폴더: 만들기 → 열기 → 안에 배치 → 이름 변경 → 삭제(확인 창에 버튼 수·참조 수) → 상위 버튼도 비워짐', async ({ page }) => {
  const d = await open(page);
  await cell(page, 10).click();
  await arm(page, 'folder');
  await page.getByRole('button', { name: '폴더 열기' }).click();
  await expect(page.locator('.folder-bar .folder-title')).toHaveText('폴더 2');
  await expect(page.locator('.folder-bar [data-act="folder-back"]')).toBeFocused();
  await expect(page.locator('.instruction')).toContainText('이 폴더는 비어 있어요');
  await cell(page, 0).click();
  await arm(page, 'command');
  await expect(status(page)).toContainText('저장됨');
  expect(lastLayout(d).folders[1].slots[0].action.type).toBe('command');
  await page.getByRole('button', { name: '폴더 메뉴' }).click();
  await page.getByRole('menuitem', { name: '폴더 이름 변경' }).click();
  await page.locator('[data-f="name"]').fill('작업');
  await page.getByRole('button', { name: '이름 변경' }).click();
  await expect(page.locator('.folder-bar .folder-title')).toHaveText('작업');
  await page.getByRole('button', { name: '폴더 메뉴' }).click();
  await page.getByRole('menuitem', { name: '폴더 삭제' }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('이 폴더의 버튼 1개가 사라지고, 이 폴더를 가리키는 버튼 1개도 비웁니다.');
  await dlg.getByRole('button', { name: '폴더 삭제', exact: true }).click();
  await expect(page.locator('.folder-bar')).toHaveCount(0); // 페이지로 복귀
  await expect(page.locator('.pages [aria-current="page"]')).toBeVisible();
  await expect(cell(page, 10)).toHaveAttribute('aria-label', '11번 빈 칸');
  await expect(status(page)).toContainText('저장됨');
  const L = lastLayout(d);
  expect(L.folders.map((f) => f.id)).toEqual(['f1']);
  expect(L.pages[0].slots[10]).toBeNull();
  expect(() => valid(L)).not.toThrow();
});

test('AC3 폴더 버튼 설정의 폴더 삭제도 확인 창을 거치고, 취소하면 그대로다', async ({ page }) => {
  const d = await open(page);
  await cell(page, 3).click(); // b4 → f1
  await page.getByRole('button', { name: '폴더 삭제' }).click();
  await expect(page.getByRole('dialog')).toContainText('버튼 0개가 사라지고, 이 폴더를 가리키는 버튼 1개도 비웁니다');
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-f="folder-del"]')).toBeFocused();
  expect(puts(d)).toHaveLength(0);
  await page.getByRole('button', { name: '폴더 삭제' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '폴더 삭제', exact: true }).click();
  await expect(status(page)).toContainText('저장됨');
  expect(lastLayout(d).folders).toEqual([]);
  expect(lastLayout(d).pages[0].slots[3]).toBeNull();
});

test('AC4 폴더 버튼 비우기 → 되돌리기: 폴더와 참조가 복구된다', async ({ page }) => {
  const d = await open(page);
  await cell(page, 3).click();
  await page.getByRole('button', { name: '비우기' }).click();
  await expect(cell(page, 3)).toHaveAttribute('aria-label', '4번 빈 칸');
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(status(page)).toContainText('저장됨');
  const L = lastLayout(d);
  expect(L.pages[0].slots[3].action).toEqual({ type: 'folder', folderId: 'f1' });
  expect(L.folders.map((f) => f.id)).toEqual(['f1']);
});

test('AC4 폴더가 50개면 새로 만들지 않고 참조 없는 기존 폴더에 연결하며 안내한다', async ({ page }) => {
  const p = custom((L) => { L.folders = Array.from({ length: 50 }, (_, i) => ({ id: `f${i + 1}`, name: `폴더 ${i + 1}`, slots: [] })); });
  const d = await open(page, { profile: p });
  await cell(page, 10).click();
  await arm(page, 'folder');
  await expect(page.locator('.instruction')).toHaveText('폴더가 최대(50개)여서 기존 폴더에 연결했어요.');
  await expect(page.locator('[data-f="folderId"]')).toHaveValue('f2'); // f1은 b4가 쓰고 있다
  await expect(status(page)).toContainText('저장됨');
  expect(lastLayout(d).folders).toHaveLength(50);
  expect(() => valid(lastLayout(d))).not.toThrow();
  await page.locator('[data-f="folderId"]').selectOption('f9'); // 대상 변경
  await page.getByRole('button', { name: '폴더 열기' }).click();
  await expect(page.locator('.folder-title')).toHaveText('폴더 9');
});

test('AC5 사용 모드 폴더·페이지·표시기: 폴더 안 표시기는 연 페이지 번호, ‹로 그 페이지로 복귀, page 키로 이동, 서버 요청 0', async ({ page }) => {
  const p = custom((L) => {
    L.pages[1].slots = [btn('x1', { type: 'folder', folderId: 'f1' }, '폴더키'), btn('x2', { type: 'page', pageId: 'p3' }, '셋째로'), btn('x3', { type: 'pageIndicator' })];
    L.folders[0].slots = [btn('y1', { type: 'pageIndicator' }), btn('y2', { type: 'command', cid: 'transport.play', repoId: null }, '재생')];
  }, { pages: 3 });
  const d = await open(page, { profile: p }, false);
  await page.getByRole('button', { name: '2페이지' }).click();
  await expect(key(page, 'x3').locator('strong')).toHaveText('2 / 3');
  await key(page, 'x3').click(); // 표시기는 반응 없음
  await key(page, 'x1').click();
  await expect(page.locator('.folder-title')).toHaveText('믹싱');
  await expect(page.locator('.folder-bar [data-act="folder-back"]')).toBeFocused();
  await expect(key(page, 'y1').locator('strong')).toHaveText('2 / 3');
  await page.getByRole('button', { name: '페이지로 돌아가기' }).click();
  await expect(page.locator('.pages [aria-current="page"]')).toHaveAttribute('aria-label', '2페이지');
  await expect(key(page, 'x1')).toBeFocused();
  await key(page, 'x2').click();
  await expect(page.locator('.pages [aria-current="page"]')).toHaveAttribute('aria-label', '3페이지');
  expect(d.calls.filter((c) => c.path === '/api/v1/press')).toHaveLength(0);
});

function profileB(id, name) {
  const b = profileOf({ name });
  b.id = id;
  for (const dv of ['phone', 'tablet', 'desktop']) b.layouts[dv].pages = [{ id: 'q1', name: `${name} 첫 페이지`, slots: [] }, ...b.layouts[dv].pages.slice(1)];
  return b;
}
const profileKeys = (L) => { L.pages[0].slots = [btn('k2', { type: 'profile', profileId: OTHER }, '둘째로'), btn('k3', { type: 'profile', profileId: uuidN(3) }, '셋째로'), btn('kx', { type: 'profile', profileId: uuidN(7) }, '없는 곳'), btn('ks', { type: 'profile', profileId: PID }, '나'), btn('kc', { type: 'command', cid: 'transport.play', repoId: null }, '재생')]; };
const THREE = [...OTHERS, { id: uuidN(3), name: '셋째', adapter: 'studio-one' }];
function routeOthers(extra = {}) {
  const profs = { [OTHER]: profileB(OTHER, '둘째'), [uuidN(3)]: profileB(uuidN(3), '셋째') };
  return ({ method, path }) => {
    const id = path.replace('/api/v1/profiles/', '');
    if (method === 'GET' && profs[id]) return extra[id] ? extra[id](profs[id]) : { body: { ok: true, profile: profs[id] } };
    return undefined;
  };
}

test('AC6 profile 키: 다른 프로파일로 전환하면 첫 페이지·저장된 프로파일이 바뀐다. 없는 프로파일은 연결 안 됨', async ({ page }) => {
  const d = await open(page, { profile: custom(profileKeys), profiles: THREE, reply: routeOthers() }, false);
  await key(page, 'kx').click({ force: true });
  await expect(key(page, 'kx').locator('.key-state')).toHaveText('연결 안 됨'); // 목록에 없음: 요청도 없다
  await expect(page.locator('.instruction')).toHaveText('대상 프로파일을 찾을 수 없어요.');
  expect(d.calls.filter((c) => c.path === `/api/v1/profiles/${uuidN(7)}`)).toHaveLength(0);
  await key(page, 'k2').click();
  await expect(page.locator('.bar .profile')).toHaveText('둘째');
  await expect(page.locator('.pages [aria-current="page"]')).toHaveAttribute('aria-label', '둘째 첫 페이지');
  expect(await page.evaluate(() => localStorage.getItem('sds.profileId'))).toBe(OTHER);
  expect(presses(d)).toHaveLength(0);
});

test('AC6 profile 키: 서버가 404면 연결 안 됨 + 현재 화면 유지', async ({ page }) => {
  await open(page, { profile: custom(profileKeys), profiles: THREE, reply: ({ path }) => (path === `/api/v1/profiles/${OTHER}` ? { status: 404, body: { ok: false, error: '없음', code: 'NOT_FOUND' } } : undefined) }, false);
  await key(page, 'k2').click();
  await expect(key(page, 'k2').locator('.key-state')).toHaveText('연결 안 됨');
  await expect(page.locator('.bar .profile')).toHaveText('Studio One');
});

test('AC6 연타: 느린 1차 응답은 2차 전환 뒤 폐기된다', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  await open(page, { profile: custom(profileKeys), profiles: THREE, reply: routeOthers({ [OTHER]: (pr) => ({ gate, body: { ok: true, profile: pr } }) }) }, false);
  await key(page, 'k2').click();
  await expect(key(page, 'k2')).toHaveAttribute('data-run', 'busy');
  await key(page, 'k3').click();
  await expect(page.locator('.bar .profile')).toHaveText('셋째');
  release();
  await expect(page.locator('.bar .profile')).toHaveText('셋째');
  expect(await page.evaluate(() => localStorage.getItem('sds.profileId'))).toBe(uuidN(3));
});

test('AC6 다른 프로파일 전환 중 현재 프로파일 키를 누르면 진행 중 요청이 무효화된다', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  await open(page, { profile: custom(profileKeys), profiles: THREE, reply: routeOthers({ [OTHER]: (pr) => ({ gate, body: { ok: true, profile: pr } }) }) }, false);
  await key(page, 'k2').click();
  await key(page, 'ks').click(); // 나 자신
  release();
  await expect(page.locator('.bar .profile')).toHaveText('Studio One');
  await expect(page.locator('.pages [aria-current="page"]')).toHaveAttribute('aria-label', '1페이지');
  await page.evaluate(() => new Promise((r) => setTimeout(r, 200))); // 늦은 응답이 처리될 시간
  await expect(page.locator('.bar .profile')).toHaveText('Studio One');
  expect(await page.evaluate(() => localStorage.getItem('sds.profileId'))).toBe(PID);
});

test('AC7 타이머: 시작 → 일시정지 → 계속 → 완료 → 초기화, 서버 요청 0', async ({ page }) => {
  await page.clock.install();
  const d = await open(page, { profile: custom((L) => { L.pages[0].slots = [btn('t1', { type: 'timer', seconds: 5 }, '타이머')]; }) }, false);
  const k = key(page, 't1'), text = k.locator('.key-state');
  await expect(text).toHaveText('00:05');
  await k.click();
  await expect(text).toHaveText('00:05');
  await page.clock.runFor(3000);
  await expect(text).toHaveText('00:02');
  await k.click();
  await expect(text).toHaveText('00:02 · 일시정지');
  await page.clock.runFor(5000);
  await expect(text).toHaveText('00:02 · 일시정지');
  await k.click();
  await page.clock.runFor(2100);
  await expect(text).toHaveText('완료');
  await k.click();
  await expect(text).toHaveText('00:05');
  expect(d.calls.filter((c) => c.path === '/api/v1/press')).toHaveLength(0);
});

test('AC7 타이머: 편집 모드로 들어가면 실행 중인 타이머를 정리한다', async ({ page }) => {
  await page.clock.install();
  await open(page, { profile: custom((L) => { L.pages[0].slots = [btn('t1', { type: 'timer', seconds: 90 }, '타이머')]; }) }, false);
  await key(page, 't1').click();
  await page.getByRole('button', { name: /편집 모드/ }).click();
  expect(await page.evaluate(() => [Object.keys(S.timers).length, tickId])).toEqual([0, 0]);
  await page.getByRole('button', { name: /사용 모드/ }).click();
  await expect(key(page, 't1').locator('.key-state')).toHaveText('01:30');
});

test('AC8 밝기: 덮개 투명도가 75 → 25 → 100으로 바뀌고 덮개가 있어도 아래 키가 눌린다', async ({ page }) => {
  const d = await open(page, { profile: custom((L) => { L.pages[0].slots = [btn('d1', { type: 'brightness', level: 75 }), btn('d2', { type: 'brightness', level: 25 }), btn('d3', { type: 'brightness', level: 100 }), btn('kc', { type: 'command', cid: 'transport.play', repoId: null }, '재생')]; }) }, false);
  await expect(page.locator('.dim-overlay')).toHaveCount(0);
  await key(page, 'd1').click();
  await expect(page.locator('.dim-overlay')).toHaveCSS('opacity', '0.25');
  await expect(key(page, 'd1').locator('.key-state')).toHaveText('적용됨');
  await key(page, 'd2').click();
  await expect(page.locator('.dim-overlay')).toHaveCSS('opacity', '0.75');
  await key(page, 'kc').click(); // 덮개는 입력을 통과시킨다
  await expect(key(page, 'kc').locator('.key-state')).toHaveText('실행됨');
  expect(presses(d)).toHaveLength(1);
  await key(page, 'd3').click();
  await expect(page.locator('.dim-overlay')).toHaveCount(0);
});

const sleepProfile = () => custom((L) => { L.pages[0].slots = [btn('s1', { type: 'sleep' }, '잠자기'), btn('kc', { type: 'command', cid: 'transport.play', repoId: null }, '재생')]; });

test('AC9 잠자기: 덮개를 누르면 깨우기만 하고(아래 키 실행 0) 초점이 잠자기 키로 돌아온다', async ({ page }) => {
  const d = await open(page, { profile: sleepProfile() }, false);
  const box = await key(page, 'kc').boundingBox();
  await key(page, 's1').click();
  await expect(page.locator('.sleep-overlay')).toBeVisible();
  await expect(page.locator('.sleep-overlay')).toBeFocused();
  await expect(page.locator('#shell')).toHaveAttribute('inert', '');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2); // 덮개 아래 재생 키 자리
  await expect(page.locator('.sleep-overlay')).toHaveCount(0);
  await expect(key(page, 's1')).toBeFocused();
  expect(presses(d)).toHaveLength(0);
});

test('AC9 잠자기: 키보드 Enter로 재우고 Enter로 깨운다(키를 누른 채 반복은 깨우지 않음)', async ({ page }) => {
  const d = await open(page, { profile: sleepProfile() }, false);
  await key(page, 's1').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.sleep-overlay')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page.locator('.sleep-overlay')).toHaveCount(0);
  await expect(key(page, 's1')).toBeFocused();
  expect(presses(d)).toHaveLength(0);
});

const formProfile = () => custom((L) => { L.pages[0].slots = [btn('w1', { type: 'website', url: 'https://example.com/' }), btn('t1', { type: 'timer', seconds: 60 })]; });

test('AC10 웹사이트 주소: 잘못된 값은 오류만 보이고 저장하지 않으며, 올바른 값은 1회 저장한다', async ({ page }) => {
  await page.clock.install();
  const d = await open(page, { profile: formProfile() });
  await cell(page, 0).click();
  const url = page.locator('[data-f="url"]');
  for (const bad of ['javascript:alert(1)', 'https://u:p@example.com', 'example.com', '']) {
    await url.fill(bad);
    await expect(page.locator('[data-err="url"]')).not.toHaveText('');
    await page.clock.runFor(800);
  }
  expect(puts(d)).toHaveLength(0);
  await url.fill('https://example.org/a');
  await expect(page.locator('[data-err="url"]')).toHaveText('');
  await page.clock.runFor(800);
  await expect.poll(() => puts(d).length).toBe(1);
  expect(puts(d)[0].body.layout.pages[0].slots[0].action).toEqual({ type: 'website', url: 'https://example.org/a' });
});

test('AC11 타이머 시간: 0·86401·1.5는 오류, 120은 1회 저장', async ({ page }) => {
  await page.clock.install();
  const d = await open(page, { profile: formProfile() });
  await cell(page, 1).click();
  const sec = page.locator('[data-f="seconds"]');
  for (const bad of ['0', '86401', '1.5', '']) {
    await sec.fill(bad);
    await expect(page.locator('[data-err="seconds"]')).not.toHaveText('');
    await page.clock.runFor(800);
  }
  expect(puts(d)).toHaveLength(0);
  await sec.fill('120');
  await expect(page.locator('[data-err="seconds"]')).toHaveText('');
  await expect(page.locator('[data-preview]')).toHaveText('02:00');
  await page.clock.runFor(800);
  await expect.poll(() => puts(d).length).toBe(1);
  expect(puts(d)[0].body.layout.pages[0].slots[1].action).toEqual({ type: 'timer', seconds: 120 });
});

// 다중 동작 단계 편집 창
async function openSteps(page, d, type = 'multi', cellIndex = 10) {
  await cell(page, cellIndex).click();
  await arm(page, type);
  await page.getByRole('button', { name: type === 'random' ? '후보 편집' : '단계 편집' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
}
const rowTypes = (page) => page.locator('.step [data-step="type"]').evaluateAll((els) => els.map((e) => e.value));
async function setRow(page, i, type, value) {
  await page.locator(`[data-f="step-type:${i}"]`).selectOption(type);
  if (value !== undefined) await page.locator(`[data-f="step-val:${i}"]`).fill(String(value));
}

test('AC12 단계 편집: 행에 화살표·손잡이 버튼이 없고, 끌어 놓기와 Alt+↑/↓로 순서가 바뀐다', async ({ page }) => {
  const d = await open(page);
  await openSteps(page, d);
  await page.getByRole('button', { name: '+ 단계 추가' }).click();
  await setRow(page, 1, 'delay', 300);
  await page.getByRole('button', { name: '+ 단계 추가' }).click();
  await setRow(page, 2, 'website', 'https://example.org/');
  expect(await rowTypes(page)).toEqual(['command', 'delay', 'website']);
  await expect(page.locator('.dialog button[aria-label*="위로"], .dialog button[aria-label*="아래로"], .dialog [aria-label*="손잡이"]')).toHaveCount(0);
  // 끌어 놓기: 3번째 순번을 잡아 맨 위로
  const grip = await page.locator('.step[data-step-i="2"] .step-no').boundingBox();
  const top = await page.locator('.step[data-step-i="0"]').boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 4, top.y + 3, { steps: 8 });
  await expect(page.locator('.step.dragging')).toHaveCount(1);
  await expect(page.locator('.step.drop-before')).toHaveCount(1);
  await page.mouse.up();
  expect(await rowTypes(page)).toEqual(['website', 'command', 'delay']);
  await expect(page.locator('.step[data-step-i="0"]')).toBeFocused();
  // 키보드: Alt+↓ / Alt+↑
  await page.keyboard.press('Alt+ArrowDown');
  expect(await rowTypes(page)).toEqual(['command', 'website', 'delay']);
  await expect(page.locator('.step[data-step-i="1"]')).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowDown'); // 끝이면 그대로
  expect(await rowTypes(page)).toEqual(['command', 'delay', 'website']);
  await page.keyboard.press('Alt+ArrowUp');
  expect(await rowTypes(page)).toEqual(['command', 'website', 'delay']);
  // 입력칸 위에서는 끌어도 순서가 바뀌지 않는다
  const input = await page.locator('[data-f="step-val:2"]').boundingBox();
  await page.mouse.move(input.x + 6, input.y + input.height / 2);
  await page.mouse.down();
  await page.mouse.move(input.x + 6, top.y + 3, { steps: 6 });
  await page.mouse.up();
  expect(await rowTypes(page)).toEqual(['command', 'website', 'delay']);
  await page.getByRole('button', { name: '적용' }).click();
  await expect(status(page)).toContainText('저장됨');
  expect(lastLayout(d).pages[0].slots[10].action.steps.map((s) => s.type)).toEqual(['command', 'website', 'delay']);
});

test('AC12 지연 합계가 10,000ms를 넘으면 적용이 막히고, 고치면 1회 저장된다. Esc는 변경을 버린다', async ({ page }) => {
  const d = await open(page);
  await openSteps(page, d);
  for (let i = 1; i <= 3; i++) { await page.getByRole('button', { name: '+ 단계 추가' }).click(); await setRow(page, i, 'delay', i < 3 ? 5000 : 1); }
  await expect(page.locator('[data-delay-sum]')).toHaveText('지연 합계: 10,001 / 10,000ms');
  await expect(page.locator('[data-delay-sum]')).toHaveClass(/negative/);
  await page.getByRole('button', { name: '적용' }).click();
  await expect(page.getByRole('dialog')).toContainText('지연 합계가 10,000ms를 넘어요');
  expect(puts(d)).toHaveLength(0);
  await page.locator('[data-f="step-val:3"]').fill('0');
  await page.getByRole('button', { name: '적용' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-f="steps-edit"]')).toBeFocused();
  await expect(status(page)).toContainText('저장됨');
  expect(puts(d)).toHaveLength(1);
  expect(puts(d)[0].body.layout.pages[0].slots[10].action.steps.map((s) => s.ms ?? s.type)).toEqual(['command', 5000, 5000, 0]);
  expect(() => valid(lastLayout(d))).not.toThrow();
  // Esc 취소
  await page.getByRole('button', { name: '단계 편집' }).click();
  await page.getByRole('button', { name: '+ 단계 추가' }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: '단계 편집' }).click();
  await expect(page.locator('.step')).toHaveCount(4);
  expect(puts(d)).toHaveLength(1);
});

test('AC12 잘못된 웹사이트 주소·지연 값은 적용을 막고 그 칸으로 초점을 옮긴다', async ({ page }) => {
  const d = await open(page);
  await openSteps(page, d);
  await setRow(page, 0, 'website', 'javascript:alert(1)');
  await page.getByRole('button', { name: '적용' }).click();
  await expect(page.getByRole('dialog')).toContainText('1번째: http 또는 https');
  await expect(page.locator('[data-f="step-val:0"]')).toBeFocused();
  await setRow(page, 0, 'delay', 6000);
  await page.getByRole('button', { name: '적용' }).click();
  await expect(page.getByRole('dialog')).toContainText('지연은 0~5000ms');
  expect(puts(d)).toHaveLength(0);
});

test('AC13 다중 동작 스위치: 1쪽·2쪽을 따로 편집한다', async ({ page }) => {
  const d = await open(page);
  await openSteps(page, d, 'multiSwitch');
  await expect(page.getByRole('button', { name: '1쪽 (1)' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '2쪽 (1)' }).click();
  await page.getByRole('button', { name: '+ 단계 추가' }).click();
  await setRow(page, 1, 'website', 'https://example.org/');
  await expect(page.getByRole('button', { name: '2쪽 (2)' })).toBeVisible();
  await page.getByRole('button', { name: '1쪽 (1)' }).click();
  await expect(page.locator('.step')).toHaveCount(1);
  await page.getByRole('button', { name: '적용' }).click();
  await expect(status(page)).toContainText('저장됨');
  const a = lastLayout(d).pages[0].slots[10].action;
  expect([a.first.length, a.second.length]).toEqual([1, 2]);
  expect(a.second[1]).toEqual({ type: 'website', url: 'https://example.org/' });
});

test('AC13 무작위: 후보는 2개 미만이 될 수 없고 지연 종류가 없다. VS Code는 명령 종류도 없다', async ({ page }) => {
  const d = await open(page);
  await openSteps(page, d, 'random');
  await expect(page.locator('.step')).toHaveCount(2);
  await expect(page.locator('[data-act="step-del"]').first()).toBeDisabled();
  expect(await page.locator('[data-f="step-type:0"] option').allTextContents()).toEqual(['명령 실행', '웹사이트']);
  await page.getByRole('button', { name: '+ 후보 추가' }).click();
  await expect(page.locator('[data-act="step-del"]').first()).toBeEnabled();
  await page.locator('[data-f="step-del:2"]').click();
  await expect(page.locator('.step')).toHaveCount(2);
});

test('AC13 VS Code 묶음: 종류에 명령 실행이 없다', async ({ page }) => {
  const d = await open(page, { profile: profileOf({ adapter: 'vscode', name: 'VS Code', pages: 1 }) });
  await openSteps(page, d, 'multi');
  expect(await page.locator('[data-f="step-type:0"] option').allTextContents()).toEqual(['웹사이트', '지연']);
});

test('AC14 단축키 전환: 두 명령을 고르고, 실행 응답의 state를 "다음: N쪽"으로 보이며 실패하면 바꾸지 않는다', async ({ page }) => {
  await page.clock.install();
  const d = await open(page, { reply: ({ method, path, n }) => (method === 'POST' && path === '/api/v1/press' ? (n === 3 ? { status: 502, body: { ok: false, error: '실패', code: 'INPUT_FAILED' } } : { body: { ok: true, state: n === 1 ? 1 : 0 } }) : undefined) });
  await cell(page, 10).click();
  await arm(page, 'hotkeySwitch');
  await page.locator('[data-f="secondCid"]').selectOption('transport.play');
  await page.locator('[data-f="firstCid"]').selectOption('transport.record');
  await page.clock.runFor(800);
  await expect(status(page)).toContainText('저장됨');
  expect(lastLayout(d).pages[0].slots[10].action).toEqual({ type: 'hotkeySwitch', firstCid: 'transport.record', secondCid: 'transport.play' });
  await page.getByRole('button', { name: /사이드바 접기/ }).click();
  const id = lastLayout(d).pages[0].slots[10].id;
  const k = key(page, id);
  await expect(k.locator('.key-state')).toHaveCount(0); // 처음에는 알 수 없다
  await k.click();
  await page.clock.runFor(2100);
  await expect(k.locator('.key-state')).toHaveText('다음: 2쪽');
  await k.click();
  await page.clock.runFor(2100);
  await expect(k.locator('.key-state')).toHaveText('다음: 1쪽');
  await k.click(); // 3번째 요청은 실패
  await expect(k.locator('.key-state')).toHaveText('입력 실패');
  expect(await page.evaluate((b) => S.sw[b], id)).toBe(0); // 실패하면 이전 상태 유지
});

test('AC15 오프라인: 기기 동작은 계속 쓰고 PC 동작은 PC 연결 끊김', async ({ page }) => {
  const d = await open(page, { profile: custom((L) => { L.pages[0].slots = [btn('kc', { type: 'command', cid: 'transport.play', repoId: null }), btn('w1', { type: 'website', url: 'https://example.com/' }), btn('t1', { type: 'timer', seconds: 60 }), btn('f1', { type: 'folder', folderId: 'f1' }, '폴더'), btn('d1', { type: 'brightness', level: 50 }), btn('pi', { type: 'pageIndicator' }), btn('pg', { type: 'page', pageId: 'p2' }, '둘째로')]; }), reply: ({ method, path }) => (method === 'POST' && path === '/api/v1/press' ? { abort: true } : undefined) }, false);
  await key(page, 'kc').click();
  await expect(page.locator('.notice')).toContainText('에이전트에 연결되지 않았어요');
  const before = presses(d).length;
  await expect(key(page, 'w1').locator('.key-state')).toHaveText('PC 연결 끊김');
  await key(page, 't1').click();
  await expect(key(page, 't1').locator('.key-state')).not.toHaveText('01:00');
  await key(page, 'd1').click();
  await expect(page.locator('.dim-overlay')).toHaveCSS('opacity', '0.5');
  await key(page, 'f1').click();
  await expect(page.locator('.folder-title')).toBeVisible();
  await page.getByRole('button', { name: '페이지로 돌아가기' }).click();
  await key(page, 'pg').click();
  await expect(page.locator('.pages [aria-current="page"]')).toHaveAttribute('aria-label', '2페이지');
  expect(presses(d)).toHaveLength(before);
});

test('폴더 안 편집: 폴더 안에서 칸 선택·자리 바꾸기·비우기·되돌리기가 폴더 칸에 적용되고, 사용↔편집 전환 시 같은 폴더를 유지한다', async ({ page }) => {
  const p = custom((L) => { L.folders[0].slots = [btn('y1', { type: 'command', cid: 'transport.play', repoId: null }, '재생'), null, btn('y3', { type: 'command', cid: 'transport.record', repoId: null }, '녹음')]; });
  const d = await open(page, { profile: p });
  await cell(page, 3).click();
  await page.getByRole('button', { name: '폴더 열기' }).click();
  await expect(page.locator('[data-f="arm:folder"]')).toBeDisabled();
  await cell(page, 0).click();
  await page.getByRole('button', { name: '자리 바꾸기' }).click();
  await cell(page, 1).click();
  await cell(page, 1).click();
  await page.getByRole('button', { name: '비우기' }).click();
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(status(page)).toContainText('저장됨');
  expect(lastLayout(d).folders[0].slots.map((b) => b && b.id)).toEqual([null, 'y1', 'y3']);
  await page.getByRole('button', { name: /사이드바 접기/ }).click();
  await expect(page.locator('.folder-title')).toHaveText('믹싱');
  await expect(page.getByRole('button', { name: '폴더 메뉴' })).toHaveCount(0); // ⋯는 편집 모드에서만
  await page.getByRole('button', { name: /사이드바 펼치기/ }).click();
  await expect(page.locator('.folder-title')).toHaveText('믹싱');
  await expect(page.getByRole('button', { name: '페이지 메뉴' })).toHaveCount(0); // 폴더 안에는 페이지 메뉴가 없다
  await expect(page.getByRole('button', { name: '페이지 추가' })).toHaveCount(0);
});

// ---- PR #13 리뷰 지적 회귀 ----
test('리뷰 P2: 단축키 전환의 명령을 바꾸면 "다음: N쪽" 표시를 지운다', async ({ page }) => {
  const sw = (L) => { L.pages[0].slots = [btn('ks1', { type: 'hotkeySwitch', firstCid: 'transport.play', secondCid: 'transport.record' }, '전환')]; };
  await open(page, { profile: custom(sw), reply: ({ method, path }) => (method === 'POST' && path === '/api/v1/press' ? { body: { ok: true, state: 1 } } : undefined) }, false);
  await key(page, 'ks1').click();
  await expect(key(page, 'ks1').locator('.key-state')).toHaveText('실행됨');
  expect(await page.evaluate(() => S.sw.ks1)).toBe(1);
  await page.getByRole('button', { name: /편집 모드/ }).click();
  await cell(page, 0).click();
  await page.locator('[data-f="firstCid"]').selectOption('transport.record');
  expect(await page.evaluate(() => 'ks1' in S.sw)).toBe(false);
});

test('리뷰 P2: 쓸 수 있는 명령이 없어도 단계 종류에서 명령 실행을 고르면 명령으로 남는다', async ({ page }) => {
  const commands = [{ cid: 'transport.play', adapter: 'studio-one', name: '재생 / 정지', vendor: '', format: '', available: false, needsConfirm: false }];
  const d = await open(page, { commands });
  await openSteps(page, d);
  expect(await rowTypes(page)).toEqual(['website']);
  await page.locator('[data-f="step-type:0"]').selectOption('command');
  expect(await rowTypes(page)).toEqual(['command']);
  await expect(page.locator('[data-f="step-val:0"]')).toHaveValue('transport.play');
});

test('리뷰 P2: 저장돼 있던 긴 옛 웹사이트 주소는 다른 단계만 고쳐도 그대로 적용된다', async ({ page }) => {
  const longUrl = `https://example.com/${'a'.repeat(2100)}`;
  const multi = (L) => { L.pages[0].slots = [btn('km', { type: 'multi', steps: [{ type: 'website', url: longUrl }, { type: 'delay', ms: 100 }] }, '묶음')]; };
  const d = await open(page, { profile: custom(multi) });
  await cell(page, 0).click();
  await page.getByRole('button', { name: '단계 편집' }).click();
  await page.locator('[data-f="step-val:1"]').fill('200');
  await page.getByRole('button', { name: '적용' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect.poll(() => puts(d).length).toBe(1);
  expect(puts(d)[0].body.layout.pages[0].slots[0].action.steps).toEqual([{ type: 'website', url: longUrl }, { type: 'delay', ms: 200 }]);
});

test('리뷰 P2: 프로파일 전환이 끝나면 이전 프로파일 버튼의 확인 창을 닫는다', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const confirm = { status: 409, body: { ok: false, code: 'CONFIRM_REQUIRED', error: '확인이 필요해요', confirm: { token: 'tok', files: [] } } };
  await open(page, { profile: custom(profileKeys), profiles: THREE, reply: (r) => (r.method === 'POST' && r.path === '/api/v1/press' ? confirm : routeOthers({ [OTHER]: (pr) => ({ gate, body: { ok: true, profile: pr } }) })(r)) }, false);
  await key(page, 'k2').click();
  await key(page, 'kc').click();
  await expect(page.getByRole('dialog')).toBeVisible();
  release();
  await expect(page.locator('.bar .profile')).toHaveText('둘째');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(await page.evaluate(() => S.modal)).toBeNull();
});
