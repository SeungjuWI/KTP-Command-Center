# 셋업 가이드 (Supabase + Vercel · 관리자/팀 도메인 분리)

## 아키텍처

```
                 ┌────────────────────┐
   submit.도메인 │  팀 제출 앱 (공개)  │  팀 선택 + PIN + 모달 → 증빙 제출만
                 └─────────┬──────────┘
                           │  (서버리스 API, service_role)
                 ┌─────────▼──────────┐
                 │   Supabase          │  Postgres(teams, submissions)
                 │   + Storage(evidence)│  + 파일(PDF)
                 └─────────▲──────────┘
                           │  (서버리스 API, service_role)
    admin.도메인 │  관리자 앱 (비공개)  │  로그인 → 대시보드 · 매트릭스 · 아카이브
                 └────────────────────┘
```

- **두 앱은 같은 코드베이스**에서 `APP_MODE` 환경변수로 분기 → **Vercel 프로젝트 2개**로 배포하면 도메인이 갈립니다.
  - 팀 앱 프로젝트: `APP_MODE=team`
  - 관리자 앱 프로젝트: `APP_MODE=admin`
- 두 프로젝트 모두 **같은 Supabase 키**를 환경변수로 사용.

---

## STEP 1 — Supabase 프로젝트 만들기 (회원님이 진행)

1. https://supabase.com 로그인 → **New project** (Region: `Northeast Asia (Seoul)` 권장, 무료 플랜 OK)
2. 프로젝트 생성 후 **SQL Editor** → 새 쿼리 → `supabase/schema.sql` 내용 붙여넣고 **RUN**
   - `teams`(20팀 시드) · `submissions` 테이블, RLS, `evidence` 버킷이 생성됩니다.
3. **Project Settings → API** 에서 아래 3개 값 복사:
   - **Project URL** (예: `https://xxxx.supabase.co`)
   - **anon public key**
   - **service_role key** ⚠️ (비밀 — 서버에서만 사용)

## STEP 2 — 관리자 로그인 계정 (Supabase Auth)

1. Supabase **Authentication → Users → Add user**
2. 운영사무국 이메일 + 비밀번호로 관리자 1명 생성
   (이 계정으로 관리자 앱에 로그인합니다)

## STEP 3 — 저에게 전달 / .env 설정

아래 값을 알려주시면 두 앱을 Supabase에 연결하겠습니다.
(또는 직접 프로젝트 루트 `.env`에 넣으셔도 됩니다.)

```
SUPABASE_URL=https://xxxx.supabase.co
SUPABASE_ANON_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...          # 비밀
ADMIN_EMAILS=office@ktp.example.com    # 관리자 허용 이메일(쉼표로 여러 개)
SESSION_SECRET=아무-긴-랜덤-문자열
```

> ⚠️ `service_role` 키는 절대 프론트엔드/깃에 올리지 마세요. 서버(서버리스 함수)에서만 씁니다. `.env`는 이미 `.gitignore`에 있습니다.

## STEP 4 — Vercel 배포 (키 연결 후)

1. GitHub에 이 저장소 push
2. Vercel에서 **프로젝트 2개** 생성(같은 repo):
   - `ktp-submit` → 환경변수 `APP_MODE=team` + Supabase 키 → 팀 도메인 연결
   - `ktp-admin` → 환경변수 `APP_MODE=admin` + Supabase 키 → 관리자 도메인 연결
3. 각 프로젝트에 커스텀 도메인(예: `submit.…`, `admin.…`) 지정

---

지금 필요한 건 **STEP 1~3** 뿐입니다. 키를 받는 즉시 팀 앱/관리자 앱을 붙여 실제로 동작시킵니다.
