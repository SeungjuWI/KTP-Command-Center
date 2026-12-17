-- ============================================================
-- 자료실 공지(library_notices) — 사무국이 자료실 오른쪽에 쓰는 공지.
--   · 팀 자료실 오른쪽 레일에 그대로 뜬다 (서식이 바뀌었다 · 이 양식으로 내달라 같은 안내).
--   · 상단 고정(pinned)이 먼저, 그다음 최신순.
--   · active 를 끄면 팀에게 안 보이고 사무국 화면에는 남는다.
--   · 이 SQL 을 돌리기 전에도 자료실은 그대로 열린다 (팀에게는 공지 없이 보인다).
-- 질의응답 공지(qna_notices) · 전역 공지(app_settings.announcement)와는 별개다.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema-library.sql
-- ============================================================

create table if not exists library_notices (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  body       text not null default '',
  pinned     boolean not null default false,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- anon 직접 접근 차단 — 서버(secret 키)만 읽고 쓴다
alter table library_notices enable row level security;
