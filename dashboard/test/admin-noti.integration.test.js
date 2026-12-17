'use strict';
// 사무국 알림 통합 테스트 — 화면이 부르는 API 다섯 개를 실제 HTTP 로 받아
// AdminNoti.summarize 에 넣었을 때 처리할 일이 빠짐없이 요약되는지 본다 (mock DB · 인증 우회).
// DEV_MOCK_NOTI=1 이 변경신청 1 · 권한 요청 2 · 명단 변경 3 · 미답변 2 · 최근 증빙 3건을 깔아둔다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

const N = require('../public/admin-noti');

let proc, base;
const get = async (p) => (await fetch(`${base}${p}`)).json();
const post = (p, body) => fetch(`${base}${p}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}),
});

async function collect(seenAt) {
  const [plans, reqs, roster, qna, subs] = await Promise.all([
    get('/api/admin/plan-changes'),
    get('/api/admin/member-requests'),
    get('/api/admin/team-changes'),
    get('/api/admin/qna/pending-count'),
    get('/api/admin/submissions?status=submitted&pageSize=100'),
  ]);
  return N.summarize({
    plans: plans.changes, requests: reqs.requests, roster,
    qna: { on: true, pending: qna.pendingCount },
    submissions: subs.submissions, seenAt: seenAt || 0,
  });
}
const count = (r, k) => (r.items.find((i) => i.key === k) || {}).count || 0;

test.before(async () => {
  ({ proc, base } = await startServer({
    env: {
      DEV_MOCK_NOTI: '1',
      QNA_ENABLED: '1',
    },
    ready: `/api/admin/plan-changes`,
  }));
});

test.after(() => { if (proc) proc.kill(); });

test('다섯 종류가 모두 요약되고 배지는 처리할 일 + 새 증빙이다', async () => {
  const r = await collect();
  assert.deepStrictEqual(r.items.map((i) => i.key), ['plan', 'request', 'qna', 'roster', 'subs']);
  assert.strictEqual(count(r, 'plan'), 1);
  assert.strictEqual(count(r, 'request'), 2);
  assert.strictEqual(count(r, 'qna'), 2);
  assert.strictEqual(count(r, 'roster'), 3);
  assert.strictEqual(count(r, 'subs'), 3); // 7월 이전 시드는 7일 밖이라 빠진다
  assert.strictEqual(r.badge, 1 + 2 + 2 + 3 + 3);
  assert.match(r.items.find((i) => i.key === 'request').detail, /뉴런에이아이 팀 · 사업비 계획서 수정 외 1건/);
});

test('명단 변경을 확인하면 알림에서 빠진다', async () => {
  await post('/api/admin/team-changes/seen');
  const r = await collect();
  assert.strictEqual(count(r, 'roster'), 0);
});

test('권한 요청을 승인하면 그만큼 줄어든다', async () => {
  const { requests } = await get('/api/admin/member-requests');
  const res = await post(`/api/admin/member-requests/${requests[0].id}/decide`, { approve: true });
  assert.strictEqual(res.status, 200);
  const r = await collect();
  assert.strictEqual(count(r, 'request'), 1);
});

test('알림을 열어본 뒤에는 새 증빙이 배지에서 빠지고 목록에는 남는다', async () => {
  const r = await collect(Date.now());
  const subs = r.items.find((i) => i.key === 'subs');
  assert.strictEqual(subs.count, 3);
  assert.strictEqual(subs.fresh, 0);
  assert.strictEqual(r.badge, 1 + 1 + 2); // 변경신청 + 남은 권한 요청 + 미답변
});
