'use strict';
// 반복 서류 자동 불러오기 · 자료 옵션 — 실제 HTTP 왕복 (mock DB · 인증 우회 · 로컬 파일 저장).
//
// 사무국이 [항목 편집] 에서 자료마다 필수/선택 · 여러 파일 · 재사용 키를 고르면 팀 화면에 그대로
// 내려가고, 팀이 낸 합본에는 재사용 키가 쪽 수와 함께 남는다. 다른 항목을 낼 때 팀 화면은
// 그 합본을 받아 같은 키의 쪽만 떼어 붙인다 — 여기서는 브라우저와 같은 코드로 그 과정을 밟는다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');
const path = require('node:path');
const fs = require('node:fs');
const { PDFDocument } = require('../public/vendor/pdf-lib.min.js');
const DocReuse = require('../public/doc-reuse.js');
const PdfMerge = require('../public/pdf-merge.js');

const ROOT = path.join(__dirname, '..');
const ARCHIVE = path.join(ROOT, 'uploads', 'archive');
const TOKEN = 'dev-tok-medilog'; // 팀4
let proc, base;
const madeFiles = [];

// 쪽마다 폭을 달리해, 떼어 온 쪽이 정말 그 자료의 쪽인지 확인할 수 있게 한다
async function pdfOf(widths) {
  const d = await PDFDocument.create();
  widths.forEach((w) => d.addPage([w, 400]));
  return Buffer.from(await d.save());
}
const widthsOf = async (bytes) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => Math.round(p.getWidth()));

function form(fields, file) {
  const fd = new FormData();
  Object.entries(fields).forEach(([k, v]) => fd.append(k, typeof v === 'string' ? v : JSON.stringify(v)));
  if (file) fd.append('files', new Blob([file], { type: 'application/pdf' }), 'merged.pdf');
  return fd;
}
const track = (row) => {
  if (!row || !row.drive_file_id) return row;
  assert.ok(row.drive_file_id.startsWith('local:'), `로컬이 아닌 곳에 저장됨: ${row.drive_file_id}`);
  madeFiles.push(path.join(ARCHIVE, row.drive_file_id.slice(6)));
  return row;
};
const teamView = async () => (await fetch(`${base}/api/t/${TOKEN}/submissions`)).json();

test.before(async () => {
  ({ proc, base } = await startServer({
    env: {
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_REFRESH_TOKEN: '',
      BLOB_READ_WRITE_TOKEN: '',
      RESEND_API_KEY: '',
      REUSE_PART_BYTES: '200', // 쪽 떼기 응답을 조각으로 나누는 길을 타게 작게 (뗀 2쪽이 500바이트 안팎)
    },
    ready: `/api/t/${TOKEN}`,
  }));
});

test.after(() => {
  if (proc) proc.kill();
  madeFiles.forEach((f) => { try { fs.unlinkSync(f); } catch {} });
});

test('항목 편집에서 고른 자료 옵션이 저장되고 팀 화면에 그대로 내려간다', async () => {
  const checklist = [
    { title: '결제 증빙', items: [
      { label: '구독 내역 또는 계약서' },
      { label: '매출전표', required: false, multiple: true },
      { label: '카드전표', required: false, multiple: true },
    ] },
    { title: '정산 증빙', items: [
      { label: '법인계좌사본', reuse: '법인계좌사본', reusePer: 'team' },
      { label: '이체내역서' },
    ] },
  ];
  const r = await fetch(`${base}/api/admin/categories/aitool`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ checklist }),
  });
  assert.strictEqual(r.status, 200, await r.text());

  const cat = (await teamView()).categories.find((c) => c.id === 'aitool');
  const items = cat.checklist.flatMap((g) => g.items);
  const by = (l) => items.find((it) => it.label === l);
  assert.strictEqual(by('구독 내역 또는 계약서').required, true);
  assert.strictEqual(by('매출전표').required, false);
  assert.strictEqual(by('매출전표').multiple, true);
  assert.strictEqual(by('카드전표').required, false);
  assert.strictEqual(by('법인계좌사본').reuse, '법인계좌사본');
  assert.strictEqual(by('법인계좌사본').reusePer, 'team');
  assert.strictEqual(by('이체내역서').reuse, undefined);
});

test('낸 합본에는 재사용 키가 남고, 다른 항목에서 그 쪽만 떼어 불러올 수 있다', async () => {
  // 선택 자료(카드전표)는 비우고, 매출전표는 2개를 한 자리에 합쳐 2쪽 — 팀 화면이 만드는 layout 그대로
  const layout = [
    { id: '0.0', label: '구독 내역 또는 계약서', pages: 1 },
    { id: '0.1', label: '매출전표', pages: 2 },
    { id: '1.0', label: '법인계좌사본', pages: 2, reuse: '법인계좌사본' },
    { id: '1.1', label: '이체내역서', pages: 1 },
  ];
  const r = await fetch(`${base}/api/t/${TOKEN}/submit`, {
    method: 'POST',
    body: form({
      categoryId: 'aitool', shared: {},
      entries: [{ amount: '99000', doc: 'AI툴 영수증' }],
      docs: [layout],
    }, await pdfOf([301, 302, 303, 304, 305, 306])),
  });
  const d = await r.json();
  assert.strictEqual(r.status, 200, JSON.stringify(d));
  const s = track(d.submissions[0]);
  assert.deepStrictEqual(s.data._docs, layout);

  // 항공비의 법인계좌사본 자리 — 같은 재사용 키
  const view = await teamView();
  const air = view.categories.find((c) => c.id === 'airfare');
  const item = air.checklist.flatMap((g) => g.items).find((it) => it.reuse === '법인계좌사본');
  assert.ok(item, '항공비 법인계좌사본에 재사용 키가 있어야 한다 (mock 시드)');
  const src = DocReuse.findSource(view.submissions, item);
  assert.strictEqual(String(src.sub.id), String(s.id));

  const f = await fetch(`${base}/api/t/${TOKEN}/file/${src.sub.id}`);
  assert.strictEqual(f.status, 200);
  const merged = new Uint8Array(await f.arrayBuffer());
  const piece = await PdfMerge.extract(merged, src.sub.data._docs, src.index);
  assert.deepStrictEqual(await widthsOf(piece), [304, 305], '법인계좌사본 2쪽만 떼어 온다');
});

// 운영 문의: "통장사본 자동 불러오기가 가끔 안 된다" — 합본이 4.5MB 를 넘으면 Vercel 함수 응답
// 한도에 걸려 브라우저가 합본을 못 받았다. 서버가 그 자료의 쪽만 떼어 보낸다.
test('서버가 합본에서 그 자료의 쪽만 떼어 보낸다 (합본을 통째로 받지 않는다)', async () => {
  const view = await teamView();
  const item = { label: '법인계좌사본', reuse: '법인계좌사본', reusePer: 'team' };
  const src = DocReuse.findSource(view.submissions, item);
  const url = `${base}/api/t/${TOKEN}/file/${src.sub.id}/doc/${src.index}`;
  const r = await fetch(url);
  assert.strictEqual(r.status, 200);
  // 이 테스트 서버는 조각 크기를 작게(REUSE_PART_BYTES) 띄웠다 — 4.5MB 넘는 쪽을 흉내 낸다
  const parts = Number(r.headers.get('x-parts'));
  const total = Number(r.headers.get('x-total-size'));
  assert.ok(parts > 1, `조각으로 나뉘어야 한다 (parts=${parts})`);
  const chunks = [Buffer.from(await r.arrayBuffer())];
  for (let p = 1; p < parts; p++) {
    const x = await fetch(`${url}?part=${p}`);
    assert.strictEqual(x.status, 200);
    chunks.push(Buffer.from(await x.arrayBuffer()));
  }
  chunks.slice(0, -1).forEach((c) => assert.ok(c.length <= 200, '조각마다 한도 아래'));
  const piece = Buffer.concat(chunks);
  assert.strictEqual(piece.length, total);
  assert.deepStrictEqual(await widthsOf(piece), [304, 305], '이어 붙이면 법인계좌사본 2쪽');
  const over = await fetch(`${url}?part=${parts}`);
  assert.strictEqual(over.status, 416);
});

test('쪽 떼기: 다른 팀 토큰 · 없는 자료 번호는 막는다', async () => {
  const view = await teamView();
  const mine = view.submissions.find((x) => x.data && x.data._docs);
  const other = await fetch(`${base}/api/t/dev-tok-neuron/file/${mine.id}/doc/0`);
  assert.strictEqual(other.status, 403);
  const none = await fetch(`${base}/api/t/${TOKEN}/file/${mine.id}/doc/99`);
  assert.strictEqual(none.status, 404);
  const bad = await fetch(`${base}/api/t/${TOKEN}/file/${mine.id}/doc/x`);
  assert.strictEqual(bad.status, 404);
});

test('쪽 떼기: 쪽 기록이 없는 예전 제출본은 404 로 알려준다', async () => {
  const view = await teamView();
  const old = view.submissions.find((x) => !(x.data && x.data._docs));
  assert.ok(old, 'mock 시드에 예전 모양 제출이 있어야 한다');
  const r = await fetch(`${base}/api/t/${TOKEN}/file/${old.id}/doc/0`);
  assert.strictEqual(r.status, 404);
});

test('보완 사유가 다른 서류면 보완 건의 통장사본도 불러온다', async () => {
  const view = await teamView();
  const mine = view.submissions.find((x) => x.data && x.data._docs && x.category_id === 'aitool');
  const p = await fetch(`${base}/api/admin/submissions/${mine.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'needs_fix', fix_reason: '매출전표 금액이 신청 금액과 다릅니다' }),
  });
  assert.strictEqual(p.status, 200, await p.text());
  const again = await teamView();
  const item = { label: '법인계좌사본', reuse: '법인계좌사본', reusePer: 'team' };
  const src = DocReuse.findSource(again.submissions, item);
  assert.ok(src, '보완 사유가 매출전표면 통장사본은 쓸 수 있다');
  assert.strictEqual(String(src.sub.id), String(mine.id));
});

test('보완 요청을 받은 건의 서류는 다시 불러오지 않는다', async () => {
  const view = await teamView();
  const mine = view.submissions.find((x) => x.data && x.data._docs && x.category_id === 'aitool');
  await fetch(`${base}/api/admin/submissions/${mine.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'needs_fix', fix_reason: '법인계좌사본이 흐립니다' }),
  });
  const again = await teamView();
  const item = { label: '법인계좌사본', reuse: '법인계좌사본', reusePer: 'team' };
  assert.strictEqual(DocReuse.findSource(again.submissions, item), null);
});
