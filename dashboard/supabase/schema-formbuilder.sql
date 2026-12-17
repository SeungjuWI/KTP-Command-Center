-- ============================================================
-- 폼 빌더: 항목(카테고리)·필드를 DB에서 관리 (v0.7)
-- Supabase → SQL Editor 에 붙여넣고 RUN.
-- ============================================================

-- 1) 항목(카테고리) ----------------------------------------
create table if not exists categories (
  id             text primary key,          -- slug (airfare 등) / 생성 시 자동
  label          text not null,             -- 표시명 (항공비)
  icon           text,                       -- 아이콘 키 (airfare/stay/office/aitool/file)
  sort_order     integer default 0,
  active         boolean default true,
  repeat_enabled boolean default false,      -- 대상자별 반복 여부
  repeat_label   text default '대상자',      -- 반복 단위 라벨 (탑승자/지원자)
  repeat_max     integer default 1,          -- 최대 반복 수
  -- fields: [{ key, label, type, required, scope, role, options, config }]
  --   type   : text | number | select | month | file
  --   scope  : entry(반복 항목별) | shared(공통, 한 번 입력)
  --   role   : amount | month | person | null  (집계용)
  --   options: string[]   (select)
  --   config : { limit, unit, placeholder }
  fields         jsonb   default '[]'::jsonb,
  created_at     timestamptz default now()
);
alter table categories enable row level security;

-- 2) 제출 테이블에 유연한 값 저장용 컬럼 추가 --------------
alter table submissions add column if not exists data jsonb default '{}'::jsonb;
-- category_id는 기존 4개 고정 제약이 있으므로 폼빌더 대비 제약 완화
alter table submissions drop constraint if exists submissions_category_id_check;

-- 3) 기존 4개 항목 시드(이관) ------------------------------
insert into categories (id, label, icon, sort_order, repeat_enabled, repeat_label, repeat_max, fields) values
  ('airfare', '항공비', 'airfare', 1, true, '탑승자', 2, '[
     {"key":"person","label":"이름","type":"text","required":true,"scope":"entry","role":"person"},
     {"key":"amount","label":"금액(원)","type":"number","required":true,"scope":"entry","role":"amount","config":{"limit":10000000,"unit":"원"}},
     {"key":"doc","label":"서류명(파일내용)","type":"text","required":true,"scope":"entry"},
     {"key":"file","label":"증빙 PDF","type":"file","required":true,"scope":"entry"}
   ]'::jsonb),
  ('stay', '체류비', 'stay', 2, true, '지원 인원', 2, '[
     {"key":"month","label":"대상 월","type":"month","required":true,"scope":"shared","role":"month"},
     {"key":"person","label":"이름","type":"text","required":true,"scope":"entry","role":"person"},
     {"key":"doc","label":"서류명(파일내용)","type":"text","required":true,"scope":"entry"},
     {"key":"file","label":"증빙 PDF","type":"file","required":true,"scope":"entry"}
   ]'::jsonb),
  ('office', '오피스 비용', 'office', 3, false, '대상자', 1, '[
     {"key":"month","label":"대상 월","type":"month","required":true,"scope":"shared","role":"month"},
     {"key":"doc","label":"서류명(파일내용)","type":"text","required":true,"scope":"entry"},
     {"key":"file","label":"증빙 PDF","type":"file","required":true,"scope":"entry"}
   ]'::jsonb),
  ('aitool', 'AI 툴 비용', 'aitool', 4, false, '대상자', 1, '[
     {"key":"amount","label":"금액(원)","type":"number","required":true,"scope":"entry","role":"amount","config":{"unit":"원"}},
     {"key":"doc","label":"서류명(파일내용)","type":"text","required":true,"scope":"entry"},
     {"key":"file","label":"증빙 PDF","type":"file","required":true,"scope":"entry"}
   ]'::jsonb)
on conflict (id) do nothing;
