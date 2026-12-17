-- ============================================================
-- 항목 노출/기간 제어
--   team_visible : 팀 제출 폼에 표시할지 (false = 관리자 전용, 단발성 등)
--   open_from / open_until : 제출 가능 기간(둘 다 선택). 이 기간에만 팀 폼에 열림.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

alter table categories add column if not exists team_visible boolean default true;
alter table categories add column if not exists open_from  date;
alter table categories add column if not exists open_until date;
