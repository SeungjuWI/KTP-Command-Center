'use strict';
// 기존 4개 항목을 categories 테이블에 시드(이관). 이미 있으면 덮어씀(upsert).
try { process.loadEnvFile(); } catch {}
const { createClient } = require('@supabase/supabase-js');
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } });

const F = {
  person: { key: 'person', label: '이름', type: 'text', required: true, scope: 'entry', role: 'person' },
  doc: { key: 'doc', label: '서류명(파일내용)', type: 'text', required: true, scope: 'entry' },
  file: { key: 'file', label: '증빙 PDF', type: 'file', required: true, scope: 'entry' },
  monthShared: { key: 'month', label: '대상 월', type: 'month', required: true, scope: 'shared', role: 'month' },
};

const categories = [
  {
    id: 'airfare', label: '항공비', icon: 'airfare', sort_order: 1,
    repeat_enabled: true, repeat_label: '탑승자', repeat_max: 2,
    fields: [
      F.person,
      // 왕복/편도에 따라 1인 한도가 달라진다 (왕복 400만 / 편도 200만).
      // 탑승자마다 다를 수 있으므로 scope=entry.
      { key: 'roundTrip', label: '왕복', offLabel: '편도', type: 'checkbox', required: false, scope: 'entry' },
      {
        key: 'amount', label: '금액(원)', type: 'number', required: true, scope: 'entry', role: 'amount',
        config: {
          unit: '원',
          // 기본(아래 조건에 안 걸릴 때) = 편도
          perPersonLimit: 2000000,
          // 조건별 한도 — 위에서부터 먼저 맞는 것 하나가 적용된다
          perPersonRules: [
            { field: 'roundTrip', value: '1', limit: 4000000 }, // 왕복 체크 시
          ],
          // 팀 한도는 1인 한도 × 인원수로 자동 계산된다 (2명 전원 왕복 → 800만).
        },
      },
      F.doc, F.file,
    ],
  },
  {
    id: 'stay', label: '체류비', icon: 'stay', sort_order: 2,
    repeat_enabled: true, repeat_label: '지원 인원', repeat_max: 2,
    fields: [F.monthShared, F.person, F.doc, F.file],
  },
  {
    id: 'office', label: '오피스 비용', icon: 'office', sort_order: 3,
    repeat_enabled: false, repeat_label: '대상자', repeat_max: 1,
    fields: [F.monthShared, F.doc, F.file],
  },
  {
    id: 'aitool', label: 'AI 툴 비용', icon: 'aitool', sort_order: 4,
    repeat_enabled: false, repeat_label: '대상자', repeat_max: 1,
    fields: [
      { key: 'amount', label: '금액(원)', type: 'number', required: true, scope: 'entry', role: 'amount', config: { unit: '원' } },
      F.doc, F.file,
    ],
  },
];

(async () => {
  const { error } = await sb.from('categories').upsert(categories, { onConflict: 'id' });
  if (error) { console.error('❌ 시드 실패:', error.message); process.exit(1); }
  const { data } = await sb.from('categories').select('id, label, repeat_enabled, repeat_max, fields').order('sort_order');
  console.log('✅ 시드 완료 —', data.length, '개 항목:');
  data.forEach((c) => console.log(`  ${c.label} (${c.id}) · 반복 ${c.repeat_enabled ? c.repeat_max + '명' : 'X'} · 필드 ${c.fields.length}개: ${c.fields.map((f) => f.label + '[' + f.type + ']').join(', ')}`));
})();
