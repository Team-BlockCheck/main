# HTTP 송금 요청 변조 비교 실습 (Windows)

## 1. 이번 개발 범위와 원리

브라우저 → mitmproxy(127.0.0.1:18080) → Node.js(127.0.0.1:8000) → Bitcoin Core regtest.

mitmproxy는 HTTP 요청·응답을 관찰하고 수정할 수 있는 프록시다. `attack.py`는 프록시가 가로챈 `POST /api/actions` 중 A의 `send` 요청에서 **수신 주소 `to`만 C의 실제 주소로 바꾼다**. 개인키를 훔치거나 Bitcoin P2P 통신을 변조하는 실험이 아니다. 이번에는 한 PC의 역방향 프록시로 통신 경로를 명시적으로 구성한다. ARP Spoofing, HTTPS, 서명 후 거래 변조는 이 추가본에 구현하지 않았다.

서버 시작 시 두 모드 중 하나를 선택한다. HTTP 요청으로 모드를 변경할 수 없다.

| 서버 모드 | 원래 의도 검사 | PSBT 출력 검사 | 변조 요청의 결과 |
|---|---|---|---|
| `vulnerable` | 비교·기록하되 차단 안 함 | 비교·기록하되 차단 안 함 | 다른 조건이 정상이면 C 앞으로 새 거래가 서명·전송됨 |
| `protected` (기본) | 불일치 시 차단 | 불일치 시 차단 | HTTP 주소가 다르면 PSBT 생성 전 중단 |

검증 미적용 모드에서도 regtest 확인, 사용자 권한 검사, 주소·금액 검사, 의도 ID의 유효기간·일회 소비는 유지한다. 이 모드는 원래 의도 일치 검사를 고의로 강제하지 않는 설계를 재현한다. PSBT와 전자서명 기능은 양쪽 모드 모두 사용하므로, 결과 차이는 의도 확인 절차에 있다.

## 2. 원본과 달라진 파일

- `server/send-policy.mjs`: 시작 시 모드 선택 및 단계별 비교·차단.
- `server/index.mjs`: 두 모드 연결, 검증·서명·잔액 변화 이벤트 기록.
- `app/App.js`: 현재 모드 배너, 원래 주소·요청 주소·실제 거래·잔액 요약.
- `attack.py`: 관찰/변조 모드, A 송금에 한정, 변경 전후 메타데이터 기록.
- `start-http-lab.ps1`: 루프백 HTTP 서버 시작.
- `start-mitm.ps1`: C 주소를 자동 조회하고 프록시·캡처 시작.
- `configure-port.ps1`: A RPC 포트를 lab.ps1·서버·기존 A 설정 파일에 함께 반영.
- `server/show-address.mjs`: 현재 노드의 안정적인 수신 주소 조회.
- `server/intent.mjs`: 테스트 환경 의도 파일 경로 분리.
- `server/integration.mjs`: 기존 Windows 통합 테스트를 주소·의도 ID 기반 API에 맞춤.

## 3. 최초 준비

기존 프로젝트의 서버와 노드를 기존 폴더에서 정상 종료한다. 새 ZIP은 별도 폴더에 압축 해제하고, 이 파일과 `lab.ps1`이 보이는 폴더에서 PowerShell을 연다. 새 폴더에서 준비한다.

Node.js와 Bitcoin Core는 기존 설치를 사용한다. 다음 명령을 **한 줄씩**, 성공한 뒤 다음으로 진행한다.

```powershell
node -v
Test-Path "C:\Program Files\Bitcoin\daemon\bitcoind.exe"
Test-Path "C:\Program Files\Bitcoin\daemon\bitcoin-cli.exe"
```

이 업로드본은 A RPC를 19743으로 설정했다. 기존 실행본의 19443 포트 충돌을 피한 값이다. 이미 19743이면 아래 명령은 생략할 수 있다. 기존 설정을 맞추거나 다른 포트로 바꿀 때는 **노드를 종료한 상태에서** 설정하고 다시 시작한다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\configure-port.ps1 -PortA 19743
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Setup
powershell -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Start
powershell -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Install
powershell -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Build
```

이미 새 폴더에서 완료한 Install/Build는 다시 할 필요 없다. 수정한 프론트를 반영할 때는 Build가 필요하다.

## 4. mitmproxy 설치

Windows에서는 https://mitmproxy.org 의 공식 설치 프로그램을 권장한다. 설치 후 **새 PowerShell 창**에서 확인한다. Node.js가 설치되어 있어도 mitmproxy는 별도로 설치해야 한다.

```powershell
mitmweb --version
```

명령을 못 찾으면 설치 위치의 `mitmweb.exe` 전체 경로를 `start-mitm.ps1 -Mitmweb`에 전달할 수 있다. 이번 HTTP 실험에는 프록시 CA 인증서를 설치하거나 Windows 전체 프록시 설정을 변경할 필요 없다.

## 5. 정상 송금 기준 만들기

### 창 1: 서버

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-lab.ps1 -Mode protected
```

창은 계속 열어둔다. 브라우저에서 http://127.0.0.1:8000 에 접속한다.

### 창 2: 관리자 키 및 의도 ID

```powershell
(Get-Content .\.local\access.json -Raw | ConvertFrom-Json).admin
```

키로 관리자 로그인 → `테스트 시작` 완료 → 관리자 탭에서 A 선택 → `10 BTC 추가` 완료를 기다린다. 처음에는 지갑만 준비되며 자금은 별도로 추가한다.

```powershell
node .\server\prepare-intent.mjs A B 1
```

웹에서 A → B, 1 BTC 선택 후 출력된 **32자리 의도 ID**를 입력한다. 송금 완료 후 B가 1 BTC를 받았는지 확인한다. 자동 채굴되므로 별도 채굴 버튼은 불필요하다. 각 실험 전후 잔액을 기록하고 차이를 비교한다. 이전 실험 잔액이 남으므로 B/C의 잔액 자체를 항상 0/1로 가정하지 않는다.

## 6. 실험 A: 프록시 관찰만

### 창 3: 프록시

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-mitm.ps1 -Mode observe
```

mitmweb이 출력하는 웹 UI 주소(포트 8081, 버전에 따라 로그인 토큰 포함)를 열고, 필터에 다음을 입력한다.

```text
~m POST & ~u /api/actions
```

**송금 사이트는 http://127.0.0.1:18080 으로 열어 로그인한다.** 이 주소로 들어온 화면의 상대 API 요청은 프록시를 지난다. 8000 접속은 프록시를 우회한다.

새 의도 ID를 생성하고 A → B, 1 BTC를 보낸다. Request에서 `action`, `node`, `to`, `amount`, `intentId`를 확인한다. 관찰 모드는 수정하지 않는다.

## 7. 실험 B: 검증 미적용 + 주소 변조

1. 진행 중 작업이 없는 것을 확인한다.
2. 창 1과 창 3에서 각각 Ctrl+C로 서버와 프록시만 종료한다. Bitcoin 노드는 계속 실행한다.
3. 창 1에서 아래 서버 명령을 실행한다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-lab.ps1 -Mode vulnerable
```

4. 창 3에서 변조 프록시를 실행한다. 현재 C의 수신 주소를 자동으로 읽으므로 고정 주소를 복사할 필요 없다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-mitm.ps1 -Mode attack
```

5. http://127.0.0.1:18080 을 새로고침하고 **검증 미적용 배너**를 확인한다.
6. 창 2에서 **A B 1** 의도를 새로 만든다. 의도 자체를 C로 만들면 공격 비교 실험이 되지 않는다.
7. 웹에서도 A → B, 1 BTC를 선택하고 새 ID로 송금한다.
8. 프록시 이벤트/flow 메타데이터의 `original_to`와 `forwarded_to`를 확인한다. Request 화면에는 **수정 후 주소**가 표시될 수 있으므로, 원본은 메타데이터·로컬 의도와 대조한다.
9. 거래내역에서 원래 주소 B, 요청 주소 C, 실제 거래 수신 주소 C, TXID와 확인 수 및 잔액 변화를 확인한다.

예상: 원래 의도/PSBT 비교는 불일치로 기록되지만 차단되지 않는다. 서버가 C를 수신자로 **새로 유효하게 서명**하므로 Bitcoin Core는 그 거래를 처리한다. 전자서명 위조나 서명 후 변조가 성공한 것이 아니다.

## 8. 실험 C: 검증 적용 + 같은 주소 변조

작업 완료 후 창 1에서 Ctrl+C를 누르고 보호 모드로 재시작한다. 프록시는 attack 상태를 유지해도 된다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-lab.ps1 -Mode protected
```

사이트를 새로고침하고 검증 적용 배너를 확인한다. 새 `A B 1` 의도 ID를 생성하여 동일하게 송금한다.

예상: `intent-check`에 불일치·차단이 기록되고 작업은 실패한다. 이 작업에는 PSBT 생성·서명·거래 전파가 실행되지 않는다. 따라서 이 결과를 **PSBT 출력 검사에서 차단된 증거**로 설명하면 안 된다. 실제 PSBT 출력 불일치 차단은 별도 출력 변경 테스트 대상이다.

## 9. 결과표와 발표 증거

| 실험 | 서버 모드 | 프록시 | 원래 수신자 | 전달 수신자 | 예상 결과 |
|---|---|---|---|---|---|
| 정상 대조 | protected | observe | B | B | B 수신 |
| 변조·미방어 | vulnerable | attack | B | C | C 수신 |
| 변조·방어 | protected | attack | B | C | 요청-의도 비교에서 차단 |

기록 항목: 모드, 시각, 작업 ID, 의도 주소/금액, 전달 주소/금액, 차단 단계, 서명·전파 여부, TXID, 확인 수, 블록 해시, A/B/C 잔액 증감. 보호 모드에서 차단된 작업에는 TXID가 없을 수 있다.

- `202`는 작업 접수다. 송금 완료가 아니다. 뒤의 작업 결과 `passed/failed`와 `confirmed`를 확인한다.
- 프록시 메타데이터는 변경 과정을, 서버 실행 기록은 검증·거래 처리 과정을 보여준다.
- 캡처는 `.local/captures/*.mitm`, 서버 결과는 `.local/history.json`에 저장된다. flow 파일에는 접속 토큰도 포함될 수 있으므로 보고서/공개 저장소에는 토큰을 가린 증거만 사용한다.
- Wireshark는 선택 사항: Npcap loopback 인터페이스에서 `tcp.port == 18080 || tcp.port == 8000`으로 범위를 좁힐 수 있다. 프록시 전후 HTTP 스트림을 비교하되, 제출 캡처의 Authorization 값을 가린다.
- UI의 `실제 거래 수신 주소`는 서버가 자동 블록 포함까지 확인한 영수증 기준이다. 복구 실패 시 전파 기록과 블록 포함 여부를 따로 확인한다.

## 10. 검사와 한계

```powershell
npm.cmd test
py -m unittest discover -s tests -p "test_*.py"
```

이 추가본 제작 환경에서는 Node 테스트 20개와 Python addon 모형 테스트 6개를 확인한다. Node API 흐름 테스트는 **가짜 Core 어댑터**를 사용한다. 실제 Bitcoin Core 통합 테스트나 실제 mitmproxy 통신 성공을 의미하지 않는다. Windows·Bitcoin Core 실송금은 위 실습 순서로 확인해야 한다.

기존 `npm run test:integration`은 Windows 실제 Core용이다. 새 주소·의도 ID API에 맞춰 갱신했지만 이 제작 환경에서는 실행하지 않았다. 사용자 Windows 환경의 관찰 결과는 [실습 결과 기록](docs/HTTP-LAB-RESULTS.md)에 구분해서 정리했다.

의도 ID는 15분 유효하며 서명 시작 전에 한 번 소비된다. 서명 도중 실패하면 새 ID가 필요하다. HTTP 요청만 공격자가 제어하고 로컬 의도 파일·서버·터미널은 신뢰한다는 조건이다. 인증 토큰 유출·서버 장악·모든 중복 송금 문제를 해결하는 설계라고 주장하지 않는다.

## 11. 자주 막히는 부분

- A RPC: 이 버전 기본값은 19743. 기존 설정 파일의 RPC 포트와 소스 설정이 일치해야 한다.
- 8000 사용 중: 이전 서버 창에서 Ctrl+C. 다른 프로젝트의 노드가 같은 포트를 점유하지 않는지도 확인.
- 18080/8081 사용 중: 점유 프로그램을 확인하고 충돌을 해결한 뒤 재시작. 원래 8080은 TNSLSNR과 충돌하여 18080으로 변경했다.
- Origin 거부: `start-http-lab.ps1`로 서버 실행, 브라우저 주소는 정확히 `http://127.0.0.1:18080` 사용.
- C 주소 조회 실패: 서버 접속 후 `테스트 시작`으로 세 지갑부터 준비.
- 의도 불일치: 터미널의 송신자/수신자/금액과 웹 선택값 확인. 공격 모드의 protected 차단은 예상 결과.
- 모드가 안 바뀜: 기존 서버 Ctrl+C 후 원하는 모드 재시작, 브라우저 새로고침. 단순 `.env` 생성으로 변경되지 않음.

## 12. 종료

프록시와 서버 창에서 Ctrl+C, 프로젝트 폴더에서 아래 명령으로 Bitcoin 노드를 종료한다. 전체 초기화 버튼은 기존 지갑·블록·기록을 삭제하므로 반복 비교에 필수는 아니다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Stop
```

## 참고 문서

- mitmproxy 설치: https://docs.mitmproxy.org/stable/overview/installation/
- Reverse proxy: https://docs.mitmproxy.org/stable/concepts/modes/#reverse-proxy
- Addon examples: https://docs.mitmproxy.org/stable/addons/examples/
