-- ============================================================
-- 팀별 증빙 제출 권한 (항목 × 팀)
--   항목의 제출 기한(categories.open_until)이 지나면 모두에게 닫힌다.
--   보완 요청을 받은 팀은 그 항목이 자동으로 계속 열린다 (이 표와 무관, 코드가 판단).
--   그 밖의 예외는 사무국이 여기에 적는다.
--     mode = 'open'   : 기간과 상관없이 이 팀에게 연다
--     mode = 'locked' : 기간 안이어도 이 팀에게 닫는다
--   행이 없으면 '자동' (기간 + 보완 예외 규칙만).
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

create table if not exists team_submit_access (
  team_id     text not null references teams(id) on delete cascade,
  category_id text not null references categories(id) on delete cascade,
  mode        text not null check (mode in ('open', 'locked')),
  updated_by  text,
  updated_at  timestamptz default now(),
  primary key (team_id, category_id)
);

alter table team_submit_access enable row level security;
