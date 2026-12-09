# V1-C2b 결과 — VS Code 어댑터·PC 쪽 묶음 동작

- **작성:** 2026-12-09 · Windows · [시니어] Claude · 브랜치 `feat/v1-c2b-vscode-web`
- **기준:** `main` `1d1993e`(PR #6 머지 확인) · 명세 [V1-C2 구현 명세](../명세/V1-C2_구현명세.md) §7~§9·§10 C2b·§11.2
- **상태:** 구현·자동 검증 완료. Studio One 키 가져오기는 **내보내기 파일이 없어 하지 않았다**(§5). 실제 `~/config`·실물 DAW·브라우저는 **미실행**이다(§4).

## 1. 한 일

| 파일 | 내용 |
| --- | --- |
| `app/agent/git-runner.js` (신규, 97줄) | `createGitRunner`: `execFile`을 인자 배열로만 부르는 `exec`(셸 없음, `GIT_TERMINAL_PROMPT=0`, 60초 제한, 시간 초과는 `EXECUTION_TIMEOUT`), 전용 대기열에서 도는 `start`(같은 키는 `ALREADY_RUNNING`), 메모리 실행 기록(`running`·`succeeded`·`failed`, 끝난 뒤 10분), 변경 없음 같은 이미 끝난 기록 `finished` |
| `app/agent/adapters/vscode.js` (신규, 203줄) | `vscode.sync-remote`(브랜치 확인 → fetch·`merge --ff-only` → config `pull --ff-only` → `setup.sh`), `vscode.save-config`(상태 조회 → 비밀 파일 차단 → 확인 토큰 → 새 커밋 확인 → add·commit·push), 저장소 목록(`repos()`) |
| `app/agent/press.js` | `website`·`multi`·`multiSwitch`·`random`·`hotkeySwitch` 실행, 묶음 시작 전 전체 검사(C2-D11), 스위치 상태(메모리), 기본 브라우저 열기 `createUrlOpener`. Git 명령은 202 `{ ok, runId }` |
| `app/agent/adapters/{index,studio-one}.js` | `index`가 VS Code 어댑터를 주입받아 등록한다(없으면 명령 0개). `createKeyRunner`가 만드는 함수에 `.direct`를 더해, 키 대기열 작업 안에서 도는 묶음이 같은 대기열에 다시 들어가 멈추지 않게 했다 |
| `app/server.js` | `GET /api/v1/repos`, `GET /api/v1/runs/{runId}`, Git 대기열·`repos.json` 읽기·config 폴더(`SDS_CONFIG_DIR`)·bash(`SDS_BASH`) 설정 |
| `app/presets/vscode.json` (신규) | 프리셋 `vscode-dev`("Git" 페이지에 최신화·config 저장 버튼) |
| `app/agent/profiles.js` | `cleanUrl` 내보내기(누를 때 다시 검사) |
| `test/vscode-adapter.test.js`, `test/press.test.js` (신규), `test/server.test.js` | §10 C2b 시험. 서버 시험의 `boot`는 웹사이트 열기·Git 실행·config 폴더를 기본 가짜로 둔다 |

소스 추가는 **약 490줄**(신규 300 + 수정 순증 약 190, 프리셋 JSON·테스트 제외)로 상한 700줄 안이다. 건드리지 않은 것: `key-injector.js`·`win-input.ps1`·`createQueue`·기존 `/api/*` 응답 모양·화면.

## 2. 검증

| 명령 | 결과 |
| --- | --- |
| `node --test test/*.test.js` | 129개 통과, 0 실패(C2a 97 + 신규 32) |

| 시험 | 위치 | 확인한 것 |
| --- | --- | --- |
| V1 | vscode-adapter | 임시 bare 원격 둘과 복사본(실제 `git`). 원격 새 커밋을 합치고 config도 당기고 `setup.sh`가 대상 경로를 받아 표시 파일을 씀 |
| V2 | 같음 | 갈라짐은 2단계, 추적 브랜치 없음·분리된 HEAD는 1단계에서 `failed`. 세 경우 모두 HEAD 그대로, 갈라짐이면 `setup.sh`까지 가지 않음 |
| V3 | 같음 | 변경 2개 → `CONFIRM_REQUIRED`(파일 2개) → 토큰으로 `succeeded`, 원격에 커밋 1개·메시지 `chore(config): 변경 저장 (win)`, 올라간 파일 2개. 변경도 커밋도 없으면 "저장할 변경 없음" |
| V4 | 같음 | 다른 기기 토큰, 재사용, 61초 뒤, 두 누름 사이 파일 추가 → 모두 새 `CONFIRM_REQUIRED`. 로컬·원격 커밋 0개 |
| V5 | 같음 | 확인 뒤 원격에 새 커밋 → 1단계에서 `failed`, HEAD 그대로, 변경은 남음 |
| V6 | 같음 | 원격의 `pre-receive` 훅으로 push만 거절 → 4단계 `failed`·"PC에는 저장됨, 원격에는 실패", 로컬 커밋 유지. 다시 누르면 `files: []`인 확인이 오고, 훅을 치우면 `succeeded` |
| V7 | 같음 | `.env`·`a.pem`·`credentials-x.json` → 확인 창 없이 `COMMAND_UNAVAILABLE`(파일 이름 포함), 커밋 0개 |
| V8 | 같음 | 같은 저장소의 같은 명령은 `ALREADY_RUNNING`, 다른 저장소는 "대기 중"으로 받아들여 앞 작업이 끝난 뒤 실행(한 번에 하나), 끝나면 다시 누를 수 있음 |
| V9 | 같음 | 모든 호출이 배열 인자·`shell` 없음·`GIT_TERMINAL_PROMPT=0`·`timeout: 60000`·`git` 또는 bash. `add`는 확인한 파일만. 시간 초과는 `EXECUTION_TIMEOUT`, 기록은 10분 뒤 사라짐 |
| V10 | press | 3단계 중 2단계 실패 → `STEP_FAILED`·`failedStep: 2`, 3단계 0회, 1단계는 되돌리지 않음. 연결이 끊기면 남은 단계 0회 |
| V11 | press | 묶음의 지연 단계 중 다른 키를 누르면 묶음이 끝난 뒤 실행(순서 기록) |
| V12 | press | 스위치: 성공할 때만 전환, 실패하면 같은 쪽 재시도, 동작을 바꾸면 처음부터, 기기 종류별 따로. 단축키 전환도 같음 |
| V13 | press | `javascript:`·`file:`·사용자 정보·2049자·URL 아님 → 저장 단계 `INVALID_ACTION`, 열기 0회. 저장 값은 `URL.href` |
| 추가 | press·server | 묶음 전체 사전 검사(쓸 수 없는 명령 하나면 실행 0회), 무작위(고정 난수·실패 시 대체 실행 없음), 브라우저 열기 인자(세 OS)·시간 초과, `/api/v1/repos`(경로 비노출·파일 없음·손상·중복·상대 경로), `/api/v1/runs`(UUID 아니면 404), HTTP로 웹사이트·묶음·VS Code 프로파일 만들기·최신화 202 → 실행 조회 |

**변이 확인 (되돌리면 통과):**

1. 확인 토큰의 `digest`(파일 목록+커밋 수 해시) 비교를 제거 → V4 실패.
2. 확인 뒤 `HEAD..@{u}`의 새 커밋 확인을 제거 → V5 실패.

**시험이 잡은 결함 1건:** 최신화 1단계(`symbolic-ref`·`rev-parse`)와 저장 1단계(`fetch`)의 `catch`가 시간 초과까지 일반 `STEP_FAILED`로 바꿔 `EXECUTION_TIMEOUT` 코드가 사라졌다. `orFail(안내)`로 시간 초과는 그대로 통과시킨다.

**시험 안전장치:** 처음에 서버 시험의 `boot`에 웹사이트 열기 가짜가 없어 A14가 실제 `rundll32`를 부를 뻔했다. 이제 `boot`는 `openUrl`·`gitExecFile`·`configDir`·`bashPath`를 기본 가짜(존재하지 않는 경로)로 두어 시험이 브라우저·이 PC의 실제 `~/config`를 건드리지 못한다.

## 3. 명세 §11.2 공식 문서 확인 (2026-12-09)

| 항목 | 확인 | 근거 |
| --- | --- | --- |
| `git status --porcelain=v1 -z` 이름 바꾸기 | `-z`에서는 `->`가 없고 필드 순서가 **`to` 다음 `from`**으로 뒤집히며 항목이 NUL로 끝난다. `R·C` 항목의 원래 경로와 새 경로를 모두 확인 목록에 넣는다(`parseStatus`, 단위 시험) | [git-status 문서](https://git-scm.com/docs/git-status) "alternate -z format … field order is reversed (e.g. from -> to becomes to from)" |
| `execFile` `timeout` | 시간이 지나면 `killSignal`(기본 `SIGTERM`)을 보낸다. Windows에서는 `SIGTERM`이 프로세스를 **강제·즉시 종료**한다(처리기를 둘 수 없다). 끝나지 않는 자식도 종료되므로 60초 제한이 그대로 유효하다. 콜백의 `err.killed`·`err.signal`로 시간 초과를 구분한다 | [Node child_process 문서](https://nodejs.org/api/child_process.html) `killSignal` 기본값, `subprocess.kill()`의 Windows 신호 처리 |
| Windows에서 셸 없이 URL 열기 | **공식 문서로 확정하지 못했다.** Microsoft는 `ShellExecute`가 기본 처리기로 대상을 연다는 것만 문서화한다([Launching Applications](https://learn.microsoft.com/en-us/windows/win32/shell/launch)). `rundll32.exe url.dll,FileProtocolHandler <url>`과 `explorer.exe <url>`은 명령줄 형태가 공식 문서에 없다. `rundll32 url.dll,FileProtocolHandler`를 인자 배열로 부르는 쪽으로 구현했고 `cmd /c start`(셸)는 쓰지 않았다 | 실제 Windows 실행은 §4 미실행 |

## 4. 미실행

| 항목 | 이유 |
| --- | --- |
| Windows·Mac에서 실제 기본 브라우저 열기 | 시험은 가짜 `openUrl`·가짜 `execFile`만 쓴다. 이 PC의 브라우저를 사용자 모르게 띄우지 않았다. 확인 방법은 §6 |
| 실제 `~/config`로 최신화·저장 | 실제 원격에 push된다. 자동 시험은 임시 원격만 썼다(명세 §11.1) |
| 실제 Studio One·Mac, 실제 `mapping.json` | C2a 결과 §4와 같다. 이 PC에 없다 |
| 화면 | D1~D3 범위. 이번에는 API만 있다 |

## 5. Studio One 키 가져오기 (Q2)

내보내기 파일(Windows·Mac 각 1개)이 이 PC·저장소에 없어 **하지 않았다**. 형식을 추측해 만들지 않는다는 Q2의 결정을 따른다. 파일을 받으면 `app/data/bindings/studio-one.json`(C2a §5)을 채우는 별도 작업으로 한다. 그 전까지 키 파일은 사람이 직접 편집한다. 계획에는 E1(실기 확인) 앞의 선택 작업으로 남긴다.

## 6. 명세에서 달라진 점·판단

- **스위치는 두 쪽을 모두 사전 검사한다.** C2-D11의 "모든 단계"를 따랐다. 한쪽이라도 쓸 수 없으면 실행하지 않는다. 어느 쪽을 실행할지는 **키 대기열 작업 안에서** 읽어, 두 번 빠르게 눌러도 같은 쪽이 두 번 나가지 않는다.
- **`random`은 실패 오류를 그대로 낸다**(`STEP_FAILED`로 감싸지 않음). 묶음이 아니라 후보 하나의 실행이고, 명세 §7이 `failedStep`을 묶음에만 정했기 때문이다.
- **웹사이트 단독 동작은 키 대기열을 거치지 않는다.** 키 입력과 순서가 엮이지 않고, 묶음 안의 웹사이트는 묶음 작업 안에서 실행된다.
- **`execute`의 `ctx`에 `profileId`·`buttonId`·`direct`를 추가했다.** 확인 토큰을 기기·프로파일·버튼에 묶기 위해서이고(§8.4), `direct`는 묶음 단계가 키 대기열에 다시 들어가지 않게 한다.
- **실행 기록은 모든 연결된 기기가 조회할 수 있다**(A1 §4.2에 기기 제한이 없다). 내용은 단계 번호와 고정 안내 문장뿐이고 git의 출력·경로는 로그에만 남긴다.
- **`rev-list`가 숫자가 아니면 0으로 본다**(확인 전 상태 조회). `HEAD..@{u}` 확인에서 숫자를 읽지 못하면 새 커밋이 없다고 보고 진행하므로, `git`이 이상한 출력을 내는 환경에서는 이 방어가 약하다. 실제 `git`에서는 항상 정수다.
- **원격 새 커밋 확인(C2-D8)은 확인 뒤·커밋 전에 한다.** 첫 누름은 로컬 상태만 보고 바로 확인 창을 준다.
- 대기열 상한: Git 대기열은 실행 중 1개 + 대기 20개를 넘으면 `429 QUEUE_FULL`(실행 기록 수 기준으로 셈).

## 7. 사용자 확인 방법

1. `app/data/repos.json`을 만든다(없으면 빈 목록): `{ "version": 1, "repos": [{ "repoId": "stream", "name": "streamdeckstyle", "path": "D:\\streamdeckstyle" }] }`. `repoId`는 `[a-z0-9-]{1,32}`, 경로는 절대 경로다.
2. config 폴더가 `~/config`가 아니면 `SDS_CONFIG_DIR`, Windows의 Git Bash 위치가 기본(`C:\Program Files\Git\bin\bash.exe`)과 다르면 `SDS_BASH`를 설정하고 에이전트를 켠다.
3. 연결한 브라우저에서 `GET /api/v1/commands?adapter=vscode`로 두 명령의 `available`을 본다. `GET /api/v1/repos`로 저장소를 본다.
4. 프리셋 `vscode-dev`로 프로파일을 만든 뒤(`POST /api/v1/profiles { presetId: "vscode-dev", name }`) 최신화 버튼의 `repoId`를 `stream`으로 바꿔 저장하고 누르면 202 `runId`가 온다. `GET /api/v1/runs/{runId}`가 `succeeded`가 될 때까지 본다. **실제 `~/config`를 당기고 `setup.sh`를 실행**하므로 원하는 때만 한다.
5. 웹사이트 버튼은 누르면 PC 기본 브라우저에 주소가 열려야 한다(Windows는 §3의 미확정 방식이라 첫 확인이 필요하다).

## 8. 다음

V1-C 관문: 에이전트·어댑터 적대적 리뷰(진행 파일 §3, 다른 회사 모델). 리뷰어에게 줄 점검 후보 — ① Windows `rundll32` 인자 처리, ② `save-config` 확인 토큰의 TOCTOU(확인 후 `status` 재조회와 `add` 사이), ③ `repos.json` 경로 검증(절대 경로만 보고 존재·Git 저장소 여부는 보지 않음), ④ 묶음이 키 대기열을 길게 점유(최대 지연 합 10초 + 단계별 5초).

## 9. PR #7 리뷰 수정 (2026-12-09, macOS)

- config 저장은 미추적 파일만 등록하고 확인한 리터럴 경로를 `git commit --only`로 커밋한다. 스테이징된 삭제·이름 변경을 임시 원격에서 확인했다. `fetch` 중 별도로 스테이징된 파일은 원격 커밋에서 빠지고 로컬 인덱스에 남는다.
- 묶음 사전 검사에서 Studio One 키 주입기의 실행 조건을 확인한다. Windows 설정에서 `DAW_PROCESS`가 없으면 앞 단계의 웹사이트를 열지 않고 `409 COMMAND_UNAVAILABLE`을 반환한다.
- 회귀 테스트 3개는 수정 전 모두 실패했고, 수정 후 `node --test test/*.test.js` 132개가 통과했다(Node 24). Git 검증은 임시 저장소와 임시 원격을 사용했고 실제 Windows 키 주입과 브라우저 열기는 미실행이다.
