'use strict';
// 체크박스(예/아니오) 필드를 라디오(하나 선택)로 바꾼다.
//   예) 항공비의 "왕복" 체크박스 → "항공권 종류" 라디오 [왕복, 편도]
//
// 체크박스는 값이 '1' / '' 두 가지뿐이라 조건별 한도가 2분기로만 갈린다.
// 라디오로 바꾸면 다구간 같은 선택지를 얼마든지 늘릴 수 있다.
//
// 조건 규칙(perPersonRules)의 값도 함께 옮긴다: '1' → 켜짐 이름, '' → 꺼짐 이름
//
// 사용법:
//   node scripts/checkbox-to-radio.js <항목id> <필드key> [--on 왕복] [--off 편도] [--label 항공권 종류] [--apply]
//   --apply 를 붙이기 전에는 무엇이 바뀌는지 보여주기만 한다.

try { process.loadEnvFile(); } catch {}
try { process.loadEnvFile('.env.local'); } catch {}

const { sb, configured } = require('../lib/supabase');

function arg(name, def) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
}

async function main() {
  if (!configured()) throw new Error('Supabase 설정이 없습니다 (.env 확인).');
  const [, , catId, fieldKey] = process.argv;
  if (!catId || !fieldKey) {
    console.log('사용법: node scripts/checkbox-to-radio.js <항목id> <필드key> [--on 왕복] [--off 편도] [--label 이름] [--apply]');
    process.exit(1);
  }
  const apply = process.argv.includes('--apply');

  const { data: cat, error } = await sb()
    .from('categories').select('*').eq('id', catId).single();
  if (error || !cat) throw new Error(`항목을 찾을 수 없습니다: ${catId}`);

  const fields = JSON.parse(JSON.stringify(cat.fields || []));
  const target = fields.find((f) => f.key === fieldKey);
  if (!target) throw new Error(`필드를 찾을 수 없습니다: ${fieldKey}`);
  if (target.type !== 'checkbox') throw new Error(`체크박스가 아닙니다 (현재 ${target.type})`);

  const onLabel = arg('on', target.label || '예');
  const offLabel = arg('off', target.offLabel || `${target.label} 아님`);
  const newLabel = arg('label', target.label);

  console.log('\n=== 바뀌는 내용 ===');
  console.log(`항목      ${cat.label} (${cat.id})`);
  console.log(`필드      ${target.label} : 체크박스 → 라디오`);
  console.log(`  라벨    "${target.label}" → "${newLabel}"`);
  console.log(`  선택지  [${onLabel}, ${offLabel}]`);

  target.type = 'radio';
  target.label = newLabel;
  target.options = [onLabel, offLabel];
  delete target.offLabel;

  // 이 필드를 조건으로 쓰는 규칙의 값도 옮긴다
  let moved = 0;
  for (const f of fields) {
    const rules = f.config && f.config.perPersonRules;
    if (!Array.isArray(rules)) continue;
    for (const r of rules) {
      if (!r || r.field !== fieldKey) continue;
      const before = String(r.value ?? '');
      r.value = before === '1' ? onLabel : offLabel;
      console.log(`  조건    ${f.label}: "${before === '1' ? '체크됨' : '체크 안 됨'}" → "${r.value}" (한도 ${r.limit})`);
      moved += 1;
    }
    // 구버전 토글 설정이 남아 있으면 함께 정리 (라디오에서는 의미가 없다)
    if (f.config && f.config.perPersonToggleKey === fieldKey) {
      delete f.config.perPersonToggleKey;
      delete f.config.perPersonLimitOff;
      delete f.config.perPersonLimitOffLabel;
      console.log(`  정리    ${f.label}: 구버전 토글 설정 제거`);
    }
  }
  console.log(`\n조건 ${moved}개를 옮깁니다.`);

  if (!apply) {
    console.log('\n※ 미리보기만 했습니다. 실제로 바꾸려면 끝에 --apply 를 붙이세요.\n');
    return;
  }
  const { error: upErr } = await sb().from('categories').update({ fields }).eq('id', catId);
  if (upErr) throw new Error(upErr.message);
  console.log('\n적용 완료. 팀 화면을 새로고침해 확인하세요.\n');
}

main().catch((e) => { console.error('\n중단:', e.message, '\n'); process.exit(1); });
