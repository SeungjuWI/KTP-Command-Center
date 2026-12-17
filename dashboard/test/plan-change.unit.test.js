'use strict';
// 사업계획 변경신청 서식(public/plan-change.js) 단위 테스트.
// 서식은 팀 화면·서버·관리자 화면이 같은 파일을 쓰므로, 여기서 어긋나면 세 곳이 함께 어긋난다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');

const P = require('../public/plan-change.js');
const W = require('../public/won.js');

// 제출까지 통과하는 최소한의 한 벌
const full = () => ({
  org: { corp: '주식회사 뉴런에이아이', bizNo: '1234567890', ceo: '홍길동' },
  pact: { amount: 270000000 },
  items: {
    biz: { on: true, before: '시제품 1종', after: '시제품 2종', reason: '적용 분야 확대' },
  },
  applicant: '홍길동',
});

test('normalize: 빈 값도 서식의 모든 칸을 갖춘 한 벌로 만든다', () => {
  const d = P.normalize(null);
  assert.deepStrictEqual(Object.keys(d.items).sort(), P.KEYS.slice().sort());
  assert.strictEqual(d.pact.title, 'K-테크 파이오니어즈', '협약과제명은 기본값이 채워진다');
  assert.strictEqual(d.pact.amount, 0);
  assert.strictEqual(d.items.biz.on, false);
});

test('normalize: 협약금액은 쉼표를 붙여 보내도 숫자로 읽는다', () => {
  assert.strictEqual(P.normalize({ pact: { amount: '270,000,000' } }).pact.amount, 270000000);
  // 음수·글자는 0 으로 — 금액 칸에 이상한 값이 굳지 않게
  assert.strictEqual(P.normalize({ pact: { amount: '-5' } }).pact.amount, 0);
  assert.strictEqual(P.normalize({ pact: { amount: '없음' } }).pact.amount, 0);
});

test('normalize: 날짜 칸은 YYYY-MM-DD 가 아니면 받지 않는다', () => {
  assert.strictEqual(P.normalize({ pact: { from: '2026/06/08' } }).pact.from, P.PACT.from);
  assert.strictEqual(P.normalize({ appliedOn: '오늘' }).appliedOn, '');
  assert.strictEqual(P.normalize({ appliedOn: '2026-08-27' }).appliedOn, '2026-08-27');
});

test('trim: 체크를 푼 구분의 글은 저장하지 않는다', () => {
  const d = P.trim({
    items: {
      biz: { on: false, before: '예전에 적어둔 글', after: '남아 있으면 안 된다', reason: 'x' },
      dev: { on: true, before: '전', after: '후', reason: '사유' },
    },
  });
  assert.strictEqual(d.items.biz.before, '', '체크를 푼 구분은 비워진다');
  assert.strictEqual(d.items.dev.before, '전', '체크한 구분은 그대로 남는다');
});

test('chosen: 체크한 구분만, 서식의 순서대로 돌려준다', () => {
  const picked = P.chosen({
    items: {
      people: { on: true, before: 'a', after: 'b', reason: 'c' },
      biz: { on: true, before: 'a', after: 'b', reason: 'c' },
    },
  });
  assert.deepStrictEqual(picked.map((p) => p.key), ['biz', 'people'], '서식 순서를 따른다');
});

test('chosen: 기타는 팀이 적은 이름으로 불린다', () => {
  const [p] = P.chosen({ items: { etc: { on: true, label: '사업기간', before: 'a', after: 'b', reason: 'c' } } });
  assert.strictEqual(p.name, '사업기간');
  const [q] = P.chosen({ items: { etc: { on: true, before: 'a', after: 'b', reason: 'c' } } });
  assert.strictEqual(q.name, '기타', '이름을 안 적었으면 기타로 부른다');
});

test('submitError: 다 갖추면 제출할 수 있다', () => {
  assert.strictEqual(P.submitError(full()), null);
});

test('submitError: 빠진 칸을 하나씩 짚어준다', () => {
  const drop = (fn) => { const d = full(); fn(d); return P.submitError(d); };
  assert.match(drop((d) => { d.org.corp = ''; }), /법인명/);
  assert.match(drop((d) => { d.org.bizNo = ''; }), /사업자등록번호/);
  assert.match(drop((d) => { d.org.ceo = ''; }), /대표자명/);
  assert.match(drop((d) => { d.pact.amount = 0; }), /협약금액/);
  // 아무것도 안 골랐으면 공식 양식 기준으로 신청사항을 고르라고 한다
  assert.match(drop((d) => { d.items.biz.on = false; }), /신청사항을 하나 이상/);
  assert.match(drop((d) => { d.items.biz.reason = ''; }), /변경 사유/);
  assert.match(drop((d) => { d.applicant = ''; }), /신청인/);
});

test('submitError: 기타는 변경할 항목의 이름까지 있어야 한다', () => {
  const d = full();
  d.items.biz.on = false;
  d.items.etc = { on: true, label: '', before: 'a', after: 'b', reason: 'c' };
  assert.match(P.submitError(d), /이름을 적어/);
  d.items.etc.label = '사업기간';
  assert.strictEqual(P.submitError(d), null);
});

test('협약금액 한글 표기 — 일금 270,000,000원(금이억칠천만원)', () => {
  assert.strictEqual(W.won(270000000), '270,000,000원');
  assert.strictEqual(W.koWon(270000000), '이억칠천만원');
});

test('bizNo · dateKo: 사람이 읽는 모양으로 만든다', () => {
  assert.strictEqual(P.bizNo('1234567890'), '123-45-67890');
  assert.strictEqual(P.bizNo('123-45-67890'), '123-45-67890');
  assert.strictEqual(P.bizNo('12345'), '12345', '자릿수가 안 맞으면 적은 그대로 둔다');
  assert.strictEqual(P.dateKo('2026-08-27'), '2026년 8월 27일');
  assert.strictEqual(P.dateKo(''), '');
});

// ---- 문서 렌더 (팀 화면과 사무국 화면이 같은 함수를 쓴다) ----
test('문서: 서식의 네 덩어리가 모두 들어간다', () => {
  const h = P.docHtml(full(), { teamName: '뉴런에이아이', year: 2026, today: '2026-08-27' });
  assert.match(h, /2026년도 K-테크 파이오니어즈/);
  assert.match(h, /사업\(협약\)변경신청서/);
  assert.match(h, /1\. 신청기관 정보/);
  assert.match(h, /2\. 협약 현황/);
  assert.match(h, /3\. 변경 신청 내용/);
  assert.match(h, /㈜멋쟁이사자처럼 귀중/);
  // 협약금액은 서식 원문 표기 그대로
  assert.match(h, /일금[\s\S]*270,000,000[\s\S]*이억칠천만원/);
  // 신청일은 적힌 값이 없으면 오늘로 채워 보여준다
  assert.match(h, /2026년 8월 27일/);
});

test('문서: 변경 구분은 표가 아니라 체크박스다', () => {
  const h = P.docHtml(full(), { teamName: '팀' });
  assert.doesNotMatch(h, /<table[^>]*pcd-items/, '3번은 표로 그리지 않는다');
  assert.strictEqual((h.match(/data-pcheck=/g) || []).length, P.KEYS.length, '구분마다 체크박스 하나');
  // 체크한 구분만 펼쳐진다 (블록을 하나씩 잘라 본다)
  const block = (k) => h.split(`data-pitem="${k}"`)[1].split('data-pitem=')[0];
  assert.match(block('biz'), /<div class="pcd-item-body">/, '체크한 구분은 펼쳐진다');
  assert.match(block('dev'), /<div class="pcd-item-body" hidden>/, '체크 안 한 구분은 접힌다');
  assert.match(block('dev'), /<textarea[^>]*disabled/, '접힌 구분의 칸은 잠긴다');
});

test('문서: 작성 예시는 값이 아니라 placeholder 로만 들어간다', () => {
  const h = P.docHtml(P.blank(), { teamName: '팀' });
  const ex = 'AI 기반 이미지 인식 알고리즘 개발 및 시제품 1종 제작';
  assert.match(h, new RegExp(`placeholder="${ex}"`), '예시는 placeholder 로 붙는다');
  assert.doesNotMatch(h, new RegExp(`>${ex}<`), '예시가 값으로 들어가면 안 된다');
});

test('문서: 읽기 전용이면 입력칸이 없다 (사무국·지난 이력)', () => {
  const h = P.docHtml(full(), { readonly: true, teamName: '팀' });
  assert.doesNotMatch(h, /<textarea/);
  assert.doesNotMatch(h, /<input/);
  assert.match(h, /☑/, '체크한 구분은 ☑ 로 표시한다');
  assert.match(h, /□/, '체크하지 않은 구분은 □ 로 남는다');
});

test('문서: 잠그면 칸은 보이되 손댈 수 없다 (검토 중·승인)', () => {
  const h = P.docHtml(full(), { locked: true, teamName: '팀' });
  assert.match(h, /<textarea[^>]*disabled/);
  assert.match(h, /data-pcheck="biz"[^>]*disabled/);
});

test('문서: 값에 든 따옴표·꺾쇠가 태그로 새지 않는다', () => {
  const bad = P.blank();
  bad.org.corp = '<script>alert("x")</script>';
  const h = P.docHtml(bad, { teamName: '팀' });
  assert.doesNotMatch(h, /<script>/);
  assert.match(h, /&lt;script&gt;/);
});

test('editable: 검토 중이거나 승인된 신청서는 팀이 못 고친다', () => {
  assert.strictEqual(P.editable('draft'), true);
  assert.strictEqual(P.editable('needs_fix'), true);
  assert.strictEqual(P.editable('submitted'), false);
  assert.strictEqual(P.editable('approved'), false);
});

// ---- 승인 전 파란색 표기 ----
// 파란색은 "아직 사무국 승인 전" 이라는 한 가지 뜻만 갖는다.
// 상태를 안 넘기면(인쇄 등) 색을 칠하지 않아 예전 화면 그대로 남는다.

test('문서: 승인 전에는 체크한 구분에 파란 [승인 전] 표시가 붙는다', () => {
  ['draft', 'submitted', 'needs_fix'].forEach((status) => {
    const h = P.docHtml(full(), { status, teamName: '팀' });
    assert.match(h, /class="pcd pcd-pending"/, `${status}: 문서에 승인 전 표시가 걸린다`);
    assert.match(h, /pcd-flag">승인 전</, `${status}: 체크한 구분에 배지가 붙는다`);
    assert.match(h, /pcd-legend/, `${status}: 무슨 색인지 설명하는 줄이 있다`);
    assert.doesNotMatch(h, /pcd-flag ok/, `${status}: 승인 배지는 아직 없다`);
  });
});

test('문서: 승인되면 파란색을 걷고 초록 [승인] 으로 바뀐다', () => {
  const h = P.docHtml(full(), { status: 'approved', readonly: true, teamName: '팀' });
  assert.match(h, /class="pcd pcd-approved"/);
  assert.match(h, /pcd-flag ok">승인</);
  assert.doesNotMatch(h, /pcd-pending/, '승인된 신청서에 파란 표시가 남으면 안 된다');
  assert.doesNotMatch(h, />승인 전</, '[승인 전] 배지가 남으면 안 된다');
});

test('문서: 체크하지 않은 구분에는 표시가 붙지 않는다', () => {
  const d = P.blank();
  d.items.biz = { on: true, label: '', before: 'a', after: 'b', reason: 'c' };
  const h = P.docHtml(d, { status: 'submitted', readonly: true, teamName: '팀' });
  // 설명 줄에도 같은 배지가 한 번 나오므로 구분 목록 안에서만 센다
  const items = h.split('<div class="pcd-items">')[1] || '';
  assert.strictEqual((items.match(/pcd-flag">승인 전</g) || []).length, 1,
    '체크한 구분 하나에만 배지가 붙는다');
});

test('문서: 상태를 넘기지 않으면 색을 칠하지 않는다', () => {
  const h = P.docHtml(full(), { teamName: '팀' });
  assert.doesNotMatch(h, /pcd-pending|pcd-approved|pcd-flag/);
});

test('문서: 변경 후 칸을 따로 짚을 수 있다 (파란색이 걸리는 자리)', () => {
  const h = P.docHtml(full(), { status: 'submitted', teamName: '팀' });
  assert.match(h, /class="pcd-fld pcd-f-after"/);
  assert.match(h, /class="pcd-fld pcd-f-before"/);
});

// ---- 공식 양식 (공문과 같은 구성) ----
const OFF_ROW = { key: 'a7', title: '인건비 세목 간 변경', before: '- 보수 98,000,000원', after: '- 보수 87,000,000원', reason: '- 퇴사' };

test('공식 양식 — items._official 로 저장 · 복원되고, 모르는 신청사항은 버린다', () => {
  const d = P.normalize({ official: { kind: 'approval', picks: ['a7', 'zz', 'n2'], rows: [OFF_ROW] } });
  // 2026-11-19 부터 승인 · 통보를 한 신청서에 함께 — 모르는 키만 빠진다
  assert.deepStrictEqual(d.official.picks, ['a7', 'n2'], '모르는 키는 빠지고 통보사항은 남는다');
  const packed = P.packItems(d);
  assert.ok(packed._official && packed.biz, '기존 양식 칸과 함께 items 에 들어간다');
  const back = P.normalize({ items: packed });
  assert.deepStrictEqual(back.official, d.official);
  assert.strictEqual(P.isOfficial(back), true);
  assert.strictEqual(P.isOfficial(P.normalize({})), false);
});

test('공식 양식 — chosen 은 신청사항 줄, submitError 는 줄마다 변경 전 · 후 · 사유를 본다', () => {
  const base = {
    org: { corp: '주식회사 가', bizNo: '1234567890', ceo: '김가' }, pact: { amount: 1 }, applicant: '김가',
  };
  const ok = { ...base, official: { kind: 'approval', picks: ['a7'], rows: [OFF_ROW] } };
  assert.deepStrictEqual(P.chosen(ok).map((c) => c.name), ['인건비 세목 간 변경']);
  assert.strictEqual(P.submitError(ok), null);
  assert.match(P.submitError({ ...ok, official: { ...ok.official, rows: [{ ...OFF_ROW, after: '' }] } }), /변경 후/);
  assert.match(P.submitError({ ...base }), /신청사항을 하나 이상/);
});

test('공식 양식 — 문서(사무국 · 이력)에는 공문과 같은 표로 그린다', () => {
  const html = P.docHtml({ official: { kind: 'notice', picks: ['n2'], rows: [{ key: 'n2', title: '세목 간 변경', before: 'a', after: 'b', reason: 'c' }] } },
    { readonly: true, status: 'submitted' });
  assert.match(html, /pcd-off/);
  assert.match(html, /통보사항/);
  assert.match(html, /최초 협약예산의 세목 간 변경/);
  assert.doesNotMatch(html, /pcd-items/, '기존 양식 구분 6가지는 그리지 않는다');
});
