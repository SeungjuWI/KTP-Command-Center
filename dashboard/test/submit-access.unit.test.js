'use strict';
// 팀별 증빙 제출 권한 규칙 단위 테스트 — lib/categories.js accessFor 만 본다 (DB 없음).
//   node --test test/
//
// 여기서 지키는 약속.
//   1. 제출 기한이 지나면 닫힌다
//   2. 단, 그 항목에 보완 요청을 받은 팀은 기한이 지나도 열린다 (다시 고쳐 내야 하니까)
//   3. 사무국이 '잠그기' 하면 기간 안이어도 닫히고, '열기' 하면 기간 밖이어도 열린다
//   4. 비활성화(팀에게 숨긴) 항목은 무엇으로도 열리지 않는다

const test = require('node:test');
const assert = require('node:assert');
const { accessFor } = require('../lib/categories.js');

const cat = (o) => ({ id: 'airfare', teamVisible: true, openFrom: null, openUntil: '2026-08-31', ...o });
const IN = '2026-08-20';
const AFTER = '2026-09-05';

test('기한 안이면 열리고, 지나면 닫힌다', () => {
  assert.deepStrictEqual(accessFor(cat(), {}, IN), { open: true, reason: 'period' });
  assert.deepStrictEqual(accessFor(cat(), {}, AFTER), { open: false, reason: 'closed' });
});

test('마감일 당일까지는 열려 있다', () => {
  assert.strictEqual(accessFor(cat(), {}, '2026-08-31').open, true);
});

test('기한이 지나도 보완 요청을 받은 팀은 열린다', () => {
  assert.deepStrictEqual(accessFor(cat(), { needsFix: true }, AFTER), { open: true, reason: 'fix' });
});

test('시작 전에는 보완 요청이 있어도 열지 않는다', () => {
  const c = cat({ openFrom: '2026-10-01', openUntil: null });
  assert.deepStrictEqual(accessFor(c, { needsFix: true }, AFTER), { open: false, reason: 'before' });
});

test('사무국이 잠그면 기간 안·보완 대상이어도 닫힌다', () => {
  assert.deepStrictEqual(accessFor(cat(), { override: 'locked' }, IN), { open: false, reason: 'locked' });
  assert.strictEqual(accessFor(cat(), { override: 'locked', needsFix: true }, AFTER).open, false);
});

test('사무국이 열면 기한이 지나도 열린다', () => {
  assert.deepStrictEqual(accessFor(cat(), { override: 'open' }, AFTER), { open: true, reason: 'opened' });
});

test('비활성화 항목은 사무국이 열어도 닫혀 있다', () => {
  const c = cat({ teamVisible: false });
  assert.deepStrictEqual(accessFor(c, { override: 'open' }, IN), { open: false, reason: 'hidden' });
});

test('기간을 정하지 않은 항목은 늘 열려 있다', () => {
  assert.strictEqual(accessFor(cat({ openUntil: null }), {}, AFTER).open, true);
});
