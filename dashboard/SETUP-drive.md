# 구글드라이브 연동 셋업 (운영사무국 개인 Gmail · OAuth 방식)

증빙 PDF는 운영사무국 드라이브에 「**연도 > 팀 > 항목 > (월)**」 폴더로 자동 저장됩니다.
개인 Gmail은 서비스계정이 저장용량 0이라 실패하므로, **운영사무국 계정이 앱에 권한을 부여하는 OAuth 방식**으로 붙입니다.
(한 번만 설정하면 이후 자동)

---

## STEP 1 — Google Cloud 프로젝트 + Drive API
1. https://console.cloud.google.com **운영사무국 계정으로 로그인**
2. 상단 프로젝트 선택 → **새 프로젝트** (이름: `ktp-settlement`) 생성
3. 좌측 검색창에 **"Google Drive API"** → 열고 **사용 설정(Enable)**

## STEP 2 — OAuth 동의 화면
1. 좌측 **API 및 서비스 → OAuth 동의 화면**
2. User Type: **외부(External)** → 만들기
3. 앱 이름(`KTP 국내유입지원금`), 지원 이메일 = 운영사무국 이메일 입력, 저장
4. **테스트 사용자(Test users)** 단계에서 **운영사무국 이메일을 추가** (중요 — 안 넣으면 인증 거부)
5. 저장 (게시 상태는 "테스트"로 둬도 됩니다)

## STEP 3 — OAuth 클라이언트 ID
1. **API 및 서비스 → 사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID**
2. 애플리케이션 유형: **데스크톱 앱**
3. 생성 후 나오는 **클라이언트 ID**와 **클라이언트 보안 비밀(secret)** 복사
4. 프로젝트 `.env`에 입력:
   ```
   GOOGLE_CLIENT_ID=...
   GOOGLE_CLIENT_SECRET=...
   ```

## STEP 4 — 리프레시 토큰 발급 (스크립트 실행)
```bash
npm install          # 아직 안 했으면
npm run gdrive-auth
```
1. 터미널에 뜨는 **URL을 브라우저에서 열기** → 운영사무국 계정 선택 → 권한 허용
   (⚠️ "확인되지 않은 앱" 경고가 나오면 **고급 → 이동** 눌러 진행 — 본인 앱이라 안전)
2. 완료되면 터미널에 `GOOGLE_REFRESH_TOKEN=...` 가 출력됩니다 → `.env`에 붙여넣기

## STEP 5 — 저장 폴더 (자동 생성)
폴더를 미리 만들 필요 없습니다. 앱이 인증한 계정의 **내 드라이브**에 루트 폴더
(기본 이름 `KTP_정착지원비_증빙`)를 직접 만들고, 그 아래에
「연도 > 팀 > 항목 > (월)」 하위폴더를 자동 생성합니다.
- 루트 폴더 이름을 바꾸려면 `.env`에 `GDRIVE_ROOT_FOLDER_NAME=원하는이름` 추가 (선택)
- ⚠️ 앱은 `drive.file` 스코프(앱이 만든 파일만 접근)를 쓰므로, **수동으로 만든 폴더 ID는 지정할 수 없습니다** — 구버전의 `GDRIVE_ROOT_FOLDER_ID`는 더 이상 사용하지 않습니다.

---

## 최종 .env (구글드라이브 부분)
```
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
GOOGLE_REFRESH_TOKEN=...
# GDRIVE_ROOT_FOLDER_NAME=KTP_정착지원비_증빙   # (선택) 루트 폴더 이름 변경 시
```
> 이 값들은 모두 비밀입니다. `.env`는 git에 안 올라갑니다. Vercel 배포 시에는 프로젝트 환경변수에 동일하게 넣습니다.
