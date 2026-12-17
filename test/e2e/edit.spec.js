// 편집 모드 동작 시험 (V1-D1b 명세 §11 AC8~AC15 + 자리 바꾸기·페이지·설정). 가짜 API는 support/deck-mock.js
'use strict';
const { test, expect } = require('@playwright/test');
const { mockApp } = require('./support/mock-app');
const { deckRoutes, profileOf, PID, uuidN } = require('./support/deck-mock');

async function open(page, o = {}) {
  const d = deckRoutes(o);
  await mockApp(page, { auth: 'user', routes: d.routes });
  await page.goto('/');
  await page.getByRole('button', { name: /편집 모드/ }).click();
  await expect(page.locator('.palette')).toBeVisible();
  return d;
}
const puts = (d) => d.calls.filter((c) => c.method === 'PUT');
const cell = (page, i) => page.locator(`[data-act="cell"][data-i="${i}"]`);
const status = (page) => page.locator('.save-status');
const putReply = (fn) => ({ reply: ({ method, path, n, body }) => (method === 'PUT' ? fn(n, body) : undefined) });
// 프로파일 통합 메뉴(V1-D3)로 전환한다
const pickProfile = async (page, id) => { await page.locator('[data-f="profile"]').click(); await page.locator(`[data-act="profile-switch"][data-id="${id}"]`).click(); };
const conflict = { status: 409, body: { ok: false, error: '다른 곳에서 먼저 바뀌었어요. 다시 불러오세요.', code: 'LAYOUT_CONFLICT', revision: 7 } };

// 페이지 1은 b1~b7(0~6번 칸). 10번 칸은 비어 있다.
test('AC8 빈 칸 → 명령 실행: 누름 2회, PUT 1회(500ms 묶음), 저장됨, 버튼 이름 칸에 초점', async ({ page }) => {
  const d = await open(page);
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await expect(page.locator('[data-f="label"]')).toBeFocused();
  await page.locator('[data-f="label"]').fill('내 키');
  await expect(status(page)).toContainText('저장됨');
  expect(puts(d)).toHaveLength(1);
  const p = puts(d)[0];
  expect(p.path).toBe(`/api/v1/profiles/${PID}/layouts/desktop`);
  expect(p.body.baseRevision).toBe(3);
  expect(p.body.layout.revision).toBeUndefined();
  const b = p.body.layout.pages[0].slots[10];
  expect(b).toMatchObject({ label: '내 키', action: { type: 'command', cid: 'transport.play', repoId: null } });
  expect(b.id).toMatch(/^b[A-Za-z0-9]{10}$/);
  await expect(cell(page, 10).locator('strong')).toHaveText('내 키');
});

test('배치: 동작을 먼저 누르고 칸을 눌러도 같은 결과다', async ({ page }) => {
  const d = await open(page);
  await page.getByRole('button', { name: '명령 실행' }).click();
  await expect(page.locator('.instruction')).toHaveText('넣을 칸을 고르세요.');
  await cell(page, 11).click();
  await expect(status(page)).toContainText('저장됨');
  expect(puts(d)[0].body.layout.pages[0].slots[11].action.cid).toBe('transport.play');
});

test('AC9 저장 응답을 붙잡은 채 편집 2회: 첫 응답 뒤 PUT 1회 더, 둘째 baseRevision은 첫 응답 revision', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  await page.clock.install();
  const d = await open(page, putReply((n) => (n === 1 ? { gate, body: { ok: true, revision: 4 } } : undefined)));
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await page.clock.runFor(600); // 묶음 시간(500ms)이 지나 첫 PUT이 나간다
  await expect.poll(() => puts(d).length).toBe(1);
  await page.locator('[data-f="label"]').fill('a');
  await page.locator('[data-f="label"]').fill('ab');
  await page.clock.runFor(800); // 묶음 시간이 또 지나도 응답 전에는 보내지 않는다
  expect(puts(d)).toHaveLength(1);
  release();
  await expect.poll(() => puts(d).length).toBe(2);
  expect(puts(d)[1].body.baseRevision).toBe(4);
  expect(puts(d)[1].body.layout.pages[0].slots[10].label).toBe('ab');
  await expect(status(page)).toContainText('저장됨');
});

test('AC10 PUT 409 → 최신 배치 불러오기: 서버 배치를 보이고 내 편집은 버린다', async ({ page }) => {
  await page.clock.install();
  const d = await open(page, putReply(() => conflict));
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await expect(status(page)).toContainText('다른 화면에서 먼저 저장했어요.');
  await page.locator('[data-f="label"]').fill('더'); // 새 편집은 막지 않고 저장만 멈춘다
  await page.clock.runFor(800);
  expect(puts(d)).toHaveLength(1);
  const before = d.calls.filter((c) => c.path === `/api/v1/profiles/${PID}`).length;
  await page.getByRole('button', { name: '최신 배치 불러오기' }).click();
  await expect.poll(() => d.calls.filter((c) => c.path === `/api/v1/profiles/${PID}`).length).toBe(before + 1);
  await expect(cell(page, 10)).toHaveAttribute('aria-label', '11번 빈 칸');
  await expect(status(page)).toHaveText('');
});

test('AC10 PUT 409 → 내 편집 다시 적용: 409의 revision으로 내 배치 전체를 저장', async ({ page }) => {
  const d = await open(page, putReply((n) => (n === 1 ? conflict : undefined)));
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await page.getByRole('button', { name: '내 편집 다시 적용' }).click();
  await expect(status(page)).toContainText('저장됨');
  expect(puts(d)).toHaveLength(2);
  expect(puts(d)[1].body.baseRevision).toBe(7);
  expect(puts(d)[1].body.layout.pages[0].slots[10].action.cid).toBe('transport.play');
});

test('관문: 충돌 배치 재조회 중 추가한 편집은 늦은 응답이 지우지 않는다', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const profilePath = `/api/v1/profiles/${PID}`;
  const d = await open(page, {
    reply: ({ method, path, n }) => {
      if (method === 'PUT') return conflict;
      if (method === 'GET' && path === profilePath && n === 2) return { gate, body: { ok: true, profile: profileOf() } };
    },
  });
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await page.getByRole('button', { name: '최신 배치 불러오기' }).click();
  await expect.poll(() => d.calls.filter((c) => c.path === profilePath).length).toBe(2);
  await page.locator('[data-f="label"]').fill('응답 대기 중 새 편집');
  const late = page.waitForResponse((r) => r.url().endsWith(profilePath));
  release();
  await late;
  await expect(page.locator('.instruction')).toContainText('새 편집');
  await expect(cell(page, 10).locator('strong')).toHaveText('응답 대기 중 새 편집');
  await expect(page.getByRole('button', { name: '내 편집 다시 적용' })).toBeVisible();
});

test('AC11 PUT 500 → 다시 저장: 편집값 유지, 재요청 1회', async ({ page }) => {
  const d = await open(page, putReply((n) => (n === 1 ? { status: 500, body: { ok: false, error: '서버 문장', code: 'INTERNAL' } } : undefined)));
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await expect(status(page)).toContainText('저장에 실패했어요. 편집 내용은 남아 있어요.');
  await expect(status(page)).toContainText('서버 문장');
  await expect(cell(page, 10).locator('strong')).toHaveText('재생 / 정지');
  expect(puts(d)).toHaveLength(1);
  await status(page).getByRole('button', { name: '다시 저장' }).click();
  await expect(status(page)).toContainText('저장됨');
  expect(puts(d)).toHaveLength(2);
  expect(puts(d)[1].body.baseRevision).toBe(3);
});

test('AC12 비우기 → 되돌리기: 원래 버튼이 돌아오고 저장된다', async ({ page }) => {
  const d = await open(page);
  await cell(page, 0).click();
  await page.getByRole('button', { name: '비우기' }).click();
  await expect(page.locator('.undo')).toContainText('비웠어요');
  await expect(cell(page, 0)).toHaveAttribute('aria-label', '1번 빈 칸');
  await page.getByRole('button', { name: '되돌리기' }).click();
  await expect(cell(page, 0).locator('strong')).toHaveText('재생 / 정지');
  await expect(page.locator('.undo')).toHaveCount(0);
  await expect(status(page)).toContainText('저장됨');
  const last = puts(d).at(-1).body.layout.pages[0].slots[0];
  expect(last.id).toBe('b1');
});

test('비우기 알림은 다음 편집·페이지 전환 때 사라진다', async ({ page }) => {
  await open(page);
  await cell(page, 0).click();
  await page.getByRole('button', { name: '비우기' }).click();
  await expect(page.locator('.undo')).toBeVisible();
  await page.getByRole('button', { name: '2페이지' }).click();
  await expect(page.locator('.undo')).toHaveCount(0);
});

test('AC13 저장 실패 중 접기·프로파일 전환은 되지 않고 실패 줄이 남는다', async ({ page }) => {
  const second = uuidN(2);
  const d = await open(page, { ...putReply(() => ({ status: 500, body: { ok: false, error: '서버 문장', code: 'INTERNAL' } })), profiles: [{ id: PID, name: 'Studio One', adapter: 'studio-one' }, { id: second, name: 'Second', adapter: 'studio-one' }] });
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await expect(status(page)).toContainText('저장에 실패했어요');
  await page.getByRole('button', { name: /사용 모드/ }).click();
  await expect(page.locator('.palette')).toBeVisible();
  await expect(status(page)).toContainText('저장에 실패했어요');
  await pickProfile(page, second);
  await expect(page.locator('[data-f="profile"] .profile-trigger-name')).toHaveText('Studio One');
  expect(d.calls.some((c) => c.path === `/api/v1/profiles/${second}`)).toBe(false);
});

const withFolders = () => {
  const p = profileOf({ pages: 2 });
  p.layouts.desktop.folders = [{ id: 'f1', name: '믹싱', slots: [
    { id: 'fb1', label: 't', action: { type: 'timer', seconds: 60 } },
    { id: 'fb2', label: '', action: { type: 'page', pageId: 'p1' } },
    { id: 'fb3', label: '', action: { type: 'page', pageId: 'p2' } },
    { id: 'fb4', label: '', action: { type: 'brightness', level: 50 } },
  ] }];
  return p;
};

test('AC14 폴더·D2 동작이 있는 배치를 편집해도 PUT 본문에서 그대로 보존된다', async ({ page }) => {
  const prof = withFolders();
  const d = await open(page, { profile: prof });
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await expect(status(page)).toContainText('저장됨');
  const sent = puts(d)[0].body.layout;
  expect(sent.folders).toEqual(prof.layouts.desktop.folders);
  expect(sent.pages[0].slots.slice(0, 7)).toEqual(prof.layouts.desktop.pages[0].slots.slice(0, 7)); // 타이머·폴더·웹사이트 등
});

test('AC14 페이지 삭제는 그 페이지를 가리키는 page 동작만 비운다', async ({ page }) => {
  const d = await open(page, { profile: withFolders() });
  await page.getByRole('button', { name: '2페이지' }).click();
  await page.getByRole('button', { name: '페이지 메뉴' }).click();
  await page.getByRole('menuitem', { name: '페이지 삭제' }).click();
  await expect(page.getByRole('dialog')).toContainText('이 페이지를 가리키는 버튼 1개도 비웁니다');
  await page.getByRole('button', { name: '페이지 삭제', exact: true }).click();
  await expect(status(page)).toContainText('저장됨');
  const f = puts(d)[0].body.layout.folders[0].slots;
  expect(f.map((b) => b && b.id)).toEqual(['fb1', 'fb2', null, 'fb4']);
  expect(puts(d)[0].body.layout.pages.map((p) => p.id)).toEqual(['p1']);
});

test('AC15 회사별 자동 배치: 폴더 안 page 버튼 정리 문구, 새 페이지, 가리키던 page 동작만 비움', async ({ page }) => {
  const d = await open(page, { profile: withFolders() });
  await page.getByRole('button', { name: '페이지 메뉴' }).click();
  await page.getByRole('menuitem', { name: '회사별 자동 배치' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('이 기기 배치의 페이지 2개');
  await expect(dialog).toContainText('1개 폴더의 페이지 이동 버튼도 비웁니다.');
  await dialog.getByRole('button', { name: '자동 배치' }).click();
  await expect(status(page)).toContainText('저장됨');
  const sent = puts(d)[0].body.layout;
  expect(sent.pages.map((p) => p.name)).toEqual(['기타']);
  expect(sent.pages[0].slots.map((b) => b.action.cid)).toEqual(['transport.play', 'transport.record']);
  expect(sent.folders[0].slots.map((b) => b && b.id)).toEqual(['fb1', null, null, 'fb4']);
  const ids = new Set(sent.pages.map((p) => p.id));
  for (const b of sent.folders[0].slots) if (b && b.action.type === 'page') expect(ids.has(b.action.pageId)).toBe(true);
  await expect(page.locator('.pages [aria-current="page"]')).toHaveAttribute('aria-label', '기타');
});

test('자리 바꾸기(누름 3회): 맞바꾸고, 빈 칸이면 이동한다', async ({ page }) => {
  const d = await open(page);
  await cell(page, 0).click();
  await page.getByRole('button', { name: '자리 바꾸기' }).click();
  await expect(page.locator('.instruction')).toHaveText('옮길 자리를 고르세요.');
  await cell(page, 1).click();
  await expect(status(page)).toContainText('저장됨');
  let slots = puts(d).at(-1).body.layout.pages[0].slots;
  expect([slots[0].id, slots[1].id]).toEqual(['b2', 'b1']);
  await page.getByRole('button', { name: '자리 바꾸기' }).click(); // 선택은 옮겨진 칸(1번)
  await cell(page, 12).click();
  await expect.poll(() => puts(d).length).toBe(2);
  slots = puts(d).at(-1).body.layout.pages[0].slots;
  expect(slots[1]).toBeNull();
  expect(slots[12].id).toBe('b1');
});

test('페이지 추가·이름 변경', async ({ page }) => {
  const d = await open(page);
  await page.getByRole('button', { name: '페이지 추가' }).click();
  await expect(page.locator('.pages [aria-current="page"]')).toHaveAttribute('aria-label', '페이지 4');
  await page.getByRole('button', { name: '페이지 메뉴' }).click();
  await page.getByRole('menuitem', { name: '페이지 이름 변경' }).click();
  await page.locator('[data-f="name"]').fill('   ');
  await page.getByRole('button', { name: '이름 변경' }).click();
  await expect(page.getByRole('dialog')).toContainText('1~40자');
  await page.locator('[data-f="name"]').fill('내 페이지');
  await page.getByRole('button', { name: '이름 변경' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(status(page)).toContainText('저장됨');
  const sent = puts(d).at(-1).body.layout.pages;
  expect(sent).toHaveLength(4);
  expect(sent[3].name).toBe('내 페이지');
  expect(sent[3].id).toMatch(/^p[A-Za-z0-9]{10}$/);
});

test('마지막 페이지는 지울 수 없고 이유를 보인다', async ({ page }) => {
  await open(page, { profile: profileOf({ pages: 1 }) });
  await page.getByRole('button', { name: '페이지 메뉴' }).click();
  await page.getByRole('menuitem', { name: '페이지 삭제' }).click();
  await expect(page.getByRole('dialog')).toContainText('마지막 페이지는 지울 수 없어요.');
  await expect(page.getByRole('button', { name: '페이지 삭제', exact: true })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: '페이지 메뉴' })).toBeFocused();
});

test('설정: 격자 크기 적용, 연결된 기기 해제, 새 연결 코드', async ({ page }) => {
  const d = await open(page);
  await page.getByRole('button', { name: '설정' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Mac (이 기기)');
  await dialog.getByRole('button', { name: '새 연결 코드' }).click();
  await expect(dialog).toContainText('482913');
  await dialog.getByRole('button', { name: 'iPad 연결 해제' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '해제', exact: true }).click();
  await expect(page.getByRole('dialog')).toContainText('Mac (이 기기)');
  expect(d.calls.some((c) => c.method === 'DELETE' && c.path === `/api/v1/devices/${uuidN(8)}`)).toBe(true);
  await dialog.getByLabel('열').fill('11');
  await dialog.getByRole('button', { name: '격자 크기 적용' }).click();
  await expect(dialog).toContainText('2~10 사이');
  await dialog.getByLabel('열').fill('6');
  await dialog.getByLabel('행').fill('3');
  await dialog.getByRole('button', { name: '격자 크기 적용' }).click();
  await expect(status(page)).toContainText('저장됨');
  const sent = puts(d).at(-1).body.layout;
  expect([sent.cols, sent.rows]).toEqual([6, 3]);
  expect(sent.pages[0].slots).toHaveLength(profileOf().layouts.desktop.pages[0].slots.length); // 칸을 지우지 않는다
  await expect(page.locator('.keys')).toHaveCSS('grid-template-columns', /^(\S+ ){5}\S+$/);
});

test('지금 기기를 해제하면 연결 전 화면으로 간다', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '설정' }).click();
  await page.getByRole('button', { name: 'Mac 연결 해제' }).click();
  await expect(page.getByRole('dialog')).toContainText('이 기기 연결이 끊깁니다.');
  await page.getByRole('dialog').getByRole('button', { name: '닫기' }).click(); // 닫으면 설정 창으로
  await expect(page.getByRole('dialog')).toContainText('연결된 기기');
  await expect(page.getByRole('button', { name: 'Mac 연결 해제' })).toBeFocused();
  await page.getByRole('button', { name: 'Mac 연결 해제' }).click();
  await page.getByRole('dialog').getByRole('button', { name: '해제', exact: true }).click();
  await expect(page.locator('#code')).toBeVisible();
});

test('프로파일 전환: 저장 뒤 다른 프로파일의 배치·명령을 불러온다', async ({ page }) => {
  const second = uuidN(2);
  const other = { ...profileOf({ name: 'Second', pages: 1 }), id: second };
  const d = await open(page, {
    profiles: [{ id: PID, name: 'Studio One', adapter: 'studio-one' }, { id: second, name: 'Second', adapter: 'studio-one' }],
    reply: ({ method, path }) => (method === 'GET' && path === `/api/v1/profiles/${second}` ? { body: { ok: true, profile: other } } : undefined),
  });
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await pickProfile(page, second);
  await expect(page.locator('.pages [data-act="page"]')).toHaveCount(1);
  expect(puts(d)).toHaveLength(1); // 전환 전에 남은 저장을 보냈다
  expect(await page.evaluate(() => localStorage.getItem('sds.profileId'))).toBe(second);
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await expect.poll(() => puts(d).length).toBe(2);
  expect(puts(d)[1].path).toBe(`/api/v1/profiles/${second}/layouts/desktop`);
});

test('편집할 기기 전환은 그 기기 배치를 보이고, 접으면 이 기기로 돌아온다', async ({ page }) => {
  const prof = profileOf();
  prof.layouts.phone.pages[0].slots = [{ id: 'ph1', label: '폰 키', action: { type: 'command', cid: 'transport.play', repoId: null } }];
  await open(page, { profile: prof });
  await page.getByLabel('편집할 기기').selectOption('phone');
  await expect(cell(page, 0).locator('strong')).toHaveText('폰 키');
  await expect(page.locator('.keys .key')).toHaveCount(24);
  await page.getByRole('button', { name: /사용 모드/ }).click();
  await expect(page.locator('[data-act="key"]').first().locator('strong')).toHaveText('재생 / 정지');
});

const gitCmds = [
  { cid: 'vscode.sync-remote', adapter: 'vscode', name: '원격 기준으로 최신화', vendor: '', format: '', available: true, needsConfirm: false, needsRepo: true },
  { cid: 'vscode.save-config', adapter: 'vscode', name: 'config 변경 원격 저장', vendor: '', format: '', available: true, needsConfirm: true, needsRepo: false },
];
test('Q3 저장소가 필요한 명령에만 저장소 칸이 나온다', async ({ page }) => {
  const prof = profileOf({ adapter: 'vscode', name: 'VS Code', pages: 1 });
  prof.layouts.desktop.pages[0].slots = [{ id: 'g1', label: '', action: { type: 'command', cid: 'vscode.sync-remote', repoId: null } }];
  const d = await open(page, { profile: prof, commands: gitCmds });
  await cell(page, 0).click();
  await expect(page.locator('[data-f="repo"]')).toBeVisible();
  await page.locator('[data-f="repo"]').selectOption('config');
  await expect(status(page)).toContainText('저장됨');
  expect(puts(d)[0].body.layout.pages[0].slots[0].action).toEqual({ type: 'command', cid: 'vscode.sync-remote', repoId: 'config' });
  await page.locator('[data-f="cid"]').selectOption('vscode.save-config');
  await expect(page.locator('[data-f="repo"]')).toHaveCount(0);
  await expect.poll(() => puts(d).length).toBe(2);
  expect(puts(d)[1].body.layout.pages[0].slots[0].action).toEqual({ type: 'command', cid: 'vscode.save-config', repoId: null });
});

test('사용 불가 명령은 선택 상자에서 표시되고, 명령이 아닌 동작에는 명령 선택 상자가 없다', async ({ page }) => {
  await open(page);
  await cell(page, 2).click(); // mixer.open (available:false)
  await expect(page.locator('[data-f="cid"] option:checked')).toHaveText('믹서 열기 (이 PC에서 사용 불가)');
  await cell(page, 4).click(); // 타이머(V1-D2에서 설정 폼이 생겼다)
  await expect(page.locator('.settings')).toContainText('시간(초)');
  await expect(page.locator('[data-f="cid"]')).toHaveCount(0);
  await expect(page.locator('[data-f="label"]')).toBeVisible();
});

test('편집 모드에서는 키를 실행하지 않고, 사용 모드로 접으면 저장된 배치로 실행한다', async ({ page }) => {
  const d = await open(page);
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await page.getByRole('button', { name: /사용 모드/ }).click();
  await expect(page.locator('.palette')).toHaveCount(0);
  expect(puts(d)).toHaveLength(1); // 접기 전에 즉시 저장했다
  await page.locator('[data-act="key"]').nth(7).click({ force: true });
  await expect.poll(() => d.calls.some((c) => c.path === '/api/v1/press')).toBe(true); // 클릭 직후 요청이 기록되기를 기다린다(기존 경합)
  const press = d.calls.find((c) => c.path === '/api/v1/press');
  expect(press.body.revision).toBe(4);
});

// PR 11 리뷰 반영 (Codex P2 3건)
test('리뷰1 프로파일 전환 요청이 느린 사이 생긴 편집은 잃지 않는다(전환 취소 후 저장)', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const second = uuidN(2);
  const other = { ...profileOf({ name: 'Second', pages: 1 }), id: second };
  const d = await open(page, {
    profiles: [{ id: PID, name: 'Studio One', adapter: 'studio-one' }, { id: second, name: 'Second', adapter: 'studio-one' }],
    reply: ({ method, path }) => (method === 'GET' && path === `/api/v1/profiles/${second}` ? { gate, body: { ok: true, profile: other } } : undefined),
  });
  await pickProfile(page, second);
  await cell(page, 10).click(); // 전환 응답을 기다리는 동안 편집
  await page.getByRole('button', { name: '명령 실행' }).click();
  release();
  await expect(page.locator('.instruction, .hint, [role="status"]').filter({ hasText: '전환을 취소' }).first()).toBeVisible();
  await expect(status(page)).toContainText('저장됨');
  expect(puts(d).at(-1).path).toBe(`/api/v1/profiles/${PID}/layouts/desktop`);
  expect(puts(d).at(-1).body.layout.pages[0].slots[10]).toBeTruthy();
  expect(await page.evaluate(() => localStorage.getItem('sds.profileId'))).not.toBe(second);
});

test('리뷰2 편집 중 늦게 온 배치 다시 읽기는 저장 전 편집을 덮지 않는다', async ({ page }) => {
  const d = await open(page);
  await cell(page, 0).click();
  await page.locator('[data-f="label"]').fill('바뀐 이름');
  const before = d.calls.filter((c) => c.method === 'GET' && c.path === `/api/v1/profiles/${PID}`).length;
  await page.evaluate(() => reloadLayout());
  expect(d.calls.filter((c) => c.method === 'GET' && c.path === `/api/v1/profiles/${PID}`).length).toBe(before);
  await expect(status(page)).toContainText('저장됨');
  expect(puts(d).at(-1).body.layout.pages[0].slots[0].label).toBe('바뀐 이름');
});

test('리뷰3 페이지 이름 입력 중 배경 렌더가 일어나도 입력한 이름이 남는다', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: '페이지 메뉴' }).click();
  await page.getByRole('menuitem', { name: '페이지 이름 변경' }).click();
  await page.locator('[data-f="name"]').fill('쓰는 중');
  await page.evaluate(() => render());
  await expect(page.locator('[data-f="name"]')).toHaveValue('쓰는 중');
});

// ---------- V1-E3c: 동작 아래 설정(a-A)·편집 덮개·상태 띠(b-A) ----------
const pressCalls = (d) => d.calls.filter((c) => c.path === '/api/v1/press');

test('V1-E3 C1 배치된 명령 칸을 고르면 설정이 `명령 실행` 버튼 바로 다음 형제로 열린다', async ({ page }) => {
  await open(page);
  await cell(page, 0).click();
  await expect(page.locator('[data-f="arm:command"] + .settings')).toBeVisible();
  await expect(page.locator('.settings')).toHaveCount(1);
  await expect(page.locator('[data-f="arm:command"]')).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('[data-f="arm:timer"]')).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('.sel-note')).toHaveCount(0); // 설정이 열려 있으면 선택 안내 줄은 없다
  await expect(page.getByRole('heading', { name: '버튼 설정' })).toHaveCount(0);
});

test('V1-E3 C2 접힌 기기 그룹의 타이머 칸을 고르면 그룹이 펼쳐지고 설정이 화면 안에 보인다', async ({ page }) => {
  await open(page);
  await expect(page.locator('details[data-group="device"]')).not.toHaveAttribute('open', '');
  await cell(page, 4).click();
  await expect(page.locator('details[data-group="device"]')).toHaveAttribute('open', '');
  await expect(page.locator('[data-f="arm:timer"] + .settings')).toBeInViewport();
  await expect(page.locator('.settings')).toContainText('시간(초)');
  // 직접 접은 그룹은 다음 선택 전까지 다시 펼치지 않는다(자동 저장 줄 갱신으로도)
  await page.locator('[data-f="label"]').fill('t');
  await page.locator('details[data-group="device"] summary').click();
  await expect(page.locator('details[data-group="device"]')).not.toHaveAttribute('open', '');
  await expect(status(page)).toContainText('저장됨');
  await expect(page.locator('details[data-group="device"]')).not.toHaveAttribute('open', '');
});

test('V1-E3 C3 다른 동작을 들면 안내만 보이고, 같은 동작을 다시 누르면 원래 설정으로 돌아온다(배치 불변)', async ({ page }) => {
  const d = await open(page);
  await cell(page, 0).click();
  await page.locator('[data-f="arm:website"]').click();
  await expect(page.locator('.settings')).toHaveCount(1);
  await expect(page.locator('[data-f="arm:website"] + .settings')).toHaveText('넣을 칸을 고르세요.');
  await expect(page.locator('[data-f="label"]')).toHaveCount(0);
  await expect(page.locator('.save-status')).toHaveCount(1); // 저장 줄은 사이드바 맨 아래 하나
  await page.locator('[data-f="arm:website"]').click();
  await expect(page.locator('[data-f="arm:command"] + .settings [data-f="label"]')).toBeVisible();
  await expect(page.locator('.settings')).toHaveCount(1);
  expect(puts(d)).toHaveLength(0);
});

test('V1-E3 C4 저장 실패는 열린 설정 안에 보이고 `.save-status`는 하나뿐이다', async ({ page }) => {
  await open(page, putReply(() => ({ status: 500, body: { ok: false, error: '디스크가 가득 찼어요.' } })));
  await cell(page, 0).click();
  await page.locator('[data-f="label"]').fill('x');
  await expect(page.locator('.settings .save-status')).toContainText('저장에 실패했어요');
  await expect(page.locator('.settings').getByRole('button', { name: '다시 저장' })).toBeVisible();
  await expect(page.locator('.save-status')).toHaveCount(1);
});

test('V1-E3 C5 덮개는 누름을 막지 않는다: 덮인 칸 선택·자리 바꾸기가 1회 누름으로 되고 키는 실행되지 않는다', async ({ page }) => {
  const d = await open(page);
  await cell(page, 0).click();
  await expect(cell(page, 1)).not.toHaveAttribute('aria-pressed', 'true');
  const veil = await page.locator('.surface').evaluate((el) => { const c = getComputedStyle(el, '::before'); return { bg: c.backgroundColor, pe: c.pointerEvents }; });
  expect(veil).toEqual({ bg: 'rgba(29, 29, 31, 0.16)', pe: 'none' });
  await cell(page, 1).click(); // 덮인 칸을 한 번 눌러 선택
  await expect(cell(page, 1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: '자리 바꾸기' }).click();
  await cell(page, 10).click(); // 덮인 빈 칸으로 자리 바꾸기
  await expect.poll(() => puts(d).length).toBe(1);
  expect(puts(d)[0].body.layout.pages[0].slots[10].id).toBe('b2');
  expect(pressCalls(d)).toHaveLength(0);
});

test('V1-E3 C6 첫 줄 오른쪽 칸을 고른 채 페이지 `⋯` 메뉴를 열어도 항목이 칸에 가려지지 않고 눌린다', async ({ page }) => {
  await open(page);
  await cell(page, 3).click();
  await page.getByRole('button', { name: '페이지 메뉴' }).click();
  await page.getByRole('menuitem', { name: '페이지 이름 변경' }).click(); // 가려졌다면 클릭 대상 검사에서 실패한다
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('V1-E3 C7 편집에는 상태 띠와 덮개가 있고, 사용 모드로 접으면 사라지며 키가 실행된다', async ({ page }) => {
  const d = await open(page);
  await expect(page.locator('.instruction.band')).toHaveText('편집 중 — 칸을 눌러 설정 (실행 안 됨)');
  await cell(page, 10).click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  await expect(page.locator('.instruction.band')).toHaveText('편집 중 — 칸을 눌러 설정 (실행 안 됨)');
  await page.getByRole('button', { name: /사용 모드/ }).click();
  await expect(page.locator('.instruction')).toHaveCount(0);
  const content = await page.locator('.surface').evaluate((el) => getComputedStyle(el, '::before').content);
  expect(content).toBe('none');
  await page.locator('[data-act="key"][data-id="b1"]').click();
  await expect.poll(() => pressCalls(d).length).toBe(1);
});

test('V1-E3 리뷰: 열린 설정의 동작 그룹을 접어도 저장 실패·복구 버튼이 사이드바 아래에 보인다', async ({ page }) => {
  await open(page, putReply(() => ({ status: 500, body: { ok: false, error: '디스크가 가득 찼어요.' } })));
  await cell(page, 0).click();
  await page.locator('[data-f="label"]').fill('x');
  await expect(page.locator('.settings .save-status')).toContainText('저장에 실패했어요');
  await page.locator('.agroup[data-group="basic"] > summary').click();
  await expect(page.locator('.palette > .save-status')).toBeVisible();
  await expect(page.locator('.palette > .save-status')).toContainText('저장에 실패했어요');
  await expect(page.locator('.palette > .save-status').getByRole('button', { name: '다시 저장' })).toBeVisible();
  await expect(page.locator('.save-status')).toHaveCount(1);
});
