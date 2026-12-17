-- ============================================================
-- 재제출 소프트 숨김(superseded_at) — 팀이 "보완 필요" 건을 재제출하면
--   같은 팀·항목의 이전 needs_fix 행에 시각을 찍어 목록에서 숨긴다(행·파일은 보존).
--   NULL = 활성 / NOT NULL = 교체됨(숨김).
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

alter table submissions add column if not exists superseded_at timestamptz;

-- 숨김 필터 조회 성능용(선택)
create index if not exists idx_submissions_superseded on submissions (superseded_at);
