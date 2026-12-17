# V1-E3a Mac 저장소 메뉴 검증

- 2026-12-17 · macOS · Apple Silicon · Node 24 · 기준 `main` `4b384a6` (명세 PR #24 머지)
- 브랜치: `feat/v1-e3a-mac-repos` · 구현: Claude(시니어) · 4단계 검증·문서·PR 마무리: Gemini(주니어)
- [구현 명세 §3·§4·§7(A1~A8)·§8](../명세/V1-E3_구현명세.md#4-v1-e3a--mac-저장소-메뉴)

## 1. 변경 파일

| 파일 | 구분 | 내용 |
| --- | --- | --- |
| `macos/RepoStore.swift` | 신규 | `repos.json` 읽기·추가·제거, `repoId` 생성, 작업 트리 루트 판정(`gitRootStatus`) |
| `macos/DAWDeckMac.swift` | 수정 | 메뉴바 `저장소 (N) ▸`, `NSOpenPanel` 폴더 선택, `NSAlert` 안내, `@main` 전환, `searchPath` 분리 |
| `macos/build_mac.sh` | 수정 | `swiftc` 컴파일 대상에 `RepoStore.swift` 추가 |
| `test/support/repo-store-cli/main.swift` | 신규 | `RepoStore` 단위 시험용 CLI 진입점 |
| `test/repo-store.test.js` | 신규 | A1~A8 저장소 목록·판정 시험 및 서버 `repos()` 대조 |
| `README.md` | 수정 | 메뉴바를 통한 저장소 추가·제거 안내 및 재추가 시 `repoId` 주의사항(E3-D13) |

## 2. 검증 결과

> **참고:** `test/repo-store.test.js`(A1~A8)는 `swiftc`로 macOS 실행 파일을 컴파일하므로 **CI(Ubuntu)에서는 건너뛴다.** 아래는 Mac 로컬 실행 결과다.
> **전체 회귀:** 전체 회귀 미실행 — E3c 4단계에서 일괄

| 항목 | 명령·방법 | 결과 |
| --- | --- | --- |
| 단위 시험 (A1~A8) | `node --test test/repo-store.test.js test/guardrail_checklist.test.js` | 15개 통과, 실패 0 (A1~A8 하위 시험 11개 + 가드레일 3개 + 스위트) |
| Swift 타입 검사 | `swiftc -warnings-as-errors -typecheck -target arm64-apple-macos13.0 macos/RepoStore.swift macos/DAWDeckMac.swift` | 경고 없이 통과 (종료 코드 0) |
| 변이 6건 (시니어 실행) | JSON 검사·파일 식별자 비교·링크 유지·원자적 쓰기·`--show-prefix`·제거 시 경로 비교를 하나씩 제거 | 각각 A3·A4·A4·A8·A6·A2가 실패 확인 후 원본 복구 |
| 임시 폴더 빌드 (시니어 실행) | `build_mac.sh` 사본에서 `ROOT_DIR`·`BUILD_DIR`·`INSTALL_PATH`만 바꿔 임시 폴더에 빌드 | 통과 (`/Applications/DAW Deck.app` 미변경) |
| 실제 메뉴 조작 (시니어 실행) | 시험용 번들 ID와 임시 홈으로 실행, 손쉬운 사용 API로 메뉴·버튼 조작 | 0개, 추가, 중복, 일반 폴더(`다시 고르기`·`닫기`), 손상, 쓰기 실패, 선택창 열린 동안 외부 변경, 사라진 폴더 `⚠️`, 제거, 선택창 중복 열기 방지 모두 명세 일치 |
| P14 실기 확인 (시니어 실행) | `~/Documents` 아래 빈 시험 저장소를 메뉴로 추가한 뒤 `GET /api/v1/repos` 조회 | 앱 재시작 전·후 모두 서버 목록에 정상 반환 확인 후 시험 저장소 삭제 |

## 3. 미실행 및 제한 사항

- **메뉴바 아이콘 직접 클릭·눈 확인:** 이 Mac의 메뉴바 공간 부족 및 화면 기록 권한 부재로 시험용 보조 라이브러리를 통해 실제 상태 메뉴를 띄워 검증함(스크린샷 없음).
- **오류 화면 직접 확인:** `git` 실행 실패·3초 초과 알림(판정은 A6에서 시험), 저장소 ID 오류 문구(판정은 A2에서 시험)의 UI 알림/메뉴 표시는 단위 시험으로 대체.
- **경로·OS 변형:** `~/Desktop`·iCloud·외장 디스크, macOS 13 실기 미실행.
- **전체 회귀 및 설치:** 전체 회귀 미실행 — E3c 4단계에서 일괄. `/Applications/DAW Deck.app` 재설치는 E3c 머지 뒤 일괄 진행.

## 4. PR · CI · 리뷰 확인

- **PR:** [PR #25](https://github.com/choise-hun/stream/pull/25) (`feat/v1-e3a-mac-repos` → `main`)
- **CI (Ubuntu):** 커밋 `fcd2def` 기준 체크 20개 통과(대기 0·실패 0). `test/repo-store.test.js`(A1~A8)는 macOS 전용이므로 CI에서 건너뛰며 §2의 Mac 로컬 결과로 검증했다.
- **리뷰 판정:** `chatgpt-codex-connector[bot]` 자동 리뷰 완료(`has_any_findings: false`, 미해결 리뷰 스레드 없음).
