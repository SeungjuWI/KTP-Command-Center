'use strict';
// 자료실 — 작은 규칙들만 따로 확인한다 (파일 형식 판별 · 이름 규칙 · 목록 묶기).
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');

const store = require('../lib/libraryStore');
const routes = require('../lib/libraryRoutes');
const zip = require('../lib/zip');

// 실제 파일 앞머리와 같은 바이트를 만든다
const XLSX = () => Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(64)]);
const PDF = () => Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(64)]);
const HWP = () => Buffer.concat([
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64),
]);

test('형식 판별 — 엑셀·PDF·한글 앞머리를 알아본다', () => {
  assert.equal(store.sniff(XLSX()), 'zip');
  assert.equal(store.sniff(PDF()), 'pdf');
  assert.equal(store.sniff(HWP()), 'ole');
  assert.equal(store.sniff(Buffer.from('그냥 글자')), null);
});

test('확장자가 맞아도 내용이 다르면 거절한다', async () => {
  // .xlsx 라고 적었지만 안은 PDF — 이름만 바꿔 올리는 흔한 실수
  await assert.rejects(
    () => store.save({ originalname: '양식.xlsx', buffer: PDF() }),
    /확장자/,
  );
});

test('올릴 수 없는 형식은 확장자에서 먼저 막는다', async () => {
  await assert.rejects(
    () => store.save({ originalname: 'run.exe', buffer: XLSX() }),
    /올릴 수 없는 형식/,
  );
});

test('배포판에서는 버킷이 없으면 로컬에 숨기지 않고 실패한다', async (t) => {
  // 배포판 디스크는 요청이 끝나면 사라진다 — 거기 저장하면 팀이 받을 때 파일이 없다
  const had = process.env.VERCEL;
  process.env.VERCEL = '1';
  t.after(() => { if (had == null) delete process.env.VERCEL; else process.env.VERCEL = had; });
  await assert.rejects(
    () => store.save({ originalname: '양식.xlsx', buffer: XLSX() }),
    /버킷을 만든 뒤/,
  );
});

test('제목은 확장자를 뗀 파일명에서 만든다', () => {
  assert.equal(routes.titleFromName('①현물납부확약서.xlsx'), '①현물납부확약서');
  assert.equal(routes.titleFromName('지출결의서(인건비) 작성예시.xlsx'), '지출결의서(인건비) 작성예시');
  assert.equal(routes.titleFromName(''), '이름 없는 자료');
});

test('내려받기 헤더에 한글 파일명이 살아 있다', () => {
  const h = routes.dispositionHeader('①현물납부확약서.xlsx');
  assert.match(h, /^attachment;/);
  // 옛 브라우저용 ascii 이름과 UTF-8 이름이 함께 있어야 한다
  assert.match(h, /filename="/);
  assert.ok(h.includes(encodeURIComponent('①현물납부확약서.xlsx')));
});

test('파일명에 따옴표·줄바꿈이 있어도 헤더가 깨지지 않는다', () => {
  const h = routes.dispositionHeader('이상한"이름\r\n.xlsx');
  assert.ok(!h.includes('\r') && !h.includes('\n'));
  assert.equal(h.split('"').length, 3); // filename="..." 의 따옴표 두 개뿐
});

test('목록은 묶음별로 묶이고, 묶음 없는 파일은 "기타 자료"로 모인다', () => {
  const tree = routes.buildTree({
    groups: [{ id: 'g1', label: '증빙서류 양식', sort_order: 10, active: true }],
    files: [
      { id: 'f1', group_id: 'g1', title: 'A', file_name: 'A.xlsx', size_bytes: 10, visible: true },
      { id: 'f2', group_id: null, title: 'B', file_name: 'B.pdf', size_bytes: 20, visible: true },
    ],
  }, { admin: false });

  assert.equal(tree.length, 2);
  assert.equal(tree[0].label, '증빙서류 양식');
  assert.deepEqual(tree[0].files.map((f) => f.id), ['f1']);
  assert.equal(tree[1].label, '기타 자료');
  assert.deepEqual(tree[1].files.map((f) => f.id), ['f2']);
});

test('팀에게 보내는 목록에는 저장 경로가 없다', () => {
  const [g] = routes.buildTree({
    groups: [{ id: 'g1', label: 'x', sort_order: 1, active: true }],
    files: [{ id: 'f1', group_id: 'g1', title: 'A', file_name: 'A.xlsx', storage_path: '2026/09/secret.xlsx', visible: true }],
  }, { admin: false });
  const f = g.files[0];
  assert.ok(!('storagePath' in f) && !('storage_path' in f));
  assert.equal(f.ext, 'xlsx');
});

test('묶음 zip 은 엑셀 파일을 그대로 담는다', () => {
  const data = XLSX();
  const buf = zip.write([{ name: '①현물납부확약서.xlsx', data }]);
  const back = zip.read(buf);
  assert.equal(back.length, 1);
  assert.equal(back[0].name, '①현물납부확약서.xlsx');
  assert.ok(back[0].data.equals(data));
});
