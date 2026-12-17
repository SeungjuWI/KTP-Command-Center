-- ============================================================
-- 자료실(library) — 사무국이 올린 서식·안내 파일을 팀이 내려받기만 하는 곳.
--   · 팀 화면에는 읽기 전용. 업로드·수정·삭제는 관리자만.
--   · 파일 본체는 Supabase Storage 'library' 버킷(비공개)에 두고 경로만 기록한다.
--     스토리지가 없으면(mock·로컬 개발) uploads/library/ 로 폴백한다 — lib/libraryStore.js
--   · 내려받기는 언제나 서버를 거친다. 공개 URL 을 뿌리지 않아야
--     링크가 팀 밖으로 새도 파일이 그대로 열리지 않는다.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

-- 1) 자료 묶음 -------------------------------------------------
--   팀 화면에서 카드 하나가 된다 (예: "증빙서류 양식", "현물납부확약서").
create table if not exists library_groups (
  id          text primary key,                  -- slug (예: 'proof-forms')
  label       text not null,
  description text not null default '',
  sort_order  integer not null default 0,
  active      boolean not null default true,     -- 끄면 팀 화면에서 묶음째 감춘다
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- 2) 파일 -----------------------------------------------------
create table if not exists library_files (
  id            uuid primary key default gen_random_uuid(),
  group_id      text references library_groups(id) on delete set null,
  title         text not null,                   -- 화면에 보이는 이름 (파일명과 달라도 된다)
  file_name     text not null,                   -- 내려받을 때 붙는 이름
  storage_kind  text not null default 'supabase' check (storage_kind in ('supabase','local')),
  storage_path  text not null,
  mime          text,
  size_bytes    bigint not null default 0,
  sort_order    integer not null default 0,
  visible       boolean not null default true,   -- 끄면 팀에게 안 보인다(사무국 화면에는 남는다)
  download_count integer not null default 0,
  uploaded_by   text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_library_files_group on library_files (group_id, sort_order);

-- 3) 파일 본체를 둘 버킷 ---------------------------------------
--   비공개다. 팀은 공개 URL 이 아니라 자기 링크 토큰으로 서버를 거쳐 내려받는다.
--   (버킷이 없으면 로컬 개발에서는 uploads/library/ 로 폴백하지만,
--    배포판은 디스크가 사라지므로 업로드가 분명히 실패한다 — lib/libraryStore.js)
insert into storage.buckets (id, name, public)
values ('library', 'library', false)
on conflict (id) do nothing;

-- 4) 기본 묶음 -------------------------------------------------
--   원본 엑셀 4개를 시트별로 쪼갠 파일들이 여기로 들어간다.
insert into library_groups (id, label, description, sort_order) values
  ('proof-forms',  '증빙서류 양식',   '지출결의서 · 인건비 산출내역서 · 회의비 · 자산관리대장 등', 10),
  ('inkind',       '현물납부확약서',  '현물 산정과 확약서 서식',                                  20),
  ('settlement',   '정산내역서',      '정산 요약과 상세내역 서식',                                30),
  ('inspection',   '물품검수조서',    '물품 검수조서 서식과 작성예시',                            40),
  ('guide',        '안내 자료',       '사업 안내 · 가이드 문서',                                  50)
on conflict (id) do nothing;
