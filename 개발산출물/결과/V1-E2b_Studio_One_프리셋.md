# V1-E2b Studio One 프리셋 검증 결과

- **일시·환경** 2026-12-14 KST · Mac arm64 · Node v24.16.0 · Playwright 1.51.1 Chromium · `feat/v1-e2b-studio-one-presets`
- **기준** [PR #19](https://github.com/choise-hun/stream/pull/19) 머지 확인. 정리된 별도 작업 트리에서 `git pull --ff-only origin main`으로 `e506561`까지 동기화했다. 원래 작업 트리의 수정 파일 3개와 미추적 JSON은 그대로다.
- **입력** [명세 §4](../명세/V1-E2_구현명세.md#4-studio-one-프리셋-2종-계약-v1-e2b-r7-7r7-8)와 Mac 로컬 매핑의 고유 CID 118개. 분류 근거는 명세의 전수표와 매핑의 제조사·제품명을 대조해 CID별로 기록했다.

## 도달 검증

| 프리셋 | phone 4×6 | tablet 8×4 | desktop 8×4 |
| --- | --- | --- | --- |
| 제조사별 | 1페이지 · 10폴더 · CID 118 | 1페이지 · 8폴더 · CID 118 | 1페이지 · 8폴더 · CID 118 |
| 분류별 | 1페이지 · 11폴더 · CID 118 | 1페이지 · 10폴더 · CID 118 | 1페이지 · 10폴더 · CID 118 |

6개 배치 모두 페이지에서 접근 가능한 폴더를 따라 집계했다. 각 배치에서 매핑과 정확히 같은 118개 CID를 확인했다. 누락·중복·중첩 폴더는 0개다. 생성기의 격자 용량 검사는 `scripts/generate-studio-one-presets.js:45`, 화면이 실제로 순회하는 범위는 `app/public/app.js:330`, 프리셋 목록 정렬은 `app/agent/profiles.js:343`에 있다.

## 실행 결과

| 검증 | 명령·근거 | 실제 결과 |
| --- | --- | --- |
| E2-T1 실매핑 재생성 | `node scripts/generate-studio-one-presets.js --mapping "$HOME/Documents/DAW Deck/out/mapping.json"` | 실매핑과의 CID 전수 비교 6/6 통과. 입력 역순에서도 두 JSON과 바이트가 일치했다. |
| E2-T1~T3 · 회귀 | `npm test` | 142/142 통과. 기기별 폴더·페이지 분할, 미등록 CID의 마지막 `미분류` 배치, 잘못된 입력 거부, 프리셋 3종의 새 UUID 생성 및 편집·내보내기·불러오기, 프리셋과 기존 파일의 바이트 일치를 확인했다. |
| 분할 변이 | 임시 작업 복사본에서 폴더 분할과 페이지 분할을 각각 제거한 후 `node --test test/presets.test.js` | 두 변이 각각 24칸 초과로 E2-T1/T2 실패. 원본 복원 후 3/3 통과. |
| E2-T7 · 화면 회귀 | `env -u CI PW_WORKERS=6 npm run test:e2e` | 169/169 통과. 세 기기 모드의 실제 로컬 서버에서 Studio One 프리셋 3종 생성, 분할 폴더 마지막 버튼의 F19/F20 DRY_RUN, 미등록 버튼의 `연결 안 됨`, 분류별 배치 편집과 사본 왕복을 확인했다. |
| 화면 확인 | E2-T7 스크린샷과 전체 Playwright 정렬 스위트 | 생성된 배치와 기기별 격자, 폴더 제목과 마지막 버튼을 확인했다. |
| Mac 빌드 | `macos/build_mac.sh` 표준 빌드 절차, 로컬 복사 대상만 임시 디렉터리로 지정 | Swift 컴파일과 앱 생성 완료. 빌드본·임시 설치본 모두 `codesign --verify --deep --strict` 통과 및 `diff -qr` 일치. 번들의 프리셋 3개 파일·프로파일 모듈·실매핑은 원본과 `cmp` 일치. `npm run build --if-present`도 실행했다. |

**실기 범위.** iPhone·iPad는 Chromium 기기 모드로 검증했다. 실물 모바일 기기 연결 및 Studio Pro 8 실제 삽입은 미실행이다. 운영 배포는 이번 단계 범위 밖이다.
