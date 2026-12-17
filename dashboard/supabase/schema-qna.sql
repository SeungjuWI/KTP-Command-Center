-- ============================================================
-- 질의응답(Q&A) 게시판 — 팀은 닉네임으로 익명 작성/열람, 관리자는 팀 실명 확인 + 공식답변.
--   · 팀 식별은 링크 토큰(teams.link_token)으로만. 별도 로그인 없음.
--   · 첨부 이미지는 Supabase Storage 'qna' 버킷(공개)에 저장하고 URL만 기록.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

-- 1) 팀 닉네임 -------------------------------------------------
--   "활기찬 독수리" 처럼 팀마다 고유. 서버가 최초 필요 시점에 발급(백필)한다.
alter table teams add column if not exists nickname text;
create unique index if not exists uq_teams_nickname on teams (nickname) where nickname is not null;

-- 2) Q&A 카테고리 ---------------------------------------------
--   제출항목(categories)과 분리한다. 질문 주제는 제출항목보다 넓고,
--   팀이 글쓰기 중 직접 추가(+)할 수 있어야 하기 때문.
create table if not exists qna_categories (
  id         text primary key,               -- slug (예: 'airfare', 'etc-1730...')
  label      text not null,
  sort_order integer not null default 0,
  active     boolean not null default true,
  created_by text not null default 'admin' check (created_by in ('admin','team')),
  created_at timestamptz not null default now()
);

insert into qna_categories (id, label, sort_order) values
  ('airfare','항공비',10),
  ('stay','체류비',20),
  ('office','오피스',30),
  ('aitool','AI 툴',40),
  ('schedule','제출 일정·정산',50),
  ('howto','제출 방법',60),
  ('etc','기타',900)
on conflict (id) do nothing;

-- 3) 게시글 ---------------------------------------------------
--   author_kind='admin' 이면 운영사무국이 직접 올린 공지성 Q&A(team_id 는 null).
create table if not exists qna_posts (
  id          uuid primary key default gen_random_uuid(),
  team_id     text references teams(id) on delete set null,
  author_kind text not null default 'team' check (author_kind in ('team','admin')),
  category_id text references qna_categories(id) on delete set null,
  title       text not null,
  body        text not null default '',
  images      jsonb not null default '[]'::jsonb,   -- [{ url, path, name }]
  pinned      boolean not null default false,
  pinned_at   timestamptz,
  answered    boolean not null default false,       -- 관리자 답변이 하나라도 달리면 true
  answered_at timestamptz,
  view_count  integer not null default 0,
  -- 정렬/페이지네이션을 DB에서 처리하려고 집계값을 비정규화해 들고 있다.
  -- (댓글·투표 추가/삭제 시 서버가 함께 갱신)
  comment_count integer not null default 0,
  vote_count    integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index if not exists idx_qna_posts_live    on qna_posts (created_at desc) where deleted_at is null;
create index if not exists idx_qna_posts_hot     on qna_posts (vote_count desc, comment_count desc) where deleted_at is null;
create index if not exists idx_qna_posts_pinned  on qna_posts (pinned_at desc) where pinned and deleted_at is null;
-- 태그(카테고리) 여러 개. category_id 는 대표 태그로 남겨 기존 필터·인덱스를 유지한다.
alter table qna_posts add column if not exists tags text[] not null default '{}';
create index if not exists idx_qna_posts_tags    on qna_posts using gin (tags);
create index if not exists idx_qna_posts_cat     on qna_posts (category_id);
create index if not exists idx_qna_posts_team    on qna_posts (team_id);
create index if not exists idx_qna_posts_answered on qna_posts (answered);

-- 4) 댓글(답변) ------------------------------------------------
--   팀끼리도 답변 가능. author_kind='admin' 은 "운영사무국 공식답변" 배지로 구분.
create table if not exists qna_comments (
  id          uuid primary key default gen_random_uuid(),
  post_id     uuid not null references qna_posts(id) on delete cascade,
  team_id     text references teams(id) on delete set null,
  author_kind text not null default 'team' check (author_kind in ('team','admin')),
  body        text not null default '',
  images      jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  deleted_at  timestamptz
);
create index if not exists idx_qna_comments_post on qna_comments (post_id, created_at);

-- 5) "나도 궁금해요" (팀당 글당 1표) ----------------------------
create table if not exists qna_votes (
  post_id    uuid not null references qna_posts(id) on delete cascade,
  team_id    text not null references teams(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, team_id)
);

-- 6) 우측 레일 공지 -------------------------------------------
--   전역 공지 배너(app_settings.announcement)는 한 줄 흐름용이라 분리한다.
create table if not exists qna_notices (
  id         uuid primary key default gen_random_uuid(),
  title      text not null,
  body       text not null default '',
  link_url   text,
  active     boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 7) RLS: anon 직접 접근 차단, 서버(secret 키)만 접근 -----------
alter table qna_categories enable row level security;
alter table qna_posts      enable row level security;
alter table qna_comments   enable row level security;
alter table qna_votes      enable row level security;
alter table qna_notices    enable row level security;

-- 8) 첨부 이미지 버킷 -----------------------------------------
--   공개 버킷: 게시글에 <img src>로 바로 렌더. 업로드는 서버(secret 키)만 수행.
insert into storage.buckets (id, name, public)
values ('qna', 'qna', true)
on conflict (id) do nothing;
