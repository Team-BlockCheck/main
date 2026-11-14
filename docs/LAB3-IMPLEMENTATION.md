# 3번 통신 보호 비교 구현

기준: 제공받은 main 소스 `f7161a80c4167e07a1fa45da04396b54447fd560`.
브랜치: `feature/https-comparison`.
이 변경에는 6번 구현을 포함하지 않는다.

## 변경 파일

| 파일 | 역할 |
|---|---|
| setup-https.ps1 | localhost 개발 인증서·개인키 생성. Git for Windows OpenSSL도 검색 |
| start-transport-lab.ps1 | HTTP 8000 + HTTPS 8443 비교 서버 시작 |
| start-transport-proxy.ps1 | 18080 regular 프록시, 상류 서버 인증서 검증, 별도 미신뢰 CA |
| transport-attack.py | 로컬 transport-probe 요청의 to만 C로 변경. 실제 송금 API는 변경하지 않음 |
| server/transport-lab.mjs | 명시적 프록시/CONNECT 및 검증을 켠 TLS 클라이언트, 4조건 비교 |
| server/index.mjs | 선택 HTTPS 리스너·관리자 비교 작업·무송금 probe API |
| app/App.js | HTTP/HTTPS 비교 메뉴와 결과 표시. 해당 실험의 원본 JSON은 표시하지 않음 |
| server/transport-lab.test.mjs | 인증서 오류·대조군·실제 로컬 TLS 거부 검사 |
| server/http-flow.test.mjs | 기존 회귀 검사 및 3번 관리자 권한·실행 모드 검사 |
| tests/test_transport_attack.py | 비교용 요청만 변경하는지 검사 |
| README.md | 3번 실행 순서와 관찰·해석·한계 |

## 핵심 코드

1. https.createServer에서 로컬 인증서·개인키를 로드하고 최소 TLSv1.2로 설정한다.
2. 테스트 클라이언트의 ca에는 정상 서버 인증서만 넣고 rejectUnauthorized:true를 명시한다.
3. HTTPS 프록시 요청은 CONNECT 후 같은 검증 조건으로 TLS 연결한다. 프록시가 제시하는 인증서는 별도 CA로 서명되어 클라이언트가 거부한다.
4. 정상 HTTPS 대조군이 성공한 경우에만 미신뢰 인증서 오류를 공격 차단으로 판정한다. ECONNREFUSED/타임아웃은 방어 성공이 아니다.
5. /api/transport-probe는 주소·금액을 응답할 뿐 wallet RPC나 전파 함수를 호출하지 않는다.

이 비교는 Node.js 테스트 클라이언트가 수행한다. 브라우저 UI가 HTTPS를 검증했다고 표시하지 않는다. OS 신뢰 저장소와 전역 프록시를 수정하지 않는다. 새로운 인증서나 키를 외부에서 발급받을 필요가 없다.

## 검증 (2026-11-14)

- Node 테스트 35건 통과. 실제 로컬 HTTPS 연결의 정상 인증서 허용과 대체 인증서 거부 검사 포함.
- Python 테스트 8건 통과.
- Expo web 빌드 성공.
- 실제 mitmdump regular 프록시와 실제 Node HTTP/HTTPS 리스너로 4조건 비교 확인:
  - HTTP 정상: B 주소 수신
  - HTTP 프록시: C 주소 수신
  - HTTPS 정상: TLSv1.3, B 주소 수신
  - HTTPS 프록시: UNABLE_TO_VERIFY_LEAF_SIGNATURE, 인증서 검증 실패
- 실제 server/index.mjs의 관리자 작업 API와 결과 기록까지 같은 프록시로 확인했다. 이 API 검증의 Bitcoin 어댑터는 모의 어댑터이며 실제 코인 거래는 수행하지 않았다.
- Windows PowerShell 실행 스크립트와 사용자 브라우저의 클릭 시연은 이 제작 환경에서 실행하지 않았다. 스크립트 적용 후 사용자 노트북에서 별도 확인할 수 있다.

## 관찰 가능한 것

프록시는 HTTP 본문의 수신 주소와 금액을 읽고 수신자를 바꿀 수 있다. HTTPS 정상 대조는 서버 인증서가 유효하게 신뢰되는지 보여주고, HTTPS 프록시 시도는 클라이언트가 신뢰하지 않는 인증서를 거부하는지 보여준다.

실제 probe는 거래를 생성·서명·전파하지 않으므로 B/C 잔액은 변하지 않는다. 비트코인 거래 결과 비교는 기존 1·2·5번에서 수행하며 통신 계층 보호와 함께 해석한다.

## 자료

- https://docs.mitmproxy.org/stable/concepts/certificates/
- https://docs.mitmproxy.org/stable/concepts/options/
- https://nodejs.org/api/https.html
- https://nodejs.org/api/tls.html
