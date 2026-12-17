'use strict';
// 자료별 쪽 수(layout) 거르기 — 팀 브라우저가 보내는 값이라 모양을 그대로 믿지 않는다.
// 이 값이 틀리면 나중에 "자료 하나만 교체" 할 때 엉뚱한 쪽을 떼어 내게 된다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { docLayoutOf } = require('../lib/categories');

test('정상 layout 은 그대로 통과한다 (id·label·pages 만 남긴다)', () => {
  const out = docLayoutOf([
    { id: '0.0', label: '항공권', pages: 2, extra: 'x' },
    { id: '1.0', label: '법인계좌사본', pages: 1 },
  ]);
  assert.deepStrictEqual(out, [
    { id: '0.0', label: '항공권', pages: 2 },
    { id: '1.0', label: '법인계좌사본', pages: 1 },
  ]);
});

test('JSON 문자열로 와도 읽는다', () => {
  assert.deepStrictEqual(docLayoutOf('[{"id":"0.0","label":"a","pages":3}]'), [{ id: '0.0', label: 'a', pages: 3 }]);
});

test('쪽 수가 정수가 아니거나 0 이하이면 통째로 버린다 (일부만 살리면 쪽 계산이 어긋난다)', () => {
  assert.strictEqual(docLayoutOf([{ id: '0.0', label: 'a', pages: 0 }]), null);
  assert.strictEqual(docLayoutOf([{ id: '0.0', label: 'a', pages: 1.5 }]), null);
  assert.strictEqual(docLayoutOf([{ id: '0.0', label: 'a', pages: '2' }, { id: '0.1', label: 'b' }]), null);
});

test('라벨이 비었거나 빈 배열·이상한 값이면 null', () => {
  assert.strictEqual(docLayoutOf([{ id: '0.0', label: '  ', pages: 1 }]), null);
  assert.strictEqual(docLayoutOf([]), null);
  assert.strictEqual(docLayoutOf(null), null);
  assert.strictEqual(docLayoutOf('not json'), null);
  assert.strictEqual(docLayoutOf({ id: 'x' }), null);
});

test('숫자 문자열 쪽 수는 받아준다 (FormData 로 오면 문자열이다)', () => {
  assert.deepStrictEqual(docLayoutOf([{ id: '0.0', label: 'a', pages: '4' }]), [{ id: '0.0', label: 'a', pages: 4 }]);
});

test('자료 수·쪽 수에 상한이 있다', () => {
  const many = Array.from({ length: 201 }, (_, i) => ({ id: String(i), label: 'a', pages: 1 }));
  assert.strictEqual(docLayoutOf(many), null);
  assert.strictEqual(docLayoutOf([{ id: '0', label: 'a', pages: 100001 }]), null);
});
