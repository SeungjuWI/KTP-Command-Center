'use strict';
// 자료 하나만 교체해 다시 제출 — 실제 HTTP 왕복 (mock DB · 인증 우회 · 로컬 파일 저장).
//
// 팀은 체크리스트 자료마다 PDF 를 올리고, 브라우저가 한 파일로 합쳐 제출한다.
// 그 뒤 자료 하나가 잘못됐을 때 전부 다시 올리지 않도록, 제출 기록에 자료별 쪽 수(_docs)를
// 남기고 [자료 교체] 로 합본을 다시 만들어 이전 건을 대신하게 한다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');
const path = require('node:path');
const fs = require('node:fs');
const { PDFDocument } = require('../public/vendor/pdf-lib.min.js');

const ROOT = path.join(__dirname, '..');
const ARCHIVE = path.join(ROOT, 'uploads', 'archive');
const TOKEN = 'dev-tok-fintech'; // 팀3
let proc, base;
const madeFiles = [];

async function pdf(n) {
  const d = await PDFDocument.create();
  for (let i = 0; i < n; i++) d.addPage([300 + i, 400]);
  return Buffer.from(await d.save());
}
const LAYOUT = [
  { id: '0.0', label: '구독 내역 또는 계약서', pages: 2 },
  { id: '0.1', label: '결제 증빙', pages: 1 },
  { id: '1.0', label: '법인계좌 정산 증빙', pages: 1 },
];

function form(fields, file) {
  const fd = new FormData();
  Object.entries(fields).forEach(([k, v]) => fd.append(k, typeof v === 'string' ? v : JSON.stringify(v)));
  if (file) fd.append('files', new Blob([file], { type: 'application/pdf' }), 'merged.pdf');
  return fd;
}
const track = (row) => {
  if (!row || !row.drive_file_id) return row;
  // 운영 드라이브로 새면 바로 멈춘다 — 테스트 파일이 사무국 드라이브에 쌓이면 안 된다
  assert.ok(row.drive_file_id.startsWith('local:'), `로컬이 아닌 곳에 저장됨: ${row.drive_file_id}`);
  madeFiles.push(path.join(ARCHIVE, row.drive_file_id.slice(6)));
  return row;
};

async function submitAitool(token = TOKEN, docs = [LAYOUT]) {
  const r = await fetch(`${base}/api/t/${token}/submit`, {
    method: 'POST',
    body: form({
      categoryId: 'aitool', shared: {},
      entries: [{ amount: '120000', doc: 'AI툴 영수증' }],
      docs,
    }, await pdf(4)),
  });
  const d = await r.json();
  assert.strictEqual(r.status, 200, JSON.stringify(d));
  return track(d.submissions[0]);
}
async function replace(id, docs, file, token = TOKEN) {
  const r = await fetch(`${base}/api/t/${token}/submissions/${id}/replace`, {
    method: 'POST', body: form({ docs }, file === undefined ? await pdf(5) : file),
  });
  const d = await r.json().catch(() => ({}));
  if (d.submission) track(d.submission);
  return { status: r.status, body: d };
}
const mySubs = async (token = TOKEN) => (await (await fetch(`${base}/api/t/${token}/submissions`)).json()).submissions;
const setStatus = (id, status) =>
  fetch(`${base}/api/admin/submissions/${id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, fix_reason: status === 'needs_fix' ? '영수증이 흐립니다' : undefined }),
  });

test.before(async () => {
  ({ proc, base } = await startServer({
    // 서버가 .env.local 을 스스로 읽는다. 빈 값을 먼저 넣어 두면 덮어쓰지 않으므로
    // 파일이 운영 구글드라이브·Blob 으로 가지 않고 로컬(uploads/archive)에 저장되고, 메일도 안 나간다.
    env: {
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_REFRESH_TOKEN: '',
      BLOB_READ_WRITE_TOKEN: '',
      RESEND_API_KEY: '',
    },
    ready: `/api/t/${TOKEN}`,
  }));
});

test.after(() => {
  if (proc) proc.kill();
  madeFiles.forEach((f) => { try { fs.unlinkSync(f); } catch {} });
});

test('제출할 때 자료별 쪽 수가 기록에 함께 남는다', async () => {
  const s = await submitAitool();
  assert.deepStrictEqual(s.data._docs, LAYOUT);
});

test('이상한 layout 은 버리고 제출 자체는 받는다 (기존 제출 흐름을 막지 않는다)', async () => {
  const s = await submitAitool(TOKEN, [[{ id: '0.0', label: 'x', pages: -1 }]]);
  assert.strictEqual(s.data._docs, undefined);
});

test('자료 교체 — 새 합본이 이전 건을 대신하고, 팀 화면에는 새 건만 보인다', async () => {
  const old = await submitAitool();
  const next = LAYOUT.map((d, i) => (i === 1 ? { ...d, pages: 2 } : d));
  const r = await replace(old.id, next);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const s = r.body.submission;
  assert.notStrictEqual(s.id, old.id);
  assert.strictEqual(s.status, 'submitted');
  assert.deepStrictEqual(s.data._docs, next);
  // 입력값(금액·서류명)과 파일명은 그대로 이어받는다
  assert.strictEqual(s.amount, old.amount);
  assert.strictEqual(s.data.doc, 'AI툴 영수증');
  assert.strictEqual(s.category_id, 'aitool');
  const ids = (await mySubs()).map((x) => String(x.id));
  assert.ok(ids.includes(String(s.id)));
  assert.ok(!ids.includes(String(old.id)), '이전 건은 교체됨으로 숨겨져야 한다');
  // 새 파일이 실제로 저장돼 열린다
  const f = await fetch(`${base}/api/t/${TOKEN}/file/${s.id}`);
  assert.strictEqual(f.status, 200);
  const doc = await PDFDocument.load(Buffer.from(await f.arrayBuffer()));
  assert.strictEqual(doc.getPageCount(), 5);
});

test('보완 필요 건도 교체할 수 있다 — 교체하면 제출됨으로 돌아간다', async () => {
  const old = await submitAitool();
  assert.strictEqual((await setStatus(old.id, 'needs_fix')).status, 200);
  const r = await replace(old.id, LAYOUT);
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.submission.status, 'submitted');
  assert.strictEqual(r.body.submission.fix_reason == null, true);
});

test('이미 교체된 건을 다시 교체하려 하면 409 (두 번 눌러 두 건이 생기지 않게)', async () => {
  const old = await submitAitool();
  assert.strictEqual((await replace(old.id, LAYOUT)).status, 200);
  const again = await replace(old.id, LAYOUT);
  assert.strictEqual(again.status, 409);
  assert.match(again.body.error, /새로고침/);
});

test('승인된 건은 교체할 수 없다', async () => {
  const old = await submitAitool();
  await setStatus(old.id, 'approved');
  const r = await replace(old.id, LAYOUT);
  assert.strictEqual(r.status, 409);
  assert.match(r.body.error, /승인/);
});

test('자료별 기록이 없는 예전 제출은 교체할 수 없다', async () => {
  const seed = (await mySubs()).find((s) => !(s.data && s.data._docs) && s.status !== 'approved');
  assert.ok(seed, '시드에 기록 없는 제출이 있어야 한다');
  const r = await replace(seed.id, LAYOUT);
  assert.strictEqual(r.status, 409);
});

test('다른 팀의 제출은 교체할 수 없다', async () => {
  const old = await submitAitool();
  const r = await replace(old.id, LAYOUT, undefined, 'dev-tok-neuron');
  assert.strictEqual(r.status, 403);
});

test('자료 수가 기록과 다르거나 layout 이 깨졌으면 400', async () => {
  const old = await submitAitool();
  assert.strictEqual((await replace(old.id, LAYOUT.slice(0, 2))).status, 400);
  assert.strictEqual((await replace(old.id, [{ label: '', pages: 1 }])).status, 400);
});

test('PDF 가 아닌 파일은 거절한다', async () => {
  const old = await submitAitool();
  const r = await replace(old.id, LAYOUT, Buffer.from('not a pdf'));
  assert.strictEqual(r.status, 400);
});

test('일반 재제출은 같은 대상자·같은 달의 보완 필요 건만 교체한다 (다른 사람 건을 숨기지 않는다)', async () => {
  const token = 'dev-tok-neuron'; // 팀1 — 체류비 6월 홍길동·김서연 시드
  const before = await mySubs(token);
  const hong = before.find((s) => s.category_id === 'stay' && s.person_name === '홍길동');
  const kim = before.find((s) => s.category_id === 'stay' && s.person_name === '김서연');
  await setStatus(hong.id, 'needs_fix');
  await setStatus(kim.id, 'needs_fix');
  const r = await fetch(`${base}/api/t/${token}/submit`, {
    method: 'POST',
    body: form({
      categoryId: 'stay', shared: { month: hong.month },
      entries: [{ person: '홍길동', month: hong.month }],
    }, await pdf(1)),
  });
  const d = await r.json();
  assert.strictEqual(r.status, 200, JSON.stringify(d));
  track(d.submissions[0]);
  const ids = (await mySubs(token)).map((s) => String(s.id));
  assert.ok(!ids.includes(String(hong.id)), '홍길동의 이전 보완 건은 교체됨');
  assert.ok(ids.includes(String(kim.id)), '김서연의 보완 건은 그대로 남아야 한다');
});
