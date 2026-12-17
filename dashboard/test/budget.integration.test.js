'use strict';
// 통합 테스트 — 여러 조각이 함께 맞물려 도는지 본다.
//   1. 엑셀 내려받기(lib/budgetXlsx) 가 계산식·병합을 제대로 넣는지
//   2. 서버에 저장 → 다시 조회했을 때 값이 그대로인지 (mock DB 로 실제 HTTP 왕복)
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

const B = require('../public/budget.js');
const xlsx = require('../lib/budgetXlsx.js');
const zip = require('../lib/zip.js');

const TEAM = { id: 1, name: '테스트팀', year: 2026 };

// 만들어진 xlsx 에서 시트 XML 을 꺼낸다
function sheetOf(buf) {
  const files = zip.read(buf);
  const f = files.find((x) => x.name === 'xl/worksheets/sheet1.xml');
  assert.ok(f, 'sheet1.xml 이 있어야 한다');
  return f.data.toString('utf8');
}

const plan = () => ({
  leader: '홍길동',
  writtenAt: '2026-07-01',
  rows: {
    // 인건비 세 세목 — 비율은 셋을 합쳐 한 칸이어야 한다
    personnel:    { items: [{ name: '홍길동', role: '대표', price: 5000000, qty: 2, rate: 100 }], note: '대표 인건비' },
    personnelReg: { items: [{ name: '김철수', role: '단기계약직', price: 2000000, qty: 2, rate: 100 }], note: '' },
    personnelDay: { items: [{ name: '이영희', role: '아르바이트', price: 1000000, qty: 1, rate: 100 }], note: '' },
    // 산정단위를 비운 줄 — 소계가 단가 × 수량 으로 나와야 한다
    asset: { items: [{ name: '노트북', price: 1200000, qty: 2 }], note: '개발 장비' },
    rent:  { items: [{ name: 'GPU 임차료', price: 500000, qty: 3, rate: 1 }], note: '' },
  },
});

// ------------------------------------------------------------ 엑셀 내려받기
test('엑셀: 산정단위를 비운 줄도 소계 수식과 계산값이 들어간다', () => {
  const s = sheetOf(xlsx.build(TEAM, plan()));
  const calc = B.compute(plan());
  const assetSum = calc.rows.asset.items[0].sum;
  assert.strictEqual(assetSum, 2400000);
  // 소계(N열)는 ROUND(E*G*I,0) 수식, 캐시값은 우리가 센 값
  assert.match(s, /<f>ROUND\(E\d+\*G\d+\*I\d+,0\)<\/f>/, 'N열 소계 수식 (화면처럼 원 단위 반올림)');
  assert.ok(s.includes(`<v>${assetSum}</v>`), '소계 계산값이 캐시에 있어야 한다');
});

test('엑셀: 인건비 비율은 세 세목을 묶은 SUM 수식 한 개다', () => {
  const s = sheetOf(xlsx.build(TEAM, plan()));
  // 인건비는 17~19행 (세목마다 한 줄씩) → SUM(K17:K19)
  assert.match(s, /IFERROR\(SUM\(K17:K19\)\/\$K\$\d+,0\)/, '인건비 합산 비율 수식');
  // 세목 하나짜리 범위(K17:K17)로 쪼개져 있으면 안 된다
  assert.doesNotMatch(s, /IFERROR\(SUM\(K17:K17\)/, '보수만 따로 계산하면 안 된다');
  assert.doesNotMatch(s, /IFERROR\(SUM\(K18:K18\)/, '상용임금만 따로 계산하면 안 된다');
});

test('엑셀: 인건비 비율 칸이 O17:O19 로 병합된다', () => {
  const s = sheetOf(xlsx.build(TEAM, plan()));
  assert.match(s, /<mergeCell ref="O17:O19"\/>/, '인건비 O열 병합');
  assert.match(s, /<mergeCell ref="A17:A19"\/>/, '인건비 A열(목) 병합');
});

test('엑셀: 인건비가 아닌 목은 세목별 비율을 그대로 쓴다', () => {
  const s = sheetOf(xlsx.build(TEAM, plan()));
  const calc = B.compute(plan());
  // 유형자산은 세목 하나 = 한 줄이므로 자기 행만 더한다
  const share = calc.rows.asset.govShare;
  assert.strictEqual(calc.rows.asset.shareValue, share);
  assert.ok(share > 0);
});

test('엑셀: 항목이 여러 줄이어도 파일이 만들어진다', () => {
  const many = plan();
  many.rows.asset.items = Array.from({ length: 12 }, (_, i) => ({
    name: `장비${i}`, price: 100000, qty: 1, rate: 1,
  }));
  const buf = xlsx.build(TEAM, many);
  assert.ok(buf.length > 5000, '파일이 만들어져야 한다');
  const s = sheetOf(buf);
  // 인건비 3줄 + 운영비 5줄 + 여비 1 + 업추 1 + 유형자산 12 = 22줄 → 17~38, 합계 39
  assert.match(s, /IFERROR\(SUM\(K17:K19\)/, '인건비 병합 범위는 줄 수가 늘어도 목 전체다');
});

// 참여율 칸(I열)은 서식이 백분율(0%) 이다. 100 을 넣으면 엑셀에 10000% 로 보이고,
// 팀이 그 칸에 100% 를 다시 적으면(=1) 소계가 /100 에 깎여 백분의 일이 된다.
// → 참여율은 0~1 비율로 넣고, 소계 식은 서식 원본처럼 E*G*I (나누기 없음).
const cellOf = (s, ref) => {
  const m = new RegExp(`<c r="${ref}"[^>]*?(?:/>|>([\\s\\S]*?)</c>)`).exec(s);
  return m ? (m[1] || '') : null;
};
const numOf = (s, ref) => Number((/<v>([^<]*)<\/v>/.exec(cellOf(s, ref) || '') || [])[1]);

test('엑셀: 인건비 참여율은 비율(100% = 1)로 들어가 10000% 로 보이지 않는다', () => {
  const p = plan();
  p.rows.personnel.items[0].rate = 50;
  const s = sheetOf(xlsx.build(TEAM, p));
  // 17 보수(50%) · 18 상용임금(100%) · 19 일용임금(100%)
  assert.strictEqual(numOf(s, 'I17'), 0.5);
  assert.strictEqual(numOf(s, 'I18'), 1);
  assert.strictEqual(numOf(s, 'I19'), 1);
});

test('엑셀: 인건비 소계 수식에 /100 이 없다 — 팀이 참여율을 고쳐 적어도 식이 맞다', () => {
  const p = plan();
  p.rows.personnel.items[0].rate = 50;
  const s = sheetOf(xlsx.build(TEAM, p));
  assert.match(cellOf(s, 'N17'), /<f>ROUND\(E17\*G17\*I17,0\)<\/f>/);
  assert.doesNotMatch(s, /\/100<\/f>/, '어느 줄에도 /100 이 남으면 안 된다');
  // 계산값: 500만 × 2개월 × 50% = 500만
  assert.strictEqual(numOf(s, 'N17'), 5000000);
  // 엑셀이 다시 계산해도 같은 값 — E·G·I 칸을 곱해 본다
  assert.strictEqual(numOf(s, 'E17') * numOf(s, 'G17') * numOf(s, 'I17'), numOf(s, 'N17'));
});

test('엑셀: 비인건비 산정단위는 그대로 숫자다 (2식은 2)', () => {
  const s = sheetOf(xlsx.build(TEAM, plan()));
  // rent(GPU 임차료) rate 1 · asset(노트북) 비움 → 1
  const calc = B.compute(plan());
  assert.strictEqual(calc.rows.rent.items[0].rate, 1);
  assert.doesNotMatch(s, /<f>E\d+\*G\d+\*I\d+\/100<\/f>/);
});

test('엑셀: 인건비를 비운 세목 줄도 참여율 칸에 이상한 값이 없다', () => {
  const p = plan();
  delete p.rows.personnelDay;
  const s = sheetOf(xlsx.build(TEAM, p));
  // 빈 세목 줄 I19 는 비어 있어야 한다
  assert.ok(Number.isNaN(numOf(s, 'I19')) || numOf(s, 'I19') === 0);
});

test('엑셀: 빈 계획서도 깨지지 않는다', () => {
  const buf = xlsx.build(TEAM, B.blank());
  assert.ok(buf.length > 5000);
});

// 재료비 / 정부출연금 60% — 사무국 원본 서식에 없던 10번째 점검 줄 (임차비 바로 아래)
const textOf = (s, ref) => (/<t[^>]*>([^<]*)<\/t>/.exec(cellOf(s, ref) || '') || [])[1];

test('엑셀: 한도 점검이 화면과 같은 10줄이고, 재료비 줄이 임차비 바로 아래에 있다', () => {
  const p = plan();
  p.rows.materials = { items: [{ name: '시제품 부품', price: 1000000, qty: 3, rate: 1 }], note: '' };
  const s = sheetOf(xlsx.build(TEAM, p));
  const calc = B.compute(p);
  assert.strictEqual(calc.checks.length, 10);
  // 항목이 세목마다 한 줄 → 합계 28행, 점검 32~41행
  const at = 32 + calc.checks.findIndex((c) => c.key === 'materialsShare');
  assert.strictEqual(at, 38);
  assert.strictEqual(textOf(s, 'A38'), '재료비 / 정부지원금');
  assert.match(cellOf(s, 'E38'), /<f>IFERROR\(SUM\(K23:K23\)\/\$C\$6,0\)<\/f>/);
  assert.strictEqual(numOf(s, 'E38'), calc.checks.find((c) => c.key === 'materialsShare').value);
  assert.match(cellOf(s, 'O38'), /<f>IF\(\$C\$6=0,&quot;미입력&quot;,IF\(E38&lt;=0\.6\+1E-9,/,
    '결과 칸도 엑셀에서 다시 판정한다');
  // 아래 줄들이 밀렸다 — 자산취득비 41 · 확약문 44 · 서명 46
  assert.match(cellOf(s, 'E41'), /K27:K27/);
  assert.match(textOf(s, 'A44'), /확약합니다/);
  assert.match(textOf(s, 'A46'), /팀 리더/);
});

test('엑셀: 재료비가 정부출연금 60% 를 넘으면 결과 칸이 초과로 나온다', () => {
  const p = plan();
  p.rows.materials = { items: [{ name: '시제품', price: 100000000, qty: 1, rate: 1 }], note: '' };
  const s = sheetOf(xlsx.build(TEAM, p));
  const chk = B.compute(p).checks.find((c) => c.key === 'materialsShare');
  assert.strictEqual(chk.verdict, 'over');
  assert.match(cellOf(s, 'O38'), /<v>초과<\/v>/);
});

// 판정 문구 — 화면과 같은 "적합 / 초과 / 미달 / 미입력" (2026-11 사무국 확인)
// 원본 서식 식은 IF(E<=한도,"적합","확인필요") 라서 팀이 숫자를 고치면 초과·미달이 "확인필요" 로 바뀌었다.
test('엑셀: 한도 점검 결과 식이 10줄 모두 초과 / 미달 / 미입력을 그대로 다시 판정한다', () => {
  const s = sheetOf(xlsx.build(TEAM, plan()));
  const checks = B.compute(plan()).checks;
  checks.forEach((c, i) => {
    const o = cellOf(s, 'O' + (32 + i));
    assert.ok(!/확인필요/.test(o), `O${32 + i} 에 원본 문구가 남았다`);
    assert.ok(!/t="shared"/.test(o), `O${32 + i} 가 원본 공유 수식을 따라간다`);
    assert.match(o, /&quot;미입력&quot;/, `O${32 + i} 빈 값 판정`);
    assert.match(o, c.dir === 'min' ? /&quot;미달&quot;/ : /&quot;초과&quot;/, `O${32 + i} ${c.key}`);
    assert.match(o, new RegExp(`E${32 + i}${c.dir === 'min' ? '&gt;=' : '&lt;='}${c.limit}`));
  });
  // 분모: 총사업비(C10) · 기업부담금(C9) · 정부출연금(C6)
  assert.match(cellOf(s, 'O32'), /IF\(\$C\$10=0,/);
  assert.match(cellOf(s, 'O34'), /IF\(\$C\$10=0,.*&gt;=0\.25-1E-9,&quot;적합&quot;,&quot;미달&quot;/);
  assert.match(cellOf(s, 'O35'), /IF\(\$C\$9=0,/);
  assert.match(cellOf(s, 'O36'), /IF\(\$C\$6=0,/);
});

test('엑셀: 기업부담금이 25% 에 못 미치면 결과 칸이 미달, 비었으면 미입력', () => {
  // plan() 은 기업부담금이 0원 → 25% 미달
  const calc = B.compute(plan());
  const s = sheetOf(xlsx.build(TEAM, plan()));
  const at = 32 + calc.checks.findIndex((c) => c.key === 'burdenShare');
  assert.strictEqual(calc.checks.find((c) => c.key === 'burdenShare').verdict, 'under');
  assert.match(cellOf(s, 'O' + at), /<v>미달<\/v>/);

  const empty = sheetOf(xlsx.build(TEAM, { rows: {} }));
  assert.match(cellOf(empty, 'O32'), /<v>미입력<\/v>/);
  assert.match(cellOf(empty, 'O38'), /<v>미입력<\/v>/);
});

// -------------------------------------------------- 서버 저장 → 조회 왕복
// mock DB(메모리)로 실제 서버를 띄워 HTTP 로 왕복한다.
let proc;
let base;

test.before(async () => {
  ({ proc, base } = await startServer({
    ready: `/api/t/dev-tok-medilog/budget`,
  }));
});

test.after(() => { if (proc) proc.kill(); });

const put = (body) =>
  fetch(`${base}/api/t/dev-tok-medilog/budget`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

test('서버: 산정단위를 비워 저장해도 소계가 살아 있다', async () => {
  const r = await put(plan());
  assert.strictEqual(r.status, 200);
  const d = await r.json();
  const it = d.budget.rows.asset.items[0];
  assert.strictEqual(it.rate, 1, '빈 산정단위는 1로 저장된다');
  assert.strictEqual(d.calc.rows.asset.items[0].sum, 2400000);
});

test('서버: 다시 조회해도 소계가 그대로다 (0으로 굳지 않는다)', async () => {
  await put(plan());
  const d = await fetch(`${base}/api/t/dev-tok-medilog/budget`).then((x) => x.json());
  assert.strictEqual(d.calc.rows.asset.items[0].sum, 2400000);
  assert.strictEqual(d.calc.rows.personnel.items[0].sum, 10000000);
});

test('서버: 인건비 합산 비율을 계산해서 내려준다', async () => {
  const d = await put(plan()).then((x) => x.json());
  // 인건비 정부출연금 = 1000만 + 400만 + 100만 = 1500만
  assert.strictEqual(d.calc.groups['인건비'], 15000000);
  const expect = 15000000 / d.calc.gov;
  assert.ok(Math.abs(d.calc.groupShare['인건비'] - expect) < 1e-12);
  for (const k of ['personnel', 'personnelReg', 'personnelDay']) {
    assert.strictEqual(d.calc.rows[k].shareValue, d.calc.groupShare['인건비']);
  }
});

test('서버: 부담금이 소계보다 크면 400 으로 막는다', async () => {
  const bad = plan();
  bad.rows.asset.items = [{ name: '노트북', price: 100000, qty: 1, rate: 1, inkind: 900000 }];
  const r = await put(bad);
  assert.strictEqual(r.status, 400);
  const d = await r.json();
  assert.match(d.error, /소계보다 큽니다/);
});

// 2026-11 사무국 요청 — 엑셀 단가 7,899,188.29원 × 5.55개월 = 43,840,495원과 같아야 한다
test('서버: 소수 단가가 저장·조회 왕복에서 살아 있고, 엑셀에도 그대로 들어간다', async () => {
  const p = plan();
  p.rows.personnel.items = [{ name: '박재민', role: '대표', price: '7,899,188.29', qty: '5.55', rate: '100' }];
  const saved = await put(p).then((x) => x.json());
  assert.strictEqual(saved.budget.rows.personnel.items[0].price, 7899188.29);
  const d = await fetch(`${base}/api/t/dev-tok-medilog/budget`).then((x) => x.json());
  assert.strictEqual(d.budget.rows.personnel.items[0].price, 7899188.29);
  assert.strictEqual(d.calc.rows.personnel.items[0].sum, 43840495);
  const buf = Buffer.from(await fetch(`${base}/api/t/dev-tok-medilog/budget.xlsx`).then((r) => r.arrayBuffer()));
  assert.match(sheetOf(buf), /<c r="E17"[^>]*><v>7899188\.29<\/v>/);
});

test('서버: 엑셀 파일을 내려받을 수 있다', async () => {
  await put(plan());
  const r = await fetch(`${base}/api/t/dev-tok-medilog/budget.xlsx`);
  assert.strictEqual(r.status, 200);
  const buf = Buffer.from(await r.arrayBuffer());
  assert.strictEqual(buf.slice(0, 2).toString(), 'PK', 'xlsx 는 zip 이다');
  assert.match(sheetOf(buf), /IFERROR\(SUM\(K17:K19\)/);
});

test('엑셀: 소수 수량·참여율 칸은 반올림돼 보이지 않게 소수 형식을 입힌다 (정수 칸은 그대로)', () => {
  const p = plan();
  p.rows.personnel.items[0].rate = 62.5;
  p.rows.rent.items[0].qty = 2.1234567891;
  const files = zip.read(xlsx.build(TEAM, p));
  const s = files.find((x) => x.name === 'xl/worksheets/sheet1.xml').data.toString('utf8');
  const st = files.find((x) => x.name === 'xl/styles.xml').data.toString('utf8');
  const xfs = [...(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(st)[1]).matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => m[0]);
  assert.strictEqual(Number(/<cellXfs count="(\d+)"/.exec(st)[1]), xfs.length, 'cellXfs count 가 실제 개수와 같아야 한다');
  const fmtOf = (ref) => {
    const c = new RegExp(`<c r="${ref}"([^>]*?)/?>`).exec(s);
    const id = /numFmtId="(\d+)"/.exec(xfs[Number(/ s="(\d+)"/.exec(c[1])[1])])[1];
    const f = new RegExp(`<numFmt numFmtId="${id}" formatCode="([^"]*)"`).exec(st);
    return { id, code: f ? f[1] : null };
  };
  const valOf = (ref) => Number(new RegExp(`<c r="${ref}"[^>]*><v>([^<]*)</v>`).exec(s)[1]);
  // 인건비 참여율 62.5% → 0.625, 형식 0.0%
  assert.strictEqual(valOf('I17'), 0.625);
  assert.strictEqual(fmtOf('I17').code, '0.0%');
  // 임차료(22행) 수량 2.1234567891 → 열 자리 소수 형식
  assert.strictEqual(valOf('G22'), 2.1234567891);
  assert.match(fmtOf('G22').code, /#,##0\.0{10}_-/);
  // 정수 칸은 서식 원래 형식 그대로 (회계 165 · 0% 9)
  assert.strictEqual(fmtOf('G17').id, '165');
  assert.strictEqual(fmtOf('I18').id, '9');
});

test('엑셀: 아주 작은 소수(0.0000001)도 0 으로 보이지 않게 일곱 자리 형식', () => {
  const p = plan();
  p.rows.rent.items[0].rate = 0.0000001;
  const files = zip.read(xlsx.build(TEAM, p));
  const s = files.find((x) => x.name === 'xl/worksheets/sheet1.xml').data.toString('utf8');
  const st = files.find((x) => x.name === 'xl/styles.xml').data.toString('utf8');
  const xfs = [...(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(st)[1]).matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)].map((m) => m[0]);
  const c = /<c r="I22"([^>]*?)\/?>/.exec(s);
  const id = /numFmtId="(\d+)"/.exec(xfs[Number(/ s="(\d+)"/.exec(c[1])[1])])[1];
  assert.match(new RegExp(`numFmtId="${id}" formatCode="([^"]*)"`).exec(st)[1], /#,##0\.0{7}_-/);
});

// 최종 제출을 막는 점검 — 한도 점검 10줄 중 초과 · 미달이 하나라도 있으면 막는다 (입력 전은 막지 않는다)
test('제출 한도: 초과 · 미달인 줄을 모두 적고, 입력 전은 막지 않는다', () => {
  // plan() 은 정부출연금 100%(75% 초과) · 기업부담금 0%(25% 미달) · 인건비 79.37%(60% 초과) · 현금부담금 입력 전
  const calc = B.compute(plan());
  const keys = B.limitBlocks(calc).map((c) => c.key);
  assert.deepStrictEqual(keys, ['govShare', 'burdenShare', 'personnelShare']);
  assert.ok(!keys.includes('cashShare'), '입력 전(분모 0)은 막지 않는다');
  const msg = B.submitError(calc);
  assert.match(msg, /최종 제출할 수 없습니다/);
  assert.match(msg, /· 정부출연금 \/ 총사업비 100\.00% \(기준 75% 이내 · 초과\)/);
  assert.match(msg, /· 기업부담금 \/ 총사업비 0\.00% \(기준 25% 이상 · 미달\)/);
  assert.match(msg, /· 인건비 \/ 정부출연금 79\.37% \(기준 60% 이내 · 초과\)/);
  assert.strictEqual(B.submitError(B.compute({ rows: {} })), null, '빈 표는 막지 않는다');
});

test('제출 한도: 정부출연금 총액 2억 초과는 금액으로 적는다', () => {
  const calc = B.compute({ rows: {
    personnel: { items: [{ name: '대표', price: 150000000, qty: 1, rate: 100 }] },
    materials: { items: [{ name: '장비', price: 200000000, qty: 1, rate: 1, cash: 100000000 }] },
  } });
  const c = B.limitBlocks(calc).find((x) => x.key === 'govTotal');
  assert.ok(c, '2억 초과');
  assert.match(B.submitError(calc), /· 정부출연금 총액 250,000,000원 \(기준 2억원 이하 · 초과\)/);
});
