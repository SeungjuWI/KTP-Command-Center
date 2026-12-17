'use strict';
// 사업(협약)변경신청서 공식 양식 통합 테스트 — 공식 양식으로 적고 → 제출 → 사무국 승인 →
// 공문을 만들면 신청 구분 · 신청사항 · 변경 전 · 후 · 사유가 그대로 옮겨지는 한 바퀴.
// 승인된 기존 양식 건을 공식 양식으로 옮겨 적는 길과, 공문을 낸 뒤에는 막히는 것까지 본다.

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

const TOKEN = 'dev-tok-medilog'; // 아무것도 없는 팀 — 다른 테스트와 겹치지 않게
const SEAL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let proc, base;

const call = (p, method, body) => fetch(`${base}${p}`, {
  method: method || 'GET',
  headers: { 'Content-Type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
});
const json = async (r) => ({ status: r.status, ...(await r.json()) });
const plan = (p, m, b) => call(`/api/t/${TOKEN}/plan-change${p || ''}`, m, b);
const letter = (p, m, b) => call(`/api/t/${TOKEN}/letter${p || ''}`, m, b);

// 변경신청은 세 문서(변경신청서·사업계획서·편성내역)를 모두 고쳐야 낸다 (2026-12 사무국 요청).
// 공식 양식 제출 전에 사업계획서·편성내역 초안을 심어 둔다 (신청서 초안은 /official 저장이 만든다).
const seedDocs = async () => {
  assert.strictEqual((await call(`/api/t/${TOKEN}/plan-doc`, 'PUT',
    { info: { teamName: '메디로그' }, sections: { tech: '변경 반영 본문' } })).status, 200);
  assert.strictEqual((await call(`/api/t/${TOKEN}/budget`, 'PUT', {
    leader: '이메디', writtenAt: '2026-11-12',
    rows: {
      personnel: { items: [{ name: '이메디', role: '대표', price: 4000000, qty: 1, rate: 100 }], note: '' },
      materials: { items: [{ name: '부품', price: 10000000, qty: 1, rate: 1, cash: 4000000 }], note: '' },
    },
  })).status, 200);
};

const ROW = {
  key: 'a4', title: '비목 간 변경',
  before: '- 인건비 98,000,000원\n- 운영비 101,550,000원',
  after: '- 인건비 88,500,000원\n- 운영비 111,050,000원',
  reason: '- 참여인력 퇴사로 인한 비목 간 예산 조정',
};
const sheet = (rows) => ({
  org: { corp: '주식회사 메디로그', bizNo: '1234567890', ceo: '이메디', parentLoc: '서울특별시 강남구' },
  pact: { amount: 270000000 },
  applicant: '이메디',
  official: { kind: 'approval', picks: rows.map((r) => r.key), rows },
});

test.before(async () => {
  ({ proc, base } = await startServer({
    env: {
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_REFRESH_TOKEN: '',
      BLOB_READ_WRITE_TOKEN: '',
      RESEND_API_KEY: '',
    },
    ready: `/api/t/${TOKEN}/plan-change`,
  }));
});
test.after(() => { if (proc) proc.kill(); });

test('공식 양식으로 저장하면 신청서가 생기고, 신청사항 줄이 곧 변경 구분이다', async () => {
  const d = await json(await plan('/official', 'PUT', sheet([ROW])));
  assert.strictEqual(d.status, 200);
  assert.strictEqual(d.current.status, 'draft');
  assert.deepStrictEqual(d.current.official.picks, ['a4']);
  assert.strictEqual(d.current.official.rows[0].after, ROW.after);
  assert.strictEqual(d.current.org.bizNo, '123-45-67890');
  assert.strictEqual(d.pkg.planSaved, true, '단계 표시에 저장됨으로 뜬다');
});

test('기존 양식 화면에서 저장해도 공식 양식 내용은 지워지지 않는다', async () => {
  const cur = (await json(await plan())).current;
  const d = await json(await plan('', 'PUT', { org: cur.org, pact: cur.pact, applicant: cur.applicant, items: {} }));
  assert.strictEqual(d.status, 200);
  assert.deepStrictEqual(d.current.official.picks, ['a4']);
});

test('빈 칸이 있으면 최종 제출이 막히고, 다 적으면 제출된다', async () => {
  await plan('/official', 'PUT', sheet([{ ...ROW, reason: '' }]));
  const bad = await json(await plan('/submit', 'POST', { useSaved: true }));
  assert.strictEqual(bad.status, 400);
  assert.match(bad.error, /사유/);
  // 신청일은 팀이 적은 날짜 그대로 (이메일 등으로 먼저 승인받은 팀) — 제출해도 바뀌지 않는다
  const dated = await json(await plan('/official', 'PUT', { ...sheet([ROW]), appliedOn: '2026-09-15' }));
  assert.strictEqual(dated.current.appliedOn, '2026-09-15');
  await seedDocs(); // 세 문서를 모두 고쳐야 낼 수 있다
  const ok = await json(await plan('/submit', 'POST', { useSaved: true }));
  assert.strictEqual(ok.status, 200);
  assert.strictEqual(ok.current.status, 'submitted');
  assert.strictEqual(ok.current.appliedOn, '2026-09-15');
  // 검토 중에는 공식 양식도 못 고친다
  assert.strictEqual((await plan('/official', 'PUT', sheet([ROW]))).status, 400);
});

test('승인되면 공문이 공식 양식 줄을 그대로 옮긴다', async () => {
  const cur = (await json(await plan())).current;
  const r = await call(`/api/admin/plan-changes/${cur.id}/decide`, 'POST', { approve: true, note: '' });
  assert.strictEqual(r.status, 200);
  const l0 = await json(await letter());
  assert.deepStrictEqual(l0.source.official.picks, ['a4']);
  const l = await json(await letter('/new', 'POST', {}));
  assert.strictEqual(l.status, 200);
  assert.strictEqual(l.current.body.kind, 'approval');
  assert.deepStrictEqual(l.current.body.picks, ['a4']);
  assert.strictEqual(l.current.body.rows[0].before, ROW.before);
  assert.strictEqual(l.current.body.rows[0].reason, ROW.reason);
  assert.strictEqual(l.current.body.corp, '주식회사 메디로그');
});

test('승인된 건은 공문을 내기 전까지 공식 양식으로 옮겨 적을 수 있고, 낸 뒤에는 막힌다', async () => {
  const p0 = await json(await plan());
  assert.strictEqual(p0.officialMove.open, true);
  const fixed = { ...ROW, reason: '- 줄여 적은 사유' };
  const mv = await json(await plan('/official', 'PUT', { official: sheet([fixed]).official, org: { corp: '바꾸면 안 됨' } }));
  assert.strictEqual(mv.status, 200);
  assert.strictEqual(mv.current.status, 'approved', '옮겨 적어도 승인 상태 그대로');
  assert.strictEqual(mv.current.official.rows[0].reason, '- 줄여 적은 사유');
  assert.strictEqual(mv.current.org.corp, '주식회사 메디로그', '기관 정보는 승인된 그대로');

  // 공문을 사무국에 내면 더는 옮겨 적지 못한다
  const cur = (await json(await letter())).current;
  const footer = { zip: '06000', address: '서울특별시 강남구 테헤란로 1', phone: '02-000-0000', email: 'a@b.test', submitter: '이메디' };
  const sub = await json(await letter('/submit', 'POST', { body: { ...cur.body, footer }, sealImg: SEAL }));
  assert.strictEqual(sub.status, 200);
  const p1 = await json(await plan());
  assert.strictEqual(p1.officialMove.open, false);
  assert.strictEqual((await plan('/official', 'PUT', { official: sheet([ROW]).official })).status, 400);
});
