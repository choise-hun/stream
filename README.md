# DAW Deck

Mac에서 서버를 실행하고 Mac의 로컬 데크나 iPhone·iPad에서 버튼을 눌러 Studio Pro 8(Studio One)과 VS Code를 조작합니다. macOS 13 이상(Apple Silicon·Intel), iPhone·iPad의 Safari와 홈 화면 웹앱(PWA)을 지원합니다. Windows 실행 및 자동 시작 작업은 동결 상태입니다.

## 설치 및 실행

Mac에 Xcode 또는 Xcode Command Line Tools와 Node.js를 설치합니다. Node.js는 Homebrew, 공식 설치 프로그램 또는 `nvm`으로 설치할 수 있습니다. 저장소 루트에서 다음 명령으로 현재 Mac 아키텍처용 앱을 빌드·서명하고 `/Applications`에 설치합니다. 실행 중인 DAW Deck은 빌드 전에 종료합니다.

```bash
SDS_CODESIGN_IDENTITY="<인증서>" bash macos/build_mac.sh
codesign --verify --deep --strict "/Applications/DAW Deck.app"
```

서명 인증서 이름은 `security find-identity -v -p codesigning`에서 확인할 수 있습니다. `SDS_CODESIGN_IDENTITY`를 생략하면 로컬 ad-hoc 서명을 사용합니다.

Finder의 응용 프로그램, Spotlight 또는 Launchpad에서 **DAW Deck**을 열면 서버와 로컬 데크가 시작됩니다. 메뉴바 아이콘에서 서버 관리 창, 접속 주소, 연결 코드에 접근할 수 있습니다. 개발 중에는 앱을 종료한 뒤 `node app/server.js`를 실행하거나 Finder에서 `app/start.command`를 더블클릭합니다.

## 최초 권한 설정

1. 메뉴바에서 **손쉬운 사용 권한**을 눌러 시스템 설정의 **개인정보 보호 및 보안 → 손쉬운 사용**에서 DAW Deck을 허용합니다.
2. 메뉴바 또는 서버 관리 창에서 **자동화(System Events) 권한**을 누르고, macOS가 묻는 경우 System Events 제어를 허용합니다. 기존 설정은 **개인정보 보호 및 보안 → 자동화 → DAW Deck → System Events**에서 확인합니다.
3. 재빌드 후 기존 손쉬운 사용 항목으로 키가 전송되지 않으면 해당 항목을 삭제하고 `/Applications/DAW Deck.app`을 다시 추가해 허용합니다. 자동화 요청이 다시 표시되면 System Events를 다시 허용합니다.

## 로그인 시 자동 시작

DAW Deck 메뉴바의 **로그인 시 자동 시작**이나 서버 관리 창의 같은 체크박스를 눌러 켜거나 끕니다. 승인 안내가 보이면 서버 관리 창의 **로그인 항목 설정 열기**를 누릅니다. **시스템 설정 → 일반 → 로그인 항목 및 확장 프로그램**의 **로그인 시 열기**에서도 DAW Deck 등록을 확인할 수 있습니다. macOS 버전에 따라 화면 이름은 **로그인 항목**으로 표시됩니다.

Mac에 로그인할 때 앱이 자동으로 실행되면 서버가 시작되고 데크 창은 닫힌 채 앱이 메뉴바에 상주합니다. 메뉴바의 **로컬 데크 열기**나 Dock의 DAW Deck 아이콘으로 창을 열 수 있습니다.

## iPhone·iPad 연결 및 홈 화면 추가

1. Mac과 iPhone·iPad를 같은 로컬 네트워크에 연결합니다. Mac의 메뉴바 또는 서버 관리 창에서 폰/iPad 접속 주소를 확인하고 Safari로 엽니다.
2. 연결 화면에 DAW Deck의 6자리 연결 코드를 입력합니다. 코드는 2분간 1회 사용할 수 있습니다. 사용했거나 만료됐으면 Mac에서 **새 연결 코드 발급**을 누릅니다.
3. Safari에서 **공유 → 홈 화면에 추가**를 선택합니다. 처음 홈 화면에서 열 때 연결 화면이 나오면 새 코드를 발급해 연결합니다.

## 데이터 및 설정

앱 데이터는 `~/Library/Application Support/DAW Deck/data/`에 저장됩니다.

| 파일 또는 폴더 | 용도 |
| --- | --- |
| `profiles/` | 사용자 버튼판 프로파일 |
| `devices.json` | 연결한 기기 |
| `repos.json` | VS Code 명령에 사용할 Git 저장소 |
| `bindings/studio-one.json` | Studio One 명령 ID별 키 조합 |
| `env.json` | 선택 설정. 수정한 뒤 서버를 재시작하면 적용 |

플러그인 매핑은 기본적으로 `~/Documents/DAW Deck/out/mapping.json`에 둡니다. 앱에 함께 포함된 매핑도 사용할 수 있습니다.

VS Code 명령에 쓸 저장소는 서버 관리 창(메뉴바 아이콘 → **저장소 관리…**, 또는 데크 창의 **서버 관리**)의 **+ 저장소 추가…**에서 Git 작업 폴더를 골라 등록합니다. 서버를 재시작할 필요는 없습니다. 등록한 뒤 기기의 편집 모드에서 버튼을 누르고 사용할 저장소를 고릅니다. 저장소 줄의 **제거**는 목록에서만 빼며 폴더는 그대로 둡니다.

제거한 뒤 같은 이름의 폴더를 다시 추가하면 같은 `repoId`가 될 수 있습니다. 그러면 그 저장소를 쓰던 기존 버튼이 새 폴더를 가리킵니다. 폴더를 옮긴 경우에는 버튼이 그대로 복구되지만, 다른 프로젝트라면 버튼의 저장소를 다시 확인하세요.

메뉴는 `repos.json`을 고칩니다. 직접 편집할 때의 예시는 다음과 같고, `path`에는 실제 Git 작업 트리의 절대 경로를 적습니다. 파일이 손상되면 메뉴에 **저장소 (확인 필요)**가 표시되고 앱은 파일을 수정하지 않습니다.

```json
{
  "repos": [
    { "repoId": "my-project", "name": "내 프로젝트", "path": "/Users/you/code/my-project" }
  ]
}
```

`env.json`은 문자열 값을 가진 JSON 객체입니다. 서버는 `DAW_BUNDLE_ID`, `SDS_CONFIG_DIR`, `SDS_BASH`와 아래 VS Code·PR 리뷰 설정을 사용합니다. 예를 들어 config 저장소가 다른 위치에 있으면 `{"SDS_CONFIG_DIR":"/Users/you/work/config"}`로 설정할 수 있습니다. 잘못된 JSON은 서버 관리 로그에 경고를 남기고 기존 환경으로 기동합니다.

VS Code 프리셋의 `Git & AI` 페이지에서 편집 모드로 저장소를 지정한 뒤 최신화와 PR 리뷰 버튼을 사용할 수 있습니다. 최신화는 작업 상태와 열린 PR을 확인하고 안전할 때만 `main`을 fast-forward합니다. `단축키` 페이지는 이동·편집·터미널 키를 실행합니다.

PR 리뷰는 선택한 CLI와 아래 설치 명령이 필요합니다. 검증된 후속 커밋은 권한이 있을 때 기본으로 기존 PR 브랜치에 push합니다. `env.json`에 `"SDS_PR_REVIEW_AUTO_PUSH": "0"`을 넣으면 로컬 커밋에서 멈춥니다. 리뷰가 도는 동안 서버 재시작이나 새 연결 코드 발급, 앱 종료를 하면 리뷰도 중단됩니다. 앱은 `SDS_VSCODE_BUNDLE_ID`, `SDS_CODEX_BIN`, `SDS_CLAUDE_BIN`, `SDS_GEMINI_BIN`, `SDS_PR_REVIEW_AUTO_PUSH`, `SDS_AI_TIMEOUT_MS`를 전달합니다.

```bash
bash scripts/install-pr-review-skill.sh
```

## 문제 해결

| 증상 | 확인할 내용 |
| --- | --- |
| 키 전송 오류 `(1002)` | 손쉬운 사용 설정에서 DAW Deck을 허용합니다. 재설치 후 권한을 다시 추가해야 할 수 있습니다. |
| 자동화 오류 `-1743` | 자동화 설정에서 DAW Deck의 System Events 제어를 허용합니다. |
| `Bus EXCITER-104` 버튼을 눌렀을 때 밝기가 바뀜 | **시스템 설정 → 키보드 → 키보드 단축키 → 디스플레이**에서 `F14`·`F15` 배정을 확인합니다. Studio Pro 매크로와 `bindings/studio-one.json`의 해당 명령에 같은 미사용 키 조합을 지정합니다. |
| 서버 관리 창에 `mapping.json`이 없다고 표시됨 | 기본 경로에 유효한 매핑을 준비한 뒤 **서버 재시작**을 누릅니다. 서버 관리 창에서 사용 경로와 로드한 명령 수를 확인합니다. |
| CLI 명령을 찾을 수 없음 또는 `COMMAND_UNAVAILABLE` | 필요한 CLI가 설치돼 있고 앱이 탐색하는 경로에 있는지 확인합니다. 앱은 `/opt/homebrew/bin`, `/usr/local/bin`, `~/.local/bin`, `~/config/bin`, 감지한 Node.js의 디렉터리를 `PATH`에 추가합니다. 다른 위치의 CLI는 `env.json`의 `SDS_CODEX_BIN`·`SDS_CLAUDE_BIN`·`SDS_GEMINI_BIN`에 절대 경로로 적습니다. |
