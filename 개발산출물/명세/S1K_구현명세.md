# S1K 구현 명세 — Studio One Mac 키 가져오기 (`.keyscheme`)

> 2026-12-18 · Claude(시니어) · 기준 `main` `a33f85a` · 상태: **U1~U4 추천안(A) 승인·구현 승인(사용자 2026-12-18) — S1K-1 착수 대기**
> 진행 파일: [진행_S1K.md](../진행_S1K.md) · 계획: [상용 서비스 계획](../../계획/상용_서비스_계획.md) S1K
> 상위 원천: [V1-B1 결정서](../결과/V1-B1_단축키방안.md) §4 S1(a+d), [V1-C2 명세](V1-C2_구현명세.md) §4.2·Q2, [Mac 실기 확인](../결과/V1-C_Mac_실기_확인.md), 사용자 결정 2026-12-09(Windows 동결·Mac 파일만으로 착수)

## 0. Step 분할과 담당

| Step | 범위 | 담당 | 선행 | 예상 diff |
| --- | --- | --- | --- | --- |
| S1K-1 | `.keyscheme` 읽기·대조·추천(순수 함수) + 적용(키 파일 쓰기) + 명령줄 도구 + 단위 시험. **착수 첫 작업은 실제 파일 형식 확인(§1 G1)** | [시니어] — 신뢰할 수 없는 파일 파싱, 실제 파일 형식이 가정과 다를 때의 판단, 서버가 동시에 읽는 키 파일 쓰기 | 이 명세 승인, Mac에서 실제 `.keyscheme` 접근 | ~550줄(코드 ~300 + 시험 ~250) |
| S1K-2 | Mac 앱 서버 관리 창 `키 가져오기…` → 파일 선택 → 미리보기 → 적용, 실기 확인(DAW 키 변경 → 가져오기 → iPhone에서 누르기) | [시니어] — 기존 창 배치 변경(§1.2 질문 ①), 실제 Studio Pro·실기기 확인 | S1K-1 머지 | ~200줄 |
| S1K 관문 | 적대적 리뷰(하네스 §5) + 사용자 실기 확인 | 리뷰어(Codex·GPT) + 사용자 | S1K-2 머지 | — |

- **분할 근거(§1.2):** 합치면 ~750줄로 상한(600~700줄)을 넘는다. S1K-1은 명령줄 도구와 `node --test`로, S1K-2는 Mac 앱 화면과 실기로 각각 독립 검증된다. 둘 다 하한(100~150줄) 이상이다.
- **전체 회귀:** S1K는 하위 분할 없는 중간 step 2개다. 각 step의 주니어 4단계에서 `npm test`를 한 번씩, `npm run test:e2e`는 S1K-2 4단계에서 한 번 돌린다(웹 화면은 바꾸지 않으므로 회귀 확인용).
- **두 Step 모두 Mac에서 구현한다.** 실제 `Studio Pro.keyscheme`·Studio Pro 8·Mac 앱 빌드가 Mac에만 있다(§1 P3).

## 1. 전제 (직접 열어 확인한 것만)

| P# | 전제 | 근거 file:line | 확인 |
| --- | --- | --- | --- |
| P1 | ① 격리: Studio One 키 표·injector는 `studio-one.js` 안에만 있고 child_process·다른 어댑터를 가져오지 않는다. 새 모듈도 같은 경계를 지킨다(불변식 7, H-ARCH-09) | `app/agent/adapters/studio-one.js:3-5`, `test/adapters.test.js:76-77` | 확인 |
| P2 | ① 키는 PC의 `bindings/studio-one.json`에만 두고 화면·API로 받지 않는다(C2-D4). 형식 `{ version: 1, bindings: { <cid>: { mac, win } } }` | `개발산출물/명세/V1-C2_구현명세.md:41`, 같은 파일 §4.2(:103-116) | 확인 |
| P3 | 실제 `Studio Pro.keyscheme` 파일은 **이 Windows PC와 저장소에 없다**(Mac에만 있음). 알려진 것은 `<Command><Key name="Command+Control+F19"/>` 모양뿐이고 `Command`의 속성(이름·분류)·루트 요소·인코딩·한 명령의 키 여러 개 여부는 **미확인** | `개발산출물/결과/V1-C_Mac_실기_확인.md:21,33`, 2026-12-18 `find ~ D:\streamdeckstyle -iname "*.keyscheme"` 결과 0건 | **미확인 → G1** |
| P4 | 매크로 명령 이름과 `mapping.json`의 `name`(플러그인 이름)의 관계는 **미확인**. 실기에서 F19로 삽입된 것은 `DD Comp DIODE-609` 매크로였다. `mapping.json`은 레포 밖 생성기 산출물이고 이 PC에 없다 | `개발산출물/결과/V1-C_Mac_실기_확인.md:30`, `app/server.js:36` | **미확인 → G1** |
| P5 | ② 서버는 `commands()`·`execute()`마다 키 파일을 다시 읽는다. 쓰기 중 반쯤 쓴 파일을 읽지 않도록 임시 파일 → `rename`으로 쓴다(기존 패턴) | `app/agent/adapters/studio-one.js:57-59`, `app/server.js:77-88`, `app/agent/profiles.js:211-213`, `app/agent/pairing.js:46-48` | 확인 |
| P6 | ② 키 파일이 JSON이 아니면 서버는 `null`을 돌려 `mac`은 `mapping.json`만 쓰고 파일을 고치지 않는다. 가져오기도 손상 파일을 덮지 않는다 | `app/server.js:76-88`, `app/agent/adapters/studio-one.js:76` | 확인 |
| P7 | ③ 재사용 심볼: `KEY_CODES`·`MODIFIERS`(Mac: `Command`·`Shift`·`Option`·`Control`, 키 F1~F20·A~Z·기호 일부), `parseCombo(keys, mods, combo)` | `app/agent/execution.js:6-14,33-39,127-131` | 확인 |
| P8 | ③ 적용 키 결정 규칙: Mac은 키 파일 `mac` → 없으면 `mapping.json` `key`. 같은 조합이 여러 `cid`에 있으면 모두 실행 불가 | `app/agent/adapters/studio-one.js:76-102` | 확인 |
| P9 | ③ Mac 앱 데이터 폴더 = `~/Library/Application Support/DAW Deck/data`(서버에 `SDS_DATA_DIR`로 전달) → 키 파일 = `<data>/bindings/studio-one.json`. 매핑 경로는 앱이 찾은 `resolvedMappingPath` | `macos/DAWDeckMac.swift:966-968,1024,1069-1073`, `app/server.js:48` | 확인 |
| P10 | ③ Mac 앱은 `app/agent`를 통째 복사하므로 `app/agent/` 아래 새 파일은 빌드 스크립트 변경 없이 묶인다. Swift 파일은 `swiftc` 목록에 직접 적어야 한다 | `macos/build_mac.sh:17-23,81` | 확인 |
| P11 | ③ Mac 앱의 Node 찾기·외부 프로세스 실행 패턴(`findNodeExecutable`, `Process` + `Pipe` + 시간 제한) | `macos/DAWDeckMac.swift:929`, `macos/RepoStore.swift:104-120` | 확인 |
| P12 | ④ 열린 PR 0건, 활성 진행 파일 없음(2026-12-18 `gh pr list --state open` 빈 결과, `개발산출물/진행_*.md` 없음) | 명령 결과 | 확인 |
| P13 | ⑤ 메뉴얼 항목: 새 API·DB 없음. **새 파일 경로 2개(`app/agent/adapters/studio-one-keyscheme.js`, `app/agent/import-keys-cli.js`)와 Node↔Swift 내부 계약(§4.4)** 을 추가한다. 기존 `/api/*`·`/api/v1/*` 응답, 키 파일 형식, export 이름은 바꾸지 않는다 | — | 이 명세 승인으로 확정 |
| P14 | 문서 §4 필수 확인: ① CSS·② React 단정 — 해당 없음(웹 화면 변경 없음, 프론트는 바닐라 JS). ③ 응답 필드 — 새 HTTP 응답 없음. 기존 `GET /api/v1/commands`의 Studio One 항목 필드는 `cid·adapter·name·vendor·format·available·needsConfirm·needsRepo`이고 `reason`은 없다 | `app/agent/adapters/studio-one.js:124-133`, `app/server.js:212-216` | 확인 |

**G1 (S1K-1 착수 관문, Mac, 읽기 전용):** 구현 전에 실제 `Studio Pro.keyscheme`와 `~/Library/Application Support/Fender/Studio Pro 8/user.keyscheme`를 열어 아래를 진행 파일 §1에 기록한다. 결과가 §2 가정(H1~H4)과 다르면 **코드를 쓰기 전에 멈추고** 차이와 수정 제안을 사용자에게 묻는다.

| 가정 | 내용 | 다를 때 |
| --- | --- | --- |
| H1 | UTF-8(BOM 허용) XML이고, 명령마다 `<Command …>` 요소 안에 `<Key name="…"/>`가 0개 이상 있다 | 실제 구조로 §3.1 파서 범위를 다시 정한다 |
| H2 | `Command`에 사람이 읽는 이름 속성(예: `name`·`title`)이 있고 매크로 명령에 분류 속성(예: `category="Macros"`)이 있다 | 이름 속성 이름을 D3에 고정한다 |
| H3 | 플러그인 매크로 명령 이름을 §3.2 정규화하면 `mapping.json`의 `name`과 같다 | 실제 규칙(예: 접두어 `DD Comp `)을 사용자 확인 뒤 D4에 고정한다. 임의 부분 일치 금지 |
| H4 | 키 이름 수식은 `Command`·`Control`·`Shift`·`Option`(또는 `Alt`), 키는 `F1`~`F20`·영문자 대문자다 | D5 변환표를 실제 표기로 고친다 |

측정값: 전체 `Command` 수, `Key` 있는 명령 수, 매크로 명령 수, `mapping.json` 118개 중 (a) 현재 적용 키가 DAW에 있는 수, (b) 그 키의 DAW 명령 이름이 H3로 일치하는 수, (c) 이름 일치 명령이 있는 수. 원본 파일은 저장소에 넣지 않는다(D9).

## 2. 결정 (D표)

| D# | 결정 | 이유 |
| --- | --- | --- |
| D1 | 대상은 **Mac만**. 키 파일의 `mac`만 쓰고 `win`·다른 키·모르는 필드는 그대로 둔다 | 사용자 2026-12-09 Windows 동결. C2 Q2의 "Windows·Mac 각 1개"보다 최신 지시 우선(H-DOC-06) |
| D2 | 가져오기는 **읽기 → 미리보기 → 확인 후 적용** 두 번 실행이다. 기본은 미리보기(`--apply` 없으면 파일을 쓰지 않는다) | B1 S1 "모호하면 사용자가 확인". 되돌리기 어려운 쓰기 전 확인(F3) |
| D3 | 명령 이름 = `Command`의 G1에서 확인한 이름 속성(기본 가정 `name`). 분류 속성은 미리보기 표시에만 쓴다 | H2 |
| D4 | `cid` ↔ DAW 명령 대조는 **이름 완전 일치(§3.2 정규화 뒤)만**. 부분 일치·유사도 금지 | 잘못 붙으면 다른 플러그인이 삽입된다. 모호함은 사용자에게 넘긴다 |
| D5 | 키 이름 변환: 수식 `Command`→`Command`, `Control`·`Ctrl`→`Control`, `Option`·`Alt`→`Option`, `Shift`→`Shift`. 키는 `KEY_CODES`에 있는 이름만 보낼 수 있는 키다. 그 밖의 키(`Left Arrow` 등)는 "보낼 수 없는 키"로 분류하되 충돌 검사에는 넣는다. 비교는 수식을 정렬한 서명으로 한다 | H4, `execution.js:6-14` |
| D6 | 상태 판정은 §3.3 표 하나로 한다. 키 파일을 바꾸는 상태는 `changed`뿐이다 | 쓰기 범위를 최소로 |
| D7 | 추천 키(B1 d): `missing`·`conflict`에만 붙인다. 순서는 §3.4 고정. **추천은 키 파일에 쓰지 않는다**(DAW에 아직 없는 키이므로). 사용자가 DAW에 지정 → 다시 가져오기 | B1 §3 흐름(지정 → 내보내기 → 가져오기) |
| D8 | 쓰기: 기존 키 파일을 `studio-one.json.bak`으로 한 세대 복사 → `studio-one.json.tmp`에 쓰기 → `rename`. 손상(JSON 아님·모양 틀림) 키 파일이면 쓰지 않고 `BINDINGS_CORRUPT` | P5·P6. 되돌리기 수단 확보 |
| D9 | 시험 자료는 실제 파일을 줄여 **이름을 가상 값으로 바꾼 합성 파일**로 만든다. 사용자 원본·`mapping.json`은 커밋하지 않는다 | 개인 설정 파일. 저장소 공개 범위 미확인 |
| D10 | 화면·API로 키를 받지 않는다. 가져오기 진입은 Mac 앱 서버 관리 창(U1-A 확정) | C2-D4, 불변식 1 |
| D11 | `.keyscheme` 입력 한도 5 MiB, `Command` 2만 개, 속성 값 1,024자. 넘으면 `KEYSCHEME_TOO_LARGE`. DTD·외부 엔티티는 처리하지 않고 `<!DOCTYPE`가 있으면 `KEYSCHEME_INVALID` | 신뢰할 수 없는 파일. 외부 엔티티 확장 차단 |

## 3. 규칙

### 3.1 파서 범위 (`parseKeyscheme`)

- BOM 제거 → `<?xml …?>`·주석 건너뜀 → 요소 시작/끝/빈 요소와 큰따옴표·작은따옴표 속성만 읽는다. 텍스트 노드는 버린다.
- 엔티티는 `&amp; &lt; &gt; &quot; &apos; &#N; &#xN;`만 푼다. 그 밖의 `&이름;`은 `KEYSCHEME_INVALID`.
- 결과: `[{ name, category, keys: [원문 키 문자열…] }]`, 문서 순서. `Key` 요소의 `name` 속성만 키로 본다. 이름 속성이 없는 `Command`는 `name: ""`.
- 여는/닫는 태그 짝이 안 맞거나 `Command`가 0개면 `KEYSCHEME_INVALID`.

### 3.2 이름 정규화

`NFC` → 앞뒤 공백 제거 → 연속 공백 1칸 → 대소문자 구분 없음(`toLowerCase`). 빈 문자열은 어느 것과도 일치하지 않는다.

### 3.3 상태 판정 (`cid`마다, `mapping.json` 순서)

`current` = P8 규칙의 현재 적용 Mac 키(없거나 형식 틀리면 `null`). `named` = 이름이 일치하는 DAW 명령들. `byName` = `named`의 보낼 수 있는 키 목록(서명 기준 중복 제거). `owner` = `current` 서명을 가진 DAW 명령들.

| 순서 | 조건 | 상태 | 키 파일 |
| --- | --- | --- | --- |
| 1 | `mapping.json`에서 `cid` 중복이거나 `cid`가 문자열이 아님 | `skipped` | 그대로 |
| 2 | `current`가 `byName`에 있고, 그 키를 `named` 밖의 다른 DAW 명령이 쓰지 않음(매핑 밖 명령 포함, 서명 기준) | `matched` | 그대로 |
| 2-1 | `current`가 `byName`에 있지만 `named` 밖의 다른 DAW 명령도 그 키를 씀 | `conflict` (`daw` = `current`, `dawCommand` = 그 명령, `suggest`) | 그대로 |
| 3 | `named`가 정확히 1개 명령이고 `byName`이 정확히 1개이며, 그 키를 `named` 밖의 다른 DAW 명령이 쓰지 않음(`mapping.json`에 없는 명령 포함, 서명 기준) | `changed` (`daw` = 그 키) | `mac` = `daw` |
| 3-1 | 위와 같지만 그 키를 `named` 밖의 다른 DAW 명령이 씀 | `conflict` (`daw` = 그 키, `dawCommand` = 그 명령, `suggest`) | 그대로 |
| 4 | `named`가 2개 이상 명령이고 `byName`이 1개 이상(보낼 수 없는 키만 가진 중복 이름 명령 포함), 또는 `byName`이 2개 이상 | `ambiguous` | 그대로 |
| 5 | 이름 일치 명령은 있는데 보낼 수 있는 키가 0개, 보낼 수 없는 키만 있음 | `unsupported` | 그대로 |
| 6 | `owner`가 1개 이상(다른 이름의 DAW 명령이 `current`를 씀) | `conflict` (+`dawCommand`, `suggest`) | 그대로 |
| 7 | 그 밖 | `missing` (+`suggest`) | 그대로 |

**앱 안 충돌:** 3번 결과 적용 뒤의 키가 다른 `cid`의 적용 뒤 키와 같으면 해당 `changed`를 모두 `app-conflict`로 바꾸고 쓰지 않는다(R8-5, C2-D5와 같은 기준). 거절된 `changed`는 원래 키(`current`)를 그대로 유지하므로 새 충돌을 만들 수 있다. 그래서 이 검사는 **더 거절할 항목이 없을 때까지 유지된 키 기준으로 반복**한다(예: A=X→Y, B=Y→Z, C=W→Z이면 1차에 B·C가 거절되고 B가 Y를 유지하므로 2차에 A도 거절).

### 3.4 추천 키 순서 (D7)

1. `current`가 DAW 어느 명령에도 없고 다른 `cid`의 적용 뒤 키와 겹치지 않으면 `current`.
2. 아니면 키 `F13`→`F20`, 각 키마다 수식 `Command+Control`, `Command+Option`, `Control+Option`, `Command+Shift`, `Control+Shift`, `Option+Shift`, `Command+Control+Option`, `Command+Control+Shift`, `Command+Option+Shift`, `Control+Option+Shift`, `Command+Control+Option+Shift` 순으로, DAW·다른 `cid`·이번 실행에서 이미 추천한 키와 겹치지 않는 첫 조합. 다 쓰였으면 `suggest: null`.

## 4. 파일·시그니처·계약

### 4.1 파일 목록

| 경로 | 신규/수정 | Step | 하는 일 |
| --- | --- | --- | --- |
| `app/agent/adapters/studio-one-keyscheme.js` | 신규 | 1 | 파싱·대조·추천·적용(파일 I/O는 주입한 `fs`로) |
| `app/agent/import-keys-cli.js` | 신규 | 1 | 명령줄 진입점. 인자 검사 → 위 모듈 호출 → 표준 출력에 JSON 한 줄 |
| `test/keyscheme.test.js` | 신규 | 1 | §6 K1~K19 |
| `test/fixtures/studio-one/sample.keyscheme` | 신규 | 1 | D9 합성 파일(G1에서 확인한 실제 구조를 따름) |
| `macos/KeyImport.swift` | 신규 | 2 | CLI 실행(시간 제한 20초)·JSON 해석(`Codable`) |
| `macos/DAWDeckMac.swift` | 수정 | 2 | 서버 관리 창 "Studio One 키" 줄, 파일 선택·미리보기·적용 알림 |
| `macos/build_mac.sh` | 수정 | 2 | `swiftc` 목록에 `KeyImport.swift` 추가(:23) |

목록 밖 파일(`studio-one.js`, `server.js`, `app/public/*`, `mapping.json` 생성기)은 고치지 않는다.

### 4.2 export (`studio-one-keyscheme.js`)

```text
parseKeyscheme(text: string) -> Array<{ name: string, category: string, keys: string[] }>   // 실패 시 KeyschemeError
toMacCombo(dawKey: string) -> { combo: string|null, signature: string|null }              // combo=null이면 보낼 수 없는 키, signature=null이면 해석 불가
planImport({ commands, mapping, bindings }) -> { summary, items }                        // 순수 함수
applyPlan({ plan, bindingsPath, fs }) -> { written: number, backupPath: string|null }    // D8
class KeyschemeError extends Error { code: string }
```

`bindings`는 서버 `loadBindings()`와 같은 해석(`{}`·객체·`null`=손상)이다. `applyPlan`은 `changed`만 쓴다.

### 4.3 명령줄

```text
node app/agent/import-keys-cli.js --keyscheme <파일> --mapping <mapping.json> --bindings <studio-one.json> [--apply --fingerprint <미리보기 값>]
```

- 인자는 이 다섯 개만(`--apply`와 `--fingerprint`는 함께만). 경로는 그대로 `fs`로 연다(셸 없음). 종료 코드: 성공 0, 실패 1.
- 표준 출력은 항상 JSON 한 줄. 사람용 로그는 표준 오류로만.
- **미리보기 고정:** 세 입력 파일(`.keyscheme`·`mapping.json`·키 파일; 키 파일이 없으면 "없음" 표시)을 각각 한 번만 읽어 그 바이트로 SHA-256 `fingerprint`를 만든다. `--apply`는 입력을 다시 읽어 값이 `--fingerprint`와 다르면 아무것도 쓰지 않고 `INPUT_CHANGED`로 끝낸다. 같으면 **검사에 쓴 그 바이트**로 계획을 세워 쓴다(검사와 계획 사이에 다시 읽지 않는다). 앱은 미리보기가 보여 준 값을 그대로 넘긴다.

### 4.4 출력 JSON (Node → Swift 내부 계약)

성공:

```json
{ "ok": true, "applied": false, "fingerprint": "<sha256 16진수 64자>", "bindingsPath": "…/studio-one.json", "backupPath": null,
  "summary": { "total": 118, "matched": 0, "changed": 0, "ambiguous": 0, "unsupported": 0, "conflict": 0, "missing": 0, "appConflict": 0, "skipped": 0 },
  "items": [ { "cid": "{…}", "name": "플러그인", "status": "changed", "current": "Command+Control+F19", "daw": "Command+Option+F19", "dawCommand": null, "suggest": null } ] }
```

- `items`는 `matched`를 뺀 항목만, `mapping.json` 순서. 모든 필드는 항상 있고 없으면 `null`.
- `--apply`면 `applied: true`, `backupPath`는 기존 파일이 없었으면 `null`.

실패: `{ "ok": false, "code": "<코드>", "error": "<한국어 문구>" }` — §5의 코드만.

## 5. 검증·에러 표

| 조건 | code | `error` 문구 |
| --- | --- | --- |
| 인자 누락·모르는 인자·`--apply`와 `--fingerprint` 한쪽만 | `INVALID_ARGS` | 사용법: --keyscheme --mapping --bindings [--apply --fingerprint] |
| `--apply` 때 입력 파일 지문이 미리보기와 다름 | `INPUT_CHANGED` | 미리보기 뒤에 파일이 바뀌었어요. 다시 미리보기를 하세요. |
| `.keyscheme`를 읽을 수 없음 | `KEYSCHEME_UNREADABLE` | 키 파일을 열 수 없어요. 파일을 다시 고르세요. |
| 5 MiB·명령 2만 개·속성 1,024자 초과 | `KEYSCHEME_TOO_LARGE` | 키 파일이 너무 커요. Studio One에서 내보낸 파일인지 확인하세요. |
| XML 짝 불일치·`Command` 0개·`<!DOCTYPE`·모르는 엔티티 | `KEYSCHEME_INVALID` | Studio One 키 파일 형식이 아니에요. |
| `mapping.json` 없음·JSON 아님·배열 아님 | `MAPPING_UNREADABLE` | 플러그인 목록(mapping.json)을 읽을 수 없어요. |
| 키 파일 JSON 아님·`bindings`가 객체 아님 | `BINDINGS_CORRUPT` | 기존 키 파일이 손상돼 바꾸지 않았어요. 파일을 옮긴 뒤 다시 시도하세요. |
| 백업·임시 쓰기·`rename` 실패 | `WRITE_FAILED` | 키 파일을 저장하지 못했어요. 기존 파일은 그대로예요. |
| (Swift) Node 없음·20초 초과·출력이 JSON 아님 | — | 가져오기를 실행하지 못했어요. 서버 로그를 확인하세요. |

`BINDINGS_CORRUPT`는 미리보기에서도 낸다(적용할 수 없는 상태를 미리 알린다). 쓰기 실패 시 `.tmp`를 지운다.

## 6. 시험 (S1K-1: `node --test test/keyscheme.test.js`)

| ID | 준비 | 기대 | 잡을 버그 |
| --- | --- | --- | --- |
| K1 | 합성 파일 | 명령 수·이름·분류·키가 문서 순서대로 | 속성 따옴표 종류·빈 요소 누락 |
| K2 | `&amp;`·`&#x41;` 들어간 이름 | 풀린 문자열 | 엔티티 미처리 |
| K3 | `<!DOCTYPE`·`&ext;`·닫는 태그 누락·`Command` 0개 | 각각 `KEYSCHEME_INVALID` | 외부 엔티티 확장, 망가진 파일 통과 |
| K4 | 5 MiB+1 바이트, 명령 20,001개 | `KEYSCHEME_TOO_LARGE` | 거대 입력 처리 |
| K5 | `Ctrl+Alt+F13`·`Command+Left Arrow` | `Control+Option+F13`/보낼 수 없는 키(서명 있음) | 수식 별칭 누락, 보낼 수 없는 키를 충돌 검사에서 빼먹음 |
| K6 | 현재 키 = DAW 같은 이름 명령 키 / 같은 키를 매핑 밖 DAW 명령도 씀 | `matched`, 출력 `items`에 없음 / `conflict`(`dawCommand` = 그 명령), `items`에 있음 | 일치 항목 덮어쓰기, 공유 키를 조용히 통과 |
| K7 | DAW에서 같은 이름 명령이 다른 키 1개 | `changed`, 적용 후 `mac`만 바뀌고 `win`·다른 `cid`·모르는 필드 보존 | `win` 삭제, 파일 통째 재작성으로 남의 값 손실 |
| K8 | 같은 이름 명령 2개, 다른 키 / 같은 이름 명령 2개 중 하나만 보낼 수 있는 키 | 둘 다 `ambiguous`, 쓰지 않음 | 첫 번째를 임의 선택, 키 없는 명령을 무시하고 유일한 키를 자동 채택 |
| K9 | 현재 키를 다른 이름의 DAW 명령이 씀 / 현재 A=X, DAW A=Y·B=Y(B는 `mapping.json`에 없음) | `conflict` + `dawCommand` + `suggest` (둘 다, 후자는 B가 `dawCommand`, 쓰지 않음) | 다른 명령을 실행하는 키를 그대로 통과, 매핑 밖 명령과의 공유 키 채택 |
| K10 | DAW에 이름·키 모두 없음, 현재 키 비어 있음 | `missing`, `suggest` = 현재 키 | 추천을 키 파일에 씀 |
| K11 | 두 `cid`의 `changed` 결과 키가 같음 | 둘 다 `app-conflict`, 쓰지 않음 | 앱 안 중복 키 생성(R8-5) |
| K18 | 현재 A=X·B=Y·C=W, DAW 쪽 A=Y·B=Z·C=Z | B·C·A 모두 `app-conflict`, 쓰는 항목 0, 적용 후 키 파일에 중복 키 없음 | 거절 뒤 유지된 키와의 연쇄 충돌(1회 검사) |
| K12 | 추천 후보가 DAW·다른 `cid`에 일부 사용 | §3.4 순서의 첫 빈 조합, 한 실행 안 추천 중복 없음 | 추천끼리 충돌 |
| K13 | 키 파일 없음 → `--apply` | 새 파일 `{ version: 1, bindings }`, `backupPath: null` | 디렉터리 없을 때 실패 |
| K14 | 손상 키 파일 → 미리보기·`--apply` | 둘 다 `BINDINGS_CORRUPT`, 파일 바이트 불변 | 손상 파일 덮어쓰기 |
| K15 | `rename` 실패하는 가짜 `fs` | `WRITE_FAILED`, 원본 불변, `.tmp` 없음 | 반쯤 쓴 파일 |
| K16 | CLI: 인자 누락·`--apply`만(지문 없음)·`--apply` 없음 | `INVALID_ARGS` 종료 1 / 같음 / 키 파일 미변경·종료 0·표준 출력 JSON 한 줄·`fingerprint` 포함 | 미리보기에서 쓰기 |
| K19 | 미리보기 지문을 받은 뒤 `.keyscheme`·`mapping.json`·키 파일 각각 1바이트 변경 → `--apply` | 각각 `INPUT_CHANGED`, 키 파일 바이트 불변 / 변경 없으면 정상 적용 | 확인한 계획과 다른 계획 적용 |
| K17 | `studio-one-keyscheme.js` 소스 | `child_process`·`key-injector`·`vscode`·`fl-studio` 미참조 | 어댑터 경계 누수(H-ARCH-09) |

S1K-1 실물 확인(Mac): G1 측정값 기록 + 실제 파일로 CLI 미리보기 1회(요약만 기록, 이름 목록은 결과 파일에 넣지 않음).

## 7. S1K-2 화면 계약 (Mac 앱, U1·U2 추천안 기준)

| 요소 | 내용 |
| --- | --- |
| 위치 | 서버 관리 창, `저장소` 줄 바로 위에 한 줄: 회색 머리말 `Studio One 키` + 버튼 `키 가져오기…` + 상태 글 (`DAWDeckMac.swift:220-230` 저장소 줄과 같은 모양) |
| 상태 글 | 처음 `가져온 적 없음` / 실행 중 `읽는 중…`(버튼 비활성) / 적용 후 `마지막 적용: N개 바뀜 · HH:mm` |
| 파일 선택 | `NSOpenPanel`, 확장자 `keyscheme`만, 시작 폴더 `~/Library/Application Support/Fender/Studio Pro 8/`(없으면 홈). 취소 = 아무 일 없음 |
| 미리보기 | `NSAlert` 제목 `키 가져오기 미리보기`, 본문 `바뀜 N · 그대로 N · DAW에 없음 N · 다른 명령이 씀 N · 고를 수 없음 N · 보낼 수 없음 N`, 보조 뷰(스크롤 텍스트, 최대 높이 240pt)에 `matched` 외 항목 `이름 — 상태 — 현재 → DAW / 추천` 한 줄씩. 버튼: `changed` > 0이면 `적용`·`취소`, 아니면 `닫기` |
| 적용 | 미리보기가 준 `fingerprint`를 붙여 `--apply` 재실행(`INPUT_CHANGED`면 "다시 미리보기" 알림) → 성공 알림 `N개 키를 바꿨어요. 이전 파일은 studio-one.json.bak에 남겼어요.` + 서버 로그 한 줄. 서버 재시작 없음(P5) |
| 실패 | §5 `error` 문구를 그대로 `NSAlert`로 |
| 매핑 없음 | `resolvedMappingPath`가 없으면 버튼 비활성 + 상태 글 `mapping.json이 없어 가져올 수 없어요` |

실기 수용(S1K-2): ① Studio Pro에서 플러그인 매크로 1개의 키를 다른 조합으로 바꿈 → `user.keyscheme` 선택 → 미리보기 `바뀜 1` → 적용 → iPhone에서 그 버튼 → 해당 플러그인 삽입. ② 같은 파일로 다시 가져오기 → `바뀜 0`. ③ B1 §3 기준 단계 수 재측정(R8-3) 기록.

## 8. 금지

- 부분 일치·유사도로 `cid`를 붙이지 않는다(D4). 추천 키를 키 파일에 쓰지 않는다(D7).
- `mapping.json`·DAW 설정 폴더 파일을 쓰지 않는다(읽기 전용). `win` 값을 만들거나 지우지 않는다(D1).
- XML 라이브러리 등 의존성 추가 금지(`package.json` 런타임 의존성 0 유지). 셸 문자열로 CLI를 부르지 않는다(Swift `Process.arguments` 배열).
- 웹 화면·`/api/*` 경로 추가 금지(D10). 사용자 원본 `.keyscheme`·`mapping.json` 커밋 금지(D9).

## 9. 사용자 결정 항목

**결정(사용자 2026-12-18): U1~U4 모두 추천안 A.** §7 화면 계약과 D8 백업은 이 결정 기준으로 확정이다.

| U# | 질문 | 추천 | 대안 |
| --- | --- | --- | --- |
| U1 | 가져오기를 어디서 실행할까요? | **A. Mac 앱 서버 관리 창 `키 가져오기…`**(저장소 추가와 같은 자리, 키는 PC에만 — C2-D4) | B. 터미널 명령만(S1K-2 생략, 가장 작음) · C. 기기 웹 화면 업로드(새 API 필요, C2-D4와 충돌 — 비추천) |
| U2 | 읽을 파일은? | **A. 파일 선택 창(시작 폴더 = Studio Pro 8 설정 폴더)** — 내보낸 사본·현재 `user.keyscheme` 둘 다 고를 수 있음 | B. 현재 `user.keyscheme`를 자동으로 읽기(선택 단계 0, 대신 다른 스킴을 쓰는 경우 놓침) |
| U3 | DAW에서 그 키를 다른 명령이 쓰는 경우(`conflict`)는? | **A. 미리보기에 알리고 추천 키만 보여 준다(쓰지 않음)** | B. 그 버튼을 실행 불가로 막는다 — 키 파일 형식 변경(계약 변경)이 필요 |
| U4 | 적용 전 백업 | **A. `.bak` 한 세대 유지** | B. 백업 없음 |
