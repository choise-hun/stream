// 버튼판 화면 정렬 검사 (V1-D1a): 상태 × 4개 폭. 규격: .team_docs/프론트_정렬규격.md §8
'use strict';
const { layoutSuite } = require('../support/layout-check');
const { deckRoutes, profileOf } = require('../support/deck-mock');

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
    state('editConflict', { reply: ({ method }) => (method === 'PUT' ? { status: 409, body: { ok: false, error: '다른 곳에서 먼저 바뀌었어요. 다시 불러오세요.', code: 'LAYOUT_CONFLICT', revision: 7 } } : undefined) }),
  ],
  ready: async (page, name) => {
    if (name === 'pair') return page.locator('#code').waitFor();
    await page.locator('.keys').waitFor();
    if (name === 'offline') {
      await page.locator('[data-act="key"]').first().click();
      await page.locator('.notice').waitFor();
    }
    if (name.startsWith('edit')) await page.getByRole('button', { name: /편집 모드/ }).click();
    if (name === 'edit') await page.locator('[data-act="cell"][data-i="0"]').click();
    if (name === 'editEmpty') await page.locator('[data-act="cell"][data-i="10"]').click();
    if (name === 'editConflict') {
      await page.locator('[data-act="cell"][data-i="10"]').click();
      await page.getByRole('button', { name: '명령 실행' }).click();
      await page.getByRole('button', { name: '최신 배치 불러오기' }).waitFor();
    }
  },
  dark: 'use',
});
