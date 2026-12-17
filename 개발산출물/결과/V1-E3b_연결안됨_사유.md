# V1-E3b 연결 안 됨 사유 검증

- 2026-12-17 · macOS · Apple Silicon · Node 24 · 기준 `main` `6257369` (E3a PR #25 머지)
- 브랜치: `feat/v1-e3b-reason` · 구현: Claude(시니어) · 4단계 검증·문서·PR 마무리: Gemini(주니어)
- [구현 명세 §3·§5·§7(B1~B8)·§8](../명세/V1-E3_구현명세.md#5-v1-e3b--연결-안-됨-사유)

## 1. 변경 파일

| 파일 | 구분 | 내용 |
| --- | --- | --- |
| `app/agent/adapters/vscode.js` | 수정 | `commands()` 응답에 `reason`(\`NO_REPOS\`, \`CONFIG_DIR_MISSING\`, \`CLI_OR_SKILL_MISSING\`, \`null\`) 추가 및 저장소 작업 트리 검사 1회로 최적화 |
| `app/public/app.js` | 수정 | `disabledInfo()` 사유별 키 문구·안내 줄 반영, `refreshCommands()`(진행 중 Promise 공유·`cmdsSeq`·늦은 응답 폐기·입력 중 렌더 생략) 추가, 비활성 키 누름·`COMMAND_UNAVAILABLE`·편집 진입 연결 |
| `app/public/edit.js` | 수정 | 편집 설정의 저장소 칸에 고를 저장소가 없을 때 `.note` 한 줄 안내 표시 |
| `app/public/profiles.js` | 수정 | 명세 §3 밖 1줄 수정 — `fetchCommands`의 `ok` 필드가 `S`에 섞이지 않도록 `cmds`·`repos`·`reposError`만 반영 |
| `test/vscode-adapter.test.js` | 수정 | B1(`reason` 우선순위·`available` 유지)·B2(저장소 검사 1회) 단위 시험 추가 |
| `test/server.test.js` | 수정 | B3(저장소 이동·`repos.json` 손상 시 `NO_REPOS` 및 `/repos` 500)·B4(Studio One 응답 불변) 확인 |
| `test/e2e/deck.spec.js` | 수정 | B5~B8 E2E 13개 추가(주니어 4단계에서 `waitForTimeout` 2건을 `waitForResponse`로 교체) |

## 2. 검증 결과

> **전체 회귀:** 전체 회귀 미실행 — V1-E3c 4단계에서 일괄 실행 예정

| 항목 | 명령·방법 | 결과 |
| --- | --- | --- |
| 단위·서버 시험 (B1~B4, 시니어 실행) | `node --test test/vscode-adapter.test.js test/server.test.js` | 94개 통과, 실패 0 (신규 B1·B2, 기존 시험에 B3 단언 추가, B4는 기존 Studio One `deepEqual` 통과) |
| E2E 시험 (B5~B8, 시니어 실행) | `npx playwright test test/e2e/deck.spec.js` | 38개 통과, 실패 0 (신규 13개) |
| 변이 1건 (시니어 실행) | `refreshCommands`의 진행 중 조회 공유를 제거 | B7 실패 확인 후 원복하여 통과 |
| 인접 회귀 (타깃, 시니어 실행) | `npx playwright test test/e2e/edit.spec.js test/e2e/profiles.spec.js` | 52개 통과 |
| 가드레일·수정 후 재검증 (주니어 실행) | `node --test test/guardrail_checklist.test.js && npx playwright test test/e2e/deck.spec.js` | 가드레일 3개 통과, `deck.spec.js` 38개 통과 |
| CI 실패 항목 로컬 재현 (주니어 실행) | `npx playwright test test/e2e/profiles.spec.js:699` | 3개 통과 (CI 초회 샤드 14 일시 타임아웃 건) |

## 3. 미실행 및 제한 사항

- **실제 서버·Mac 메뉴 통합 흐름:** 로컬 앱에서 실제 서버를 띄우고 Mac 메뉴바 `저장소`로 저장소를 등록해 비활성 키가 풀리는 흐름의 직접 조작과 스크린샷은 미실행(이번 시험은 가짜 API 기반).
- **전체 회귀 및 설치:** `npm test` 및 Playwright 전체 회귀 미실행(V1-E3c 4단계에서 일괄), `/Applications/DAW Deck.app` 재설치는 V1-E3c 머지 뒤 일괄 진행.

## 4. PR · CI · 리뷰 확인

- **PR:** [PR #26](https://github.com/choise-hun/stream/pull/26) (`feat/v1-e3b-reason` → `main`)
- **CI:** 커밋 `9263f5b`에서 `guardrail_checklist.test.js`(`deck.spec.js` 내 `waitForTimeout` 2건)와 `profiles.spec.js:699`(일시 30초 타임아웃) 실패 후 `dcbf512`로 수정해 재실행, 체크 20개 통과(대기 0·실패 0).
- **리뷰 판정:** `chatgpt-codex-connector[bot]` 자동 리뷰 완료(`has_any_findings: false`, 미해결 리뷰 스레드 없음).

## 5. 흐름 점검 (F1~F5)

- **F1 (진입·맥락):** 비활성 키를 누르면 사유별 짧은 문구(`저장소 없음`·`도구 미설치`·`config 없음`·`저장소 미선택`)와 상단 안내 줄로 원인을 즉시 알 수 있다.
- **F2 (재조회·갱신):** 비활성 키 누름·편집 모드 진입 시 `refreshCommands()`가 백그라운드에서 목록을 다시 읽고, 풀린 경우 `이제 쓸 수 있어요. 다시 누르세요.`로 안내한다(자동 실행 안 함).
- **F3 (경합·입력 보호):** 진행 중 조회 Promise를 공유하고 `cmdsSeq`로 늦은 응답을 폐기하며, 편집 중 `input`·`select` 포커스 시 렌더를 건너뛰어 입력값·커서를 보호한다.
- **F4 (실패 복구):** `COMMAND_UNAVAILABLE` 응답 후 다시 읽어 비활성이면 실패 표시를 지워 사유 문구가 보이게 한다.
- **F5 (편집 안내):** 편집 설정에서 고를 저장소가 없으면 저장소 칸 아래 `.note` 한 줄로 등록 경로를 안내한다.
