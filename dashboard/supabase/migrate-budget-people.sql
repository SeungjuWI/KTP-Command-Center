-- ============================================================
-- 이미 저장된 계획서의 인건비 · 국내여비 금액을 대상자 한 줄로 옮긴다.
--
-- 인건비(보수 · 상용임금 · 일용임금)와 국내여비는 이제 대상자를 한 사람씩 적고,
-- 그 금액의 합이 그 줄의 정부출연금이 된다(public/budget.js). 그래서 예전에
-- 정부출연금 칸에 바로 적어둔 금액은 대상자 줄이 없으면 0으로 읽힌다.
--   → 팀이 화면을 열면 인건비 · 국내여비가 비어 보이고,
--     1번 총괄표와 2번 세부내역의 합이 어긋나 저장이 막힌다.
--
-- 그 금액을 "이름이 아직 없는 대상자 한 줄"로 옮겨둔다. 팀은 이름만 채우면 되고,
-- 총괄표와의 합은 그대로 맞는다.
--
-- 대상: rows.personnel · rows.travel 중
--       정부출연금이 0보다 크고, 대상자 줄이 아직 없는 것만.
-- (상용임금 · 일용임금은 이번에 새로 생긴 세목이라 예전 데이터가 없다)
--
-- 재실행 안전: 한 번 옮기면 대상자 줄이 생겨 다음부터는 걸리지 않는다.
--
-- Supabase → SQL Editor 에 붙여넣고 RUN. 배포 후에 한 번만 돌리면 된다.
-- 선행: schema-budget.sql
-- ============================================================

-- 옮기기 전에 무엇이 바뀔지 먼저 본다 (RUN 해서 목록을 확인하고 넘어가세요)
select b.team_id,
       t.name                                   as 팀명,
       (b.rows->'personnel'->>'gov')::numeric   as 인건비_보수,
       (b.rows->'travel'->>'gov')::numeric      as 국내여비
  from team_budgets b
  left join teams t on t.id = b.team_id
 where coalesce((b.rows->'personnel'->>'gov')::numeric, 0) > 0
    or coalesce((b.rows->'travel'->>'gov')::numeric, 0) > 0;

-- ---- 인건비(보수) ----
update team_budgets
   set rows = jsonb_set(
         rows,
         '{personnel,people}',
         jsonb_build_array(
           jsonb_build_object('name', '', 'amount', (rows->'personnel'->>'gov')::numeric)
         )
       )
 where jsonb_typeof(rows->'personnel') = 'object'
   and coalesce((rows->'personnel'->>'gov')::numeric, 0) > 0
   and coalesce(jsonb_typeof(rows->'personnel'->'people'), 'null') <> 'array';

-- ---- 국내여비 ----
update team_budgets
   set rows = jsonb_set(
         rows,
         '{travel,people}',
         jsonb_build_array(
           jsonb_build_object('name', '', 'amount', (rows->'travel'->>'gov')::numeric)
         )
       )
 where jsonb_typeof(rows->'travel') = 'object'
   and coalesce((rows->'travel'->>'gov')::numeric, 0) > 0
   and coalesce(jsonb_typeof(rows->'travel'->'people'), 'null') <> 'array';

-- 옮긴 뒤 확인 — 두 값이 같아야 한다
select b.team_id,
       t.name as 팀명,
       (b.rows->'personnel'->>'gov')::numeric as 인건비_예전값,
       (select sum((p->>'amount')::numeric)
          from jsonb_array_elements(b.rows->'personnel'->'people') p) as 인건비_대상자합,
       (b.rows->'travel'->>'gov')::numeric as 국내여비_예전값,
       (select sum((p->>'amount')::numeric)
          from jsonb_array_elements(b.rows->'travel'->'people') p) as 국내여비_대상자합
  from team_budgets b
  left join teams t on t.id = b.team_id
 where jsonb_typeof(b.rows->'personnel'->'people') = 'array'
    or jsonb_typeof(b.rows->'travel'->'people') = 'array';
