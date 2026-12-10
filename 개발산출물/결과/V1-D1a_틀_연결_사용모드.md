# V1-D1a 결과 — 틀·연결·사용 모드

- **작성:** 2026-12-10 · Windows(회사 PC) · [시니어] Claude · 브랜치 `feat/v1-d1a-use-mode`
- **기준:** `main` `32ce2cd`(PR #9 머지) · 명세 [V1-D1 명세](../명세/V1-D1_명세.md) §2 D1a·§3~§5·§9·§11
- **상태:** 구현·자동 검증 완료. **사람이 하는 확인(Mac Safari·Studio Pro 실제 키)은 미실행**이다(§4). 편집 모드 본체는 D1b다.
- **PR:** 아래 §6 참조

## 1. 바꾼 파일

| 경로 | 변경 | 줄 수 |
| --- | --- | --- |
| `app/public/index.html` | 전면 교체: `#root` 하나. 어두운 머리·칩 줄·시트·토스트 모두 제거 | 19 |
| `app/public/app.js` | 전면 교체: 연결 확인·연결 전·첫 연결 실패·프로파일 불러오기·손상·프로파일 없음·버튼판(사용·편집 틀)·끊김·`다시 연결`·키 실행(§5.2 표 전부)·확인 창·Git 진행(1초 조회)·페이지 줄 가로 레일 | 394 |
| `app/public/style.css` | 전면 교체: redo 쿨 라이트 토큰(시안과 같은 값), 폭별 사이드바 138·228·264px | 97 |
| `app/public/icons.js` | 교체: 회사별 종류 아이콘을 지우고 선 아이콘 10개(`iconSvg(name)`) | 17 |
| `app/public/manifest.webmanifest` | `background_color`·`theme_color`를 토큰 값 `#ECEEF0`으로 | 9 |
| `app/public/pair.html` | **삭제**(C1-D1). 연결 화면은 `/` 안의 상태 | — |
| `app/server.js` | `describe()` 안내 주소를 `/`로 (2줄) | — |
| `package.json`, `package-lock.json` | 신규: `npm test`=`node --test test/*.test.js`, `npm run test:e2e`, devDependency `@playwright/test` **1.51.1**(CI `PLAYWRIGHT_VERSION`과 같음) | — |
| `playwright.config.js` | 서버를 `node app/server.js`(3000번, `DRY_RUN=1`), `baseURL`을 `localhost`로(서버 Host 허용 목록에 `127.0.0.1`이 없다) | — |
| `test/e2e/support/deck-mock.js` | 신규: 가짜 에이전트 API(요청 기록·응답 교체·끊김 스위치) | — |
| `test/e2e/layout/deck.spec.js` | 신규: 상태 6개(pair·use·useEmpty·useManyPages·offline·edit) × 390·768·1150·1280 + 다크 1. 템플릿 `example.spec.js` 삭제 | — |
| `test/e2e/deck.spec.js` | 신규: AC2~AC7·AC16 동작 23개 | — |
| `test/design_rules.test.js` | 레거시 곡률·글자·색 허용표를 모두 비움, DR-1 토큰 목록을 redo 이름으로, DR-4는 `:root` 토큰 정의를 "토큰 밖"으로 세지 않음 | — |
| `test/server.test.js` | `pair.html` 시험을 "본 화면 `/`에 합쳐짐·`pair.html` 404"와 "콘솔 주소가 `/`로 끝남"으로 교체 | — |

소스 추가는 `app/public` 527줄(상한 700줄 안). 건드리지 않은 것: `app/agent/*`, 기존 `/api/*`, 프리셋, Windows 코드, 편집 모드 본체(D1b)·D2·D3.

## 2. 확인 명령과 출력

```text
$ npm test
ℹ tests 138   ℹ pass 138   ℹ fail 0        (기존 137 + 신규 1: 콘솔 주소)
$ npx playwright test            (PW_WORKERS=3)
48 passed (21.2s)                           (layout 25 + 동작 23)
$ LAYOUT_STRICT=1 npx playwright test test/e2e/layout   (경고도 실패로 본 첫 실행 → 고친 뒤 통과)
  첫 실행 경고: G7b rail 36px→44px, G8 키 간격 5px→4px. 남은 G8 경고는 알림 줄의 space-between 가로 간격(구조상 의도)뿐
```

- **실제 서버 확인(Windows, `DRY_RUN=1`):** 서버를 띄워 콘솔 코드로 연결 → 프로파일 `Studio One` 불러옴 → 가짜 `mapping.json`+키 파일로 만든 명령 3개 중 하나를 눌러 키에 `실행됨`, 서버 로그에 `[DRY_RUN]` 키 기록 확인. 요청 순서: `status → pair → profiles → profiles/{id} → commands` (옛 `/api/*` 0회, `pair.html` 0회). 확인 뒤 `app/data`는 지웠다.
- 미실행은 §4.

## 3. 명세 §15 공식 문서 확인 4건

| 항목 | 결과 | 반영 |
| --- | --- | --- |
| `Crypto.randomUUID()` | MDN: "available only in secure contexts (HTTPS)". `getRandomValues()`는 "the only member of the Crypto interface which can be used from an insecure context" | D1-D8 그대로: `getRandomValues`로 v4 UUID를 직접 만든다(`uuid()`). AC3이 `requestId` 형식(v4)을 확인 |
| `visibilitychange`·`online` | MDN: 둘 다 Baseline Widely available. `online`은 "shouldn't be used to determine the availability of a particular website" → 신호만 쓰고 실제 확인은 `GET /api/v1/status`로 한다. **Safari 세부 호환표는 읽지 못했다**(추출 실패) | D1-D10: 이벤트 때 `reconnect()`가 서버를 직접 확인. Safari 실기는 E1 |
| 모달 + `history` | MDN History API: `pushState`+`popstate`는 표준 사용. 모달 닫기 연동은 문서가 권하지 않으며 페이지에 주의점도 없음. 일반 주의(UI로 닫을 때 `history.back()`, iOS 스와이프도 `popstate`)는 **이 문서 밖 지식** | 모달 열 때 `pushState`, `popstate`·UI 닫기 모두 처리. 새로고침 시 모달 상태는 사라짐(확인 창은 다시 누르면 새로 받는다). Safari 실기 미확인 |
| Playwright 1.51.1 + Node 24 | 공식 intro는 **최신 문서**여서 "Node 22/24/26"만 확인. **1.51.1 문서는 못 읽었다.** 대신 이 PC(Node v26.8.1)에서 1.51.1이 설치·실행돼 48개가 통과했다. CI는 Node 22(PR)·24(main) | CI에서 확인 필요(§6) |

## 4. 미실행·한계

- **Mac Safari·Studio Pro 실제 키 실행**(명세 §11 "사람이 하는 확인"): 미실행. Windows에서 `DRY_RUN`으로 연결→실행 흐름만 확인했다. Mac에서 `node app/server.js` → Safari 연결 → 이전된 Studio One 배치 실행, DAW를 뒤로 보내 "키를 보내지 않았어요" 확인이 남았다.
- **iPhone·iPad 실기:** E1. **Safari의 `visibilitychange`·`online`·`popstate`:** 미확인.
- **시안 대조·Q1~Q13 판정:** 사용자·시니어 판정 대상이다(자가 채점 금지). 구현 캡처만 §5에 둔다.
- **Git 키 진행의 단계 수:** 서버 `run`에 전체 단계 수가 없어 "`message`만" 보인다(명세 P6).
- AC1은 `use`·`useEmpty`·`useManyPages`·`pair`·`offline`·`edit`(틀만)를 통과했다. `editConflict`는 D1b다. AC8~AC15는 D1b다.

## 5. 스크린샷·시안 대조 (구현 캡처)

경로: `개발산출물/결과/V1-D1a_스크린샷/deck-use-{390,768,1150,1280}.png`, `deck-offline-{…}.png`. 전체 25장은 `LAYOUT_SHOTS=1 npx playwright test test/e2e/layout`로 `test-results/layout-shots/`에 다시 만든다.

| 요소 | 시안 | 구현 | 같음/다름·사유 |
| --- | --- | --- | --- |
| 사용 머리 | 펼치기 아이콘 + 프로파일 이름 | 같음 | 같음 |
| 페이지 줄 | 격자 위 번호 버튼, 현재 `#E64D01` 밑줄 | 같음. 넘치면 줄 안만 가로 이동, 이동 가능한 쪽에만 원형 `<` `>`(전역 규칙) | 같음. 시안에 없는 레일은 전역 규칙에서 옴 |
| 키 | 아이콘 + 이름 + 상태 문구, 빈 칸은 점선 | 같음 | 같음 |
| 끊김 | 격자 위 알림 줄 + `다시 연결` | 같음 | 같음 |
| 편집 틀 | 왼쪽 사이드바(동작·설정·저장 상태) | 사이드바 자리와 빈 저장 상태 줄, "버튼 편집은 아직 준비 중이에요." 1줄 | **다름**: D1a 범위(편집 본체는 D1b). D1b 머지 전에는 편집 모드가 사실상 빈 자리다 — 사용자 판단 필요(아래 §7) |
| 편집 머리 | 접기 아이콘·프로파일 선택·기기 선택·`⋯`·설정 | 접기 아이콘만 | **다름**: D1b에서 더함 |

## 6. Git·PR

- 커밋: `6143acf`(문서 정합, 미커밋이던 계획·진행 변경을 이 브랜치 첫 커밋으로 포함) · `5f22833` feat · `8423912` test · 이 결과·진행 기록 docs 커밋
- PR·CI: 게시 뒤 PR 본문과 진행 파일에 적는다. CI에서 `npm ci`·`Playwright 버전과 컨테이너 이미지 일치 확인`(1.51.1)·16샤드 E2E가 **처음 돌아간다**(지금까지 `package.json`이 없어 건너뛰었다).

## 7. 결정·편차·다음 단계에 필요한 사실

- **기기 종류 판정:** 명세 D1-D4·A1 §3.4는 "화면 짧은 변"인데 **창 짧은 변**(`min(innerWidth, innerHeight)`)으로 쟀다(Playwright 폭 변경이 `screen`에 반영되지 않아 시험 불가). 결과: 분할 보기 iPad는 phone 배치를 쓴다. 틀리면 D1b/E1에서 `screen`으로 되돌린다.
- **저장소 필요 여부:** `needsRepo`가 없어(Q3, D1b) 사용 모드는 그 필드가 있을 때만 판정한다. 지금은 `repoId`가 있는데 저장소 목록에 없으면 "연결 안 됨", 없으면 서버 `409 "버튼에서 저장소를 먼저 고르세요"`를 안내 줄에 보인다.
- **Playwright:** `aria-disabled="true"` 키는 `click()`이 "enabled 아님"으로 무한 대기한다 → 시험은 `click({ force: true })`를 쓴다. 이 PC에서 워커 6개는 GPU 프로세스가 죽었다 → `PW_WORKERS=3`. `reuseExistingServer`는 포트 3000이 이미 쓰이면 서버를 새로 못 띄우므로 `false`다(남은 서버는 직접 끈다).
- **D1b 시작 전에 알아야 할 것:** 화면 상태는 `app.js`의 전역 `S` 하나와 `render()`(전체 다시 그림 + `data-f`로 초점 복원 + `S.focus` 한 번짜리 초점 지정)다. 편집 모드는 `S.mode === "edit"`일 때 `palette`·`press` 차단만 있다. 모듈 분리(`app/public/*.js`)는 D1b에서 700줄을 넘으면 한다. `deck-mock.js`의 `reply`로 `PUT`(저장·충돌)·`PATCH` 응답을 시험에서 바꾼다.
