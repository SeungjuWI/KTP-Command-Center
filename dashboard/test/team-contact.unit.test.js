'use strict';
// 팀에게 결과를 알릴 때 누구에게 보낼지 고르는 규칙.
//
// 사업계획 변경신청 승인·보완요청은 협약 당사자인 **대표 한 사람**에게만 보낸다.
// 명단 전원에게 보내면 (1) 인턴·계약직까지 사업비 변경 내역을 받고,
// (2) Resend 는 수신자 1명을 1건으로 세므로 3명이면 3건이 차감된다.
// 나머지 팀원은 팀 화면의 빨간 점으로 확인한다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');

const { pickLead, pickRecipients } = require('../lib/teamContact.js');

const M = (o) => ({ name: '', email: '', job_title: '', sort_order: 0, ...o });

test('직책이 대표인 사람에게 보낸다', () => {
  assert.deepStrictEqual(pickLead([
    M({ email: 'ceo@t.com', job_title: '대표', sort_order: 1 }),
    M({ email: 'cto@t.com', job_title: 'CTO', sort_order: 2 }),
  ]), ['ceo@t.com']);
});

test('대표이사 · CEO 처럼 적어도 알아본다', () => {
  assert.deepStrictEqual(pickLead([M({ email: 'a@t.com', job_title: '대표이사' })]), ['a@t.com']);
  assert.deepStrictEqual(pickLead([M({ email: 'b@t.com', job_title: 'CEO' })]), ['b@t.com']);
  assert.deepStrictEqual(pickLead([M({ email: 'c@t.com', job_title: ' 공동대표 ' })]), ['c@t.com']);
});

test('부대표는 대표가 아니다', () => {
  // '부대표' 안에 '대표' 가 들어 있어 그냥 훑으면 걸린다
  assert.deepStrictEqual(pickLead([
    M({ email: 'vice@t.com', job_title: '부대표', sort_order: 1 }),
    M({ email: 'ceo@t.com', job_title: '대표', sort_order: 2 }),
  ]), ['ceo@t.com']);
});

test('공동대표가 둘이면 둘 다 보낸다', () => {
  assert.deepStrictEqual(pickLead([
    M({ email: 'a@t.com', job_title: '공동대표', sort_order: 1 }),
    M({ email: 'b@t.com', job_title: '공동대표', sort_order: 2 }),
    M({ email: 'c@t.com', job_title: '연구원', sort_order: 3 }),
  ]), ['a@t.com', 'b@t.com']);
});

// 팀이 직책을 안 적었거나 대표 칸에 이메일이 비어 있을 수 있다.
// 그때 아무에게도 안 보내면 승인 통지가 소리 없이 사라진다 —
// 명단 맨 위(관례상 대표) 한 사람으로 대신한다. 어느 쪽이든 **한 명**이다.
test('대표가 없으면 명단 맨 위 한 사람에게 보낸다', () => {
  assert.deepStrictEqual(pickLead([
    M({ email: 'second@t.com', job_title: '연구원', sort_order: 2 }),
    M({ email: 'first@t.com', job_title: '개발', sort_order: 1 }),
  ]), ['first@t.com']);
});

test('대표는 있는데 이메일이 비었으면 다음 사람으로 넘어간다', () => {
  assert.deepStrictEqual(pickLead([
    M({ email: '', job_title: '대표', sort_order: 1 }),
    M({ email: 'cto@t.com', job_title: 'CTO', sort_order: 2 }),
  ]), ['cto@t.com']);
});

test('쓸 수 있는 주소가 하나도 없으면 아무에게도 보내지 않는다', () => {
  assert.deepStrictEqual(pickLead([M({ email: '010-1234-5678', job_title: '대표' })]), []);
  assert.deepStrictEqual(pickLead([]), []);
  assert.deepStrictEqual(pickLead(null), []);
});

test('명단 전원에게 보내지 않는다 — 한 통에 한 명(공동대표만 예외)', () => {
  const roster = [
    M({ email: 'ceo@t.com', job_title: '대표', sort_order: 1 }),
    M({ email: 'cto@t.com', job_title: 'CTO', sort_order: 2 }),
    M({ email: 'fe@t.com', job_title: '프론트엔드', sort_order: 3 }),
  ];
  assert.strictEqual(pickLead(roster).length, 1, 'Resend 는 수신자 수만큼 차감한다');
});

// ---- 대표 + 신청인 ----
// 결과를 알릴 사람은 둘이다. 협약 당사자인 **대표**와, 그 신청서를 실제로 쓴 **신청인**.
// 신청서의 '신청인' 칸은 이름만 적는 자리라, 명단에서 같은 이름을 찾아 이메일을 꺼낸다.
const ROSTER = [
  M({ name: '홍길동', email: 'ceo@t.com', job_title: '대표', sort_order: 1 }),
  M({ name: '김서연', email: 'cto@t.com', job_title: 'CTO', sort_order: 2 }),
  M({ name: 'Emily Carter', email: 'fe@t.com', job_title: '프론트엔드', sort_order: 3 }),
];

test('대표와 신청인이 다르면 둘 다 받는다 (대표 먼저)', () => {
  assert.deepStrictEqual(pickRecipients(ROSTER, '김서연'), ['ceo@t.com', 'cto@t.com']);
});

test('대표가 직접 썼으면 한 명이다 — 같은 사람에게 두 번 보내지 않는다', () => {
  assert.deepStrictEqual(pickRecipients(ROSTER, '홍길동'), ['ceo@t.com']);
});

test('신청인 이름의 띄어쓰기는 무시하고 찾는다', () => {
  // 신청서에 '홍 길동' 처럼 적어도 명단의 '홍길동' 을 찾아야 한다
  assert.deepStrictEqual(pickRecipients(ROSTER, ' 홍 길동 '), ['ceo@t.com']);
  assert.deepStrictEqual(pickRecipients(ROSTER, 'emily carter'), ['ceo@t.com', 'fe@t.com']);
});

test('명단에 없는 이름이면 대표에게만 간다', () => {
  assert.deepStrictEqual(pickRecipients(ROSTER, '외부대행사 김대리'), ['ceo@t.com']);
  assert.deepStrictEqual(pickRecipients(ROSTER, ''), ['ceo@t.com']);
  assert.deepStrictEqual(pickRecipients(ROSTER, null), ['ceo@t.com']);
});

test('신청인은 있는데 이메일이 비었으면 대표만 남는다', () => {
  const r = [
    M({ name: '홍길동', email: 'ceo@t.com', job_title: '대표', sort_order: 1 }),
    M({ name: '김서연', email: '', job_title: 'CTO', sort_order: 2 }),
  ];
  assert.deepStrictEqual(pickRecipients(r, '김서연'), ['ceo@t.com']);
});

test('대표를 못 찾아도 신청인은 받는다', () => {
  const r = [
    M({ name: '김서연', email: 'cto@t.com', job_title: 'CTO', sort_order: 2 }),
    M({ name: '박하늘', email: 'dev@t.com', job_title: '개발', sort_order: 3 }),
  ];
  // 대표가 없으면 명단 맨 위(김서연)가 대타 + 신청인 박하늘
  assert.deepStrictEqual(pickRecipients(r, '박하늘'), ['cto@t.com', 'dev@t.com']);
});

test('쓸 수 있는 주소가 없으면 아무에게도 보내지 않는다', () => {
  assert.deepStrictEqual(pickRecipients([], '홍길동'), []);
  assert.deepStrictEqual(pickRecipients(null, '홍길동'), []);
});

test('많아야 두 명이다 — 하루 한도를 지키는 선', () => {
  assert.ok(pickRecipients(ROSTER, '김서연').length <= 2);
  assert.ok(pickRecipients(ROSTER, 'Emily Carter').length <= 2);
});
