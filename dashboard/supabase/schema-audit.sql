-- ============================================================
-- 보안: 감사 로그(audit_log) — 관리자 행위 기록 + 로그인 실패 추적(레이트리밋)
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

create table if not exists audit_log (
  id      uuid primary key default gen_random_uuid(),
  at      timestamptz default now(),
  actor   text,                 -- 관리자 이메일 (로그인 실패 시 시도한 이메일 / 없으면 anonymous)
  action  text not null,        -- login_success | login_fail | login_blocked | export_csv
                                --  | update_status | delete_submission | delete_team
                                --  | regenerate_link | delete_category
  target  text,                 -- 대상 식별자(제출 id, 팀 id 등)
  ip      text,                 -- 요청 IP (x-forwarded-for 첫 값)
  meta    jsonb default '{}'::jsonb,
  created_at timestamptz default now()
);

-- 조회/집계 인덱스
create index if not exists idx_audit_at         on audit_log (at desc);
create index if not exists idx_audit_action_at  on audit_log (action, at desc);
create index if not exists idx_audit_actor       on audit_log (actor);
create index if not exists idx_audit_ip          on audit_log (ip);

-- RLS: anon 직접 접근 차단(서버 secret 키만 접근)
alter table audit_log enable row level security;
