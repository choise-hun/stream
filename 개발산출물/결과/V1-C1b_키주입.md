# V1-C1b 결과 — Windows·Mac 키 주입

- **작성:** 2026-12-09 · Windows · [시니어] Claude · 브랜치 `feat/v1-c1b-key-injection`
- **기준:** `main` `0917f87` · 명세 [V1-C1b 구현 명세](../명세/V1-C1b_구현명세.md)
- **상태:** 구현·자동 검증 완료. **정량 실측(명세 §7)과 실제 DAW·Mac 확인은 미실행**이다(§4). 사용자가 원하는 시점에 다시 요구하기로 했다(2026-12-09).

## 1. 사용자 결정 (2026-12-09, 명세 §9 추천안)

| Q | 결정 |
| --- | --- |
| Q1 | Windows에서 Mac 이름 조합(`Command+…`)은 변환하지 않고 409 `COMMAND_UNAVAILABLE` |
| Q2 | Windows 대상 프로세스 이름 기본값 없음. `DAW_PROCESS` 설정 전에는 409 |
| Q3 | 실물 DAW·Mac 실측은 "미실행, 확인 절차 첨부"로 기록하고 PR 게시 |
| 추가 | 실측 도구가 창을 반복해서 띄워 PC를 쓸 수 없게 했다. **정량 실측은 사용자가 요구할 때 다시 한다.** 도구에는 `--run` 없이는 실행되지 않는 가드를 넣었다 |

## 2. 한 일

| 파일 | 내용 |
| --- | --- |
| `app/agent/key-injector.js` (신규, 191줄) | `createInjector` → `check`·`press`·`close`. macOS는 `osascript` 1회, Windows는 상주 PowerShell 도우미(JSON 한 줄 프로토콜). 시간 제한 5초, 시작 제한 10초, 시간 초과·도우미 사망 시 재전송 없음 |
| `app/agent/win-input.ps1` (신규, 153줄) | `SendInput` 도우미. 앞 창 확인 2회(앞으로 가져온 뒤·전송 직전), 대상 상승 권한 판정, 요청 값 재검증, 전달 개수 부족 시 수식 키 뗌 |
| `app/agent/execution.js` | Windows 키 표(`WIN_VK`·`WIN_MODIFIERS`, `Win` 없음), `parseCombo`(자기 속성만·중복 수식 거절), `DAW_BUNDLE_ID`·프로세스 이름 검사, Mac 스크립트를 실행 중 확인 + 앞 창 확인 + 키 전송으로 교체 |
| `app/server.js` | `runKey`가 주입기를 부른다(`check`는 대기열 밖, `press`는 대기열 안). `platform`·`dawProcess` 옵션, 잘못된 `DAW_BUNDLE_ID`·`DAW_PROCESS`는 시작 때 예외, `server` `close` 때 `injector.close()`. `createQueue`는 바꾸지 않았다 |
| `test/key-injector.test.js` (신규) | 명세 §8 K1~K11 |
| `test/server.test.js` | 테스트 기본 플랫폼을 `darwin`으로 고정, T17(500→409), T18(새 스크립트), T19(내부 문구 비노출), T22(번들 ID 형식) 기대값을 명세에 맞게 변경 |
| `test/manual/win-foreground-probe.ps1`, `win-measure.js` (신규) | 실측 도구. 키를 기록하는 창 두 개. `--run`을 줘야만 실행 |

소스 추가는 테스트·수동 도구 제외 약 380줄로 명세 §2의 기준(500줄)을 지켰다.

## 3. 실행한 검증

| 명령·방법 | 결과 |
| --- | --- |
| `node --test test/*.test.js` | **56개 통과, 실패 0**(기존 T1~T27 포함, 새 K 시험 13개) |
| 변이 1: Mac 스크립트의 앞 창 확인 줄 제거 | K9 실패, 되돌리면 통과 |
| 변이 2: 시간 초과 때 도우미를 종료하지 않음 | K5·K8 실패, 되돌리면 통과 |
| 변이 3: 시간 초과 뒤 같은 키를 다시 전송 | K5·K8 실패, 되돌리면 통과 |
| 실제 PowerShell 도우미 + 키 기록 창(이 PC) | 도우미 시작 성공(`Add-Type` 컴파일 포함), `F13`이 `vk=124`로, `Ctrl+Shift+F19`가 `vk=130` + `ctrl=1 shift=1`로 대상 창에 기록됨, 꺼진 프로세스 이름은 `TARGET_NOT_FOREGROUND` |

**실측에서 잡은 결함(수정함):** 도우미가 `INPUT` 구조체를 PowerShell에서 채웠는데, 중첩 구조체(`$i.u.ki.wVk = …`)는 복사본만 바뀌어 `vk=0`인 입력이 전달됐다. `SendInput`은 개수만 돌려줘 성공으로 보였다. 구조체 생성을 C#(`SdsWin.MakeKey`)로 옮기고 같은 방법으로 다시 확인했다. 가짜 자식을 쓰는 자동 시험으로는 잡을 수 없는 종류라, 실제 `SendInput` 경로는 §4의 실측으로 계속 확인해야 한다.

### 3.1 참고치 (기준 판정에 쓰지 않음)

수정 후 한 번 돌린 측정 중 신뢰할 수 있는 것만 적는다. 같은 실행의 키 인식·도우미 종료 항목은 probe 로그의 줄 끝 문자(`\r`)로 비교가 어긋나거나 대상 창이 앞에 오지 않아 **무효**였다(도구를 고쳤지만 다시 돌리지 않았다).

| 항목 | 값 | 비고 |
| --- | --- | --- |
| 지연(대상이 앞, 도우미 가동 중) | 50회 중앙값 12.7ms, 95번째 22.5ms, 최대 33.7ms | 기준(150·300ms) 이내. 측정 구간은 `press` 호출~응답 |
| 첫 누름(도우미 시작 포함) | 430~590ms | 기준에서 제외하기로 한 항목 |
| 방해 창으로 새어 나간 키 | 이 PC의 모든 실행에서 0개 | 방해 창을 앞에 둔 시도 34번은 대상으로 정상 전달됐다. 6번은 결과 판정 불명(무효 로그), 10번은 방해 창이 앞에 오지 않아 제외 |
| 포그라운드 제한(E2) | 단독 진단에서 `SetForegroundWindow`가 `True`를 돌려줘도 전면이 바뀌지 않았고 `AttachThreadInput` 단계는 `False`였다 | 이 경우 도우미는 키를 보내지 않고 `TARGET_NOT_FOREGROUND`를 낸다. "DAW를 앞으로 가져오기"는 신뢰할 수 없고 **사용자가 이미 앞에 둔 DAW**에서 확실히 동작한다 |
| 실행 환경 | PowerShell `FullLanguage`, 실행 정책 `CurrentUser=RemoteSigned`, 나머지 `Undefined`. `-ExecutionPolicy Bypass` 없이 도우미가 실행됨 | |

### 3.2 PR #5 리뷰와 CI 수정

| 근거 | 조치 및 검증 |
| --- | --- |
| [상주 도우미의 stdout 누적](https://github.com/choise-hun/stream/pull/5#discussion_r4852009872) | Windows 도우미를 `spawn`과 표준 입출력 파이프로 실행. 실제 Node 자식 프로세스에서 응답 누계 1 MiB 초과 후에도 같은 프로세스가 요청을 처리하는 회귀 확인 |
| [DRY_RUN의 OS·DAW 의존](https://github.com/choise-hun/stream/pull/5#discussion_r4852009876) | Windows·macOS 키 표로 조합을 검사하고 같은 대기열에서 로그를 남김. Linux·Windows·macOS를 지정한 HTTP 테스트에서 DAW 없이 로그를 남기고 잘못된 조합은 거부함을 확인 |
| [이미 눌린 수식 키](https://github.com/choise-hun/stream/pull/5#discussion_r4852009883) | `SendInput` 직전 Shift·Ctrl·Alt·Windows 키 상태를 확인. 눌린 수식 키가 있으면 전송 없이 기존 `502 INPUT_FAILED`와 재시도 안내를 반환. PowerShell에서 키 상태와 전송 함수를 대체한 검증으로 차단 10건과 정상 1건 확인. 실제 키 입력은 미실행 |
| [기존 Node 22 CI 실패](https://github.com/choise-hun/stream/actions/runs/48235500498/job/148069497029) | Linux Node 22에서 기존 K5 등 9건 취소 재현. 준비·응답 대기 타이머가 만료까지 이벤트 루프를 유지하도록 수정. `node --test test/*.test.js`는 Linux Node 22.23.5와 Windows Node 26.8.1 각각 60개 통과. 최신 원격 결과는 [PR 검사 탭](https://github.com/choise-hun/stream/pull/5/checks)에 표시 |

Windows에서는 실제 PowerShell 프로세스가 시작되고 존재하지 않는 대상 요청에 `502 TARGET_NOT_FOREGROUND`를 반환하는 것도 확인했다.

## 4. 미실행·남은 범위

| 항목 | 사유 | 다음 |
| --- | --- | --- |
| **명세 §7.1 정량 실측 전체**(F13~F20×수식 40조합, 방해 창 50회, 지연, 도우미 강제 종료, 관리자 권한 대상) | 실측 도구가 창을 반복해 띄워 사용자가 PC를 쓸 수 없었다. 사용자가 중단을 요청했다 | 사용자가 요구하면 `node test/manual/win-measure.js --run`을 실행한다. 실행 전 안내하고 키보드를 쓰지 않을 때 돌린다 |
| 창 전환 기준(방해 창에 들어간 키 0개, 실패는 전부 `TARGET_NOT_FOREGROUND`) | 위와 같음. 참고치로는 0개 | 같음 |
| 도우미 강제 종료 후 재시작 | 자동 시험 K5·K6이 대신 확인. 실제 프로세스는 미확인 | 같음 |
| 관리자 권한 대상(`TokenElevation` 판정이 실제로 되는지) | 미실행 | 같음. 판정이 안 되면 안내 문구만 확정 |
| 두 DAW의 실제 프로세스 이름, 실제 Studio One의 F13~F20·수식 인식 | 이 PC에 DAW 없음 | §5 확인 절차 |
| Mac `osascript` 실제 실행(앞 창 확인·꺼진 앱·권한 없음) | 이 세션에 Mac 없음. 스크립트 줄 구성과 오류 분류만 자동 시험(K9) | §5 확인 절차 |
| **A1 §6.3 마지막 문단 판단** | 참고치에서 포그라운드 제한이 관찰됐다 | **사용자 결정 필요:** Windows에서 "DAW가 이미 앞에 있을 때만 전송"으로 좁힐지. 현재 구현은 가져오기를 시도하되 실패하면 보내지 않는다(어느 쪽이든 오입력은 없다). `SDS_FG_ATTACH=0`으로 `AttachThreadInput` 단계를 끌 수 있다 |
| 명세 §3.3의 "task는 5초 안에 끝난다" | 도우미 시작 10초 + 요청 5초까지 걸릴 수 있다. 종료는 보장된다(대기열이 멈추지 않음) | 명세 문구를 이번 PR에서 고쳤다 |
| `DRY_RUN`, 기존 응답 모양 | 변경 없음. 기존 API는 `{ ok, error }`, 상태 코드만 500→409·502·504로 바뀜(화면은 상태 코드를 쓰지 않는다) | — |

## 5. 사용자 확인 절차 (실물 DAW·Mac)

**Windows, 실제 DAW**
1. DAW를 켜고 `Get-Process | Where-Object MainWindowTitle | Select ProcessName, MainWindowTitle`로 **프로세스 이름**을 기록한다(Studio One·FL Studio 각각).
2. `DAW_PROCESS="<이름>" node app/server.js`로 켜고 연결한 뒤, DAW의 키보드 단축키 설정에 `F13`과 `Ctrl+Alt+F19` 등을 할당하고 버튼으로 눌러 동작하는지 본다.
3. DAW를 다른 앱 뒤로 보내고 눌러 본다: 키가 다른 앱에 들어가지 않고 오류 안내가 나와야 한다.
4. DAW를 관리자 권한으로 실행하고 눌러 본다: 안내 문구(관리자 권한)가 나오는지, 키가 조용히 사라지는지 기록한다.

**Mac**
1. `node app/server.js`(`DAW_BUNDLE_ID` 기본 `com.fender.studioapp`)로 켜고 연결한다.
2. DAW가 꺼진 상태에서 누르면 DAW가 **실행되지 않고** `TARGET_NOT_FOREGROUND` 안내가 나와야 한다.
3. DAW가 켜져 있고 다른 앱이 앞일 때 누르면 DAW가 앞으로 오고 단축키가 동작해야 한다.
4. 시스템 설정의 접근성 권한을 끄고 누르면 권한 안내가 나와야 한다.

## 6. 다음 step에 필요한 것

- **C2:** `createInjector(...).press(combo)`가 키 한 개를 보내는 유일한 자리다. 새 API는 `ApiError` 코드를 그대로 응답에 쓰면 된다(`TARGET_NOT_FOREGROUND`·`INPUT_FAILED`·`EXECUTION_TIMEOUT`·`COMMAND_UNAVAILABLE`). OS별 키 저장 형식(B1 §5)과 `Ctrl`·`Alt` 이름 규칙은 C2가 정한다. Windows 대상 이름(`DAW_PROCESS`)을 프로파일에 둘지도 C2에서 정한다.
- **C3:** FL Studio는 MIDI가 주 경로이므로 이 주입기를 재사용하지 않는다(키 보조 명령만 해당).
- **E2:** 자동 시작에서는 `DAW_PROCESS`·`DAW_BUNDLE_ID` 환경 변수 전달이 필요하다.
