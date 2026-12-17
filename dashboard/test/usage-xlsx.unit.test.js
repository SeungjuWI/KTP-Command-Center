'use strict';
// 사업비 사용내역서(lib/usageXlsx) — 편성내역 시트 뒤에 사용내역·목별 탭이 붙는지,
// 편성액이 1번 시트를 수식으로 끌어오는지, 실 사용액 칸이 비어 있는 양식인지 본다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');

const usage = require('../lib/usageXlsx.js');
const zip = require('../lib/zip.js');

const TEAM = { id: 1, name: 'aix', year: 2026 };

const plan = () => ({
  leader: '이민기',
  writtenAt: '2026-09-11',
  rows: {
    personnel: { items: [
      { name: '이민기', role: '대표', price: 7901790, qty: 5, rate: 100, inkind: 21000000, cash: 2333300 },
      { name: '민경준', role: '정직원', price: 7965690, qty: 5, rate: 100, inkind: 21000000, cash: 2333400 },
    ] },
    supplies: { items: [
      { name: '세미나 등록비', price: 200000, qty: 3, rate: 1 },
      { name: '회계/법무사 수수료', price: 2000000 },
    ] },
    travel: { items: [{ name: '국내여비', price: 650000, qty: 2, rate: 2 }] },
    asset: { items: [{ name: 'MacMINI', price: 3000000, qty: 2 }] },
  },
});

function open(buf) {
  const files = zip.read(buf);
  const get = (n) => {
    const f = files.find((x) => x.name === n);
    return f ? f.data.toString('utf8') : null;
  };
  const wb = get('xl/workbook.xml');
  const names = [...wb.matchAll(/<sheet [^>]*name="([^"]+)"/g)].map((m) => m[1]);
  const rels = get('xl/_rels/workbook.xml.rels');
  // 탭 이름 → 시트 XML
  const sheet = (name) => {
    const rid = new RegExp(`name="${name}"[^>]*r:id="(rId\\d+)"`).exec(wb)[1];
    const target = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)[1];
    return get('xl/' + target);
  };
  return { names, sheet, get };
}

test('탭은 편성내역 · 사용내역 · 인건비 · 운영비 · 여비 · 업무추진비 · 유형자산 차례다', () => {
  const x = open(usage.build(TEAM, plan()));
  assert.deepStrictEqual(x.names,
    ['사업비 편성내역', '사업비 사용내역', '인건비', '운영비', '여비', '업무추진비', '유형자산']);
  // 붙인 시트가 Content_Types 에도 등록돼야 엑셀이 연다
  const types = x.get('[Content_Types].xml');
  for (let i = 2; i <= 7; i++) assert.ok(types.includes(`/xl/worksheets/sheet${i}.xml`), `sheet${i} 등록`);
});

test('사용내역: 편성액은 1번 시트의 K·L·M 을 수식으로 끌어온다', () => {
  const s = open(usage.build(TEAM, plan())).sheet('사업비 사용내역');
  // 인건비 첫 사람은 편성내역 17행
  assert.ok(s.includes("<f>'사업비 편성내역'!K17</f>"), '정부출연금 편성액');
  assert.ok(s.includes("<f>'사업비 편성내역'!L17</f>"), '현물 편성액');
  assert.ok(s.includes("<f>'사업비 편성내역'!M17</f>"), '현금 편성액');
  // 두 번째 사람은 18행 (항목 줄 수만큼 밀린다)
  assert.ok(s.includes("<f>'사업비 편성내역'!K18</f>"));
  // 이름·세목이 적혀 있다
  for (const t of ['이민기', '민경준', '보수', '일반수용비', '세미나 등록비', '국내여비', 'MacMINI']) {
    assert.ok(s.includes(`>${t}<`), `${t} 가 보여야 한다`);
  }
});

test('사용내역: 비어 있는 세목(공공요금·제세 등)은 줄을 만들지 않는다', () => {
  const s = open(usage.build(TEAM, plan())).sheet('사업비 사용내역');
  assert.ok(!s.includes('>공공요금·제세<'));
  assert.ok(!s.includes('>상용임금<'));
});

test('사용내역: 실 사용액은 목 탭의 블록 소계를 가리킨다', () => {
  const x = open(usage.build(TEAM, plan()));
  const s = x.sheet('사업비 사용내역');
  // 인건비 탭 첫 블록: 3행 제목 · 4행 머리글 · 5~9행 빈 줄 · 10행 소계 (원본 양식과 같은 자리)
  assert.ok(s.includes("<f>'인건비'!C10</f>"));
  assert.ok(s.includes("<f>'인건비'!D10</f>"));
  assert.ok(s.includes("<f>'인건비'!E10</f>"));
  // 두 번째 블록 소계는 19행
  assert.ok(s.includes("<f>'인건비'!C19</f>"));
  const p = x.sheet('인건비');
  assert.ok(p.includes('<c r="C10"') && p.includes('<f>SUM(C5:C9)</f>'));
});

test('인건비 탭: 사람마다 "■ 보수 - 이름 (정부출연금 편성액)" 블록, 집행 칸은 비어 있다', () => {
  const p = open(usage.build(TEAM, plan())).sheet('인건비');
  assert.ok(p.includes('aix 2026년도 사업비 - 인건비 실 사용내역'));
  // 제목은 편성내역의 K 칸을 TEXT 로 끌어오는 수식 + 미리보기용 계산값
  assert.ok(p.includes('TEXT(\'사업비 편성내역\'!K18,&quot;#,##0&quot;)'), '민경준은 편성내역 18행');
  assert.ok(p.includes('■ 보수 - 민경준   (정부출연금 편성액: 16,495,050원)'));
  // 집행일자·집행내용·금액 칸에는 값이 없다 (양식만)
  assert.doesNotMatch(p, /<c r="[A-E][5-9]"[^>]*><v>/);
  assert.ok(p.includes('인건비 합계'));
});

test('편성이 없는 목 탭은 안내 문구만 둔다', () => {
  const s = open(usage.build(TEAM, plan())).sheet('업무추진비');
  assert.ok(s.includes('업무추진비 항목이 없습니다'));
  assert.ok(!s.includes('업무추진비 합계'));
});

test('빈 계획서도 파일이 만들어진다', () => {
  const buf = usage.build(TEAM, {});
  assert.strictEqual(buf.slice(0, 2).toString(), 'PK');
  assert.ok(open(buf).sheet('사업비 사용내역').includes('아직 비어 있습니다'));
});

test('파일명에 팀 이름이 들어간다', () => {
  assert.strictEqual(usage.fileName(TEAM), '2026년도_aix_사업비 사용내역서.xlsx');
});
