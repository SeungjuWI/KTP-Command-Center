'use strict';
// 개발 로그 통합 테스트 — 팀이 PDF 불러오기 결과를 보내면 사무국 [보안 로그 › 개발 로그] 에만 보인다 (mock DB).
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const TOKEN = 'dev-tok-soil';
let proc, base;

const send = (body, token) =>
  fetch(`${base}/api/t/${token || TOKEN}/pdf-read-log`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
const logs = async (q) => (await fetch(`${base}/api/admin/audit?${q || ''}`)).json();

test.before(async () => {
  const port = 5100 + Math.floor(Math.random() * 200);
  base = `http://127.0.0.1:${port}`;
  proc = spawn('node', ['server.js'], {
    cwd: ROOT,
    // 드라이브·Blob·메일 키를 비운다 — 서버가 .env 를 읽어 운영 저장소로 나가지 않게
    env: {
      ...process.env, DEV_AUTH_BYPASS: '1', DEV_MOCK_DB: '1', PORT: String(port),
      GOOGLE_CLIENT_ID: '', GOOGLE_CLIENT_SECRET: '', GOOGLE_REFRESH_TOKEN: '',
      BLOB_READ_WRITE_TOKEN: '', RESEND_API_KEY: '',
    },
    stdio: 'ignore',
  });
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${base}/api/t/${TOKEN}/plan-doc`);
      if (r.ok) return;
    } catch { /* 아직 안 떴다 */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('테스트용 서버가 뜨지 않았습니다');
});

test.after(() => { if (proc) proc.kill(); });

test('불러오기 결과를 보내면 개발 로그에 남고, 보안 로그에는 섞이지 않는다', async () => {
  const ok = await send({ file: { name: '정상.pdf', size: 1000 }, status: 'ok', missing: [], empty: [], budget: 'ok', pdfTotal: 100, readTotal: 100 });
  assert.strictEqual(ok.status, 200);
  const warn = await send({
    file: { name: '콘토로.pdf', size: 2000 }, status: 'warn', empty: ['dev'], budget: 'ok',
    unknown: [{ item: '출장비', sum: 1200000 }], check: ['service', 'nope'], pdfTotal: 270000000, readTotal: 268800000,
    // 화면이 보내면 안 되는 것 — 서버가 버린다
    sections: { tech: '본문 글' }, info: { phone: '010' },
  });
  assert.strictEqual(warn.status, 200);
  const fail = await send({ file: { name: '스캔본.pdf', size: 3000 }, status: 'fail', error: { code: 'PDF_EMPTY', message: '글자를 읽을 수 없는 PDF 입니다.' } });
  assert.strictEqual(fail.status, 200);

  const dev = await logs('kind=dev');
  assert.strictEqual(dev.total, 3);
  const byFile = Object.fromEntries(dev.entries.map((e) => [e.meta.file.name, e]));
  assert.strictEqual(byFile['정상.pdf'].action, 'pdf_read_ok');
  const w = byFile['콘토로.pdf'];
  assert.strictEqual(w.action, 'pdf_read_warn');
  assert.ok(w.actor.startsWith('team:'));
  assert.ok(w.meta.team, '팀 이름이 같이 남는다');
  assert.deepStrictEqual(w.meta.empty, ['dev']);
  assert.deepStrictEqual(w.meta.check, ['service'], '모르는 세목 키는 버린다');
  assert.deepStrictEqual(w.meta.unknown, [{ item: '출장비', sum: 1200000 }]);
  assert.ok(!('sections' in w.meta) && !('info' in w.meta), '본문 · 연락처는 저장하지 않는다');
  assert.strictEqual(byFile['스캔본.pdf'].meta.error.code, 'PDF_EMPTY');

  const problems = await logs('kind=dev&problems=1');
  assert.deepStrictEqual(problems.entries.map((e) => e.meta.file.name).sort(), ['스캔본.pdf', '콘토로.pdf']);

  const sec = await logs('');
  assert.ok(sec.entries.every((e) => !/^pdf_read_/.test(e.action)), '보안 로그에는 개발 로그가 섞이지 않는다');
});

test('없는 팀 링크면 404 이고 아무것도 남지 않는다', async () => {
  const before = (await logs('kind=dev')).total;
  const r = await send({ file: { name: 'x.pdf' }, status: 'ok' }, 'no-such-token');
  assert.strictEqual(r.status, 404);
  assert.strictEqual((await logs('kind=dev')).total, before);
});

test('한 팀이 10분에 30번 넘게 보내면 그만 받는다', async () => {
  const token = 'dev-tok-neuron';
  for (let i = 0; i < 32; i++) await send({ file: { name: `${i}.pdf` }, status: 'ok' }, token);
  const dev = await logs('kind=dev');
  const mine = dev.entries.filter((e) => e.meta.file && /^\d+\.pdf$/.test(e.meta.file.name));
  assert.strictEqual(mine.length, 30);
});

// ---- 원본 PDF — 문제가 있던 불러오기만 보관 · [확인 완료]로 지움 ----
const PDF = Buffer.from('%PDF-1.7\n%테스트 원본\n%%EOF\n');
const upload = (id, body, token) =>
  fetch(`${base}/api/t/${token || TOKEN}/pdf-read-log/${id}/file`, {
    method: 'POST', headers: { 'Content-Type': 'application/pdf' }, body,
  });

test('확인 필요인 불러오기는 원본을 받아 두고, 사무국이 열어 보고 [확인 완료]하면 원본만 지운다', async () => {
  const d = await (await send({ file: { name: '원본테스트.pdf', size: PDF.length }, status: 'warn', empty: ['dev'], budget: 'ok' })).json();
  assert.ok(d.id);
  assert.strictEqual(d.wantOriginal, true);

  assert.strictEqual((await upload(d.id, Buffer.from('그냥 글자'))).status, 400, 'PDF 가 아니면 안 받는다');
  assert.strictEqual((await upload(d.id, PDF, 'dev-tok-neuron')).status, 404, '다른 팀은 붙일 수 없다');
  assert.strictEqual((await upload(d.id, PDF)).status, 200);
  assert.strictEqual((await upload(d.id, PDF)).status, 400, '한 번만 붙인다');

  const f = await fetch(`${base}/api/admin/dev-log/${d.id}/file`);
  assert.strictEqual(f.status, 200);
  assert.ok(Buffer.from(await f.arrayBuffer()).equals(PDF));
  const sec = await logs('');
  assert.ok(sec.entries.some((e) => e.action === 'view_devlog_file' && e.target === d.id), '원본을 연 것은 보안 로그에 남는다');

  const done = await (await fetch(`${base}/api/admin/dev-log/${d.id}/resolve`, { method: 'POST' })).json();
  assert.ok(done.meta.resolved.at);
  assert.strictEqual(done.meta.original.removedBy, 'resolve');
  assert.strictEqual((await fetch(`${base}/api/admin/dev-log/${d.id}/file`)).status, 404, '원본은 지워졌다');
  const row = (await logs('kind=dev')).entries.find((e) => e.id === d.id);
  assert.deepStrictEqual(row.meta.empty, ['dev'], '기록(요약)은 남는다');
});

test('정상 불러오기는 원본을 받지 않는다', async () => {
  const d = await (await send({ file: { name: '정상2.pdf' }, status: 'ok', budget: 'ok' })).json();
  assert.strictEqual(d.wantOriginal, false);
  assert.strictEqual((await upload(d.id, PDF)).status, 400);
});
