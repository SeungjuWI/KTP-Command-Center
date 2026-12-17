'use strict';
// 대시보드 매트릭스 계산 — 누적액은 팀이 올린 금액이 아니라 사무국이 인정한 집행액이다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');

const D = require('../lib/dashboard');

const CATS = [
  { id: 'airfare', perPerson: true, personCap: true, maxPersons: 2 },
  { id: 'stay', perPerson: true, personCap: true, maxPersons: 2, month: true },
  { id: 'aitool', amount: true },
  { id: 'plan' },
];
const TEAMS = [{ id: 'T01', name: 'aix', country: '' }, { id: 'T02', name: 'BizCrush', country: '' }];
const SUBS = [
  { team_id: 'T01', category_id: 'airfare', amount: 1850000, status: 'approved' },
  { team_id: 'T01', category_id: 'airfare', amount: 1620000, status: 'submitted' },
  { team_id: 'T01', category_id: 'stay', month: '2026-05', status: 'submitted' },
  { team_id: 'T01', category_id: 'stay', month: '2026-06', status: 'submitted' },
  { team_id: 'T01', category_id: 'aitool', amount: 240000, status: 'needs_fix' },
  { team_id: 'T02', category_id: 'plan', status: 'submitted' },
  { team_id: 'T02', category_id: 'plan', status: 'submitted' },
];

test('집행액을 하나도 적지 않았으면 모든 누적액은 0원이다 (제출 금액을 끌어오지 않는다)', () => {
  const d = D.buildDashboard({ teams: TEAMS, subs: SUBS, cats: CATS, executed: [] });
  assert.strictEqual(d.grandTotal, 0);
  assert.deepStrictEqual(d.categoryTotals, { airfare: 0, stay: 0, aitool: 0, plan: 0 });
  d.matrix.forEach((r) => {
    assert.strictEqual(r.total, 0);
    CATS.forEach((c) => assert.strictEqual(r.cells[c.id].executed, 0));
  });
});

test('팀 누적액 = 그 팀 항목별 집행액의 합, 전체 합계 = 모든 팀의 합', () => {
  const executed = [
    { team_id: 'T01', category_id: 'airfare', amount: 3000000 },
    { team_id: 'T01', category_id: 'aitool', amount: 200000 },
    { team_id: 'T02', category_id: 'plan', amount: 50000 },
    { team_id: 'T99', category_id: 'airfare', amount: 999 }, // 다른 연도 팀 — 빠져야 한다
  ];
  const d = D.buildDashboard({ teams: TEAMS, subs: SUBS, cats: CATS, executed });
  const t1 = d.matrix.find((r) => r.teamId === 'T01');
  const t2 = d.matrix.find((r) => r.teamId === 'T02');
  assert.strictEqual(t1.cells.airfare.executed, 3000000);
  assert.strictEqual(t1.total, 3200000);
  assert.strictEqual(t2.total, 50000);
  assert.strictEqual(d.categoryTotals.airfare, 3000000);
  assert.strictEqual(d.grandTotal, 3250000);
});

test('팀 id 가 숫자/문자열로 섞여 와도 같은 팀으로 본다', () => {
  const d = D.buildDashboard({
    teams: [{ id: 1, name: 'x' }],
    subs: [{ team_id: '1', category_id: 'plan', status: 'submitted' }],
    cats: CATS,
    executed: [{ team_id: '1', category_id: 'plan', amount: 10 }],
  });
  assert.strictEqual(d.matrix[0].cells.plan.submitted, true);
  assert.strictEqual(d.matrix[0].total, 10);
});

test('월별 항목은 기간 필터 없이 전체 기간을 누적한다', () => {
  const d = D.buildDashboard({ teams: TEAMS, subs: SUBS, cats: CATS, executed: [] });
  const t1 = d.matrix.find((r) => r.teamId === 'T01');
  assert.strictEqual(t1.cells.stay.count, 2);
  assert.strictEqual(t1.cells.stay.people, 2);
});

test('윗줄 제출 현황 글자: 인원 상한 → n/최대, 그 외 → n건, 미제출 → 빈칸', () => {
  const d = D.buildDashboard({ teams: TEAMS, subs: SUBS, cats: CATS, executed: [] });
  const t1 = d.matrix.find((r) => r.teamId === 'T01');
  const t2 = d.matrix.find((r) => r.teamId === 'T02');
  assert.strictEqual(D.cellSub(CATS[0], t1.cells.airfare), '2/2');
  assert.strictEqual(D.cellSub(CATS[2], t1.cells.aitool), '1건');
  assert.strictEqual(D.cellSub(CATS[3], t2.cells.plan), '2건');
  assert.strictEqual(D.cellSub(CATS[3], t1.cells.plan), '');
  assert.strictEqual(D.cellSub({ id: 'x', perPerson: true }, { submitted: true, people: 3, count: 3 }), '3명');
});

test('보완 필요 건이 하나라도 있으면 그 칸은 보완필요 상태', () => {
  const d = D.buildDashboard({ teams: TEAMS, subs: SUBS, cats: CATS, executed: [] });
  const t1 = d.matrix.find((r) => r.teamId === 'T01');
  assert.strictEqual(D.cellState(t1.cells.aitool), 'fix');
  assert.strictEqual(D.cellState(t1.cells.airfare), 'done');
  assert.strictEqual(D.cellState(t1.cells.plan), 'none');
});

test('parseAmount: 쉼표·원·공백을 허용하고, 음수·소수·과대값·문자는 거절한다', () => {
  assert.strictEqual(D.parseAmount('1,234,000'), 1234000);
  assert.strictEqual(D.parseAmount('1,234,000원'), 1234000);
  assert.strictEqual(D.parseAmount(' 500 '), 500);
  assert.strictEqual(D.parseAmount(0), 0);
  assert.strictEqual(D.parseAmount(''), 0);
  assert.strictEqual(D.parseAmount(null), 0);
  assert.strictEqual(D.parseAmount(-1), null);
  assert.strictEqual(D.parseAmount('-1'), null);
  assert.strictEqual(D.parseAmount(1.5), null);
  assert.strictEqual(D.parseAmount('12a'), null);
  assert.strictEqual(D.parseAmount(D.MAX_AMOUNT + 1), null);
});

test('진행률 = 제출한 항목 수 / 전체 항목 수 (집행액과 무관)', () => {
  const d = D.buildDashboard({ teams: TEAMS, subs: SUBS, cats: CATS, executed: [] });
  assert.strictEqual(d.matrix.find((r) => r.teamId === 'T01').progress, 75); // 4개 중 3개
  assert.strictEqual(d.matrix.find((r) => r.teamId === 'T02').progress, 25);
  const none = D.buildDashboard({ teams: [{ id: 'X' }], subs: [], cats: CATS, executed: [] });
  assert.strictEqual(none.matrix[0].progress, 0);
});

test('대시보드 CSV: 팀마다 항목별 [제출 상태, 집행액] + 누적 집행액 + 진행률, 끝에 합계 줄', () => {
  const cats = CATS.map((c, n) => ({ ...c, label: ['항공비', '체류비', 'AI 툴 비용', '수정사업계획서'][n] }));
  const d = D.buildDashboard({
    teams: TEAMS, subs: SUBS, cats,
    executed: [{ team_id: 'T01', category_id: 'airfare', amount: 3000000 }],
  });
  const rows = D.dashboardCsvRows({ year: 2026, cats, ...d });
  assert.deepStrictEqual(rows[0], [
    '연도', '팀ID', '선정팀',
    '항공비 제출상태', '항공비 집행액',
    '체류비 제출상태', '체류비 집행액',
    'AI 툴 비용 제출상태', 'AI 툴 비용 집행액',
    '수정사업계획서 제출상태', '수정사업계획서 집행액',
    '누적 집행액', '진행률(%)',
  ]);
  const t1 = rows.find((r) => r[1] === 'T01');
  assert.deepStrictEqual(t1, [
    2026, 'T01', 'aix',
    '제출', 3000000,
    '제출', 0,
    '보완필요', 0,
    '미제출', 0,
    3000000, 75,
  ]);
  const total = rows[rows.length - 1];
  assert.strictEqual(total[2], '항목별 합계');
  assert.deepStrictEqual(total.slice(3), ['', 3000000, '', 0, '', 0, '', 0, 3000000, '']);
});

// ===== 월 필터 (대시보드 머리의 월 선택 — 한 달 또는 전체) =====
test('subMonth — 대상 월이 있으면 그 달, 없으면 제출한 날(한국시간)의 달', () => {
  assert.strictEqual(D.subMonth({ month: '2026-06', submitted_at: '2026-07-01T10:00:00+09:00' }), '2026-06');
  assert.strictEqual(D.subMonth({ month: null, submitted_at: '2026-07-03T16:00:00+09:00' }), '2026-07');
  // UTC 로 6월 30일 16시 = 한국 7월 1일 01시 → 7월
  assert.strictEqual(D.subMonth({ submitted_at: '2026-06-30T16:00:00Z' }), '2026-07');
  assert.strictEqual(D.subMonth({}), '');
});

test('parseMonth — "2026-06" 은 그대로, 잘못된 값·다른 연도·여러 달은 전체(null)', () => {
  assert.strictEqual(D.parseMonth('2026-06', 2026), '2026-06');
  assert.strictEqual(D.parseMonth(' 2026-12 ', 2026), '2026-12');
  assert.strictEqual(D.parseMonth('2026-06'), '2026-06'); // 연도 조건 없이
  assert.strictEqual(D.parseMonth('2025-05', 2026), null);
  assert.strictEqual(D.parseMonth('2026-13', 2026), null);
  assert.strictEqual(D.parseMonth('2026-06,2026-07', 2026), null);
  assert.strictEqual(D.parseMonth('', 2026), null);
  assert.strictEqual(D.parseMonth(undefined, 2026), null);
});

test('filterByMonth — 고른 달의 증빙만 남기고, 전체(null)면 그대로 둔다', () => {
  const subs = [
    { id: 1, month: '2026-05' },
    { id: 2, month: '2026-06' },
    { id: 3, month: null, submitted_at: '2026-06-10T09:00:00+09:00' },
    { id: 4, month: null, submitted_at: '2026-08-10T09:00:00+09:00' },
  ];
  assert.deepStrictEqual(D.filterByMonth(subs, null).map((s) => s.id), [1, 2, 3, 4]);
  assert.deepStrictEqual(D.filterByMonth(subs, '2026-06').map((s) => s.id), [2, 3]);
  assert.deepStrictEqual(D.filterByMonth(subs, '2026-08').map((s) => s.id), [4]);
});

// ===== 집행액 — 달마다 한 칸, 전체는 합 =====
const EXEC = [
  { team_id: 'T01', category_id: 'airfare', month: '', amount: 1000 }, // 월 미지정(예전 누적액)
  { team_id: 'T01', category_id: 'airfare', month: '2026-06', amount: 200 },
  { team_id: 'T01', category_id: 'airfare', month: '2026-07', amount: 30 },
  { team_id: 'T02', category_id: 'aitool', month: '2026-07', amount: 4 },
];

test('filterExecuted — 달을 고르면 그 달 행만, 전체면 월 미지정까지 전부', () => {
  assert.strictEqual(D.filterExecuted(EXEC, null).length, 4);
  assert.deepStrictEqual(D.filterExecuted(EXEC, '2026-07').map((e) => e.amount), [30, 4]);
  assert.deepStrictEqual(D.filterExecuted(EXEC, '2026-05'), []);
  assert.deepStrictEqual(D.filterExecuted(null, '2026-05'), []);
});

test('buildDashboard — 같은 칸의 여러 달은 더한다 (전체 = 합, 한 달 = 그 달만)', () => {
  const all = D.buildDashboard({ teams: TEAMS, subs: [], cats: CATS, executed: D.filterExecuted(EXEC, null) });
  const t1 = all.matrix.find((r) => r.teamId === 'T01');
  assert.strictEqual(t1.cells.airfare.executed, 1230);
  assert.strictEqual(all.grandTotal, 1234);
  const jul = D.buildDashboard({ teams: TEAMS, subs: [], cats: CATS, executed: D.filterExecuted(EXEC, '2026-07') });
  assert.strictEqual(jul.matrix.find((r) => r.teamId === 'T01').total, 30);
  assert.strictEqual(jul.categoryTotals.aitool, 4);
  assert.strictEqual(jul.grandTotal, 34);
});

// ===== 차수 — 한 달을 1차·2차로 나눠 적는다. N월 전체 = 1차 + 2차 =====
test('parseRound — 1·2 만 차수, 나머지는 null(=그 달 전체)', () => {
  assert.strictEqual(D.parseRound('1'), 1);
  assert.strictEqual(D.parseRound(2), 2);
  for (const bad of ['', undefined, null, '0', '3', 'all', '1.5', ' 2x']) {
    assert.strictEqual(D.parseRound(bad), null, String(bad));
  }
});

const EXEC_R = [
  { team_id: 'T01', category_id: 'airfare', month: '2026-09', round: 1, amount: 100 },
  { team_id: 'T01', category_id: 'airfare', month: '2026-09', round: 2, amount: 20 },
  // 차수가 생기기 전에 적은 달 금액 — round 가 없으면 1차로 본다
  { team_id: 'T02', category_id: 'aitool', month: '2026-09', amount: 3 },
  { team_id: 'T01', category_id: 'airfare', month: '2026-10', round: 2, amount: 7 },
];

test('filterExecuted — 차수를 고르면 그 달의 그 차수만, 안 고르면 그 달 1차+2차', () => {
  assert.deepStrictEqual(D.filterExecuted(EXEC_R, '2026-09').map((e) => e.amount), [100, 20, 3]);
  assert.deepStrictEqual(D.filterExecuted(EXEC_R, '2026-09', 1).map((e) => e.amount), [100, 3]);
  assert.deepStrictEqual(D.filterExecuted(EXEC_R, '2026-09', 2).map((e) => e.amount), [20]);
  // 달 없이 차수만 오면 무시 — 전체
  assert.strictEqual(D.filterExecuted(EXEC_R, null, 2).length, 4);
});

test('buildDashboard — N월 전체 집행액 = 1차 + 2차', () => {
  const sep = D.buildDashboard({ teams: TEAMS, subs: [], cats: CATS, executed: D.filterExecuted(EXEC_R, '2026-09') });
  assert.strictEqual(sep.matrix.find((r) => r.teamId === 'T01').cells.airfare.executed, 120);
  const r2 = D.buildDashboard({ teams: TEAMS, subs: [], cats: CATS, executed: D.filterExecuted(EXEC_R, '2026-09', 2) });
  assert.strictEqual(r2.grandTotal, 20);
});
