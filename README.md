# Bitcoin Core 31.1 Regtest 실험실

React Native + Expo로 만든 관리자·노드별 대시보드와 Node.js 백엔드가 포함되어 있습니다. PC 웹, Android/iOS의 모바일 웹, Expo 앱에서 같은 화면 코드를 사용합니다. PC 한 대에서 Bitcoin Core 노드 3개와 백엔드를 실행하며, 스마트폰은 화면·제어 클라이언트입니다. 노드 간 통신은 Bitcoin Core의 실제 로컬 P2P 연결입니다.

## 대시보드 실행

현재 PC에는 프로젝트 내부 `.tools`에 공식 Node.js 22 런타임과 `app/node_modules`, 웹 빌드가 준비되어 있습니다. 새 PC에서는 Node.js 22 LTS를 설치한 뒤 아래 Install/Build 단계까지 실행하세요.

```powershell
# 처음 설치하거나 패키지/화면 코드를 바꿨을 때
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Install
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Build

# 평소 실행: 서버 터미널은 열린 채로 둡니다.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Setup
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Start
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Start
```

PC에서 `http://127.0.0.1:8000`에 접속합니다. 서버 최초 실행 시 자동 생성되는 `.local/access.json`을 VS Code로 열고 `admin` 값으로 접속하세요. A/B/C 값은 해당 노드의 상태 조회와 송금에만 사용할 수 있습니다. 이 파일은 Git에서 제외되며 노드 RPC cookie나 개인키는 앱에 전달되지 않습니다. 브라우저 접속 키는 메모리에만 유지되어 새로고침하면 다시 입력합니다.

관리자 실습 준비에서 **실습용 코인 준비하기**를 누르고 실행 확인을 하면 전용 지갑과 성숙 잔액을 준비합니다. 이후 보안 실험 화면에서 시나리오를 선택합니다. 실제 체인 상태를 바꾸는 동작은 앱의 실행 확인을 거칩니다. 초기 자금 준비는 성숙 잔액이 있으면 채굴을 생략합니다. 지갑/블록 데이터는 삭제하지 않습니다.

| 화면 | 기능 |
|---|---|
| 관리자 실습 준비 | 높이, 피어 수, 체인 일치, 지갑 준비, 연결 복구 |
| 코인 보내기 | 노드별 잔액, 체인 해시/누적 작업량, 피어, 테스트 BTC 송금, 관리자 블록 생성 |
| 보안 실험 | 8개 시나리오 실행과 검증, 실행 중 다른 변경 요청 잠금 |
| 결과 확인 | 최근 50건의 PASS/FAIL, 단계별 시간, TXID, 해시, 거부 사유, 선택·복사 가능한 증거 JSON |

### 모바일·iOS·태블릿

같은 신뢰할 수 있는 LAN/Wi-Fi에서 다음처럼 서버를 실행합니다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Start -BindAddress 0.0.0.0
```

모바일 Safari/Chrome에서 `http://실습-PC의-LAN-IP:8000`에 접속하고 접속 키를 입력합니다. Windows 방화벽에서 필요한 경우 해당 사설 네트워크의 8000 포트만 허용하세요. 인터넷 포트 포워딩이나 Bitcoin RPC/P2P 포트 개방은 필요 없습니다. 이 구성의 HTTP는 신뢰할 수 있는 실습 LAN 전용입니다.

Expo Go 또는 개발 빌드로 실행하려면 `app` 폴더에서 `npm start`를 실행해 QR로 앱을 열고, 앱의 백엔드 주소에 PC의 LAN 주소를 입력합니다. Node.js가 PATH에 없다면 `.tools/node-v22.23.4-win-x64`를 현재 터미널 PATH에 추가하세요. Expo 개발 웹 서버를 별도로 쓸 때만 백엔드 실행 전 `LAB_ORIGINS` 환경변수에 실제 개발 웹 Origin(예: `http://localhost:8081`)을 지정합니다. 백엔드가 제공하는 정적 웹에서는 이 설정이 필요 없습니다. 네이티브 앱 패키징은 Expo의 개발 빌드 절차를 사용하며, iOS/Android 실기기 빌드는 이 저장소에서 아직 검증하지 않았습니다.

### 시나리오별 검증

| 실험 | PASS 조건 |
|---|---|
| 네트워크 분리 | C 피어 0, A/B의 새 블록이 C에 전파되지 않음, 복구 후 해시 일치 |
| 포크 | 공통 부모를 가진 A/C의 서로 다른 유효 블록 확인 |
| 체인 재구성 | C의 높은 누적 작업량, 전 노드의 승리 체인 일치, 이전 A 블록 confirmations=-1 |
| 이중 지불 | 동일 UTXO의 두 거래를 서로 다른 체인에서 확정, 재구성 후 패배 거래 출력 부재와 승리 거래 출력 확인 |
| 잘못된 서명 | 정상 거래 testmempoolaccept 대조군 통과, witness 서명을 바꾼 거래의 script 검증 거부 |
| 변조된 블록 | 유효 Regtest PoW + 잘못된 머클 루트의 후보를 submitblock으로 제출, bad-txnmrklroot와 tip 유지 |
| 51% 원리 | 비공개 경쟁 체인의 우세 작업량·공개·확정 거래 역전 확인. 실제 해시파워 비율 측정 아님 |
| 네트워크 공격 제한 실습 | 3노드 격리 중 전파 차단과 복구 시간 측정. 대규모 DDoS·Sybil·Eclipse 재현/성능 측정은 범위 밖 |

포크를 생성하는 시나리오는 검증 후 C의 우세 체인으로 재연결합니다. 오류가 나면 재연결을 시도하고 실패 여부를 이벤트에 남깁니다. 수동 복구는 실습 준비의 전체 연결 복구를 사용하세요. 실험 중 다른 클라이언트의 상태 변경 요청은 HTTP 409로 거부합니다.

### 검증 실행과 자원 기준

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Test
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Integration
```

통합 검증은 별도 `.test-data/run-*` 폴더와 포트 20443/20543/20643(RPC), 20444/20544/20644(P2P)를 사용합니다. 101블록과 실험 거래를 해당 테스트 체인에 생성하며 기존 `lab-data`는 건드리지 않습니다. 완료 시 테스트 노드를 종료하고 `report.json`을 남깁니다. 테스트 데이터는 자동 삭제하지 않으므로 반복 실행 시 디스크 사용량이 증가합니다.

2026-10-27 검증: 8개 실제 Core 시나리오, 인증/노드 권한/입력 제한/실행 확인/중복 실행 잠금/Origin 검사 통과. Expo SDK 호환성 검사와 웹 export 통과. 브라우저 관리자 로그인에서 A/B/C 온라인, 피어 2/1/1, SYNCED 확인. 최신 통합 증거는 `docs/verification.json`입니다. iOS/Android 실기기 동작과 전체 RAM 2GB 상한은 아직 검증하지 않았습니다.

여기서 **2GB는 작은 Regtest 체인의 디스크 예산 기준**입니다. Node.js·Expo 개발 의존성·npm 캐시·테스트 기록까지 합친 전체 프로젝트의 2GB 상한을 강제하지 않습니다. RAM이 2GB라면 PC에서 Expo 빌드와 노드 실습을 동시에 실행하지 말고, 미리 만든 정적 웹 + 백엔드 + 노드만 실행하세요. 백엔드는 별도 프레임워크 설치 없이 Node.js 표준 모듈을 사용합니다.

---

Windows PowerShell에서 PC 한 대에 독립 Regtest 노드 3개를 실행합니다. 기존 Bitcoin Core 기본 데이터 폴더와 지갑은 사용하지 않습니다.

## 초기 구축

현재 프로젝트 폴더에서 실행합니다.

```powershell
.\lab.ps1 Setup
.\lab.ps1 Start
.\lab.ps1 Status
```

PowerShell 실행 정책이 스크립트를 차단하면 해당 실행에만 다음 명령을 사용합니다. 관리자 권한이나 시스템 실행 정책 변경은 필요하지 않습니다.

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Setup
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Start
```

`Setup`은 기존 설정을 덮어쓰지 않으며, `Start`는 응답 중인 노드를 다시 시작하지 않습니다. 실행 파일 경로가 다르면 `-BitcoinBin '설치 폴더'`를 지정합니다. `Status`에서 세 노드의 Chain이 regtest인지 확인합니다. 최초 연결에는 시간이 걸릴 수 있습니다. 정상 연결 후 피어 수는 A=2, B=1, C=1입니다. 블록 생성 전 높이는 모두 0입니다.

| 노드 | 데이터 폴더 | RPC | P2P |
|---|---|---|---|
| A | lab-data/A | 19443 | 19444 |
| B | lab-data/B | 19543 | 19544 |
| C | lab-data/C | 19643 | 19644 |

RPC와 P2P는 모두 127.0.0.1에 바인딩합니다. A가 B/C에 연결합니다. 외부 네트워크 연결이나 방화벽 포트 개방은 필요하지 않습니다. RPC 인증은 각 데이터 폴더의 자동 cookie 인증을 사용합니다. cookie와 데이터 폴더는 공유하거나 Git에 올리지 마세요.

## 직접 조회

```powershell
$cli = 'C:\Program Files\Bitcoin\daemon\bitcoin-cli.exe'
$nodeA = Join-Path $PWD.Path 'lab-data\A'
& $cli -regtest "-datadir=$nodeA" -rpcport=19443 getblockchaininfo
& $cli -regtest "-datadir=$nodeA" -rpcport=19443 getpeerinfo
& $cli -regtest "-datadir=$nodeA" -rpcport=19443 listwallets
```

초기 지갑 목록은 비어 있습니다. 이 구축 스크립트는 지갑 생성, 채굴, 송금 또는 노드 분리 실험을 실행하지 않습니다. 이후 단계는 지갑 생성 → A에서 101블록 생성 → 정상 송금 검증 → 분리/포크/재구성 → 상충 거래와 검증 거부 실험 순서입니다. 각 실험은 시작 블록 해시, 실행 명령, 종료 블록 해시, 거래 상태, 거부 사유를 기록합니다.

## 종료와 문제 확인

```powershell
.\lab.ps1 Stop
```

데이터는 유지되며 다시 `Start`로 이어서 사용할 수 있습니다. 시작에 실패하면 `lab-data/A/regtest/debug.log` 등 해당 노드 로그를 확인합니다. 사용 중인 포트를 확인하고, 데이터 삭제나 초기화로 해결하지 마세요.

데이터 경로를 지정하지 않았을 때 발생했던 `base.is_absolute()` 오류를 피하도록 모든 호출에 절대 `-datadir`를 지정합니다.

## 자원과 실험 범위

Regtest는 메인넷 블록체인을 다운로드하지 않습니다. 작은 실험은 디스크 2GB 내 구성을 목표로 할 수 있으나 로그·지갑을 포함한 전체 크기의 상한을 강제하지는 않습니다. 과거 블록 분석과 재구성 실험을 위해 prune=0을 사용합니다. 노드별 dbcache=64MiB, maxmempool=32MB로 설정했지만 이는 프로세스 전체 메모리 상한이 아닙니다. RAM이 2GB인 PC라면 초기에는 대시보드와 다른 무거운 프로그램을 함께 실행하지 않는 편이 좋습니다.

51% 공격 실험은 통제된 블록 생성으로 경쟁 체인과 누적 작업량에 따른 재구성을 보여주는 원리 시연입니다. 실제 해시파워 비율이나 대규모 공격 성능을 측정하지 않습니다.

