-- ============================================================
-- 사업계획서 (마이페이지 → 사업계획서 탭, 맨 앞)
--   『글로벌 인재·팀 사업계획서』 서식을 시스템 안의 문서로 옮긴 것.
--   팀이 서식대로 쓴 PDF 를 올리면 화면(public/plan-doc.js)이 글을 읽어 칸을 채우고,
--   팀이 확인한 뒤 저장한다. PDF 파일 자체는 저장하지 않는다 — 읽어낸 글만 남는다.
--   팀당 한 장이라 team_id 가 곧 키다.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema.sql (teams)
-- ============================================================

create table if not exists team_plan_docs (
  team_id      text primary key references teams(id) on delete cascade,
  -- 기본정보 { teamName, headcount, country, leaderName, phone, talent, nationality, email }
  info         jsonb not null default '{}'::jsonb,
  -- 본문 { tech, biz, dev, output, social, etc } — 칸 목록의 정본은 public/plan-doc.js 의 SECTIONS
  sections     jsonb not null default '{}'::jsonb,
  -- 마지막으로 PDF 에서 불러온 파일 이름과 그 저장 시각 (직접 고쳐 저장하면 그대로 둔다)
  source_name  text not null default '',
  imported_at  timestamptz,
  updated_at   timestamptz not null default now(),
  created_at   timestamptz not null default now()
);
