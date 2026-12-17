-- ============================================================
-- 사업비 변경 묶음 (변경신청서 + 사업계획서 + 사업비 편성내역)
--   팀이 사업비를 바꾸려면 변경신청서를 시작하고, 그 안에서 사업계획서와 편성내역을 고친다.
--   고치는 동안의 내용은 공식본(team_plan_docs · team_budgets)이 아니라 이 신청서의
--   초안 칸에 쌓인다. 사무국이 최종 승인하면 그때 초안이 공식본이 된다.
--     doc_draft    : 고치는 중인 사업계획서  { info, sections }
--     budget_draft : 고치는 중인 사업비 편성내역 { leader, writtenAt, rows }
--     doc_before / budget_before : 승인 직전 공식본 (무엇이 바뀌었는지 이력으로 남긴다)
--   초안이 비어 있으면 그 문서는 이번 변경에서 손대지 않은 것이다.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

alter table team_plan_changes add column if not exists doc_draft     jsonb;
alter table team_plan_changes add column if not exists budget_draft  jsonb;
alter table team_plan_changes add column if not exists doc_before    jsonb;
alter table team_plan_changes add column if not exists budget_before jsonb;
