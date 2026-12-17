-- ============================================================
-- 팀 프로필(마이페이지) — 팀원 명단 + 변경 알림
--   team_members        : 팀이 직접 관리하는 팀원 명단 (이름·연락처·직책·4대보험·업무범위)
--   team_member_events  : 팀이 명단을 바꾸면 남는 기록. 관리자 [팀 관리] 빨간불의 근거.
--                         seen_at 이 비어 있는 행 = 관리자가 아직 못 본 변경.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

create table if not exists team_members (
  id         uuid primary key default gen_random_uuid(),
  team_id    text not null references teams(id) on delete cascade,
  name       text not null default '',
  contact    text not null default '',        -- 연락처
  job_title  text not null default '',        -- 직책
  -- 4대보험 가입여부. 아직 안 고른 상태를 'unknown' 으로 구분한다
  insured    text not null default 'unknown' check (insured in ('yes', 'no', 'unknown')),
  work_scope text not null default '',        -- 직무 · 업무 범위 (어떤 역할을 하는지)
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_team_members_team on team_members (team_id, sort_order);

create table if not exists team_member_events (
  id          uuid primary key default gen_random_uuid(),
  team_id     text not null references teams(id) on delete cascade,
  team_name   text not null default '',       -- 팀명을 함께 남겨 목록을 조인 없이 그린다
  action      text not null check (action in ('add', 'update', 'delete')),
  member_name text not null default '',
  detail      text not null default '',       -- "직책 · 4대보험" 처럼 무엇이 바뀌었는지
  seen_at     timestamptz,                    -- 관리자가 [팀 관리]를 열어 확인한 시각
  created_at  timestamptz not null default now()
);
create index if not exists idx_tm_events_unseen on team_member_events (seen_at, created_at desc);
