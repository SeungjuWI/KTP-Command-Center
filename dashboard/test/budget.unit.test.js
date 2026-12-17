'use strict';
// 사업비 편성내역의 계산식 단위 테스트 — public/budget.js 만 본다 (DOM·서버 없음).
//   node --test test/
//
// 여기서 지키는 약속은 셋이다.
//   1. 소계 = 단가 × 수량 × 산정단위          (인건비의 참여율만 %라 100으로 나눈다)
//   2. 산정단위·참여율을 비워두면 곱의 중립값  (1 · 100%) — 0이 아니다
//   3. 인건비의 정부출연금 비율은 보수·상용임금·일용임금을 합쳐서 본다

const test = require('node:test');
const assert = require('node:assert');
const B = require('../public/budget.js');

// 한 세목에 항목 몇 줄을 넣은 입력값을 만든다
const input = (rows) => ({ leader: '홍길동', writtenAt: '2026-07-01', rows });
const one = (key, item) => input({ [key]: { items: [item], note: '' } });

// ---------------------------------------------------------------- 소계
test('소계 = 단가 × 수량 × 산정단위 (비인건비)', () => {
  const c = B.compute(one('asset', { name: '노트북', price: 1200000, qty: 2, rate: 1 }));
  assert.strictEqual(c.rows.asset.items[0].sum, 2400000);
});

test('소계 = 월급여 × 참여개월 × 참여율% (인건비)', () => {
  const c = B.compute(one('personnel', { name: '홍길동', role: '대표', price: 8000000, qty: 6, rate: 50 }));
  assert.strictEqual(c.rows.personnel.items[0].sum, 24000000); // 800만 × 6 × 0.5
});

test('쉼표·원 표시가 섞인 금액도 숫자로 읽는다', () => {
  const c = B.compute(one('asset', { price: '1,200,000원', qty: '2', rate: '1' }));
  assert.strictEqual(c.rows.asset.items[0].sum, 2400000);
});

test('산정단위는 소수도 쓴다 (2.5식)', () => {
  const c = B.compute(one('supplies', { price: 100000, qty: 2, rate: 2.5 }));
  assert.strictEqual(c.rows.supplies.items[0].sum, 500000);
});

// -------------------------------------------- 비워둔 산정단위 (신고된 버그)
// 곱셈의 중립값은 1이다. 비어 있다고 0으로 두면 단가·수량을 적어도 소계가 통째로 사라진다.
test('산정단위를 비우면 1로 본다 — 소계는 단가 × 수량', () => {
  for (const raw of [undefined, null, '', '   ']) {
    const c = B.compute(one('asset', { name: '노트북', price: 1200000, qty: 2, rate: raw }));
    assert.strictEqual(c.rows.asset.items[0].sum, 2400000, `rate=${JSON.stringify(raw)}`);
    assert.strictEqual(c.rows.asset.items[0].rate, 1);
  }
});

test('인건비 참여율을 비우면 100%로 본다', () => {
  const c = B.compute(one('personnel', { name: '홍길동', price: 8000000, qty: 6, rate: '' }));
  assert.strictEqual(c.rows.personnel.items[0].sum, 48000000);
  assert.strictEqual(c.rows.personnel.items[0].rate, 100);
});

test('산정단위에 0을 직접 적으면 0으로 둔다 (비운 것과 구분한다)', () => {
  const c = B.compute(one('asset', { name: '노트북', price: 1200000, qty: 2, rate: '0' }));
  assert.strictEqual(c.rows.asset.items[0].rate, 0);
  assert.strictEqual(c.rows.asset.items[0].sum, 0);
});

test('수량을 비우면 1로 본다 — 소계는 단가 × 산정단위', () => {
  const c = B.compute(one('asset', { name: '노트북', price: 1200000, qty: '', rate: 3 }));
  assert.strictEqual(c.rows.asset.items[0].qty, 1);
  assert.strictEqual(c.rows.asset.items[0].sum, 3600000);
});

test('수량·산정단위를 둘 다 비우면 소계는 단가 그대로', () => {
  const c = B.compute(one('asset', { name: '노트북', price: 1200000 }));
  assert.strictEqual(c.rows.asset.items[0].sum, 1200000);
});

test('인건비도 참여 개월 수를 비우면 1개월로 본다', () => {
  const c = B.compute(one('personnel', { name: '홍길동', price: 8000000 }));
  assert.strictEqual(c.rows.personnel.items[0].qty, 1);
  assert.strictEqual(c.rows.personnel.items[0].rate, 100);
  assert.strictEqual(c.rows.personnel.items[0].sum, 8000000);
});

test('수량에 0을 직접 적으면 0으로 둔다', () => {
  const c = B.compute(one('asset', { name: '노트북', price: 1200000, qty: '0' }));
  assert.strictEqual(c.rows.asset.items[0].qty, 0);
  assert.strictEqual(c.rows.asset.items[0].sum, 0);
});

// 단가는 1로 채우지 않는다 — 채우면 아무것도 안 적은 줄이 1원짜리 항목이 된다
test('단가를 비우면 0 — 소계도 0', () => {
  const c = B.compute(one('asset', { name: '노트북', qty: 5, rate: 2 }));
  assert.strictEqual(c.rows.asset.items[0].price, 0);
  assert.strictEqual(c.rows.asset.items[0].sum, 0);
});

test('새로 만든 빈 줄은 수량·산정단위가 1로 채워져 있다', () => {
  const it = B.blankItem(B.ROW_BY_KEY.asset);
  assert.strictEqual(it.qty, 1);
  assert.strictEqual(it.rate, 1);
  assert.strictEqual(it.price, 0);
});

test('모든 세목에서 산정단위를 비워도 소계가 나온다', () => {
  for (const r of B.ROWS) {
    const c = B.compute(one(r.key, { name: '테스트', price: 1000000, qty: 2 }));
    const it = c.rows[r.key].items[0];
    const expect = r.personnel ? 1000000 * 2 : 1000000 * 2; // 인건비는 참여율 100% = ×1
    assert.strictEqual(it.sum, expect, `${r.group}·${r.item} 의 소계`);
  }
});

// 수량·산정단위가 1로 채워지므로, 그 1 때문에 빈 줄이 "적은 줄"로 둔갑하면 안 된다.
// (둔갑하면 세목마다 빈 줄이 쌓여 표가 저절로 자란다)
test('빈 줄은 수량·산정단위 기본값이 채워져도 저장 대상이 아니다', () => {
  for (const raw of [{}, { name: '', price: '', qty: '', rate: '' }, { qty: '3' }, { rate: '2' }]) {
    const d = B.trim(one('asset', raw));
    assert.strictEqual(d.rows.asset.items.length, 0, JSON.stringify(raw));
  }
});

test('화면에서 만든 빈 줄을 그대로 저장해도 아무 줄도 남지 않는다', () => {
  const rows = {};
  for (const r of B.ROWS) rows[r.key] = { items: [B.blankItem(r), B.blankItem(r)], note: '' };
  const d = B.trim({ rows });
  for (const r of B.ROWS) {
    assert.strictEqual(d.rows[r.key].items.length, 0, `${r.group}·${r.item}`);
  }
});

test('한 칸이라도 적으면 저장된다', () => {
  for (const raw of [{ name: '노트북' }, { price: 5000 }, { inkind: 1000 }, { cash: 1000 }]) {
    const d = B.trim(one('asset', raw));
    assert.strictEqual(d.rows.asset.items.length, 1, JSON.stringify(raw));
  }
});

// ------------------------------------------------- 정부출연금 = 소계 - 부담금
test('정부출연금 = 소계 - 현물 - 현금', () => {
  const c = B.compute(one('asset', { price: 1000000, qty: 1, rate: 1, inkind: 200000, cash: 100000 }));
  assert.strictEqual(c.rows.asset.items[0].gov, 700000);
});

test('부담금이 소계보다 크면 저장을 막는다', () => {
  const c = B.compute(one('asset', { price: 100000, qty: 1, rate: 1, inkind: 500000 }));
  assert.strictEqual(c.valid, false);
  assert.strictEqual(c.over.length, 1);
  assert.match(B.saveError(c), /소계보다 큽니다/);
});

// ------------------------------------------- 인건비 정부출연금 비율 (합산)
// 보수·상용임금·일용임금은 '인건비' 한 목이다. 비율도 셋을 합쳐서 한 칸으로 본다
// (원본 엑셀도 O17:O19 를 병합해 하나로 보여준다).
test('인건비 비율은 보수·상용임금·일용임금을 합쳐서 낸다', () => {
  const c = B.compute(input({
    personnel:    { items: [{ price: 1000000, qty: 1, rate: 100 }] }, // 100만
    personnelReg: { items: [{ price: 2000000, qty: 1, rate: 100 }] }, // 200만
    personnelDay: { items: [{ price: 3000000, qty: 1, rate: 100 }] }, // 300만
    asset:        { items: [{ price: 4000000, qty: 1, rate: 1 }] },   // 400만
  }));
  assert.strictEqual(c.gov, 10000000);
  assert.strictEqual(c.groups['인건비'], 6000000);
  // 인건비 셋은 같은 값(합산 비율 60%)을 쓴다
  assert.strictEqual(c.groupShare['인건비'], 0.6);
  for (const k of ['personnel', 'personnelReg', 'personnelDay']) {
    assert.strictEqual(c.rows[k].shareValue, 0.6, `${k} 의 표시 비율`);
  }
});

test('인건비가 아닌 세목은 세목별 비율을 그대로 쓴다', () => {
  const c = B.compute(input({
    personnel: { items: [{ price: 5000000, qty: 1, rate: 100 }] },
    rent:      { items: [{ price: 3000000, qty: 1, rate: 1 }] },
    asset:     { items: [{ price: 2000000, qty: 1, rate: 1 }] },
  }));
  assert.strictEqual(c.rows.rent.shareValue, 0.3);
  assert.strictEqual(c.rows.asset.shareValue, 0.2);
  assert.strictEqual(c.rows.rent.shareValue, c.rows.rent.govShare);
});

test('세목별 govShare 는 합산과 별개로 남아 있다', () => {
  const c = B.compute(input({
    personnel:    { items: [{ price: 1000000, qty: 1, rate: 100 }] },
    personnelReg: { items: [{ price: 3000000, qty: 1, rate: 100 }] },
  }));
  assert.strictEqual(c.rows.personnel.govShare, 0.25);
  assert.strictEqual(c.rows.personnelReg.govShare, 0.75);
  assert.strictEqual(c.rows.personnel.shareValue, 1);
});

test('어느 그룹이 합산 대상인지 알려준다', () => {
  assert.strictEqual(B.isGroupShare('인건비'), true);
  assert.strictEqual(B.isGroupShare('운영비'), false);
  assert.strictEqual(B.isGroupShare('유형자산'), false);
});

test('정부출연금이 0이면 비율은 0 (0으로 나누지 않는다)', () => {
  const c = B.compute(B.blank());
  assert.strictEqual(c.groupShare['인건비'], 0);
  assert.strictEqual(c.rows.personnel.shareValue, 0);
});

// -------------------------------------------------------- 한도 자동점검
test('인건비 60% 한도는 세 세목을 합쳐서 본다', () => {
  const c = B.compute(input({
    personnel:    { items: [{ price: 3000000, qty: 1, rate: 100 }] },
    personnelReg: { items: [{ price: 3000000, qty: 1, rate: 100 }] },
    asset:        { items: [{ price: 4000000, qty: 1, rate: 1 }] },
  }));
  const chk = c.checks.find((x) => x.key === 'personnelShare');
  assert.strictEqual(chk.value, 0.6);
  assert.strictEqual(chk.verdict, 'ok'); // 60% 딱 맞으면 적합
});

test('재료비가 정부출연금의 60% 를 넘으면 초과로 잡는다 (오픈그래프랩스 1.73억 / 2억)', () => {
  const c = B.compute(input({
    materials: { items: [{ price: 173000000, qty: 1, rate: 1 }] },
    supplies:  { items: [{ price: 27000000, qty: 1, rate: 1 }] },
  }));
  const chk = c.checks.find((x) => x.key === 'materialsShare');
  assert.strictEqual(chk.value, 0.865);
  assert.strictEqual(chk.verdict, 'over');
});

test('재료비 60% 딱 맞으면 적합', () => {
  const c = B.compute(input({
    materials: { items: [{ price: 60000000, qty: 1, rate: 1 }] },
    supplies:  { items: [{ price: 40000000, qty: 1, rate: 1 }] },
  }));
  assert.strictEqual(c.checks.find((x) => x.key === 'materialsShare').verdict, 'ok');
});

test('정부출연금 2억 초과는 초과로 잡는다', () => {
  const c = B.compute(one('asset', { price: 300000000, qty: 1, rate: 1 }));
  assert.strictEqual(c.checks.find((x) => x.key === 'govTotal').verdict, 'over');
});

// ------------------------------------------------------------ 예전 저장본
test('예전 모양(people/gov/inkind/cash)도 금액이 사라지지 않는다', () => {
  const c = B.compute(input({
    personnel: { people: [{ name: '홍길동', amount: 5000000 }], gov: 0, inkind: 0, cash: 0 },
  }));
  assert.strictEqual(c.rows.personnel.sum, 5000000);
});

test('예전 저장본의 세목 부담금도 합이 유지된다', () => {
  const c = B.compute(input({ supplies: { gov: 1000000, inkind: 300000, cash: 200000 } }));
  assert.strictEqual(c.rows.supplies.sum, 1500000);
  assert.strictEqual(c.rows.supplies.gov, 1000000);
});

// -------------------------------------------- 소수점 (2026-11 사무국 요청: 열째 자리까지)
test('수량·산정단위·참여율은 소수점 열째 자리까지 그대로 둔다', () => {
  const c = B.compute(one('supplies', { price: 1000000, qty: '2.1234567891', rate: '0.3333333333' }));
  const it = c.rows.supplies.items[0];
  assert.strictEqual(it.qty, 2.1234567891);
  assert.strictEqual(it.rate, 0.3333333333);
  assert.strictEqual(it.sum, Math.round(1000000 * 2.1234567891 * 0.3333333333));
  const p = B.compute(one('personnel', { name: '홍길동', price: 8000000, qty: 6, rate: '62.1234567891' }));
  assert.strictEqual(p.rows.personnel.items[0].rate, 62.1234567891);
});

test('저장된 숫자 0.0000001 이 지수 표기(1e-7) 때문에 17 로 바뀌지 않는다', () => {
  assert.strictEqual(B.count(0.0000001, 100), 0.0000001);
  assert.strictEqual(B.countOr(1e-7, 100, 1), 0.0000001);
  const c = B.compute(one('supplies', { price: 100000, qty: 1, rate: 0.0000001 }));
  assert.strictEqual(c.rows.supplies.items[0].rate, 0.0000001);
});

test('반올림은 한 번만, 적은 십진수 그대로 (CodeRabbit 지적)', () => {
  assert.strictEqual(B.countOr(4.99e-11, 100, 1), 0);           // 열두째 자리에서 먼저 올리지 않는다
  assert.strictEqual(B.count('1.00500000005', 100000), 1.0050000001); // 부동소수 오차로 내려가지 않는다
  assert.strictEqual(B.count('9.99999999995', 100), 10);
  assert.strictEqual(B.count('62.5', 100), 62.5);
  assert.strictEqual(B.count('.5', 100), 0.5);
});

test('열한째 자리부터는 반올림한다', () => {
  assert.strictEqual(B.count('1.12345678915', 100), 1.1234567892);
  assert.strictEqual(B.count('0.00000000004', 100), 0);
});

test('수량 글자는 정수면 정수로, 소수면 적은 자리까지 보인다', () => {
  assert.strictEqual(B.qtyText(6), '6');
  assert.strictEqual(B.qtyText(62.5), '62.5');
  assert.strictEqual(B.qtyText(2.1234567891), '2.1234567891');
  // 아주 작은 소수도 지수 표기(1e-7) 없이
  assert.strictEqual(B.qtyText(0.0000001), '0.0000001');
  assert.strictEqual(B.qtyText(B.count('0.0000000001', 100)), '0.0000000001');
});

// -------------------------------------------- 단가 소수점 (2026-11 사무국 요청)
// 엑셀에는 단가 7,899,188.29원이 들어가 소계가 43,840,495원인데,
// 단가를 원 단위로 자르면 43,840,493원이 되어 2원이 어긋났다.
test('단가도 소수점 열째 자리까지 받는다 — 엑셀과 소계가 같다', () => {
  const c = B.compute(one('personnel', { name: '박재민', role: '대표', price: '7,899,188.29', qty: 5.55, rate: 100 }));
  const it = c.rows.personnel.items[0];
  assert.strictEqual(it.price, 7899188.29);
  assert.strictEqual(it.sum, 43840495);
});

test('단가는 열한째 자리부터 반올림, 음수·글자는 0', () => {
  assert.strictEqual(B.unitPrice('1000.12345678915'), 1000.1234567892);
  assert.strictEqual(B.unitPrice('1,200,000원'), 1200000);
  assert.strictEqual(B.unitPrice('-5000'), 0); // 음수는 받지 않는다
  assert.strictEqual(B.unitPrice(-5000), 0);
  assert.strictEqual(B.unitPrice(''), 0);
  assert.strictEqual(B.unitPrice('abc'), 0);
  assert.strictEqual(B.unitPrice('9999999999999'), B.MAX_AMOUNT);
});

test('단가 글자 — 세 자리 쉼표 + 적은 소수 자리까지', () => {
  assert.strictEqual(B.priceText(7899188.29), '7,899,188.29');
  assert.strictEqual(B.priceText(8000000), '8,000,000');
  assert.strictEqual(B.priceText(1000.1234567891), '1,000.1234567891');
  assert.strictEqual(B.priceText(0.0000001), '0.0000001');
  assert.strictEqual(B.priceText(0), '0');
});

test('산출근거 글에도 단가의 소수가 그대로 나온다', () => {
  const r = B.ROW_BY_KEY.personnel;
  const c = B.compute(one('personnel', { name: '박재민', role: '대표', price: '7899188.29', qty: 5.55, rate: 100 }));
  assert.strictEqual(B.itemText(r, c.rows.personnel.items[0]), '박재민(대표) 7,899,188.29원 × 5.55개월 × 100%');
});
