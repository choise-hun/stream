# 진행 — V1-F FL Studio (V2)

> 새 세션은 이 파일 하나 + §3 표의 입력 파일만 읽고 이어 간다.
> **이 파일은 착수 명세다.** 세부 구현 명세(`개발산출물/명세/V1-F1_구현명세.md`)는 §2의 사용자 결정 F-Q1~F-Q5와 §1의 미확인 전제(FL Studio 설치·공식 API)가 풀린 뒤 쓴다(`.team_docs/문서_운영.md` §4: 먼 기능의 세부 명세를 미리 쓰지 않는다).

- **계획 ID:** `계획/상용_서비스_계획.md`의 V1-F(후순위 V2)
- **근거:** [요구사항](요구사항.md) R2-4·R7-1·R8-3, [V1-B1 결정서](결과/V1-B1_단축키방안.md) §2 c·§4 F1·§5 C3, [진행_V1](완료/진행_V1.md) §2 D3·D12, [V1-C2 명세](명세/V1-C2_구현명세.md) C2-D3·A5
- **승인 범위:** 2026-12-18 착수 명세·진행 파일 작성(로컬 문서만). **세부 명세·구현은 미승인.** 범위 밖: Windows(동결), FL Studio 플러그인 삽입(지원 API 근거 없음 — B1 §4)
- **담당·충돌 파일:** 시니어 = Claude, 주니어 = Gemini, 리뷰 = Codex·GPT. [진행_S1K](진행_S1K.md)와 같은 파일을 동시에 고치지 않는다 — 겹치는 후보는 `macos/build_mac.sh`·`macos/DAWDeckMac.swift`(V1-F1이 도우미를 넣을 경우). **S1K를 먼저 끝내고 착수하는 것을 추천한다.**

## 1. 공식 문서·전제 확인

| P# | 전제 | 근거(링크·file:line) | 확인 |
| --- | --- | --- | --- |
| P1 | `fl-studio` 어댑터 자리는 이미 있다: 등록부의 ID 목록에 있고 명령 0개, 실행하면 `COMMAND_UNAVAILABLE` | `app/agent/adapters/index.js:6,10-18,24`, `test/adapters.test.js:120-130` | 확인 |
| P2 | 어댑터 경계 시험이 `studio-one.js`·`vscode.js`가 `fl-studio`를 참조하지 않는지 본다. 새 `fl-studio.js`도 같은 표에 넣어야 한다 | `test/adapters.test.js:76-77` | 확인 |
| P3 | `cid` 소유 판정: `vscode.` 접두어 외에는 어댑터 `commands()` 목록으로 판정하고, Studio One `cid`가 접두어와 겹치면 시작을 막는다. FL 접두어(`fl.`)도 같은 검사가 필요하다 | `app/agent/adapters/index.js:30-45` | 확인 |
| P4 | 프로파일은 `fl-studio` 어댑터를 이미 허용하고 가져오기·저장 검사를 통과한다. 프리셋 파일은 없다(`app/presets/`에 Studio One 4개·VS Code 1개뿐) | `app/agent/profiles.js:241,309`, `test/profiles.test.js:151-155`, `ls app/presets` | 확인 |
| P5 | 서버 런타임 의존성 0(Node 내장 모듈만). Node에는 MIDI 내장 모듈이 없다 → MIDI 전송에는 도우미 또는 의존성이 필요 | `package.json`(devDependencies만), `app/server.js:1-30` | 확인 |
| P6 | Mac 키 입력은 JXA(`osascript -l JavaScript`)이고 대상 번들 ID 하나로 앞 창을 확인한다. FL 키 보조를 넣으면 FL 번들 ID용 injector가 따로 필요하다(VS Code가 이미 같은 방식) | `app/agent/execution.js:44-61`, `app/server.js:66-67` | 확인 |
| P7 | Mac 앱은 Swift(`swiftc`)로 빌드하며 `Resources/server/app`에 서버를 넣는다. 네이티브 도우미를 넣을 자리가 있다 | `macos/build_mac.sh:14-23,80-83` | 확인 |
| P8 | FL Studio가 사용자 Mac에 설치돼 있는지, 버전 | — | **미확인** (사용자 확인) |
| P9 | macOS에서 FL Studio MIDI 스크립트(`device_*.py`)·`OnControlChange`/`OnMidiMsg`·`transport`·`mixer` 모듈 사용 가능 여부와 함수 목록 | B1이 인용한 [MIDI Scripting](https://www.image-line.com/fl-studio-learning-content/fl-studio-online-manual/html/midi_scripting.htm) — Mac 동작은 문서에서 다시 확인 필요 | **미확인** |
| P10 | Mac 가상 MIDI: CoreMIDI 가상 출력(`MIDISourceCreate`)을 만들면 IAC 설정 없이 FL Studio 입력 목록에 보이는지 / IAC Driver 버스를 쓰는지 | [Apple IAC](https://support.apple.com/guide/audio-midi-setup/transfer-midi-information-between-apps-ams1013/mac)(B1 인용). 가상 출력 방식은 미확인 | **미확인** |
| P11 | FL Studio Mac 번들 ID(키 보조용) | — | **미확인** |

## 2. 범위와 결정

### 2.1 원천↔레거시 대조 (H-DOC-06) — 사용자 결정으로 분리

| ID | 충돌 | 추천 처리 |
| --- | --- | --- |
| H1 | 요구사항 R1·R2-4와 B1 F1은 **Windows**(loopMIDI 등)를 포함 ↔ 사용자 2026-12-09 **Windows 동결** | Mac만(F-Q4) |
| H2 | 진행_V1 D12 "FL은 Studio One처럼 플러그인 켜기 불가라 V1 유효성 낮음, V2 착수 때 다시 본다" ↔ 이번 착수 요청 | V1-F의 사용자 가치(어떤 버튼을 원하는지)를 다시 정한다(F-Q1) |
| H3 | B1 F1 = MIDI + **키 보조** ↔ 범위 최소화 | 키 보조를 V1-F2로 미룰지(F-Q3) |
| H4 | 요구사항 R7-1 "FL Studio 프리셋으로 새 프로파일" ↔ 현재 FL 프리셋 파일 없음(P4) | V1-F2에서 `app/presets/fl-studio.json` 추가 |

### 2.2 결정

| ID | 결정 | 이유 | 상태 |
| --- | --- | --- | --- |
| D1 | FL 명령 `cid`는 `fl.` 접두어(예: `fl.transport.play`)이며 어댑터 안의 고정 목록만 실행한다(동적 등록 없음) | 불변식 1(화이트리스트), P3 | 기본값(Claude) |
| D2 | 전송은 MIDI CC 한 번(누름 = 값 127). 채널·CC 번호표는 어댑터와 FL 스크립트가 같은 표를 쓰고 표 밖 메시지는 스크립트가 무시한다 | B1 §2 운영 조건(등록된 채널·CC만 소비, 악기 유입 방지) | 기본값(Claude) |
| D3 | MIDI 포트가 없으면 키 전송으로 자동 재시도하지 않고 `COMMAND_UNAVAILABLE` | B1 §2: 다른 창으로 입력이 갈 수 있음 | 확정(B1) |
| D4 | FL 어댑터는 Studio One 키 표·`mapping.json`·VS Code 모듈을 참조하지 않는다 | 불변식 7, P2 | 확정 |
| D5 | MIDI 전송도 기존 직렬 대기열을 거친다 | 불변식 1(한 번에 하나씩) | 기본값(Claude) |

### 2.3 사용자 결정 항목

| ID | 질문 | 추천 | 대안 |
| --- | --- | --- | --- |
| F-Q1 | FL 버튼으로 무엇을 할까요? (플러그인 삽입은 공식 API 근거 없음) | **A. 재생·정지·녹음·루프 모드·메트로놈·되돌리기·저장 등 전송·일반 명령 고정 목록**(P9 확인 뒤 확정) | B. A + 믹서 트랙 선택·음소거·솔로 · C. V1-F 계속 보류 |
| F-Q2 | Mac에서 MIDI를 어떻게 보낼까요? | **A. Mac 앱에 Swift CoreMIDI 도우미를 넣고 가상 출력 `DAW Deck`을 만든다**(IAC 설정 불필요 — P10 확인 필요, 의존성 0 유지) | B. IAC Driver 버스 + 같은 도우미(사용자가 Audio MIDI 설정에서 IAC 켜기 1회) · C. npm MIDI 네이티브 모듈(런타임 의존성 추가) |
| F-Q3 | B1 F1의 키 보조(FL 단축키 전송)를 이번에 넣을까요? | **A. 미룬다** — MIDI만으로 F-Q1 목록을 덮는다(B1 F2와 같은 범위) | B. V1-F2에 넣는다(FL 번들 ID injector 추가, P11) |
| F-Q4 | 대상 OS | **A. Mac만**(Windows 동결 유지) | B. Windows 포함(동결 해제 필요) |
| F-Q5 | FL Studio가 이 Mac에 설치돼 있나요? 버전은? | (사용자 답) | 없으면 실기 관문(R2-4)을 통과할 수 없어 착수 보류 |

## 3. 단계 표

상태: `대기` / `진행` / `리뷰 대기 — PR #n, CI 결과; 머지 시 완료` / `완료` / `막힘`. 담당 판정은 협업 설명서 §1.2.

| step | 내용 | 담당 | 입력 파일 | 결과 파일 | 완료 기준 | 권장 effort / 모델 | 상태 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| V1-F1 | MIDI 전송 경로(F-Q2) + `app/agent/adapters/fl-studio.js`(고정 명령 목록·대기열 실행·포트 없음 처리) + 등록부·경계 시험 갱신 | [시니어] — OS 네이티브 도우미, 프로세스 수명·시간 제한, 어댑터 경계(§1.2 질문 ③) | 이 파일, `명세/V1-F1_구현명세.md`(작성 예정) | `개발산출물/결과/V1-F1_MIDI_어댑터.md` | 가짜 도우미로 단위 시험, 실제 Mac에서 MIDI 모니터로 CC 1회 수신 확인 | 높음 / Claude | 대기 — F-Q1~F-Q5 결정 뒤 세부 명세 |
| V1-F2 | FL Studio 컨트롤러 스크립트(`device_DAWDeck.py`, CC 표 → API 호출) + `app/presets/fl-studio.json` + 설치 안내, 실기 확인 | [주니어] 후보 — 새 파일만, 기존 화면·셀렉터 변경 없음(§1.2 질문 ①~③ 모두 아니오). 실기는 사용자 | V1-F1 결과·CC 표 | `개발산출물/결과/V1-F2_FL_스크립트_프리셋.md` | 버튼 1회 = FL 동작 1회, 표 밖 CC 무시, FL 재시작·프로젝트 전환 뒤 동작(B1 §5 C3) | 중간 / Gemini | 대기 |
| V1-F 관문 | 적대적 리뷰 + 사용자 실기 확인 | 리뷰어(Codex·GPT) + 사용자 | F1·F2 결과·PR | `개발산출물/결과/V1-F_관문.md` | S1 0건·S2 처리·R2-4 실기 | 높음 / Codex·GPT | 대기 |

- **분할 근거:** F1(서버·도우미 ~400~600줄)과 F2(스크립트·프리셋 ~200줄)는 검증 수단이 다르고(단위 시험·MIDI 모니터 / FL 실기) 각각 하한 이상이다. Step 2개로 상한(4개) 안.

## 4. 실행·검증 기록

### 4.1 V1-F 착수 명세 (2026-12-18 / win / Claude 시니어)

- `main` `a33f85a`에서 코드 읽기로 P1~P7 확인. FL Studio·Mac 환경이 이 PC에 없어 P8~P11은 미확인. 코드·시험 실행 없음.

## 5. 겪은 문제

| 날짜 | 문제 | 원인 | 처리 | DEF·H-ENV 연결 |
| --- | --- | --- | --- | --- |

## 6. 다음 세션 시작 지시

```text
# Claude(시니어) — V1-F1 세부 명세 작성 (Mac)
먼저 읽어: 개발산출물/진행_V1-F.md, 개발산출물/결과/V1-B1_단축키방안.md §2 c·§4·§5 C3
선행 조건: 사용자가 §2.3 F-Q1~F-Q5를 답한 뒤. S1K를 먼저 하기로 했다면 S1K 관문 통과 뒤. main에서 git pull --ff-only
시작하기 전에 확인: P9(FL MIDI 스크립트 Mac 지원·함수 목록) 공식 문서, P10(CoreMIDI 가상 출력이 FL 입력에 보이는지) 공식 문서·소규모 실측
범위: 개발산출물/명세/V1-F1_구현명세.md 작성과 이 파일 갱신만(코드 금지)
끝나면: 진행 파일 §1·§3 갱신, 구현 승인 요청
```
