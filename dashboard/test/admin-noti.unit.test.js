'use strict';
// 사무국 상단바 알림 요약 — 처리할 일을 종류별로 한 줄씩 묶고, 종 배지 숫자를 센다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');

const N = require('../public/admin-noti');

const NOW = Date.parse('2026-09-23T12:00:00+09:00');
const H = 3600e3;
const iso = (ms) => new Date(ms).toISOString();
const TEAMS = { 1: '뉴런에이아이', 2: '그린셀', 3: '핀테크브릿지' };
const CATS = { airfare: '항공비', stay: '체류비' };
const base = {
  now: NOW,
  teamName: (id) => TEAMS[id] || String(id),
  catLabel: (id) => CATS[id] || id,
};
const key = (r, k) => r.items.find((i) => i.key === k);

test('아무 일도 없으면 항목도 배지도 없다', () => {
  const r = N.summarize({ ...base });
  assert.deepStrictEqual(r.items, []);
  assert.strictEqual(r.badge, 0);
});

test('사업계획 변경신청은 검토 대기(submitted)만 세고 가장 최근 팀을 보여준다', () => {
  const r = N.summarize({
    ...base,
    plans: [
      { status: 'submitted', teamName: '그린셀', submittedAt: iso(NOW - 2 * H) },
      { status: 'approved', teamName: '뉴런에이아이', submittedAt: iso(NOW - H) },
      { status: 'submitted', teamName: '핀테크브릿지', submittedAt: iso(NOW - 30 * H) },
    ],
  });
  const it = key(r, 'plan');
  assert.strictEqual(it.count, 2);
  assert.strictEqual(it.tab, 'budgetmgmt', '검토는 [사업비 관리]에서 한다');
  assert.match(it.detail, /그린셀 팀/);
  assert.match(it.detail, /외 1건/);
  assert.strictEqual(it.ago, '2시간 전');
  assert.strictEqual(r.badge, 2);
});

test('권한 요청은 대기 중인 것만, 요청 종류를 풀어 쓴다', () => {
  const r = N.summarize({
    ...base,
    requests: [
      { status: 'pending', teamName: '뉴런에이아이', kind: 'budget', createdAt: iso(NOW - 5 * 60e3) },
      { status: 'rejected', teamName: '그린셀', kind: 'add', createdAt: iso(NOW - 60e3) },
    ],
  });
  const it = key(r, 'request');
  assert.strictEqual(it.count, 1);
  assert.match(it.detail, /뉴런에이아이 팀 · 사업비 계획서 수정/);
  assert.strictEqual(it.ago, '5분 전');
});

test('명단 변경은 서버가 준 전체 개수(count)를 쓴다 — 목록은 60건에서 잘린다', () => {
  const r = N.summarize({
    ...base,
    roster: { count: 75, events: [{ teamName: '그린셀', memberName: '박민준', action: 'update', at: iso(NOW - 26 * H) }] },
  });
  const it = key(r, 'roster');
  assert.strictEqual(it.count, 75);
  assert.match(it.detail, /그린셀 팀 · 박민준 수정/);
  assert.strictEqual(it.ago, '1일 전');
  assert.strictEqual(r.badge, 75);
});

test('질의응답이 꺼져 있으면 미답변이 있어도 알리지 않는다', () => {
  assert.strictEqual(key(N.summarize({ ...base, qna: { on: false, pending: 3 } }), 'qna'), undefined);
  const it = key(N.summarize({ ...base, qna: { on: true, pending: 3 } }), 'qna');
  assert.strictEqual(it.count, 3);
  assert.strictEqual(it.tab, 'qna');
});

test('새 증빙은 최근 7일 제출만 세고, 배지에는 마지막으로 열어본 뒤 온 것만 더한다', () => {
  const subs = [
    { team_id: 1, category_id: 'stay', person_name: '홍길동', status: 'submitted', submitted_at: iso(NOW - H) },
    { team_id: 2, category_id: 'airfare', person_name: '박민준', status: 'submitted', submitted_at: iso(NOW - 3 * 24 * H) },
    { team_id: 3, category_id: 'airfare', status: 'approved', submitted_at: iso(NOW - 2 * H) }, // 이미 승인
    { team_id: 3, category_id: 'stay', status: 'submitted', submitted_at: iso(NOW - 9 * 24 * H) }, // 7일 밖
  ];
  const r = N.summarize({ ...base, submissions: subs, seenAt: NOW - 2 * H });
  const it = key(r, 'subs');
  assert.strictEqual(it.count, 2);
  assert.strictEqual(it.fresh, 1);
  assert.strictEqual(it.tab, 'archive');
  assert.match(it.detail, /뉴런에이아이 · 체류비 · 홍길동/);
  assert.strictEqual(r.badge, 1);

  // 다 읽었으면 목록에는 남되 배지는 0
  const seen = N.summarize({ ...base, submissions: subs, seenAt: NOW });
  assert.strictEqual(key(seen, 'subs').fresh, 0);
  assert.strictEqual(seen.badge, 0);
});

test('항목 순서는 결정이 필요한 것 → 확인만 하면 되는 것', () => {
  const r = N.summarize({
    ...base,
    submissions: [{ team_id: 1, category_id: 'stay', status: 'submitted', submitted_at: iso(NOW - H) }],
    roster: { count: 1, events: [{ teamName: '그린셀', memberName: 'A', action: 'add', at: iso(NOW) }] },
    qna: { on: true, pending: 1 },
    requests: [{ status: 'pending', teamName: '그린셀', kind: 'add', createdAt: iso(NOW) }],
    plans: [{ status: 'submitted', teamName: '그린셀', submittedAt: iso(NOW) }],
  });
  assert.deepStrictEqual(r.items.map((i) => i.key), ['plan', 'request', 'qna', 'roster', 'subs']);
});

test('ago — 방금 / 분 / 시간 / 일 / 날짜', () => {
  assert.strictEqual(N.ago(iso(NOW - 20e3), NOW), '방금');
  assert.strictEqual(N.ago(iso(NOW - 59 * 60e3), NOW), '59분 전');
  assert.strictEqual(N.ago(iso(NOW - 23 * H), NOW), '23시간 전');
  assert.strictEqual(N.ago(iso(NOW - 6 * 24 * H), NOW), '6일 전');
  assert.strictEqual(N.ago('2026-07-02T10:30:00+09:00', NOW), '7월 2일');
  assert.strictEqual(N.ago(null, NOW), '');
});

test('events — 한 건씩 풀어서 준다 (팝업은 이걸로 새 것만 골라 띄운다)', () => {
  const r = N.summarize({
    ...base,
    plans: [{ id: 'p1', status: 'submitted', teamName: '그린셀', submittedAt: iso(NOW - H) }],
    requests: [{ id: 'r1', status: 'pending', teamName: '뉴런에이아이', kind: 'add', memberName: '김철수', createdAt: iso(NOW) }],
    roster: { count: 1, events: [{ id: 'e1', teamName: '그린셀', memberName: '박민준', action: 'delete', at: iso(NOW) }] },
    qna: { on: true, pending: 2 },
    submissions: [{ id: 7, team_id: 1, category_id: 'stay', person_name: '홍길동', status: 'submitted', submitted_at: iso(NOW - H) }],
  });
  assert.deepStrictEqual(r.events.map((e) => e.id).sort(),
    ['plan:p1', 'qna:1', 'qna:2', 'req:r1', 'roster:e1', 'sub:7'].sort());
  const sub = r.events.find((e) => e.id === 'sub:7');
  assert.strictEqual(sub.tab, 'archive');
  assert.match(sub.text, /뉴런에이아이 · 체류비 · 홍길동/);
  assert.match(r.events.find((e) => e.id === 'roster:e1').text, /박민준 삭제/);
});

test('fresh — 처음 한 번은 아무것도 띄우지 않고, 그다음부터 새로 생긴 것만', () => {
  const a = [{ id: 'sub:1' }, { id: 'qna:1' }];
  assert.deepStrictEqual(N.fresh(null, a), []); // 첫 로드 = 기준선
  const b = [...a, { id: 'sub:2' }, { id: 'qna:2' }];
  assert.deepStrictEqual(N.fresh(new Set(a.map((e) => e.id)), b).map((e) => e.id), ['sub:2', 'qna:2']);
  // 처리해서 사라진 건 다시 띄울 일이 없다
  assert.deepStrictEqual(N.fresh(new Set(b.map((e) => e.id)), a), []);
});
