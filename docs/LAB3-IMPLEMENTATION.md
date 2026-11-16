# 3번 통신 보호 비교 구현


## 변경 파일

| 파일 | 역할 |
|---|---|
| setup-https.ps1 | localhost 인증서와 개인키 생성, 만료 시 `-Force`로 갱신. Git for Windows OpenSSL도 검색 |
| start-transport-lab.ps1 | HTTP 8000 + HTTPS 8443 비교 서버 시작 |
| start-transport-proxy.ps1 | 18080 regular 프록시, 상류 서버 인증서 검증, 별도 미신뢰 CA |
| transport-attack.py | 로컬 transport-probe 요청의 to만 C로 변경. 실제 송금 API는 변경하지 않음 |
| server/transport-lab.mjs | 명시적 프록시/CONNECT 및 검증을 켠 TLS 클라이언트, 4조건 비교 |
| server/index.mjs | 선택 HTTPS 리스너, 관리자 비교 작업과 송금하지 않는 probe API |
| app/App.js | 기존 관리자 화면의 비교 카드와 거래내역의 결과 표시 |
| server/transport-lab.test.mjs | 인증서 오류, 정상 대조군, 실행 ID와 실제 로컬 TLS 거부 검사 |
| server/http-flow.test.mjs | 기존 회귀 검사 및 3번 권한과 실행 모드 검사 |
| tests/test_transport_attack.py | 비교용 요청만 변경하는지 검사 |
| README.md | 3번 실행 순서와 결과 해석 |

## 핵심 코드

1. https.createServer에서 로컬 인증서와 개인키를 로드하고 최소 TLSv1.2로 설정한다.
2. 테스트 클라이언트의 ca에는 정상 서버 인증서만 넣고 rejectUnauthorized:true를 명시한다.
3. HTTPS 프록시 요청은 CONNECT 후 같은 검증 조건으로 TLS 연결한다. 프록시가 제시하는 인증서는 별도 CA로 서명되어 클라이언트가 거부한다.
4. 정상 HTTPS 대조군이 성공한 경우에만 미신뢰 인증서 오류를 공격 차단으로 판정한다. ECONNREFUSED/타임아웃은 방어 성공이 아니다.
5. /api/transport-probe는 주소와 금액을 응답할 뿐 지갑 RPC나 거래 제출 함수를 호출하지 않는다. 비교 작업마다 발급하는 임시 토큰으로만 호출하며, 이 토큰으로 송금이나 관리자 API를 사용할 수 없다.
6. 비교 작업과 네 조건의 probe는 같은 `X-Experiment-ID`를 사용한다. 각 연결 조건은 `X-Transport-Case`로 구분하며, HTTP 프록시의 `lab3` 메타데이터에도 남는다. TLS 검증에서 차단된 요청은 HTTP 헤더가 전달되기 전이므로 서버 수신 기록이 없다.

이 비교는 Node.js 테스트 클라이언트가 수행한다. 브라우저 UI가 HTTPS를 검증했다고 표시하지 않는다. OS 신뢰 저장소와 전역 프록시를 수정하지 않는다. 새로운 인증서나 키를 외부에서 발급받을 필요가 없다.

## 비교 조건

| 조건 | 판정 기준 |
|---|---|
| HTTP 직접 연결 | B 주소와 금액이 그대로 도착 |
| HTTP 프록시 연결 | C 주소로 변경되어 도착 |
| HTTPS 직접 연결 | 정상 인증서를 신뢰하여 연결, B 주소 도착 |
| HTTPS 프록시 연결 | 정상 HTTPS 대조가 성공한 상태에서 인증서 신뢰 오류 발생 |

`ECONNREFUSED`나 시간 초과는 인증서에 의한 차단으로 판정하지 않는다. 정상 HTTPS 대조가 실패해도 비교를 완료한 것으로 표시하지 않는다. 공격자 인증서를 신뢰하여 HTTPS 프록시 연결이 성공하면 `unexpected-acceptance`로 기록한다.

## 관찰 가능한 것

프록시는 HTTP 본문의 수신 주소와 금액을 읽고 수신자를 바꿀 수 있다. HTTPS 정상 대조는 서버 인증서가 유효하게 신뢰되는지 보여주고, HTTPS 프록시 시도는 클라이언트가 신뢰하지 않는 인증서를 거부하는지 보여준다.

probe는 거래를 생성하거나 서명, 제출하지 않으므로 B와 C의 잔액은 변하지 않는다. 비트코인 거래 결과 비교는 1번, 2번, 5번에서 수행한다. 이 기능의 인증서 검증 주체는 Node.js 클라이언트이며, 브라우저의 인증서 경고 화면 검사는 포함하지 않는다.

## 자료

- https://docs.mitmproxy.org/stable/concepts/certificates/
- https://docs.mitmproxy.org/stable/concepts/options/
- https://nodejs.org/api/https.html
- https://nodejs.org/api/tls.html
