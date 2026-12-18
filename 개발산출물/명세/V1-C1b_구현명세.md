# V1-C1b 구현 명세 — Windows·Mac 키 주입

> 공통 계약의 원본은 [V1-A1 명세](V1-A1_명세.md) §4.3·§6이다. 이 문서는 C1b가 구현할 범위, A1이 비워 둔 값, 실패 조건, 검증 기준을 정한다.
> 아래 동작은 **전부 미구현**이다. 현재 코드의 사실은 §0에만 적는다.

- **담당:** [시니어] Claude. OS 입력과 프로세스 수명, 시간 초과 경합을 다룬다.
- **작성:** 2026-12-09 · **상태:** 구현 완료(결과 [V1-C1b_키주입](../결과/V1-C1b_키주입.md)). 사용자 결정 Q1~Q3는 추천안으로 확정(2026-12-09)
- **기준 코드:** `main` `0917f87`(PR #4 머지) · 브랜치 `feat/v1-c1b-key-injection`
- **선행:** V1-C1a(머지됨), V1-B1(결정 완료)
- **진행 파일:** [진행_V1.md](../완료/진행_V1.md)

## 0. 전제

### 0.1 현재 코드 (직접 읽어 확인)

| P# | 사실 | 근거 | C1b 처리 |
| --- | --- | --- | --- |
| P1 | 키 주입은 `osascript`뿐이다. Windows에서 누르면 `osascript` 실행 실패가 일반 `Error`로 올라가 500이 된다 | `app/server.js` `runKey` | §3 |
| P2 | Mac 스크립트는 `activate` + 0.05초 대기 후 키를 보낸다. 앞으로 왔는지 확인하지 않는다. 꺼진 앱이면 `activate`가 앱을 **실행**한다 | `app/agent/execution.js` `keyScript` | §4.1 |
| P3 | `DAW_BUNDLE_ID`는 형식 검사 없이 AppleScript 문자열에 들어간다. 입력은 환경 변수·옵션뿐이다 | `app/server.js:31`, `execution.js:21` | §5 |
| P4 | 실패 종류가 구분되지 않는다. 키 표에 없는 조합·`osascript` 오류·시간 초과가 모두 일반 `Error`다 | `app/server.js` `runKey` | §6 |
| P5 | `createQueue`는 task의 Promise가 끝나야 다음으로 간다. 끝나지 않는 task가 있으면 대기열 전체가 멈춘다 | `execution.js` `pump` | task가 항상 끝나도록 §3.3의 시간 제한 |
| P6 | 이 PC(Windows 11, Node 26.8.1)에는 Studio One·FL Studio가 설치돼 있지 않고 `out/mapping.json`도 없다. PowerShell은 `FullLanguage`, 실행 정책은 `CurrentUser=RemoteSigned`, 나머지 `Undefined`다 | 2026-12-09 `Get-ExecutionPolicy -List`, 설치 경로 조회 | §7 실측 방법 |
| P7 | 이 세션에는 Mac이 없다 | 환경 | §7 |
| P8 | 기존 화면은 `/api/press` 실패 시 `e.message`만 토스트로 보인다. HTTP 상태 코드에는 의존하지 않는다 | `app/public/app.js:156-159` | 상태 코드 변경(500 → 502·504·409)이 화면을 깨지 않는다 |

### 0.2 외부 문서 (2026-12-09 다시 확인)

| E# | 사실 | 출처 |
| --- | --- | --- |
| E1 | `SendInput`은 UIPI에 막힌다. 같거나 낮은 무결성 수준의 앱에만 입력할 수 있고, 막혀도 `GetLastError`·반환값으로 원인을 알 수 없다 | [SendInput](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-sendinput) |
| E2 | `SetForegroundWindow`는 호출 프로세스가 전면 프로세스이거나 전면 프로세스가 시작했거나 전면 창이 없는 등 조건일 때만 성공한다. 전면 프로세스가 `LockSetForegroundWindow`로 막을 수도 있다 | [SetForegroundWindow](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setforegroundwindow) |
| E3 | F13~F24의 가상 키는 `0x7C`~`0x87`, F1~F12는 `0x70`~`0x7B`다. Win+F17은 시스템이 쓰므로 Windows 조합에서 Win 키를 뺀다 | [Virtual-Key Codes](https://learn.microsoft.com/en-us/windows/win32/inputdev/virtual-key-codes) |
| E4 | `execFile`은 셸 없이 실행하고 `ChildProcess`를 돌려준다. 콜백은 프로세스가 끝나야 호출된다 | [child_process](https://nodejs.org/api/child_process.html) |

E1·E2는 2026-12-09 원문에서 해당 문장을 직접 확인했다. E3·E4는 A1에서 확인한 내용을 그대로 쓴다.

## 1. 결정

`기본값(Claude)`는 A1이 정하지 않은 값을 채운 것이다. **사용자 결정이 필요한 것은 §9의 질문 3개뿐이다.**

| ID | 결정 | 이유 | 상태 |
| --- | --- | --- | --- |
| C1b-D1 | Windows는 A1 §6.2 1순위: **상주 PowerShell 도우미**(`app/agent/win-input.ps1`)가 `SendInput`을 호출한다. Node는 표준 입력으로 한 줄 JSON을 보내고 한 줄 응답을 받는다 | A1에서 추천·사용자 승인. 외부 패키지가 없다 | A1 확정 |
| C1b-D2 | 도우미는 `-NoProfile -NonInteractive -File <고정 경로>`로 시작하고 **`-ExecutionPolicy Bypass`를 쓰지 않는다** | 회사 PC의 정책을 우회하지 않는다. 정책이 막으면 `INPUT_FAILED`와 안내 문구로 끝낸다 | 기본값(Claude) |
| C1b-D3 | 도우미는 **처음 누를 때 시작**하고 이후 재사용한다. 에이전트가 끝나면(`server` `close`) 도우미도 끝낸다. Node가 비정상 종료돼도 표준 입력이 닫히면 도우미가 스스로 끝낸다 | 안 쓰는 동안 프로세스를 두지 않는다. 고아 프로세스가 남지 않는다 | 기본값(Claude) |
| C1b-D4 | 도우미는 수식 키 누름·키 누름·키 뗌·수식 키 뗌을 **`SendInput` 한 번의 배열**로 보낸다. 반환된 개수가 모자라면 이 조합의 수식 키를 모두 뗀다 | 중간에 다른 입력이 끼지 않는다. A1 §6.1-5(중간 실패해도 누른 수식 키는 뗀다) | 기본값(Claude) |
| C1b-D5 | 앞 창 확인은 **두 번**이다. 앞으로 가져온 직후(최대 500ms, 50ms마다)와 `SendInput` 직전. 둘 다 통과해야 보낸다 | 확인과 전송 사이에 포커스가 바뀌는 틈을 줄인다. 완전히 없애지는 못한다(§8) | 기본값(Claude) |
| C1b-D6 | **앞으로 가져오는 방법은 단계적이다.** ① 이미 앞이면 통과 ② 최소화돼 있으면 복원 후 `SetForegroundWindow` ③ 실패하면 `AttachThreadInput` 방식. **Alt 키를 대신 눌러 제한을 푸는 방법은 쓰지 않는다** | Alt 입력은 대상 앱의 메뉴를 열 수 있다. ③이 필요한지는 §7 실측이 정한다 | 기본값(Claude), ③의 채택은 실측 후 |
| C1b-D7 | 시간 제한은 키 한 번당 **5초**(A1 `EXECUTION_TIMEOUT`)다. 시간이 지나면 Windows는 도우미를 강제 종료하고, Mac은 `execFile`의 `timeout`이 종료한다. 입력이 이미 전달됐을 수 있어 **자동으로 다시 보내지 않는다** | 키 방식은 성공 여부를 알 수 없다. 같은 키가 두 번 들어가는 쪽이 더 위험하다 | A1 확정(5초), 재시도 금지는 기본값(Claude) |
| C1b-D8 | Mac은 **`osascript` 한 번 호출 안에서** 실행 중 확인 → `activate` → 앞 창 확인(최대 500ms) → `key code`를 한다. 꺼진 앱은 **실행하지 않고** `TARGET_NOT_FOREGROUND`다 | P2. 버튼 하나로 DAW가 예기치 않게 켜지면 안 된다 | 기본값(Claude) |
| C1b-D9 | 이번 단계는 **DRY_RUN을 바꾸지 않는다.** `DRY_RUN`이면 지금처럼 주입기를 부르지 않고 로그만 남긴다 | 범위 | 유지 |

## 2. 파일과 공개 함수

| 경로 | 구분 | 하는 일 |
| --- | --- | --- |
| `app/agent/key-injector.js` | 신규 | `createInjector({ platform, execFile, dawBundleId, dawProcess, log })` → `{ press(combo), close() }`. 플랫폼별 변환·도우미 수명·시간 제한·오류 분류 |
| `app/agent/win-input.ps1` | 신규 | 상주 도우미. 한 줄 JSON을 읽어 앞 창 확인·`SendInput`·한 줄 응답 |
| `app/agent/execution.js` | 수정 | `keyScript`에 `DAW_BUNDLE_ID` 형식 검사와 새 Mac 스크립트, Windows 키 표(`WIN_VK`, `WIN_MODIFIERS`), `parseCombo(platform, combo)` |
| `app/server.js` | 수정 | `runKey`가 주입기를 부른다. `createAgent`가 `execFile`·`platform`·`dawProcess` 옵션을 받고 `server` `close` 때 `injector.close()`를 부른다. `DAW_BUNDLE_ID` 형식이 틀리면 시작 때 실패 |
| `test/key-injector.test.js` | 신규 | 가짜 `execFile`·가짜 자식 프로세스로 §8 자동 검증 |
| `test/server.test.js` | 수정 | T18의 Mac 스크립트 기대값만 새 스크립트로 바꾼다. 나머지 T1~T27은 그대로 통과해야 한다 |
| `test/manual/win-foreground-probe.ps1` | 신규 | §7 Windows 실측 도구(키를 기록하는 창 두 개). 앱 코드가 아니며 CI에서 돌리지 않는다 |

바꾸지 않는다: `createQueue`(순서·종료 조건), `createRegistry`, 페어링, 정적 경로, 기존 응답 모양 `{ ok, error }`, `/api/v1/press`, 프로파일.
**크기 기준:** 테스트·수동 도구를 뺀 소스 추가 **500줄 이하**(`key-injector.js` ~170, `win-input.ps1` ~130, `execution.js` ~60, `server.js` ~30). 넘기면 구현 중 멈추고 알린다.

## 3. 주입기 계약

### 3.1 입력과 키 표

- `press(combo)`는 `combo` 문자열 하나를 받는다. 구분자는 `+`, 마지막이 키다.
- **Mac 표(기존 그대로):** 키 `F1`~`F20`, 수식 `Command`·`Shift`·`Option`·`Control`.
- **Windows 표(신규):** 키 `F1`~`F20` → `0x70`~`0x83`. 수식 `Ctrl`(`0xA2`)·`Shift`(`0xA0`)·`Alt`(`0xA4`). **`Win`은 없다**(E3).
- 표는 자기 속성만 인정한다(`hasOwnProperty`). 같은 수식을 두 번 쓴 조합은 거절한다.
- **현재 OS의 표에 없는 조합**(예: Windows에서 `Command+F19`)은 변환하지 않는다. `COMMAND_UNAVAILABLE`(409) "이 PC(Windows)에서 쓸 수 없는 키입니다". 자동 변환(`Command`→`Ctrl`)은 하지 않는다(B1 §5: OS별 키는 따로 저장). **질문 Q1.**
- 도우미에 보내는 값은 **검증된 숫자 키 코드와 검증된 프로세스 이름뿐**이다(불변식 1).

### 3.2 Windows 도우미 프로토콜

Node → 도우미 (한 줄 JSON, `\n` 끝):

```json
{"id":7,"target":"Studio One","mods":[162,160],"key":126}
```

도우미 → Node (한 줄):

| 응답 | 뜻 |
| --- | --- |
| `{"ready":true}` | 시작 직후 한 번. 이 줄을 받기 전에는 요청을 보내지 않는다. 시작 제한 **10초**(안에 못 받으면 `INPUT_FAILED`) |
| `{"id":7,"ok":true}` | `SendInput`이 요청한 이벤트 수를 모두 전달함 |
| `{"id":7,"ok":false,"code":"TARGET_NOT_FOREGROUND"}` | 대상이 꺼져 있거나 500ms 안에 앞으로 오지 않았다. 키를 보내지 않았다 |
| `{"id":7,"ok":false,"code":"INPUT_FAILED","detail":"…"}` | 전달 개수 부족, 대상이 상위 권한(§3.5), 그 밖의 호출 실패 |

- `id`가 다른 응답은 버린다. 한 번에 한 요청만 보낸다(대기열이 보장하고 도우미도 처리 중이면 거절).
- `target`은 `^[A-Za-z0-9 ._-]{1,64}$`이고 끝의 `.exe`는 떼어 비교한다(대소문자 무시). 맞지 않으면 시작할 때 실패한다(Mac의 `DAW_BUNDLE_ID`와 같다).
- 도우미 표준 오류는 마지막 2KB만 보관한다. 오류 응답 본문에는 **내용을 넣지 않고** 로그에만 쓴다(경로·내부 메시지 비노출, A1 `INTERNAL`과 같은 원칙).

### 3.3 시간 제한과 수명

| 상황 | 동작 |
| --- | --- |
| 5초 안에 응답이 없음 | 도우미 강제 종료 → `EXECUTION_TIMEOUT`(504). 다음 요청에서 다시 시작한다. 키는 다시 보내지 않는다 |
| 도우미가 응답 전에 끝남(강제 종료·충돌) | `INPUT_FAILED`(502). 다음 요청에서 다시 시작한다. 다시 보내지 않는다 |
| 도우미 시작 실패(파일 없음·정책 차단·`Add-Type` 실패) | `INPUT_FAILED`(502) + 안내 문구. 다음 요청에서 다시 시도한다 |
| Mac `osascript`가 5초를 넘김 | `execFile` `timeout`이 종료 → `EXECUTION_TIMEOUT` |
| `close()` | 도우미의 표준 입력을 닫고 1초 뒤에도 살아 있으면 강제 종료. 이미 끝났으면 아무것도 하지 않는다 |

task는 어떤 경우에도 끝난다(P5): 도우미 시작 10초 + 요청 5초 이내. 시간이 지난 뒤 도착한 응답은 버린다.

### 3.4 Mac 스크립트 (`-e` 줄)

```
if not (application id "<ID>" is running) then error "TARGET_NOT_FOREGROUND" number 1001
tell application id "<ID>" to activate
set frontId to ""
repeat 10 times
  tell application "System Events" to set frontId to bundle identifier of first application process whose frontmost is true
  if frontId is "<ID>" then exit repeat
  delay 0.05
end repeat
if frontId is not "<ID>" then error "TARGET_NOT_FOREGROUND" number 1001
tell application "System Events" to key code <N> using {<mods>}
```

분류: 종료 코드가 0이 아닐 때 표준 오류에 `TARGET_NOT_FOREGROUND`가 있으면 그것, `not allowed`·`1002`·`-25211`·`-1743`(접근성·자동화 권한)이면 `INPUT_FAILED` + 권한 안내, `err.killed`(시간 제한)이면 `EXECUTION_TIMEOUT`, 그 밖은 `INPUT_FAILED`. `<ID>`는 §5 검사를 통과한 값만 들어간다.

### 3.5 오류와 안내 문구

| code | HTTP | 새 `error`(한국어) |
| --- | --- | --- |
| `TARGET_NOT_FOREGROUND` | 502 | DAW가 꺼져 있거나 앞으로 오지 않았어요. DAW를 켜고 다시 누르세요. |
| `INPUT_FAILED` | 502 | 키를 보내지 못했어요. (Mac) 시스템 설정의 접근성·자동화 권한을 확인하세요. (Windows) DAW를 관리자 권한 없이 실행했는지 확인하세요. |
| `EXECUTION_TIMEOUT` | 504 | 키 입력이 5초 안에 끝나지 않았어요. 입력이 전달됐는지 확인하고 필요하면 다시 누르세요. |
| `COMMAND_UNAVAILABLE` | 409 | 이 PC에서 쓸 수 없는 키입니다 / (Windows) DAW 프로세스 이름이 설정돼 있지 않아요 |

- 기존 `/api/*`는 `{ ok:false, error }`만 보낸다(불변식 4). `code`는 새 API에서만 나간다. 상태 코드는 500에서 위 표로 바뀐다(P8: 화면은 상태 코드를 쓰지 않는다).
- **관리자 권한 DAW(E1):** `SendInput`은 막혀도 성공처럼 보인다. 도우미는 대상 프로세스의 상승 여부(`TokenElevation`)를 읽어 **도우미보다 높으면 키를 보내지 않고** `INPUT_FAILED`로 알린다. 읽을 수 없으면(접근 거부) 그 사실을 `detail`에 남기고 보낸다. 이 판정이 실제로 가능한지는 §7에서 실측한다. 에이전트를 관리자 권한으로 올리지 않는다.

## 4. Mac 변경 요약

- 앞 창 확인과 꺼진 앱 처리(C1b-D8). 기존의 `activate` 후 0.05초 대기 방식은 없앤다.
- 오류 분류와 시간 제한 매핑(§3.4). `execFile("osascript", args, { timeout: 5000 })`와 인자 배열 방식은 그대로다.

## 5. `DAW_BUNDLE_ID`·프로세스 이름 검사

| 값 | 규칙 | 실패 시 |
| --- | --- | --- |
| `DAW_BUNDLE_ID`(Mac) | `^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$`, 128자 이하 | `createAgent`가 시작 때 예외. 메시지에 값을 그대로 넣지 않고 규칙만 적는다. `keyScript`도 같은 검사를 한 번 더 한다(안쪽 방어) |
| `DAW_PROCESS`(Windows) | `^[A-Za-z0-9 ._-]{1,64}$`(끝 `.exe`는 뗀다) | 같다 |
| 값이 없을 때 | Mac: 기존 기본값 `com.fender.studioapp`. **Windows: 기본값 없음**(실제 이름은 §7에서 사용자 PC로 실측해야 한다, P6) | Windows에서 누르면 `COMMAND_UNAVAILABLE` "DAW 프로세스 이름이 설정돼 있지 않아요". **질문 Q2** |

설정 방법은 환경 변수 `DAW_PROCESS`와 `createAgent` 옵션 `dawProcess`다(기존 `DAW_BUNDLE_ID`와 같은 방식). 설정 화면은 범위 밖이다.

## 6. 실패 조건 한눈에 보기

| 조건 | 결과 | 키가 OS로 나갔나 |
| --- | --- | --- |
| 현재 OS 표에 없는 조합 | 409 `COMMAND_UNAVAILABLE` | 아니오 |
| 대상 이름 미설정(Windows) | 409 `COMMAND_UNAVAILABLE` | 아니오 |
| 대상 꺼짐·앞으로 안 옴 | 502 `TARGET_NOT_FOREGROUND` | 아니오 |
| 대상이 상위 권한(판정 가능할 때) | 502 `INPUT_FAILED` | 아니오 |
| 도우미 시작 실패·권한 없음·전달 개수 부족 | 502 `INPUT_FAILED` | 모름(부분 전달 시 수식 키는 뗀다) |
| 5초 초과 | 504 `EXECUTION_TIMEOUT` | **모름** |
| 연결 끊김(대기 중) | 응답 없음, 실행 안 함(C1a 그대로) | 아니오 |

## 7. 실측 계획 (A1 §6.3)

**이 PC에는 두 DAW도 Mac도 없다(P6·P7).** 그래서 실측을 둘로 나눈다. 둘째는 **미실행으로 남기고** 결과 문서에 그대로 적는다. 대체 증거로 완료를 선언하지 않는다.

### 7.1 이 PC에서 실행(대체 대상 사용)

`test/manual/win-foreground-probe.ps1`이 키를 기록하는 창 두 개를 만든다: **대상 창**(프로세스 이름을 `DAW_PROCESS`로 지정)과 **방해 창**. 둘 다 받은 키의 가상 키 코드·수식 상태를 파일에 남긴다.

| A1 §6.3 항목 | 방법 | 통과 기준 |
| --- | --- | --- |
| F13~F20과 `Ctrl`·`Shift`·`Alt` 조합 | 대상 창을 앞에 두고 F13~F20 각각과 수식 조합을 보낸다 | 대상 창 기록의 키·수식이 보낸 것과 같다. 8개 키 × (없음, `Ctrl`, `Shift`, `Alt`, `Ctrl+Shift`) |
| 창 전환 | 방해 창을 앞에 둔 채 50번 누른다 | **방해 창에 들어간 키 0개.** 키가 대상으로 갔거나 `TARGET_NOT_FOREGROUND`여야 하고, 실패는 전부 그 코드다. 성공·실패 횟수와 ②·③ 단계별 성공률을 기록한다 |
| 지연 | 대상이 이미 앞에 있을 때 50번, 도우미가 이미 떠 있는 상태에서 요청 수신~응답까지 | 중앙값 150ms 이하, 95번째 백분위 300ms 이하. **첫 누름(도우미 시작 포함)은 따로 기록**하고 기준에서 뺀다 |
| 도우미 종료 | 도우미를 강제 종료한 직후 한 번, 그다음 한 번 누른다 | 첫 요청은 `INPUT_FAILED`, 키는 다시 가지 않는다(기록 개수 불변). 다음 요청은 성공 |
| 관리자 권한 대상 | 대상 창을 관리자 권한으로 띄운다 | 키가 막히는지, 도우미가 `TokenElevation`으로 알아내는지 기록하고 안내 문구를 확정한다 |
| 정책 | `Get-ExecutionPolicy -List`와 `$ExecutionContext.SessionState.LanguageMode`를 결과에 적는다 | 기록(통과 기준 없음) |

1순위가 창 전환이나 지연 기준을 못 지키면 A1 §6.3 마지막 문단을 따른다: 원인을 PowerShell과 Windows 창 전환 제한(E2)으로 나눈다. 후자면 **"DAW가 이미 앞에 있을 때만 전송"으로 좁힐지 사용자에게 묻는다**(여기서 임의로 정하지 않는다).

### 7.2 사용자 PC에서만 가능(미실행으로 기록)

| 항목 | 이유 |
| --- | --- |
| 두 DAW의 **실제 프로세스 이름**(Studio One·FL Studio) 기록 | 이 PC에 설치돼 있지 않다 |
| 실제 Studio One이 F13~F20·수식 조합을 같은 키로 인식 | 같다 |
| 관리자 권한으로 실행한 실제 DAW | 같다 |
| Mac의 `osascript` 실제 실행(앞 창 확인·꺼진 앱·권한 없음) | Mac이 없다 |

이 항목을 위해 **사용자가 실행할 확인 절차 한 쪽**(`결과/V1-C1b_키주입.md` §5: 명령 3~4개와 기록할 값)을 결과 문서에 넣는다.

## 8. 자동 검증 기준 (`test/key-injector.test.js`, 가짜 `execFile`·가짜 자식)

| # | 시험 | 기준 |
| --- | --- | --- |
| K1 | Windows 변환 | `Ctrl+Shift+F19` → `{"mods":[162,160],"key":130,...}`. `Win`·`Command`·`F21`·상속 속성(`constructor`)·중복 수식 → 도우미에 **아무것도 보내지 않고** `COMMAND_UNAVAILABLE` |
| K2 | 한 줄 프로토콜 | 도우미 입력은 `JSON.parse`가 되는 한 줄이고 숫자·허용 이름만 있다. 요청 안에 줄바꿈이 없다 |
| K3 | 도우미 재사용 | 연속 2번 누르면 `execFile`은 1번 호출. 두 번째 요청은 첫 번째 응답 뒤에만 쓴다 |
| K4 | 오류 분류 | 도우미 응답 `TARGET_NOT_FOREGROUND`·`INPUT_FAILED`가 각각 502와 같은 `code`. 알 수 없는 응답 코드는 `INPUT_FAILED` |
| K5 | 시간 초과 | 응답을 주지 않으면 5초(가짜 타이머)에 504, 도우미 종료가 호출됨, 이어지는 다음 요청은 새 도우미를 시작한다. 늦은 응답은 무시. **키를 다시 보내지 않는다** |
| K6 | 도우미 사망 | 응답 전 종료 → 502 `INPUT_FAILED`, 다시 보내지 않음, 다음 요청에서 재시작 |
| K7 | 시작 실패·준비 시간 초과 | `ready` 없이 종료 또는 10초 → `INPUT_FAILED`. 다음 요청에서 재시도 |
| K8 | 대기열 통합 | `createAgent`로 연속 3개를 눌러도 도우미에는 **한 번에 하나**씩만 간다. 시간 초과 뒤 다음 요청이 막히지 않는다(P5) |
| K9 | Mac 스크립트 | 줄 구성이 §3.4와 같고, 꺼진 앱·앞 창 확인 줄이 `key code` 줄보다 앞이다. `osascript` 오류 출력별 분류(`1001`→`TARGET_NOT_FOREGROUND`, 권한 문구→`INPUT_FAILED`, `killed`→`EXECUTION_TIMEOUT`) |
| K10 | 형식 검사 | `DAW_BUNDLE_ID`에 `"`·공백·`;`·개행·129자·빈 문자열이면 `createAgent`가 예외. 유효하면 통과. `DAW_PROCESS`도 같다 |
| K11 | 종료 | `server.close()`가 도우미를 정리하고, 도우미가 없을 때도 예외가 없다 |
| K12 | 호환 | 기존 T1~T27(T18의 스크립트 기대값만 변경)이 통과하고, 기존 API 응답에 `code`가 없다. 실패 응답이 `{ ok:false, error }` 모양 |
| K13 | 변이 | ① 앞 창 확인 줄 제거 → K9 실패 ② 시간 초과 때 도우미를 종료하지 않음 → K5 실패 ③ 시간 초과 뒤 재전송 → K5 실패. 되돌리면 통과 |

실행: `node --test test/*.test.js`. 이 PC에서 실제 PowerShell 도우미와의 통신은 §7.1에서 확인하고 자동 시험에는 넣지 않는다(CI는 ubuntu).

## 9. 사용자에게 묻는 것

| Q | 질문 | 추천 | 이유 |
| --- | --- | --- | --- |
| **Q1** | Windows에서 Mac 이름의 조합(`Command+…`)이 오면 어떻게 하나요? | 변환하지 않고 `COMMAND_UNAVAILABLE` | B1 §5 "OS별 키는 따로 저장". 자동 변환은 단축키 충돌을 숨긴다. OS별 저장 형식은 C2가 정한다 |
| **Q2** | Windows 대상 프로세스 이름의 기본값을 둘까요? | 두지 않고 `DAW_PROCESS` 설정 전에는 409 | 이 PC에 DAW가 없어 이름을 모른다. 추측한 값을 넣으면 엉뚱한 프로세스를 대상으로 삼을 수 있다. 사용자 PC 실측 후 기본값을 넣는다 |
| **Q3** | 두 DAW 실물·Mac 실측(§7.2)이 이 세션에서 불가능합니다. 이 항목을 **"미실행, 사용자 확인 절차 첨부"로 기록하고 PR을 게시**해도 되나요? 아니면 실측이 끝날 때까지 게시를 보류할까요? | 기록하고 게시, PR 본문에 미실행 범위 명시 | 대체 대상으로 앞 창·지연·도우미 종료를 검증할 수 있다. 실물 확인은 C2에서 Studio One 어댑터와 함께 다시 보게 된다(B1 §5) |

## 10. 불변식 대조

| 불변식 | 대조 |
| --- | --- |
| 1 키 실행 화이트리스트·직렬화 | 숫자 키 코드와 검증된 이름만 전달, 셸 없음(`execFile` 인자 배열), 도우미도 한 번에 하나. `createQueue` 불변 |
| 3 무캐시 | 응답 경로 변경 없음 |
| 4 오류 규격·하위 호환 | 기존 API는 `{ ok, error }` 유지. 새 `code`는 `/api/v1`에서만 노출 |
| 7 DAW 어댑터 분리 | 이번에는 **OS 전송**(주입기)만 다룬다. DAW별 어댑터는 C2·C3. 주입기는 DAW 이름만 받고 DAW 로직을 갖지 않는다 |

## 11. 범위 밖

`/api/v1/press`, 프로파일·`cid` 저장 형식, FL Studio MIDI(C2·C3), 외부 패키지(`node:ffi` 포함), 배포·자동 시작(E2), 설정 화면, `DRY_RUN` 동작 변경, 에이전트의 관리자 권한 실행.
