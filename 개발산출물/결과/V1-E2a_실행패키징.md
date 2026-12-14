# V1-E2a Mac 실행·로그인 자동 시작 검증

- 2026-12-14 · macOS 27.2.1 · Apple Silicon · Node 24.16.0
- 기준 `origin/main` `6837831` (PR #18 머지). 검증 대상은 `feat/v1-e2a-mac-autostart`의 Mac 구현이다.
- [구현 명세 §3·§8](../명세/V1-E2_구현명세.md#3-mac-실행로그인-자동-시작사용-안내-계약-v1-e2a-r1-9)

| 검증 | 실행 및 실제 결과 |
| --- | --- |
| 빌드·설치·서명 | 기존 Apple Development 서명 신원으로 `SDS_CODESIGN_IDENTITY=… bash macos/build_mac.sh` 실행. `build/macos/DAW Deck.app`과 `/Applications/DAW Deck.app` 양쪽에서 `codesign --verify --deep --strict --verbose=2` 통과. `diff -qr` 차이 없음. 앱 실행 후에도 설치본 strict 검사와 두 번들 비교를 다시 통과했다. |
| 호환 타깃 | `vtool -show-build`에서 `minos 13.0`, `otool -L`에서 ServiceManagement 링크 확인. `xcrun swiftc -target arm64-apple-macos13.0 -warnings-as-errors -typecheck macos/DAWDeckMac.swift` 및 `x86_64-apple-macos13.0` 대상 동일 검사 통과. 이전 로컬 설치본의 Mach-O 최소 버전은 27.2였다. |
| Mac 수동 실행 | 설치본을 열어 데크 창과 기존 프로파일이 표시됨을 확인했다. 서버 관리 로그에 매핑 118개가 표시됐고 `curl`로 루프백 응답 HTTP 200을 확인했다. |
| Mac 로그인 항목 | 서버 관리 창 체크박스를 눌러 `꺼짐(0) → 켜짐(1) → 꺼짐(0)` 확인. 시스템 설정의 ‘로그인 시 열기’에서 DAW Deck이 등록 후 나타나고 해제 후 사라졌다. 최초 검증에서 `sfltool dumpbtm`에 앱 경로와 `enabled, allowed, notified`도 확인했다. 시험 종료 시 꺼짐으로 복원했다. |
| 최초 등록 전 상태 | 등록 이력이 없던 실기에서 `.notFound` 상태로도 등록이 성공했다. UI는 `.notFound`와 `.notRegistered`를 모두 꺼짐으로 표시한다. |
| 자식 환경 | 실제 설치본의 Node 자식에서 보강한 `PATH` 순서와 중복 제거, `PORT=8420`, `SDS_DATA_DIR`를 확인했다. 임시 디렉터리에서 실제 Swift 환경 구성 함수를 호출해 파일 없음, 허용 키 덮어쓰기, 그 외 키와 숫자·NUL 값 무시, 잘못된 JSON·배열 경고, 원본 파일 보존을 확인했다. |
| 회귀 | `npm test` 139개, `npm run test:e2e` 166개, `bash -n macos/build_mac.sh`, `git diff --check` 통과. |

실제 macOS 로그아웃·재로그인, 로그인 이벤트에서 데크가 숨겨지는 현장 검증, Dock 재열기, 메뉴바 토글 직접 조작과 `.requiresApproval` 상태 유도는 미실행이다. 로그인 항목 등록·해제는 실제 Mac에서 확인했다. Intel과 macOS 13은 컴파일 타깃만 검사했다. 모바일·Studio One 키 전송의 실기 재검수와 E2b·E2c·Windows·배포는 이번 단계 범위 밖이다.

로그인 이벤트 판별과 OS 등록은 Apple의 공개 API를 사용한다. [로그인 항목 이벤트](https://developer.apple.com/documentation/coreservices/1556410-launch_apple_event_constants/keyaelaunchedasloginitem), [SMAppService.mainApp](https://developer.apple.com/documentation/servicemanagement/smappservice/mainapp).
