-- ============================================================
-- K-TECH PIONEERS 국내유입지원금 아카이빙 — Supabase 스키마 (v0.4)
-- 파일=구글드라이브 / 기록(장부)=이 DB · 사람 1명 = 장부 1줄
-- Supabase → SQL Editor 에 붙여넣고 RUN.
--
-- ⚠️ 이 파일은 "최초 1회 설치용"입니다.
--    운영 중인 프로젝트에서 다시 실행하지 마세요 — 제출 장부(submissions)가
--    이미 있으면 아래 3)에서 스스로 중단하도록 막아두었습니다.
--    (예전 버전에는 무조건 DROP 하는 구문이 있어 장부가 통째로 날아갔습니다)
-- ============================================================

-- 1) 선정팀 -------------------------------------------------
create table if not exists teams (
  id         text primary key,
  name       text not null,
  country    text default '',
  link_token text unique,
  created_at timestamptz default now()
);
alter table teams add column if not exists link_token text unique;
alter table teams add column if not exists year integer;      -- 선정 연도(코호트)
update teams set year = 2026 where year is null;               -- 기존 팀 기본값

-- 2) 제출(장부) — 사람 1명 = 1줄 ---------------------------
--   airfare(항공비):  person_name + amount + 파일  (탑승자 최대 2명, 각 1줄)
--   stay(체류비):     person_name + month(공통) + 파일 (지원자별 1줄, 금액 없음)
--   office(오피스):   month + 파일 (1줄)
--   aitool(AI 툴):    amount + 파일 (1줄)
-- ⚠️ 안전장치: 이미 제출 기록이 있으면 여기서 에러를 내고 멈춘다.
--    (실수로 재실행해 장부가 삭제되는 사고를 막기 위함)
do $$
declare n bigint;
begin
  if to_regclass('public.submissions') is not null then
    execute 'select count(*) from submissions' into n;
    if n > 0 then
      raise exception
        '중단: submissions 에 이미 % 건의 제출 기록이 있습니다. 이 파일은 최초 설치용이라 재실행하면 장부가 삭제됩니다. 정말 초기화하려면 이 do 블록을 지우고 실행하세요.', n;
    end if;
  end if;
end $$;

drop table if exists submissions cascade;
create table submissions (
  id            uuid primary key default gen_random_uuid(),
  team_id       text not null references teams(id) on delete cascade,
  category_id   text not null check (category_id in ('airfare','stay','office','aitool')),
  person_name   text,                    -- 탑승자/지원자 이름 (airfare/stay)
  month         text,                    -- 'YYYY-MM' (stay/office)
  amount        numeric,                 -- airfare(1인당) / aitool
  original_name text not null,
  stored_name   text,                    -- 팀명_항목_이름_날짜.pdf
  drive_file_id text,
  drive_link    text,
  status        text default 'submitted' check (status in ('submitted','needs_fix','approved')),
  submitted_at  timestamptz default now()
);
create index if not exists idx_sub_team     on submissions (team_id);
create index if not exists idx_sub_category on submissions (category_id);
create index if not exists idx_sub_month    on submissions (month);

-- 3) RLS: anon 직접 접근 차단, 서버(secret 키)만 접근 --------
alter table teams        enable row level security;
alter table submissions  enable row level security;

-- 4) 선정팀 20팀 시드 ---------------------------------------
insert into teams (id, name, country) values
  ('T01','Aix',''),('T02','BizCrush',''),('T03','Celuragen Therapeutics',''),
  ('T04','Contoro Robotics',''),('T05','CyrenCare',''),('T06','DocentPro',''),
  ('T07','iQ Surgical',''),('T08','K-ATR',''),('T09','KINZ',''),
  ('T10','Linqalpha',''),('T11','OpenGraph Labs',''),
  ('T12','Pen-AI SMT (Smart Manufacturing Team)',''),('T13','Pinta AI',''),
  ('T14','SECA',''),('T15','SERiD AI',''),('T16','SkinSeoulLab',''),
  ('T17','Storika',''),('T18','Surrey Space Solar',''),('T19','Trxbx',''),
  ('T20','WayFinder Space','')
on conflict (id) do nothing;
