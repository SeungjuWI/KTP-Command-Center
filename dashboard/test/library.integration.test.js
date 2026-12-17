'use strict';
// 자료실 통합 테스트 — 사무국이 올리고 → 팀이 목록에서 보고 → 내려받는 한 바퀴를
// 실제 HTTP 왕복으로 돈다 (mock DB · 관리자 인증 우회 · 파일은 uploads/library 로 폴백 저장).
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');
const fs = require('node:fs');
const path = require('node:path');

const zip = require('../lib/zip');

const ROOT = path.join(__dirname, '..');
const TOKEN = 'dev-tok-robo'; // 다른 테스트와 겹치지 않게 이 팀만 쓴다
const GROUP = 'settlement';   // mock 시드에 있는 묶음
let proc, base;
const made = []; // 테스트가 만든 로컬 파일 — 끝나고 지운다

// 진짜 xlsx 와 같은 앞머리(PK) — 서버가 내용까지 확인한다
const xlsxBuf = (tag) => Buffer.concat([
  Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.from(`ktp-test-${tag}`), Buffer.alloc(32),
]);

function form(files, groupId) {
  const fd = new FormData();
  if (groupId != null) fd.append('groupId', groupId);
  for (const f of files) {
    fd.append('files', new Blob([f.data], { type: 'application/octet-stream' }), f.name);
  }
  return fd;
}

const adminGet = (p) => fetch(`${base}${p}`);
const teamGet = (p) => fetch(`${base}/api/t/${TOKEN}/library${p || ''}`);

test.before(async () => {
  ({ proc, base } = await startServer({
    ready: `/api/admin/library`,
  }));
});

test.after(() => {
  if (proc) proc.kill();
  for (const p of made) { try { fs.unlinkSync(p); } catch {} }
});

test('올리기 전에는 팀 목록이 비어 있다', async () => {
  const d = await (await teamGet()).json();
  assert.deepEqual(d.groups, []);
});

let fileA, fileB;

test('사무국이 엑셀 두 개를 한 번에 올린다', async () => {
  const r = await fetch(`${base}/api/admin/library/files`, {
    method: 'POST',
    body: form([
      { name: '정산내역서(요약).xlsx', data: xlsxBuf('a') },
      { name: '상세내역.xlsx', data: xlsxBuf('b') },
    ], GROUP),
  });
  const d = await r.json();
  assert.equal(r.status, 200, JSON.stringify(d));
  assert.equal(d.files.length, 2);
  assert.deepEqual(d.failed, []);
  [fileA, fileB] = d.files;
  // 제목은 확장자를 뗀 이름, 내려받을 이름은 원본 그대로
  assert.equal(fileA.title, '정산내역서(요약)');
  assert.equal(fileA.fileName, '정산내역서(요약).xlsx');
});

test('엑셀이 아닌 파일은 거절하고, 같이 올린 정상 파일은 살린다', async () => {
  const r = await fetch(`${base}/api/admin/library/files`, {
    method: 'POST',
    body: form([
      { name: '안내.pdf', data: Buffer.from('%PDF-1.7 hello') },
      { name: '악성.exe', data: Buffer.from('MZ실행파일') },
    ], GROUP),
  });
  const d = await r.json();
  assert.equal(d.files.length, 1);
  assert.equal(d.files[0].fileName, '안내.pdf');
  assert.equal(d.failed.length, 1);
  assert.match(d.failed[0].error, /올릴 수 없는 형식/);
});

test('팀 목록에 올린 자료가 묶음째 보인다 (저장 경로는 안 보인다)', async () => {
  const d = await (await teamGet()).json();
  const g = d.groups.find((x) => x.id === GROUP);
  assert.ok(g, '정산내역서 묶음이 있어야 한다');
  assert.equal(g.files.length, 3);
  assert.ok(g.files.every((f) => !('storagePath' in f)));
  // 올린 순서대로
  assert.deepEqual(g.files.map((f) => f.title), ['정산내역서(요약)', '상세내역', '안내']);
});

test('팀이 파일을 내려받으면 올린 내용 그대로다', async () => {
  const r = await teamGet(`/files/${fileA.id}/download`);
  assert.equal(r.status, 200);
  const cd = r.headers.get('content-disposition');
  assert.match(cd, /attachment/);
  assert.ok(cd.includes(encodeURIComponent('정산내역서(요약).xlsx')));
  const buf = Buffer.from(await r.arrayBuffer());
  assert.ok(buf.equals(xlsxBuf('a')));
});

test('묶음 전체 받기는 zip 하나로 온다', async () => {
  const r = await teamGet(`/groups/${GROUP}/zip`);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), 'application/zip');
  const entries = zip.read(Buffer.from(await r.arrayBuffer()));
  assert.equal(entries.length, 3);
  assert.ok(entries.some((e) => e.name === '정산내역서(요약).xlsx'));
});

test('감춘 자료는 팀 목록에도 내려받기에도 안 나온다', async () => {
  await fetch(`${base}/api/admin/library/files/${fileB.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visible: false }),
  });
  const d = await (await teamGet()).json();
  const g = d.groups.find((x) => x.id === GROUP);
  assert.equal(g.files.length, 2);
  assert.ok(!g.files.some((f) => f.id === fileB.id));

  const r = await teamGet(`/files/${fileB.id}/download`);
  assert.equal(r.status, 404);

  // 사무국 화면에는 남아 있고 직접 열어볼 수 있다
  const adm = await (await adminGet('/api/admin/library')).json();
  const ag = adm.groups.find((x) => x.id === GROUP);
  assert.ok(ag.files.some((f) => f.id === fileB.id && f.visible === false));
  assert.equal((await adminGet(`/api/admin/library/files/${fileB.id}/download`)).status, 200);

  // 되돌려 둔다 (뒤 테스트가 이어 쓴다)
  await fetch(`${base}/api/admin/library/files/${fileB.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ visible: true }),
  });
});

test('감춘 묶음은 통째로 빠진다', async () => {
  await fetch(`${base}/api/admin/library/groups/${GROUP}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ active: false }),
  });
  const d = await (await teamGet()).json();
  assert.ok(!d.groups.some((x) => x.id === GROUP));
  assert.equal((await teamGet(`/groups/${GROUP}/zip`)).status, 404);

  await fetch(`${base}/api/admin/library/groups/${GROUP}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ active: true }),
  });
});

test('순서를 바꾸면 팀 화면 순서도 바뀐다', async () => {
  const before = (await (await teamGet()).json()).groups.find((g) => g.id === GROUP);
  const ids = before.files.map((f) => f.id).reverse();
  const r = await fetch(`${base}/api/admin/library/order`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids }),
  });
  assert.equal(r.status, 200);
  const after = (await (await teamGet()).json()).groups.find((g) => g.id === GROUP);
  assert.deepEqual(after.files.map((f) => f.id), ids);
});

test('이름을 바꿔도 내려받는 파일명은 그대로다', async () => {
  await fetch(`${base}/api/admin/library/files/${fileA.id}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '① 정산내역서 (요약본)' }),
  });
  const g = (await (await teamGet()).json()).groups.find((x) => x.id === GROUP);
  const f = g.files.find((x) => x.id === fileA.id);
  assert.equal(f.title, '① 정산내역서 (요약본)');
  assert.equal(f.fileName, '정산내역서(요약).xlsx');
});

test('잘못된 팀 링크로는 목록도 내려받기도 막힌다', async () => {
  assert.equal((await fetch(`${base}/api/t/없는토큰/library`)).status, 404);
  assert.equal((await fetch(`${base}/api/t/없는토큰/library/files/${fileA.id}/download`)).status, 404);
});

test('파일을 지우면 목록에서도 본체에서도 사라진다', async () => {
  const adm = await (await adminGet('/api/admin/library')).json();
  const rec = adm.groups.find((g) => g.id === GROUP).files.find((f) => f.id === fileA.id);
  assert.equal(rec.storageKind, 'local'); // mock 에는 스토리지가 없어 로컬 폴백

  const r = await fetch(`${base}/api/admin/library/files/${fileA.id}`, { method: 'DELETE' });
  assert.equal(r.status, 200);
  const g = (await (await teamGet()).json()).groups.find((x) => x.id === GROUP);
  assert.ok(!g.files.some((f) => f.id === fileA.id));
  assert.equal((await teamGet(`/files/${fileA.id}/download`)).status, 404);
});

test('자료가 남은 묶음은 실수로 지워지지 않는다', async () => {
  const r = await fetch(`${base}/api/admin/library/groups/${GROUP}`, { method: 'DELETE' });
  const d = await r.json();
  assert.equal(r.status, 400);
  assert.ok(d.fileCount > 0);

  // 확인하고 force=1 을 주면 안의 자료까지 함께 지운다
  const r2 = await fetch(`${base}/api/admin/library/groups/${GROUP}?force=1`, { method: 'DELETE' });
  assert.equal(r2.status, 200);
  const adm = await (await adminGet('/api/admin/library')).json();
  assert.ok(!adm.groups.some((g) => g.id === GROUP));
});

test.after(() => {
  // 폴백으로 저장된 파일이 남아 있으면 지운다
  const dir = path.join(ROOT, 'uploads', 'library');
  try {
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
});
