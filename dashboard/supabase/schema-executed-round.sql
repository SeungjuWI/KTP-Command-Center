-- ============================================================
-- 집행액을 한 달 안에서도 1차·2차로 나눠 적는다 (team_executed_amounts 에 round 추가)
--   한 칸 = 팀 × 항목 × 달('YYYY-MM') × 차수(1·2).
--   대시보드에서 N월을 고르면 기본은 "N월 전체"(1차 + 2차, 보기만),
--   N월 1차 · N월 2차를 고르면 그 차수 금액을 적는다.
--
--   이미 적혀 있던 달 금액은 1차로 옮긴다 (round 기본값 1). N월 전체 합계는 그대로다.
--   월 미지정('') 금액도 round = 1 로 남는다 — "전체" 합계에만 들어간다.
--
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema-executed.sql → schema-executed-month.sql
-- ============================================================

alter table team_executed_amounts add column if not exists round smallint not null default 1;

alter table team_executed_amounts drop constraint if exists team_executed_amounts_round_chk;
alter table team_executed_amounts add constraint team_executed_amounts_round_chk
  check (round in (1, 2));

alter table team_executed_amounts drop constraint if exists team_executed_amounts_pkey;
alter table team_executed_amounts add primary key (team_id, category_id, month, round);
