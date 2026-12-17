-- ============================================================
-- 사업계획서 최초 등록
--   사업계획서 기능이 생기기 전에 변경신청 · 편성내역을 승인받아 확정된 팀은
--   공식본 사업계획서가 비어 있다. 이런 팀은 변경신청 없이 한 번 '최초 등록' 을 한다.
--     1) 사무국이 [수정사업계획서로 채우기]로 최신 제출 파일을 읽어 칸을 채워 두거나,
--        팀이 직접 PDF 를 불러와 저장한다 → needs_confirm = true (확인 대기)
--     2) 팀이 [등록 완료]를 누르면 needs_confirm = false, registered_at 이 찍히고 공식본으로 잠긴다.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- 선행: schema-plan-doc.sql (team_plan_docs)
-- ============================================================

-- 확인 대기 — true 인 동안은 확정 팀이라도 사업계획서 탭만은 고칠 수 있다
alter table team_plan_docs add column if not exists needs_confirm  boolean not null default false;
-- 사무국이 제출 파일로 채운 시각과 그 제출 건(submissions.id)
alter table team_plan_docs add column if not exists auto_filled_at timestamptz;
alter table team_plan_docs add column if not exists auto_source_id text;
-- 글자 정보가 없는 PDF(스캔 · 인쇄 방식)를 화면 글자 인식(OCR)으로 채웠는지 — 팀 화면이 더 꼼꼼히 보라고 알린다
alter table team_plan_docs add column if not exists auto_ocr       boolean not null default false;
-- 등록 완료 시각과 누른 쪽 ('team' · 사무국 이메일 · 'change' = 변경신청 승인으로 등록)
alter table team_plan_docs add column if not exists registered_at  timestamptz;
alter table team_plan_docs add column if not exists registered_by  text not null default '';
