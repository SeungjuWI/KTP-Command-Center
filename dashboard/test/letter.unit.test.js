'use strict';
// 협약 변경 공문 — 자동 채우기 · 검증 · 회신 문구 · 종이 렌더
const test = require('node:test');
const assert = require('node:assert');
const L = require('../public/letter.js');

// 예시 공문(기업)과 같은 변경 — 보수를 줄이고 일용임금 신설, 재료비 증액
const B = (key, item, group, before, after) => ({ key, item, group, before, after });
const source = (rows, items) => ({
  items: items || { budget: { on: true, before: '', after: '', reason: '참여인력 퇴사로 인한 조정' } },
  org: { corp: '주식회사 그린셀', parentLoc: '서울특별시 성동구' }, applicant: '박민준',
  budget: { rows },
});
const EXAMPLE = [
  B('personnel', '보수', '인건비', 98000000, 87000000),
  B('personnelDay', '일용임금', '인건비', 0, 1500000),
  B('supplies', '일반수용비', '운영비', 50000000, 50000000),
  B('materials', '재료비', '운영비', 51550000, 61050000),
];

test('예시 공문처럼 — 비목 간 변경 + 인건비 세목 간 변경을 고르고 표를 채운다', () => {
  const d = L.fromSource(source(EXAMPLE));
  assert.deepStrictEqual(d.picks, ['a4', 'a7']);
  const [a4, a7] = d.rows;
  assert.strictEqual(a4.title, '비목 간 변경');
  assert.strictEqual(a4.before, '- 인건비 98,000,000원\n- 운영비 101,550,000원');
  assert.strictEqual(a4.after, '- 인건비 88,500,000원\n- 운영비 111,050,000원');
  assert.strictEqual(a4.reason, '참여인력 퇴사로 인한 조정');
  assert.strictEqual(a7.before, '- 보수 98,000,000원\n- 일용임금 0원');
  assert.strictEqual(a7.after, '- 보수 87,000,000원\n- 일용임금 1,500,000원');
  // 기관 정보 · 제출자는 변경신청서에서
  assert.strictEqual(d.corp, '주식회사 그린셀');
  assert.strictEqual(d.footer.address, '서울특별시 성동구');
  assert.strictEqual(d.footer.submitter, '박민준');
});

test('세목 하나만 늘어난 건 세목 간 변경이 아니다 — 같은 비목에서 둘 이상 움직일 때만', () => {
  const one = L.suggestPicks(source([
    B('personnel', '보수', '인건비', 10, 5), B('materials', '재료비', '운영비', 10, 15),
  ]));
  assert.ok(!one.includes('n2'));
  const two = L.fromSource(source([
    B('supplies', '일반수용비', '운영비', 10, 5), B('materials', '재료비', '운영비', 10, 15),
  ]));
  assert.deepStrictEqual(two.picks, ['n2']); // 비목 합계는 그대로 — 비목 간은 아니다
  assert.strictEqual(two.kind, 'notice');
  assert.strictEqual(two.rows[0].before, '- 일반수용비 10원\n- 재료비 10원');
});

test('0원이던 세목에 새로 편성하면 세목 신설, 운영비 20% 이상 늘면 a5 도 제안', () => {
  const d = L.fromSource(source([
    B('personnel', '보수', '인건비', 100, 70), B('rent', '임차료', '운영비', 0, 30),
  ]));
  assert.deepStrictEqual(d.picks, ['a4']);
  assert.strictEqual(d.rows[0].title, '비목 간 변경 및 세목 신설');
  assert.match(d.rows[0].before, /\[세목 신설\]\n- 임차료 0원/);
  const up = L.suggestPicks(source([
    B('personnel', '보수', '인건비', 100, 70), B('supplies', '일반수용비', '운영비', 100, 130),
  ]));
  assert.deepStrictEqual(up, ['a4', 'a5']);
});

test('참여인력 · 사업계획 구분은 통보사항 줄로', () => {
  const d = L.fromSource(source([], {
    people: { on: true, before: '2명', after: '3명', reason: '채용' },
    biz: { on: true, before: '시제품 1종', after: '시제품 2종', reason: '확대' },
    etc: { on: true, label: '사업기간', before: '12월', after: '1월', reason: '지연' },
  }));
  assert.strictEqual(d.kind, 'notice'); // 승인사항이 없으니 통보 공문으로
  assert.deepStrictEqual(d.picks, ['n3', 'n4']);
  assert.strictEqual(d.rows[0].after, '3명');
  assert.strictEqual(d.rows[1].before, '[사업화 방안]\n시제품 1종\n[사업기간]\n12월');
});

test('편성내역 표 없이 승인된 변경신청 — 신청서의 사업비 변경 전 · 후 · 사유 글을 그대로 옮긴다', () => {
  const src = {
    items: { budget: { on: true, before: '- 인건비 128,566,667원\n- 운영비 19,673,333원',
      after: '- 인건비 128,630,000원\n- 운영비 19,610,000원', reason: '인력 조정' } },
    org: { corp: '주식회사 도슨트프로' }, applicant: '김도슨', budget: null,
  };
  const d = L.fromSource(src);
  assert.deepStrictEqual(d.picks, ['a4']);
  assert.strictEqual(d.rows[0].before, '- 인건비 128,566,667원\n- 운영비 19,673,333원');
  assert.strictEqual(d.rows[0].after, '- 인건비 128,630,000원\n- 운영비 19,610,000원');
  assert.strictEqual(d.rows[0].reason, '인력 조정');
  // 기업이 다른 사업비 신청사항으로 바꿔 골라도 같은 글이 들어간다
  assert.strictEqual(L.rowFor('n2', src).after, '- 인건비 128,630,000원\n- 운영비 19,610,000원');
});

test('변경신청 없이 시작하면 빈 공문', () => {
  const d = L.fromSource(null);
  assert.deepStrictEqual(d.picks, []);
  assert.deepStrictEqual(d.seal, L.SEAL);
});

// 2026-11-19 사무국: 승인사항 · 통보사항을 한 화면에서 함께 골라 공문 한 건에 담는다.
// 신청 구분은 "승인 / 통보" 로 적고, 사무국 회신(승인) 공문은 승인사항만 다룬다 (통보사항은 회신 없음).
test('승인 · 통보를 함께 고르면 공문 한 건에 둘 다 담는다', () => {
  const mixed = L.fromSource(source(EXAMPLE, {
    budget: { on: true, reason: 'r' }, people: { on: true, before: '2명', after: '1명', reason: '퇴사' },
  }));
  assert.deepStrictEqual(mixed.picks, ['a4', 'a7', 'n3']);
  assert.deepStrictEqual(mixed.rows.map((r) => r.key), ['a4', 'a7', 'n3']);
  assert.strictEqual(mixed.rows[2].after, '1명');
  assert.deepStrictEqual(L.kinds(mixed), ['approval', 'notice']);
  assert.strictEqual(L.kindText(L.kinds(mixed)), '승인 / 통보');
  // 예전 저장본처럼 구분을 통보로 적어 두었어도 고른 승인사항을 버리지 않는다
  const old = L.normalize({ kind: 'notice', picks: ['a4', 'n3'] });
  assert.deepStrictEqual(old.picks, ['a4', 'n3']);
  assert.strictEqual(old.kind, 'approval', '승인사항이 하나라도 있으면 승인이 필요한 공문');
  // 구분은 고른 것으로 정한다 — 통보사항뿐이면 통보, 아무것도 안 골랐으면 승인(기본)
  assert.strictEqual(L.normalize({ picks: ['n2'] }).kind, 'notice');
  assert.strictEqual(L.normalize({}).kind, 'approval');
  assert.deepStrictEqual(L.kinds({ picks: ['n2', 'n3'] }), ['notice']);
  assert.deepStrictEqual(L.kinds({}), ['approval']);
});

test('회신 공문은 승인사항이 있을 때만 — 통보사항만 낸 공문은 회신 없이 확인으로 끝난다', () => {
  assert.strictEqual(L.needsReply({ picks: ['a4', 'n3'] }), true);
  assert.strictEqual(L.needsReply({ picks: ['a4'] }), true);
  assert.strictEqual(L.needsReply({ picks: ['n3'] }), false);
  // 상태 글자 — 통보사항만 낸 공문은 '승인' 이 아니라 '확인'
  assert.strictEqual(L.statusText('approved', { picks: ['n3'] }), '확인');
  assert.strictEqual(L.statusText('approved', { picks: ['a4', 'n3'] }), '승인');
  assert.strictEqual(L.statusText('submitted', { picks: ['n3'] }), '검토 중');
});

test('승인 · 통보를 함께 낸 공문의 회신은 승인사항 줄만 담는다', () => {
  const body = {
    picks: ['a4', 'n3'],
    rows: [{ key: 'a4', title: '비목 간 변경' }, { key: 'n3', title: '참여인력 변경' }],
    appliedOn: '2026-11-19',
  };
  const r = L.replyDefaults(body);
  assert.strictEqual(r.kind, '승인사항');
  assert.strictEqual(r.content, '비목 간 변경');
  assert.match(r.subject, /승인 안내/);
});

// 사무국 예시(KTP 협약 변경 신청 공문 예시 (기업) (1).hwp, 2026-11-19) — 승인 · 통보를 섞으면
// [신청 구분 : 승인 · 신청사항 · 세부 신청 내용 표] 다음에 [신청 구분 : 통보 · 통보사항 · 표] 가 따로 온다.
// 표 번호는 블록마다 1 부터.
test('승인 · 통보를 함께 낸 공문 종이 — 구분마다 블록을 나누고 번호를 1 부터 다시', () => {
  const body = {
    picks: ['a4', 'a7', 'n2', 'n3'],
    rows: [
      { key: 'a4', title: '비목 간 변경' }, { key: 'a7', title: '인건비 세목 간 변경' },
      { key: 'n2', title: '세목 간 변경' }, { key: 'n3', title: '참여인력 변경' },
    ],
  };
  const h = L.letterHtml(body);
  const ap = h.indexOf('신 청 구 분 :</b> 승인<');
  const no = h.indexOf('신 청 구 분 :</b> 통보<');
  assert.ok(ap > 0 && no > ap, '승인 블록 다음에 통보 블록');
  const a = h.slice(ap, no);
  const n = h.slice(no);
  assert.match(a, /신 청 사 항/);
  assert.match(a, /1\. 비목 간 변경/);
  assert.match(a, /2\. 인건비 세목 간 변경/);
  assert.doesNotMatch(a, /참여인력/);
  assert.match(n, /통 보 사 항/);
  assert.match(n, /1\. 세목 간 변경/);
  assert.match(n, /2\. 참여인력 변경/);
  assert.strictEqual((h.match(/class="olp-table"/g) || []).length, 2, '표도 두 개');
  // 한 구분만 낸 공문은 지금처럼 한 블록
  const one = L.letterHtml({ picks: ['a4'], rows: [{ key: 'a4', title: '비목 간 변경' }] });
  assert.strictEqual((one.match(/class="olp-table"/g) || []).length, 1);
  assert.match(one, /신 청 구 분 :<\/b> 승인</);
});

test('normalize — 모르는 신청사항은 버리고, 안내표 순서로 줄을 맞추고, 직인 자리는 범위 안으로', () => {
  const d = L.normalize({
    kind: 'notice',
    picks: ['n3', 'zz', 'n1'],
    rows: [{ key: 'n3', title: '', before: ' 2명 ' }, { key: 'zz', before: 'x' }],
    seal: { x: 999, y: -999, w: 'abc' }, appliedOn: '2026/11/13',
  });
  assert.deepStrictEqual(d.picks, ['n1', 'n3']);
  assert.deepStrictEqual(d.rows.map((r) => r.key), ['n1', 'n3']);
  assert.strictEqual(d.rows[1].title, '참여인력 변경'); // 비우면 기본 이름
  assert.strictEqual(d.rows[1].before, '2명');
  assert.deepStrictEqual(d.seal, { x: 100, y: -200, w: L.SEAL.w });
  assert.strictEqual(d.appliedOn, '');
});

test('submitError — 빠진 칸을 순서대로 알려주고, 직인까지 있어야 낼 수 있다', () => {
  const ok = {
    picks: ['a4'], rows: [{ key: 'a4', before: 'a', after: 'b', reason: 'c' }],
    appliedOn: '2026-11-13', corp: '주식회사 그린셀',
    footer: { address: '서울', phone: '02-000-0000', email: 'a@b.c', submitter: '박민준' },
  };
  assert.strictEqual(L.submitError({}), '신청사항을 하나 이상 골라주세요.');
  assert.match(L.submitError({ ...ok, rows: [{ key: 'a4', before: 'a' }] }), /변경 후/);
  assert.match(L.submitError({ ...ok, appliedOn: '' }), /신청 날짜/);
  assert.match(L.submitError(ok), /직인/);
  assert.strictEqual(L.submitError(ok, { hasSeal: true }), null);
});

test('직인 이미지 — PNG/JPEG data URL, 400KB 까지만', () => {
  assert.ok(L.sealOk('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(!L.sealOk('data:image/svg+xml;base64,PHN2Zz4='));
  assert.ok(!L.sealOk('javascript:alert(1)'));
  assert.ok(!L.sealOk('data:image/png;base64,' + 'A'.repeat(L.SEAL_MAX_BYTES)));
});

test('회신 공문 — 승인사항이면 승인 안내, 통보만이면 통보 확인 안내', () => {
  const a = L.replyDefaults({ picks: ['a4', 'a7'], rows: [{ key: 'a4' }, { key: 'a7' }], appliedOn: '2026-11-13' });
  assert.strictEqual(a.subject, '2026년 K-테크 파이오니어즈 협약 변경 승인 안내');
  assert.strictEqual(a.kind, '승인사항');
  assert.strictEqual(a.content, '비목 간 변경 및 인건비 세목 간 변경');
  const n = L.replyDefaults({ picks: ['n3'], rows: [{ key: 'n3' }] }, { year: 2026 });
  assert.match(n.subject, /통보 확인 안내/);
  assert.strictEqual(n.kind, '통보사항');
  // 사무국이 고친 칸만 바뀐다
  const f = L.replyFilled({ content: '직접 적은 내용', date: '2026-11-20' }, { picks: ['a4'] }, { year: 2026 });
  assert.strictEqual(f.content, '직접 적은 내용');
  assert.strictEqual(f.kind, '승인사항');
});

test('종이 렌더 — 기업 공문은 수신 사무국 · 표 한 줄 · 직인, 회신은 수신 기업 · 관련 문서', () => {
  const body = {
    picks: ['a4'], rows: [{ key: 'a4', title: '비목 간 변경', before: '- 인건비 <1>', after: 'b', reason: 'c' }],
    appliedOn: '2026-11-13', corp: '주식회사 그린셀', docNo: 'GC-12',
  };
  const h = L.letterHtml(body, { sealUrl: 'data:image/png;base64,AA==', edit: true });
  assert.match(h, /수&nbsp;&nbsp;신<\/th><td>㈜멋쟁이사자처럼/);
  assert.match(h, /신 청 구 분 :<\/b> 승인</);
  assert.match(h, /2026년 K-테크 파이오니어즈 협약 변경 신청/);
  assert.match(h, /1\. 비목 간 변경/);
  assert.match(h, /- 인건비 &lt;1&gt;/); // 적은 글은 이스케이프
  assert.match(h, /data-olseal/);
  assert.match(h, /2026년 11월 13일/);
  const r = L.replyHtml({ date: '2026-11-20', docNo: 'LL-OF-2026-11-01' }, body, { logo: '/assets/letter-logo.jpg' });
  assert.match(r, /수&nbsp;&nbsp;신<\/th><td>주식회사 그린셀/);
  assert.match(r, /\(GC-12, 2026년 11월 13일\)/);
  assert.match(r, /가\. 신청 구분 : 승인사항/);
  assert.match(r, /시행 LL-OF-2026-11-01/);
  assert.doesNotMatch(r, /data-olseal/); // 사무국 직인은 화면에 없다
});

test('리뷰 반영 — 총사업비가 바뀌면 a6 제안, 통보 회신은 확인 · 승인 문구 없이, 직인은 파일 서명까지', () => {
  assert.ok(L.suggestPicks(source([B('personnel', '보수', '인건비', 100, 50)])).includes('a6'));
  assert.ok(!L.suggestPicks(source(EXAMPLE)).includes('a6'), '예시 공문은 비목끼리 옮겨 총액이 같다');
  const same = [B('supplies', '일반수용비', '운영비', 10, 5), B('materials', '재료비', '운영비', 10, 15)];
  assert.ok(!L.suggestPicks(source(same)).includes('a6'), '합계가 같으면 a6 아님');
  const n = L.replyDefaults({ kind: 'notice', picks: ['n3'] }, { year: 2026 });
  assert.doesNotMatch(n.coop, /승인/);
  // 제목을 '승인' 으로 고쳐도 통보 공문은 '확인 내용'
  const r = L.replyHtml({ subject: '아무 제목' }, { kind: 'notice', picks: ['n3'] }, { year: 2026 });
  assert.match(r, /나\. 확인 내용/);
  assert.ok(!L.sealOk('data:image/png;base64,AAAA'), 'PNG 서명이 아니면 거절');
  assert.ok(L.sealOk('data:image/jpeg;base64,/9j/4AAQ'));
});

test('공식 양식으로 쓴 변경신청서 — 공문이 구분 · 신청사항 · 줄을 그대로 옮긴다', () => {
  const row = { key: 'n2', title: '세목 간 변경', before: '- 일반수용비 30,000,000원', after: '- 일반수용비 15,000,000원', reason: '- 조정' };
  const d = L.fromSource({ official: { kind: 'notice', picks: ['n2'], rows: [row] }, org: { corp: '주식회사 가' }, applicant: '김가', budget: null });
  assert.strictEqual(d.kind, 'notice');
  assert.deepStrictEqual(d.picks, ['n2']);
  assert.strictEqual(d.rows[0].after, row.after);
  assert.strictEqual(d.corp, '주식회사 가');
  assert.strictEqual(d.footer.submitter, '김가');
});

test('신청사항마다 작성 예시가 있다', () => {
  for (const k of L.KEYS) {
    const ex = L.exampleOf(k);
    assert.ok(ex.before && ex.after && ex.reason, k);
  }
});

// PDF 레이아웃 — 날짜 · 사명 · 구분선 · 꼬리말은 본문 길이와 상관없이 마지막 장 맨 아래 (사무국 요청 2026-11-25)
test('PDF 꼬리 — 기업 · 회신 공문 모두 날짜 · 사명 · 꼬리말을 한 덩어리(olp-end)로 묶는다', () => {
  const body = { picks: ['a4'], rows: [{ key: 'a4', title: '비목 간 변경' }], appliedOn: '2026-11-13', corp: '주식회사 그린셀' };
  const pick = (h) => {
    const i = h.indexOf('<div class="olp-end">');
    assert.ok(i > 0, 'olp-end 가 있어야 한다');
    return h.slice(i);
  };
  for (const h of [L.letterHtml(body), L.replyHtml({ date: '2026-11-20' }, body)]) {
    const end = pick(h);
    assert.match(end, /class="olp-date"/);
    assert.match(end, /class="olp-sign"/);
    assert.match(end, /class="olp-foot"/);
    assert.doesNotMatch(h.slice(0, h.indexOf('<div class="olp-end">')), /olp-date|olp-foot/);
  }
});

test('PDF 장 나누기 — 넘치면 다음 장, 표는 장마다 머리줄, 꼬리는 본문 마지막 조각과 함께', () => {
  const P = { page: 100, first: 20, end: 30 };
  // 한 장에 다 들어가면 한 장 (20 + 40 + 30 = 90)
  assert.deepStrictEqual(L.paginate([{ h: 20 }, { h: 20 }], P), [[0, 1]]);
  // 본문은 들어가도 꼬리가 넘치면 꼬리만 빈 장에 두지 않고 본문 마지막 조각을 데려간다 (20 + 60 + 30 > 100)
  assert.deepStrictEqual(L.paginate([{ h: 30 }, { h: 30 }], P), [[0], [1]]);
  // 데려가는 조각 앞의 소제목(keep)도 같이 넘긴다
  assert.deepStrictEqual(L.paginate([{ h: 30 }, { h: 10, keep: true }, { h: 30, t: 0, th: 10 }], P), [[0], [1, 2]]);
  // 표 줄 — 첫 장 첫 줄만 머리줄(th 10)을 세고, 넘어간 장의 첫 줄은 머리줄을 다시 센다
  const rows = [{ h: 30, t: 0, th: 10 }, { h: 30, t: 0, th: 10 }, { h: 30, t: 0, th: 10 }];
  // 20 + (10+30) + 30 = 90, 셋째 줄은 120 > 100 → 둘째 장: (10+30) + 꼬리 30 = 70
  assert.deepStrictEqual(L.paginate(rows, P), [[0, 1], [2]]);
  // 소제목(keep)은 다음 조각과 같은 장으로 — 20 + 50 + 10(소제목) 은 들어가도 다음 표 줄(10+30)이 안 들어가면 같이 넘긴다
  assert.deepStrictEqual(L.paginate([{ h: 50 }, { h: 10, keep: true }, { h: 30, t: 0, th: 10 }], P), [[0], [1, 2]]);
  // 한 장보다 큰 조각도 빈 장에는 그대로 놓고(장을 끝없이 늘리지 않는다) 꼬리는 다음 장
  assert.deepStrictEqual(L.paginate([{ h: 500 }], P), [[0], []]);
});
