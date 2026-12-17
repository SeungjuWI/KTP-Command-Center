-- ============================================================
-- 전역 공지(announcement) — 팀 제출 폼 상단에 흐르는 배너로 표시.
--   제출기한 안내 등 모든 항목 공통 공지. 항목별 안내는 categories.notice 사용.
--   app_settings 는 단일 행(id=1) 설정 테이블.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

create table if not exists app_settings (
  id int primary key default 1,
  announcement text,
  announcement_on boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint app_settings_singleton check (id = 1)
);

insert into app_settings (id) values (1) on conflict (id) do nothing;
