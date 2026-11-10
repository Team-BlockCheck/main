# 목차

- [⓪ 접속 방법](#access)
- [① 비트코인 거래 과정 이해](#lab-1)
- [② 중간자 요청 변조의 영향 분석](#lab-2)
- [③ 통신 보호와 거래 검증 비교](#lab-3) (미구현)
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

### 구현된 부분

- HTTP 요청의 수신 주소와 금액 관찰: [4번 실습](#lab-4)
- 서명 전 요청 대조 및 PSBT 출력 검증: [5번 실습](#lab-5)

### 보완할 부분

- HTTPS 서버와 인증서 설정
- 신뢰하지 않는 인증서를 이용한 가로채기의 차단 여부 확인
- HTTP와 HTTPS의 정보 노출 및 변조 가능성 비교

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
