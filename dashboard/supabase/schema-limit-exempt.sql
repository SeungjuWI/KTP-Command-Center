-- ============================================================
-- 편성 한도 초과 승인 (2026-11 사무국 요청)
--   사업운영위원회에서 한도 초과(예: 일반(연구)용역비 증액)를 승인받은 팀은
--   사무국이 [사업비 관리 → 편성 한도 초과 승인] 카드에서 그 팀 스위치를 켠다.
--   켜진 팀만 최종 제출 때 확인 체크박스에 체크하고 그대로 낼 수 있다.
--   그렇게 낸 신청은 limit_override 로 표시해 사무국 검토 화면에 보인다.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema.sql (teams), schema-plan-change.sql (team_plan_changes)
-- ============================================================

alter table teams add column if not exists limit_exempt    boolean not null default false;
alter table teams add column if not exists limit_exempt_at timestamptz;

alter table team_plan_changes add column if not exists limit_override boolean not null default false;
