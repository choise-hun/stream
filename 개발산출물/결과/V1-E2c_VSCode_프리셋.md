# V1-E2c VS Code 프리셋 검증 결과

- **일시·환경** 2026-12-14 KST · Mac arm64 · Node v24.16.0 · Playwright 1.51.1 Chromium · `feat/v1-e2c-vscode-dev`
- **기준** [PR #20](https://github.com/choise-hun/stream/pull/20) 머지 확인. 원래 작업 트리의 수정 파일과 미추적 JSON을 보존하고 별도 작업 트리에서 `git pull --ff-only origin main`으로 `e265f96`까지 동기화했다.
- **입력** [명세 §1·§5·§7·§8·§10](../명세/V1-E2_구현명세.md), [V1-E2b 진행 기록](../완료/진행_V1-E2b.md).
- **확정 결정** Q2: 기존 `vscode.sync-remote`를 안전한 `main` 전환·`ff-only` 최신화로 확장. Q3: PR 리뷰 후속 커밋은 기본 자동 push, `SDS_PR_REVIEW_AUTO_PUSH="0"`이면 로컬 커밋까지만 생성.

## 구현 요약

- **VS Code 단축키 12종 (`E2-T4`):** `app/agent/execution.js`에 macOS 일반 키 화이트리스트 추가(`WIN_VK` 무변경), `app/agent/key-injector.js`에 선택적 `targetLabel` 추가, `app/server.js`에서 VS Code 전용 주입기(`SDS_VSCODE_BUNDLE_ID`, 기본 `com.microsoft.VSCode`)를 `createVscodeAdapter`에 `runShortcut`으로 주입(`H-ARCH-09` 유지). `app/presets/vscode.json`을 2페이지(`Git & AI` 5버튼 + `단축키` 12버튼, phone/tablet/desktop 전 기기 동일 순서)로 확장.
- **안전한 `main` 전환·최신화 (`E2-T5`):** `vscode.sync-remote`가 작업 트리·진행 중 Git 작업·분리된 HEAD를 점검하고, `main` 외 브랜치에서는 로컬 `main` 존재·미전송 커밋 0·열린 PR 0을 전환 전·후에 재확인한 뒤에만 `git switch --no-overwrite-ignore main` → `git merge --ff-only` → `config` 최신화·`setup.sh` 동기화를 수행한다.
- **Open PR 리뷰 수정 스킬·버튼 3종 (`E2-T6`):** 공통 스킬 원본 `skills/pr-review-fix/SKILL.md`와 3종 AI 멱등 설치 스크립트 `scripts/install-pr-review-skill.sh` 추가. `app/agent/pr-review-data.js`로 현재 `HEAD` 기준 미해결 리뷰 지적만 수집하고, 격리된 detached 작업 사본에서 AI CLI를 실행(자식 프로세스 stdin EOF 즉시 종료, `SDS_AI_TIMEOUT_MS` 타임아웃 및 서버 종료 시 `SIGTERM`/`SIGKILL` 정리)한 뒤 에이전트가 최신 PR·원래 작업 트리를 재확인하고 검증된 패치를 적용해 후속 커밋·조건부 일반 push를 수행한다. `repo:<repoId>` 락을 `vscode.sync-remote`와 공유해 같은 저장소의 중복 실행을 차단한다.

## 실행 결과

| 검증 | 명령·근거 | 실제 결과 |
| --- | --- | --- |
| 단위·통합 회귀 (`E2-T4`~`E2-T6`) | `npm test` | **150/150 통과**. `H-ARCH-09` 경계, VS Code 단축키 12종 번들/조합 전달 및 전면 전환 실패 구분, `vscode.sync-remote` 안전 `main` 전환·열린 PR/미저장/미전송 중단, `vscode.review-pr.{codex,claude,gemini}` 정상·중단·지적 0건·저장소 락·PR 변경 감지·타임아웃/종료 시 자식 정리 및 stdin EOF 닫기 확인. |
| 변이 검사 | 임시 작업 복사본에서 가드 3건(열린 PR 검사, PR 리뷰 저장소 락, 자식 stdin EOF 닫기)을 각각 제거 후 `node --test test/vscode-adapter.test.js` | 3건 모두 변이 상태에서 기대 단언(`AssertionError`) 실패 확인. 원본 복원 후 모두 통과. |
| E2E·레이아웃 회귀 (`E2-T7`) | `env -u CI PW_WORKERS=6 npm run test:e2e` | **172/172 통과**. phone·tablet·desktop에서 VS Code 프리셋 생성 및 단축키 페이지 마지막 버튼 실행, 전 폭 G0~G9 정렬 통과. |
| 스킬 검증·설치 | `scripts/install-pr-review-skill.sh` 및 `cmp -s` 대조 | `~/.codex/skills/pr-review-fix/SKILL.md`, `~/.claude/skills/pr-review-fix/SKILL.md`, `~/.gemini/config/skills/pr-review-fix/SKILL.md` 모두 저장소 원본과 바이트 일치. |
| Mac 앱 빌드·서명 | `bash macos/build_mac.sh` → `codesign --verify --deep --strict` → `diff -qr` → 핵심 리소스 `cmp -s` | Swift 컴파일·`/Applications/DAW Deck.app` 설치 완료. 빌드본·설치본 서명 검증 및 `diff -qr` 일치. 번들의 `vscode.json`·`vscode.js`·`pr-review-data.js`·`git-runner.js` 원본 일치. |
| Mac VS Code 단축키 실기 | 로컬 VS Code에서 단축키 전달 확인 | `Shift+Command+P` 명령 팔레트 전환 확인(System Events에서 `Shift` 선행 배치 적용). |

## 미실행·제한 범위

- **실제 AI CLI 실기 리뷰 수정:** `codex`·`claude`는 현재 계정의 사용량 제한으로 실기 격리 테스트에서 실제 수정 완료까지 도달하지 못했고(호출 중 stdin 대기 결함은 발견해 `git-runner.js`에 `child?.stdin?.end?.()` 수정 및 단위·변이 테스트 반영), `gemini` CLI는 현재 이 Mac에 미설치 상태다. 세 AI의 정상·중단·경합 경로는 가짜 `gh`/AI CLI 단위·통합 테스트(`E2-T6`)와 실제 임시 Git 원격으로 검증했다.
- **범위 외:** Windows 동결 범위 변경, PR 머지, 배포는 제외했다.
