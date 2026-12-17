<div align="center">

# 🎯 KTP SETTLEMENT

**K-TECH PIONEERS 국내유입지원금 증빙 제출 · 사업비 관리 워크스페이스**

선정팀은 전용 링크로 증빙을 내고, 운영사무국은 한 화면에서 검토 · 승인 · 정산까지 이어 가는 미니 ERP

<br />

<img src="https://skillicons.dev/icons?i=js,html,css,nodejs,express,supabase,vercel" />
<img src="https://img.shields.io/badge/Google%20Drive%20API-4285F4?style=for-the-badge&logo=googledrive&logoColor=white" height="48" />

</div>

<br />

## 📌 무엇을 해결하나

| 이전 | 지금 |
|---|---|
| 증빙을 이메일 · 메신저로 받아 사람이 폴더에 옮겨 정리 | 팀 전용 링크로 제출하면 **규칙에 맞는 파일명으로 드라이브에 자동 정리** |
| 누가 무엇을 냈는지 표로 따로 관리 | **대시보드 매트릭스**에서 팀 × 항목 제출 현황과 집행액을 한눈에 |
| 사업계획서 · 사업비 편성내역을 파일로 주고받으며 수정 | **마이페이지에서 PDF를 불러와 바로 고치고**, 원본 서식 그대로 인쇄 |
| 같은 문의가 반복 | **질의응답 게시판**과 자료실로 한 번 답한 것을 모두가 본다 |

<br />

## ✨ 주요 기능

### 🧑‍🚀 선정팀 워크스페이스

<details open>
<summary><b>증빙 제출</b></summary>

- **로그인 없는 전용 링크** — 링크가 곧 팀을 식별해 다른 팀으로 잘못 내는 일이 없다
- **항목별 맞춤 폼** — 대상자별 카드, 대상 월 선택, 금액 **한도 자동 검증**
- **필수 증빙 체크리스트** — 자료를 다 올려야 제출 버튼이 켜지고, 여러 PDF는 **하나로 합쳐** 저장
- **마감 D-day 배지** · **자동 임시저장** · **자료 교체**(합본에서 틀린 자료만 바꿔 다시 제출)
- **제출 기한** — 마감이 지나면 닫히고, 보완 요청을 받은 항목만 계속 열려 고쳐 낼 수 있다
</details>

<details>
<summary><b>내 제출 현황</b></summary>

- 항목별 완료 상태와 진행률, 보완 사유 확인
- 제출 내역 **페이지네이션**(20건씩)
</details>

<details>
<summary><b>마이페이지</b></summary>

- **사업계획서** — PDF를 올리면 본문과 [별첨] 사업비 편성 기준이 칸에 채워지고, 이후엔 화면에서 바로 수정 · **원본 Word 양식 그대로 인쇄/PDF 저장**
- **사업비 편성내역 관리** — 원본 엑셀 서식을 옮긴 표, 소계 · 비율 · 편성 한도 자동 점검
- **사업계획 변경신청** — 작성 · 제출 → 사무국 승인/보완요청
- **참여 인력** — 팀원 명단과 변경 이력
</details>

<details>
<summary><b>자료실 · 질의응답</b></summary>

- 사무국이 올린 서식을 묶음별로 내려받기 (전체 받기 · 검색)
- **익명 닉네임 게시판** — 비슷한 질문 미리보기, 고정 질문, 팀 간 답변, 사무국 **공식답변**, 진행 상태
</details>

### 🛠️ 운영사무국

<details open>
<summary><b>현황 · 검토</b></summary>

- **대시보드 매트릭스** — 연도별 팀 × 항목 제출 현황, 달 · 차수별 집행액 입력과 누적 합계
- **증빙 아카이브** — 항목 폴더 탭, 검색 · 팀 · 월 · 상태 필터, 정산용 CSV
- **보완 요청 루프** — 사유 작성 → 팀 화면 노출 → 재제출 시 이전 건 자동 숨김
- **새 제출 알림** — 상단 알림과 요약 메일
</details>

<details>
<summary><b>설정</b></summary>

- **폼 빌더** — 제출 항목 · 입력 필드 · 체크리스트 · 안내 문구를 직접 만들고, 항목을 **활성화/비활성화**
- **제출 기간 · 팀별 제출 권한** — 마감 후 자동 잠금, 팀마다 `자동 / 열기 / 잠그기`
- **인당 · 조건부 한도** — 1인 한도 × 인원수로 팀 한도 자동 계산, 체크 여부에 따라 한도 분기
- **전역 공지** — 팀 화면 오른쪽 운영 공지 카드
- **선정팀 관리** — 연도 코호트별 팀, 전용 링크 재발급
- **자료실 · 질의응답 운영** — 서식 업로드와 공개 설정, 카테고리 · 공지 관리
</details>

### 🔐 보안

- 관리자 인증과 서명된 세션, 허용된 계정만 접속
- **감사 로그** — 로그인 · 파일 열람 · 삭제 · 내보내기 · 상태 변경 · 권한 변경 기록
- **사고 대응** — 비밀번호 변경, 모든 기기 강제 로그아웃, 이상 로그인 알림
- 팀 자료는 공개 URL 없이 서버를 거쳐서만 내려간다

<br />

## 🏗️ 구조

```
 선정팀 (/t/:token)                         운영사무국 (/admin)
   증빙 제출 · 마이페이지 · 질의응답            대시보드 · 아카이브 · 설정
          │                                         │
          └──────────────►  Node.js · Express  ◄────┘
                                  │
          ┌───────────────────────┼────────────────────────┐
          ▼                       ▼                        ▼
   Google Drive              Supabase DB              Supabase Storage
   팀 > 항목 폴더에          제출 장부 · 계획서 ·     질의응답 이미지 ·
   규칙 파일명으로 저장       편성내역 · 게시판        자료실 서식
```

- 큰 증빙은 브라우저가 임시 저장소로 직접 올리고 서버가 드라이브로 옮긴다 (서버리스 요청 크기 제한 우회)
- 사업계획서 PDF는 **브라우저 안에서** 읽어 칸만 채운다 — 파일 자체는 서버로 보내지 않는다

<br />

## 🚀 실행

```bash
npm install
cp .env.example .env      # DB · 드라이브 · 관리자 계정 설정
npm start                 # http://localhost:4000
npm test                  # 단위 · 통합 테스트
```

DB 없이 화면만 볼 때는 mock 모드로 띄운다. 외부 저장소 키는 반드시 비운다.

```bash
DEV_AUTH_BYPASS=1 DEV_MOCK_DB=1 npm start
```

상세 셋업: [`SETUP.md`](./SETUP.md) · [`SETUP-drive.md`](./SETUP-drive.md)

<br />

## 🗄️ DB 마이그레이션

`supabase/` 의 SQL을 Supabase SQL Editor에서 실행한다.

> [!WARNING]
> **`schema.sql` 은 최초 설치용이다.** 운영 중에 다시 실행하면 제출 장부가 사라질 수 있다
> (기록이 있으면 스스로 멈추도록 막아 두었다). 나머지 `schema-*.sql` 은 재실행해도 안전하다.

<details>
<summary>파일 목록</summary>

| 파일 | 내용 |
|---|---|
| `schema.sql` | 기본 스키마 (teams · submissions) |
| `schema-formbuilder.sql` | 폼 빌더 (항목 · 필드) |
| `schema-visibility.sql` | 항목 노출 · 제출 기간 |
| `schema-submit-access.sql` | 팀별 제출 권한 (마감 후 열기 · 잠그기) |
| `schema-notice.sql` · `schema-announcement.sql` | 항목별 안내 문구 · 전역 공지 |
| `schema-checklist.sql` · `schema-checklist-reuse.sql` | 필수 증빙 체크리스트 · 이전 제출본 불러오기 |
| `schema-fixreason.sql` · `schema-supersede.sql` | 보완 요청 사유 · 재제출 시 이전 건 숨김 |
| `schema-perperson-limit.sql` | 인당 · 조건부 한도 |
| `schema-executed*.sql` | 집행액 (달 · 차수별) |
| `schema-audit.sql` · `schema-incident.sql` | 감사 로그 · 사고 대응 |
| `schema-teammembers*.sql` · `schema-member-benefits.sql` | 참여 인력 명단 · 변경 알림 · 수혜 항목 |
| `schema-budget.sql` · `schema-budget-lock.sql` | 사업비 편성내역 · 확정 잠금 |
| `schema-plan-doc.sql` | 사업계획서 |
| `schema-plan-change.sql` | 사업계획 변경신청 |
| `schema-library.sql` · `schema-library-notice.sql` | 자료실 (비공개 버킷 포함) · 자료실 공지 |
| `schema-qna.sql` · `schema-qna-status.sql` | 질의응답 (공개 이미지 버킷 포함) · 진행 상태 |
| `migrate-budget-people.sql` | 대상자별 내역 도입 후 **한 번만** 실행 |

</details>

> [!NOTE]
> `schema-qna.sql` · `schema-library.sql` 은 스토리지 버킷도 함께 만든다. 버킷 없이 배포하면
> 질의응답 이미지는 서버 로컬로 폴백되고, 자료실 업로드는 거부된다.
