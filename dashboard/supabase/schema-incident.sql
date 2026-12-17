-- ============================================================
-- 보안: 사고 대응(incident response)
--   security_settings.sessions_valid_after 보다 이전에 발급된
--   관리자 쿠키를 모두 무효화 → "전체 강제 로그아웃" 구현.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

create table if not exists security_settings (
  id                    int primary key default 1,
  sessions_valid_after  timestamptz default now(),  -- 이 시각 이전 발급 세션은 무효
  updated_at            timestamptz default now(),
  constraint security_settings_singleton check (id = 1)
);
insert into security_settings (id) values (1) on conflict (id) do nothing;

-- RLS: anon 직접 접근 차단(서버 secret 키만 접근)
alter table security_settings enable row level security;
