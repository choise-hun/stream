// 버튼판 화면 정렬 검사 (V1-D1a): 상태 × 4개 폭. 규격: .team_docs/프론트_정렬규격.md §8
'use strict';
const { layoutSuite } = require('../support/layout-check');
const { deckRoutes, profileOf, PID } = require('../support/deck-mock');

// 폴더 안 칸이 있는 배치(V1-D2): 폴더 키 b4가 f1을 연다
const folderProfile = () => {
  const p = profileOf({});
  for (const d of ['phone', 'tablet', 'desktop']) {
    p.layouts[d].folders[0].slots = [
      { id: 'y1', label: '', action: { type: 'pageIndicator' } },
      { id: 'y2', label: '재생 / 정지', action: { type: 'command', cid: 'transport.play', repoId: null } },
      { id: 'y3', label: '', action: { type: 'brightness', level: 50 } },
    ];
  }
  return p;
};

const two = [{ id: PID, name: 'Studio One', adapter: 'studio-one' }, { id: '00000000-0000-4000-8000-000000000002', name: 'VS Code 개발용 프로파일', adapter: 'vscode' }];
const presets = { reply: ({ method, path }) => (method === 'GET' && path === '/api/v1/presets' ? { body: { ok: true, presets: [{ id: 'studio-one-default', name: 'Studio One', adapter: 'studio-one' }, { id: 'vscode-dev', name: 'VS Code', adapter: 'vscode' }] } } : undefined) };
const state = (name, o) => ({ name, mock: { auth: 'user', routes: deckRoutes(o).routes } });

layoutSuite({
  name: 'deck',
  path: '/',
  states: [
    state('pair', { paired: false }),
    state('use', {}),
    state('useEmpty', { profile: profileOf({ empty: true, pages: 1 }) }),
    state('useManyPages', { profile: profileOf({ pages: 40 }) }),
    state('offline', { reply: ({ method, path }) => (method === 'POST' && path === '/api/v1/press' ? { abort: true } : undefined) }),
    state('edit', {}),
    state('editEmpty', {}),
    state('useFolder', { profile: folderProfile() }),
    state('editFolder', { profile: folderProfile() }),
    state('editSteps', {}),
    state('editProfileMenu', { profiles: two }),
    state('editProfileCreate', presets),
    state('editProfileEdit', {}),
    state('editProfileIO', {}),
    state('editProfileDelete', { profiles: two }),
    state('editDeviceGroup', {}),
    state('editArmed', {}),
    state('editConflict', { reply: ({ method }) => (method === 'PUT' ? { status: 409, body: { ok: false, error: '다른 곳에서 먼저 바뀌었어요. 다시 불러오세요.', code: 'LAYOUT_CONFLICT', revision: 7 } } : undefined) }),
  ],
  ready: async (page, name) => {
    if (name === 'pair') return page.locator('#code').waitFor();
    await page.locator('.keys').waitFor();
    if (name === 'offline') {
      await page.locator('[data-act="key"]').first().click();
      await page.locator('.notice').waitFor();
    }
    if (name === 'useFolder') await page.locator('[data-act="key"][data-id="b4"]').click();
    if (name.startsWith('edit')) await page.getByRole('button', { name: /편집 모드/ }).click();
    if (name === 'edit') await page.locator('[data-act="cell"][data-i="0"]').click();
    if (name === 'editDeviceGroup') await page.locator('[data-act="cell"][data-i="4"]').click(); // 타이머 칸: 접힌 기기 그룹이 펼쳐진다
    if (name === 'editArmed') await page.getByRole('button', { name: '명령 실행' }).click();
    if (name === 'editEmpty') await page.locator('[data-act="cell"][data-i="10"]').click();
    if (name === 'editFolder') {
      await page.locator('[data-act="cell"][data-i="3"]').click();
      await page.getByRole('button', { name: '폴더 열기' }).click();
      await page.locator('[data-act="cell"][data-i="1"]').click();
    }
    if (name === 'editSteps') {
      await page.locator('[data-act="cell"][data-i="10"]').click();
      await page.locator('details[data-group="bundle"] summary').click();
      await page.locator('[data-f="arm:multiSwitch"]').click();
      await page.getByRole('button', { name: '단계 편집' }).click();
      await page.getByRole('button', { name: '+ 단계 추가' }).click();
      await page.locator('[data-f="step-type:1"]').selectOption('delay');
      await page.getByRole('button', { name: '+ 단계 추가' }).click();
      await page.locator('[data-f="step-type:2"]').selectOption('website');
    }
    if (name.startsWith('editProfile')) {
      await page.locator('[data-f="profile"]').click();
      if (name === 'editProfileCreate') { await page.locator('[data-act="profile-new"]').click(); await page.locator('.preset-item').first().waitFor(); }
      if (name === 'editProfileEdit' || name === 'editProfileDelete') await page.locator('[data-act="profile-edit"]').click();
      if (name === 'editProfileDelete') await page.locator('[data-f="profile-del-open"]').click();
      if (name === 'editProfileIO') await page.locator('[data-act="profile-io"]').click();
    }
    if (name === 'editConflict') {
      await page.locator('[data-act="cell"][data-i="10"]').click();
      await page.getByRole('button', { name: '명령 실행' }).click();
      await page.getByRole('button', { name: '최신 배치 불러오기' }).waitFor();
    }
  },
  dark: 'use',
});
