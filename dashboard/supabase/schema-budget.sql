-- ============================================================
-- 사업비 편성내역 관리 (마이페이지 → 사업비 편성내역 탭)
--   팀이 직접 적고, 사무국은 [팀 관리 → 팀 정보 보기]에서 그대로 본다.
--   구성비·소계·합계·한도점검은 저장하지 않는다 — 값이 바뀔 때마다
--   public/budget.js 의 같은 식으로 서버·화면이 다시 계산한다.
--   (합계를 함께 저장해두면 입력과 합계가 어긋난 채 남는 일이 생긴다)
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema.sql (teams)
-- ============================================================

create table if not exists team_budgets (
  team_id     text primary key references teams(id) on delete cascade,
  leader      text not null default '',        -- 책임자(팀 리더)
  written_at  date,                            -- 작성일
  -- 1. 사업비 총괄표 — 이제 입력칸이 아니라 rows 에서 합산된 값이다.
  --    (목록·통계가 계획서를 다시 계산하지 않고도 총액을 훑어볼 수 있게 적어만 둔다.
  --     화면에 보이는 값은 언제나 public/budget.js 가 rows 로 다시 계산한 것이다)
  gov         bigint not null default 0,       -- 정부출연금 = Σ 항목 소계 - 현물 - 현금
  inkind      bigint not null default 0,       -- 기업부담금 현물
  cash        bigint not null default 0,       -- 기업부담금 현금
  -- 2. 사업비 세부 편성내역 — 11개 세목의 { note, items: [...] }
  --    비목 구성은 public/budget.js 의 ROWS 가 정본이다.
  --    items 한 줄 = 산출근거(항목별 내역) 한 항목:
  --      { name, role, price, qty, qtyUnit, rate, rateUnit, inkind, cash }
  --      소계     = price × qty × rate   (인건비는 rate 가 참여율(%)이라 100 으로 나눈다)
  --      정부출연금 = 소계 - inkind - cash  — 적는 값이 아니라 남는 값이다
  --    예전 모양({gov, inkind, cash, basis, people:[{name, amount}]})으로 저장된 행은
  --    public/budget.js 의 normalize 가 읽을 때 항목 줄로 옮긴다 (합계는 그대로 유지된다).
  --    한 번 저장하면 새 모양으로 다시 적힌다 — 따로 돌릴 마이그레이션은 없다.
  rows        jsonb  not null default '{}'::jsonb,
  updated_at  timestamptz not null default now(),
  created_at  timestamptz not null default now()
);

-- 팀이 계획서를 고치면 한 줄 남긴다. 사무국 [팀 관리] 의 변경 알림에 그대로 실린다.
-- (팀원 명단과 같은 통로를 쓴다 — 알림을 두 곳에서 보게 만들지 않는다)
alter table team_member_events
  add column if not exists kind text not null default 'member';  -- member | budget
