// 버튼판 화면 정렬 검사 (V1-D1a): 상태 × 4개 폭. 규격: .team_docs/프론트_정렬규격.md §8
// 편집 모드 본체 상태(edit·editConflict)는 D1b에서 더한다.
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
  ],
  ready: async (page, name) => {
    if (name === 'pair') return page.locator('#code').waitFor();
    await page.locator('.keys').waitFor();
    if (name === 'offline') {
      await page.locator('[data-act="key"]').first().click();
      await page.locator('.notice').waitFor();
    }
    if (name === 'edit') await page.getByRole('button', { name: /편집 모드/ }).click();
  },
  dark: 'use',
});
