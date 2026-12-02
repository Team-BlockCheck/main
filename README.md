# 목차

- [⓪ 접속 방법](#access)
- [① 비트코인 거래 과정 이해](#lab-1)
- [② 중간자 요청 변조의 영향 분석](#lab-2)
- [③ 통신 보호와 거래 검증 비교](#lab-3)
- [④ 요청과 거래 상태 추적](#lab-4)
- [⑤ PSBT 기반 서명 전 검증](#lab-5)
- [⑥ 서명 전과 서명 후 변조 결과 비교](#lab-6)
- [⑦ 거래 기록을 통한 송금 결과 확인](#lab-7)
- [⑧ 종료 방법](#shutdown)

<a id="access"></a>
## ⓪ 접속 방법

### 1. Bitcoin 노드 실행

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\lab.ps1 Start
```

### 2. 대시보드 실행

새 PowerShell 창에서 실행한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\dashboard.ps1 Start `
  -BindAddress 0.0.0.0
```

기본 서버 실행 모드는 `protected`이다.

### 3. 접속 주소

```text
현재 PC: http://127.0.0.1:8000
다른 기기: http://192.168.0.10:8000
접속 키: .local/access.json 파일 확인
```

`192.168.0.10`은 실습 PC의 IPv4 주소로 바꾼다. 주소는 `ipconfig`로 확인한다.

관리자 접속에는 `.local/access.json`의 `admin` 키를 사용한다.

로그인 화면의 `PSBT 실습`은 [PSBT 기반 서명 전 검증 실습](#lab-5)을 진행할 때만 체크한다.

### 처음 실행하는 경우

Node.js 22와 Bitcoin Core가 필요하다. 처음 실행할 때는 노드 시작 전에 설정과 웹 빌드를 준비한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Setup
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Install
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Build
```

Bitcoin Core 기본 경로는 `C:\Program Files\Bitcoin\daemon`이다. 웹 화면 수정 후에는 `Build`를 다시 실행한다.

프로젝트의 `.tools`에 있는 Node.js를 사용한다면 해당 터미널에서 다음 설정을 적용한다.

```powershell
$labNode = Join-Path $PWD '.tools\node-v22.23.4-win-x64'
$env:Path = "$labNode;$env:Path"
node -v
```

### 실습에 사용하는 주소

| 주소 | 용도 |
|---|---|
| `http://127.0.0.1:8000` | 대시보드 직접 접속 |
| `http://127.0.0.1:18080` | mitmproxy를 거쳐 접속하는 송금 화면 |
| `http://127.0.0.1:8081` | mitmweb 요청 확인 화면 |

요청 변조 실습은 서버 PC의 `127.0.0.1:18080`에서 진행한다. `vulnerable` 서버와 프록시는 외부 접속을 지원하지 않는다.

<a id="lab-1"></a>
## ① 비트코인 거래 과정 이해

### 실습 순서

1. 로그인 화면의 `PSBT 실습`을 체크하지 않고 관리자 키로 대시보드에 접속한다.
2. 처음 사용하는 지갑이라면 `테스트 시작`으로 A, B, C 지갑을 준비한다.
3. 관리자 메뉴에서 A를 선택하고 잔액이 부족하면 `10 BTC 추가`를 실행한다.
4. `코인 보내기`에서 송신 노드 A와 수신 노드 B를 선택한다.
5. 금액에 `1`을 입력하고 송금한다.
6. 작업이 끝나면 `거래내역 확인`에서 해당 기록을 연다.

송금 후 테스트 블록은 자동 생성된다.

### 확인할 내용

- 선택한 B의 주소와 서버가 받은 주소, 실제 거래의 수신 주소가 같은지 확인한다.
- B의 잔액이 1 BTC 증가하고 A의 잔액이 1 BTC와 수수료만큼 감소했는지 확인한다.
- 거래 ID, 블록 해시와 확인 수를 기록한다.
- 거래 상세의 PSBT 원문을 저장한다. [원문 비교 방법](#psbt-json)을 따라 B의 주소와 송금액을 확인한다.

<a id="lab-2"></a>
## ② 중간자 요청 변조의 영향 분석

프록시에서 B의 주소를 C로 바꾸고 일반 송금에서 C로 송금되는지 확인한다.

### 준비

mitmproxy 설치 여부를 확인한다.

```powershell
mitmweb --version
```

기존 대시보드 서버만 `Ctrl+C`로 종료한다. 서버와 프록시는 각각 별도 창에서 실행한다.

### 서버와 프록시 실행

서버 창에서 검증 미적용 모드를 실행한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\start-http-lab.ps1 -Mode vulnerable
```

프록시 창에서 주소 변경 기능을 실행한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\start-mitm.ps1 -Mode attack
```

### 실습 순서

1. `http://127.0.0.1:18080`에서 송금 화면을 열고 `PSBT 실습`을 체크하지 않은 채 로그인한다. 8000번으로 직접 접속하면 프록시를 거치지 않는다.
2. 서버 창에 `HTTP send mode: vulnerable`이 출력되는지 확인한다.
3. B와 C의 실습 전 잔액을 기록한다.
4. 웹에서 A에서 B로 1 BTC를 보내도록 선택한다. 처음부터 C를 선택하지 않는다.
5. 프록시 창에 출력된 mitmweb 관리 URL을 연다. 로그인 토큰이 포함된 URL이면 출력된 주소 전체를 사용한다.
6. `POST /api/actions`의 `send` 요청에서 변경된 `to` 주소를 확인한다.
7. 웹의 거래 상세에서 서버 수신 주소, 실제 거래와 잔액 변화를 확인한다.
8. 해당 실행의 PSBT 원문을 저장하고 [1번](#lab-1)에서 저장한 JSON과 대조한다. 수신 출력에 B 대신 C의 주소가 들어갔는지 확인한다.

브라우저에서 선택한 주소는 B이고 서버 수신 주소와 실제 수신 주소는 C인지 확인한다. C의 잔액은 1 BTC 증가해야 한다.

변조 전후 주소는 프록시 기록의 `original_to`, `forwarded_to`에서 확인한다. mitmweb의 Request에는 변경된 본문이 표시될 수 있으므로 두 값을 함께 확인한다. 일반 송금은 서버에 원래 송금 의도를 별도로 등록하지 않으므로 브라우저에서 선택한 주소와 프록시 기록을 실제 거래의 수신 주소와 비교하고 잔액 변화도 확인한다.

<a id="lab-3"></a>
## ③ 통신 보호와 거래 검증 비교

HTTP와 HTTPS에서 같은 형식의 요청을 보내고, 수신 주소 변경과 인증서 검증 결과를 비교한다. 비교 요청은 주소와 금액만 주고받으며 실제 송금이나 서명은 실행하지 않는다. 실제 거래 결과는 [1번](#lab-1), [2번](#lab-2), [5번](#lab-5) 실습에서 확인한다.

### 서버와 프록시 실행

기존 대시보드와 프록시를 `Ctrl+C`로 종료한다. Bitcoin 노드는 유지한다.

인증서를 생성한다. OpenSSL은 PATH 또는 Git for Windows 설치 폴더에서 찾는다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\setup-https.ps1
```

인증서의 유효기간은 14일이다. 만료되었다면 `-Force`를 붙여 다시 생성하고 서버와 프록시를 재시작한다.

서버 창:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start-transport-lab.ps1
```

처음 사용하는 지갑이라면 `http://127.0.0.1:8000`에 관리자 키로 로그인하고 `테스트 시작`으로 지갑을 준비한 뒤 프록시를 실행한다. 비교 요청에는 송금 가능 잔액이나 송금 의도 ID가 필요하지 않다.

프록시 창:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\start-transport-proxy.ps1
```

3번은 regular 프록시를 사용한다. [2번](#lab-2), [4번](#lab-4), [5번](#lab-5)의 `start-mitm.ps1`은 reverse 프록시이며, 같은 18080번 포트를 사용하므로 동시에 실행하지 않는다.

### 실습 순서

1. `http://127.0.0.1:8000`에서 `PSBT 실습`을 체크하지 않고 관리자 키로 로그인한다.
2. 관리자 메뉴의 `HTTP/HTTPS 비교` 카드에서 `비교 실행`을 누른다.
3. 결과의 수신 주소, TLS 버전과 인증서 오류를 확인한다. 실행 기록은 `거래내역 확인`에서도 볼 수 있다.
4. mitmweb에서 `~m POST & ~u /api/transport-probe`로 요청을 찾고 수신 주소와 금액을 확인한다.

프록시의 `lab3` 메타데이터에는 변경 전후 주소와 실행 ID가 기록된다. HTTPS 연결이 인증서 검증에서 차단되면 해당 시도의 복호화된 POST 본문은 나타나지 않는다.

### 확인할 내용

| 조건 | 확인할 결과 |
|---|---|
| HTTP 직접 연결 | 서버가 B 주소 수신 |
| HTTP 프록시 연결 | 프록시에서 주소와 금액 관찰, 서버가 변경된 C 주소 수신 |
| HTTPS 직접 연결 | 정상 서버 인증서로 연결, 서버가 B 주소 수신 |
| HTTPS 프록시 연결 | 신뢰하지 않는 인증서로 인해 연결 차단 |

정상 HTTPS 연결이 성공하고 프록시 연결이 인증서 오류로 실패했을 때만 차단으로 판정한다. 서버 종료, 프록시 연결 실패나 시간 초과는 차단 성공으로 판단하지 않는다.

인증서를 검증하는 주체는 Node.js 비교 클라이언트이다. 대시보드를 HTTP로 열어도 비교 클라이언트는 별도의 HTTPS 연결을 만든다. 브라우저의 인증서 경고 화면을 검사하는 실습은 아니다.

정상 서버 인증서만 신뢰하는 조건으로 비교하며 프록시 CA를 설치하거나 인증서 검증을 끄지 않는다. 공격자 인증서를 신뢰하면 HTTPS에서도 가로채기가 가능하다. HTTPS는 통신을 보호하며, 서명할 거래와 사용자의 원래 의도를 비교하는 [5번 검증](#lab-5)은 별도로 진행한다.

<a id="lab-4"></a>
## ④ 요청과 거래 상태 추적

### HTTP 요청 관찰

기존 서버와 프록시만 `Ctrl+C`로 종료한 뒤 각각 별도 창에서 실행한다.

서버 창:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\start-http-lab.ps1 -Mode protected
```

프록시 창:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\start-mitm.ps1 -Mode observe
```

1. mitmweb의 필터에 `~m POST & ~u /api/actions`를 입력한다.
2. 송금 화면은 `http://127.0.0.1:18080`으로 접속하고 `PSBT 실습`을 체크하지 않은 채 로그인한다.
3. 웹에서 A에서 B로 1 BTC를 송금한다.
4. 요청의 `action`, `node`, `to`, `amount`를 확인한다. 일반 송금에는 `intentId`가 없다.
5. [2번 실습](#lab-2)의 변조 요청과 대조한다.

`observe`에서는 요청이 유지되고 `attack`에서는 수신 주소만 C로 변경되는지 확인한다.

### Wireshark로 확인

Npcap의 루프백 캡처 인터페이스에서 수집하고 다음 표시 필터를 적용한다.

```text
tcp.port == 18080 || tcp.port == 8000
```

송금 요청 후 같은 실행 ID가 있는 패킷을 찾고 `Follow TCP Stream`에서 프록시 전후의 수신 주소와 금액을 비교한다. 웹에서 실행한 요청과 응답의 `X-Experiment-ID` 헤더에 같은 ID가 표시된다.

RPC 통신도 확인하려면 다음 포트를 필터에 추가한다.

```text
tcp.port == 19743 || tcp.port == 19543 || tcp.port == 19643
```

### 서버 기록과 대조

작업 기록은 거래 상세와 `.local/history.json`에서 확인한다.

실행할 때 `EXP-000001` 형식의 실행 ID가 자동 발급되며 사용자가 입력할 필요는 없다. 실습 종류를 나타내는 ①~⑦이나 PSBT의 송금 의도 ID와는 별개의 번호이다.

| 위치 | 확인할 값 |
|---|---|
| 웹의 실행 요청과 응답 | `X-Experiment-ID` 헤더 |
| 프록시 메타데이터 | `trace_id`, 서버 작업 번호인 `job_id` |
| 서버 작업과 이벤트 | `traceId` |
| RPC 이벤트 | `traceId`, `data.rpcId` |

같은 실행 ID로 요청, 프록시 기록과 서버 기록을 대조한다. RPC 호출에는 `EXP-000001-RPC-0001`처럼 실행 ID와 호출 순서로 된 번호를 붙인다. 일반 상태 조회는 실험의 RPC 기록에 포함하지 않는다.

번호는 `.local/experiment-sequence.json`에 보관하므로 서버 재시작이나 실습 데이터 초기화 후에도 이어진다. ID를 발급받은 요청이 실행되지 않으면 번호가 건너뛸 수 있다.

| 기록 | 의미 |
|---|---|
| `transfer-plan` | 서버가 받은 송금 요청 |
| `rpc` | 해당 실행에서 호출한 노드, RPC 메서드와 처리 결과 |
| `intent-check` | 원래 송금 내용과 HTTP 요청의 일치 여부 (PSBT 검증 실습) |
| `psbt-check` | PSBT의 수신 주소와 금액 검사 (PSBT 검증 실습) |
| `psbt-decoded` | 실행 ID에 연결된 `decodepsbt` 전체 JSON 결과 |
| `psbt-outputs` | 서명 예정 거래의 출력과 수수료 |
| `signed` | 서명 완료 |
| `transfer` | 거래 제출과 거래 ID |
| `mempool-observed` | 블록 생성 전 노드별 미확정 거래 관찰 결과 |
| `confirmed` | 블록 포함을 확인한 거래 정보 |
| `balances-before`, `balances-after` | 검증 전과 처리 후의 노드별 잔액 |

요청 비교에서 차단되면 서명과 거래 제출 기록은 없으며 잔액 전후 기록은 남는다. 프록시 캡처에는 접속 키가 포함될 수 있으므로 보고서에 사용할 화면에서는 인증 헤더를 가린다.

<a id="lab-5"></a>
## ⑤ PSBT 기반 서명 전 검증

로그인할 때 `PSBT 실습`을 체크한다. 원래 송금 내용은 로컬 파일에 별도로 보관되며 요청 대조를 통과한 뒤 PSBT 출력을 검사한다.

### 정상 요청 확인

1. 서버는 `protected`, 프록시는 `observe`로 실행한다. ([명령어 보기](#lab-4))
2. 18080번 로그인 화면에서 `PSBT 실습`을 체크하고 접속한다.
3. 로컬 터미널에서 `node .\server\prepare-intent.mjs A B 1`로 새 ID를 생성한다.
4. 출력된 32자리 송금 의도 ID를 입력하고 A에서 B로 1 BTC를 보낸다.
5. 거래 상세에서 원래 의도 검사와 PSBT 출력 검사가 모두 일치하는지 확인한다.
6. PSBT에 B의 주소와 1 BTC가 포함되어 있고 그 뒤 서명 기록이 남는지 확인한다.

송금 의도 ID는 생성 후 15분 안에 사용할 수 있다. 한 번 서명에 사용한 ID는 다시 쓸 수 없으므로 실습할 때마다 새로 발급한다.

### 주소가 바뀐 요청 확인

프록시 창만 `Ctrl+C`로 종료한 뒤 변조 모드로 다시 실행한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass `
  -File .\start-mitm.ps1 -Mode attack
```

새 ID로 A에서 B로 1 BTC를 요청한다. 의도 검사에서 불일치로 차단되고 B와 C의 잔액이 유지되는지 확인한다.

HTTP 주소 변경은 `intent-check`에서 차단되므로 PSBT 출력 검사는 실행되지 않는다.

### PSBT 출력 검사만 확인

PSBT 출력이 원래 주소와 다를 때 차단하는 로직은 다음 단위 테스트로 확인한다.

```powershell
node --test --test-name-pattern "protected rejects PSBT output mutation" .\server\send-policy.test.mjs
```

이 테스트는 모의 PSBT 출력을 사용한다.

<a id="lab-6"></a>
## ⑥ 서명 전과 서명 후 변조 결과 비교

기존 관리자 화면의 `서명 후 변조 검증` 카드에서 진행한다. 로그인할 때 `PSBT 실습`을 체크하지 않아야 카드가 표시된다.

### 실습 순서

1. 관리자 키로 대시보드에 접속하고 A, B, C 지갑과 A의 송금 가능 잔액을 확인한다.
2. `서명 후 변조 검증` 카드에서 금액을 확인한다.
3. `원본 거래 준비`를 실행한다. A에서 B로 보내는 거래의 입력과 거스름돈을 구성하고 서명한 뒤 전송하지 않은 상태로 보관한다.
4. `수신 주소 변경`을 실행한다. 기존 서명, 입력, 금액과 거스름돈을 유지하고 B의 수신 출력만 C의 주소로 변경한다.
5. `검증 결과 비교`를 실행한다. 원본 거래와 변조 거래를 각각 별도의 `testmempoolaccept` 호출로 검사한다.
6. 원본과 변조 거래의 수신 주소, 금액, 허용 여부와 거부 사유를 비교한다.

### 확인할 내용

원본 거래는 `allowed: true`, 변조 거래는 `allowed: false`이고 스크립트 또는 서명 검증에 관한 거부 사유가 나타나는지 확인한다. 두 거래를 한 호출에 묶지 않고 따로 검사하므로 같은 입력을 사용하는 거래 사이의 충돌과 서명 검증 실패를 구분할 수 있다.

이 기능은 거래를 전송하거나 블록을 생성하지 않는다. 준비와 검증만으로 A, B, C의 잔액이 바뀌지 않는지 확인한다.

서명 전과 서명 후의 결과는 다음 실습 기록과 함께 비교한다.

- 정상 요청의 B 송금: [1번 실습](#lab-1)
- 서명 전 수신 주소 변조와 C 송금: [2번 실습](#lab-2)
- 보호 모드에서 변조 요청 차단: [5번 실습](#lab-5)
- 서명 후 수신 출력 변조와 서명 검증 거부: 이 카드의 원본 및 변조 거래 검사 결과

일반 송금의 자동 블록 생성과 기존 서명 손상 실습은 별도 기능으로 유지한다. [5번 실습](#lab-5)의 PSBT 검증 절차도 별도로 진행한다.

<a id="lab-7"></a>
## ⑦ 거래 기록을 통한 송금 결과 확인

### 실습 순서

1. `거래내역 확인`에서 실습 시각과 실행 ID로 송금 기록을 찾아 연다. A 계정에서는 `거래내역` 메뉴를 사용한다.
2. 송금 방식과 요청 수신, 전자서명, 노드 제출 상태를 확인한다.
3. 서버가 받은 주소와 금액을 실제 거래의 수신 주소와 금액과 대조한다. 일반 송금은 브라우저에서 선택한 주소와 프록시 기록을 기준으로 비교하고, PSBT 검증 실습은 저장된 원래 송금 내용과 비교한다.
4. 송신 노드와 실제 수신 노드의 미확정 거래 관찰 결과와 최초 관찰 시각을 확인한다.
5. 블록 포함 여부, 거래 ID, 블록 해시와 확인 수를 기록한다. PSBT 검증 실습은 의도 검사와 PSBT 검사 결과도 확인한다.
6. A, B, C의 처리 전후 잔액과 증감을 비교한다. 서명 전에 차단된 요청은 서명과 노드 제출이 실행되지 않았고 잔액 변화가 없는지 확인한다.

실제 수신 주소와 금액은 완성된 거래에서 읽는다. 블록 포함 여부는 해당 블록에 거래 ID가 있는지 확인한 결과이다. 서명된 거래가 있어도 노드에 제출되거나 블록에 기록된 것은 아닐 수 있으므로 각 상태를 구분한다.

미확정 거래 관찰 결과는 자동 블록 생성 전에 저장된다. `관찰되지 않음`과 `조회 불가`를 구분하며, 관찰되지 않았다는 이유만으로 거래 전달 실패를 판단하지 않는다.

| 실습 | 사용자가 선택한 주소 | 서버 수신 주소 | 실제 송금 결과 |
|---|---|---|---|
| 일반 송금, 정상 요청 | B | B | B가 1 BTC 수신 |
| 일반 송금, 변조 요청 | B | C | C가 1 BTC 수신 |
| PSBT 검증 실습, 변조 요청 | B | C | 서명 전 차단, A, B, C의 잔액 변화 없음 |

서명 전에 차단된 요청도 잔액 전후 기록과 변화 여부가 남는다. 기존 잔액의 크기보다 이번 작업으로 변한 금액을 비교한다.

`완료 여부 미확인`이나 `수락 여부 미확인`은 실행되지 않았다는 뜻이 아니다. 제출을 시도한 거래는 표시된 거래 ID로 상태를 확인하고 중복 송금하지 않는다.

변경 전 기록에는 추가된 관찰 정보가 없을 수 있으므로 서버를 재시작한 뒤 새 송금 기록으로 확인한다.

<a id="psbt-json"></a>
### PSBT 원문 비교

1. 정상 송금과 주소 변조 송금의 실행 ID를 각각 기록한다.
2. 각 거래 상세에서 `PSBT 원문 보기`를 누른다.
3. `JSON 저장`으로 실행 ID가 붙은 파일을 저장한다. 예: `EXP-000001-decodepsbt.json`.
4. 두 JSON의 수신 출력 주소와 금액을 대조한다. 현재 실습의 PSBT에서는 `tx.vout[].scriptPubKey.address`와 `value`를 확인한다. B와 C의 주소가 들어간 출력을 기준으로 비교한다.

저장한 JSON은 서명 전 `decodepsbt`가 반환한 전체 결과이다. HTTP 요청 본문이나 서명이 끝난 Raw Hex는 아니다. 정상 요청으로 생성된 PSBT에는 B의 주소가, 변조된 요청으로 생성된 PSBT에는 C의 주소가 들어가는지 확인한다.

전체 결과는 `.local/history.json`의 해당 실행 기록에 함께 보관된다. 최근 50개 실행 기록만 유지하며 전체 데이터 초기화 시 함께 삭제되므로 보고서에 사용할 JSON은 따로 저장한다. 각 계정은 자신의 기록을 조회하고 관리자는 전체 기록을 조회한다.

PSBT 생성 전에 차단되면 원문이 저장되지 않는다. 이 기능을 추가하기 전의 기록도 원문이 없으므로 새 실행에서 수집한다.

### Bitcoin Core에서 직접 확인

완료된 거래의 ID를 `$txid`에 입력한다.

```powershell
$txid = '거래내역에서 복사한 거래 ID'
$nodeA = (Resolve-Path .\lab-data\A).Path
$bitcoinCli = 'C:\Program Files\Bitcoin\daemon\bitcoin-cli.exe'
$tx = & $bitcoinCli -regtest "-datadir=$nodeA" -rpcport=19743 `
  -rpcwallet=lab-user-A gettransaction $txid | ConvertFrom-Json
$tx | Select-Object txid, confirmations, blockhash, amount, fee
& $bitcoinCli -regtest "-datadir=$nodeA" -rpcport=19743 `
  decoderawtransaction $tx.hex
$block = & $bitcoinCli -regtest "-datadir=$nodeA" -rpcport=19743 `
  getblock $tx.blockhash 1 | ConvertFrom-Json
$block.tx -contains $txid
```

`confirmations`는 확인 수이고 `blockhash`는 거래가 포함된 블록의 해시이다. `decoderawtransaction`의 `vout`에서 실제 수신 주소와 금액을 확인한다. A로 돌아오는 거스름돈 출력과 수신자에게 보낸 출력을 구분한다. 마지막 결과가 `True`이면 해당 블록에 거래 ID가 포함되어 있다는 뜻이다.

실습 기록에는 실행 ID, 송금 방식, 선택한 주소, 서버 수신 주소, 실제 수신 주소와 금액, 서명과 제출 상태, 미확정 거래 관찰 결과, 블록 포함 여부, 거래 ID, 블록 해시와 잔액 변화를 남긴다.

<a id="shutdown"></a>
## ⑧ 종료 방법

서버 창과 프록시 창에서 각각 `Ctrl+C`로 종료한다. Bitcoin 노드도 종료하려면 프로젝트 폴더에서 다음 명령을 실행한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Stop
```
