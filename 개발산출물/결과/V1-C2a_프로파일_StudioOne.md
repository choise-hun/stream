# V1-C2a 결과 — 프로파일·어댑터·Studio One

- **작성:** 2026-12-09 · Windows · [시니어] Claude · 브랜치 `feat/v1-c2-adapters`
- **기준:** `main` `d218adb` · 명세 [V1-C2 구현 명세](../명세/V1-C2_구현명세.md) §2~§6·§10 C2a
- **상태:** 구현·자동 검증 완료. 실제 `mapping.json`·Studio One·Mac 확인은 **미실행**이다(§4).

## 1. 한 일

| 파일 | 내용 |
| --- | --- |
| `app/agent/adapters/studio-one.js` (신규, 121줄) | `createStudioOneAdapter`(`id`·`commands()`·`execute()`)와 `createKeyRunner`(C1b `runKey`를 옮긴 것). mapping.json + `app/data/bindings/studio-one.json`에서 OS별 키를 매번 다시 읽어 합친다. 같은 조합이 서로 다른 `cid`에 있거나 `cid`가 중복이면 `available: false`(C2-D5) |
| `app/agent/adapters/index.js` (신규, 47줄) | `createAdapters` → `ids`·`get`·`snapshot`·`ownerOf`. `fl-studio`와 `vscode`는 명령 0개 어댑터(실행하면 `COMMAND_UNAVAILABLE`). `vscode.` 접두어는 항상 `vscode` 소유이고, mapping.json의 `cid`가 접두어와 겹치면 시작 때 예외 |
| `app/agent/profiles.js` (신규, 364줄) | `validateLayout`(§5.2 전부), `createProfileStore`(목록·읽기·만들기·가져오기·이름 변경·삭제·배치 저장·내보내기·프리셋), 옛 `layout.json` 이전(임시 폴더 → 이름 변경) |
| `app/agent/press.js` (신규, 81줄) | `createPress`: 필드 검사 → `requestId` 중복 방지(기기별 60초·200개) → `revision`·버튼 확인 → `command` 실행. 기기 동작은 `INVALID_ACTION`, C2b 동작은 `COMMAND_UNAVAILABLE` |
| `app/presets/studio-one.json` (신규) | 읽기 전용 프리셋 `studio-one-default`(세 기기 모두 빈 "메인" 페이지) |
| `app/server.js` | `runKey`를 어댑터 쪽으로 옮기고 기존 `POST /api/press`는 같은 함수를 쓴다. §6의 C2a 경로 11개 추가. 새 API 오류에 `revision` 같은 추가 필드를 싣는 `err.extra` |
| `app/agent/http-guard.js`, `execution.js` | `ApiError`에 선택 인자 `extra`, `createRegistry`에 `list()` 추가(둘 다 기존 동작 불변) |
| `test/adapters.test.js`, `test/profiles.test.js` (신규), `test/server.test.js` | §10 C2a 시험 |

소스 추가는 **약 665줄**(신규 614 + 기존 수정 순증 약 50, 프리셋 JSON·테스트 제외)로 상한 700줄 안이다. 건드리지 않은 것: `key-injector.js`·`win-input.ps1`·`createQueue`·기존 `/api/*` 응답 모양·화면.

## 2. 검증

| 명령 | 결과 |
| --- | --- |
| `node --test test/*.test.js` | 94개 통과, 0 실패(기존 60 + 신규 34) |

| 시험 | 위치 | 확인한 것 |
| --- | --- | --- |
| A1 (H-ARCH-08) | adapters.test.js | 키 파일을 바꿔도 배치 파일 바이트가 같고 다음 누름에 새 키. 배치 파일에 `F19` 문자열 없음 |
| A2 (H-ARCH-08) | profiles.test.js | `phone` 저장이 `tablet`·`desktop` 내용과 `revision`을 바꾸지 않음 |
| A3·A4 (H-ARCH-09) | adapters.test.js | 어댑터 소스 `require` 검사 0건. 어긋난 `cid`는 저장·실행 모두 `ADAPTER_MISMATCH`, 키 입력 0회(파일을 직접 고친 경우 포함) |
| A5 | adapters·profiles | `fl-studio` 가져오기 성공, 누르면 `COMMAND_UNAVAILABLE` |
| A6 | adapters.test.js | 형식 오류·읽을 수 없는 키 파일·같은 `win` 키(수식 순서가 달라도)·중복 `cid`. 해당 OS와 `cid`만 막힘 |
| A7·A8 | profiles.test.js | 기기별·단일·한쪽만 있는 배치, 파일 없음, 손상 4종(`profiles/`·임시 폴더 없음, 바이트 동일). 쓰기 예외 뒤 흔적 없음·재시도 성공 |
| A9·A10 | profiles.test.js | §5.2 각 행, 경계값(40/41자, 20/21단계, 합 10000/10001ms, URL 2048/2049자), 가져오기 ID 재배정·자기 참조 |
| A11~A15 | server.test.js | UUID 아닌 `{id}`는 404이고 `profiles/` 폴더도 만들지 않음, 동시 저장 200+409, 같은 `requestId` 동시 두 번에 키 1회, 기기·미지원 동작, 마지막 프로파일 삭제 |
| A16 | server.test.js(기존) | T·K 시험 60개가 수정 없이 통과 |

**변이 확인 (되돌리면 통과):**

1. 명령 동작에 `key`를 함께 저장하게 바꿈 → A1·A7 실패.
2. 저장 검사의 `ownerOf` 비교와 누르기의 `owner !== profile.adapter` 비교를 제거 → A4·A9 실패.

실행 중 시험이 잡은 결함 1건: `read()`가 UUID 검사보다 먼저 이전(`ensure`)을 돌려 `../x` 요청이 `profiles/` 폴더를 만들었다. UUID 검사를 앞으로 옮겼다(A11).

## 3. 명세에서 달라진 점·판단

- **이전을 첫 목록 요청만이 아니라 모든 프로파일 접근에서 한다.** 목록 전에 `POST /profiles`가 오면 `profiles/`가 먼저 생겨 `layout.json`이 영영 옮겨지지 않는 틈이 있었다. 단 UUID가 아닌 `{id}`는 파일 시스템을 보기 전에 404다.
- **`vscode` 어댑터는 C2b 전까지 빈 자리표시다**(`TODO(stub)` 주석, 명령 0개). `vscode.*` 소유 판정과 `vscode` 프로파일 저장·가져오기가 C2a 시험(A4)에 필요해서 `index.js` 안에 둔다. VS Code 명령·Git 실행은 없다.
- `cid` 중복·키 충돌 경고는 같은 문구를 한 번만 로그에 남긴다(`commands()`가 요청마다 불려 로그가 쌓이지 않게).
- `press`의 지연 합계·개수 같은 범위 위반은 `INVALID_REQUEST`, URL 위반·위험한 하위 동작은 `INVALID_ACTION`으로 나눴다(A1 §4.3 정의 기준).
- 프리셋 파일에는 `presetId`와 `sourceProfileId: null`이 있다(명세 §5.5의 내보내기 모양에 ID만 더함).
- `.team_docs/하네스_엔지니어링_규칙.md`는 gitignore라 이 저장소 PR에 들어가지 않는다. 원본 `~/config/streamdeckstyle/team_docs/`의 H-ARCH-08·09를 "자동 — 시험 경로"로 바꿔 `~/config`에 커밋했다(`32a565d`, **push하지 않았다**).

## 4. 미실행 (명세 §11.1)

| 항목 | 이유 |
| --- | --- |
| 실제 `mapping.json` 필드·`cid` 중복(A1 §12) | 이 PC에 `out/mapping.json`이 없다(2026-12-09 `ls out` 확인). 사용자 PC·Mac에서 확인 필요. 시험은 가짜 mapping을 썼다 |
| 실제 Studio One·Mac에서 프로파일 버튼으로 키 전송 | DAW·Mac 없음. 확인 절차는 [C1b 결과](V1-C1b_키주입.md) §5 그대로 |
| Studio One 키 내보내기 가져오기 | 내보내기 파일 없음(Q2). 키 파일은 사람이 직접 편집한다 |
| 실제 서버 프로세스를 띄워 브라우저로 누르기 | 시험은 실제 HTTP 서버를 임시 폴더로 띄웠지만 브라우저·화면은 D1 범위다 |

## 5. 사용자 확인 방법 (키 파일)

`app/data/bindings/studio-one.json`을 만든다(없으면 mapping.json의 `key`가 mac 기본값, Windows는 모두 `available: false`).

```json
{ "version": 1, "bindings": { "<cid>": { "mac": "Command+Control+F19", "win": "Ctrl+Alt+F19" } } }
```

저장 후 에이전트를 다시 켜지 않아도 다음 누름부터 적용된다. 확인은 연결(`/pair.html`)한 브라우저에서 `/api/v1/commands?adapter=studio-one`의 `available`을 본다.

## 6. 다음: V1-C2b

[명세](../명세/V1-C2_구현명세.md) §7~§8·§10 C2b. 착수 때 §11.2의 공식 문서 세 가지(Windows URL 열기, `git status -z` 이름 바꾸기 형식, `execFile` timeout)를 확인한다. 이 PR이 머지된 뒤 시작한다.

## 7. PR #6 리뷰 반영

리뷰 기준 커밋은 `9b679fa`다. 세 지적을 회귀 테스트로 재현하고 수정했다.

| 지적 | 반영과 검증 |
| --- | --- |
| [중복 CID의 키 충돌 누락](https://github.com/choise-hun/stream/pull/6#discussion_r4853381197) | `app/agent/adapters/studio-one.js`는 중복 CID의 각 항목에 현재 OS의 키 우선순위를 적용한다. 선택된 키가 다른 CID와 같으면 양쪽을 막는다. A6 회귀는 macOS 매핑 기본 키, macOS 재정의, Windows 명시 키와 충돌 명령의 입력 0회를 확인한다. |
| [저장된 배치의 구조 검사 누락](https://github.com/choise-hun/stream/pull/6#discussion_r4853381208) | `app/agent/profiles.js`는 각 기기 배치를 기존 구조 검사기로 확인한다. 현재 PC의 명령 등록 상태와 파일 구조는 별개로 다룬다. HTTP 회귀는 페이지·격자·폴더·버튼 동작·리비전 손상에서 목록 제외, 조회·저장·누르기 `500 STORAGE_CORRUPT`, 파일 바이트 보존과 입력 0회를 확인한다. |
| [대기 중 원 요청 취소로 재전송 응답 누락](https://github.com/choise-hun/stream/pull/6#discussion_r4853381215) | `app/server.js`는 연결이 끊긴 응답만 생략한다. 연결이 살아 있는 중복 요청은 `500 INTERNAL`을 받고, 같은 ID로 이후 재시도할 수 있다. A13 HTTP 회귀는 실제 로컬 소켓으로 재전송 응답, 취소된 키 입력의 실행 0회, 재시도 1회를 확인한다. |

- 수정 전 `node --test --test-name-pattern='중복 CID의 키|원 요청이 대기 중|구조가 손상된 프로파일' test/adapters.test.js test/server.test.js`에서 3건 모두 실패했다. 각각 충돌 명령이 활성화됐고, 재전송 응답이 시간 내 오지 않았고, 손상 파일이 목록에 포함됐다.
- 수정 후 `node --test test/*.test.js`는 Windows Node 22.23.5와 26.8.1에서 각각 97개 통과했다. 실제 키 주입·Studio One·Mac·브라우저 검증은 §4와 같다.
