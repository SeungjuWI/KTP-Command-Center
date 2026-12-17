-- ============================================================
-- 인당 한도 + 왕복/편도 토글 — 항공비
--   · 팀 합계만 보던 한도를 "1인당 한도"로 바꾼다.
--   · 팀 한도는 [1인 한도 × 인원수]로 서버가 자동 계산한다 (2명 전원 왕복 → 800만원).
--   · 기본 1인 200만원(편도) · 조건 [왕복 체크됨] → 1인 400만원
--   · 조건은 관리자 화면에서 얼마든지 추가할 수 있다 (드롭다운 값으로 3분기 이상도 가능)
--   · categories.fields 는 jsonb 라 스키마 변경 없이 데이터만 교체한다.
--
-- ※ 권장 경로는 관리자 화면입니다: 항목 관리 → 항공비 [편집] → 금액 필드에
--    "1인당 한도 / 1인 한도 토글 / 미체크 시 1인 한도"를 입력하고 저장.
--    이 SQL 은 항공비의 필드 정의를 아래 내용으로 통째로 덮어씁니다.
--    항공비 필드를 커스터마이즈해두셨다면 먼저 3번 확인 쿼리로 현재 값을 백업하세요.
-- Supabase → SQL Editor 에 붙여넣고 RUN. (재실행 안전)
-- ============================================================

-- 1) 실행 전 현재 값 확인(백업용) --------------------------------
select id, label, repeat_enabled, repeat_max, jsonb_pretty(fields) as fields_before
from categories
where id = 'airfare';

-- 2) 항공비 필드 정의 교체 ---------------------------------------
update categories
set fields = '[
  { "key": "person",    "label": "이름",           "type": "text",     "required": true,  "scope": "entry", "role": "person" },
  { "key": "roundTrip", "label": "왕복", "offLabel": "편도",           "type": "checkbox", "required": false, "scope": "entry" },
  { "key": "amount",    "label": "금액(원)",       "type": "number",   "required": true,  "scope": "entry", "role": "amount",
    "config": {
      "unit": "원",
      "perPersonLimit": 2000000,
      "perPersonRules": [
        { "field": "roundTrip", "value": "1", "limit": 4000000 }
      ]
    } },
  { "key": "doc",       "label": "서류명(파일내용)", "type": "text",   "required": true,  "scope": "entry" },
  { "key": "file",      "label": "증빙 PDF",        "type": "file",   "required": true,  "scope": "entry" }
]'::jsonb
where id = 'airfare';

-- 3) 탑승자 최대 2명 보장 ----------------------------------------
update categories
set repeat_enabled = true, repeat_label = '탑승자', repeat_max = 2
where id = 'airfare';

-- 4) 결과 확인 ----------------------------------------------------
select id, label, repeat_max, jsonb_pretty(fields) as fields_after
from categories
where id = 'airfare';
