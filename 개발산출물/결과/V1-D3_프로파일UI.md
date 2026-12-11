# V1-D3 결과 — 프로파일 통합 메뉴·프리셋 UI

- **작성:** 2026-12-11 · Windows(회사 PC) · [시니어] Claude · 브랜치 `feat/v1-d3-profiles`
- **기준:** `main` `b78042e`(명세 PR #14 머지) · 명세 [V1-D3 명세](../명세/V1-D3_명세.md) §3~§9
- **상태:** 구현·자동 검증·실제 서버 확인 완료. **사람이 하는 확인(Mac Safari·iPhone·iPad 실기)은 미실행**이다(V1-E1 이월, §5).
- **PR:** §7 참조

## 1. 바꾼 파일

| 경로 | 변경 |
| --- | --- |
| `app/public/profiles.js` | **신규(Q5, 311줄)** `activateProfile`·`switchProfile`(요청 순번 `editProfileSeq`), 통합 메뉴 `profileTools`, 모달 4종 `pcreate`·`pedit`·`delprofile`(겹친 창)·`pio`, 이벤트 위임 `profileClick`·`profileChange`·`profileInput`·`profileSubmit` |
| `app/public/edit.js` | `<select data-change="profile">` → `profileTools()`. `switchProfile`은 `profiles.js`로 이동. `S.menu`를 `"" \| "page" \| "profile"`로 분기, `profile*` 위임 5곳 |
| `app/public/app.js` | `S.menu: ""`, 바깥 클릭·Esc가 열린 메뉴의 트리거로 초점 복귀 |
| `app/public/actions.js` | **명세 §6 "건드리지 않는다"의 예외(3줄):** 폴더 `⋯`가 `S.menu` 참/거짓으로 열려 있어 `S.menu === "profile"`일 때 폴더 메뉴도 같이 열렸다. `S.menu === "page"` 비교로 바꿨다(AC2 폴더 시험) |
| `app/public/style.css`·`index.html` | 프로파일 메뉴·프리셋 목록·창 스타일(새 색 0개), `<script src="profiles.js">` 1줄 |
| `test/e2e/edit.spec.js` | 전환 3곳을 통합 메뉴 클릭(`pickProfile`)으로 갱신, 단언 강도 유지 |
| `test/e2e/profiles.spec.js` | **신규** 14개(AC2~AC12) |
| `test/e2e/layout/deck.spec.js` | 상태 5개(`editProfileMenu`·`Create`·`Edit`·`IO`·`Delete`) × 4폭 = 20개(AC1) |

건드리지 않은 것: `app/agent/*`, `app/server.js`, `app/presets/*`, `icons.js`.

## 2. 확인 명령과 출력

```text
$ npm test
ℹ tests 138   ℹ pass 138   ℹ fail 0
$ PW_WORKERS=3 npx playwright test
158 passed (1.0m)   (기존 120 + profiles 14 + 레이아웃 신규 상태 5×4폭 + 기존 edit 경합 보정 포함)
```

- AC1(레이아웃 20) · AC2(2) · AC3 · AC4 · AC5 · AC6 · AC7 · AC8 · AC9(2) · AC10 · AC11(2) · AC12 전부 통과.
- AC12는 `createAgent({ dataDir: 임시 폴더, dryRun: true })`를 시험 안에서 띄워 실제 `profiles.js`로 VS Code 프리셋 생성 → 내보내기 → 이름 변경 → 불러오기(사본) → 사본 삭제 → 새로고침 유지까지 확인했다. 4xx·5xx 응답 0건. 개발 PC의 `app/data`는 쓰지 않는다.
- 스크린샷(실제 서버, 1280·390폭): [V1-D3_스크린샷](V1-D3_스크린샷/) — 메뉴·만들기·전환 후·수정·삭제 확인·입출력.
- 기존 시험 보정: `edit.spec.js` "편집 모드에서는 키를 실행하지 않고…"가 `main`에서도 6회 중 2회 실패하던 경합(클릭 직후 `d.calls.find`)을 `expect.poll`로 고쳤다. 수정 뒤 10회 연속 통과.

## 3. 명세와 다르게 한 곳

| 곳 | 명세 | 구현 | 이유 |
| --- | --- | --- | --- |
| 프로파일 버튼 `aria-label` | `프로파일` | `프로파일: <현재 이름>` | 눈에 보이는 이름이 접근 이름에 들어가야 한다(WCAG 2.5.3). 테스트는 `data-f="profile"`로 찾는다 |
| 삭제 확인 버튼 | `data-act="profile-del-ok"` 클릭 | 폼 제출 버튼(`data-f="profile-del-ok"`) | Enter로도 제출되게 하되 클릭·제출이 겹쳐 두 번 실행되지 않게 `data-act`를 뺐다. 이름 일치 전 `disabled`는 같다 |
| 이름 입력 필수 속성 | — | `novalidate`, `required` 없음 | 브라우저 말풍선이 아니라 명세의 인라인 문구(`1~40자`)를 보이기 위해 |
| `.profile-menu` | — | `data-layout-ignore="G1 G8: …"` | 헤더 아래로 펼쳐지는 드롭다운은 G1(카드 밖 넘침)에 정의상 걸린다. 사유를 마크업에 적었다 |
| 정렬 기대값 | — | 한글이 라틴보다 앞 | 서버 `localeCompare`와 같게 맞췄다. 시험 기대값도 그 순서 |

## 4. 변이 검사 (가드를 지우면 시험이 실패하는지)

| # | 지운 가드 | 실패한 시험 |
| --- | --- | --- |
| M1 | `flushNow()` 선행 검사(`flushOrWarn`·`switchProfile`·`openDelete`) | AC10 실패 |
| M2 | `editProfileSeq` 늦은 응답 폐기 3곳 | AC11(A→B 느림→C) 실패 |
| M3 | 삭제 이름 재입력 일치 검사(버튼 `disabled`·제출 가드) | AC9 실패 |

각 변이는 원본을 복구한 뒤(diff 0) 다음으로 넘어갔다.

## 5. 미실행 범위 (V1-E1 이월)

Mac Safari·iPhone·iPad에서의 메뉴 터치·파일 선택·`download` 저장 위치 확인, Studio Pro 실제 키. 이 PC는 Windows라 `<a download>`가 iOS Safari에서 어디에 저장되는지는 확인하지 못했다.

## 6. 다음 Step에 필요한 사실

- 프로파일을 바꾸는 모든 길(전환·생성·불러오기·삭제)은 `activateProfile(next, seq)` 하나를 지난다. `editProfileSeq`를 올리지 않고 새 활성화 경로를 만들면 느린 응답이 덮을 수 있다.
- `S.menu`는 문자열이다. 새 `⋯` 메뉴를 만들면 값을 새로 정하고, 트리거의 `data-f`를 겹치지 않게 한다.
- 서버 export 응답은 `{ ok }` 감싸기 없이 파일 본문 그대로다. 불러오기는 `format`·`version`·`profile.layouts`를 클라이언트가 먼저 검사한다.
- 삭제 뒤 남은 첫 프로파일을 열지 못하면 `loadAll()`로 처음부터 다시 읽는다(사용 모드로 돌아간다).

## 7. PR

[PR #15](https://github.com/choise-hun/stream/pull/15) — `feat/v1-d3-profiles` → `main`, 게시 시점 head `3ad395d`. CI는 확인하지 않았다(소단계 CI 대기는 사용자 담당).
