# V1-C1a 결과 — 에이전트 보안 코어

- **작성:** 2026-12-09 · Windows · [시니어] Claude · 브랜치 `feat/v1-c1a-security-core`
- **기준:** `main` `89c8c8a` · 명세 [V1-C1a 구현 명세](../명세/V1-C1a_구현명세.md)
- **상태:** 구현·자동 검증 완료. 사용자가 직접 조작하는 로컬 확인과 iPhone·iPad 실기기 확인은 남음(§4)

## 1. 한 일

| 파일 | 내용 |
| --- | --- |
| `app/agent/http-guard.js` | `ApiError`, `checkHost`, `checkOrigin`, `readJson`(바이트로 모은 뒤 한 번에 해석), `resolveStatic`, 쿠키 읽기, 루프백 판정 |
| `app/agent/pairing.js` | 연결 코드(2분·1회·5회 실패 폐기), 토큰 해시 저장, 임시 파일 + 이름 변경으로 `app/data/devices.json` 저장, 손상 시 `STORAGE_CORRUPT` |
| `app/agent/execution.js` | 키 표·수식 키 표(자기 속성만), `createRegistry`(`findByKey`·`findByCid`), `createQueue`(실행 1 + 대기 20, 끊긴 대기 항목 건너뜀) |
| `app/server.js` | `createAgent(options)`로 재구성, 명세 §3의 처리 순서, 새 경로 5개, 기존 API에 같은 검사 적용. 직접 실행할 때만 포트를 연다 |
| `app/public/pair.html` | 연결 화면(C1-D1). 확정 시안의 "연결 전" 요소만 사용 |
| `.gitignore` | `/app/data/` |
| `test/server.test.js` | 실제 HTTP 서버 기반 테스트로 교체 |

## 2. 결정 기록

- **C1-D1(연결 화면을 C1a에 넣는다):** 사용자가 추천안대로 확정했다(2026-12-09 세션 지시). 명세 §10에 반영했다.
- 구현 중 명세가 비워 둔 값은 아래처럼 채웠다. 모두 명세 계약을 바꾸지 않는다.

| 항목 | 채운 값 |
| --- | --- |
| `Content-Type`의 `charset` | 있으면 `utf-8`만 허용한다. 다른 값은 415 `JSON_REQUIRED` |
| 기존 API의 빈 본문 | `{}`로 처리해 각 경로의 기존 필드 검사로 400이 된다(명세 §4.2 "지금처럼") |
| 정적 경로의 거절 | 400·403·404 모두 `text/plain`. 404 문구는 `not found`다 |
| `createAgent`의 반환값 | 명세의 `{ server, issueStartupCode() }`에 `describe(port)`, `pairing`, `mappingPath`, `loadMapping`을 더했다. 콘솔 안내와 테스트가 쓴다 |
| 기존 API의 예상 못한 오류 | 연결된 기기에는 기존처럼 `e.message`를 보낸다. 새 API·정적 경로·연결 전 요청은 고정 문구 `서버 내부 오류` |
| 413 | `Connection: close`를 보내고 남은 본문은 버린다. 지금까지 모든 시험에서 클라이언트가 413 응답을 받았다 |

## 3. 실행한 검증

| 명령 | 결과 |
| --- | --- |
| `node --test test/*.test.js` (3회 반복) | 43개 통과, 실패 0, 건너뜀 0. 기존 `design_rules`·`guardrail_checklist` 포함 |
| 변이 1: `checkOrigin`을 `return true`로 | T3만 실패, 되돌리면 통과 |
| 변이 2: 성공 뒤 `code = null`(코드 소모) 제거 | T5만 실패, 되돌리면 통과 |
| 변이 3: `resolveStatic`의 실제 경로 비교 제거 | T24만 실패, 되돌리면 통과 |
| 수정 전 코드(`89c8c8a`)를 격리 사본에서 실행해 T3·T14·T17·T24 상황 재현 | 외부 Origin의 press가 200, 잘못된 JSON이 500, `text/plain`이 200, 3MB 본문은 `ECONNRESET`, `key` 누락이 500(매핑의 `key` 없는 항목을 거쳐 실행 경로에 닿음), PUBLIC 안 링크로 바깥 파일 200. P8의 형제 폴더는 URL로 닿지 않아 `resolveStatic`의 예방 검사로만 둔다 |
| `git check-ignore app/data/devices.json` | `.gitignore:19:/app/data/` |
| `DRY_RUN=1 node app/server.js`를 실제 프로세스로 띄워 HTTP로 연결 → 배치 저장 → 누름 → 프로세스 재시작 → 같은 쿠키 사용 | 모두 기대대로(연결 전 정적 200·API 401, 연결 200 + 쿠키, 저장 200, 누름 `{ok:true}`, 재시작 뒤 `paired:true`와 배치 유지, 파일에 토큰 평문 없음). 콘솔에 코드와 `/pair.html` 주소 표시 |
| 헤드리스 Chrome(CDP)로 `pair.html` 확인 | 390·768·1150·1280px에서 가로 넘침 없음(`scrollWidth == innerWidth`), 입력 44px·버튼 48px. 틀린 코드는 서버의 `error`를 보이고 입력값 유지 + 초점이 입력란. 맞는 코드는 `/`로 이동하고 `status`가 `paired:true`. 서버를 끈 뒤 제출하면 안내 문구와 버튼 복구 |

테스트 번호별 대응: T1·T3 인증·출처, T2 Host(빈 값은 별도 시험), T4~T13 페어링, T14~T16 본문, T17~T22 실행·대기열(T19의 순서는 `대기열 단위` 시험이 맡음. HTTP 요청의 도착 순서를 서버 밖에서 고정할 수 없어서다), T23·T24 정적 경계, T25~T27 헤더·로그·호환.

## 4. 미실행·남은 범위

- **사용자 직접 조작 확인:** 명세 §8.1의 "실제 브라우저에서 연결 → 배치 저장 → 버튼 누름 → 다시 켠 뒤 재사용"은 자동화한 브라우저 확인으로 대신했고, 사용자가 손으로 하는 확인은 남아 있다. 이 PC에는 Playwright가 없어 `npm run test:e2e`도 실행하지 못했다.
- **iPhone·iPad 실기기:** 쿠키 유지, `Origin` 전송(E1)은 V1-E1에서 확인한다.
- **키 주입:** `osascript` 실행은 주입한 `execFile`로만 확인했다. Windows 입력과 Mac 실제 호출은 C1b다.
- **하네스 표시:** 명세 §8의 "H-ARCH-06은 T17~T21, H-ARCH-07은 T23~T25가 맡는다" 표시를 `.team_docs/하네스_엔지니어링_규칙.md`에서 바꿔야 한다. 이 파일은 `~/config`에서 동기화하는 미커밋 문서라 이 PR에는 넣지 않았다.
- **범위 초과:** 명세 §2의 "diff 700줄" 기준을 넘었다. 테스트를 뺀 소스 추가가 717줄(삭제 148줄), 테스트 포함 1,378줄 추가다. 구현을 마친 뒤 알게 됐고, 파일은 명세 §2의 7개 안이다. 리뷰 부담을 줄이려고 구현과 테스트 커밋을 나눴다.
- **기존 화면:** `index.html`·`app.js`는 고치지 않았다. 연결 전 브라우저는 `/pair.html`을 직접 열어야 한다(D1이 본 화면에 합친다).

## 5. 다음 step에 필요한 것

- **C1b:** `createAgent`의 `execFile` 주입과 `execution.js`의 `keyScript(combo, dawBundleId)`가 키 주입의 자리다. 대기열은 `createQueue`를 그대로 쓰고 순서·종료 조건을 바꾸지 않는다. `DAW_BUNDLE_ID` 형식 검사는 아직 없다.
- **C2:** `createRegistry().findByCid`와 `createQueue`(Git 대기열은 별도 인스턴스)를 쓴다. 새 오류는 `ApiError(status, code, message)`를 던지면 새 API 모양으로 응답한다. `/api/v1/press`와 `commands` 경로는 `app/server.js`의 "새 API" 블록 뒤에 추가한다. `QUEUE_FULL`은 이미 `createQueue`가 낸다.
- **D1:** `pair.html`의 문구·요소가 본 화면의 "연결 전" 상태와 같다. 합친 뒤 지운다.
- **E2:** 콘솔 출력이 보이지 않는 자동 시작에서는 시작 코드를 볼 수 없다. 연결된 PC 브라우저에서 `POST /api/v1/pairing-codes`로 받을 수 있다.
