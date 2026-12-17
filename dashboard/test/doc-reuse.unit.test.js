'use strict';
// 반복 서류 자동 불러오기 · 자료별 선택/여러 파일
//
// 팀들이 법인계좌사본·사업자등록증·해외 거주증명서를 항목마다 또 올리는 게 번거롭다고 했다.
// 체크리스트 자료에 "재사용 키" 를 달면, 그 팀이 전에 낸 합본에서 같은 키의 쪽만 떼어 와
// 자동으로 붙여 준다. 매출전표·카드전표처럼 둘 중 하나만 있을 수도 있는 자료는
// 필수가 아니게(선택), 한 자료에 PDF 여러 개를 올릴 수 있게 한다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { checklistOf, docLayoutOf } = require('../lib/categories');
const DocReuse = require('../public/doc-reuse.js');
const PdfMerge = require('../public/pdf-merge.js');
const { PDFDocument } = require('../public/vendor/pdf-lib.min.js');

// ---- 체크리스트 자료 옵션 ----

test('옵션을 안 적은 예전 자료는 그대로 필수 · 파일 1개 · 재사용 없음', () => {
  const [g] = checklistOf([{ title: '', items: [{ label: '항공권' }, '이체내역서'] }]);
  assert.deepStrictEqual(g.items[0], { label: '항공권', hint: '', id: '0.0', required: true, multiple: false });
  assert.strictEqual(g.items[1].required, true);
  assert.strictEqual(g.items[1].reuse, undefined);
});

test('선택 · 여러 파일 · 재사용 키(팀/대상자별)를 읽는다', () => {
  const [g] = checklistOf([{ items: [
    { label: '매출전표', optional: true, multiple: true },
    { label: '법인계좌사본', reuse: '  법인계좌사본 ' },
    { label: '거주증명서', reuse: '해외거주증명서', reusePer: 'person' },
    { label: '카드전표', required: false },
  ] }]);
  assert.strictEqual(g.items[0].required, false);
  assert.strictEqual(g.items[0].multiple, true);
  assert.strictEqual(g.items[1].reuse, '법인계좌사본');
  assert.strictEqual(g.items[1].reusePer, 'team');
  assert.strictEqual(g.items[2].reusePer, 'person');
  assert.strictEqual(g.items[3].required, false, 'required:false 로 적어도 선택으로 본다');
});

test('재사용 키가 비면 재사용 옵션은 떨어진다 · 이상한 범위는 팀으로', () => {
  const [g] = checklistOf([{ items: [
    { label: 'a', reuse: '   ', reusePer: 'person' },
    { label: 'b', reuse: 'k', reusePer: 'galaxy' },
  ] }]);
  assert.strictEqual(g.items[0].reuse, undefined);
  assert.strictEqual(g.items[0].reusePer, undefined);
  assert.strictEqual(g.items[1].reusePer, 'team');
});

// ---- layout 에 재사용 키 남기기 ----

test('layout 은 재사용 키가 있으면 함께 남긴다 (없으면 예전 모양 그대로)', () => {
  assert.deepStrictEqual(
    docLayoutOf([
      { id: '0.0', label: '항공권', pages: 2 },
      { id: '1.0', label: '법인계좌사본', pages: 1, reuse: '법인계좌사본' },
    ]),
    [
      { id: '0.0', label: '항공권', pages: 2 },
      { id: '1.0', label: '법인계좌사본', pages: 1, reuse: '법인계좌사본' },
    ],
  );
});

// ---- 이전 제출본 찾기 ----

const sub = (o) => ({ status: 'submitted', superseded_at: null, data: {}, ...o });
const L = (...docs) => ({ _docs: docs });

test('같은 재사용 키가 든 가장 최근 제출을 고르고, 그 자료의 쪽 범위를 알려준다', () => {
  const subs = [
    sub({ id: 1, category_id: 'airfare', submitted_at: '2026-05-01T00:00:00Z',
      data: L({ id: '0.0', label: '항공권', pages: 2 }, { id: '1.0', label: '법인계좌사본', pages: 1, reuse: '법인계좌사본' }) }),
    sub({ id: 2, category_id: 'aitool', submitted_at: '2026-06-01T00:00:00Z',
      data: L({ id: '0.0', label: '구독 내역', pages: 3 }, { id: '1.0', label: '법인계좌사본(일반)', pages: 2, reuse: '법인계좌사본' }) }),
  ];
  const hit = DocReuse.findSource(subs, { label: '법인계좌사본', reuse: '법인계좌사본' });
  assert.strictEqual(hit.sub.id, 2);
  assert.strictEqual(hit.index, 1);
  assert.deepStrictEqual([hit.from, hit.pages], [3, 2], '앞 자료 3쪽 다음부터 2쪽');
});

test('예전 제출(layout 에 키가 없음)은 자료명으로 맞춘다 — 띄어쓰기·대소문자 무시', () => {
  const subs = [sub({ id: 7, submitted_at: '2026-05-01T00:00:00Z',
    data: L({ id: '0.0', label: '항공권', pages: 1 }, { id: '1.0', label: '법인 계좌사본', pages: 1 }) })];
  const hit = DocReuse.findSource(subs, { label: '법인계좌사본', reuse: '법인계좌사본' });
  assert.strictEqual(hit.sub.id, 7);
  assert.strictEqual(hit.index, 1);
});

test('교체된 건 · 반려 건 · 보완 요청 건은 쓰지 않는다', () => {
  const doc = L({ id: '0', label: '법인계좌사본', pages: 1, reuse: '법인계좌사본' });
  const subs = [
    sub({ id: 1, submitted_at: '2026-07-01T00:00:00Z', superseded_at: '2026-07-02T00:00:00Z', data: doc }),
    sub({ id: 2, submitted_at: '2026-07-03T00:00:00Z', status: 'needs_fix', data: doc }),
    sub({ id: 3, submitted_at: '2026-07-04T00:00:00Z', status: 'rejected', data: doc }),
    sub({ id: 4, submitted_at: '2026-05-01T00:00:00Z', status: 'approved', data: doc }),
  ];
  assert.strictEqual(DocReuse.findSource(subs, { label: '법인계좌사본', reuse: '법인계좌사본' }).sub.id, 4);
});

// 운영 문의(2026-11): "통장사본 자동 불러오기가 가끔 안 된다".
// 보완 요청을 받은 건만 있는 팀은 — 보완 사유가 다른 서류(이티켓 등)여도 — 통장사본까지 못 끌어왔다.
test('보완 요청 건밖에 없으면, 사유가 그 서류가 아닐 때는 불러온다', () => {
  const doc = L({ id: '0', label: '이티켓', pages: 3 }, { id: '1', label: '법인계좌사본', pages: 1, reuse: '법인계좌사본' });
  const subs = [sub({ id: 9, status: 'needs_fix', fix_reason: '보딩패스 날짜가 출입국 기록과 다릅니다.', submitted_at: '2026-10-01T00:00:00Z', data: doc })];
  const hit = DocReuse.findSource(subs, { label: '법인계좌사본', reuse: '법인계좌사본' });
  assert.ok(hit, '보완 사유가 다른 서류면 통장사본은 쓸 수 있다');
  assert.strictEqual(hit.sub.id, 9);
  assert.strictEqual(hit.from, 3);
});

test('보완 사유에 그 서류(계좌·통장)가 적혀 있으면 불러오지 않는다', () => {
  const doc = L({ id: '1', label: '법인계좌사본', pages: 1, reuse: '법인계좌사본' });
  for (const why of ['법인계좌사본이 흐립니다', '통장 사본을 일반 법인계좌로 다시 내주세요', '계좌 명의가 다릅니다']) {
    const subs = [sub({ id: 9, status: 'needs_fix', fix_reason: why, data: doc })];
    assert.strictEqual(DocReuse.findSource(subs, { label: '법인계좌사본', reuse: '법인계좌사본' }), null, why);
  }
});

test('보완 요청 건은 정상 건이 없을 때만 쓴다 (정상 건이 오래됐어도 정상 건이 먼저)', () => {
  const doc = L({ id: '1', label: '법인계좌사본', pages: 1, reuse: '법인계좌사본' });
  const subs = [
    sub({ id: 1, status: 'approved', submitted_at: '2026-05-01T00:00:00Z', data: doc }),
    sub({ id: 2, status: 'needs_fix', fix_reason: '금액이 다릅니다', submitted_at: '2026-10-01T00:00:00Z', data: doc }),
  ];
  assert.strictEqual(DocReuse.findSource(subs, { label: '법인계좌사본', reuse: '법인계좌사본' }).sub.id, 1);
});

test('반려 건은 여전히 쓰지 않는다', () => {
  const doc = L({ id: '1', label: '법인계좌사본', pages: 1, reuse: '법인계좌사본' });
  const subs = [sub({ id: 3, status: 'rejected', data: doc })];
  assert.strictEqual(DocReuse.findSource(subs, { label: '법인계좌사본', reuse: '법인계좌사본' }), null);
});

test('대상자별 자료는 같은 이름의 제출에서만 가져온다', () => {
  const doc = L({ id: '1.1', label: '거주증명서', pages: 2, reuse: '해외거주증명서' });
  const subs = [
    sub({ id: 1, person_name: '홍길동', submitted_at: '2026-06-01T00:00:00Z', data: doc }),
    sub({ id: 2, person_name: '김서연', submitted_at: '2026-07-01T00:00:00Z', data: doc }),
  ];
  const item = { label: '거주증명서', reuse: '해외거주증명서', reusePer: 'person' };
  assert.strictEqual(DocReuse.findSource(subs, item, { person: ' 홍길동 ' }).sub.id, 1);
  assert.strictEqual(DocReuse.findSource(subs, item, { person: '이준호' }), null);
  assert.strictEqual(DocReuse.findSource(subs, item, { person: '' }), null, '이름을 아직 안 적었으면 찾지 않는다');
});

test('재사용 키가 없는 자료는 찾지 않는다', () => {
  const subs = [sub({ id: 1, submitted_at: '2026-06-01T00:00:00Z', data: L({ id: '0', label: '이체내역서', pages: 1 }) })];
  assert.strictEqual(DocReuse.findSource(subs, { label: '이체내역서' }), null);
});

// ---- 합본에서 한 자료만 떼어 오기 ----

async function makePdf(widths) {
  const doc = await PDFDocument.create();
  widths.forEach((w) => doc.addPage([w, 400]));
  return doc.save();
}
const widthsOf = async (bytes) =>
  (await PDFDocument.load(bytes)).getPages().map((p) => Math.round(p.getWidth()));

test('extract 는 합본에서 그 자료의 쪽만 떼어 새 PDF 로 만든다', async () => {
  const merged = await makePdf([301, 302, 303, 304, 305]);
  const layout = [{ label: 'a', pages: 2 }, { label: 'b', pages: 2 }, { label: 'c', pages: 1 }];
  const out = await PdfMerge.extract(merged, layout, 1);
  assert.deepStrictEqual(await widthsOf(out), [303, 304]);
});

test('extract — 합본 쪽 수가 기록과 다르면 엉뚱한 쪽을 주지 않고 멈춘다', async () => {
  const merged = await makePdf([301, 302, 303]);
  await assert.rejects(
    PdfMerge.extract(merged, [{ label: 'a', pages: 2 }, { label: 'b', pages: 2 }], 1),
    (e) => e.code === 'PDF_LAYOUT',
  );
});
