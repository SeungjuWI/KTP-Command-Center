-- ============================================================
-- 집행액을 달마다 따로 적는다 (team_executed_amounts 에 month 추가)
--   한 칸 = 팀 × 항목 × 달('YYYY-MM').
--   대시보드에서 달을 고르면 그 달 집행액만, 전체면 모든 달의 합을 보여준다.
--
--   이미 적혀 있던 누적액은 어느 달 것인지 알 수 없어 month = '' (월 미지정) 으로 남긴다.
--   월 미지정 금액은 "전체" 합계에만 들어가고, 달별 화면에는 나오지 않는다. (행은 지우지 않는다)
--
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema-executed.sql
-- ============================================================

alter table team_executed_amounts add column if not exists month text not null default '';

alter table team_executed_amounts drop constraint if exists team_executed_amounts_pkey;
alter table team_executed_amounts add primary key (team_id, category_id, month);

-- '' 또는 'YYYY-MM' 만
alter table team_executed_amounts drop constraint if exists team_executed_amounts_month_chk;
alter table team_executed_amounts add constraint team_executed_amounts_month_chk
  check (month = '' or month ~ '^\d{4}-(0[1-9]|1[0-2])$');
