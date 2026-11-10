# GitHub 업로드 안내

이 문서는 http-mitm의 ZIP에 포함된 원본 업로드 안내를 보존한 참고 자료다. 현재 통합 브랜치는 `leehc`이며 아래의 원본 브랜치 생성과 ZIP 재업로드 절차를 다시 수행할 필요는 없다. 실행은 [README.md](README.md), 커밋 통합 과정은 [통합 이력](docs/INTEGRATION-HISTORY.md)을 따른다.

원본 안내의 브랜치: `haneul/http-mitm-lab`

커밋 예시: `feat: add HTTP tampering comparison lab and fix result dialog`

이 폴더에는 업로드할 소스와 문서만 들어 있다. 접속 키·지갑·실행 로그·설치 의존성·빌드 결과는 포함하지 않는다. 기존 실행 중인 프로젝트 폴더를 삭제하거나 이 폴더로 교체할 필요는 없다.

## 방법 A — GitHub 웹에서 한 번에 업로드

1. ZIP을 별도 폴더에 압축 해제한다.
2. `Team-BlockCheck/temp`의 `New branch`에서 `haneul/http-mitm-lab`을 만든다. 기준은 통합하려는 최신 팀 브랜치로 선택한다. 팀 기준이 main이면 main을 사용한다.
3. Code 화면에서 **선택된 브랜치가 haneul/http-mitm-lab인지** 확인한다.
4. `Add file` → `Upload files`를 선택한다.
5. 압축을 푼 `blockcheck-github-upload` 폴더 **안쪽의 모든 파일과 폴더**를 드래그한다. ZIP 자체나 상위 폴더 하나를 올리지 않는다. 루트에 README.md, app/, server/ 등이 놓여야 한다. `.gitignore`도 포함한다.
6. 업로드 목록을 확인한다. 이 묶음은 100개 미만 파일이므로 웹 한 번 업로드 범위에 들어간다.
7. 위 커밋 메시지를 넣고 **자신의 브랜치에 커밋**한다. main에 직접 커밋하는 선택을 하지 않는다.
8. 브랜치에서 폴더 구조와 코드가 보이는지 확인한 후 `Compare & pull request`를 연다. PR 생성만으로 main에 합쳐지지 않는다.
9. PR의 `Files changed`에서 팀원 코드와 의도하지 않은 차이가 있는지 확인하고 검토를 요청한다. 지금은 Merge하지 않는다.

웹 업로드는 `.gitignore`에 적힌 파일을 자동으로 제외하는 방식이 아니다. 실행 중인 원래 폴더 전체 대신 이 정리된 묶음을 사용한다.

## 방법 B — Git으로 업로드

Git 설치 및 저장소 쓰기 권한이 필요하다. ZIP에서 실행하던 폴더에는 `.git`이 없을 수 있으므로 별도 clone을 사용한다. 아래는 웹에서 해당 브랜치를 이미 만든 경우의 순서다.

```powershell
cd "$env:USERPROFILE\Downloads"
git clone https://github.com/Team-BlockCheck/temp.git blockcheck-upload
git -C .\blockcheck-upload switch haneul/http-mitm-lab
```

브랜치를 아직 만들지 않았다면 clone 후 `git -C .\blockcheck-upload switch -c haneul/http-mitm-lab`로 만든다. 같은 이름의 기존 폴더가 있으면 새 폴더 이름을 사용한다.

압축을 푼 정리본 **안쪽 내용**을 `blockcheck-upload` 안으로 복사한다. 기존 clone의 `.git` 폴더는 그대로 둔다. 실행 중인 lab-data나 .local을 복사하지 않는다.

```powershell
cd "$env:USERPROFILE\Downloads\blockcheck-upload"
git branch --show-current
git status --short
git diff --stat
git diff
```

현재 브랜치가 `haneul/http-mitm-lab`인지와 수정 범위를 확인한다. 이 묶음에 없는 원격 파일은 삭제하지 않는다. 내용을 확인한 뒤 소스 경로만 명시적으로 추가한다.

```powershell
git add -- .gitignore README.md GITHUB-UPLOAD.md HTTP-LAB-GUIDE.md PSBT-SECURITY-GUIDE.md package.json app server tests docs/HTTP-LAB-RESULTS.md docs/CHANGES-HTTP-LAB.md attack.py configure-port.ps1 dashboard.ps1 lab.ps1 start-http-lab.ps1 start-mitm.ps1
git diff --cached --stat
git diff --cached --name-only
```

목록에 `.local`, `lab-data`, `node_modules`, `dist`, 접속 키, 캡처나 백업이 없는지 확인한 뒤 실행한다.

```powershell
git commit -m "feat: add HTTP tampering comparison lab and fix result dialog"
git push -u origin haneul/http-mitm-lab
```

그다음 GitHub에서 PR을 연다. 본인 이름·이메일 미설정이나 인증 오류가 나면 해당 오류를 확인하여 Git 설정 또는 GitHub 로그인을 완료한다.

## PR 제목과 본문 예시

제목: **HTTP 송금 요청 변조 비교 실습 및 결과 화면 오류 수정**

본문:

A → B 송금 요청의 수신 주소를 프록시에서 C로 변경하고, 서명 전 검증 적용 여부에 따른 결과를 비교할 수 있도록 구성했습니다. 기존 팀의 Bitcoin Core·PSBT·웹 환경에 관찰/변조 실행 스크립트, 서버 비교 모드, 결과 요약을 추가했습니다.

- protected: 원래 송금 의도와 HTTP 요청이 다르면 PSBT 생성 전에 차단
- vulnerable: 불일치 비교를 기록하되 차단하지 않아 결과 비교 가능
- PSBT v0/v2 출력 형식 지원 및 해석 불가 오류 구분
- 결과 상세 창 닫기 시 null 접근 오류 수정
- 프록시 18080, A RPC 19743 적용 및 실행·결과 문서 정리

검증: 모의 RPC를 사용하는 Node 테스트 20건, Python addon 모형 테스트 6건 통과. 사용자 Windows 환경에서 HTTP 요청 관찰, protected 차단, vulnerable A → C 송금 완료 표시, 웹 빌드 및 닫기 정상 동작을 확인했습니다. 실제 출력·TXID·확인 수·잔액 증감의 최종 증거는 상세 결과로 보완합니다.

HTTPS 인증서 비교와 ARP Spoofing은 이번 추가 작업 범위에 포함하지 않았습니다. main 반영 전 기존 팀 기능과 변경 범위를 함께 검토해주세요.
