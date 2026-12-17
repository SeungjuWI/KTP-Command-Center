'use strict';
// 사업계획서 최초 등록 통합 테스트 — 사업계획서 기능이 생기기 전에 확정된 팀이
// 변경신청 없이 사업계획서를 한 번 등록하는 흐름을 실제 HTTP 왕복으로 돈다
// (mock DB · 관리자 인증 우회 · DEV_MOCK_PLANFIX 판).
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

let proc, base;

const call = (p, method, body) =>
  fetch(`${base}${p}`, {
    method: method || 'GET',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
const doc = async (tok) => (await call(`/api/t/${tok}/plan-doc`)).json();
const list = async () => (await call('/api/admin/plan-doc/autofill')).json();
const row = (d, id) => d.teams.find((t) => String(t.id) === String(id));
const filled = (tech) => ({
  info: { teamName: '그린셀', leaderName: '박민준' },
  sections: { tech: tech || '배터리 재활용 기술', biz: '국내 사업화 계획' },
  source: '그린셀_수정사업계획서.pdf',
});

test.before(async () => {
  ({ proc, base } = await startServer({
    env: {
      DEV_MOCK_PLANFIX: '1',
    },
    ready: `/api/t/dev-tok-greencell/plan-doc`,
  }));
});

test.after(() => { if (proc) proc.kill(); });

test('확정됐는데 사업계획서가 비어 있으면 변경신청 없이 등록할 수 있다', async () => {
  const d = await doc('dev-tok-greencell');
  assert.strictEqual(d.mode, 'locked');
  assert.ok(d.register, '최초 등록이 열린다');
  assert.strictEqual(d.register.autoFilledAt, null);
});

test('사업계획서를 이미 등록한 확정 팀은 지금처럼 변경신청으로만 고친다', async () => {
  const d = await doc('dev-tok-fintech');
  assert.strictEqual(d.mode, 'locked');
  assert.strictEqual(d.register, null);
  const r = await call('/api/t/dev-tok-fintech/plan-doc', 'PUT', filled());
  assert.strictEqual(r.status, 403);
  assert.strictEqual((await r.json()).needsChange, true);
});

test('사무국 목록 — 채울 팀만 ready, 나머지는 이유와 함께 빠진다', async () => {
  const d = await list();
  assert.strictEqual(d.category.label, '수정사업계획서');
  const green = row(d, 2);
  assert.strictEqual(green.state, 'ready');
  // 교체된 옛 파일이 아니라 최신 파일을 고른다
  assert.strictEqual(green.file.name, '그린셀_수정사업계획서.pdf');
  assert.strictEqual(row(d, 5).state, 'ready');
  assert.strictEqual(row(d, 3).state, 'done', '이미 등록한 팀은 다시 채우지 않는다');
  assert.strictEqual(row(d, 1).state, 'ready', '확정 전 팀도 채운다');
  assert.strictEqual(row(d, 6).state, 'skip', '낸 파일이 없는 팀은 빠진다');
});

test('확정 전 팀 — 채우면 확인 대기, 등록해도 확정 전까지는 바로 고친다', async () => {
  const tok = 'dev-tok-neuron';
  assert.strictEqual((await doc(tok)).register, null, '채우기 전에는 등록 안내가 없다');
  assert.strictEqual((await call('/api/admin/teams/1/plan-doc/autofill', 'POST', filled())).status, 200);

  let d = await doc(tok);
  assert.strictEqual(d.mode, 'free');
  assert.ok(d.register && d.register.autoFilledAt, '팀 화면에 확인 대기로 뜬다');
  assert.strictEqual(row(await list(), 1).state, 'waiting');
  // 확인 중 저장해도 대기는 그대로
  assert.strictEqual((await call(`/api/t/${tok}/plan-doc`, 'PUT', filled('팀이 고친 글'))).status, 200);
  assert.ok((await doc(tok)).register);

  d = await (await call(`/api/t/${tok}/plan-doc/register`, 'POST', {})).json();
  assert.strictEqual(d.register, null);
  assert.strictEqual(d.mode, 'free');
  assert.strictEqual((await call(`/api/t/${tok}/plan-doc`, 'PUT', filled('등록 뒤 고친 글'))).status, 200);
  d = await doc(tok);
  assert.strictEqual(d.register, null, '등록 뒤 저장은 다시 확인 대기로 돌리지 않는다');
  assert.strictEqual(d.doc.sections.tech, '등록 뒤 고친 글');
  assert.strictEqual(row(await list(), 1).state, 'done');
});

test('확정 전 팀이 직접 써 둔 사업계획서는 덮지 않는다', async () => {
  assert.strictEqual((await call('/api/t/dev-tok-soil/plan-doc', 'PUT', filled())).status, 200);
  const s = row(await list(), 6);
  assert.strictEqual(s.state, 'done');
  assert.match(s.reason, /직접 작성/);
  assert.strictEqual((await call('/api/admin/teams/6/plan-doc/autofill', 'POST', filled())).status, 409);
});

test('자동 채우기용 파일 열기는 수정사업계획서 항목만 된다', async () => {
  // 시드 1번 제출은 항공비 증빙이다
  const r = await call('/api/admin/plan-doc/autofill/file/1');
  assert.strictEqual(r.status, 403);
});

test('읽은 내용이 없으면 채우지 않는다', async () => {
  const r = await call('/api/admin/teams/5/plan-doc/autofill', 'POST', { info: {}, sections: {} });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(row(await list(), 5).state, 'ready', '실패한 팀은 그대로 다시 시도할 수 있다');
});

test('사무국이 채우면 팀 화면에 확인 대기로 뜨고, 한 번 채운 팀은 다시 덮지 않는다', async () => {
  const r = await call('/api/admin/teams/2/plan-doc/autofill', 'POST', filled());
  assert.strictEqual(r.status, 200);

  const d = await doc('dev-tok-greencell');
  assert.ok(d.register && d.register.autoFilledAt, '자동으로 채웠다는 표시가 있다');
  assert.strictEqual(d.register.sourceName, '그린셀_수정사업계획서.pdf');
  assert.strictEqual(d.doc.sections.tech, '배터리 재활용 기술');
  assert.strictEqual(row(await list(), 2).state, 'waiting');

  const again = await call('/api/admin/teams/2/plan-doc/autofill', 'POST', filled('덮어쓰면 안 되는 글'));
  assert.strictEqual(again.status, 409);
  assert.strictEqual((await doc('dev-tok-greencell')).doc.sections.tech, '배터리 재활용 기술');
});

test('팀은 등록 완료 전까지 고쳐 저장할 수 있고, 저장해도 확인 대기는 그대로다', async () => {
  const r = await call('/api/t/dev-tok-greencell/plan-doc', 'PUT', filled('팀이 고친 기술 소개'));
  assert.strictEqual(r.status, 200);
  const d = await r.json();
  assert.strictEqual(d.doc.sections.tech, '팀이 고친 기술 소개');
  assert.ok(d.register, '저장만으로는 등록되지 않는다');
});

test('[등록 완료]를 누르면 공식본으로 잠기고 기록 표에 남는다', async () => {
  const r = await call('/api/t/dev-tok-greencell/plan-doc/register', 'POST', {});
  assert.strictEqual(r.status, 200);
  const d = await r.json();
  assert.strictEqual(d.register, null);
  assert.strictEqual(d.mode, 'locked');
  assert.strictEqual((await call('/api/t/dev-tok-greencell/plan-doc', 'PUT', filled())).status, 403);
  assert.strictEqual((await call('/api/t/dev-tok-greencell/plan-doc/register', 'POST', {})).status, 400);

  const ov = await (await call('/api/admin/budget-overview')).json();
  const g = ov.teams.find((t) => String(t.id) === '2');
  assert.strictEqual(g.register.waiting, false);
  assert.strictEqual(g.register.registeredBy, 'team');
  assert.ok(g.register.autoFilledAt && g.register.registeredAt);
  assert.strictEqual(row(await list(), 2).state, 'done');
});

test('파일이 읽히지 않은 팀은 직접 PDF 를 올려 등록한다 — 빈 문서는 등록하지 않는다', async () => {
  // 메디로그를 확정해 사업계획서가 빈 확정 팀으로 만든다
  await call('/api/admin/teams/4/budget-lock', 'PATCH', { locked: true });
  const tok = 'dev-tok-medilog';
  assert.ok((await doc(tok)).register);
  assert.strictEqual((await call(`/api/t/${tok}/plan-doc/register`, 'POST', {})).status, 400);

  assert.strictEqual((await call(`/api/t/${tok}/plan-doc`, 'PUT', filled())).status, 200);
  const d = await doc(tok);
  assert.ok(d.register, '직접 저장해도 등록 전까지는 고칠 수 있다');
  assert.strictEqual(d.register.autoFilledAt, null);
  assert.strictEqual(row(await list(), 4).state, 'waiting', '팀이 쓰고 있는 문서는 사무국이 덮지 않는다');

  assert.strictEqual((await call(`/api/t/${tok}/plan-doc/register`, 'POST', {})).status, 200);
  assert.strictEqual((await doc(tok)).register, null);
});

test('팀이 등록을 미루면 사무국이 대신 등록할 수 있다', async () => {
  assert.strictEqual((await call('/api/admin/teams/5/plan-doc/register', 'POST', {})).status, 400, '빈 문서는 안 된다');
  // 글자 정보가 없는 파일은 사무국이 글자 인식(OCR)으로 채운다 — 팀 화면이 더 꼼꼼히 보라고 알린다
  await call('/api/admin/teams/5/plan-doc/autofill', 'POST', { ...filled(), ocr: true });
  assert.strictEqual((await doc('dev-tok-robo')).register.ocr, true);
  // 사업비 기록 패널 — 팀이 등록하기 전에는 공식본이 아니라고 알린다
  const before = await (await call('/api/admin/teams/5/official')).json();
  assert.strictEqual(before.doc.waiting, true);
  const r = await call('/api/admin/teams/5/plan-doc/register', 'POST', {});
  assert.strictEqual(r.status, 200);
  assert.strictEqual((await (await call('/api/admin/teams/5/official')).json()).doc.waiting, false);
  assert.strictEqual((await doc('dev-tok-robo')).register, null);
  const ov = await (await call('/api/admin/budget-overview')).json();
  assert.notStrictEqual(ov.teams.find((t) => String(t.id) === '5').register.registeredBy, 'team');
});

test('사업비 기록 패널 — 팀 공식본은 지금 사업계획서 · 편성내역 · 확정 여부를 함께 준다', async () => {
  const fin = await (await call('/api/admin/teams/3/official')).json();
  assert.strictEqual(fin.team.name, '핀테크브릿지');
  assert.strictEqual(fin.locked, true);
  assert.strictEqual(fin.doc.waiting, false);
  assert.strictEqual(fin.doc.doc.sections.tech, '이미 등록한 사업계획서');
  assert.strictEqual(fin.budget.updatedAt, null, '편성내역을 안 쓴 팀은 비어 있다');

  const neuron = await (await call('/api/admin/teams/1/official')).json();
  assert.strictEqual(neuron.locked, false);
  assert.ok(neuron.budget.updatedAt);
  assert.ok(neuron.budget.calc.total > 0);
  assert.strictEqual(neuron.budget.ready, true, '조회가 됐으면 ready — 실패와 미작성을 화면이 구분한다');
  assert.strictEqual(neuron.doc.ready, true);

  assert.strictEqual((await call('/api/admin/teams/999/official')).status, 404);
});
