# 목차

- [⓪ 접속 방법](#access)
- [① 비트코인 거래 과정 이해](#lab-1)
- [② 중간자 요청 변조의 영향 분석](#lab-2)
- [③ 통신 보호와 거래 검증 비교](#lab-3)
- [④ 요청과 거래 상태 추적](#lab-4)
- [⑤ PSBT 기반 서명 전 검증](#lab-5)
- [⑥ 서명 전과 서명 후 변조 결과 비교](#lab-6) (미구현)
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

### 보완할 부분

- 거래 생성, 서명, 블록 생성을 나누어 실행하는 단계별 진행 기능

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

브라우저에서 선택한 주소는 B이고 서버 수신 주소와 실제 수신 주소는 C인지 확인한다. C의 잔액은 1 BTC 증가해야 한다.

변조 전후 주소는 프록시 기록의 `original_to`, `forwarded_to`에서 확인한다. mitmweb의 Request에는 변경된 본문이 표시될 수 있으므로 두 값을 함께 확인한다. 일반 송금은 서버에 원래 송금 의도를 별도로 등록하지 않으므로 브라우저에서 선택한 주소와 프록시 기록을 실제 거래의 수신 주소와 비교하고 잔액 변화도 확인한다.

<a id="lab-3"></a>
## ③ 통신 보호와 거래 검증 비교

### 목적과 범위

같은 송금 형식의 요청을 HTTP와 HTTPS로 전달해, 주소·금액 관찰과 수신 주소 변조 가능성 및 인증서 검증의 효과를 비교한다. 기존 [4번 요청 관찰](#lab-4), [5번 송금 의도 및 PSBT 출력 검증](#lab-5)과 연결하여 통신 보호와 거래 내용 검증의 역할을 구분한다.

이번 기능은 **Node.js 테스트 클라이언트의 TLS 인증서 검증**을 수행한다. 대시보드는 결과를 표시하는 화면이며, HTTP로 열어도 내부 테스트 클라이언트는 별도의 HTTPS 연결을 만든다. OS·브라우저 인증서 저장소와 전체 프록시 설정을 변경하지 않는다.

**비교용 `/api/transport-probe` 요청은 데이터를 받았다고 응답할 뿐 실제 거래를 생성·서명·전파하지 않는다.** 표시되는 1 BTC는 비교용 요청 데이터이다. 실제 비트코인 송금과 PSBT 검증은 기존 1·2·5번에서 확인한다.

### 구현 내용

- HTTP 8000 / HTTPS 8443 서버를 같은 API 처리기에 연결한다.
- 개발용 localhost 인증서·개인키를 `.local/tls`에 생성한다. 외부 인증서 발급이나 별도 보안키 구매는 필요 없다.
- 테스트 클라이언트는 정상 서버 인증서만 신뢰하며 `rejectUnauthorized: true`로 연결한다.
- regular 프록시가 HTTP 비교 요청의 수신 주소를 B에서 C로 바꾼다.
- HTTPS 가로채기에서는 프록시의 별도 CA가 발급한 인증서를 신뢰하지 않아 TLS 검증이 실패하는지 확인한다.
- 프록시→정상 HTTPS 서버 연결은 서버 인증서를 신뢰하도록 설정한다. 상류 인증서 검증을 끄지 않으며, 상류 연결 실패를 클라이언트의 공격 차단으로 오인하지 않는다.
- 서버·프록시 연결 오류나 정상 HTTPS 실패는 방어 성공으로 표시하지 않는다.

### 준비 및 실행

기존 HTTP 서버와 다른 실습 프록시가 실행 중이면 해당 창에서 `Ctrl+C`로 종료한다. 같은 포트를 사용하는 다른 폴더의 노드도 기존 폴더에서 정상 종료한 후 이 작업 폴더의 노드를 실행한다.

의존성·웹 빌드가 없는 새 clone이면 프로젝트 폴더에서 한 줄씩 실행한다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Install
npm.cmd --prefix app run build -- --clear
powershell -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Setup
powershell -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Start
```

인증서를 한 번 생성한다. Git for Windows에 포함된 OpenSSL 경로도 자동으로 검색한다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-https.ps1
```

OpenSSL을 못 찾으면 설치 위치에 맞춰 전체 경로를 전달한다. 다음 경로는 기본 설치 예시다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\setup-https.ps1 -OpenSSL "C:\Program Files\Git\usr\bin\openssl.exe"
```

창 1 — 비교 서버:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-transport-lab.ps1
```

http://127.0.0.1:8000 에서 관리자 키로 로그인한다. 키는 기존과 동일하게 `.local/access.json`에서 확인한다.

```powershell
(Get-Content .\.local\access.json -Raw | ConvertFrom-Json).admin
```

지갑을 처음 실행한다면 대시보드의 `테스트 시작`으로 B·C 수신 주소를 준비한다. **자금 추가·송금 의도 ID·PSBT 실습 체크는 필요 없다.**

창 2 — 프로젝트 폴더에서 3번 전용 프록시:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-transport-proxy.ps1
```

mitmweb을 못 찾으면 `-Mitmweb`에 실제 실행 파일 경로를 전달한다. 기존 `start-mitm.ps1`은 reverse 프록시용이므로 이번 3번에는 사용하지 않는다. 둘 다 18080을 사용하므로 동시에 실행하지 않는다.

대시보드의 **HTTP/HTTPS 비교 → HTTP/HTTPS 비교 실행 → 확인**을 누르고, 완료 후 **거래내역 확인 → HTTP·HTTPS 통신 보호 비교** 기록을 연다. 대시보드는 8000으로 접속하며, 테스트 클라이언트가 18080 프록시를 명시적으로 사용한다.

mitmweb에서는 `~m POST & ~u /api/transport-probe`로 필터링해 HTTP 비교 요청을 확인한다. 원래 B 주소·변경된 C 주소·금액은 프록시 이벤트와 flow의 `lab3` 메타데이터에도 기록한다. TLS 연결이 차단된 HTTPS 시도에서는 복호화된 POST 본문이 보이지 않는 것이 정상이다.

### 예상 결과

| 조건 | 수신 주소·연결 결과 | 의미 |
|---|---|---|
| HTTP 정상 대조 | 서버가 B 주소 수신 | 원래 요청 확인 |
| HTTP 가로채기 | 프록시에서 본문 관찰, 서버가 C 주소 수신 | 평문 요청의 변조 가능성 |
| HTTPS 정상 대조 | 정상 인증서로 TLS 연결, 서버가 B 주소 수신 | 정상 서버 인증서 검증 대조군 |
| HTTPS 가로채기 | 인증서 신뢰 오류로 실패 | 신뢰하지 않는 인증서를 통한 가로채기 차단 |

HTTPS 오류 코드는 Node·인증서 버전에 따라 달라진다. 예: `UNABLE_TO_VERIFY_LEAF_SIGNATURE`. 네 번째 조건에서 이 오류는 실험의 예상 결과이므로 프록시 CA를 설치하거나 검증을 끄는 방식으로 “고치지” 않는다.

### 해석과 한계

- HTTPS는 올바른 서버 인증서 검증과 함께 사용할 때 통신 중 내용 노출·변조를 방어한다. 공격자의 CA를 신뢰하면 가로채기가 가능할 수 있다.
- IP, 연결 시각·크기 등 메타데이터까지 모두 숨기는 것은 아니다.
- HTTPS는 서버가 생성한 거래가 사용자의 의도와 같은지 자체적으로 검증하지 않는다. 5번의 의도·PSBT 검증은 별개의 방어 계층이다.
- HTTPS 서버 종단이나 브라우저 자체가 장악된 상황은 이번 실험의 대상이 아니다.
- 브라우저의 자체 인증서 경고 화면을 검사하는 기능은 아니다. 브라우저로 self-signed HTTPS 주소를 직접 열면 경고가 날 수 있으며, 이번 절차에서는 HTTP 대시보드와 별도 Node TLS 클라이언트를 사용한다.
- 인증서·개인키·프록시 CA·접속 키는 `.local`에만 생성하며 저장소에 업로드하지 않는다. 생성한 인증서의 유효기간은 14일이다.

검증 내역과 파일 설명은 [docs/LAB3-IMPLEMENTATION.md](docs/LAB3-IMPLEMENTATION.md)를 참고한다.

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

송금 요청 후 해당 TCP 스트림에서 프록시 전후의 수신 주소와 금액을 비교하고 요청 시각을 기록한다.

### 서버 기록과 대조

작업 기록은 거래 상세와 `.local/history.json`에서 확인한다.

| 기록 | 의미 |
|---|---|
| `transfer-plan` | 서버가 받은 송금 요청 |
| `intent-check` | 원래 송금 내용과 HTTP 요청의 일치 여부 (PSBT 검증 실습) |
| `psbt-check` | PSBT의 수신 주소와 금액 검사 (PSBT 검증 실습) |
| `psbt-outputs` | 서명 예정 거래의 출력과 수수료 |
| `signed` | 서명 완료 |
| `transfer` | 거래 제출과 거래 ID |
| `confirmed` | 블록 포함을 확인한 거래 정보 |
| `balances-before`, `balances-after` | 거래 전후의 노드별 잔액 |

처음 비교 단계에서 차단된 작업에는 이후 단계의 기록이 없다. 프록시 캡처에는 접속 키가 포함될 수 있으므로 보고서에 사용할 화면에서는 인증 헤더를 가린다.

<a id="lab-5"></a>
## ⑤ PSBT 기반 서명 전 검증

로그인할 때 `PSBT 실습`을 체크한다. 원래 송금 내용은 로컬 파일에 별도로 보관되며 요청 대조를 통과한 뒤 PSBT 출력을 검사한다.

### 정상 요청 확인

1. 서버를 `protected`, 프록시를 `observe`로 실행한다. 실행 명령은 [4번 실습](#lab-4)을 따른다.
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

### 보완할 부분

- 실제 Bitcoin Core에서 생성한 PSBT의 출력만 변경하는 실습 기능
- 거스름돈 주소의 지갑 소유 여부와 수수료 상한 검증

<a id="lab-6"></a>
## ⑥ 서명 전과 서명 후 변조 결과 비교

### 구현된 부분

- 정상 요청의 B 송금: [1번 실습](#lab-1)
- 서명 전 수신 주소 변조와 C 송금: [2번 실습](#lab-2)
- 보호 모드에서 변조 요청 차단: [5번 실습](#lab-5)

### 보완할 부분

- 기존 서명을 유지한 채 서명 후 수신 출력을 변경하는 기능
- 원본 거래와 변조 거래의 `testmempoolaccept` 결과 및 거부 사유 비교

<a id="lab-7"></a>
## ⑦ 거래 기록을 통한 송금 결과 확인

### 실습 순서

1. `거래내역 확인`에서 실습한 시각의 송금 기록을 연다. A 계정에서는 `거래내역` 메뉴를 사용한다.
2. 기록에 표시된 송금 방식이 `일반 송금`인지 `PSBT 검증 실습`인지 확인한다.
3. 서버 수신 주소와 실제 거래 수신 주소를 대조한다. 일반 송금은 브라우저에서 선택한 주소와 프록시 기록을 기준으로 비교하고, PSBT 검증 실습은 저장된 원래 수신 주소와 비교한다.
4. 서명 여부, 거래 ID와 확인 수를 기록한다. PSBT 검증 실습은 의도 검사와 PSBT 검사 결과도 기록한다.
5. A, B, C의 거래 전후 잔액과 증감을 확인한다.

| 실습 | 사용자가 선택한 주소 | 서버 수신 주소 | 실제 송금 결과 |
|---|---|---|---|
| 일반 송금, 정상 요청 | B | B | B가 1 BTC 수신 |
| 일반 송금, 변조 요청 | B | C | C가 1 BTC 수신 |
| PSBT 검증 실습, 변조 요청 | B | C | 요청 비교에서 차단, 해당 작업의 거래 없음 |

차단된 작업은 거래 ID와 확인 수가 없는 것이 정상이다. 요청 비교에서 차단되면 자동 잔액 스냅샷도 생성되지 않으므로 대시보드에서 작업 전후 잔액을 직접 기록한다. 기존 거래가 남아 있으므로 잔액 자체보다 이번 작업으로 변한 금액을 비교한다.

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
```

`confirmations`는 확인 수이고 `blockhash`는 거래가 포함된 블록의 해시이다. 마지막 명령의 `vout`에서 실제 수신 주소와 금액을 확인한다. A로 돌아오는 거스름돈 출력과 수신자에게 보낸 출력을 구분한다.

실습 기록에는 송금 방식, 선택한 주소, 전달된 주소, 실제 수신 주소, 송금액, 검사 결과, 거래 ID, 블록 해시와 잔액 변화를 남긴다. 기록 양식은 [실습 결과 기록](docs/HTTP-LAB-RESULTS.md)을 참고한다.

<a id="shutdown"></a>
## ⑧ 종료 방법

서버 창과 프록시 창에서 각각 `Ctrl+C`로 종료한다. Bitcoin 노드도 종료하려면 프로젝트 폴더에서 다음 명령을 실행한다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Stop
```

동일한 송금 형식의 요청을 HTTP와 HTTPS로 비교하는 실습을 진행함. 
HTTP에서는 프록시가 수신 주소를 B에서 C로 변경해 서버에 전달했지만, HTTPS에서는 클라이언트가 신뢰하지 않는 프록시 인증서를 거부하여 요청 전달을 차단했다.
 이를 통해 통신 암호화와 서버 인증서 검증의 역할을 확인했다.
