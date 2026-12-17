'use strict';
// 사업계획서 통합 테스트 — 팀이 저장 → 다시 조회하는 한 바퀴를 실제 HTTP 왕복으로 돈다 (mock DB).
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

// 확정 전(free) 팀이어야 바로 고쳐진다 — 그린셀은 mock 에서 확정돼 있어 아래 변경 묶음 테스트에 쓴다
const TOKEN = 'dev-tok-soil';
let proc, base;

const api = (method, body, token) =>
  fetch(`${base}/api/t/${token || TOKEN}/plan-doc`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

test.before(async () => {
  ({ proc, base } = await startServer({
    // 드라이브·Blob·메일 키를 비운다 — 서버가 .env 를 읽어 운영 저장소로 나가지 않게
    env: {
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_REFRESH_TOKEN: '',
      BLOB_READ_WRITE_TOKEN: '',
      RESEND_API_KEY: '',
    },
    ready: `/api/t/${TOKEN}/plan-doc`,
  }));
});

test.after(() => { if (proc) proc.kill(); });

test('처음에는 빈 사업계획서다', async () => {
  const d = await (await api('GET')).json();
  assert.strictEqual(d.ready, true);
  assert.strictEqual(d.updatedAt, null);
  assert.strictEqual(d.doc.sections.tech, '');
  assert.strictEqual(d.sourceName, '');
});

test('PDF 에서 불러온 내용을 저장하면 출처가 남고, 직접 고쳐 저장해도 출처는 그대로다', async () => {
  const r1 = await api('PUT', {
    source: '그린셀_사업계획서.pdf',
    info: { teamName: '그린셀', headcount: '4', hacker: 'x' },
    sections: { tech: '기술 경쟁력 본문\n\n① 첫째', biz: '사업화', evil: '버려져야 한다' },
  });
  assert.strictEqual(r1.status, 200);
  const d1 = await r1.json();
  assert.strictEqual(d1.sourceName, '그린셀_사업계획서.pdf');
  assert.ok(d1.importedAt);
  assert.strictEqual(d1.doc.info.teamName, '그린셀');
  assert.strictEqual(d1.doc.sections.tech, '기술 경쟁력 본문\n\n① 첫째');
  assert.ok(!('hacker' in d1.doc.info));
  assert.ok(!('evil' in d1.doc.sections));

  const r2 = await api('PUT', { info: d1.doc.info, sections: { ...d1.doc.sections, dev: '직접 적은 개발계획' } });
  const d2 = await r2.json();
  assert.strictEqual(d2.sourceName, '그린셀_사업계획서.pdf');
  assert.strictEqual(d2.importedAt, d1.importedAt);
  assert.strictEqual(d2.doc.sections.dev, '직접 적은 개발계획');

  // 다시 열어도 그대로다
  const g = await (await api('GET')).json();
  assert.deepStrictEqual(g.doc, d2.doc);
  assert.ok(g.updatedAt);
});

test('[별첨] 사업비는 사업계획서에만 저장되고 편성내역 탭과는 따로다', async () => {
  const budgetBefore = await (await fetch(`${base}/api/t/${TOKEN}/budget`)).json();
  const budget = {
    leader: '홍길동',
    rows: { travel: { items: [{ name: '국내여비', price: 300000, qty: 2, rate: 1, unit: '회' }] } },
  };
  const d = await (await api('PUT', { source: 'x.pdf', info: {}, sections: { tech: '본문' }, budget })).json();
  assert.strictEqual(d.doc.budget.rows.travel.items.length, 1);
  assert.strictEqual(d.doc.budget.rows.travel.items[0].price, 300000);
  assert.ok(!('_budget' in d.doc.sections)); // 저장 자리는 밖으로 안 보인다

  const g = await (await api('GET')).json();
  assert.deepStrictEqual(g.doc.budget, d.doc.budget);
  const budgetAfter = await (await fetch(`${base}/api/t/${TOKEN}/budget`)).json();
  assert.deepStrictEqual(budgetAfter.budget, budgetBefore.budget);
});

test('[초기화] 후 저장하면 비운 내용과 함께 불러온 PDF 기록도 지운다', async () => {
  const d = await (await api('PUT', { info: {}, sections: {}, budget: null, clearSource: true })).json();
  assert.strictEqual(d.sourceName, '');
  assert.strictEqual(d.importedAt, null);
  assert.strictEqual(d.doc.sections.tech, '');
  assert.strictEqual(d.doc.budget, null);
});

test('없는 링크는 404', async () => {
  const r = await api('GET', null, 'no-such-token');
  assert.strictEqual(r.status, 404);
});

// ---- 확정된 팀: 변경신청 안에서만 고치고, 승인 전까지 공식본은 그대로 ----
const LOCKED = 'dev-tok-greencell';
const call = (p, method, body) =>
  fetch(`${base}/api/t/${LOCKED}${p}`, {
    method, headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

test('확정된 팀은 변경신청 없이 사업계획서를 고칠 수 없다', async () => {
  const d = await (await call('/plan-doc', 'GET')).json();
  assert.strictEqual(d.mode, 'locked');
  // 시드 팀은 사업계획서가 비어 있어 최초 등록이 먼저 열린다 — 등록을 마친 뒤부터 잠긴다
  // (최초 등록 흐름 자체는 plan-register.integration.test.js)
  assert.ok(d.register);
  assert.strictEqual((await call('/plan-doc', 'PUT', { info: { teamName: '그린셀' }, sections: { tech: '공식본' } })).status, 200);
  assert.strictEqual((await call('/plan-doc/register', 'POST', {})).status, 200);
  const r = await call('/plan-doc', 'PUT', { info: { teamName: '몰래' }, sections: {} });
  assert.strictEqual(r.status, 403);
  assert.strictEqual((await r.json()).needsChange, true);
});

test('변경신청을 시작하면 고친 내용은 초안에만 쌓이고 공식본은 그대로다', async () => {
  const before = await (await call('/plan-doc', 'GET')).json();
  const s = await call('/plan-change/new', 'POST', {});
  assert.strictEqual(s.status, 200);
  assert.strictEqual((await s.json()).mode, 'change');

  const r = await call('/plan-doc', 'PUT', { info: { teamName: '바뀐 이름' }, sections: { tech: '초안' } });
  assert.strictEqual(r.status, 200);
  const d = await r.json();
  assert.strictEqual(d.mode, 'change');
  assert.strictEqual(d.doc.info.teamName, '바뀐 이름');           // 화면에는 초안
  assert.deepStrictEqual(d.official.info, before.doc.info);       // 공식본은 그대로
  assert.strictEqual(d.pkg.docSaved, true);
  assert.strictEqual(d.pkg.planSaved, false);                     // 신청서는 아직 안 적음
});
