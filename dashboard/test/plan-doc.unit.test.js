'use strict';
// 사업계획서 PDF 읽기 — 서식의 표 테두리로 칸을 가르고, 줄을 이어 본문을 만드는 규칙을 본다.
// 실제 팀 PDF(연락처가 들어 있다)를 저장소에 둘 수 없어서, pdf.js 가 돌려주는 모양
// (글자 조각 + 가로·세로 테두리)을 서식대로 흉내 낸 쪽을 만들어 넣는다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');

const P = require('../public/plan-doc.js');

// ---- 서식 흉내 ----
// 글자 한 자 = 10pt. 낱말마다 조각 하나, 낱말 사이에 공백 조각 (pdf.js 와 같은 모양).
const CW = 10;
const LEFT = 40, DIV = 135, BODY = 140, RIGHT = 560;
function words(s, x, y, cw) {
  const c = cw || CW;
  const out = [];
  let cx = x;
  s.split(' ').forEach((w, i) => {
    if (i) { out.push({ s: ' ', x: cx, y, w: c }); cx += c; }
    out.push({ s: w, x: cx, y, w: w.length * c });
    cx += w.length * c;
  });
  return out;
}
// 본문 칸 폭(420pt = 42자)에 맞춰 워드처럼 자동 줄바꿈한 줄들
function wrap(text) {
  const lines = [];
  for (const para of text.split('\n')) {
    let cur = '';
    for (const w of para.split(' ')) {
      const next = cur ? `${cur} ${w}` : w;
      if (next.length * CW > RIGHT - BODY && cur) { lines.push(cur); cur = w; } else cur = next;
    }
    lines.push(cur);
  }
  return lines;
}
const H = (y) => ({ y, x0: LEFT, x1: RIGHT });
const V = (x, y0, y1) => ({ x, y0, y1 });

// 한 쪽: 기본정보 표 + 본문 칸들. rows: [{ label, text }] (label 이 없으면 앞 쪽에서 넘어온 칸)
function page(rows, opts) {
  const o = opts || {};
  const items = [];
  const hlines = [];
  const vlines = [];
  let y = 800;
  if (o.info) {
    // 기본정보 표 — 칸마다 세로 테두리. Word 처럼 빈 칸은 넓은 공백 조각으로 메운다.
    const row = (cells) => {
      let x = LEFT;
      const xs = [];
      for (const c of cells) {
        items.push(...words(c, x + 5, y, 4));
        items.push({ s: ' ', x: x + 5 + c.length * 4, y, w: Math.max(0, 60 - c.length * 4) });
        xs.push(x);
        x += 65;
      }
      xs.forEach((vx) => vlines.push(V(vx, y - 10, y + 15)));
      hlines.push(H(y + 15));
      y -= 30;
    };
    row(['팀명', o.info.teamName, '인원수', `${o.info.headcount} 명`, '국가', o.info.country]);
    row(['성명', o.info.leaderName, '휴대전화', o.info.phone, '인재', o.info.talent]);
    row(['국적', o.info.nationality, '이메일', o.info.email]);
  }
  for (const r of rows) {
    hlines.push(H(y + 15));
    const top = y + 15;
    const ls = wrap(r.text);
    const startY = y;
    for (const l of ls) {
      if (l) items.push(...words(l, BODY, y));
      y -= 20;
    }
    // 제목은 칸 높이의 가운데 (두 줄짜리 제목은 두 줄로). 제목 칸이 좁아 글자도 작다.
    if (r.label) {
      const mid = (top + y) / 2;
      r.label.split('\n').forEach((t, i) => items.push(...words(t, LEFT + 5, mid + 8 - i * 16, 7)));
    }
    vlines.push(V(DIV, y, top));
    y -= 10;
    void startY;
  }
  hlines.push(H(y + 15));
  if (o.tail) items.push(...words(o.tail, LEFT, y - 30));
  return { items, hlines, vlines };
}

const INFO = {
  teamName: '테스트팀', headcount: '5', country: '일본', leaderName: '홍길동',
  phone: '010-0000-0000', talent: 'O', nationality: '대한민국', email: 'a@b.co',
};
const LONG = '이 문장은 칸 폭보다 길어서 워드가 자동으로 줄을 넘긴 문장입니다 그래서 다시 한 줄로 이어져야 합니다';

test('fromPages: 서식대로 쓴 두 쪽을 기본정보와 여섯 칸으로 읽는다', () => {
  const p1 = page([
    { label: '기술 경쟁력', text: `${LONG}\n\n① 첫째 기술\n짧은 줄입니다.` },
    { label: '사업화 방안', text: '사업화 첫 문단입니다.' },
  ], { info: INFO });
  const p2 = page([
    { label: null, text: '쪽을 넘어온 사업화 둘째 문단입니다.' }, // 제목 없는 칸 = 앞 칸에 잇는다
    { label: '개발계획\n(과제 해결 방안)', text: '개발 계획입니다.' },
    { label: '산출물 및\n협업 계획', text: '산출물: 시제품 1종\n① 협업 논의 중: 가나다\n② 협력 희망: 라마바' },
    { label: '사회적 가치', text: '사회적 가치입니다.' },
    { label: '기타\n(역량, 특장점 등)', text: '・첫째 강점\n・둘째 강점' },
  ], { tail: '[별첨] 사업비 편성 기준 이 아래는 읽지 않는다' });

  const r = P.fromPages([p1, p2]);
  assert.deepStrictEqual(r.missing, []);
  assert.deepStrictEqual(r.info, INFO);
  // 자동 줄바꿈은 잇고, 빈 줄은 문단으로, 짧게 끝난 줄은 줄바꿈으로 남긴다
  assert.strictEqual(r.sections.tech, `${LONG}\n\n① 첫째 기술\n짧은 줄입니다.`);
  assert.strictEqual(r.sections.biz, '사업화 첫 문단입니다.\n쪽을 넘어온 사업화 둘째 문단입니다.');
  assert.strictEqual(r.sections.dev, '개발 계획입니다.');
  // "산출물:" 로 시작하는 본문 줄을 제목으로 착각하지 않는다
  assert.strictEqual(r.sections.output, '산출물: 시제품 1종\n① 협업 논의 중: 가나다\n② 협력 희망: 라마바');
  assert.strictEqual(r.sections.social, '사회적 가치입니다.');
  assert.strictEqual(r.sections.etc, '・첫째 강점\n・둘째 강점');
  assert.ok(!Object.values(r.sections).join('').includes('별첨'), '[별첨] 아래는 읽지 않는다');
});

test('fromPages: 빈 서식이면 기본정보는 빈 값, 못 찾은 칸은 missing 으로 알린다', () => {
  const blank = { teamName: '', headcount: '', country: '', leaderName: '', phone: '', talent: '', nationality: '', email: '' };
  const r = P.fromPages([page([
    { label: '기술 경쟁력', text: '' },
    { label: '사업화 방안', text: '내용' },
  ], { info: { ...blank } })]);
  // "인원수 명" 처럼 단위만 남은 칸도 빈 값이다
  assert.deepStrictEqual(r.info, blank);
  assert.deepStrictEqual(r.missing, ['dev', 'output', 'social', 'etc']);
  assert.strictEqual(r.sections.biz, '내용');
});

test('fromPages: 가로 테두리를 못 찾은 PDF 도 제목 위치로 칸을 가른다', () => {
  const p = page([
    { label: '기술 경쟁력', text: '기술 내용입니다.' },
    { label: '사업화 방안', text: '사업화 내용입니다.' },
  ]);
  p.hlines = [];
  const r = P.fromPages([p]);
  assert.strictEqual(r.sections.tech, '기술 내용입니다.');
  assert.strictEqual(r.sections.biz, '사업화 내용입니다.');
});

test('fromPages: 양쪽 정렬로 낱말 사이가 넓게 벌어진 줄도 한 줄로 잇는다', () => {
  // 워드의 양쪽 정렬은 줄 끝을 오른쪽 테두리에 맞추려고 낱말 사이를 넓힌다 (여기선 30pt).
  // 낱말마다 줄이 바뀌어 "업로드율\n63%로\n산업 …" 처럼 끊겨 들어온 적이 있다.
  const just = '콘텐츠 업로드율 63%로 산업 평균 대비 50% 우위를'.split(' ');
  const chars = just.join('').length * CW;
  const gap = (RIGHT - BODY - chars) / (just.length - 1);
  const items = [];
  let x = BODY;
  just.forEach((w, i) => {
    if (i) { items.push({ s: ' ', x, y: 700, w: gap }); x += gap; }
    items.push({ s: w, x, y: 700, w: w.length * CW });
    x += w.length * CW;
  });
  items.push(...words('입증했고 다음 문장입니다.', BODY, 680));
  items.push(...words('기술 경쟁력', LEFT + 5, 690, 7));
  items.push(...words('사업화 방안', LEFT + 5, 640, 7));
  items.push(...words('사업화 내용', BODY, 640));
  const r = P.fromPages([{
    items,
    hlines: [H(715), H(665), H(620)],
    vlines: [V(DIV, 620, 715)],
  }]);
  assert.ok(gap > 12, '낱말 사이가 칸을 가르는 기준(12pt)보다 넓어야 이 경우를 흉내 낸다');
  assert.strictEqual(r.sections.tech, '콘텐츠 업로드율 63%로 산업 평균 대비 50% 우위를 입증했고 다음 문장입니다.');
});

test('fromPages: [별첨] 뒤 쪽의 "4. 예상 산출물" 같은 제목을 서식 제목으로 착각하지 않는다', () => {
  // 실제 팀 PDF 에서 [별첨] 뒤 쪽의 긴 제목(왼쪽 끝에서 시작)을 제목 칸으로 읽어
  // 제목 칸 폭을 넓게 잡았고, 그 바람에 본문이 제목 칸으로 분류돼 여섯 칸이 모두 비었다.
  const p1 = page([
    { label: '기술 경쟁력', text: '기술 내용입니다.' },
    { label: '사업화 방안', text: '사업화 내용입니다.' },
  ], { tail: '[별첨] 사업비 편성 기준' });
  const p2 = { items: words('4. 예상 산출물 (납품물)', LEFT - 4, 700), hlines: [], vlines: [] };
  const r = P.fromPages([p1, p2]);
  assert.strictEqual(r.sections.tech, '기술 내용입니다.');
  assert.strictEqual(r.sections.biz, '사업화 내용입니다.');
});

// 기본정보 표 한 칸 — [글, x, y] 를 그대로 조각으로 (글자 7pt)
const cells = (list) => list.flatMap(([t, x, y]) => words(t, x, y, 7));

test('fromPages: 한 글자씩 띄운 칸 이름과 두 줄로 적힌 값도 기본정보로 읽는다', () => {
  // 실제 팀 PDF — "국 가" · "휴 대 전 화" 처럼 칸 이름을 띄워 쓰고, 칸 안 글이 두 줄이면
  // 칸 이름 줄의 위아래로 나뉘어 온다 (팀명 · 국가 · 전화번호 두 줄)
  const items = cells([
    ['팀 명', 45, 720], ['LinqAlpha (링크', 100, 728], ['알파)', 100, 712],
    ['참 여 인 원 수', 230, 720], ['23명', 320, 720],
    ['국 가', 400, 720], ['대 한 민 국', 450, 728], ['/ 미 국', 450, 712],
    ['성 명', 45, 690], ['홍길동', 100, 690],
    ['휴 대 전 화', 230, 690], ['010-1111-', 320, 698], ['2222', 320, 682],
    ['인 재', 400, 690], ['O', 450, 690],
    ['국 적', 45, 660], ['대한민국', 100, 660], ['이 메 일', 230, 660], ['a@b.co', 320, 660],
  ]);
  items.push(...words('기술 경쟁력', LEFT + 5, 600, 7), ...words('기술 내용입니다.', BODY, 600));
  const r = P.fromPages([{ items, hlines: [H(745), H(645), H(560)], vlines: [V(DIV, 560, 645)] }]);
  assert.deepStrictEqual(r.info, {
    teamName: 'LinqAlpha (링크 알파)', headcount: '23', country: '대한민국 / 미국', leaderName: '홍길동',
    phone: '010-1111-2222', talent: 'O', nationality: '대한민국', email: 'a@b.co',
  });
  assert.strictEqual(r.sections.tech, '기술 내용입니다.');
});

test('fromPages: 기본정보 표 아래 선이 없어 첫 칸에 섞여 와도 떼어 내고, 경계 오른쪽에서 시작하는 선으로 칸을 가른다', () => {
  // 실제 팀 PDF — 본문 칸의 가로선이 제목 칸 경계보다 오른쪽(본문 글 바로 앞)에서 시작해
  // 선을 못 썼고, 기본정보 표와 여섯 칸이 한 덩어리가 되어 '기술 경쟁력' 에 표가 섞였다
  const items = cells([
    ['팀 명', 45, 720], ['테스트팀', 100, 720], ['인 원 수', 230, 720], ['5 명', 320, 720], ['국 가', 400, 720], ['일본', 450, 720],
    ['성 명', 45, 690], ['홍길동', 100, 690], ['휴 대 전 화', 230, 690], ['010-0000-0000', 290, 690], ['인 재', 400, 690], ['O', 450, 690],
    ['국 적', 45, 660], ['대한민국', 100, 660], ['이 메 일', 230, 660], ['a@b.co', 320, 660],
  ]);
  items.push(...words('기술 경쟁력', LEFT + 5, 600, 7), ...words('기술 내용입니다.', BODY, 630));
  items.push(...words('사업화 방안', LEFT + 5, 530, 7), ...words('사업화 내용입니다.', BODY, 540));
  const from = BODY - 3; // 경계(110) + 5 보다 오른쪽
  const r = P.fromPages([{
    items,
    hlines: [H(745), { y: 560, x0: from, x1: RIGHT }, { y: 500, x0: from, x1: RIGHT }],
    vlines: [V(110, 500, 745)],
  }]);
  assert.deepStrictEqual(r.info, INFO);
  assert.strictEqual(r.sections.tech, '기술 내용입니다.');
  assert.strictEqual(r.sections.biz, '사업화 내용입니다.');
});

// 두 칸에 줄들을 그대로 놓은 쪽 (줄마다 글자 수가 같으면 오른쪽 끝까지 찬 줄이다)
function twoSections(tech, biz) {
  const items = [...words('기술 경쟁력', LEFT + 5, 680, 7), ...words('사업화 방안', LEFT + 5, 560, 7)];
  tech.forEach((l, i) => items.push(...words(l, BODY, 720 - i * 20)));
  biz.forEach((l, i) => items.push(...words(l, BODY, 570 - i * 20)));
  return { items, hlines: [H(745), H(600), H(520)], vlines: [V(DIV, 520, 745)] };
}

test('fromPages: 한국어 Word 가 줄 끝 낱말을 글자 단위로 자른 곳은 띄어쓰기 없이 잇는다', () => {
  // 실제 팀 PDF — "데이터베이 / 스 구축" 처럼 잘린 낱말이 "데이터베이 스" 로 이어졌다.
  // 같은 문서에도 띄어쓰기에서 넘어간 줄이 섞여 있어, 조사로 시작하거나(서비스 / 를)
  // 붙인 낱말이 문서 다른 곳에 나올 때만(완 / 료 → 완료) 붙이고 나머지는 띄운다(새 / 기술).
  const r = P.fromPages([twoSections(
    ['데이터를 모은 시', '스템으로 신규 완', '료하고 새 서비스', '를 만든 회사 새', '기술 회사입니다.'],
    ['시스템 완료'],
  )]);
  assert.strictEqual(r.sections.tech, '데이터를 모은 시스템으로 신규 완료하고 새 서비스를 만든 회사 새 기술 회사입니다.');
});

test('fromPages: 낱말 단위로 줄을 넘긴 문서는 지금처럼 띄어 잇는다', () => {
  const r = P.fromPages([twoSections(['자체 데이터베이스', '구축을 완료하고', '서비스를 개발', '중입니다.'], ['개발 완료'])]);
  assert.strictEqual(r.sections.tech, '자체 데이터베이스 구축을 완료하고 서비스를 개발 중입니다.');
});

test('checks: 비었거나 모양이 이상한 칸을 등록 전에 다시 보라고 알린다', () => {
  const full = { tech: '가', biz: '가', dev: '가', output: '가', social: '가', etc: '가' };
  assert.deepStrictEqual(P.checks({ info: INFO, sections: full }, { teamName: '테스트팀' }), []);
  const at = (doc, o) => P.checks(doc, o).map((c) => c.at);
  // 실제 PDF 에서 나온 모양들 — 옆 칸 이름이 섞인 인원수, 고르지 않은 "O / X", 비어 있는 칸
  assert.deepStrictEqual(
    at({ info: { ...INFO, headcount: '4 명 국 가', talent: 'O / X', email: '' }, sections: { ...full, etc: '' } }),
    ['info.headcount', 'info.talent', 'info.email', 'sections.etc'],
  );
  // 팀명이 우리 팀과 다르면 알린다 (한쪽이 다른 쪽을 품으면 같은 팀으로 본다)
  assert.deepStrictEqual(at({ info: INFO, sections: full }, { teamName: '다른팀' }), ['info.teamName']);
  assert.deepStrictEqual(at({ info: { ...INFO, teamName: '테스트팀 (TEST)' }, sections: full }, { teamName: '테스트팀' }), []);
});

test('fromPages: 서식이 아닌 PDF 는 PDF_FORM 으로 거른다', () => {
  assert.throws(
    () => P.fromPages([{ items: words('그냥 아무 문서입니다', 50, 700), hlines: [], vlines: [] }]),
    (e) => e.code === 'PDF_FORM',
  );
});

test('read: PDF 가 아닌 파일은 PDF_BROKEN', async () => {
  await assert.rejects(P.read(Buffer.from('not a pdf')), (e) => e.code === 'PDF_BROKEN');
});

test('clean: 정해진 칸만 남기고 길이를 자른다', () => {
  const d = P.clean({
    info: { teamName: '  팀  ', hacker: 'x', headcount: 7 },
    sections: { tech: 'a\r\nb', biz: { no: 1 }, evil: 'x', etc: 'y'.repeat(P.MAX_SECTION + 10) },
  });
  assert.strictEqual(d.info.teamName, '팀');
  assert.strictEqual(d.info.headcount, '7');
  assert.ok(!('hacker' in d.info));
  assert.strictEqual(d.sections.tech, 'a\nb');
  assert.strictEqual(d.sections.biz, '');
  assert.ok(!('evil' in d.sections));
  assert.strictEqual(d.sections.etc.length, P.MAX_SECTION);
  assert.ok(P.isEmpty({}));
  assert.ok(!P.isEmpty({ sections: { dev: '내용' } }));
});

// ---- [별첨] 산출내역 → 편성내역 항목 줄 ----
const B = require('../public/budget.js');
const lineSum = (key, items) => B.compute({ rows: { [key]: { items } } }).rows[key].sum;

test('rowOfItem: 세목 이름을 조금 다르게 적어도 같은 세목으로 (로블러섬 "공공요금" 누락)', () => {
  const key = (t) => (P.rowOfItem(t) || {}).key;
  for (const t of ['공공요금·제세', '공공요금', '공공요금 및 제세', '공공요금/제세', '공공요금 및 제세공과금', '제세공과금', '공공 요금'])
    assert.strictEqual(key(t), 'utilities', t);
  assert.strictEqual(key('일반 수용비'), 'supplies');
  assert.strictEqual(key('2 일반수용비'), 'supplies'); // 앞에 번호를 붙인 표 (iQ Surgical)
  assert.strictEqual(key('3 공공요금/제세'), 'utilities');
  assert.strictEqual(key('1 보수 상용임금 1 일용임금'), 'personnel'); // 같은 목(인건비) 세목을 한 칸에
  assert.strictEqual(key('보수·상용임금·일용임금'), 'personnel'); // 띄어쓰기 없이 · 로 이어도
  assert.strictEqual(key('재료비 국내여비'), undefined); // 다른 목끼리는 고르지 않는다
  // 일반(연구)용역비 — 예전 이름 · 연구용역비로 적은 표도 같은 세목 (Celuragen · Pinta AI)
  for (const t of ['일반(연구)용역비', '일반용역비', '연구용역비', '일반 용역비'])
    assert.strictEqual(key(t), 'service', t);
  assert.strictEqual(key('용역비 기타'), undefined); // 편성내역에 없는 세목은 억지로 맞추지 않는다
  assert.strictEqual(key('재료비'), 'materials');
  assert.strictEqual(key(''), undefined);
  assert.strictEqual(key('기타'), undefined);
  assert.strictEqual(key('공공'), undefined); // 낱말 일부만으로는 맞추지 않는다
});

test('basisOf: 인건비 — 사람마다 성명·직책·참여율·월급여·개월로 나눈다', () => {
  const r = P.basisOf('personnel',
    '홍길동/사업총괄(대표) /참여율 100%/월 5,000,000 원×5 개월 김철수/개발(이사) / 참여율 50%/월 4,000,000 원 × 6 개월',
    37000000);
  assert.strictEqual(r.exact, true);
  assert.deepStrictEqual(r.items.map((i) => [i.name, i.role, i.rate, i.price, i.qty]), [
    ['홍길동', '사업총괄(대표)', 100, 5000000, 5],
    ['김철수', '개발(이사)', 50, 4000000, 6],
  ]);
});

test('basisOf: 괄호 소제목마다 한 항목 · 만원 단위', () => {
  const r = P.basisOf('supplies',
    '(세미나 등록비) / 60 만원 (회계/법무사 수수료) 200 만원 (광고비) 1,234,567 원', 3834567);
  assert.strictEqual(r.exact, true);
  assert.deepStrictEqual(r.items.map((i) => [i.name, i.price]), [
    ['세미나 등록비', 600000], ['회계/법무사 수수료', 2000000], ['광고비', 1234567],
  ]);
});

test('basisOf: "+" 로 이은 두 항목과 금액 앞의 수량 (일할 + N개월 × 월세)', () => {
  const r = P.basisOf('rent',
    '(사무실임대료) 7 월 29,546 원(일할계산) + 5 개월(8~12 월) x 364,000 원', 1849546);
  assert.strictEqual(r.exact, true);
  assert.strictEqual(r.items.length, 2);
  assert.strictEqual(r.items[0].name, '(사무실임대료) 7 월 (일할계산)');
  assert.deepStrictEqual([r.items[1].price, r.items[1].qty, r.items[1].qtyUnit], [364000, 5, '개월']);
  assert.strictEqual(r.items.reduce((s, it) => s + lineSum('rent', [it]), 0), 1849546);
});

test('basisOf: 곱셈 두 번은 수량·산정단위로, 없는 단위(대)는 가까운 단위로', () => {
  const t = P.basisOf('travel', '(국내여비) 65 만원 x2 회 x2 인', 2600000);
  assert.deepStrictEqual(
    [t.exact, t.items[0].price, t.items[0].qty, t.items[0].qtyUnit, t.items[0].rate, t.items[0].rateUnit],
    [true, 650000, 2, '회', 2, '인']);
  const a = P.basisOf('asset', '노트북 PC 200 만 원 × 2대', 4000000);
  assert.deepStrictEqual([a.exact, a.items[0].name, a.items[0].qtyUnit], [true, '노트북 PC', '개']);
});

test('basisOf: 나눌 수 없거나 합이 안 맞으면 소계 한 줄 (총액은 PDF 그대로)', () => {
  const s = P.basisOf('service', '(개발 외주) 한국 파트너 시스템 개발×1 식', 50000000);
  assert.strictEqual(s.exact, false);
  assert.deepStrictEqual([s.items[0].name, s.items[0].price, s.items[0].qty, s.items[0].qtyUnit],
    ['(개발 외주) 한국 파트너 시스템 개발', 50000000, 1, '식']);
  const m = P.basisOf('materials', '(재료) 100 만원', 2000000); // 적힌 식과 소계가 다르다
  assert.strictEqual(m.exact, false);
  assert.strictEqual(lineSum('materials', m.items), 2000000);
});

test('docHtml: 값은 이스케이프하고, 칸마다 저장 자리를 단다', () => {
  const html = P.docHtml({ info: { teamName: '<b>팀</b>' }, sections: { tech: '"따옴표" & <script>' } });
  assert.ok(html.includes('&lt;b&gt;팀&lt;/b&gt;'));
  assert.ok(html.includes('&quot;따옴표&quot; &amp; &lt;script&gt;'));
  assert.ok(!html.includes('<script>'));
  for (const s of P.SECTIONS) assert.ok(html.includes(`data-dpin="sections.${s.key}"`));
  for (const f of P.INFO) assert.ok(html.includes(`data-dpin="info.${f.key}"`));
  const ro = P.docHtml({ sections: { tech: '읽기' } }, { readonly: true });
  assert.ok(!ro.includes('data-dpin'));
  assert.ok(ro.includes('읽기'));
});

// ---- [별첨] 표 읽기 — 소계 칸 오타 · 한 명령에 묶어 그린 테두리 ----
// 세부 내역 표 한 쪽: 목 · 세목 · 산출내역 · 정부출연금 · 현물 · 현금 · 소계 · 구성비 (세로 테두리 9개)
const BX = [40, 80, 140, 300, 360, 420, 480, 540, 580];
function annexPage(rows) {
  const items = [...words('산출내역', 150, 740)];
  const hlines = [740 + 12, 720, 690, 660].map((y) => ({ y, x0: BX[0], x1: BX[8] }));
  const vlines = BX.map((x) => V(x, 640, 760));
  const at = [720, 690];
  rows.forEach((r, i) => {
    const y = at[i] - 15;
    r.forEach((t, k) => { if (t) items.push({ s: t, x: BX[k] + 4, y, w: 30 }); });
  });
  return { items, hlines, vlines };
}

test('fromPages [별첨]: 소계 칸이 오타여도 정부출연금+부담금을 믿고, 확인 필요로 표시한다 (CyrenCare)', () => {
  const p1 = page([{ label: '기술 경쟁력', text: '기술' }, { label: '사업화 방안', text: '사업화' }], { info: INFO });
  const p2 = page([
    { label: '개발계획\n(과제 해결 방안)', text: '개발' }, { label: '산출물 및\n협업 계획', text: '산출물' },
    { label: '사회적 가치', text: '가치' }, { label: '기타\n(역량, 특장점 등)', text: '기타' },
  ]);
  const p3 = annexPage([
    ['인건비', '보수', '대표 1명', '120,000,000', '', '', '120,00,000'],
    ['합계', '', '', '120,000,000', '', '', '120,000,000'],
  ]);
  const r = P.fromPages([p1, p2, p3]);
  assert.ok(r.budget && !r.budget.error, JSON.stringify(r.budget));
  const B = require('../public/budget.js');
  const c = B.compute(B.normalize(r.budget.input));
  assert.strictEqual(c.rows.personnel.gov, 120000000, '소계 칸 "120,00,000"(1,200만)을 믿지 않는다');
  assert.ok(r.budget.check.includes('personnel'));
  assert.match(r.budget.input.rows.personnel.note, /소계 칸/);
});

test('fromPages [별첨]: 여러 행을 합친 세목 칸 · 목 칸에 적은 세목 · "(이름) 800만원x5월" 인건비 (콘토로)', () => {
  const p1 = page([{ label: '기술 경쟁력', text: '기술' }, { label: '사업화 방안', text: '사업화' }], { info: INFO });
  const p2 = page([
    // 제목을 바꿔 쓴 팀 — "개발비 및 용역비 계획 (과제 해결 방안)"
    { label: '개발비 및\n용역비 계획\n(과제 해결 방안)', text: '개발\n- 용역\n- 특허' }, { label: '산출물 및\n협업 계획', text: '산출물' },
    { label: '사회적 가치', text: '가치' }, { label: '기타\n(역량, 특장점 등)', text: '기타' },
  ]);
  const items = [...words('산출내역', 150, 740)];
  const put = (k, y, s) => items.push({ s, x: BX[k] + 4, y, w: 30 });
  const full = (y) => ({ y, x0: BX[0], x1: BX[8] });
  const from = (k, y) => ({ y, x0: BX[k], x1: BX[8] });
  // 730 ─ 인건비 ─ 710 ─ 일반수용비 두 행(가운데 700 선은 산출내역 칸부터) ─ 670 ─ 국내여비/출장비 ─ 650 ─ 합계 ─ 630
  const hlines = [full(752), full(730), full(710), from(2, 690), full(670), full(650), full(630)];
  put(0, 718, '인건비'); put(1, 718, '보수');
  put(2, 722, '(윤영목) 800만원x5월'); put(2, 714, '(안승열) 800만원x3월');
  put(3, 718, '64,000,000'); put(6, 718, '64,000,000');
  put(0, 688, '운영비'); put(1, 688, '일반수용비'); // 합친 칸 가운데 — 둘째 행 높이에 놓인다
  put(2, 700, '(사무용품) 20만원x6월'); put(3, 700, '1,200,000'); put(6, 700, '1,200,000');
  put(2, 680, '(회계) 20만X6월,100만원'); put(3, 680, '2,200,000'); put(6, 680, '2,200,000');
  put(0, 660, '국내여비'); put(1, 660, '출장비');
  put(2, 660, '10만원x6회x2인'); put(3, 660, '1,200,000'); put(6, 660, '1,200,000');
  put(0, 640, '합계'); put(3, 640, '68,600,000'); put(6, 640, '68,600,000');
  const p3 = { items, hlines, vlines: BX.map((x) => V(x, 620, 760)) };
  const r = P.fromPages([p1, p2, p3]);
  assert.deepStrictEqual(r.missing, []);
  assert.strictEqual(r.sections.dev, '개발\n- 용역\n- 특허');
  const b = r.budget;
  assert.ok(b && !b.error, JSON.stringify(b));
  assert.deepStrictEqual(b.unknown, []);
  assert.deepStrictEqual(b.check, []);
  const rows = b.input.rows;
  assert.deepStrictEqual(rows.personnel.items.map((i) => [i.name, i.price, i.qty, i.rate]),
    [['윤영목', 8000000, 5, 100], ['안승열', 8000000, 3, 100]]);
  assert.deepStrictEqual(rows.supplies.items.map((i) => [i.name, lineSum('supplies', [i])]),
    [['사무용품', 1200000], ['회계', 1200000], ['회계', 1000000]]);
  assert.deepStrictEqual(rows.travel.items.map((i) => [i.name, lineSum('travel', [i])]), [['출장비', 1200000]]);
});

test('fromPages [별첨]: 현물·현금 사이 선이 머리줄 아래 반쪽에만 있고 "산출내역" 글자가 그 선보다 위에 있어도 칸을 찾는다 (Storika)', () => {
  const p1 = page([{ label: '기술 경쟁력', text: '기술' }, { label: '사업화 방안', text: '사업화' }], { info: INFO });
  const p2 = page([
    { label: '개발계획\n(과제 해결 방안)', text: '개발' }, { label: '산출물 및\n협업 계획', text: '산출물' },
    { label: '사회적 가치', text: '가치' }, { label: '기타\n(역량, 특장점 등)', text: '기타' },
  ]);
  // 머리줄 760~716: 위 반쪽 "부담금" 한 칸, 아래 반쪽(716~738) "현물 | 현금". "산출내역" 글자는 740.
  const items = [...words('산출내역', 150, 740)];
  items.push({ s: '부담금', x: BX[4] + 20, y: 750, w: 30 }, { s: '현물', x: BX[4] + 4, y: 726, w: 20 }, { s: '현금', x: BX[5] + 4, y: 726, w: 20 });
  const full = (y) => ({ y, x0: BX[0], x1: BX[8] });
  const hlines = [full(760), { y: 738, x0: BX[4], x1: BX[6] }, full(716), full(690), full(660)];
  const vlines = BX.map((x) => (x === BX[5] ? V(x, 640, 738) : V(x, 640, 760)));
  [['인건비', '보수', '대표 1명', '120,000,000', '', '', '120,000,000'], ['합계', '', '', '120,000,000', '', '', '120,000,000']]
    .forEach((r, i) => r.forEach((t, k) => { if (t) items.push({ s: t, x: BX[k] + 4, y: [700, 672][i], w: 30 }); }));
  const r = P.fromPages([p1, p2, { items, hlines, vlines }]);
  assert.ok(r.budget && !r.budget.error, JSON.stringify(r.budget));
  const B = require('../public/budget.js');
  const calc = B.compute(B.normalize(r.budget.input));
  assert.strictEqual(calc.rows.personnel.gov, 120000000);
  // 산출내역은 PDF 원문 그대로 보여준다 (항목 줄 "대표 1명 120,000,000원 × 1개월 × 100%" 이 아니라)
  assert.strictEqual(calc.rows.personnel.basis, '대표 1명');
  const html = P.annexHtml(calc);
  assert.ok(html.includes('<div>대표 1명</div>'), html);
  assert.ok(!html.includes('× 1개월'), '원문이 있으면 항목 줄 문장을 쓰지 않는다');
  assert.ok(P.printHtml({ info: {}, sections: {} }, calc).includes('대표 1명'));
});

test('budget.normalize: [별첨] 산출내역 원문(basis)은 있을 때만 남기고, 없던 저장본 모양은 그대로', () => {
  const B = require('../public/budget.js');
  const d = B.normalize({ rows: { personnel: { items: [], note: '', basis: '  (현물) 임금\n송주형 급여  ' } } });
  assert.strictEqual(d.rows.personnel.basis, '(현물) 임금\n송주형 급여');
  assert.deepStrictEqual(Object.keys(d.rows.supplies), ['items', 'note']);
});

// ---- 개발 로그 요약 ----
test('readSummary: 본문 글 · 연락처 없이 빠진 곳만 요약하고, 문제가 있으면 warn', () => {
  const r = {
    info: { teamName: '콘토로로보틱스', phone: '010-1234-5678' },
    sections: { tech: '기술', biz: '사업', dev: '', output: '산출', social: '가치', etc: '기타' },
    missing: ['dev'],
    budget: {
      input: { rows: { travel: { items: [{ name: '출장비', price: 100000, qty: 6, rate: 2 }] } } },
      unknown: [{ item: '클라우딩컴 퓨팅', sum: 900000 }], check: ['service'],
      pdf: { sum: 2100000 },
    },
  };
  const s = P.readSummary(r, { name: '5. 변경 사업계획서(안).pdf', size: 198605 });
  assert.strictEqual(s.status, 'warn');
  assert.deepStrictEqual(s.file, { name: '5. 변경 사업계획서(안).pdf', size: 198605 });
  assert.strictEqual(s.pdfTeam, '콘토로로보틱스');
  assert.deepStrictEqual(s.empty, ['dev']);
  assert.deepStrictEqual(s.unknown, [{ item: '클라우딩컴 퓨팅', sum: 900000 }]);
  assert.strictEqual(s.readTotal, 1200000);
  assert.strictEqual(s.pdfTotal, 2100000);
  assert.ok(!JSON.stringify(s).includes('010-1234'), '연락처를 담지 않는다');
  assert.ok(!JSON.stringify(s).includes('기술'), '본문 글을 담지 않는다');
});

test('readSummary: 다 들어가면 ok — 한 줄로 넣은 세목은 금액이 맞으니 문제로 치지 않는다', () => {
  const sections = Object.fromEntries(P.SECTIONS.map((x) => [x.key, '글']));
  const r = {
    info: {}, sections, missing: [],
    budget: { input: { rows: { asset: { items: [{ name: '컴퓨터', price: 5000000, qty: 1, rate: 1 }] } } }, unknown: [], check: ['asset'], pdf: { sum: 5000000 } },
  };
  assert.strictEqual(P.readSummary(r, { name: 'a.pdf', size: 1 }).status, 'ok');
  // [별첨] 을 못 찾으면 warn
  assert.strictEqual(P.readSummary({ ...r, budget: null }, { name: 'a.pdf' }).status, 'warn');
});

test('readSummary: 못 읽은 PDF 는 fail 과 오류 문구', () => {
  const e = Object.assign(new Error('글자를 읽을 수 없는 PDF 입니다.'), { code: 'PDF_EMPTY' });
  const s = P.readSummary(null, { name: '스캔.pdf', size: 10 }, e);
  assert.deepStrictEqual(s, { file: { name: '스캔.pdf', size: 10 }, status: 'fail', error: { code: 'PDF_EMPTY', message: '글자를 읽을 수 없는 PDF 입니다.' } });
});

test('cleanSummary: 화면이 보낸 값에서 아는 칸 · 정해진 길이만 남긴다', () => {
  const s = P.cleanSummary({
    file: { name: 'x'.repeat(500), size: '12' }, status: 'hack', empty: ['dev', '<script>'],
    check: ['service', 'evil'], unknown: Array.from({ length: 30 }, (_, i) => ({ item: `세목${i}`, sum: '1000' })),
    pdfTotal: 'abc', readTotal: 5, sections: { tech: '본문' }, budget: 'ok',
  });
  assert.strictEqual(s.status, 'warn', '모르는 결과값은 warn 으로');
  assert.strictEqual(s.file.name.length, 200);
  assert.strictEqual(s.file.size, 12);
  assert.deepStrictEqual(s.empty, ['dev']);
  assert.deepStrictEqual(s.check, ['service']);
  assert.strictEqual(s.unknown.length, 20);
  assert.strictEqual(s.unknown[0].sum, 1000);
  assert.strictEqual(s.pdfTotal, null);
  assert.strictEqual(s.readTotal, 5);
  assert.ok(!('sections' in s));
  assert.deepStrictEqual(Object.keys(P.cleanSummary({ status: 'fail', error: { code: 'X', message: 'm' }, empty: ['dev'] })).sort(), ['error', 'file', 'status']);
});
