# BlockCheck — HTTP 송금 요청 변조 및 서명 전 검증 비교

정보보호 및 보안 과목 프로젝트 · 팀 블록체크

통합 브랜치: `leehc`

기존 `main`, 팀원의 PSBT 프로젝트, `http-mitm`의 원본 커밋을 병합하여 이력을 보존했다. ZIP에 담겨 있던 HTTP 비교 실습 코드는 이 폴더의 실행 소스에도 반영했다. 기여자와 원본 커밋은 [통합 이력](docs/INTEGRATION-HISTORY.md)에 정리했다.

Bitcoin Core regtest 송금 웹 환경에서 HTTP 요청의 수신 주소를 변경하고, 서명 전 검증의 적용 여부에 따라 실제 송금 결과가 어떻게 달라지는지 비교한다.

**핵심 실험:** 사용자는 A → B, 1 BTC를 요청한다. 프록시가 요청의 수신 주소를 C로 변경한다. 검증 미적용 상태에서는 서버가 C 앞으로 거래를 서명하고, 검증 적용 상태에서는 원래 의도와 요청의 불일치를 발견하여 서명 전에 중단한다.

이 실험은 전자서명을 위조하거나 Bitcoin P2P 패킷을 변경하는 실험이 아니다. **서명 전 입력이 바뀌면 유효한 서명도 사용자의 원래 의도와 다른 거래를 승인할 수 있다**는 점을 다룬다.

## 1. 이번 작업 범위

기존 팀원의 Bitcoin Core·Node.js·PSBT·웹 환경을 바탕으로 비교 실습 기능을 확장했다. 기존 기반 전체를 이번 브랜치에서 새로 개발한 것으로 보지 않는다.

| 구분 | 이번 작업 내용 |
|---|---|
| 요청 변조 | mitmproxy addon `attack.py`에서 A의 송금 요청을 선별하여 `to`를 C 주소로 변경 |
| 비교 모드 | 서버 시작 시 `protected` / `vulnerable` 선택. HTTP 요청으로 모드를 변경할 수 없음 |
| 실행 도구 | 서버·관찰 프록시·변조 프록시 실행 PowerShell 스크립트 |
| 결과 화면 | 원래 수신 주소, 전달된 주소, 의도·PSBT 검사, 실제 수신 주소, TXID·확인 수 및 잔액 변화 |
| PSBT 호환 | v0 `tx.vout`과 v2 `outputs[].amount/script` 지원. 해석 불가 시 서명 중단 |
| 화면 오류 수정 | 상세 창을 닫을 때 `null` 기록의 `kind`에 접근하던 오류 수정 |
| 포트 정리 | 프록시 18080, A RPC 19743 적용. 포트 변경 도구에서 현재 설정값도 변경 가능하도록 정리 |

생성형 AI를 코드 작성·수정 및 테스트 보조에 활용했다. 사용자 Windows 환경의 실습 관찰 결과와 제작 환경의 모의 테스트 결과는 구분하여 기록한다.

## 2. 구성과 포트

브라우저 → mitmproxy 역방향 프록시 → Node.js 송금 API → Bitcoin Core regtest 노드 A·B·C.

| 구성 | 주소 / 포트 | 역할 |
|---|---|---|
| 원래 송금 사이트 | http://127.0.0.1:8000 | 프록시를 우회하는 직접 접속 |
| 프록시 경유 사이트 | http://127.0.0.1:18080 | 관찰·주소 변조 실습에 사용 |
| mitmweb 관리 화면 | 127.0.0.1:8081 | 요청 확인. 터미널 출력 URL에 토큰이 포함되면 그 URL 사용 |
| A | RPC 19743 / P2P 19444 | 송신 노드 |
| B | RPC 19543 / P2P 19544 | 원래 수신 노드 |
| C | RPC 19643 / P2P 19644 | 공격자가 지정한 수신 노드 |

8080은 실습 PC의 TNSLSNR과, 원래 A RPC 19443은 다른 서비스와 충돌하여 위 값으로 변경했다. 이 업로드본은 변경된 값을 기본으로 사용한다.

## 3. 준비

- Windows PowerShell
- Node.js 및 npm (`node -v`, `npm.cmd -v`로 확인)
- Bitcoin Core의 `bitcoind.exe`, `bitcoin-cli.exe`
- mitmproxy의 `mitmweb.exe`

Bitcoin Core 기본 검색 경로는 `C:\Program Files\Bitcoin\daemon`이다. 기본 경로가 다르면 `lab.ps1`의 `-BitcoinBin` 인수를 사용한다. 다른 폴더에서 같은 포트의 실습 노드를 실행 중이면 먼저 그 노드를 정상 종료한다.

`.env`를 자동으로 읽는 구조가 아니다. HTTP 모드·Origin 등은 실행 스크립트에서 환경변수로 지정하며, 접속 키와 RPC 쿠키는 로컬에서 생성한다.

## 4. 최초 실행

이 README와 `lab.ps1`이 보이는 프로젝트 폴더에서 명령을 한 줄씩 실행한다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Setup
powershell -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Start
powershell -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Install
powershell -NoProfile -ExecutionPolicy Bypass -File .\dashboard.ps1 Build
```

기존 데이터가 있는 폴더에서는 `Setup`이 기존 설정을 보존한다. 해당 A 설정이 여전히 19443이면 노드를 종료한 상태에서 `configure-port.ps1 -PortA 19743`을 실행한 뒤 다시 시작한다. 새 업로드본을 받았다는 이유로 기존 데이터 전체를 초기화할 필요는 없다.

### 창 1 — HTTP 서버

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-lab.ps1 -Mode protected
```

서버 창은 켜둔다. http://127.0.0.1:8000 에 접속한다.

### 창 2 — 키 확인 및 원래 송금 의도 등록

같은 프로젝트 폴더에서 별도 PowerShell을 열고 관리자 키를 확인한다.

```powershell
(Get-Content .\.local\access.json -Raw | ConvertFrom-Json).admin
```

사이트에서 관리자 로그인 → 필요한 경우 `테스트 시작`으로 지갑 준비 → 관리자 메뉴에서 A 선택 → 잔액이 부족하면 `10 BTC 추가`.

```powershell
node .\server\prepare-intent.mjs A B 1
```

이 명령은 **프록시가 변경하는 HTTP 요청과 별도로** 원래 A → B 송금 의도를 로컬에 저장한다. 출력된 32자리 의도 ID를 웹 화면에 입력한다. 의도는 15분 유효하며 서명 시도 전에 한 번 소비되므로 각 실험마다 새 ID를 만든다.

사이트에서 A → B, 1 BTC, 새 의도 ID로 정상 송금을 먼저 확인한다. 서버가 자동으로 테스트 블록을 생성하므로 별도 채굴 버튼은 필요하지 않다.

## 5. HTTP 관찰 실습

### 창 3 — 프록시

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-mitm.ps1 -Mode observe
```

`mitmweb`을 찾지 못하면 실행 파일의 실제 경로를 전달한다. 아래 경로는 예시이므로 설치 위치에 맞춘다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-mitm.ps1 -Mode observe -Mitmweb "C:\Program Files\mitmproxy\bin\mitmweb.exe"
```

1. 프록시가 출력한 mitmweb 관리 URL을 연다.
2. 필터에 `~m POST & ~u /api/actions`를 입력한다.
3. **송금 사이트는 http://127.0.0.1:18080 로 열어** 같은 키로 로그인한다.
4. 새 `A B 1` 의도 ID를 만들고 A → B, 1 BTC를 보낸다.
5. mitmweb의 Request에서 `action`, `node`, `to`, `amount`, `intentId`를 확인한다.
6. 사이트의 거래내역에서 실제 완료 여부를 확인한다. HTTP `202`는 작업 접수이며 송금 완료를 의미하지 않는다.

## 6. 주소 변조와 방어 비교

### 실험 A — 검증 미적용 + 주소 변조

진행 중인 작업이 없을 때 창 1과 창 3에서 각각 `Ctrl+C`로 서버·프록시만 종료한다. Bitcoin 노드는 유지한다.

창 1:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-lab.ps1 -Mode vulnerable
```

창 3:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-mitm.ps1 -Mode attack
```

`Replacing recipient with C: bcrt1...` 메시지를 확인한다. `attack`은 mitmproxy 자체의 내장 공격 메뉴가 아니라 이 프로젝트 스크립트의 선택값이다.

- 18080 사이트를 새로고침하고 **검증 미적용** 배너를 확인한다.
- 창 2에서 `node .\server\prepare-intent.mjs A B 1`로 새 ID를 만든다.
- B·C 잔액을 기록한 뒤, 웹에서도 **A → B, 1 BTC**를 선택한다.
- 프록시는 수신 주소만 C로 바꾼다. 화면에서 처음부터 C를 선택하면 변조 비교 실험이 되지 않는다.
- 거래내역의 최신 송금 기록을 열어 원래 B 주소와 전달된 C 주소, 실제 수신 주소, TXID·확인 수, 잔액 증감을 확인한다.

예상 결과: 불일치를 기록하지만 차단하지 않아 C가 1 BTC를 받는다. 서버가 변경된 거래를 새로 유효하게 서명한 결과이며 기존 서명을 위조한 결과가 아니다. A 잔액은 송금액과 수수료만큼 감소한다.

### 실험 B — 검증 적용 + 같은 주소 변조

프록시는 `attack` 상태로 유지하고 창 1의 서버만 `Ctrl+C` 후 바꾼다.

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\start-http-lab.ps1 -Mode protected
```

18080 사이트를 새로고침하고 검증 적용 배너를 확인한다. **새 `A B 1` 의도 ID**로 같은 송금을 요청한다.

예상 결과: 원래 의도 검사에서 불일치로 차단한다. 이 작업의 PSBT 생성·서명·전파가 실행되지 않는다. 따라서 이 화면은 **요청-의도 검사에서 차단된 증거**이며 PSBT 출력 검사에서 차단된 증거와 구분해야 한다.

## 7. 결과 확인 방법

송금 사이트의 **거래내역 확인 → 해당 코인 보내기 기록**을 연다.

| 표시 항목 | 의미 |
|---|---|
| 원래 수신 주소 | 로컬 의도 ID에 저장된 목적지 |
| 서버가 받은 수신 주소 | 프록시 경유 후 서버에 전달된 목적지 |
| 원래 의도 검사 | 원래 의도와 HTTP 요청 비교 |
| PSBT 출력 검사 | 서명 예정 거래 출력과 원래 의도 비교 |
| 실제 거래 수신 주소 | 서버가 블록 포함을 확인한 거래 결과 |
| TXID / 확인 수 | 해당 거래 식별자와 블록 포함 이후 확인 수 |
| 노드별 잔액 변화 | 작업 전후 잔액과 증감 |

차단된 작업에는 실제 거래 수신 주소나 TXID가 없을 수 있다. `PSBT 출력 검증 불가`는 주소 불일치와 구분하여 처리하며, 해석할 수 없는 출력은 vulnerable에서도 서명하지 않는다.

각 실험은 지갑에 기존 잔액이 남아 있을 수 있으므로 잔액 자체보다 **실험 전후 증감**을 비교한다. 방어 모드가 바뀌어도 과거 기록은 남는다. 현재 배너와 별개로 **개별 기록의 모드·시각**을 확인한다.

## 8. 검증 결과 및 범위

- 제작 환경: Node 자동 테스트 **20건**, Python addon 모형 테스트 **6건** 통과.
- Node API 흐름 테스트는 모의 Bitcoin Core RPC를 사용한다. 실제 블록체인 검증을 대체하지 않는다.
- 사용자 Windows 실습: HTTP 요청 관찰, protected 주소 불일치 차단, vulnerable A → C 1 BTC 완료 표시, 수정 후 웹 빌드 성공과 상세 창 닫기 정상 동작을 확인했다.
- 거래 결과의 실제 주소·TXID·확인 수·잔액 증감은 결과 상세 창에서 확인하여 최종 보고서에 함께 기록한다.
- HTTPS 인증서 비교, ARP Spoofing, 서명 후 출력 변조는 이번 HTTP 추가 실습 범위에 포함하지 않았다. 기존 보안 시나리오 전체를 오늘 새로 구현·검증했다는 의미도 아니다.

```powershell
npm.cmd test
py -m unittest discover -s tests -p "test_*.py"
```

실제 Core 통합 테스트 `npm.cmd run test:integration`은 실습 상태를 변경할 수 있는 별도 검증이며 이번 제작 환경에서는 실행하지 않았다.

## 9. 주요 파일

| 파일 | 용도 |
|---|---|
| `attack.py` | 관찰 / A 송금 요청의 수신 주소 변경 |
| `start-http-lab.ps1` | HTTP 서버 모드와 허용 Origin 설정 |
| `start-mitm.ps1` | 18080 프록시와 8081 관리 화면 실행 |
| `server/send-policy.mjs` | 검사 단계의 비교 및 차단 정책 |
| `server/intent.mjs` | 의도 보관·검증·일회 소비, PSBT v0/v2 출력 검사 |
| `server/index.mjs` | 송금 API, 서명·전파·확정 및 결과 기록 |
| `server/prepare-intent.mjs` | 신뢰된 로컬 터미널에서 송금 의도 생성 |
| `app/App.js` | 결과 요약과 상세 화면, 닫기 null 처리 |
| `server/*.test.mjs`, `tests/test_attack.py` | 자동 테스트 |
| `docs/HTTP-LAB-RESULTS.md` | 실습 관찰과 결과 작성 양식 |
| `docs/CHANGES-HTTP-LAB.md` | 수정 내역과 알려진 범위 |
| `GITHUB-UPLOAD.md` | 브랜치 생성·업로드 및 PR 안내 |

## 10. 업로드 제외 항목

`.local/`에는 접속 키·신뢰된 의도·실행 기록·프록시 캡처가, `lab-data/`에는 지갑·노드 데이터가 저장된다. 이들은 저장소에 올리지 않는다. `.gitignore`에 로컬 데이터·의존성·빌드 결과·백업 파일을 등록했다.

프록시 flow 캡처에는 인증 토큰이 포함될 수 있으므로 캡처 원본 대신 필요한 값을 가린 증거를 보고서에 사용한다. 웹 업로드는 `.gitignore`가 파일 선택을 대신해주지 않으므로 이 정리본의 소스만 업로드한다.

## 11. 종료 및 오류 해결

- 종료: 서버·프록시에서 `Ctrl+C`, 프로젝트에서 `powershell -NoProfile -ExecutionPolicy Bypass -File .\lab.ps1 Stop`.
- 사이트가 JSON으로 “웹 빌드가 없습니다”를 표시하면 `npm.cmd --prefix app run build -- --clear` 성공 후 새로고침.
- 화면 수정 반영: 빌드 후 `Ctrl+F5`. Windows PowerShell로 한글 소스를 수정할 때 읽기·쓰기 인코딩을 명시하거나 UTF-8을 지원하는 편집기를 사용한다.
- 포트 충돌: 점유 프로세스를 확인한다. 프록시 포트를 변경한다면 `start-mitm.ps1`의 listen port와 `start-http-lab.ps1`의 Origin을 함께 변경한다.
- `mitmweb`을 못 찾으면 새 터미널을 열거나 `-Mitmweb`에 실제 실행 파일 경로를 전달한다.
- 기존 실행 폴더는 유지하고 업로드 작업은 별도 폴더에서 진행한다. 이 정리본은 제공받은 팀 코드와 오늘 수정 사항을 바탕으로 하며 원격 main의 최신 변경을 자동 병합한 결과는 아니다. PR에서 차이를 확인한 후 통합한다.

상세 실습 순서는 [HTTP-LAB-GUIDE.md](HTTP-LAB-GUIDE.md)를 참고한다.

## 참고

- [mitmproxy 설치](https://docs.mitmproxy.org/stable/overview/installation/)
- [mitmproxy reverse proxy](https://docs.mitmproxy.org/stable/concepts/modes/#reverse-proxy)
- [Bitcoin Core decodepsbt 응답 형식](https://bitcoincore.org/en/doc/32.0.0/rpc/rawtransactions/decodepsbt/)



