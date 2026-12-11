# V1-D1b 결과 — 편집 모드

- **작성:** 2026-12-11 · Windows(회사 PC) · [시니어] Claude · 브랜치 `feat/v1-d1b-edit-mode`
- **기준:** `main` `6a1b357`(PR #10 머지) · 명세 [V1-D1 명세](../명세/V1-D1_명세.md) §2 D1b·§6·§11(AC8~AC15)
- **상태:** 구현·자동 검증 완료. **사람이 하는 확인(Mac Safari·Studio Pro 실제 키)은 미실행**이다(사용자 결정: V1-E1에서 몰아서 진행, §4).
- **PR:** 아래 §6 참조

## 1. 바꾼 파일

| 경로 | 변경 | 줄 수 |
| --- | --- | --- |
| `app/public/edit.js` | **신규** 편집 모드 모듈: 자동 저장(500ms 묶음·한 번에 하나·응답 뒤 재전송)·저장 실패·충돌(`최신 배치 불러오기`·`내 편집 다시 적용`)·`flushNow`(전환 전 저장)·배치·자리 바꾸기·비우기·되돌리기·페이지 `+`·`⋯` 메뉴·이름 변경·삭제·회사별 자동 배치·설정 창(격자·연결된 기기·새 연결 코드)·기기 해제 확인·프로파일/기기 전환·사이드바 | 467 |
| `app/public/app.js` | 편집 모듈과 연결: 머리(`editHeader`)·키(`editKeyView`)·페이지 줄 도구·모달 일반화(`openModal`·`closeModal`·겹친 창)·명령 조회를 `fetchCommands(profile)`로 분리(프로파일 전환 시 상태를 반쯤 바꾸지 않으려고)·`render()`가 입력 칸의 선택 범위 복원 | 411 |
| `app/public/style.css` | select·사이드바 설정·페이지 메뉴·설정 창·선택 칸 스타일(색·곡률·글자는 기존 토큰만) | 123 |
| `app/public/icons.js` | `gear`·`plus`·`more` 추가 | 20 |
| `app/public/index.html` | `edit.js` 로드(`app.js` 앞) | — |
| `app/agent/adapters/vscode.js`, `studio-one.js` | 명령 DTO에 `needsRepo`(Q3): 최신화만 `true`. `/api/v1`의 추가 필드뿐이다 | +3 |
| `test/server.test.js`, `test/adapters.test.js` | 명령 DTO 기대값에 `needsRepo` | — |
| `test/e2e/edit.spec.js` | **신규** 동작 22개(AC8~AC15, 자리 바꾸기, 페이지, 설정, 기기 해제, 프로파일·기기 전환, Q3) | 352 |
| `test/e2e/layout/deck.spec.js` | 상태 `edit`(칸 선택)·`editEmpty`·`editConflict` 추가 | — |
| `test/e2e/support/deck-mock.js` | 가짜 API: `PUT` 배치·`devices`·`DELETE`·`pairing-codes`, 응답 `gate`(시험이 풀어 줄 때까지 붙잡기) | — |
| `test/e2e/deck.spec.js` | D1a 모드 전환 시험의 편집 칸 누름을 `cell`로 | — |

소스(`app/public`) 합계 1,021줄 중 이 Step이 더한 것은 약 620줄이다(상한 700줄 안). 한 파일 700줄을 넘지 않아 모듈은 `edit.js` 하나로 나눴다(빌드 도구 없음, `<script>` 순서: `icons.js` → `edit.js` → `app.js`). 건드리지 않은 것: 에이전트의 다른 경로·오류 규격·옛 `/api/*`·Windows 코드·D2·D3.

## 2. 확인 명령과 출력

```text
$ npm test
ℹ tests 138   ℹ pass 138   ℹ fail 0
$ PW_WORKERS=3 npx playwright test
78 passed (31.2s)                 (layout 33 + 편집 22 + 연결·사용 23)
$ LAYOUT_STRICT=1 npx playwright test test/e2e/layout   (경고도 실패로 봄)
  edit·editEmpty·editConflict·use 등 남은 경고는 offline 알림 줄의 G8 가로 간격(D1a와 같은 구조상 의도)뿐
```

- **실제 서버 확인(Windows, `DRY_RUN=1`·가짜 mapping·키 파일, Playwright로 실제 Chromium 조작):** 연결 코드로 연결 → 편집 모드 → `회사별 자동 배치`(회사 2개 → 페이지 `Alpha`·`Beta`) → 빈 칸에 `명령 실행`+이름 입력 → 자리 바꾸기 → 페이지 추가·이름 변경(`실험`) → 설정 `새 연결 코드`(201)·격자 6×3 적용 → 사용 모드로 접고 키 누름. 실제 서버 응답: `PUT …/layouts/desktop` **5회 모두 200**, `POST /pairing-codes` 201, `POST /press` 200(`[DRY_RUN] F18` 기록). 새로고침 뒤 페이지 3개·열 6개가 유지됐다. 확인 뒤 `app/data`는 지웠다.
- 미실행은 §4.

## 3. 명세 대비 구현 결정

| 항목 | 내용 |
| --- | --- |
| 저장 줄 | `.save-status`(`aria-live`)만 부분 갱신한다. 이름 입력 중 저장 응답이 와도 입력 칸을 다시 그리지 않는다(한글 조합 보호). 네트워크 오류 등으로 전체 `render()`가 돌 때는 초점과 선택 범위를 복원한다 |
| 전환 전 저장(D1-D7) | 모드 접기·프로파일·편집할 기기 전환은 `flushNow()`로 남은 저장을 먼저 보낸다. 실패·충돌이면 전환하지 않고 그 줄을 유지한다(AC13) |
| 충돌 | 충돌 중에도 새 편집은 막지 않는다(저장만 멈춤). `내 편집 다시 적용`은 409의 `revision`을 기준으로 내 배치 전체를 보낸다(Q4) |
| 명령 배치(D1-D12) | 사용 가능한 첫 명령을 넣고 `버튼 이름` 칸으로 초점. 명령이 하나도 없으면 안내 줄만 보인다. 저장소가 필요한 명령은 `repoId: null`로 넣고 설정의 `저장소`에서 고른다 |
| 회사별 자동 배치(Q5) | **사용할 수 있는(`available`) 명령만** 회사(`vendor` 첫 단어, 없으면 `기타`)별 페이지로 묶는다. 사용할 수 없는 명령으로 죽은 키 페이지를 만들지 않으려는 선택이다(기존 칩 기능은 mapping 전체를 썼다). 50페이지를 넘으면 넘는 분량을 빼고 창에 알린다. Studio One 프로파일에서만 메뉴에 보인다 |
| `page` 동작 정리 | 페이지 삭제·자동 배치 뒤 없는 페이지를 가리키는 `page` 동작(페이지·폴더 안 모두)은 **저장 전에** 비운다(서버는 `INVALID_ACTION`으로 거절). 폴더·D2 동작은 받은 값 그대로 보낸다(AC14) |
| 모달 | 모든 창은 `openModal`로 열어 `history.pushState` 1회, `popstate`·Esc·`✕`로 닫는다. 기기 해제 확인은 설정 창 위에 **겹쳐** 열리고, 닫으면 설정 창의 그 `해제` 버튼으로 돌아온다 |
| 격자 크기 | 열·행 2~10 검사는 화면(`novalidate`, 자체 문구)과 서버가 모두 한다. 칸은 지우지 않고 보이는 수만 바꾼다 |
| 페이지 줄 정렬 약속 | `deck:top`은 사이드바가 있는 편집 모드에서만 건다(사용 모드는 구성원이 1개라 `A1` 경고가 났다) |
| 새 연결 코드(Q6-가) | `location.hostname`이 `localhost`·`127.0.0.1`·`[::1]`일 때만 보인다. 기기 종류 직접 고르기(Q6-나)는 E1로 미뤘다 |

## 4. 미실행·한계

- **Mac Safari·Studio Pro 실제 키 실행**(D1a에서 이월): 사용자 결정으로 **V1-E1에서 몰아서** 한다. D1b에서도 미실행이다. iPhone·iPad 실기, Safari의 `visibilitychange`·`online`·`popstate`도 E1이다.
- **시안 대조·Q1~Q13 판정:** 사용자·시니어 판정 대상이다(자가 채점 금지). 구현 캡처만 §5에 둔다.
- **D1a §7 기기 종류 판정 편차**(창 짧은 변으로 잼)는 그대로 유지했다. 틀리면 E1에서 `screen`으로 되돌린다.
- **편집 중 프로파일 `⋯`**(만들기·불러오기·내보내기·이름 변경·삭제)는 D3 범위라 그리지 않았다. 프로파일이 하나뿐이면 머리의 선택 상자는 그 이름만 보인다.
- **배치 편집이 가능한 동작은 `command`뿐**(D1-D13). 다른 종류 버튼은 이름·자리 바꾸기·비우기만 된다("이 동작의 설정은 아직 이 화면에서 바꿀 수 없어요").
- 명령 선택 상자는 118개 전부를 나열한다(검색 없음, Q2). 불편하면 로컬 확인 때 계약 변경으로 다시 묻는다.
- 키보드 전용·스크린리더 점검은 자동 시험의 초점·`aria-pressed`·`aria-live` 확인까지만 했다.

## 5. 스크린샷·시안 대조 (구현 캡처)

경로: `개발산출물/결과/V1-D1b_스크린샷/deck-edit-{390,768,1150,1280}.png`(1번 칸 선택·설정 표시), `deck-editConflict-{…}.png`(저장 충돌). 전체 33장은 `LAYOUT_SHOTS=1 npx playwright test test/e2e/layout`로 `test-results/layout-shots/`에 다시 만든다.

| 요소 | 시안·계약 | 구현 | 같음/다름·사유 |
| --- | --- | --- | --- |
| 편집 머리 | 접기 아이콘·프로파일 선택·기기 선택·`⋯`·설정 | 접기·프로파일 선택·기기 선택·설정(오른쪽, 상자 없음) | **다름**: 프로파일 `⋯`는 D3 |
| 사이드바 | `동작`(명령 실행)·`버튼 설정`·저장 상태 | 같음. 폭 138·228·264px | 같음 |
| 페이지 줄 | 격자 위, 편집에만 `+`·`⋯` | 같음. `⋯`는 세로 행 메뉴(`S-09`) | 같음 |
| 선택한 칸 | 사이드바에 `N번 칸 · 동작 이름`, 이름·명령·(저장소)·자리 바꾸기·비우기 | 같음. 선택 칸은 테두리 전체를 ink로 강조(한쪽 변 장식 아님) | 같음 |
| 저장 상태 | 저장 중·저장됨·실패(`다시 저장`)·충돌 두 선택지 | 같음 | 같음 |

## 6. Git·PR

- 커밋: `58f1ac6` feat · docs 커밋(결과·진행·인수인계·계획)
- PR: [#11](https://github.com/choise-hun/stream/pull/11) (`feat/v1-d1b-edit-mode` → `main`). 게시 직후 CI 체크가 아직 보고되지 않았다(미확인). CI 종료 대기와 머지는 사용자 담당

## 7. 다음 Step(V1-D2)에 필요한 사실

- 화면 상태는 `app.js`의 전역 `S`와 `render()`(전체 다시 그림), 편집 상태·함수는 `edit.js`다(둘 다 전역 스크립트라 서로의 함수를 호출한다). 새 동작 종류는 `edit.js`의 `paletteView`(동작 목록)·`settingsForm`(설정 폼)과 `app.js`의 `DEVICE_ONLY`·`TYPE_NAMES`·`TYPE_ICONS`에 더한다.
- 배치 저장은 항상 `markDirty()` → `flushSave()`다. 배치를 고치는 새 코드는 고치기 전에 `touch()`, 고친 뒤 `markDirty()`를 부르면 자동 저장·충돌·실패 복구를 그대로 쓴다.
- PUT 본문은 `S.layout`에서 `revision`만 뺀 전체다. D2가 만든 폴더·동작 필드는 화면이 몰라도 그대로 되돌려 보낸다(AC14).
- 가짜 API의 `reply`(응답 교체)·`delay`·`gate`·`abort`로 시험에서 `PUT`·`devices`·`pairing-codes` 응답을 바꾼다. 시간 흐름은 `page.clock`(`install`·`runFor`)으로 제어한다(`waitForTimeout`은 금지 규칙이 있다).
