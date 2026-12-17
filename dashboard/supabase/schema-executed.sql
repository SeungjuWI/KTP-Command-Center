-- ============================================================
-- 집행액 (관리자 대시보드 매트릭스의 아랫줄)
--   사무국이 증빙을 검토한 뒤 "인정한 금액"을 팀×항목 한 칸에 직접 적는다.
--   대시보드의 누적액·항목별 합계·누적 국내유입지원금은 이 금액만 더한다.
--   팀이 제출 때 적은 금액(submissions.amount)은 더하지 않는다.
--
--   팀은 연도 코호트(teams.year)에 속하므로 연도 구분은 팀으로 된다.
--   달별 구분(month)은 schema-executed-month.sql 에서 더한다 — 이 파일 다음에 실행.
--
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema.sql (teams)
-- ============================================================

create table if not exists team_executed_amounts (
  team_id      text   not null references teams(id) on delete cascade,
  category_id  text   not null,
  amount       bigint not null default 0 check (amount >= 0),
  updated_by   text,                               -- 마지막으로 고친 관리자 이메일
  updated_at   timestamptz not null default now(),
  primary key (team_id, category_id)
);

-- 서버(secret 키)만 읽고 쓴다. 공개 키로는 접근하지 못하게 막아둔다.
alter table team_executed_amounts enable row level security;
