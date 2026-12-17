# V1-E3c 편집 화면 검증

- 2026-12-17 · macOS · Apple Silicon · Node 24 · 기준 `main` `21805c4` (E3b PR #26 머지)
- 브랜치: `feat/v1-e3c-edit-ui` · 구현: Claude(시니어) · 4단계 검증·전체 회귀·문서·PR 마무리: Gemini(주니어)
- [구현 명세 §3·§6·§7(C1~C8)·§8](../명세/V1-E3_구현명세.md#6-v1-e3c--편집-화면)

## 1. 변경 파일

| 파일 | 구분 | 내용 |
| --- | --- | --- |
| `app/public/actions.js` | 수정 | `settingsHost()`·`revealAction()`·`actionListView(host)`로 열린 설정을 동작 버튼 바로 다음 형제로 배치, `aria-expanded` 및 `actionslot:left,width` 정렬 그룹 적용, 모르는 종류는 목록 맨 아래 배치. 리뷰 반영: 열린 그룹 토글 시 상태 재렌더 및 저장 줄 가시성 판정 |
| `app/public/edit.js` | 수정 | `settingsForm()`에 `role="group"`·`aria-labelledby="sel-title"`·설정 안 `.save-status` 배치, `paletteView()`에서 `h3 버튼 설정` 제거·`.sel-note`·저장 줄 1개 유지, 칸 선택·배치·들기 시 그룹 펼침. 리뷰 반영: 열린 그룹이 접혀 있으면 `.save-status`를 사이드바 아래로 이동 |
| `app/public/app.js` | 수정 | 편집 상태 띠 `.instruction.band` 기본 문구(`편집 중 — 칸을 눌러 설정 (실행 안 됨)`), `render()`에서 `S.reveal` 1회성 `scrollIntoView({ block: "nearest" })` |
| `app/public/style.css` | 수정 | `--edit-veil` 토큰, `.is-edit .surface` `isolation: isolate` 및 `::before` 덮개(`pointer-events: none`), 선택한 칸·상태 띠·알림 `z-index: 1`, `.instruction.band`·`.settings`·열림 `▾` 스타일 |
| `test/e2e/edit.spec.js` | 수정 | C1~C7 E2E 7개 + 리뷰 반영 회귀(그룹 접힘 시 저장 상태 노출) 1개 추가 |
| `test/e2e/layout/deck.spec.js` | 수정 | `editDeviceGroup`·`editArmed` 상태 추가(C8, 2상태 × 4개 폭) |

## 2. 검증 결과

> **전체 회귀:** V1-E3 중간 step 끝으로 `npm test` 및 `npm run test:e2e` 전체 회귀 1회 실행 완료.

| 항목 | 명령·방법 | 결과 |
| --- | --- | --- |
| 디자인·가드레일 (시니어 실행) | `node --test test/design_rules.test.js test/guardrail_checklist.test.js` | 9개 통과, 실패 0 |
| 타깃 E2E (시니어 실행) | `PW_WORKERS=3 npx playwright test test/e2e/edit.spec.js test/e2e/actions.spec.js test/e2e/layout/deck.spec.js test/e2e/deck.spec.js` | 175개 통과, 실패 0 (신규 C1~C7 7개, 레이아웃 신규 2상태 × 4폭 포함) |
| 4개 폭 스크린샷 점검 (주니어 실행) | `LAYOUT_SHOTS=1 npx playwright test test/e2e/layout/deck.spec.js` | 73개 통과; `edit`·`editDeviceGroup`·`editArmed`·`editConflict`의 1280·1150·768·390px 캡처에서 설정 위치·덮개·상태 띠·138px 사이드바 넘침 없음 확인 |
| 로컬 서버 실동작 점검 (주니어 실행) | `DRY_RUN=1 PORT=38762 node app/server.js` + Playwright | 실제 서버 페어링 후 편집 진입 상태 띠, 동작 아래 설정 열림, 동작 들기/재눌러 복귀, 768×600 뷰포트 내 설정 노출, 사용 모드 복귀 시 띠 제거 확인 |
| **전체 단위 회귀 (주니어 실행)** | `npm test` (`node --test test/*.test.js`) | 171개 통과, 실패 0, 건너뜀 0 (리뷰 수정 후 재확인) |
| **전체 E2E 회귀 (주니어 실행)** | `npm run test:e2e` (`playwright test`) | 202개 통과, 실패 0 (리뷰 회귀 포함 재확인) |

## 3. 미실행 및 제한 사항

- **iPad 실기 및 설치:** iPad 실기 조작과 `/Applications/DAW Deck.app` 재설치는 PR 머지 후 사용자 실기기 확인 단계에서 일괄 진행(지시 사항에 따라 미실행).
- **열림 표시 `▸`:** 명세 §6.1의 `▾/▸` 중 닫힌 버튼의 `▸`는 모든 버튼에 달면 화면이 복잡해져 시니어 구현 판단으로 생략하고 열린 버튼에만 `▾`를 표시했다.

## 4. PR · CI · 리뷰 확인

- **PR:** [PR #27](https://github.com/choise-hun/stream/pull/27) (`feat/v1-e3c-edit-ui` → `main`)
- **CI:** 초회 커밋(`dd166e0`) 체크 20개 통과(대기 0·실패 0). 리뷰 수정 반영 후 재검증 진행.
- **리뷰 판정:**
  - `app/public/edit.js:443` (`chatgpt-codex-connector[bot]` P2 — 열린 설정 그룹이 접혀 있을 때 `.save-status`가 숨겨져 오류·복구 버튼이 가려짐): **반영** — `actions.js`(`settingsHost()` 가시성 판정 및 `toggle` 시 `render()`), `edit.js`(`showSave`에 따라 설정 안 또는 사이드바 맨 아래에 `.save-status` 1개 유지) 수정 및 `test/e2e/edit.spec.js` 회귀 테스트 추가.

## 5. 흐름 점검 (F1~F5)

| 과업 | 경로(누름 순서) | 누름 수 | F1 | F2 | F3 | F4 | F5 | 메모 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 편집 진입 및 칸 설정 | `편집 모드` → 배치된 칸 누름 | 2 | ○ | ○ | ○ | ○ | ○ | 상단 상태 띠와 덮개로 편집 중임을 즉시 인지, 해당 동작 바로 아래에 설정이 열리고 접힌 그룹도 자동 펼침 |
| 동작 들기 및 취소 | `웹사이트` 누름 → 같은 버튼 다시 누름 | 2 | ○ | ○ | ○ | ○ | ○ | 든 동작 아래 `넣을 칸을 고르세요.` 1줄 안내, 다시 누르면 원래 선택한 칸의 설정으로 복귀(배치 불변) |
| 좁은 창에서 설정 확인 | `768×600`에서 배치된 칸 누름 | 1 | ○ | ○ | ○ | ○ | ○ | `scrollIntoView({ block: "nearest" })` 1회 호출로 설정 상자가 뷰포트 안에 들어옴 |
| 사용 모드 복귀 | `편집 끝내기` 누름 | 1 | ○ | ○ | ○ | ○ | ○ | 덮개와 상태 띠가 사라지고 일반 사용 모드로 즉시 복귀 |
