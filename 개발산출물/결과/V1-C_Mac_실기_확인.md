# V1-C Mac 실기 확인 (2026-12-09, macOS 27.2.1, Node 24.16.0)

> C1b·C2a·C2b 결과의 "Mac·실물 DAW·브라우저·~/config·mapping.json 미실행" 항목을 이 Mac에서 실제로 돌린 기록이다. 확인 중 발견한 AppleScript 실패 때문에 Mac 키 전송을 JXA로 바꿨다(아래 '조치').

| 항목 | 결과 |
| --- | --- |
| `node --test test/*.test.js` | 132개 통과 |
| 기본 브라우저 열기(`createUrlOpener`, darwin `/usr/bin/open`) | 성공. 기본 브라우저(Whale)에서 열림 |
| 실제 `~/config` 최신화(`vscode.sync-remote`, 실제 원격) | 4단계 모두 `succeeded`. 작업 트리·config 변경 없음 |
| 실제 `~/config` 저장(`vscode.save-config`) | `저장할 변경 없음`으로 `succeeded`(push 없음). **변경이 있는 확인→커밋→push 경로는 실제 원격에 쓰지 않았다**(임시 원격 자동 시험만) |
| 실제 `mapping.json`(`~/Documents/DAW Deck/out/`, 118개) | `cid` 중복 0, Mac 키 거절 0, `/api/v1/commands?adapter=studio-one` 118개 모두 `available`, 기존 `/api/press` DRY_RUN 200. Windows 키 표는 103개 거절(Mac 이름 조합, Q1 결정대로) |
| DAW 꺼짐 상태 누르기 | Studio Pro가 **실행되지 않고** `TARGET_NOT_FOREGROUND` |
| DAW 켜짐 + 다른 앱이 앞 | Studio Pro(`com.fender.studioapp`)가 앞으로 올라옴(JXA 시제품) |
| 접근성 권한 없음 | 키 전송이 `1002`로 거부됨 → 제품은 `INPUT_FAILED` 권한 안내 |

## 발견

1. **이 Mac은 AppleScript가 시스템 전체에서 실패한다.** `osascript -e 'return 1'`이 `can't open default scripting component.`(Terminal 포함). `/System/Library/Components/AppleScript.component`는 있다. `osascript -l JavaScript`(JXA)는 정상이며 System Events 조회·`activate`·권한 오류까지 동작했다. 현재 `keyScript`(execution.js)는 AppleScript 줄이라 **이 Mac에서는 누르면 항상 `INPUT_FAILED`(권한 안내 문구)** 가 된다. 문구가 원인을 가리키지 않는다.
2. **접근성 권한은 사용자가 시스템 설정에서 줘야 한다.** 권한 부여 전에는 실제 키 전송(F13~F20 → Studio Pro 동작)을 확인할 수 없다.
3. Studio Pro 8 번들 ID는 `com.fender.studioapp`(기본값과 일치). 이 Mac의 활성 키 스킴 `~/Library/Application Support/Fender/Studio Pro 8/user.keyscheme`에 F13~F20 할당이 있다.
4. `user.keyscheme`는 Mac의 Studio One 키 내보내기 형식(`<Command><Key name="Command+Shift+Left Arrow"/>`)으로 보인다. Q2는 Windows·Mac 각 1개를 요구하므로 Windows 파일이 올 때까지 키 가져오기는 미착수다.

## 조치 (같은 날)

- `keyScript`(execution.js)를 JXA로 교체하고 `osascript -l JavaScript -e …`로 부른다. 접근성 권한 오류(`(1002)`)와 그 밖의 실패를 다른 안내 문구로 나눴다. 자동 테스트 132개 통과, 실제 Mac에서 DAW 꺼짐 → `TARGET_NOT_FOREGROUND`, DAW 켜짐 + 권한 없음 → 권한 안내 문구까지 확인했다.
- **방향 결정(사용자, 2026-12-09):** 개인용 iOS + Mac 중심으로 진행하고 **Windows는 동결**한다(스트림덱 유사 디자인이라 배포 시 저작권 우려). Windows 항목은 기존 코드를 유지하되 새 작업·문제 해결 대상에서 뺀다.

## 최종 실기 확인 (같은 날, 권한 허용 후)

- 터미널·VS Code에 권한을 허용한 뒤 JXA 경로로 F19를 보냈고, 프로젝트가 열린 Studio Pro 8에서 `DD Comp DIODE-609` 매크로가 트랙에 삽입되는 것을 사용자가 눈으로 확인했다(Mac 키 전송 → 실제 DAW 동작 성공).
- 허용한 메뉴 이름: macOS 27 개인정보 보호 목록에 "접근성"이 없어 터미널·VS Code를 모두 허용했다. 정확히 어느 항목이 효력을 냈는지는 구분하지 않았다.
- 첫 시도는 제가 열어 둔 키보드 단축키 설정 창이 앞에 있어 키가 그 창으로 들어갔다. 창을 닫고 재시도해 성공. **확인할 때 DAW에 모달 창이 없어야 한다.**
- 사용자가 준 `Studio Pro.keyscheme`(Mac 내보내기, `<Command><Key name="Command+Control+F19"/>` 형식)가 Q2의 Mac용 파일이다. Windows 동결로 Mac 파일만으로 키 가져오기를 시작할 수 있다.

## 아직 안 한 것

- FL Studio 실물(V1-F)
- Windows 전부(정량 실측·관리자 권한·`rundll32` 브라우저 열기)는 **동결**
- 변경이 있는 `save-config`의 실제 원격 push
