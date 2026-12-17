-- ============================================================
-- 문의 진행 상태 — 배달 추적처럼 단계로 보여준다.
--   기존에는 qna_posts.answered (예/아니오) 뿐이라 "NIPA 확인중" 같은
--   중간 상태를 담을 곳이 없었다. 팀 입장에서는 답이 없는 동안 화면이
--   똑같아서 "잊혀졌나" 로 읽힌다. 단계를 눈에 보이게 만든다.
--
--   단계 자체를 코드에 박지 않고 표로 둔다 — 사업 단계가 바뀌면
--   운영사무국이 관리자 화면에서 직접 고친다(카테고리와 같은 방식).
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

-- 1) 단계 정의 -------------------------------------------------
--   kind='step'     : 트래커 위에 점으로 놓인다 (sort_order 순서대로 진행)
--   kind='terminal' : 진행선 밖에서 끝나는 상태 (보류·답변불가). 회색 배너로 표시.
create table if not exists qna_statuses (
  id          text primary key,             -- slug (예: 'received', 'nipa')
  label       text not null,
  -- 이 단계의 기본 안내 문구. 글마다 따로 적은 설명이 있으면 그 쪽이 우선한다.
  description text not null default '',
  kind        text not null default 'step' check (kind in ('step','terminal')),
  tone        text not null default 'blue' check (tone in ('blue','grey','red')),
  sort_order  integer not null default 0,
  active      boolean not null default true,
  is_initial  boolean not null default false, -- 새 문의가 시작하는 단계 (하나만)
  is_done     boolean not null default false, -- 여기 닿으면 '답변완료'로 집계
  created_at  timestamptz not null default now()
);

insert into qna_statuses (id, label, description, kind, tone, sort_order, is_initial, is_done) values
  ('received',  '접수완료',          '문의가 접수되었습니다. 곧 운영사무국이 확인합니다.', 'step',     'blue',  10, true,  false),
  ('reviewing', '운영사무국 검토중',  'KTP운영사무국이 내용을 확인하고 있습니다.',          'step',     'blue',  20, false, false),
  ('nipa',      'NIPA 확인중',       'NIPA 담당자 확인을 요청했습니다. 보통 2~3영업일이 걸립니다.', 'step', 'blue', 30, false, false),
  ('answered',  '답변완료',          '',                                                  'step',     'blue',  40, false, true),
  ('hold',      '보류',              '',                                                  'terminal', 'grey',  90, false, false),
  ('closed',    '답변불가',          '',                                                  'terminal', 'red',   91, false, false)
on conflict (id) do nothing;

-- 2) 글의 현재 상태 --------------------------------------------
--   이력은 qna_status_events 에 남기고, 현재값은 목록 필터·정렬에 쓰려고
--   글에 비정규화해 들고 있다 (comment_count 와 같은 이유).
alter table qna_posts add column if not exists status      text references qna_statuses(id) on delete set null;
alter table qna_posts add column if not exists status_note text not null default '';
alter table qna_posts add column if not exists status_at   timestamptz;
create index if not exists idx_qna_posts_status on qna_posts (status);

--   문의마다 거치는 단계가 다르다. NIPA 컨펌이 필요한 건도 있고 아닌 건도 있는데,
--   해당 없는 단계까지 트래커에 그리면 팀은 "이것도 NIPA 를 거치나" 로 읽는다.
--   비어 있으면 '전체 단계'(기본) — 그래야 나중에 단계를 새로 만들어도 자동으로 따라온다.
alter table qna_posts add column if not exists step_ids text[] not null default '{}';

-- 기존 글 채우기 — 답변이 달렸으면 '답변완료', 아니면 '접수완료'
update qna_posts
   set status    = case when answered then 'answered' else 'received' end,
       status_at = coalesce(answered_at, created_at)
 where status is null;

-- 3) 상태 변경 이력 --------------------------------------------
--   트래커에서 단계마다 시각을 보여주고, "언제 NIPA 로 넘겼는지" 를 남긴다.
--   단계를 나중에 지워도 이력은 읽혀야 하므로 라벨을 그때 값으로 박아둔다(FK 없음).
create table if not exists qna_status_events (
  id           uuid primary key default gen_random_uuid(),
  post_id      uuid not null references qna_posts(id) on delete cascade,
  status_id    text not null,
  status_label text not null default '',
  note         text not null default '',
  actor        text not null default 'admin',   -- 바꾼 사람(관리자 이메일) 또는 'system'
  created_at   timestamptz not null default now()
);
create index if not exists idx_qna_status_events_post on qna_status_events (post_id, created_at);

-- 기존 글에도 시작점 하나씩 — 트래커가 빈 채로 뜨지 않게
insert into qna_status_events (post_id, status_id, status_label, actor, created_at)
select p.id, p.status, coalesce(s.label, p.status), 'system', p.status_at
  from qna_posts p
  left join qna_statuses s on s.id = p.status
 where p.status is not null
   and not exists (select 1 from qna_status_events e where e.post_id = p.id);

-- 4) RLS: anon 직접 접근 차단, 서버(secret 키)만 접근 -----------
alter table qna_statuses      enable row level security;
alter table qna_status_events enable row level security;
