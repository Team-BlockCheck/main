# leehc 통합 이력

기존 기능과 세 기여자의 커밋 이력을 유지하기 위해 다음 순서로 병합했다. 원본 커밋을 재작성하거나 squash하지 않았다.

| 순서 | 원본 | 작성자 | 보존한 커밋 |
|---|---|---|---|
| 1 | Team-BlockCheck/temp의 main | leehc228 및 기존 기여자 | ad13526과 그 이전 이력 전체 |
| 2 | eatpomim/bitcoin-mitm-security-lab의 로컬 main | eatpomim | 121aae2, bc98638 |
| 3 | Team-BlockCheck/temp의 http-mitm | lhn12133 | 08d6513, 2ee1bc8, c6867e5 |

팀원의 프로젝트는 별도 저장소에서 시작했으므로 독립된 Git 이력을 병합 커밋으로 연결했다. 이후 http-mitm의 세 커밋도 병합하여 작성자와 원본 커밋 해시를 보존했다.

http-mitm 브랜치에는 확장된 실행 코드가 `blockcheck-github-upload.zip` 안에만 들어 있었다. 이 통합본에서는 ZIP 안의 프로젝트를 루트 소스에 반영하여 브랜치를 받은 뒤 바로 빌드할 수 있도록 했다. 원본 ZIP은 기존 커밋과 함께 보존한다.

## 실행 환경

- 기본 실행 방법과 비교 모드는 루트 README.md를 따른다.
- 기존 로컬 지갑, 접속 키, 블록 데이터는 통합 대상에 포함하지 않았다.
- A의 RPC 기본 포트는 확장본과 동일한 19743이다. 기존 A 설정이 19443이면 노드를 정상 종료한 뒤 `configure-port.ps1 -PortA 19743`을 실행하고 다시 시작한다.
- 원본 ZIP의 HTTPS 및 서명 후 출력 변조 미구현 범위는 그대로다. 이번 통합은 해당 기능을 새로 구현한 작업이 아니다.
