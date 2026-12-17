'use strict';
// 사업계획 변경신청 알림 메일 — 실제로 무엇이 어디로 나가는지 한 바퀴 돌며 확인한다.
// Resend 대신 이 파일이 띄운 작은 서버로 보내게 해서(RESEND_API_URL) 본문을 그대로 받아 본다.
//
//   1) 팀이 제출  → 사무국(ALERT_EMAIL)에게  · 팀명 · 신청일시 · 변경항목 순서로
//   2) 사무국 승인 → 그 팀 명단의 이메일에게
//   3) 보완 요청   → 같은 자리로 사유까지
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { startServer } = require('./helpers/server');

const TOKEN = 'dev-tok-greencell';        // 명단에 이메일이 적힌 팀 (박민준 · mj@greencell.de)
const OFFICE = 'office@ktp.test';         // 사무국 수신함 (ALERT_EMAIL)

let proc, base, sink, sent = [];

// 보낸 메일이 도착할 때까지 잠깐 기다린다 — 발송은 응답을 막지 않고 뒤에서 돈다
async function waitMail(match, ms) {
  const until = Date.now() + (ms || 3000);
  while (Date.now() < until) {
    const hit = sent.find(match);
    if (hit) return hit;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`메일이 오지 않았습니다. 받은 것: ${JSON.stringify(sent.map((m) => m.subject))}`);
}

const team = (p, method, body) =>
  fetch(`${base}/api/t/${TOKEN}/plan-change${p || ''}`, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
const admin = (p, method, body) =>
  fetch(`${base}${p}`, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

const full = () => ({
  org: { corp: '주식회사 그린셀', bizNo: '111-22-33333', ceo: '박민준' },
  pact: { title: 'K-테크 파이오니어즈', from: '2026-06-08', to: '2026-12-31', amount: 270000000 },
  items: {
    biz: { on: true, before: '시제품 1종 제작', after: '시제품 2종 제작', reason: '적용 분야 확대' },
    people: { on: true, before: '2명', after: '3명', reason: '마케팅 인력 신규 채용' },
  },
  applicant: '박민준',
});

// 변경신청은 세 문서(변경신청서·사업계획서·편성내역)를 모두 고쳐야 낸다 (2026-12 사무국 요청).
// 제출 전에 그 팀의 신청서·사업계획서·편성내역 초안을 심어 둔다.
const put = (token, path, body) =>
  fetch(`${base}/api/t/${token}${path}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
// 재료비 정부출연금 600만원 = 60% 딱 맞아 한도 점검을 통과한다
const okBudgetRows = {
  personnel: { items: [{ name: '대표', role: '대표', price: 4000000, qty: 1, rate: 100 }], note: '' },
  materials: { items: [{ name: '부품', price: 10000000, qty: 1, rate: 1, cash: 4000000 }], note: '' },
};
const seedDocs = async (token) => {
  assert.strictEqual((await put(token, '/plan-change', full())).status, 200, `${token} 신청서 초안`);
  assert.strictEqual((await put(token, '/plan-doc', { info: { teamName: '팀' }, sections: { tech: '변경 반영 본문' } })).status, 200, `${token} 사업계획서 초안`);
  assert.strictEqual((await put(token, '/budget', { leader: '대표', writtenAt: '2026-11-12', rows: okBudgetRows })).status, 200, `${token} 편성내역 초안`);
};

test.before(async () => {
  // 1) 메일을 받아 적는 가짜 Resend — 포트는 운영체제가 빈 것을 고른다(0)
  sink = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      try { sent.push(JSON.parse(raw)); } catch { /* 본문이 아닌 요청은 버린다 */ }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"id":"test"}');
    });
  });
  await new Promise((r) => sink.listen(0, '127.0.0.1', r));

  // 2) 그 주소로 보내는 앱 서버
  ({ proc, base } = await startServer({
    env: {
      RESEND_API_KEY: 'test-key',
      RESEND_API_URL: `http://127.0.0.1:${sink.address().port}/emails`,
      ALERT_EMAIL: OFFICE,
    },
    ready: `/api/t/${TOKEN}/plan-change`,
  }));
});

test.after(() => {
  if (proc) proc.kill();
  if (sink) sink.close();
});

test('제출 → 사무국 메일이 팀명 · 신청일시 · 변경항목 순으로 온다', async () => {
  await seedDocs(TOKEN);
  assert.strictEqual((await team('/submit', 'POST', full())).status, 200);
  const m = await waitMail((x) => /변경신청 · 그린셀/.test(x.subject));

  assert.deepStrictEqual(m.to, [OFFICE], '사무국 한 곳으로 간다');
  assert.match(m.subject, /^\[KTP 알림\]/, '보안 메일과 말머리로 갈린다');

  // 맨 위 세 줄이 팀장님이 요청한 항목이다 — 순서까지 지킨다
  const [l1, l2, l3] = m.text.split('\n');
  assert.match(l1, /^팀명: 그린셀$/);
  assert.match(l2, /^신청일시: .+/);
  assert.match(l3, /^변경항목: 사업화 방안 · 참여인력$/);

  // 자세한 내용은 그 아래에 그대로 남는다
  assert.match(m.text, /\[사업화 방안\]/);
  assert.match(m.text, /변경 후: 시제품 2종 제작/);
  assert.match(m.text, /관리자 \[사업비 관리\] → 검토 대기/, "검토는 [사업비 관리]에서 한다");

  // 첫머리에 신청일시를 적었으니 맺음말에서 또 적지 않는다
  assert.doesNotMatch(m.text, /발생 시각/, '같은 시각이 한 통에 두 번 나오면 안 된다');
});

test('승인 → 팀 명단의 이메일로 결과가 간다', async () => {
  sent = [];
  const cur = (await (await team()).json()).current;
  const r = await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST',
    { approve: true, note: '검토 완료했습니다.' });
  assert.strictEqual(r.status, 200);

  const m = await waitMail((x) => /승인 · 그린셀/.test(x.subject));
  assert.deepStrictEqual(m.to, ['mj@greencell.de'], '그 팀 대표에게만 간다');
  assert.match(m.text, /승인되었습니다/);
  assert.match(m.text, /^팀명: 그린셀$/m);
  assert.match(m.text, /^변경항목: 사업화 방안 · 참여인력$/m);
  assert.match(m.text, /검토 완료했습니다/, '사무국 메모를 함께 보낸다');
  assert.match(m.text, /마이페이지/, '어디서 확인하는지 알려준다');

  // 받는 사람이 곧 그 팀이다 — 남 얘기하듯 쓰지 않는다
  assert.match(m.text, /^신청하신 사업\(협약\) 변경이 승인되었습니다\.$/m);
  assert.doesNotMatch(m.text, /팀이 신청한/, '팀에게 보내면서 3인칭으로 부르면 안 된다');
  assert.doesNotMatch(m.text, /발생 시각/, '처리일시를 적었으니 맺음말에는 없다');
});

test('보완 요청 → 팀에게 사유가 함께 간다', async () => {
  sent = [];
  await team('/new', 'POST', {});                       // 승인된 건 다음 새 신청서
  await seedDocs(TOKEN);
  // sameAck: 메일만 보는 테스트 — 초안이 직전 승인본과 같아도(#89) 그대로 낸다
  await team('/submit', 'POST', { ...full(), sameAck: true });
  const cur = (await (await team()).json()).current;
  await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST',
    { approve: false, note: '사업비 금액을 편성내역 탭과 맞춰주세요.' });

  const m = await waitMail((x) => /보완 요청 · 그린셀/.test(x.subject));
  assert.deepStrictEqual(m.to, ['mj@greencell.de']);
  assert.match(m.text, /보완이 필요합니다/);
  assert.match(m.text, /편성내역 탭과 맞춰주세요/);
  assert.match(m.text, /다시 제출/);

  assert.match(m.text, /^신청하신 사업\(협약\) 변경에 보완이 필요합니다\.$/m);
  assert.doesNotMatch(m.text, /팀이 신청한/);
  assert.doesNotMatch(m.text, /발생 시각/);
});

// 그린셀은 팀원이 하나뿐이라 "전원에게 갔는지"를 가려내지 못한다.
// 명단이 3명인 팀(홍길동 대표 · 김서연 CTO · Emily Carter 프론트엔드)으로 확인한다.
const neuron = (p, method, body) =>
  fetch(`${base}/api/t/dev-tok-neuron/plan-change${p || ''}`, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

test('대표가 직접 신청하면 한 명에게만 간다', async () => {
  sent = [];
  await seedDocs('dev-tok-neuron');
  await neuron('/submit', 'POST', { ...full(), applicant: '홍길동' });
  const cur = (await (await neuron()).json()).current;
  await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST',
    { approve: true, note: '승인합니다.' });

  const m = await waitMail((x) => /승인 · 뉴런에이아이/.test(x.subject));
  assert.deepStrictEqual(m.to, ['hong@neuron.ai'], '대표=신청인이면 한 통에 한 명');
  assert.ok(!m.to.includes('emily@neuron.ai'),
    '상관없는 팀원에게 사업비·인력 변경 내역이 가면 안 된다');
});

test('대표가 아닌 사람이 신청하면 대표와 신청인 둘이 받는다', async () => {
  sent = [];
  await neuron('/new', 'POST', {});                       // 앞 건이 승인됐으니 새 신청서
  await seedDocs('dev-tok-neuron');
  // sameAck: 메일만 보는 테스트 — 초안이 직전 승인본과 같아도(#89) 그대로 낸다
  await neuron('/submit', 'POST', { ...full(), applicant: '김서연', sameAck: true });
  const cur = (await (await neuron()).json()).current;
  await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST',
    { approve: false, note: '금액을 다시 확인해주세요.' });

  const m = await waitMail((x) => /보완 요청 · 뉴런에이아이/.test(x.subject));
  assert.deepStrictEqual(m.to, ['hong@neuron.ai', 'sykim@neuron.ai'], '대표 + 신청인');
  assert.ok(!m.to.includes('emily@neuron.ai'), '나머지 팀원은 빠진다');
  // Resend 는 수신자 수만큼 차감한다 — 명단 전원이면 3건이 나간다
  assert.ok(m.to.length <= 2, '많아야 두 명');
});

test('명단에 이메일이 없는 팀은 조용히 건너뛴다 — 결정은 그대로 저장된다', async () => {
  sent = [];
  const T = 'dev-tok-soil';                             // 소일랩 · 명단이 비어 있다
  const sub = (p, method, body) =>
    fetch(`${base}/api/t/${T}/plan-change${p || ''}`, {
      method: method || 'GET',
      headers: { 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
  await seedDocs(T);
  await sub('/submit', 'POST', full());
  const cur = (await (await sub()).json()).current;
  const r = await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST', { approve: true, note: '' });
  assert.strictEqual(r.status, 200, '보낼 주소가 없어도 승인은 된다');
  assert.strictEqual((await (await sub()).json()).current.status, 'approved');

  // 제출 알림은 사무국으로 갔지만, 승인 결과를 받을 팀 주소는 없다
  await new Promise((r2) => setTimeout(r2, 400));
  assert.ok(sent.length && sent.every((x) => x.to.length === 1 && x.to[0] === OFFICE),
    `사무국 밖으로 나간 메일이 있다: ${JSON.stringify(sent.map((x) => x.to))}`);
  assert.ok(!sent.some((x) => /승인 · 소일랩/.test(x.subject)), '팀에게 가는 승인 메일은 없다');
});
