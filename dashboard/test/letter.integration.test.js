'use strict';
// 협약 변경 공문 통합 테스트 — 승인된 변경신청으로 공문을 만들고 → 직인을 얹어 제출 →
// 사무국이 보완 요청 · 승인(회신 공문)하는 한 바퀴를 실제 HTTP 왕복으로 돈다.
// (mock DB · 관리자 인증 우회 · DEV_MOCK_LETTER=1 로 그린셀에 승인된 변경신청을 깐다)

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

const GC = 'dev-tok-greencell'; // 승인된 변경신청이 있는 팀
const NEURON = 'dev-tok-neuron'; // 변경신청이 없는 팀
const SEAL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
let proc, base;

const req = (url, method, body) => fetch(`${base}${url}`, {
  method: method || 'GET',
  headers: { 'Content-Type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
});
const team = (tok, p, method, body) => req(`/api/t/${tok}/letter${p || ''}`, method, body);
const json = async (r) => ({ status: r.status, ...(await r.json()) });

const footer = { zip: '04763', address: '서울특별시 성동구 왕십리로 83', phone: '02-123-4567', email: 'ceo@greencell.test', submitter: '박민준' };

test.before(async () => {
  ({ proc, base } = await startServer({
    env: {
      DEV_MOCK_LETTER: '1',
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_REFRESH_TOKEN: '',
      BLOB_READ_WRITE_TOKEN: '',
      RESEND_API_KEY: '',
    },
    ready: `/api/t/${GC}/letter`,
  }));
});
test.after(() => { if (proc) proc.kill(); });

test('변경신청이 없는 팀 — 승인 건으로는 못 만들고, 공문만 따로는 된다', async () => {
  const d = await json(await team(NEURON));
  assert.strictEqual(d.ready, true);
  assert.strictEqual(d.current, null);
  assert.strictEqual(d.source, null);
  assert.deepStrictEqual(d.canStart, { linked: false, standalone: true });
  const r = await json(await team(NEURON, '/new', 'POST', {}));
  assert.strictEqual(r.status, 400);
});

test('승인된 변경신청이 있는 팀 — 공문을 만들면 신청사항과 표가 채워진다', async () => {
  const d0 = await json(await team(GC));
  assert.deepStrictEqual(d0.canStart, { linked: true, standalone: true });
  assert.ok(d0.source && d0.source.budget, '편성내역 승인 전 · 후가 재료로 온다');

  const d = await json(await team(GC, '/new', 'POST', {}));
  assert.strictEqual(d.status, 200);
  const c = d.current;
  assert.strictEqual(c.status, 'draft');
  assert.strictEqual(c.changeId, 'pc-letter-1');
  // 보수 감액 + 일용임금 신설(인건비 세목 간), 재료비 증액(비목 간) → 승인사항,
  // 참여인력 변경 → 통보사항. 2026-11-19 부터 둘 다 공문 한 건에 담는다 (신청 구분 "승인 / 통보").
  assert.strictEqual(c.body.kind, 'approval');
  assert.deepStrictEqual(c.body.picks, ['a4', 'a7', 'n3']);
  assert.strictEqual(c.body.rows[0].before, '- 인건비 60,000,000원\n- 운영비 72,000,000원');
  assert.strictEqual(c.body.rows[0].after, '- 인건비 49,500,000원\n- 운영비 82,500,000원');
  assert.strictEqual(c.body.corp, '주식회사 그린셀');
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  assert.strictEqual(c.body.appliedOn, today);
  assert.strictEqual(c.hasSeal, false);
  // 작성 중에는 또 만들 수 없다
  assert.deepStrictEqual(d.canStart, { linked: false, standalone: false });
});

test('직인 없이는 제출이 안 되고, 이상한 이미지는 저장도 안 된다', async () => {
  const cur = (await json(await team(GC))).current;
  const body = { ...cur.body, footer };
  const r1 = await json(await team(GC, '/submit', 'POST', { body }));
  assert.strictEqual(r1.status, 400);
  assert.match(r1.error, /직인/);
  const r2 = await json(await team(GC, '', 'PUT', { body, sealImg: 'data:image/svg+xml;base64,PHN2Zz4=' }));
  assert.strictEqual(r2.status, 400);
});

test('직인 · 자리 · 날짜를 저장하고 제출하면 검토 중이 되어 잠긴다', async () => {
  const cur = (await json(await team(GC))).current;
  const body = { ...cur.body, footer, appliedOn: '2026-11-03', seal: { x: 55, y: -8, w: 15 } };
  const s = await json(await team(GC, '', 'PUT', { body, sealImg: SEAL }));
  assert.strictEqual(s.status, 200);
  assert.strictEqual(s.current.hasSeal, true);
  assert.strictEqual(s.current.sealImg, SEAL);
  assert.deepStrictEqual(s.current.body.seal, { x: 55, y: -8, w: 15 });
  // 신청 날짜는 팀이 적은 날짜 그대로 (이메일 등으로 먼저 승인받은 팀이 실제 날짜를 쓴다)
  assert.strictEqual(s.current.body.appliedOn, '2026-11-03');
  // 비워서 저장하면 오늘(한국 시간)로 채운다
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
  const empty = await json(await team(GC, '', 'PUT', { body: { ...body, appliedOn: '' } }));
  assert.strictEqual(empty.current.body.appliedOn, today);

  // 직인을 다시 안 보내면 저장된 직인으로 낸다
  const sub = await json(await team(GC, '/submit', 'POST', { body }));
  assert.strictEqual(sub.status, 200);
  assert.strictEqual(sub.current.status, 'submitted');
  assert.strictEqual(sub.current.body.appliedOn, '2026-11-03', '제출할 때도 팀이 적은 날짜 그대로');
  // 승인 · 통보를 함께 고른 공문 — 저장 · 제출을 거쳐도 통보사항 줄이 빠지지 않는다
  assert.deepStrictEqual(sub.current.body.picks, ['a4', 'a7', 'n3']);
  assert.deepStrictEqual(sub.current.body.rows.map((r) => r.key), ['a4', 'a7', 'n3']);
  const again = await json(await team(GC, '', 'PUT', { body }));
  assert.strictEqual(again.status, 400);
});

test('사무국 — 목록에 뜨고, 한 건을 열면 직인까지 온다. 보완 요청은 사유가 있어야 한다', async () => {
  const list = await json(await req('/api/admin/letters'));
  const mine = list.letters.find((x) => x.teamName === '그린셀');
  assert.ok(mine);
  assert.strictEqual(mine.sealImg, undefined, '목록에는 직인 본체를 싣지 않는다');
  const one = await json(await req(`/api/admin/letters/${mine.id}`));
  assert.strictEqual(one.letter.sealImg, SEAL);

  const bad = await json(await req(`/api/admin/letters/${mine.id}/decide`, 'POST', { approve: false, note: '짧' }));
  assert.strictEqual(bad.status, 400);
  const fix = await json(await req(`/api/admin/letters/${mine.id}/decide`, 'POST', { approve: false, note: '사유 칸을 더 구체적으로 적어주세요.' }));
  assert.strictEqual(fix.status, 200);

  const t = await json(await team(GC));
  assert.strictEqual(t.current.status, 'needs_fix');
  assert.strictEqual(t.current.unseen, true);
  const init = await (await req(`/api/t/${GC}`)).json();
  assert.strictEqual(init.letter.unseen, true, '첫 화면에서 공문 탭 빨간 점');
  await team(GC, '/seen', 'POST', {});
  assert.strictEqual((await json(await team(GC))).current.unseen, false);
});

test('다시 내고 사무국이 회신 공문과 함께 승인한다 → 같은 변경신청으로는 또 못 만든다', async () => {
  const cur = (await json(await team(GC))).current;
  const body = { ...cur.body, rows: cur.body.rows.map((r) => ({ ...r, reason: r.reason + ' (보완)' })) };
  assert.strictEqual((await team(GC, '/submit', 'POST', { body })).status, 200);

  const id = cur.id;
  // 보완 요청 전에 열어 둔 화면(옛 제출 시각)으로는 승인되지 않는다
  const stale = await json(await req(`/api/admin/letters/${id}/decide`, 'POST', { approve: true, seenAt: cur.submittedAt }));
  assert.strictEqual(stale.status, 409);
  const fresh = (await json(await req(`/api/admin/letters/${id}`))).letter;
  const ok = await json(await req(`/api/admin/letters/${id}/decide`, 'POST', {
    seenAt: fresh.submittedAt,
    approve: true, reply: { date: '2026-11-20', docNo: 'LL-OF-2026-11-07', content: '비목 간 변경 등' },
  }));
  assert.strictEqual(ok.status, 200);
  const one = await json(await req(`/api/admin/letters/${id}`));
  assert.strictEqual(one.letter.status, 'approved');
  assert.strictEqual(one.letter.reply.docNo, 'LL-OF-2026-11-07');
  assert.strictEqual(one.letter.reply.subject, '', '고치지 않은 칸은 비워 두고 화면이 자동 문구로 채운다');
  // 승인 뒤에도 시행 번호는 고칠 수 있다
  const re = await json(await req(`/api/admin/letters/${id}/reply`, 'PUT', { reply: { date: '2026-11-21', docNo: 'LL-OF-2026-11-08' } }));
  assert.strictEqual(re.status, 200);
  assert.strictEqual((await json(await req(`/api/admin/letters/${id}`))).letter.reply.docNo, 'LL-OF-2026-11-08');

  const t = await json(await team(GC));
  assert.strictEqual(t.current.status, 'approved');
  assert.deepStrictEqual(t.canStart, { linked: false, standalone: true });
  const dup = await json(await team(GC, '/new', 'POST', {}));
  assert.strictEqual(dup.status, 400);
  // 공문만 따로 — 발신 정보 · 직인은 지난 공문에서 이어받는다
  const alone = await json(await team(GC, '/new', 'POST', { standalone: true }));
  assert.strictEqual(alone.status, 200);
  assert.deepStrictEqual(alone.current.body.picks, []);
  assert.strictEqual(alone.current.changeId, null);
  assert.strictEqual(alone.current.body.footer.email, footer.email);
  assert.strictEqual(alone.current.hasSeal, true);
  assert.strictEqual(alone.history.length, 1);
});

// 통보사항은 기업이 알리는 것이라 사무국 회신 공문이 없다 (2026-11-19 사무국 확인)
test('통보사항만 낸 공문 — 회신 공문 없이 확인으로 끝난다', async () => {
  const cur = (await json(await team(GC))).current; // 위에서 만든 '공문만 따로' 초안
  const body = {
    ...cur.body, footer, appliedOn: '2026-11-19',
    picks: ['n3'], rows: [{ key: 'n3', title: '참여인력 변경', before: '2명', after: '3명', reason: '채용' }],
  };
  const sub = await json(await team(GC, '/submit', 'POST', { body }));
  assert.strictEqual(sub.status, 200);
  assert.strictEqual(sub.current.body.kind, 'notice');
  const fresh = (await json(await req(`/api/admin/letters/${cur.id}`))).letter;
  // 화면은 회신 칸 없이 approve 만 보낸다
  const ok = await json(await req(`/api/admin/letters/${cur.id}/decide`, 'POST', { approve: true, seenAt: fresh.submittedAt }));
  assert.strictEqual(ok.status, 200);
  const one = (await json(await req(`/api/admin/letters/${cur.id}`))).letter;
  assert.strictEqual(one.status, 'approved');
  assert.strictEqual(one.reply.date, '', '회신 공문은 만들지 않는다');
});
