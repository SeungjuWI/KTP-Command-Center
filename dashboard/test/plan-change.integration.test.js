'use strict';
// 사업계획 변경신청 통합 테스트 — 팀이 적고 → 제출하고 → 사무국이 결재하는 한 바퀴를
// 실제 HTTP 왕복으로 돈다 (mock DB · 관리자 인증 우회).
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

const P = require('../public/plan-change.js');

const TOKEN = 'dev-tok-soil';   // 다른 테스트와 겹치지 않게 이 팀만 쓴다
let proc, base;

const full = () => ({
  org: { corp: '주식회사 소일랩', bizNo: '123-45-67890', ceo: '김소일', parentLoc: '베트남 / 하노이' },
  pact: { title: 'K-테크 파이오니어즈', from: '2026-06-08', to: '2026-12-31', amount: 270000000 },
  items: {
    biz: { on: true, before: '시제품 1종 제작', after: '시제품 2종 제작', reason: '적용 분야 확대' },
    etc: { on: false, before: '지워져야 하는 글', after: 'x', reason: 'x' },
  },
  applicant: '김소일',
});

const team = (p, method, body) =>
  fetch(`${base}/api/t/${TOKEN}/plan-change${p || ''}`, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });

// 변경신청은 세 문서(변경신청서·사업계획서·편성내역)를 모두 고쳐야 낸다 (2026-12 사무국 요청).
// 제출이 되길 기대하는 테스트는 먼저 사업계획서·편성내역 초안을 심는다.
const docPut = (sections) =>
  fetch(`${base}/api/t/${TOKEN}/plan-doc`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ info: { teamName: '소일랩' }, sections: sections || { tech: '변경에 맞춰 고친 본문' } }),
  });
// 총사업비 1,400만원 = 정부출연금 1,000만원(71.4%) + 현금부담금 400만원(28.6%) — 비율 기준은 모두 맞춘 채
// 재료비 정부출연금만 바꾼다 (한도 점검 테스트용). 600만원이면 60% 딱 맞아 통과한다.
const budgetPut = (rows) =>
  fetch(`${base}/api/t/${TOKEN}/budget`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ leader: '김소일', writtenAt: '2026-11-12', rows }),
  });
const rowsWith = (materials) => ({
  personnel: { items: [{ name: '김소일', role: '대표', price: 10000000 - materials, qty: 1, rate: 100 }], note: '' },
  materials: { items: [{ name: '시제품 부품', price: materials + 4000000, qty: 1, rate: 1, cash: 4000000 }], note: '' },
});
const seedDrafts = async () => {
  assert.strictEqual((await docPut()).status, 200, '사업계획서 초안을 심는다');
  assert.strictEqual((await budgetPut(rowsWith(6000000))).status, 200, '편성내역 초안을 심는다(60% 통과)');
};
const admin = (p, method, body) =>
  fetch(`${base}${p}`, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
const get = async () => (await team()).json();

test.before(async () => {
  ({ proc, base } = await startServer({
    ready: `/api/t/${TOKEN}/plan-change`,
  }));
});

test.after(() => { if (proc) proc.kill(); });

test('처음에는 신청서가 한 건도 없다', async () => {
  const d = await get();
  assert.strictEqual(d.ready, true);
  assert.strictEqual(d.current, null);
  assert.deepStrictEqual(d.history, []);
});

test('저장하면 작성 중 신청서가 생기고, 신청일은 서버가 오늘로 적는다', async () => {
  const r = await team('', 'PUT', full());
  assert.strictEqual(r.status, 200);
  const d = await r.json();
  assert.strictEqual(d.current.status, 'draft');
  assert.strictEqual(d.current.org.corp, '주식회사 소일랩');
  assert.strictEqual(d.current.pact.amount, 270000000);
  // 신청일은 화면이 보낸 값이 아니라 적은 날(한국시간)이다
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  assert.strictEqual(d.current.appliedOn, today);
  // 체크하지 않은 구분의 글은 저장되지 않는다
  assert.strictEqual(d.current.items.etc.before, '');
});

test('여러 번 저장해도 신청서는 한 건이다 (매번 새로 만들지 않는다)', async () => {
  await team('', 'PUT', full());
  const d = await get();
  assert.deepStrictEqual(d.history, [], '지난 이력으로 밀려나지 않는다');
});

test('빠진 칸이 있으면 제출을 막는다', async () => {
  const bad = full();
  bad.items.biz.reason = '';
  const r = await team('/submit', 'POST', bad);
  assert.strictEqual(r.status, 400);
  assert.match((await r.json()).error, /변경 사유/);
  assert.strictEqual((await get()).current.status, 'draft', '막힌 제출은 상태를 바꾸지 않는다');
});

// 세 문서 모두 필수 (2026-12) — 사업계획서를 안 고치면 신청서만으로는 제출이 막힌다
test('사업계획서를 안 고치면 제출이 막힌다', async () => {
  const r = await team('/submit', 'POST', full());
  assert.strictEqual(r.status, 400);
  const d = await r.json();
  assert.match(d.error, /사업계획서/);
  assert.strictEqual(d.need, 'doc');
  assert.strictEqual((await get()).current.status, 'draft', '막힌 제출은 상태를 바꾸지 않는다');
});

test('사업계획서만 고치고 편성내역을 안 고치면 아직 막힌다', async () => {
  assert.strictEqual((await docPut()).status, 200);
  const r = await team('/submit', 'POST', full());
  assert.strictEqual(r.status, 400);
  const d = await r.json();
  assert.match(d.error, /편성내역/);
  assert.strictEqual(d.need, 'budget');
});

test('제출하면 검토 중이 되고, 팀은 더 못 고친다', async () => {
  await seedDrafts(); // 세 문서를 모두 고친 뒤라야 낼 수 있다
  const r = await team('/submit', 'POST', full());
  assert.strictEqual(r.status, 200);
  const d = await r.json();
  assert.strictEqual(d.current.status, 'submitted');
  assert.ok(d.current.submittedAt, '제출 시각이 남는다');

  const again = await team('', 'PUT', full());
  assert.strictEqual(again.status, 400);
  assert.match((await again.json()).error, /검토 중/);
});

test('사무국 목록에 검토 대기로 뜬다', async () => {
  const d = await (await admin('/api/admin/plan-changes')).json();
  const mine = d.changes.find((c) => c.teamId === '6' || String(c.teamName) === '소일랩');
  assert.ok(mine, '제출한 건이 목록에 있어야 한다');
  assert.strictEqual(mine.status, 'submitted');
  assert.ok(d.count >= 1);
  // 사무국 화면이 같은 서식 모듈로 변경 구분을 읽는다
  assert.deepStrictEqual(P.chosen(mine).map((p) => p.name), ['사업화 방안']);
  // 세 문서를 모두 고쳐야 제출되므로, 낸 건은 사업계획서·편성내역도 함께 고친 것이다
  assert.strictEqual(mine.docChanged, true);
  assert.strictEqual(mine.budgetChanged, true);
});

test('보완 요청은 사유 없이 못 한다', async () => {
  const cur = (await get()).current;
  const r = await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST', { approve: false, note: '' });
  assert.strictEqual(r.status, 400);
  assert.match((await r.json()).error, /사유/);
});

test('보완 요청 → 팀 화면에 사유가 뜨고 다시 고칠 수 있다', async () => {
  const cur = (await get()).current;
  const r = await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST',
    { approve: false, note: '사업비 금액을 편성내역 탭과 맞춰주세요.' });
  assert.strictEqual(r.status, 200);

  const d = await get();
  assert.strictEqual(d.current.status, 'needs_fix');
  assert.match(d.current.decisionNote, /편성내역/);
  assert.strictEqual(d.current.unseen, true, '팀이 아직 못 본 결정이라 빨간 점이 켜진다');

  // 팀이 화면을 열면 빨간 점이 꺼진다
  await team('/seen', 'POST', {});
  assert.strictEqual((await get()).current.unseen, false);

  // 보완 요청 상태에서는 다시 저장할 수 있다
  const save = await team('', 'PUT', full());
  assert.strictEqual(save.status, 200);
});

test('승인하면 끝나고, 새 신청서는 따로 만든다', async () => {
  await seedDrafts(); // 세 문서를 모두 고친 뒤라야 낼 수 있다
  await team('/submit', 'POST', full());
  const cur = (await get()).current;
  const r = await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST', { approve: true, note: '' });
  assert.strictEqual(r.status, 200);

  let d = await get();
  assert.strictEqual(d.current.status, 'approved');
  // 승인된 신청서는 손댈 수 없다
  assert.strictEqual((await team('', 'PUT', full())).status, 400);

  // 새 신청서를 시작하면 앞 건은 이력으로 내려가고 기관·협약 정보는 따라온다
  const made = await team('/new', 'POST', {});
  assert.strictEqual(made.status, 200);
  d = await made.json();
  assert.strictEqual(d.current.status, 'draft');
  assert.strictEqual(d.current.org.corp, '주식회사 소일랩', '기관 정보는 다시 적지 않는다');
  assert.strictEqual(d.current.items.biz.on, false, '변경 내용은 비운 채 시작한다');
  assert.strictEqual(d.history.length, 1);
  assert.strictEqual(d.history[0].status, 'approved');
});

test('진행 중인 신청서가 있으면 새로 만들지 못한다', async () => {
  const r = await team('/new', 'POST', {});
  assert.strictEqual(r.status, 400);
  assert.match((await r.json()).error, /진행 중인 신청서/);
});

test('팀 워크스페이스 첫 화면이 빨간 점 여부를 함께 받는다', async () => {
  const d = await (await fetch(`${base}/api/t/${TOKEN}`)).json();
  assert.ok(d.planChange, '첫 응답에 planChange 가 실린다');
  assert.strictEqual(d.planChange.status, 'draft');
  assert.strictEqual(d.planChange.unseen, false);
});

// 편성 기준 — 함께 내는 편성내역이 한도 점검 10줄 중 하나라도 벗어나면 최종 제출을 막는다 (2026-11 사무국 요청)
// 저장은 된다. 고친 뒤에는 제출된다. (budgetPut · rowsWith · 700만원 = 70% → 60% 초과 는 위에서 정의)

test('편성내역이 기준(재료비 60%)을 벗어나면 저장은 되지만 최종 제출은 막힌다', async () => {
  assert.strictEqual((await team('', 'PUT', full())).status, 200);
  assert.strictEqual((await docPut()).status, 200, '사업계획서 초안도 심어야 편성내역 한도 점검까지 간다');
  assert.strictEqual((await budgetPut(rowsWith(7000000))).status, 200, '저장은 된다');

  const r = await team('/submit', 'POST', { useSaved: true });
  assert.strictEqual(r.status, 400);
  const d = await r.json();
  assert.strictEqual(d.limit, true);
  assert.match(d.error, /편성 기준을 벗어난/);
  assert.match(d.error, /재료비 \/ 정부출연금 70\.00% \(기준 60% 이내 · 초과\)/);
  assert.doesNotMatch(d.error, /인건비|총사업비/, '기준 안의 줄은 적지 않는다');
  assert.strictEqual((await get()).current.status, 'draft', '제출되지 않았다');
});

// 한도 초과 승인 — 사업운영위원회에서 증액을 승인받은 팀(콘토로 · 셀루라젠)은
// 사무국이 [한도 초과 승인]을 켜 두면 팀이 확인 체크(limitAck)를 하고 그대로 낸다 (2026-11 사무국 요청)
const soilId = async () =>
  (await (await admin('/api/admin/teams')).json()).teams.find((t) => t.link_token === TOKEN).id;
const setExempt = async (exempt) =>
  admin(`/api/admin/teams/${encodeURIComponent(await soilId())}/limit-exempt`, 'PATCH', { exempt });

test('승인 안 된 팀은 확인 체크(limitAck)를 보내도 막힌다 — 화면이 알 수 있게 exempt:false', async () => {
  const r = await team('/submit', 'POST', { useSaved: true, limitAck: true });
  assert.strictEqual(r.status, 400);
  const d = await r.json();
  assert.strictEqual(d.limit, true);
  assert.strictEqual(d.exempt, false);
  assert.strictEqual((await get()).current.status, 'draft');
});

test('사무국이 한도 초과를 승인하면 — 체크 없이는 막히고(exempt:true), 체크하면 제출되며 표시가 남는다', async () => {
  assert.strictEqual((await setExempt(true)).status, 200);
  const t = (await (await admin('/api/admin/teams')).json()).teams.find((x) => x.link_token === TOKEN);
  assert.strictEqual(t.limitExempt, true, '팀 목록에 승인 여부가 실린다');
  // 사업비 관리 화면(공식본 패널 · 사업비 기록 표)이 승인 여부를 그린다
  const off = await (await admin(`/api/admin/teams/${encodeURIComponent(t.id)}/official`)).json();
  assert.strictEqual(off.limitExempt, true);
  const ov = await (await admin('/api/admin/budget-overview')).json();
  const mineOv = ov.teams.find((x) => String(x.id) === String(t.id));
  assert.strictEqual(mineOv.limitExempt, true);
  // 승인 카드가 '지금 한도를 벗어난 줄'을 보여준다 — 변경 중이면 초안 기준
  assert.deepStrictEqual(mineOv.limitOver.map((c) => c.label), ['재료비 / 정부출연금']);
  assert.match(mineOv.limitOver[0].value, /70\.00%/);
  // 기준 안인 팀은 빈 목록
  assert.ok(ov.teams.filter((x) => String(x.id) !== String(t.id)).every((x) => Array.isArray(x.limitOver)));

  const r1 = await team('/submit', 'POST', { useSaved: true });
  assert.strictEqual(r1.status, 400, '체크 안 하면 여전히 막힌다');
  assert.strictEqual((await r1.json()).exempt, true, '화면이 체크박스를 띄울 수 있게 알린다');

  // sameAck: 이 테스트는 한도 초과 승인 흐름만 본다 — 편성내역이 확정본과 같은지(#89)는 따지지 않는다
  const r2 = await team('/submit', 'POST', { useSaved: true, limitAck: true, sameAck: true });
  assert.strictEqual(r2.status, 200);
  const cur = (await r2.json()).current;
  assert.strictEqual(cur.status, 'submitted');
  assert.strictEqual(cur.limitOverride, true, '한도 초과 승인 제출로 표시된다');

  // 사무국 목록에서도 보인다
  const mine = (await (await admin('/api/admin/plan-changes')).json()).changes.find((c) => c.id === cur.id);
  assert.ok(mine, '사무국 목록에 있다');
  assert.strictEqual(mine.limitOverride, true);

  // 다음 테스트를 위해 되돌린다 — 보완 요청으로 다시 작성 중, 승인도 끈다
  const back = await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST', { approve: false, note: '테스트 되돌리기' });
  assert.strictEqual(back.status, 200);
  assert.strictEqual((await setExempt(false)).status, 200);
});

test('기준 안으로 고치면 최종 제출된다 (기준선 60% 딱 맞춤도 통과)', async () => {
  assert.strictEqual((await budgetPut(rowsWith(6000000))).status, 200);
  // sameAck: 이 테스트는 한도 통과만 본다 (편성내역이 확정본과 같아도 그대로 낸다는 뜻 #89)
  const r = await team('/submit', 'POST', { useSaved: true, sameAck: true });
  assert.strictEqual(r.status, 200);
  assert.strictEqual((await get()).current.status, 'submitted');
});

// 저장본이 확정본과 같으면 — 팀이 바꿀 게 없다고 판단한 경우다. 그대로 내도 되지만
// "이번 자료가 최종 회계검토 기준"임을 확인(sameAck)받은 뒤에만 통과시킨다 (#89, 2026-12 팀장 요청).
test('저장본이 확정본과 같으면 — sameAck 전엔 막히고, 체크하면 그대로 제출된다', async () => {
  // 직전 제출건을 승인해 공식본을 확정하고, 새 변경신청을 연다
  const cur = (await get()).current;
  assert.strictEqual((await admin(`/api/admin/plan-changes/${cur.id}/decide`, 'POST', { approve: true, note: '' })).status, 200);
  assert.strictEqual((await team('/new', 'POST', {})).status, 200);
  await team('', 'PUT', full()); // 신청서 변경구분은 채운다

  // 사업계획서·편성내역을 확정본 그대로(안 고치고) 저장 → 초안이 공식본과 같아진다
  const bg = await (await fetch(`${base}/api/t/${TOKEN}/budget`)).json();
  assert.strictEqual((await budgetPut(bg.budget.rows)).status, 200, '확정 편성내역 그대로 저장');
  const pd = await (await fetch(`${base}/api/t/${TOKEN}/plan-doc`)).json();
  const docSame = await fetch(`${base}/api/t/${TOKEN}/plan-doc`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ info: pd.doc.info, sections: pd.doc.sections }),
  });
  assert.strictEqual(docSame.status, 200, '확정 사업계획서 그대로 저장');

  // 둘 다 확정본과 동일 → sameAck 없이는 막히고, 어느 문서가 같은지 알려준다
  const r = await team('/submit', 'POST', { useSaved: true });
  assert.strictEqual(r.status, 400);
  const d = await r.json();
  assert.strictEqual(d.sameAsOfficial, true);
  assert.ok(d.sameDocs.includes('사업계획서'), '사업계획서가 같다고 알린다');
  assert.ok(d.sameDocs.includes('사업비 편성내역'), '편성내역이 같다고 알린다');
  assert.match(d.error, /기존 내용과 동일/);
  assert.strictEqual((await get()).current.status, 'draft', '막힌 제출은 상태를 바꾸지 않는다');

  // 확인 체크(sameAck)하면 기존 내용 그대로 최종 제출된다
  const ok = await team('/submit', 'POST', { useSaved: true, sameAck: true });
  assert.strictEqual(ok.status, 200);
  assert.strictEqual((await get()).current.status, 'submitted');
});
