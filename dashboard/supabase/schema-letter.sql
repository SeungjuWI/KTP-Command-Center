-- ============================================================
-- 협약 변경 공문 (마이페이지 → 공문 탭)
--   변경신청서 · 사업계획서 · 편성내역을 사무국이 승인하면, 기업이 그 내용으로
--   협약 변경 신청 공문을 만들어(직인 포함) 사무국에 낸다. 사무국은 확인해
--   승인하거나 보완을 요청하고, 승인하면 회신(승인) 공문을 만든다.
--
--     draft      팀이 작성 중
--     submitted  제출됨 · 사무국 검토 중 (팀은 못 고친다)
--     approved   승인 — 사무국이 회신 공문을 만든다 (직인은 사무국 내부 절차)
--     needs_fix  보완 요청 — 사유를 보고 고쳐서 다시 제출한다
--
--   한 줄이 공문 한 건이다. 지금 건 = 그 팀의 가장 최근 줄.
--   서식 · 검증의 정본은 public/letter.js 다.
--
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema.sql (teams), schema-plan-change.sql (team_plan_changes)
-- ============================================================

create table if not exists team_letters (
  id            uuid primary key default gen_random_uuid(),
  team_id       text not null references teams(id) on delete cascade,
  team_name     text not null default '',
  -- 이 공문이 기대는 승인된 변경신청. 변경신청 없이 공문만 내는 팀(예전에 따로 신청한 팀)은 비어 있다.
  change_id     uuid references team_plan_changes(id) on delete set null,
  status        text not null default 'draft'
                check (status in ('draft', 'submitted', 'approved', 'needs_fix')),

  -- 공문 내용 { picks, rows[{key,title,before,after,reason}], docNo, appliedOn, corp, footer, seal{x,y,w} }
  body          jsonb not null default '{}'::jsonb,
  -- 기업 직인(인감) 이미지 — data:image/png;base64,... (화면이 줄여서 보낸다, 400KB 이하)
  seal_img      text,
  -- 사무국 회신 공문에서 고친 칸 { docNo, date, subject, body, kind, content, detail, coop, email }
  -- 빈 칸은 공문 내용으로 늘 다시 만든다.
  reply         jsonb not null default '{}'::jsonb,

  submitted_at  timestamptz,
  decided_by    text,
  decided_at    timestamptz,
  decision_note text not null default '',
  team_seen_at  timestamptz,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

alter table team_letters enable row level security;

create index if not exists idx_tl_team   on team_letters (team_id, created_at desc);
create index if not exists idx_tl_status on team_letters (status, submitted_at desc);
