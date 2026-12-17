'use strict';
// 처리할 일 요약 · 검토 대기/승인액 계산 (lib/dashboard.js)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildDashboard, buildWork } = require('../lib/dashboard');

const teams = [{ id: 1, name: '가' }, { id: 2, name: '나' }, { id: 3, name: '다' }];
const cats = [
  { id: 'airfare', label: '항공비', perPerson: true },
  { id: 'stay', label: '체류비' },
  { id: 'old', label: '숨긴 항목', active: false },
];
const subs = [
  { team_id: 1, category_id: 'airfare', status: 'approved', amount: 1000, submitted_at: '2026-05-01T00:00:00Z' },
  { team_id: 1, category_id: 'airfare', status: 'approved', amount: 500, submitted_at: '2026-05-02T00:00:00Z' },
  { team_id: 1, category_id: 'stay', status: 'submitted', amount: 700, submitted_at: '2026-06-03T00:00:00Z' },
  { team_id: 2, category_id: 'airfare', status: 'submitted', amount: 900, submitted_at: '2026-05-20T00:00:00Z' },
  { team_id: 2, category_id: 'stay', status: 'needs_fix', amount: 300, submitted_at: '2026-06-01T00:00:00Z' },
];

test('칸마다 검토 대기 건수와 승인액 합을 준다', () => {
  const { matrix } = buildDashboard({ teams, subs, cats, executed: [] });
  const a = matrix[0].cells;
  assert.equal(a.airfare.pending, 0);
  assert.equal(a.airfare.claimed, 1500); // 승인한 두 건의 합
  assert.equal(a.stay.pending, 1);
  assert.equal(a.stay.claimed, 0); // 검토 전 금액은 더하지 않는다
  assert.equal(matrix[1].cells.stay.claimed, 0); // 보완 요청 중인 금액도 더하지 않는다
});

test('처리할 일 — 검토 대기·보완 대기 건수와 가장 오래된 날짜', () => {
  const w = buildWork({ teams, subs, cats });
  assert.equal(w.pending.count, 2);
  assert.equal(w.pending.teams, 2);
  assert.equal(w.pending.oldestAt, '2026-05-20T00:00:00.000Z');
  assert.equal(w.fix.count, 1);
  assert.equal(w.fix.oldestAt, '2026-06-01T00:00:00.000Z');
});

test('처리할 일 — 한 건도 안 낸 팀을 항목별로, 숨긴 항목은 뺀다', () => {
  const w = buildWork({ teams, subs, cats });
  assert.deepEqual(w.missing.map((m) => m.categoryId), ['airfare', 'stay']);
  assert.deepEqual(w.missing[0].teams.map((t) => t.name), ['다']);
  assert.deepEqual(w.missing[1].teams.map((t) => t.name), ['다']);
});

test('처리할 일 — 아무것도 없으면 0건, 날짜는 null', () => {
  const w = buildWork({ teams: [], subs: [], cats });
  assert.equal(w.pending.count, 0);
  assert.equal(w.pending.oldestAt, null);
  assert.deepEqual(w.missing, []);
});
