-- ============================================================
-- 팀 프로필(마이페이지) v2
--   1) 연락처를 이메일 / 전화번호(국가코드·지역번호·번호)로 쪼갠다
--   2) 4대보험 '미가입' 을 고르면 그 사유를 함께 받는다
--   3) 명단이 확정된 팀은 잠그고, 추가·삭제·수정은 사무국 승인을 받은 뒤에만 열린다
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema-teammembers.sql
-- ============================================================

-- ---- 1) 연락처 분리 + 4대보험 미가입 사유 ----
alter table team_members add column if not exists email          text not null default '';
alter table team_members add column if not exists phone_cc       text not null default '';  -- 국가코드 예: +82
alter table team_members add column if not exists phone_area     text not null default '';  -- 지역번호 예: 010, 02
alter table team_members add column if not exists phone_num      text not null default '';  -- 나머지 번호 예: 1234-5678
alter table team_members add column if not exists insured_reason text not null default '';  -- 4대보험 미가입 사유

-- 이미 적혀 있던 contact 한 칸을 이메일/전화로 옮긴다.
--   @ 가 있으면 이메일, 아니면 숫자만 남겨 전화번호로 본다.
--   010-1234-5678 → 지역번호 010 / 번호 1234-5678, 국가코드는 +82 로 채운다.
update team_members
   set email = trim(contact)
 where contact <> '' and email = '' and contact like '%@%';

update team_members
   set phone_cc   = case when contact like '+%' then split_part(contact, ' ', 1) else '+82' end,
       phone_area = coalesce((regexp_match(regexp_replace(contact, '[^0-9]', '', 'g'),
                                           '^(0[0-9]{1,2})'))[1], ''),
       phone_num  = regexp_replace(regexp_replace(contact, '[^0-9]', '', 'g'),
                                   '^0[0-9]{1,2}', '')
 where contact <> '' and contact not like '%@%'
   and phone_area = '' and phone_num = '';

-- ---- 2) 명단 잠금 ----
-- false 인 동안은 팀이 자유롭게 명단을 만든다(최초 등록).
-- 사무국이 [명단 확정] 을 누르면 true 가 되고, 그때부터 승인 절차가 걸린다.
alter table teams add column if not exists roster_locked    boolean not null default false;
alter table teams add column if not exists roster_locked_at timestamptz;

-- ---- 3) 팀원 변경 권한 요청 ----
-- 팀이 "추가/수정/삭제를 하고 싶다"고 사유와 함께 올리면 사무국이 승인·반려한다.
-- 승인된 요청은 그 작업 1건에만 쓰이고 바로 소멸(used)한다.
create table if not exists team_member_requests (
  id            uuid primary key default gen_random_uuid(),
  team_id       text not null references teams(id) on delete cascade,
  team_name     text not null default '',           -- 목록을 조인 없이 그리려고 함께 남긴다
  kind          text not null check (kind in ('add', 'update', 'delete')),
  member_id     uuid,                               -- 수정·삭제 대상 (추가는 null)
  member_name   text not null default '',
  reason        text not null default '',           -- 팀이 적은 요청 사유
  status        text not null default 'pending'
                check (status in ('pending', 'approved', 'rejected', 'used', 'canceled')),
  decided_by    text,                               -- 승인·반려한 관리자 이메일
  decided_at    timestamptz,
  decision_note text not null default '',           -- 반려 사유 / 승인 메모
  expires_at    timestamptz,                        -- 승인 후 이 시각까지 안 쓰면 만료
  used_at       timestamptz,                        -- 실제로 그 작업을 한 시각
  created_at    timestamptz not null default now()
);

-- public 스키마는 PostgREST에 노출되므로 익명 직접 접근을 차단한다.
-- 애플리케이션 서버는 secret(service role) 키를 사용해 RLS를 우회한다.
alter table team_member_requests enable row level security;

create index if not exists idx_tmr_pending  on team_member_requests (status, created_at desc);
create index if not exists idx_tmr_team     on team_member_requests (team_id, created_at desc);

-- ---- 4) 전화 국가 (국기·국가명 표시용) ----
-- 국제전화번호만으로는 나라를 되짚을 수 없다(+1 = 미국·캐나다). ISO 2글자를 함께 남긴다.
alter table team_members add column if not exists phone_country text not null default '';
update team_members set phone_country = 'KR' where phone_country = '' and phone_cc = '+82';
