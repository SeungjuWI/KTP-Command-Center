-- ============================================================
-- 사업계획 변경신청 (마이페이지 → 사업계획 변경신청 탭)
--   팀이 신청서를 적어 제출하면 사무국이 검토해 승인하거나 보완을 요청한다.
--   협약서 제7조(협약의 변경)에 따른 사전 승인 절차라, 사업비 계획서처럼
--   "적어두는 문서" 가 아니라 "결재를 받는 문서" 다. 그래서 상태가 있다.
--
--     draft      팀이 작성 중 (자유롭게 고친다)
--     submitted  제출됨 · 사무국 검토 중 (팀은 못 고친다)
--     approved   승인 — 이 건은 끝. 다음 변경은 새 신청서를 만든다.
--     needs_fix  보완 요청 — 사유를 보고 고쳐서 다시 제출한다
--
--   한 팀이 사업 기간 동안 여러 번 신청할 수 있으므로 한 줄이 신청서 한 건이다.
--   지금 작성/검토 중인 건 = 그 팀의 가장 최근 줄.
--
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema.sql (teams), schema-teammembers.sql (team_member_events)
-- ============================================================

create table if not exists team_plan_changes (
  id            uuid primary key default gen_random_uuid(),
  team_id       text not null references teams(id) on delete cascade,
  team_name     text not null default '',        -- 목록을 조인 없이 그리려고 함께 남긴다
  status        text not null default 'draft'
                check (status in ('draft', 'submitted', 'approved', 'needs_fix')),

  -- 1. 신청기관 정보 { corp, bizNo, ceo, parentLoc, subLoc }
  org           jsonb not null default '{}'::jsonb,
  -- 2. 협약 현황 { title, from, to, amount } — amount 는 원 단위 정수.
  --    화면은 이 숫자를 "일금 270,000,000원(금이억칠천만원)" 으로 함께 보여준다.
  --    한글 표기는 저장하지 않는다 — 숫자에서 늘 다시 만든다(public/won.js).
  pact          jsonb not null default '{}'::jsonb,
  -- 3. 변경 신청 내용 { biz|dev|output|budget|people|etc: { on, label, before, after, reason } }
  --    구분 목록의 정본은 public/plan-change.js 의 ITEMS 다.
  items         jsonb not null default '{}'::jsonb,

  -- 4. 확약 — 신청인과 신청일. 신청일은 팀이 고르지 않는다.
  --    팀이 저장/제출한 날(KST)을 서버가 적는다.
  applicant     text not null default '',
  applied_on    date,

  submitted_at  timestamptz,                     -- 팀이 제출한 시각
  decided_by    text,                            -- 승인·보완요청한 관리자 이메일
  decided_at    timestamptz,
  decision_note text not null default '',        -- 보완 사유 / 승인 메모
  -- 팀이 사무국의 결정을 확인한 시각. 비어 있으면 팀 화면에 빨간 점이 뜬다.
  team_seen_at  timestamptz,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- public 스키마는 PostgREST에 노출되므로 익명 직접 접근을 차단한다.
-- 애플리케이션 서버는 secret(service role) 키를 사용해 RLS를 우회한다.
alter table team_plan_changes enable row level security;

-- 팀 화면: 이 팀의 최신 건 + 지난 신청 이력
create index if not exists idx_tpc_team    on team_plan_changes (team_id, created_at desc);
-- 사무국 화면: 검토를 기다리는 건 (탭 빨간불)
create index if not exists idx_tpc_status  on team_plan_changes (status, submitted_at desc);

-- 팀이 신청서를 제출하면 팀원 명단·사업비 계획서와 같은 통로로 한 줄 남긴다.
-- 사무국 [팀 관리] 의 변경 알림에 그대로 실린다 (kind = 'plan').
-- team_member_events.kind 는 schema-budget.sql 에서 이미 추가돼 있다.
alter table team_member_events
  add column if not exists kind text not null default 'member';  -- member | budget | plan
