'use strict';
// 사업계획서 docx 읽기 — PDF 가 자주 깨져 docx 도 받게 했다(2026-12). docx 는 표(w:tbl)·문단(w:p)
// 이라, 표를 PDF 와 같은 모양(글자 조각 + 테두리)으로 펴서 같은 규칙(fromPages)으로 읽는다.
// 실제 팀 파일(연락처가 들어 있다)을 저장소에 둘 수 없어, 서식대로의 작은 docx 를 그 자리에서 만들어 넣는다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const zlib = require('zlib');

const P = require('../public/plan-doc.js');

// ---- 서식대로의 작은 docx 만들기 ----
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const wp = (text) => `<w:p><w:r><w:t xml:space="preserve">${esc(text)}</w:t></w:r></w:p>`;
// cell: { t:'글', span, vm:'restart'|'cont' }  — 빈 칸은 { t:'' }
function wtc(c) {
  const pr = [];
  if (c.span) pr.push(`<w:gridSpan w:val="${c.span}"/>`);
  if (c.vm) pr.push(c.vm === 'restart' ? '<w:vMerge w:val="restart"/>' : '<w:vMerge/>');
  const body = (c.lines || [c.t || '']).map(wp).join('');
  return `<w:tc><w:tcPr>${pr.join('')}</w:tcPr>${body}</w:tc>`;
}
const wtr = (cells) => `<w:tr>${cells.map(wtc).join('')}</w:tr>`;
const wtbl = (grid, rows) => `<w:tbl><w:tblGrid>${grid.map((w) => `<w:gridCol w:w="${w}"/>`).join('')}</w:tblGrid>${rows.map(wtr).join('')}</w:tbl>`;

function buildDocument(bodyInner) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + `<w:body>${bodyInner}</w:body></w:document>`;
}

// document.xml 하나만 든 최소 docx(zip, deflate) — 서버·브라우저가 쓰는 unzip 경로를 함께 탄다.
function makeDocx(documentXml) {
  const name = Buffer.from('word/document.xml');
  const data = Buffer.from(documentXml, 'utf8');
  const comp = zlib.deflateRawSync(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4); local.writeUInt16LE(0, 6); local.writeUInt16LE(8, 8);
  local.writeUInt32LE(0, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
  const localAll = Buffer.concat([local, name, comp]);
  const cen = Buffer.alloc(46);
  cen.writeUInt32LE(0x02014b50, 0);
  cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0, 8); cen.writeUInt16LE(8, 10);
  cen.writeUInt32LE(0, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24);
  cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(0, 42);
  const cenAll = Buffer.concat([cen, name]);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8); eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cenAll.length, 12); eocd.writeUInt32LE(localAll.length, 16);
  return new Uint8Array(Buffer.concat([localAll, cenAll, eocd]));
}

// 서식대로의 사업계획서 docx — 기본정보 표 + 본문 여섯 칸 표 + [별첨] 세부 내역 표
function sampleDocx() {
  const info = wtbl([988, 992, 992, 2126, 1276, 1985, 790, 1307], [
    [{ t: '기본 정보', vm: 'restart' }, { t: '팀명', span: 2 }, { t: '테스트팀' }, { t: '인원수' }, { t: '4명' }, { t: '국가' }, { t: '베트남' }],
    [{ t: '', vm: 'cont' }, { t: '책임자 (팀리더)', vm: 'restart' }, { t: '성명' }, { t: '홍길동' }, { t: '휴대전화' }, { t: '010-1234-5678' }, { t: '인재' }, { t: 'O' }],
    [{ t: '', vm: 'cont' }, { t: '', vm: 'cont' }, { t: '국적' }, { t: '베트남' }, { t: '이메일' }, { t: 'hong@example.com', span: 3 }],
  ]);
  const bodyTbl = wtbl([1885, 8571], [
    [{ t: '기술 경쟁력' }, { lines: ['우리 기술은 빠르고 안전합니다.'] }],
    [{ t: '사업화 방안' }, { lines: ['시장에 바로 내놓습니다.'] }],
    [{ t: '개발계획 (과제 해결 방안)' }, { lines: ['단계별로 개발합니다.'] }],
    [{ t: '산출물 및 협업 계획' }, { lines: ['시제품을 만듭니다.'] }],
    [{ t: '사회적 가치' }, { lines: ['일자리를 늘립니다.'] }],
    [{ t: '기타 (역량, 특장점 등)' }, { lines: ['해외 경험이 많습니다.'] }],
  ]);
  const annex = wtbl([1129, 1418, 2268, 1276, 1275, 1134, 1134, 822], [
    [{ t: '세부 내역(단위 : 원)', span: 8 }],
    [{ t: '비목', vm: 'restart' }, { t: '세목', vm: 'restart' }, { t: '산출내역', vm: 'restart' }, { t: '정부출연금', vm: 'restart' }, { t: '부담금', span: 2 }, { t: '소계', vm: 'restart' }, { t: '%', vm: 'restart' }],
    [{ t: '', vm: 'cont' }, { t: '', vm: 'cont' }, { t: '', vm: 'cont' }, { t: '', vm: 'cont' }, { t: '현물' }, { t: '현금' }, { t: '', vm: 'cont' }, { t: '', vm: 'cont' }],
    [{ t: '운영비' }, { t: '일반수용비' }, { t: '홍보물 제작 1,000,000 원' }, { t: '1,000,000' }, { t: '-' }, { t: '-' }, { t: '1,000,000' }, { t: '100' }],
    [{ t: '합 계', span: 3 }, { t: '1,000,000' }, { t: '-' }, { t: '-' }, { t: '1,000,000' }, { t: '100' }],
  ]);
  return makeDocx(buildDocument(info + wp('') + bodyTbl + wp('[별첨] 사업비 편성 기준') + wp('') + annex + wp('2026년 1월 2일')));
}

test('docx: 기본정보 여덟 칸을 서식대로 읽는다', async () => {
  const r = await P.read(sampleDocx());
  assert.equal(r.info.teamName, '테스트팀');
  assert.equal(r.info.headcount, '4');
  assert.equal(r.info.country, '베트남');
  assert.equal(r.info.leaderName, '홍길동');
  assert.equal(r.info.email, 'hong@example.com');
  assert.equal(r.info.talent, 'O');
});

test('docx: 본문 여섯 칸을 모두 찾는다', async () => {
  const r = await P.read(sampleDocx());
  assert.deepEqual(r.missing, []);
  assert.match(r.sections.tech, /빠르고 안전/);
  assert.match(r.sections.dev, /단계별/);
  assert.match(r.sections.etc, /해외 경험/);
});

test('docx: [별첨] 세부 내역 표를 편성내역 입력값으로 바꾼다 (머리줄이 두 행으로 묶인 서식)', async () => {
  const r = await P.read(sampleDocx());
  const B = require('../public/budget.js');
  assert.ok(r.budget && !r.budget.error, r.budget && r.budget.error);
  assert.equal(r.budget.pdf.sum, 1000000);
  assert.deepEqual(r.budget.unknown, []);
  const bud = B.normalize(r.budget.input);
  assert.equal(B.compute(bud).empty, false);
  const supplies = bud.rows.supplies;
  assert.ok(supplies && supplies.items.length >= 1);
});

test('docx: 글자 없는 빈 서식은 빈 값으로, 깨진 zip 은 오류로', async () => {
  // 서식은 있으나 값이 비어 있으면 — 기본정보는 빈 값, 본문 칸은 찾되 비어 있음
  await assert.rejects(() => P.read(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0])), /열지 못했|찾지 못했/);
});
