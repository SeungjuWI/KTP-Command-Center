'use strict';
// 대시보드 집행액 통합 테스트 — 사무국이 칸에 적은 집행액이 저장되고
// 대시보드 누적액·합계에 바로 반영되는지 실제 HTTP 왕복으로 확인한다 (mock DB · 인증 우회).
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

let proc, base;

const call = (p, method, body) =>
  fetch(`${base}${p}`, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
const dash = async () => (await call('/api/admin/dashboard')).json();
// 집행액은 달·차수마다 적는다 — 따로 안 주면 2026년 6월 1차 칸
const put = (teamId, categoryId, amount, month = '2026-06', round = 1) =>
  call('/api/admin/executed', 'PUT', { teamId, categoryId, amount, month, round });
const dashM = async (m) => (await call(`/api/admin/dashboard?month=${m}`)).json();
const dashR = async (m, r) => (await call(`/api/admin/dashboard?month=${m}&round=${r}`)).json();
const row = (d, id) => d.matrix.find((r) => String(r.teamId) === String(id));

test.before(async () => {
  ({ proc, base } = await startServer({
    ready: `/api/admin/dashboard`,
  }));
});

test.after(() => { if (proc) proc.kill(); });

test('처음에는 제출 금액이 있어도 누적액은 모두 0원이다', async () => {
  const d = await dash();
  assert.ok(d.matrix.length > 0);
  assert.strictEqual(d.grandTotal, 0);
  assert.strictEqual(d.summary.totalAmount, 0);
  d.matrix.forEach((r) => assert.strictEqual(r.total, 0));
  // 제출 현황(윗줄)은 그대로 살아 있다
  assert.strictEqual(row(d, 1).cells.airfare.submitted, true);
  assert.strictEqual(row(d, 1).cells.airfare.executed, 0);
});

test('집행액을 적으면 저장되고 팀 누적액·항목 합계·전체 합계에 바로 반영된다', async () => {
  let r = await put(1, 'airfare', '3,470,000');
  assert.strictEqual(r.status, 200);
  assert.strictEqual((await r.json()).amount, 3470000);
  r = await put(1, 'aitool', 240000);
  assert.strictEqual(r.status, 200);
  r = await put(2, 'airfare', 1000000);
  assert.strictEqual(r.status, 200);

  const d = await dash();
  assert.strictEqual(row(d, 1).cells.airfare.executed, 3470000);
  assert.strictEqual(row(d, 1).total, 3710000);
  assert.strictEqual(row(d, 2).total, 1000000);
  assert.strictEqual(d.categoryTotals.airfare, 4470000);
  assert.strictEqual(d.grandTotal, 4710000);
  assert.strictEqual(d.summary.totalAmount, 4710000);
});

test('같은 칸을 다시 적으면 새 줄이 아니라 덮어쓴다 (0원으로 되돌리기 포함)', async () => {
  await put(1, 'airfare', 100);
  let d = await dash();
  assert.strictEqual(row(d, 1).cells.airfare.executed, 100);
  await put(1, 'airfare', 0);
  d = await dash();
  assert.strictEqual(row(d, 1).cells.airfare.executed, 0);
  assert.strictEqual(row(d, 1).total, 240000);
});

test('잘못된 금액·없는 팀·없는 항목은 거절하고 값을 바꾸지 않는다', async () => {
  const before = await dash();
  for (const bad of [-1, 1.5, 'abc', 1e13]) {
    const r = await put(1, 'aitool', bad);
    assert.strictEqual(r.status, 400, `금액 ${bad}`);
  }
  assert.strictEqual((await put('nope', 'aitool', 1)).status, 404);
  assert.strictEqual((await put(1, 'nope', 1)).status, 404);
  const after = await dash();
  assert.strictEqual(after.grandTotal, before.grandTotal);
});

test('달 없이·잘못된 달로 집행액을 적으면 거절한다 (전체는 달별 합이라 고칠 수 없다)', async () => {
  const before = await dash();
  for (const bad of [undefined, '', '2026-13', '2026-6', 'all']) {
    const r = await call('/api/admin/executed', 'PUT', { teamId: 1, categoryId: 'aitool', amount: 5, month: bad, round: 1 });
    assert.strictEqual(r.status, 400, `달 ${bad}`);
  }
  assert.strictEqual((await dash()).grandTotal, before.grandTotal);
});

test('진행률이 다시 내려온다', async () => {
  const d = await dash();
  d.matrix.forEach((r) => assert.ok(Number.isInteger(r.progress) && r.progress >= 0 && r.progress <= 100));
});

test('대시보드 CSV 는 지금 대시보드(집행액 기준)를 그대로 내려준다', async () => {
  await put(3, 'aitool', 123456);
  const r = await call('/api/admin/dashboard.csv');
  assert.strictEqual(r.status, 200);
  assert.match(r.headers.get('content-type'), /text\/csv/);
  const text = (await r.text()).replace(/^﻿/, '');
  const lines = text.split('\r\n');
  assert.match(lines[0], /"선정팀".*"항공비 집행액".*"누적 집행액","진행률\(%\)"/);
  const t3 = lines.find((l) => l.includes('"핀테크브릿지"'));
  assert.ok(t3.includes('"123456"'), t3);
  assert.match(lines[lines.length - 1], /"항목별 합계"/);
});

test('month 로 한 달을 고르면 제출 현황·진행률·집행액 모두 그 달 기준', async () => {
  const all = await dash();
  const jun = await dashM('2026-06');
  const jul = await dashM('2026-07');
  assert.strictEqual(jun.selectedMonth, '2026-06');
  assert.strictEqual(all.selectedMonth, '');
  // 팀1 체류비는 6월 2건 → 7월엔 없음
  assert.strictEqual(row(jun, 1).cells.stay.count, 2);
  assert.strictEqual(row(jul, 1).cells.stay.submitted, false);
  // 지금까지 적은 집행액은 전부 6월 칸 → 6월 = 전체, 7월 = 0
  assert.strictEqual(jun.grandTotal, all.grandTotal);
  assert.strictEqual(jul.grandTotal, 0);
});

test('달마다 따로 저장되고, 전체는 모든 달의 합이다', async () => {
  const before = await dash();
  const jul0 = row(await dashM('2026-07'), 5).cells.airfare.executed;
  assert.strictEqual((await put(5, 'airfare', 700, '2026-07')).status, 200);
  assert.strictEqual((await put(5, 'airfare', 300, '2026-08')).status, 200);
  const jul = await dashM('2026-07');
  const aug = await dashM('2026-08');
  const all = await dash();
  assert.strictEqual(row(jul, 5).cells.airfare.executed, jul0 + 700);
  assert.strictEqual(row(aug, 5).cells.airfare.executed, 300);
  assert.strictEqual(row(aug, 5).total, 300);
  // 7월 칸을 고쳐도 8월 칸은 그대로
  await put(5, 'airfare', 50, '2026-07');
  assert.strictEqual(row(await dashM('2026-08'), 5).cells.airfare.executed, 300);
  assert.strictEqual(row(await dashM('2026-07'), 5).cells.airfare.executed, 50);
  // 전체 = 6월 + 7월 + 8월 …
  const all2 = await dash();
  assert.strictEqual(all.grandTotal, before.grandTotal + jul0 + 700 + 300);
  assert.strictEqual(row(all2, 5).cells.airfare.executed,
    row(await dashM('2026-06'), 5).cells.airfare.executed + 50 + 300);
});

test('다른 연도의 달·잘못된 달은 전체로 본다', async () => {
  const all = await dash();
  for (const m of ['2025-06', '2026-13', 'x']) {
    const d = await dashM(m);
    assert.strictEqual(d.selectedMonth, '', m);
    assert.strictEqual(d.grandTotal, all.grandTotal, m);
  }
});

test('대시보드 CSV 도 month 를 따른다', async () => {
  const r = await call('/api/admin/dashboard.csv?month=2026-07');
  assert.match(decodeURIComponent(r.headers.get('content-disposition')), / 7월 /);
  const text = (await r.text()).replace(/^\uFEFF/, '');
  const t1 = text.split('\r\n').find((l) => l.includes('"뉴런에이아이"'));
  assert.ok(t1, text);
  // 팀1 은 7월에 낸 게 없다 → 모든 칸이 미제출
  assert.ok(!/"제출"|"보완필요"/.test(t1), t1);
});

// ===== 차수 — 한 달을 1차·2차로 나눠 적는다 =====
test('차수 없이·잘못된 차수로 집행액을 적으면 거절한다 (N월 전체는 1차+2차 합이라 고칠 수 없다)', async () => {
  const before = await dash();
  for (const bad of [undefined, '', 0, 3, 'all']) {
    const r = await call('/api/admin/executed', 'PUT', { teamId: 1, categoryId: 'aitool', amount: 5, month: '2026-09', round: bad });
    assert.strictEqual(r.status, 400, `차수 ${bad}`);
  }
  assert.strictEqual((await dash()).grandTotal, before.grandTotal);
});

test('1차·2차는 따로 저장되고, N월 전체는 1차 + 2차다', async () => {
  assert.strictEqual((await put(2, 'aitool', 1000, '2026-09', 1)).status, 200);
  assert.strictEqual((await put(2, 'aitool', 250, '2026-09', 2)).status, 200);
  const r1 = await dashR('2026-09', 1);
  const r2 = await dashR('2026-09', 2);
  const sep = await dashM('2026-09');
  assert.strictEqual(r1.selectedRound, 1);
  assert.strictEqual(sep.selectedRound, 0, '차수를 안 고르면 0 (그 달 전체)');
  assert.strictEqual(row(r1, 2).cells.aitool.executed, 1000);
  assert.strictEqual(row(r2, 2).cells.aitool.executed, 250);
  assert.strictEqual(row(sep, 2).cells.aitool.executed, 1250);
  // 2차를 고쳐도 1차는 그대로
  await put(2, 'aitool', 50, '2026-09', 2);
  assert.strictEqual(row(await dashR('2026-09', 1), 2).cells.aitool.executed, 1000);
  assert.strictEqual(row(await dashM('2026-09'), 2).cells.aitool.executed, 1050);
});

test('달 없이 차수만 주면 무시하고 전체를 보여준다', async () => {
  const all = await dash();
  const d = await (await call('/api/admin/dashboard?round=2')).json();
  assert.strictEqual(d.selectedRound, 0);
  assert.strictEqual(d.grandTotal, all.grandTotal);
});

test('대시보드 CSV 파일명에 차수가 붙는다', async () => {
  const r = await call('/api/admin/dashboard.csv?month=2026-09&round=2');
  assert.match(decodeURIComponent(r.headers.get('content-disposition')), / 9월 2차 /);
});
