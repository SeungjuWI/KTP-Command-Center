-- ============================================================
-- 체크리스트 자료 옵션 — 반복 서류 자동 불러오기 · 선택 자료 · 여러 파일
--
--   팀들이 법인계좌사본·사업자등록증·해외 거주증명서를 항목마다 또 찾아 올리는 게
--   번거롭다고 했다. 자료에 "재사용 키" 를 달면 팀 화면이 그 팀이 전에 낸 합본에서
--   같은 키의 쪽만 떼어 자동으로 붙인다(새 저장소 없음 · data._docs 의 쪽 수를 쓴다).
--
--   자료 한 줄 모양 (categories.checklist[].items[])
--     { "label": "법인계좌사본", "hint": "…",
--       "required": true,          -- false 면 선택 자료 (매출전표·카드전표처럼)
--       "multiple": false,         -- true 면 한 자료에 PDF 여러 개
--       "reuse": "법인계좌사본",    -- 재사용 키 (없으면 자동 불러오기 안 함)
--       "reusePer": "team" }       -- team(팀 공통) | person(대상자별 · 같은 이름)
--   옵션이 없는 예전 자료는 필수 · 파일 1개 · 재사용 없음으로 읽힌다.
--   정본은 lib/categories.js 의 checkItemOf.
--
--   ⚠️ 컬럼 추가는 없다 — checklist(jsonb) 안의 값만 바꾼다. 이 파일을 돌리지 않아도
--      관리자 [항목 편집] 에서 자료마다 직접 켤 수 있다. 아래는 지금 운영 문구 기준의 기본값이다.
--
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema-checklist.sql
-- ============================================================

-- 자료명(label)이 맞는 줄에 옵션을 덧붙인다. 묶음·자료 순서는 그대로 둔다.
create or replace function pg_temp.tag_item(cat text, item_label text, opts jsonb) returns void as $$
  update categories c set checklist = (
    select jsonb_agg(
      jsonb_set(g, '{items}', coalesce((
        select jsonb_agg(case when it->>'label' = item_label then it || opts else it end order by ord)
        from jsonb_array_elements(g->'items') with ordinality as t(it, ord)
      ), '[]'::jsonb))
      order by gord)
    from jsonb_array_elements(c.checklist) with ordinality as s(g, gord)
  )
  where c.id = cat and jsonb_array_length(coalesce(c.checklist, '[]'::jsonb)) > 0;
$$ language sql;

-- 법인계좌사본 — 항공비 · 오피스 · AI툴 (팀 공통)
select pg_temp.tag_item('airfare', '법인계좌사본', '{"reuse":"법인계좌사본","reusePer":"team"}');
select pg_temp.tag_item('office',  '법인계좌사본', '{"reuse":"법인계좌사본","reusePer":"team"}');
select pg_temp.tag_item('aitool',  '법인계좌사본', '{"reuse":"법인계좌사본","reusePer":"team"}');

-- 해외 거주증명서 — 체류비 (지원자마다 다르다 → 같은 이름으로 낸 것만)
select pg_temp.tag_item('stay', '거주증명서', '{"reuse":"해외거주증명서","reusePer":"person"}');

-- 사업자등록증 — 오피스 · AI툴
--   지금 오피스 문구는 "신규 법인 사업자등록증 및 등기부등본" 한 줄이라 사업자등록증만 따로
--   떼어 쓸 수 없다. [항목 편집] 에서 "사업자등록증" 줄을 따로 만들고 재사용 키
--   "사업자등록증" 을 달아주세요 (AI툴에도 같은 키로 한 줄 추가).

-- 확인
select id, label,
  (select count(*) from jsonb_array_elements(checklist) g, jsonb_array_elements(g->'items') it
    where it ? 'reuse') as 재사용자료수
from categories order by sort_order;
