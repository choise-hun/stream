// 화면 정렬 검사 예시: 공통 검사 G0~G9 × 상태 × 4개 폭 + 다크 1개
// 규격: 개발산출물/프론트_정렬규격.md §8. 첫 화면을 만들 때 이 파일을 <화면>.spec.js로 복사해 고친다.
// TODO(프로젝트): name·path·ready 셀렉터를 실제 화면으로 바꾸고, 예시 파일은 지운다.
// 참고(하단 탭/내비 라벨 1줄 검사 패턴):
//   좁은 모바일 폭(360·390px)에서 탭 라벨이 2줄로 꺾이지 않는지 검사할 때는
//   Range.selectNodeContents(el) → getClientRects()의 고유 top 개수(lines === 1)로 확인한다.
'use strict';
const { layoutSuite } = require('../support/layout-check');

layoutSuite({
  name: 'home',
  path: '/',
  states: ['guest', 'userData'],
  ready: async (page) => {
    await page.locator('main').waitFor();
  },
  dark: 'userData',
});
