-- ============================================================
-- 팀원별 금전 수혜 항목
--   이 사람이 본 사업에서 무엇을 받는지 — 항공권 / 체류비 / 인건비(기술사업화지원금).
--   여러 개를 함께 받을 수 있어 배열로 둔다. 값은 public/team.js 의 BENEFITS 가 정본이다.
--
--   인건비를 받으면 4대보험 가입이 필수다. 그래서 benefits 에 'payroll' 이 있는 팀원은
--   insured = 'yes' 여야 하고, 이 규칙은 화면(모달)과 서버(저장 거부) 양쪽에서 막는다.
--   DB 제약으로 걸지 않는 이유: 이 스키마를 적용하기 전에 이미 저장된 행이 있으면
--   제약이 걸리는 순간 그 팀은 아무것도 저장하지 못하는 막다른 길에 갇힌다.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema-teammembers.sql, schema-teammembers-v2.sql
-- ============================================================

alter table team_members
  add column if not exists benefits jsonb not null default '[]'::jsonb;
