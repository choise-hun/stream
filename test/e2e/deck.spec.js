// 버튼판 동작 시험 (V1-D1a 명세 §11 AC2~AC7·AC16). 가짜 API는 support/deck-mock.js
'use strict';
const { test, expect } = require('@playwright/test');
const { mockApp } = require('./support/mock-app');
const { deckRoutes, profileOf, PID } = require('./support/deck-mock');

async function open(page, o) {
  const d = deckRoutes(o);
  await mockApp(page, { auth: 'user', routes: d.routes });
  await page.goto('/');
  return d;
}
const presses = (d) => d.calls.filter((c) => c.method === 'POST' && c.path === '/api/v1/press');
const key = (page, id) => page.locator(`[data-act="key"][data-id="${id}"]`);

test('AC2 연결 코드를 넣으면 새로고침 없이 사용 모드가 되고 pair.html을 요청하지 않는다', async ({ page }) => {
  const urls = [];
  page.on('request', (r) => urls.push(new URL(r.url()).pathname));
  const d = await open(page, { paired: false });
  await page.evaluate(() => { window.__same = true; });
  await page.locator('#code').fill('123456');
  await page.getByRole('button', { name: '연결', exact: true }).click();
  await expect(page.locator('.keys')).toBeVisible();
  expect(await page.evaluate(() => window.__same)).toBe(true);
  expect(urls).not.toContain('/pair.html');
  expect(d.calls.find((c) => c.path === '/api/v1/pair').body.code).toBe('123456');
  expect(page.url()).toMatch(/\/$/);
});

test('AC2 틀린 코드는 서버 문장을 보이고 입력값을 유지하며 초점은 입력란이다', async ({ page }) => {
  await open(page, { paired: false, reply: ({ path }) => (path === '/api/v1/pair' ? { status: 401, body: { ok: false, error: '연결 코드가 맞지 않아요', code: 'PAIR_DENIED' } } : undefined) });
  await page.locator('#code').fill('000000');
  await page.getByRole('button', { name: '연결', exact: true }).click();
  await expect(page.locator('#pair-message')).toHaveText('연결 코드가 맞지 않아요');
  await expect(page.locator('#code')).toHaveValue('000000');
  await expect(page.locator('#code')).toBeFocused();
});

test('AC3 늦은 응답 중 같은 키를 두 번 눌러도 요청은 1회, 1초 뒤 처리 중, 이후 실행됨', async ({ page }) => {
  const d = await open(page, { reply: ({ method, path }) => (method === 'POST' && path === '/api/v1/press' ? { delay: 2500 } : undefined) });
  const k = key(page, 'b1');
  await k.click({ force: true });
  await k.click({ force: true });
  await expect(k.locator('.key-state')).toHaveText('처리 중', { timeout: 2000 });
  await expect(k.locator('.key-state')).toHaveText('실행됨', { timeout: 4000 });
  expect(presses(d)).toHaveLength(1);
  const body = presses(d)[0].body;
  expect(Object.keys(body).sort()).toEqual(['buttonId', 'device', 'profileId', 'requestId', 'revision']);
  expect(body.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

const CODES = [
  [409, 'LAYOUT_CONFLICT', '배치를 다시 불러왔어요', '배치가 바뀌어 최신 배치를 불러왔어요. 다시 누르세요.'],
  [404, 'NOT_FOUND', '배치를 다시 불러왔어요', '배치가 바뀌어 최신 배치를 불러왔어요. 다시 누르세요.'],
  [409, 'COMMAND_UNAVAILABLE', '연결 안 됨', '서버문장'],
  [400, 'ADAPTER_MISMATCH', '연결 안 됨', '서버문장'],
  [409, 'ALREADY_RUNNING', '이미 실행 중', '서버문장'],
  [429, 'QUEUE_FULL', '잠시 뒤 다시', '서버문장'],
  [502, 'TARGET_NOT_FOREGROUND', '키를 보내지 않았어요', '서버문장'],
  [502, 'INPUT_FAILED', '입력 실패', '서버문장'],
  [502, 'STEP_FAILED', '2단계 실패', '서버문장', { failedStep: 2 }],
  [504, 'EXECUTION_TIMEOUT', '시간 초과', '서버문장'],
  [500, 'INTERNAL', '실행 실패', '서버문장'],
];
for (const [status, code, text, hint, extra] of CODES) {
  test(`AC4 ${status} ${code} → 키 문구·안내 줄`, async ({ page }) => {
    const d = await open(page, { reply: ({ method, path }) => (method === 'POST' && path === '/api/v1/press' ? { status, body: { ok: false, error: '서버문장', code, ...extra } } : undefined) });
    await key(page, 'b1').click({ force: true });
    await expect(key(page, 'b1').locator('.key-state')).toHaveText(text);
    await expect(page.locator('.instruction')).toHaveText(hint);
    if (code === 'LAYOUT_CONFLICT' || code === 'NOT_FOUND') {
      await expect.poll(() => d.calls.filter((c) => c.path.startsWith('/api/v1/profiles/')).length).toBeGreaterThan(1); // ③ 다시
      expect(presses(d)).toHaveLength(1); // 자동으로 다시 실행하지 않는다
    }
    if (code === 'COMMAND_UNAVAILABLE' || code === 'ADAPTER_MISMATCH') {
      await expect.poll(() => d.calls.filter((c) => c.path.startsWith('/api/v1/commands')).length).toBeGreaterThan(1); // ④ 다시
    }
  });
}

test('AC4 401 NOT_PAIRED는 연결 전 화면으로 간다', async ({ page }) => {
  await open(page, { reply: ({ method, path }) => (method === 'POST' && path === '/api/v1/press' ? { status: 401, body: { ok: false, error: 'x', code: 'NOT_PAIRED' } } : undefined) });
  await key(page, 'b1').click({ force: true });
  await expect(page.locator('#code')).toBeVisible();
});

test('관문: 사용 모드 배치 재조회 중 편집을 시작하면 응답이 새 편집을 덮지 않는다', async ({ page }) => {
  let release;
  const gate = new Promise((r) => { release = r; });
  const profilePath = `/api/v1/profiles/${PID}`;
  const d = await open(page, {
    reply: ({ method, path, n }) => {
      if (method === 'POST' && path === '/api/v1/press') return { status: 409, body: { ok: false, code: 'LAYOUT_CONFLICT' } };
      if (method === 'GET' && path === profilePath && n === 2) return { gate, body: { ok: true, profile: profileOf() } };
    },
  });
  await key(page, 'b1').click();
  await expect.poll(() => d.calls.filter((c) => c.path === profilePath).length).toBe(2);
  await page.getByRole('button', { name: /편집 모드/ }).click();
  const cell = page.locator('[data-act="cell"][data-i="10"]');
  await cell.click();
  await page.getByRole('button', { name: '명령 실행' }).click();
  const late = page.waitForResponse((r) => r.url().endsWith(profilePath));
  release();
  await late;
  await expect(page.locator('.save-status')).toHaveText('저장됨');
  await expect(cell.locator('strong')).toHaveText('재생 / 정지');
  expect(d.calls.find((c) => c.method === 'PUT').body.layout.pages[0].slots[10].action.cid).toBe('transport.play');
});

test('AC4 사용할 수 없는 키는 요청 없이 이유를 보인다', async ({ page }) => {
  const d = await open(page, {});
  await expect(key(page, 'b3').locator('.key-state')).toHaveText('연결 안 됨'); // available:false
  await expect(key(page, 'b5').locator('.key-state')).toHaveText('01:00'); // 기기 동작(타이머)은 오프라인·서버 없이 쓴다(V1-D2)
  await key(page, 'b3').click({ force: true });
  await expect(page.locator('.instruction')).toHaveText('이 PC에서 지금 쓸 수 없는 명령이에요.');
  await key(page, 'b5').click({ force: true });
  expect(presses(d)).toHaveLength(0); // 타이머는 서버로 보내지 않는다
});

const gitProfile = () => {
  const p = profileOf({ adapter: 'vscode', name: 'VS Code', pages: 1 });
  for (const d of ['phone', 'tablet', 'desktop']) p.layouts[d].pages[0].slots = [{ id: 'g1', label: 'config 저장', action: { type: 'command', cid: 'vscode.sync-config', repoId: null } }];
  return p;
};

test('AC5 확인 창에서 Esc를 누르면 둘째 요청 없이 닫히고 초점이 시작 키로 돌아온다', async ({ page }) => {
  const d = await open(page, { profile: gitProfile(), reply: ({ method, path }) => (method === 'POST' && path === '/api/v1/press' ? { status: 409, body: { ok: false, error: '파일 2개를 원격에 저장할까요?', code: 'CONFIRM_REQUIRED', confirm: { token: 't1', files: ['a.md', 'b.md'], expiresAt: 'x' } } } : undefined) });
  await key(page, 'g1').click({ force: true });
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('파일 2개를 원격에 저장할까요?');
  await expect(dialog.locator('li')).toHaveCount(2);
  await expect(dialog.getByRole('button', { name: '닫기' })).toBeFocused();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(dialog.getByRole('button', { name: '닫기' })).toBeFocused(); // 창 안에서만 돈다
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(key(page, 'g1')).toBeFocused();
  expect(presses(d)).toHaveLength(1);
});

test('AC6 확인 → 다시 확인(파일 다름) → 확인 → 202 → 진행 → 완료, 요청 ID는 모두 다르다', async ({ page }) => {
  const confirm = (files) => ({ status: 409, body: { ok: false, error: `파일 ${files.length}개를 원격에 저장할까요?`, code: 'CONFIRM_REQUIRED', confirm: { token: `t${files.length}`, files, expiresAt: 'x' } } });
  const d = await open(page, {
    profile: gitProfile(),
    reply: ({ method, path, n }) => {
      if (method === 'POST' && path === '/api/v1/press') return n === 1 ? confirm(['a.md']) : n === 2 ? confirm(['a.md', 'b.md']) : { status: 202, body: { ok: true, runId: '00000000-0000-4000-8000-000000000077' } };
      if (path.startsWith('/api/v1/runs/')) return { body: { ok: true, run: n < 3 ? { id: 'r', status: 'running', step: n, message: `${n}단계 진행 중`, code: null } : { id: 'r', status: 'succeeded', step: 3, message: '원격에 저장했어요', code: null } } };
      return undefined;
    },
  });
  await key(page, 'g1').click({ force: true });
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: '원격에 저장' }).click();
  await expect(dialog).toContainText('변경 내용이 바뀌었어요. 다시 확인하세요.');
  await expect(dialog.locator('li')).toHaveCount(2);
  await dialog.getByRole('button', { name: '원격에 저장' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(key(page, 'g1').locator('.key-state')).toHaveText('원격에 저장했어요', { timeout: 6000 });
  const ps = presses(d);
  expect(ps).toHaveLength(3);
  expect(ps[0].body.confirmToken).toBeUndefined();
  expect(ps[1].body.confirmToken).toBe('t1');
  expect(ps[2].body.confirmToken).toBe('t2');
  expect(new Set(ps.map((c) => c.body.requestId)).size).toBe(3);
  expect(d.calls.filter((c) => c.path.startsWith('/api/v1/runs/')).length).toBe(3);
});

test('AC7 네트워크 오류 → 끊김 알림, PC 키 요청 0 → 다시 연결 성공으로 알림 제거', async ({ page }) => {
  const d = await open(page, {});
  await expect(page.locator('.keys')).toBeVisible();
  d.state.abort = true;
  await key(page, 'b1').click({ force: true });
  await expect(page.locator('.notice')).toContainText('에이전트에 연결되지 않았어요.');
  await expect(key(page, 'b1').locator('.key-state')).toHaveText('PC 연결 끊김');
  await key(page, 'b1').click({ force: true });
  expect(presses(d)).toHaveLength(1);
  await page.getByRole('button', { name: '다시 연결' }).click(); // 아직 끊김: 알림 유지
  await expect(page.locator('.notice')).toBeVisible();
  d.state.abort = false;
  await page.getByRole('button', { name: '다시 연결' }).click();
  await expect(page.locator('.notice')).toHaveCount(0);
  await key(page, 'b2').click({ force: true });
  await expect(key(page, 'b2').locator('.key-state')).toHaveText('실행됨');
});

test('첫 연결 실패는 안내와 다시 연결을 보인다', async ({ page }) => {
  const d = deckRoutes({});
  d.state.abort = true;
  await mockApp(page, { auth: 'user', routes: d.routes });
  await page.goto('/');
  await expect(page.getByRole('status').first()).toContainText('PC에 연결하지 못했어요');
  d.state.abort = false;
  await page.getByRole('button', { name: '다시 연결' }).click();
  await expect(page.locator('.keys')).toBeVisible();
});

test('AC16 프로파일 목록이 비면 안내와 다시 시도, 채워지면 불러온다', async ({ page }) => {
  let empty = true;
  const d = await open(page, { reply: ({ path }) => (path === '/api/v1/profiles' && empty ? { body: { ok: true, profiles: [] } } : undefined) });
  await expect(page.locator('main')).toContainText('사용할 수 있는 프로파일이 없어요');
  await expect(page.locator('.keys')).toHaveCount(0);
  await page.evaluate(() => localStorage.setItem('sds.profileId', 'keep'));
  empty = false;
  await page.getByRole('button', { name: '다시 시도' }).click();
  await expect(page.locator('.keys')).toBeVisible();
  expect(d.calls.filter((c) => c.path === '/api/v1/profiles').length).toBe(2);
});

test('저장 파일 손상은 서버 문장과 다시 시도를 보인다', async ({ page }) => {
  await open(page, { reply: ({ path }) => (path === '/api/v1/profiles' ? { status: 500, body: { ok: false, error: '저장된 파일을 읽을 수 없어요.', code: 'STORAGE_CORRUPT' } } : undefined) });
  await expect(page.locator('main')).toContainText('저장된 파일을 읽을 수 없어요.');
  await expect(page.getByRole('button', { name: '다시 시도' })).toBeVisible();
});

test('모드 전환 1회: 펼치기 → 접기, 편집에서는 키를 실행하지 않는다', async ({ page }) => {
  const d = await open(page, {});
  await page.getByRole('button', { name: /편집 모드/ }).click();
  await expect(page.locator('.palette')).toBeVisible();
  await page.locator('[data-act="cell"][data-i="0"]').click(); // 편집에서 칸을 누르면 선택만 한다
  expect(presses(d)).toHaveLength(0);
  await page.getByRole('button', { name: /사용 모드/ }).click();
  await expect(page.locator('.palette')).toHaveCount(0);
  await key(page, 'b1').click({ force: true });
  await expect(key(page, 'b1').locator('.key-state')).toHaveText('실행됨');
});
