-- ============================================================
-- 사업비 계획서 확정(잠금) + 수정 권한 승인
--   팀원 명단(roster_locked)과 같은 방식이다.
--   사무국이 [계획서 확정]을 누르면 팀은 사유를 적어 승인을 받아야 고칠 수 있고,
--   승인은 1회용이라 한 번 저장하면 다시 잠긴다.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema.sql (teams), schema-budget.sql, schema-teammembers-v2.sql
-- ============================================================

-- ---- 1) 계획서 잠금 ----
-- false 인 동안은 팀이 자유롭게 적는다(최초 작성).
-- 사무국이 [계획서 확정]을 누르면 true 가 되고, 그때부터 승인 절차가 걸린다.
alter table teams add column if not exists budget_locked    boolean not null default false;
alter table teams add column if not exists budget_locked_at timestamptz;

-- ---- 2) 승인 요청에 'budget' 종류를 더한다 ----
-- 팀원 명단과 같은 표를 쓴다. 사무국이 승인 대기 목록을 두 곳에서 보지 않게 하려는 것이다.
-- 계획서는 문서 하나라 대상(member_id)이 없다 — 팀당 한 건이면 충분하다.
alter table team_member_requests drop constraint if exists team_member_requests_kind_check;
alter table team_member_requests
  add constraint team_member_requests_kind_check
  check (kind in ('add', 'update', 'delete', 'budget'));
