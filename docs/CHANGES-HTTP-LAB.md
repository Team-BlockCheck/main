# HTTP 비교 실습 수정 내역

기준: 제공받은 팀의 Bitcoin Core·Node.js·PSBT·React Native Web 프로젝트. 원격 저장소 최신 main과 자동 병합하지 않은 작업 스냅샷이다.

| 파일 | 변경 목적 |
|---|---|
| attack.py | A send 요청의 수신 주소만 C로 변경. observe/attack 분리 및 전후 주소 기록 |
| start-mitm.ps1 | 프록시 실행, C 주소 조회, 로컬 캡처 저장. listen 18080, 관리 화면 8081 |
| start-http-lab.ps1 | protected/vulnerable 서버 모드 및 18080 Origin 지정 |
| server/send-policy.mjs | 의도/PSBT 검사 비교 기록. protected 차단, vulnerable 비교. 해석 오류는 양쪽 중단 |
| server/intent.mjs | PSBT v0/v2 정규화, 출력 주소·금액 검증, 오류 종류 구분 |
| server/index.mjs | 검사·PSBT 출력·잔액·실제 거래 결과 이벤트. 모드 제한 |
| app/App.js | 모드와 결과 요약, 형식 오류와 불일치 구분, 닫기 시 null 보호 |
| lab.ps1 / server/bitcoin.mjs | A RPC 기본값 19743 일치 |
| configure-port.ps1 | 기존 A 설정값을 찾아 변경. 테스트용 RPC 포트는 보존 |
| server/show-address.mjs | 고정 라벨의 수신 주소 조회 |
| server/integration.mjs | 주소와 의도 ID 기반 API에 맞춘 기존 통합 테스트 조정 |
| 테스트 파일 | 모드·권한·PSBT v0/v2·해석 오류 및 프록시 변조 범위 검증 |
| 문서 / .gitignore | 재현 절차, 증거 범위, 업로드 제외 항목 정리 |

## 오류와 조치

1. PSBT v2에는 tx.vout이 없어 v0 전용 검사에서 실패했다. 실제 outputs[].amount/script를 검사하도록 수정했다.
2. 형식 오류를 주소 불일치로 표시하던 문제를 수정했다.
3. 상세 창을 닫으면 detail이 null이 되는데 record.kind를 읽던 문제를 null 보호 조건으로 수정했다.
4. 8080 점유(TNSLSNR)는 프로세스 종료 대신 프록시 18080과 서버 Origin 동시 변경으로 우회했다.
5. 빌드 결과가 없으면 서버는 화면 대신 오류 JSON을 응답한다. 빌드 성공 후 웹 화면이 복구됐다. 최초 빌드 실패의 정확한 원인은 상세 로그가 없어 확정하지 않는다.

## 검증의 구분

Node 20건 및 Python 6건은 제작 환경에서 확인한 자동 테스트다. Node API 테스트는 모의 RPC를 사용한다. 실제 Windows에서의 사용자 관찰 결과는 HTTP-LAB-RESULTS.md에 따로 기록했다. 모든 기존 공격 시나리오나 HTTPS·ARP 기능의 검증 완료를 뜻하지 않는다.
