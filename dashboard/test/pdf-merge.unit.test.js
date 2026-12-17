'use strict';
// 체크리스트 증빙 PDF 합치기 — 팀이 자료마다 따로 올린 PDF 를
// 제출 순간 하나로 묶는다 (public/pdf-merge.js, 브라우저와 같은 코드).
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');

const PdfMerge = require('../public/pdf-merge.js');
const { PDFDocument, StandardFonts } = require('../public/vendor/pdf-lib.min.js');

// n쪽짜리 PDF — 쪽마다 폭을 달리해 합친 뒤 순서를 확인할 수 있게 한다
async function makePdf(widths, opts = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  widths.forEach((w) => {
    const p = doc.addPage([w, 400]);
    p.drawText('page ' + w, { x: 20, y: 200, size: 12, font });
  });
  if (opts.encrypt) doc.encrypt(opts.encrypt);
  return doc.save();
}
const widthsOf = async (bytes) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => Math.round(p.getWidth()));

test('여러 PDF 를 체크리스트 순서대로 한 파일로 합친다', async () => {
  const a = await makePdf([301, 302]);
  const b = await makePdf([303]);
  const c = await makePdf([304, 305, 306]);
  const out = await PdfMerge.merge([a, b, c]);
  assert.ok(out instanceof Uint8Array);
  assert.deepStrictEqual(await widthsOf(out), [301, 302, 303, 304, 305, 306]);
});

test('inspect 는 쪽수를 알려준다', async () => {
  const info = await PdfMerge.inspect(await makePdf([300, 300, 300]));
  assert.strictEqual(info.pages, 3);
});

test('열람 암호 없이 잠긴(소유자 암호만 있는) PDF 는 풀어서 합친다 — 은행·민원 서류', async () => {
  const locked = await makePdf([401, 402], {
    encrypt: { userPassword: '', ownerPassword: 'bank-owner-pw', permissions: { modifying: false, copying: false } },
  });
  // 원본은 정말 암호화되어 있다
  const raw = await PDFDocument.load(locked, { ignoreEncryption: true });
  assert.strictEqual(raw.isEncrypted, true);

  const info = await PdfMerge.inspect(locked);
  assert.strictEqual(info.pages, 2);
  assert.strictEqual(info.encrypted, true);

  const out = await PdfMerge.merge([await makePdf([400]), locked]);
  const merged = await PDFDocument.load(out, { ignoreEncryption: true });
  assert.strictEqual(merged.isEncrypted, false, '합친 파일은 암호 없이 열려야 한다');
  assert.deepStrictEqual(await widthsOf(out), [400, 401, 402]);
});

test('잠긴 PDF 를 합쳐도 쪽 내용이 깨지지 않는다 (암호문을 그대로 옮기지 않는다)', async () => {
  const L = require('../public/vendor/pdf-lib.min.js');
  const d = await PDFDocument.create();
  const font = await d.embedFont(StandardFonts.Helvetica);
  d.addPage([400, 400]).drawText('SECRET-TEXT-OK', { x: 20, y: 200, size: 12, font });
  d.encrypt({ userPassword: '', ownerPassword: 'o' });
  const out = await PdfMerge.merge([await d.save()]);
  const page = (await PDFDocument.load(out)).getPages()[0];
  let s = page.node.Contents();
  if (s instanceof L.PDFArray) s = s.lookup(0);
  const content = Buffer.from(L.decodePDFRawStream(s).decode()).toString('latin1');
  assert.ok(content.includes(Buffer.from('SECRET-TEXT-OK').toString('hex').toUpperCase()), content.slice(0, 200));
});

test('열 때 암호가 필요한 PDF 는 PDF_PASSWORD 로 거절한다', async () => {
  const locked = await makePdf([300], { encrypt: { userPassword: 'secret', ownerPassword: 'owner' } });
  await assert.rejects(() => PdfMerge.inspect(locked), (e) => e.code === 'PDF_PASSWORD');
  await assert.rejects(() => PdfMerge.merge([locked]), (e) => e.code === 'PDF_PASSWORD');
});

test('PDF 가 아닌 파일·깨진 파일은 PDF_BROKEN 으로 거절한다', async () => {
  const junk = new TextEncoder().encode('this is not a pdf at all');
  await assert.rejects(() => PdfMerge.inspect(junk), (e) => e.code === 'PDF_BROKEN');
});

test('쪽이 하나도 없는 PDF 는 PDF_EMPTY 로 거절한다', async () => {
  const empty = await (await PDFDocument.create()).save({ addDefaultPage: false });
  await assert.rejects(() => PdfMerge.inspect(empty), (e) => e.code === 'PDF_EMPTY');
});

test('합칠 파일이 없으면 오류', async () => {
  await assert.rejects(() => PdfMerge.merge([]));
});

// ---- 자료 하나만 바꿔 다시 합치기 ----
// 제출 기록에는 합친 PDF 한 개와 "자료별 쪽 수"(layout)만 남는다. 다시 낼 때는
// 합본에서 안 바꾸는 자료의 쪽을 그대로 떼어 오고, 바꾸는 자료만 새 파일로 끼운다.
const LAYOUT = [
  { id: '0.0', label: '항공권', pages: 2 },
  { id: '0.1', label: '영수증', pages: 1 },
  { id: '1.0', label: '법인계좌사본', pages: 3 },
];

test('rebuild — 가운데 자료만 바꾸면 앞뒤 쪽은 그대로, 그 자리만 새 쪽이 들어간다', async () => {
  const merged = await PdfMerge.merge([
    await makePdf([301, 302]), await makePdf([303]), await makePdf([304, 305, 306]),
  ]);
  const fresh = await makePdf([501, 502]); // 영수증을 2쪽짜리로 교체
  const out = await PdfMerge.rebuild(merged, LAYOUT, [null, fresh, null]);
  assert.deepStrictEqual(await widthsOf(out.bytes), [301, 302, 501, 502, 304, 305, 306]);
  // 쪽 수가 바뀐 자료만 layout 이 고쳐진다 — 다음 교체의 기준이 된다
  assert.deepStrictEqual(out.layout.map((d) => d.pages), [2, 2, 3]);
  assert.deepStrictEqual(out.layout.map((d) => d.label), ['항공권', '영수증', '법인계좌사본']);
});

test('rebuild — 첫 자료와 마지막 자료를 함께 바꿀 수 있다', async () => {
  const merged = await PdfMerge.merge([
    await makePdf([301, 302]), await makePdf([303]), await makePdf([304, 305, 306]),
  ]);
  const out = await PdfMerge.rebuild(merged, LAYOUT, [await makePdf([601]), null, await makePdf([602])]);
  assert.deepStrictEqual(await widthsOf(out.bytes), [601, 303, 602]);
  assert.deepStrictEqual(out.layout.map((d) => d.pages), [1, 1, 1]);
});

test('rebuild — 교체한 파일이 잠긴 PDF 여도 풀어서 끼운다', async () => {
  const merged = await PdfMerge.merge([await makePdf([301, 302]), await makePdf([303]), await makePdf([304, 305, 306])]);
  const locked = await makePdf([701], { encrypt: { userPassword: '', ownerPassword: 'o' } });
  const out = await PdfMerge.rebuild(merged, LAYOUT, [null, locked, null]);
  assert.deepStrictEqual(await widthsOf(out.bytes), [301, 302, 701, 304, 305, 306]);
});

test('rebuild — 합본 쪽 수와 기록된 쪽 수가 다르면 PDF_LAYOUT 으로 멈춘다 (엉뚱한 쪽을 떼지 않게)', async () => {
  const merged = await PdfMerge.merge([await makePdf([301, 302]), await makePdf([303])]); // 3쪽
  const fresh = await makePdf([501]);
  await assert.rejects(
    () => PdfMerge.rebuild(merged, LAYOUT, [null, fresh, null]), // 기록은 6쪽
    (e) => e.code === 'PDF_LAYOUT',
  );
});

test('rebuild — 바꾼 자료가 하나도 없으면 오류', async () => {
  const merged = await PdfMerge.merge([await makePdf([301, 302]), await makePdf([303]), await makePdf([304, 305, 306])]);
  await assert.rejects(() => PdfMerge.rebuild(merged, LAYOUT, [null, null, null]), (e) => e.code === 'PDF_EMPTY');
});

// ---- 쪽 떼기는 몇 번을 불러도 같은 바이트 ----
// 서버는 큰 자료를 조각(?part=0,1,…)으로 나눠 보내는데, 조각마다 extract 를 새로 돈다.
// 저장 시각(작성일 · 수정일)이 PDF 에 박히면 초가 바뀔 때 길이 · 내용이 달라져서,
// 서로 다른 PDF 의 조각이 이어 붙어 파일이 깨졌다(통합 테스트에서 780 !== 779 로 가끔 드러남).
test('extract — 시간이 지나 다시 불러도 결과 바이트가 똑같다 (조각을 이어 붙여도 안 깨진다)', async () => {
  const merged = await PdfMerge.merge([await makePdf([301, 302]), await makePdf([303]), await makePdf([304, 305, 306])]);
  const a = Buffer.from(await PdfMerge.extract(merged, LAYOUT, 2));
  await new Promise((r) => setTimeout(r, 1100)); // 저장 시각의 초가 바뀌게
  const b = Buffer.from(await PdfMerge.extract(merged, LAYOUT, 2));
  assert.ok(a.equals(b), `두 번 뗀 결과가 다르다 (${a.length} · ${b.length} 바이트)`);
});
