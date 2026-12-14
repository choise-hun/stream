// 프로파일 통합 메뉴 시험. AC12와 E2-T7은 실제 로컬 서버(DRY_RUN)를 사용한다.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, expect } = require('@playwright/test');
const { mockApp } = require('./support/mock-app');
const { deckRoutes, profileOf, PID, uuidN } = require('./support/deck-mock');

const SECOND = uuidN(2);
const THIRD = uuidN(3);
const NEW = uuidN(7);
const LIST2 = [{ id: PID, name: 'Studio One', adapter: 'studio-one' }, { id: SECOND, name: 'Second', adapter: 'studio-one' }];
const PRESETS = [{ id: 'studio-one-default', name: 'Studio One', adapter: 'studio-one' }, { id: 'vscode-dev', name: 'VS Code', adapter: 'vscode' }];
const err = (status, error, code = 'INVALID_REQUEST') => ({ status, body: { ok: false, error, code } });
const other = (id, name) => ({ ...profileOf({ name, pages: 1 }), id });

// reply 조각을 이어 붙인다: 앞에서 응답을 준 것이 이긴다
const chain = (...fns) => (req) => { for (const f of fns) { const r = f(req); if (r) return r; } return undefined; };
const on = (method, p, fn) => (req) => (req.method === method && req.path === p ? (typeof fn === 'function' ? fn(req) : fn) : undefined);
const presetsOk = on('GET', '/api/v1/presets', { body: { ok: true, presets: PRESETS } });
const getProfile = (id, prof) => on('GET', `/api/v1/profiles/${id}`, { body: { ok: true, profile: prof } });

async function open(page, o = {}) {
  const d = deckRoutes(o);
  await mockApp(page, { auth: 'user', routes: d.routes });
  await page.goto('/');
  await page.getByRole('button', { name: /편집 모드/ }).click();
  await expect(page.locator('.palette')).toBeVisible();
  return d;
}
const trigger = (page) => page.locator('[data-f="profile"]');
const triggerName = (page) => page.locator('[data-f="profile"] .profile-trigger-name');
const menuItem = (page, act) => page.locator(`.profile-menu [data-act="${act}"]`);
const openMenu = async (page) => { await trigger(page).click(); await expect(page.locator('.profile-menu')).toBeVisible(); };
const pick = async (page, id) => { await openMenu(page); await page.locator(`[data-act="profile-switch"][data-id="${id}"]`).click(); };
const cell = (page, i) => page.locator(`[data-act="cell"][data-i="${i}"]`);
const calls = (d, re) => d.calls.filter((c) => re.test(`${c.method} ${c.path}`));
const hint = (page) => page.locator('.instruction');
const dialog = (page) => page.locator('.dialog');
const exportOf = (name, pages = 2) => {
  const p = profileOf({ name, pages });
  const layouts = {};
  for (const [k, v] of Object.entries(p.layouts)) { const { revision, ...rest } = v; layouts[k] = rest; }
  return { format: 'streamdeckstyle.profile', version: 1, sourceProfileId: PID, profile: { name, adapter: 'studio-one', layouts } };
};
const asFile = (data, name = 'p.json') => ({ name, mimeType: 'application/json', buffer: Buffer.from(typeof data === 'string' ? data : JSON.stringify(data)) });
const editCellBlank = async (page) => { await cell(page, 10).click(); await page.getByRole('button', { name: '명령 실행' }).click(); };

test('AC2 통합 메뉴 항목 순서와 페이지 ⋯와의 상호 배타·Esc 초점', async ({ page }) => {
  await open(page, { profiles: LIST2 });
  await openMenu(page);
  await expect(trigger(page)).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.profile-menu [role="menuitemradio"]')).toHaveText(['✓Studio One', 'Second']);
  await expect(page.locator('.profile-menu [role="menuitemradio"]').first()).toBeFocused();
  await expect(page.locator('.profile-menu [role="menuitem"]')).toHaveText(['새 프로파일 만들기', '프로파일 수정', '불러오기/내보내기']);
  await page.locator('[data-f="menu-btn"]').click(); // 다른 쪽을 열면 이쪽은 닫힌다
  await expect(page.locator('.profile-menu')).toHaveCount(0);
  await expect(page.locator('.menu')).toHaveCount(1);
  await expect(page.locator('.menu')).toContainText('페이지 이름 변경');
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);
  await expect(page.locator('[data-f="menu-btn"]')).toBeFocused();
  await openMenu(page);
  await page.keyboard.press('Escape');
  await expect(page.locator('.menu')).toHaveCount(0);
  await expect(trigger(page)).toBeFocused();
  await expect(trigger(page)).toHaveAttribute('aria-expanded', 'false');
  await openMenu(page);
  await page.locator('.keys').click({ position: { x: 2, y: 2 } }); // 바깥을 눌러도 닫는다
  await expect(page.locator('.profile-menu')).toHaveCount(0);
});

test('AC2 폴더 안에서 프로파일 메뉴를 열어도 폴더 ⋯ 메뉴가 같이 열리지 않는다', async ({ page }) => {
  await open(page, { profiles: LIST2 });
  await cell(page, 3).click();
  await page.getByRole('button', { name: '폴더 열기' }).click();
  await expect(page.locator('.folder-bar')).toBeVisible();
  await openMenu(page);
  await expect(page.locator('.menu')).toHaveCount(1);
  await expect(page.locator('.folder-bar .menu')).toHaveCount(0);
});

test('관문: 메뉴의 방향키·Home·End 및 바깥 클릭은 초점을 유지한다', async ({ page }) => {
  await open(page, { profiles: LIST2 });
  await trigger(page).focus();
  await page.keyboard.press('ArrowDown');
  const items = page.locator('.profile-menu [role^="menuitem"]');
  await expect(items.first()).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(items.last()).toBeFocused();
  await page.keyboard.press('Home');
  await expect(items.first()).toBeFocused();
  await page.locator('.surface').click({ position: { x: 1, y: 250 } });
  await expect(trigger(page)).toBeFocused();
  const pageMenu = page.locator('[data-f="menu-btn"]');
  await pageMenu.focus();
  await page.keyboard.press('ArrowUp');
  await expect(page.locator('.menu [role="menuitem"]').last()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(pageMenu).toBeFocused();
});

test('AC3 프리셋으로 만들기: 이름 자동 채움 → 수정 → 201 후 즉시 전환(어댑터·폴더 초기화)', async ({ page }) => {
  const created = profileOf({ adapter: 'vscode', name: '내 VS Code', pages: 1 });
  created.id = NEW;
  for (const l of Object.values(created.layouts)) l.pages[0].name = 'Git';
  const d = await open(page, {
    profiles: LIST2,
    reply: chain(presetsOk, on('POST', '/api/v1/profiles', ({ body }) => ({ status: 201, body: { ok: true, profile: { ...created, name: body.name } } }))),
  });
  await cell(page, 3).click(); // 폴더 안으로 들어가 있던 상태가 남지 않아야 한다
  await page.getByRole('button', { name: '폴더 열기' }).click();
  await expect(page.locator('.folder-bar')).toBeVisible();
  await openMenu(page);
  await menuItem(page, 'profile-new').click();
  await expect(dialog(page)).toContainText('새 프로파일 만들기');
  await expect(page.locator('.preset-item')).toHaveCount(2);
  await expect(page.locator('[data-f="pname"]')).toHaveValue('Studio One');
  await page.locator('[data-f="preset:vscode-dev"]').click();
  await expect(page.locator('.preset-item[aria-checked="true"]')).toContainText('VS Code');
  await expect(page.locator('[data-f="pname"]')).toHaveValue('VS Code');
  await page.locator('[data-f="pname"]').fill('내 VS Code');
  await page.locator('[data-f="pcreate-ok"]').click();
  await expect(dialog(page)).toHaveCount(0);
  const post = calls(d, /^POST \/api\/v1\/profiles$/);
  expect(post).toHaveLength(1);
  expect(post[0].body).toEqual({ presetId: 'vscode-dev', name: '내 VS Code' });
  await expect(triggerName(page)).toHaveText('내 VS Code');
  await expect(page.locator('.folder-bar')).toHaveCount(0);
  await expect(page.locator('.pages [data-act="page"]')).toHaveAttribute('title', 'Git');
  await expect(hint(page)).toContainText('새 프로파일을 만들었어요');
  await expect(trigger(page)).toBeFocused();
  expect(await page.evaluate(() => localStorage.getItem('sds.profileId'))).toBe(NEW);
  expect(calls(d, /^GET \/api\/v1\/commands\?adapter=vscode/).length).toBeGreaterThan(0); // 새 어댑터의 명령을 다시 읽었다
  await openMenu(page);
  await expect(page.locator('.profile-menu [role="menuitemradio"]')).toHaveText(['✓내 VS Code', 'Second', 'Studio One']);
});

test('AC4 만들기 예외: 프리셋 조회 실패→다시 시도, 빈 이름·41자는 요청 없음, 서버 400은 모달 유지', async ({ page }) => {
  const d = await open(page, {
    profiles: LIST2,
    reply: chain(
      (req) => (req.method === 'GET' && req.path === '/api/v1/presets' && req.n === 1 ? err(500, '프리셋 서버 오류', 'INTERNAL') : undefined),
      presetsOk,
      on('POST', '/api/v1/profiles', err(400, '서버가 이름을 거절했어요')),
    ),
  });
  await openMenu(page);
  await menuItem(page, 'profile-new').click();
  await expect(dialog(page)).toContainText('프리셋 서버 오류');
  await expect(page.locator('[data-f="pcreate-ok"]')).toBeDisabled();
  await page.locator('[data-f="preset-retry"]').click();
  await expect(page.locator('.preset-item')).toHaveCount(2);
  await page.locator('[data-f="pname"]').fill('');
  await page.locator('[data-f="pcreate-ok"]').click();
  await expect(dialog(page)).toContainText('1~40자');
  await page.locator('[data-f="pname"]').fill('가'.repeat(41));
  await page.locator('[data-f="pcreate-ok"]').click();
  await expect(dialog(page)).toContainText('1~40자');
  expect(calls(d, /^POST \/api\/v1\/profiles$/)).toHaveLength(0);
  await page.locator('[data-f="pname"]').fill('새 것');
  await page.locator('[data-f="pcreate-ok"]').click();
  await expect(dialog(page)).toContainText('서버가 이름을 거절했어요');
  await expect(page.locator('[data-f="pname"]')).toHaveValue('새 것'); // 입력값 보존
  await expect(page.locator('[data-f="pcreate-ok"]')).toBeEnabled();
  await expect(triggerName(page)).toHaveText('Studio One');
});

test('AC5 불러오기: 파일 미리보기 → 이름 수정 → 수정한 이름으로 POST → 새 프로파일로 전환', async ({ page }) => {
  const file = exportOf('원본 이름');
  const d = await open(page, {
    profiles: LIST2,
    reply: on('POST', '/api/v1/profiles/import', ({ body }) => ({ status: 201, body: { ok: true, profile: { ...profileOf({ name: body.profile.name, pages: 2 }), id: NEW } } })),
  });
  await openMenu(page);
  await menuItem(page, 'profile-io').click();
  await expect(page.locator('[data-f="tab-import"]')).toBeFocused();
  await expect(page.locator('[data-f="pimport-ok"]')).toBeDisabled();
  await page.locator('[data-f="import-file"]').setInputFiles(asFile(file, 'my.json'));
  await expect(page.locator('.import-meta')).toContainText('my.json');
  await expect(page.locator('.import-meta')).toContainText('Studio One · 폰 2페이지 · 태블릿 2페이지 · 데스크탑 2페이지');
  await expect(page.locator('[data-f="pname"]')).toHaveValue('원본 이름');
  await page.locator('[data-f="pname"]').fill('가져온 것');
  await page.locator('[data-f="pimport-ok"]').click();
  await expect(dialog(page)).toHaveCount(0);
  const post = calls(d, /^POST \/api\/v1\/profiles\/import$/);
  expect(post).toHaveLength(1);
  expect(post[0].body.profile.name).toBe('가져온 것');
  expect(post[0].body.profile.layouts).toEqual(file.profile.layouts); // 이름만 바뀌고 배치는 그대로
  expect(post[0].body.format).toBe('streamdeckstyle.profile');
  await expect(triggerName(page)).toHaveText('가져온 것');
  await expect(hint(page)).toContainText('프로파일을 불러왔어요');
  expect(await page.evaluate(() => localStorage.getItem('sds.profileId'))).toBe(NEW);
});

test('AC6 불러오기 예외: 2MB 초과·깨진 JSON·형식 불일치는 요청 없이 즉시 오류, 서버 400은 모달에 표시', async ({ page }) => {
  const d = await open(page, {
    profiles: LIST2,
    reply: on('POST', '/api/v1/profiles/import', err(400, '이 프로파일의 프로그램에서 쓸 수 없는 명령입니다', 'ADAPTER_MISMATCH')),
  });
  await openMenu(page);
  await menuItem(page, 'profile-io').click();
  const input = page.locator('[data-f="import-file"]');
  const ok = page.locator('[data-f="pimport-ok"]');
  await input.setInputFiles(asFile('x'.repeat(2 * 1024 * 1024 + 1), 'big.json'));
  await expect(dialog(page)).toContainText('2MB를 넘어');
  await expect(ok).toBeDisabled();
  await input.setInputFiles(asFile('{ 깨진', 'bad.json'));
  await expect(dialog(page)).toContainText('올바른 JSON 파일이 아니에요');
  await expect(ok).toBeDisabled();
  await input.setInputFiles(asFile({ ...exportOf('x'), format: 'other' }, 'format.json'));
  await expect(dialog(page)).toContainText('DAW Deck 프로파일 파일이 아니에요');
  await expect(ok).toBeDisabled();
  await input.setInputFiles(asFile('null', 'null.json'));
  await expect(dialog(page)).toContainText('DAW Deck 프로파일 파일이 아니에요');
  expect(calls(d, /^POST \/api\/v1\/profiles\/import$/)).toHaveLength(0);
  await input.setInputFiles(asFile(exportOf('좋은 파일'), 'ok.json'));
  await expect(ok).toBeEnabled();
  await ok.click();
  await expect(dialog(page)).toContainText('쓸 수 없는 명령입니다');
  await expect(page.locator('.tabs')).toBeVisible();
  await expect(page.locator('[data-f="pname"]')).toHaveValue('좋은 파일');
  expect(calls(d, /^POST \/api\/v1\/profiles\/import$/)).toHaveLength(1);
  await expect(triggerName(page)).toHaveText('Studio One');
});

test('AC7 내보내기: 저장을 먼저 끝내고 export를 받아 <이름>.json으로 내려받는다', async ({ page }) => {
  const prof = profileOf({ name: 'Studio/One:A', pages: 2 });
  const file = exportOf('Studio/One:A');
  const d = await open(page, { profile: prof, reply: on('GET', `/api/v1/profiles/${PID}/export`, { body: file }) });
  await editCellBlank(page); // 아직 저장 전인 편집
  await openMenu(page);
  await menuItem(page, 'profile-io').click();
  await page.locator('[data-f="tab-export"]').click();
  await expect(dialog(page)).toContainText('Studio/One:A (Studio One) · 폰 2페이지 · 태블릿 2페이지 · 데스크탑 2페이지');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-f="profile-export"]').click()]);
  expect(download.suggestedFilename()).toBe('Studio_One_A.json');
  expect(JSON.parse(fs.readFileSync(await download.path(), 'utf8'))).toEqual(file);
  await expect(dialog(page)).toContainText('Studio_One_A.json 파일을 저장했어요');
  const order = d.calls.map((c) => `${c.method} ${c.path}`);
  const put = order.findIndex((x) => x.startsWith('PUT '));
  const get = order.findIndex((x) => x.endsWith('/export'));
  expect(put).toBeGreaterThanOrEqual(0);
  expect(get).toBeGreaterThan(put);
});

test('AC8 이름 변경: 빈 이름·41자 차단 후 PATCH, 헤더·메뉴 목록(정렬)·사용 모드 전환 버튼 이름 갱신', async ({ page }) => {
  const prof = profileOf({ pages: 1 });
  prof.layouts.desktop.pages[0].slots[8] = { id: 'b8', label: '', action: { type: 'profile', profileId: PID } };
  const d = await open(page, {
    profile: prof, profiles: LIST2,
    reply: on('PATCH', `/api/v1/profiles/${PID}`, ({ body }) => ({ body: { ok: true, profile: { ...prof, name: body.name } } })),
  });
  await openMenu(page);
  await menuItem(page, 'profile-edit').click();
  await expect(page.locator('[data-f="name"]')).toHaveValue('Studio One');
  await expect(page.locator('[data-f="name"]')).toBeFocused();
  await page.locator('[data-f="name"]').fill('');
  await page.locator('[data-f="prename-ok"]').click();
  await expect(dialog(page)).toContainText('1~40자');
  await page.locator('[data-f="name"]').fill('가'.repeat(41));
  await page.locator('[data-f="prename-ok"]').click();
  await expect(dialog(page)).toContainText('1~40자');
  expect(calls(d, /^PATCH /)).toHaveLength(0);
  await page.locator('[data-f="name"]').fill('작업실 Studio One');
  await page.locator('[data-f="prename-ok"]').click();
  await expect(dialog(page)).toHaveCount(0);
  expect(calls(d, /^PATCH /)[0].body).toEqual({ name: '작업실 Studio One' });
  await expect(triggerName(page)).toHaveText('작업실 Studio One');
  await expect(hint(page)).toContainText('프로파일 이름을 바꿨어요');
  await expect(trigger(page)).toBeFocused();
  await openMenu(page);
  await expect(page.locator('.profile-menu [role="menuitemradio"]')).toHaveText(['✓작업실 Studio One', 'Second']); // 서버 정렬 순서(localeCompare: 한글이 라틴보다 앞)
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /사용 모드/ }).click();
  await expect(page.locator('[data-act="key"][data-id="b8"] strong')).toHaveText('작업실 Studio One');
});

test('AC9 삭제: 이름을 똑같이 입력해야 지워지고, 남은 프로파일로 전환되며, 마지막 하나는 막힌다', async ({ page }) => {
  const second = other(SECOND, 'Second');
  const d = await open(page, {
    profiles: LIST2,
    reply: chain(on('DELETE', `/api/v1/profiles/${PID}`, { body: { ok: true } }), getProfile(SECOND, second)),
  });
  await openMenu(page);
  await menuItem(page, 'profile-edit').click();
  await expect(dialog(page)).toContainText('페이지 9개·버튼 27개가 모든 기기에서 사라집니다');
  await page.locator('[data-f="profile-del-open"]').click();
  await expect(dialog(page)).toContainText('Studio One 프로파일을 삭제할까요?');
  await expect(page.locator('[data-f="del-confirm"]')).toBeFocused();
  const ok = page.locator('[data-f="profile-del-ok"]');
  await expect(ok).toBeDisabled();
  await page.locator('[data-f="del-confirm"]').fill('Studio');
  await expect(ok).toBeDisabled();
  await page.locator('[data-f="del-confirm"]').fill('Studio One');
  await expect(ok).toBeEnabled();
  await page.keyboard.press('Escape'); // 확인 창만 닫히고 수정 창으로 돌아간다
  await expect(page.locator('[data-form="prename"]')).toBeVisible();
  await expect(page.locator('[data-f="profile-del-open"]')).toBeFocused();
  expect(calls(d, /^DELETE /)).toHaveLength(0);
  await page.locator('[data-f="profile-del-open"]').click();
  await expect(page.locator('[data-f="del-confirm"]')).toHaveValue(''); // 다시 열면 비어 있다
  await page.locator('[data-f="del-confirm"]').fill(' Studio One ');
  await ok.click();
  await expect(dialog(page)).toHaveCount(0);
  expect(calls(d, /^DELETE /)).toHaveLength(1);
  await expect(triggerName(page)).toHaveText('Second');
  expect(await page.evaluate(() => localStorage.getItem('sds.profileId'))).toBe(SECOND);
  await expect(hint(page)).toContainText('프로파일을 삭제했어요');
  await openMenu(page);
  await expect(page.locator('.profile-menu [role="menuitemradio"]')).toHaveText(['✓Second']);
  await menuItem(page, 'profile-edit').click();
  await expect(dialog(page)).toContainText('마지막 프로파일은 지울 수 없어요');
  await expect(page.locator('[data-f="profile-del-open"]')).toBeDisabled();
});

test('AC9 서버가 삭제를 거절하면(409) 확인 창에 이유를 보이고 프로파일은 그대로다', async ({ page }) => {
  await open(page, { profiles: LIST2, reply: on('DELETE', `/api/v1/profiles/${PID}`, err(409, '마지막 프로파일은 지울 수 없어요', 'LAST_PROFILE')) });
  await openMenu(page);
  await menuItem(page, 'profile-edit').click();
  await page.locator('[data-f="profile-del-open"]').click();
  await page.locator('[data-f="del-confirm"]').fill('Studio One');
  await page.locator('[data-f="profile-del-ok"]').click();
  await expect(dialog(page)).toContainText('마지막 프로파일은 지울 수 없어요');
  await expect(page.locator('[data-f="profile-del-ok"]')).toBeEnabled();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(triggerName(page)).toHaveText('Studio One');
});

test('AC10 저장 충돌 중에는 전환·만들기·불러오기/내보내기·삭제가 API 없이 막히고 편집은 남는다', async ({ page }) => {
  const conflict = { status: 409, body: { ok: false, error: '다른 곳에서 먼저 바뀌었어요. 다시 불러오세요.', code: 'LAYOUT_CONFLICT', revision: 7 } };
  const d = await open(page, { profiles: LIST2, reply: chain(on('PUT', `/api/v1/profiles/${PID}/layouts/desktop`, conflict), getProfile(SECOND, other(SECOND, 'Second'))) });
  await editCellBlank(page);
  await expect(page.getByRole('button', { name: '최신 배치 불러오기' })).toBeVisible();
  const before = d.calls.length;
  await pick(page, SECOND);
  await expect(hint(page)).toContainText('저장되지 않은 편집이 있어요');
  await openMenu(page);
  await menuItem(page, 'profile-new').click();
  await expect(dialog(page)).toHaveCount(0);
  await openMenu(page);
  await menuItem(page, 'profile-io').click();
  await expect(dialog(page)).toHaveCount(0);
  await openMenu(page);
  await menuItem(page, 'profile-edit').click(); // 이름 변경은 배치를 건드리지 않아 열린다
  await page.locator('[data-f="profile-del-open"]').click();
  await expect(dialog(page)).toContainText('저장되지 않은 편집이 있어요');
  await expect(page.locator('[data-f="del-confirm"]')).toHaveCount(0);
  expect(d.calls.slice(before)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(triggerName(page)).toHaveText('Studio One');
  await expect(cell(page, 10).locator('strong')).toBeVisible(); // 로컬 편집이 남아 있다
});

test('AC11 A→B(느림)→C(빠름) 연속 전환은 느린 B 응답을 버리고 C가 남는다', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const list = [...LIST2, { id: THIRD, name: 'Third', adapter: 'studio-one' }];
  await open(page, {
    profiles: list,
    reply: chain(on('GET', `/api/v1/profiles/${SECOND}`, { gate, body: { ok: true, profile: other(SECOND, 'Second') } }), getProfile(THIRD, other(THIRD, 'Third'))),
  });
  await pick(page, SECOND);
  await pick(page, THIRD);
  await expect(triggerName(page)).toHaveText('Third');
  const late = page.waitForResponse((r) => r.url().endsWith(`/api/v1/profiles/${SECOND}`));
  release();
  await late;
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); // 늦은 응답을 화면이 처리할 틈
  await expect(triggerName(page)).toHaveText('Third');
  expect(await page.evaluate(() => localStorage.getItem('sds.profileId'))).toBe(THIRD);
});

test('관문: 느린 전환 중 현재 프로파일을 다시 고르면 그 프로파일에 머문다', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const d = await open(page, {
    profiles: LIST2,
    reply: on('GET', `/api/v1/profiles/${SECOND}`, { gate, body: { ok: true, profile: other(SECOND, 'Second') } }),
  });
  await pick(page, SECOND);
  await expect.poll(() => calls(d, new RegExp(SECOND + '$')).length).toBe(1);
  await pick(page, PID);
  const late = page.waitForResponse((r) => r.url().endsWith(`/api/v1/profiles/${SECOND}`));
  release();
  await (await late).finished();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await expect(triggerName(page)).toHaveText('Studio One');
  expect(calls(d, /^GET \/api\/v1\/commands/)).toHaveLength(1);
});

test('AC11 오프라인이면 통합 메뉴 항목은 API 없이 안내만 보인다', async ({ page }) => {
  const d = await open(page, { profiles: LIST2 });
  d.state.abort = true;
  await editCellBlank(page); // 저장이 네트워크 오류로 끝나 오프라인이 된다
  await expect(page.locator('.notice .negative')).toContainText('에이전트에 연결되지 않았어요');
  const before = d.calls.length;
  for (const act of ['profile-new', 'profile-edit', 'profile-io']) {
    await openMenu(page);
    await menuItem(page, act).click();
    await expect(hint(page)).toContainText('에이전트에 연결되지 않았어요. 다시 연결하세요.');
    await expect(dialog(page)).toHaveCount(0);
  }
  await pick(page, SECOND);
  await expect(hint(page)).toContainText('다시 연결하세요');
  await expect(triggerName(page)).toHaveText('Studio One');
  expect(d.calls.length).toBe(before);
});

test('AC12 실제 서버(DRY_RUN): VS Code 프리셋 → 내보내기 → 이름 변경 → 불러오기 사본 → 사본 삭제 → 새로고침 후 유지', async ({ page }) => {
  test.setTimeout(60000);
  const { createAgent } = require('../../app/server');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-d3-'));
  const agent = createAgent({
    dataDir: path.join(tmp, 'data'), dryRun: true, platform: 'darwin', configDir: path.join(tmp, 'no-config'), bashPath: path.join(tmp, 'no-bash'),
    execFile: (c, a, o, cb) => cb(null, '', ''), gitExecFile: (c, a, o, cb) => cb(new Error('시험에서는 Git을 실행하지 않는다')), openUrl: async () => {},
    log: { log() {}, warn() {}, error() {}, info() {} },
  });
  await new Promise((r) => agent.server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${agent.server.address().port}`;
    const bad = [];
    page.on('response', (r) => { if (r.url().includes('/api/v1/') && r.status() >= 400) bad.push(`${r.status()} ${r.url()}`); });
    await page.goto(`${base}/`);
    await page.locator('#code').fill(agent.issueStartupCode().code);
    await page.getByRole('button', { name: '연결' }).click();
    await page.getByRole('button', { name: /편집 모드/ }).click();
    const list = () => page.evaluate(async () => (await (await fetch('/api/v1/profiles')).json()).profiles.map((p) => p.name));
    const first = await triggerName(page).textContent();

    await openMenu(page); await menuItem(page, 'profile-new').click();
    await page.locator('[data-f="preset:vscode-dev"]').click();
    await page.locator('[data-f="pname"]').fill('실서버 VS Code');
    await page.locator('[data-f="pcreate-ok"]').click();
    await expect(triggerName(page)).toHaveText('실서버 VS Code');
    await expect(page.locator('.keys [data-act="cell"]').first()).toBeVisible();

    await openMenu(page); await menuItem(page, 'profile-io').click();
    await page.locator('[data-f="tab-export"]').click();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-f="profile-export"]').click()]);
    expect(download.suggestedFilename()).toBe('실서버 VS Code.json');
    const exported = fs.readFileSync(await download.path());
    expect(JSON.parse(exported.toString('utf8')).format).toBe('streamdeckstyle.profile');
    await page.keyboard.press('Escape');

    await openMenu(page); await menuItem(page, 'profile-edit').click();
    await page.locator('[data-f="name"]').fill('이름 바뀜');
    await page.locator('[data-f="prename-ok"]').click();
    await expect(triggerName(page)).toHaveText('이름 바뀜');

    await openMenu(page); await menuItem(page, 'profile-io').click();
    await page.locator('[data-f="import-file"]').setInputFiles({ name: 'copy.json', mimeType: 'application/json', buffer: exported });
    await page.locator('[data-f="pname"]').fill('사본');
    await page.locator('[data-f="pimport-ok"]').click();
    await expect(triggerName(page)).toHaveText('사본');
    expect(await list()).toEqual(expect.arrayContaining([first, '이름 바뀜', '사본']));

    await openMenu(page); await menuItem(page, 'profile-edit').click();
    await page.locator('[data-f="profile-del-open"]').click();
    await page.locator('[data-f="del-confirm"]').fill('사본');
    await page.locator('[data-f="profile-del-ok"]').click();
    await expect(dialog(page)).toHaveCount(0);
    await expect(triggerName(page)).not.toHaveText('사본');

    await page.reload();
    expect(await list()).toEqual(expect.arrayContaining([first, '이름 바뀜']));
    expect(await list()).not.toContain('사본');
    await page.getByRole('button', { name: /편집 모드/ }).click();
    await openMenu(page);
    await expect(page.locator('.profile-menu [role="menuitemradio"]')).toContainText(['이름 바뀜']);
    expect(bad).toEqual([]);
  } finally {
    agent.server.close(); agent.server.closeAllConnections();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('PR15 만들기 요청 중 창을 닫고 다른 프로파일로 전환하면 늦게 온 생성 응답이 전환을 취소하지 않는다', async ({ page }) => {
  let releasePost, releaseSwitch;
  const gatePost = new Promise((r) => { releasePost = r; });
  const gateSwitch = new Promise((r) => { releaseSwitch = r; });
  const created = { ...profileOf({ name: 'x', pages: 1 }), id: NEW };
  await open(page, {
    profiles: LIST2,
    reply: chain(presetsOk,
      on('POST', '/api/v1/profiles', ({ body }) => ({ gate: gatePost, status: 201, body: { ok: true, profile: { ...created, name: body.name } } })),
      on('GET', `/api/v1/profiles/${SECOND}`, { gate: gateSwitch, body: { ok: true, profile: other(SECOND, 'Second') } })),
  });
  await openMenu(page);
  await menuItem(page, 'profile-new').click();
  await expect(page.locator('.preset-item')).toHaveCount(2);
  await page.locator('[data-f="pcreate-ok"]').click();
  await page.keyboard.press('Escape'); // 요청이 진행 중인 채로 창을 닫는다
  await expect(dialog(page)).toHaveCount(0);
  await pick(page, SECOND); // 전환 응답도 붙잡아 둔다
  const lateCreate = page.waitForResponse((r) => r.request().method() === 'POST' && r.url().endsWith('/api/v1/profiles'));
  releasePost();
  await lateCreate;
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  releaseSwitch();
  await expect(triggerName(page)).toHaveText('Second');
});

test('관문: 만들기 성공 후 명령 조회 중 닫으면 새 프로파일은 목록에만 추가된다', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const created = { ...other(NEW, '새 프로파일'), adapter: 'vscode' };
  const d = await open(page, {
    profiles: LIST2,
    reply: chain(presetsOk, on('POST', '/api/v1/profiles', { status: 201, body: { ok: true, profile: created } }),
      ({ method, path, n }) => method === 'GET' && path === '/api/v1/commands' && n === 2
        ? { gate, body: { ok: true, commands: [] } } : undefined),
  });
  await openMenu(page);
  await menuItem(page, 'profile-new').click();
  await page.locator('[data-f="pcreate-ok"]').click();
  await expect.poll(() => calls(d, /commands\?adapter=vscode/).length).toBe(1);
  await page.keyboard.press('Escape');
  const late = page.waitForResponse((r) => r.url().endsWith('/api/v1/repos'));
  release();
  await late;
  await expect(hint(page)).toContainText('메뉴에서 골라 전환하세요');
  await expect(triggerName(page)).toHaveText('Studio One');
  await openMenu(page);
  await expect(page.getByRole('menuitemradio', { name: '새 프로파일' })).toBeVisible();
});

test('관문: 삭제 응답과 대체 프로파일 응답을 기다리는 동안 삭제 대상 편집이 열리지 않는다', async ({ page }) => {
  let releaseDelete, releaseNext;
  const deleteGate = new Promise((r) => { releaseDelete = r; });
  const nextGate = new Promise((r) => { releaseNext = r; });
  const d = await open(page, {
    profiles: LIST2,
    reply: chain(on('DELETE', `/api/v1/profiles/${PID}`, { gate: deleteGate, body: { ok: true } }),
      on('GET', `/api/v1/profiles/${SECOND}`, { gate: nextGate, body: { ok: true, profile: other(SECOND, 'Second') } })),
  });
  await openMenu(page);
  await menuItem(page, 'profile-edit').click();
  await page.locator('[data-f="profile-del-open"]').click();
  await page.locator('[data-f="del-confirm"]').fill('Studio One');
  await page.locator('[data-f="profile-del-ok"]').click();
  await expect.poll(() => calls(d, /^DELETE /).length).toBe(1);
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toContainText('삭제하는 중');
  await page.evaluate(() => new Promise((resolve) => {
    addEventListener('popstate', resolve, { once: true });
    history.back();
  }));
  await expect.poll(() => page.evaluate(() => history.state?.modal)).toBe(1);
  await expect(page.locator('#shell')).toHaveAttribute('inert', '');
  releaseDelete();
  await expect.poll(() => calls(d, new RegExp(SECOND + '$')).length).toBe(1);
  await expect(dialog(page)).toContainText('삭제하는 중');
  await expect(page.locator('#shell')).toHaveAttribute('inert', '');
  releaseNext();
  await expect(triggerName(page)).toHaveText('Second');
  await expect(trigger(page)).toBeFocused();
  await expect(dialog(page)).toHaveCount(0);
});

test('PR15 삭제 성공 뒤 대체 프로파일을 못 읽어도 다시 연결하면 처음부터 다시 읽어 살아 있는 프로파일을 연다', async ({ page }) => {
  let deleted = false;
  const d = await open(page, {
    profiles: LIST2,
    reply: chain(on('DELETE', `/api/v1/profiles/${PID}`, () => { deleted = true; return { body: { ok: true } }; }),
      (req) => (deleted && req.method === 'GET' && req.path === '/api/v1/profiles' ? { body: { ok: true, profiles: [LIST2[1]] } } : undefined),
      (req) => (deleted && req.method === 'GET' && req.path === `/api/v1/profiles/${PID}` ? err(404, '없는 프로파일', 'NOT_FOUND') : undefined),
      on('GET', `/api/v1/profiles/${SECOND}`, (req) => (req.n === 1 ? { abort: true } : { body: { ok: true, profile: other(SECOND, 'Second') } }))),
  });
  await openMenu(page);
  await menuItem(page, 'profile-edit').click();
  await page.locator('[data-f="profile-del-open"]').click();
  await page.locator('[data-f="del-confirm"]').fill('Studio One');
  await page.locator('[data-f="profile-del-ok"]').click();
  await expect(page.getByText('PC에 연결하지 못했어요', { exact: true })).toBeVisible();
  await expect(page.locator('.keys')).toHaveCount(0);
  await page.getByRole('button', { name: '다시 연결' }).click();
  await page.getByRole('button', { name: /편집 모드/ }).click(); // 처음부터 다시 읽으면 사용 모드로 돌아온다
  await expect(triggerName(page)).toHaveText('Second');
  expect(calls(d, /^GET \/api\/v1\/profiles$/).length).toBeGreaterThan(1);
});

const STUDIO_PRESET_DEVICES = [
  { device: 'phone', viewport: { width: 390, height: 844 }, hasTouch: true, vendorParts: 3, compFolder: 'Comp (2/2)', slots: 24 },
  { device: 'tablet', viewport: { width: 820, height: 1180 }, hasTouch: true, vendorParts: 2, compFolder: 'Comp', slots: 32 },
  { device: 'desktop', viewport: { width: 1440, height: 900 }, hasTouch: false, vendorParts: 2, compFolder: 'Comp', slots: 32 },
];

for (const { device, viewport, hasTouch, vendorParts, compFolder, slots } of STUDIO_PRESET_DEVICES) {
  test.describe(`Studio One 프리셋 / ${device}`, () => {
    test.use({ viewport, hasTouch });

    test('E2-T7 실제 서버에서 생성·마지막 버튼 실행·내보내기·불러오기', async ({ page }, testInfo) => {
      const { createAgent } = require('../../app/server');
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-e2b-e2e-'));
      const mappingPath = path.join(tmp, 'mapping.json');
      const examples = [
        { preset: 'studio-one-by-vendor', folder: `Universal Audio (UADx) (${vendorParts}/${vendorParts})`,
          cid: '{ABCDEF01-9182-FAEB-5541-447855334439}', name: 'UADx Waterfall Rotary Speaker', key: 'F19' },
        { preset: 'studio-one-by-category', folder: compFolder,
          cid: '{ABCDEF01-9182-FAEB-5541-447855334259}', name: 'UADx SSL G Bus Compressor', key: 'F20' },
      ];
      fs.writeFileSync(mappingPath, JSON.stringify(examples.map(({ cid, name, key }) => ({ cid, name, key }))));
      const pressed = [];
      const agent = createAgent({
        dataDir: tmp, mappingPath, dryRun: true, platform: 'darwin',
        log: { log: (marker, key) => { if (marker === '[DRY_RUN]') pressed.push(key); }, warn() {}, error() {} },
      });
      await new Promise((resolve) => agent.server.listen(0, '127.0.0.1', resolve));
      try {
        await page.goto(`http://127.0.0.1:${agent.server.address().port}/`);
        await page.locator('#code').fill(agent.issueStartupCode().code);
        await page.getByRole('button', { name: '연결' }).click();
        const edit = () => page.getByRole('button', { name: /편집 모드/ }).click();
        const use = () => page.getByRole('button', { name: /사용 모드/ }).click();
        await edit();
        const profileId = () => page.evaluate(() => localStorage.getItem('sds.profileId'));
        const profileFile = async () => path.join(tmp, 'profiles', `${await profileId()}.json`);
        const initialFile = await profileFile();
        const initialBytes = fs.readFileSync(initialFile);
        const keys = page.locator('.keys [data-act="key"]');

        const scenarios = [{ preset: 'studio-one-default' }, ...examples];
        for (const { preset, folder, name, key } of scenarios) {
          await openMenu(page);
          await menuItem(page, 'profile-new').click();
          await expect(page.locator('.preset-item')).toContainText([
            'Studio One — 제조사별', 'Studio One — 분류별', 'Studio One', 'VS Code',
          ]);
          await page.locator(`[data-f="preset:${preset}"]`).click();
          await page.locator('[data-f="pname"]').fill(preset);
          await page.locator('[data-f="pcreate-ok"]').click();
          await expect(triggerName(page)).toHaveText(preset);
          await use();
          await expect(page.locator('.keys .key')).toHaveCount(slots);
          if (folder) {
            await keys.filter({ hasText: folder }).click();
            await expect(page.locator('.folder-title')).toHaveText(folder);
            await expect(keys.last().locator('strong')).toHaveText(name);
            await expect(keys.first()).toContainText('연결 안 됨');
            await page.screenshot({ path: testInfo.outputPath(`${preset}.png`) });
            const request = page.waitForResponse((response) => response.url().endsWith('/api/v1/press'));
            await keys.last().click();
            const response = await request;
            expect(response.ok()).toBe(true);
            expect(response.request().postDataJSON().device).toBe(device);
            expect(pressed.at(-1)).toBe(key);
            await page.getByRole('button', { name: '페이지로 돌아가기' }).click();
          } else {
            await expect(keys).toHaveCount(0);
          }
          await edit();
        }
        expect(pressed).toEqual(['F19', 'F20']);

        await page.locator('[data-f="menu-btn"]').click();
        await page.getByRole('menuitem', { name: '페이지 이름 변경' }).click();
        await page.locator('[data-f="name"]').fill('편집한 페이지');
        await dialog(page).getByRole('button', { name: '이름 변경' }).click();
        await expect(dialog(page)).toHaveCount(0);

        await openMenu(page);
        await menuItem(page, 'profile-io').click();
        await page.locator('[data-f="tab-export"]').click();
        const [download] = await Promise.all([page.waitForEvent('download'), page.locator('[data-f="profile-export"]').click()]);
        const exported = fs.readFileSync(await download.path());
        const exportedLayout = JSON.parse(exported).profile.layouts[device];
        expect(exportedLayout.pages[0].name).toBe('편집한 페이지');
        expect(exportedLayout.folders).toHaveLength(device === 'phone' ? 11 : 10);
        const source = await profileFile();
        const sourceBytes = fs.readFileSync(source);
        await page.locator('[data-f="tab-import"]').click();
        await page.locator('[data-f="import-file"]').setInputFiles(asFile(exported.toString('utf8')));
        await page.locator('[data-f="pname"]').fill('새 사본');
        await page.locator('[data-f="pimport-ok"]').click();
        await expect(triggerName(page)).toHaveText('새 사본');
        const copied = await profileFile();
        expect(copied).not.toBe(source);
        expect(JSON.parse(fs.readFileSync(copied)).layouts[device]).toEqual({ ...exportedLayout, revision: 1 });
        expect(fs.readFileSync(source)).toEqual(sourceBytes);
        expect(fs.readFileSync(initialFile)).toEqual(initialBytes);
      } finally {
        agent.server.close();
        agent.server.closeAllConnections();
        fs.rmSync(tmp, { recursive: true, force: true });
      }
    });
  });
}

for (const { device, viewport, hasTouch, slots } of STUDIO_PRESET_DEVICES) {
  test.describe(`VS Code 프리셋 / ${device}`, () => {
    test.use({ viewport, hasTouch });

    test('E2-T7 실제 서버에서 단축키 페이지의 마지막 버튼 실행', async ({ page }, testInfo) => {
      const { createAgent } = require('../../app/server');
      const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sds-e2c-e2e-'));
      const pressed = [];
      const agent = createAgent({
        dataDir, dryRun: true, platform: 'darwin',
        log: { log: (marker, key) => { if (marker === '[DRY_RUN]') pressed.push(key); }, error() {} },
      });
      await new Promise((resolve) => agent.server.listen(0, '127.0.0.1', resolve));
      try {
        await page.goto(`http://127.0.0.1:${agent.server.address().port}/`);
        await page.locator('#code').fill(agent.issueStartupCode().code);
        await page.getByRole('button', { name: '연결' }).click();
        await page.getByRole('button', { name: /편집 모드/ }).click();
        await openMenu(page);
        await menuItem(page, 'profile-new').click();
        await page.locator('[data-f="preset:vscode-dev"]').click();
        await page.locator('[data-f="pcreate-ok"]').click();
        await expect(triggerName(page)).toHaveText('VS Code');
        await page.getByRole('button', { name: /사용 모드/ }).click();
        await expect(page.locator('.keys [data-act="key"] strong')).toHaveText([
          '최신화', 'config 저장', 'PR 리뷰 (Codex)', 'PR 리뷰 (Claude)', 'PR 리뷰 (Gemini)',
        ]);
        await page.getByRole('button', { name: '단축키', exact: true }).click();

        await expect(page.locator('.keys .key')).toHaveCount(slots);
        const keys = page.locator('.keys [data-act="key"]');
        await expect(keys).toHaveCount(12);
        await expect(keys.last()).toContainText('탭 닫기');
        await page.screenshot({ path: testInfo.outputPath('vscode-shortcuts.png') });
        const requested = page.waitForResponse((response) => response.url().endsWith('/api/v1/press'));
        await keys.last().click();
        const response = await requested;
        expect(response.ok()).toBe(true);
        expect(response.request().postDataJSON().device).toBe(device);
        expect(pressed).toEqual(['Command+W']);
      } finally {
        await new Promise((resolve) => agent.server.close(resolve));
        fs.rmSync(dataDir, { recursive: true, force: true });
      }
    });
  });
}
