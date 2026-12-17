'use strict';
// 사업비 사용내역서 — 사무국이 팀관리에서 팀별로 내려받는 엑셀.
//
// 탭 구성 (운영사무국 "2026년도_○○_사업비 사용내역서.xlsx" 와 같은 차례)
//   1. 사업비 편성내역   팀이 워크스페이스에 적은 계획서 그대로 (budgetXlsx 가 채운 시트)
//   2. 사업비 사용내역   목·세목·항목마다 편성액(정부출연금·현물·현금)과 실 사용액을 나란히
//   3~7. 인건비 · 운영비 · 여비 · 업무추진비 · 유형자산
//        항목마다 "■ 세목 - 항목 (정부출연금 편성액: …원)" 블록을 하나씩 두고,
//        집행일자·집행내용·금액 칸은 비워 둔다. 사무국이 실제 집행을 받아 적는 양식이다.
//
// 편성액은 값을 박지 않고 1번 시트의 칸을 수식으로 끌어온다('사업비 편성내역'!K17 …).
// 그래서 1번 시트를 고치면 2번 시트와 블록 제목의 편성액이 같이 따라간다.
// 실 사용액은 각 목 탭의 블록 소계를 끌어오므로, 목 탭에 적는 순간 2번 시트가 채워진다.
//
// 1번 시트는 원본 서식을 열어 칸만 갈아끼우지만, 나머지 탭은 원본에 없던 것이라
// 여기서 XML 을 새로 쓴다. 스타일도 서식 파일의 styles.xml 뒤에 몇 개 덧붙여 쓴다.

const zip = require('./zip');
const budgetXlsx = require('./budgetXlsx');
const budgetSheet = require('../public/budget');

const PLAN = budgetXlsx.SHEET_NAME; // '사업비 편성내역'
const SUMMARY = '사업비 사용내역';
// 목 탭 — 차례가 곧 탭 순서다
const GROUP_TABS = ['인건비', '운영비', '여비', '업무추진비', '유형자산'];
// 블록 하나에 비워 두는 집행 줄 수 (원본 양식과 같게 5줄)
const BLANK_LINES = 5;

const xml = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
const won = (n) => Math.round(Number(n) || 0).toLocaleString('en-US');
const ref = (sheet, cell) => `'${sheet}'!${cell}`;

// 항목이 실제로 적힌 줄인지 — 저장할 때 거르는 기준(budget.js trim)과 같게
const filled = (it) => !!(it && (it.name || it.role || it.price || it.inkind || it.cash));

// 블록 제목·사용내역 표에 쓰는 항목 이름. 인건비는 성명, 미정이면 직책으로.
function itemLabel(r, it) {
  if (r.personnel) return it.name || it.role || '(미정)';
  return it.name || '(항목명 미입력)';
}

// ---- 스타일 — 서식의 styles.xml 끝에 덧붙이고, 붙은 자리(번호)를 돌려준다 ----
function addStyles(styles) {
  const push = (tag, items) => {
    let base = 0;
    styles = styles.replace(new RegExp(`<${tag} count="(\\d+)">([\\s\\S]*?)</${tag}>`), (m, n, inner) => {
      base = Number(n);
      return `<${tag} count="${base + items.length}">${inner}${items.join('')}</${tag}>`;
    });
    return items.map((_, i) => base + i);
  };
  const font = (opt) => `<font>${opt.b ? '<b/>' : ''}<sz val="${opt.sz || 10}"/>`
    + `<color ${opt.color ? `rgb="${opt.color}"` : 'theme="1"'}/><name val="Malgun Gothic"/></font>`;
  const fill = (rgb) => `<fill><patternFill patternType="solid"><fgColor rgb="${rgb}"/>`
    + '<bgColor indexed="64"/></patternFill></fill>';
  const side = (k) => `<${k} style="thin"><color rgb="FF808080"/></${k}>`;

  const [fReg, fBold, fTitle, fWhite, fGray] = push('fonts', [
    font({}), font({ b: true }), font({ b: true, sz: 13 }),
    font({ b: true, color: 'FFFFFFFF' }), font({ color: 'FF7F7F7F' }),
  ]);
  const [flHead, flGroup, flSub, flTotal] = push('fills', [
    fill('FFF2F2F2'), fill('FFEDEDED'), fill('FFF7F7F7'), fill('FF3F3F3F'),
  ]);
  const [bThin] = push('borders', [
    `<border>${side('left')}${side('right')}${side('top')}${side('bottom')}<diagonal/></border>`,
  ]);

  const xf = (o) => `<xf numFmtId="${o.num || 0}" fontId="${o.font}" fillId="${o.fill || 0}" `
    + `borderId="${o.border || 0}" xfId="0" applyFont="1"`
    + `${o.fill ? ' applyFill="1"' : ''}${o.border ? ' applyBorder="1"' : ''}${o.num ? ' applyNumberFormat="1"' : ''}`
    + ` applyAlignment="1"><alignment horizontal="${o.h || 'general'}" vertical="center"`
    + `${o.wrap ? ' wrapText="1"' : ''}/></xf>`;
  const MONEY = 165; // 서식에 이미 있는 회계 형식 _-* #,##0_-…
  const DATE = 14;   // 엑셀 기본 날짜 형식
  const defs = {
    title: { font: fTitle, h: 'left' },
    block: { font: fBold, h: 'left' },
    note: { font: fGray, h: 'left' },
    head: { font: fBold, fill: flHead, border: bThin, h: 'center', wrap: true },
    group: { font: fBold, fill: flGroup, border: bThin, h: 'center', wrap: true },
    text: { font: fReg, border: bThin, h: 'center', wrap: true },
    left: { font: fReg, border: bThin, h: 'left', wrap: true },
    money: { font: fReg, border: bThin, num: MONEY },
    date: { font: fReg, border: bThin, h: 'center', num: DATE },
    subLabel: { font: fBold, fill: flSub, border: bThin, h: 'center' },
    subMoney: { font: fBold, fill: flSub, border: bThin, num: MONEY },
    subBlank: { font: fBold, fill: flSub, border: bThin },
    totLabel: { font: fWhite, fill: flTotal, border: bThin, h: 'center' },
    totMoney: { font: fWhite, fill: flTotal, border: bThin, num: MONEY },
    totBlank: { font: fWhite, fill: flTotal, border: bThin },
  };
  const names = Object.keys(defs);
  const ids = push('cellXfs', names.map((k) => xf(defs[k])));
  const S = {};
  names.forEach((k, i) => { S[k] = ids[i]; });
  return { styles, S };
}

// ---- 시트 한 장을 칸 단위로 모아 XML 로 쓴다 ----
function sheetWriter(S) {
  const rows = new Map(); // 행 번호 → { 열 → 셀 XML }
  const heights = new Map();
  const merges = [];
  const put = (cell, style, kind, value, cache) => {
    const [, col, n] = /^([A-Z]+)(\d+)$/.exec(cell);
    const r = Number(n);
    if (!rows.has(r)) rows.set(r, {});
    const s = S[style];
    let x;
    if (kind === 's') x = `<c r="${cell}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    else if (kind === 'n') x = `<c r="${cell}" s="${s}"><v>${Number(value) || 0}</v></c>`;
    else if (kind === 'f') {
      // 미리보기(슬랙·Finder)는 계산하지 않으므로 계산해 둔 값을 같이 적는다
      x = typeof cache === 'string'
        ? `<c r="${cell}" s="${s}" t="str"><f>${xml(value)}</f><v>${xml(cache)}</v></c>`
        : `<c r="${cell}" s="${s}"><f>${xml(value)}</f><v>${Number(cache) || 0}</v></c>`;
    } else x = `<c r="${cell}" s="${s}"/>`;
    rows.get(r)[col] = x;
  };
  // 병합 칸은 테두리가 끊기지 않게 범위 전체에 같은 스타일을 깔아 둔다
  const colNum = (c) => c.split('').reduce((a, ch) => a * 26 + ch.charCodeAt(0) - 64, 0);
  const colStr = (n) => { let s = ''; while (n) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); } return s; };
  const merge = (range, style) => {
    merges.push(range);
    const [a, b] = range.split(':');
    const [, c1, r1] = /^([A-Z]+)(\d+)$/.exec(a);
    const [, c2, r2] = /^([A-Z]+)(\d+)$/.exec(b);
    for (let r = Number(r1); r <= Number(r2); r++) {
      for (let c = colNum(c1); c <= colNum(c2); c++) {
        const cell = colStr(c) + r;
        if (!(rows.get(r) || {})[colStr(c)]) put(cell, style, 'b');
      }
    }
  };
  const height = (r, h) => heights.set(r, h);
  const toXml = (cols, lastCol) => {
    const nums = [...rows.keys()].sort((a, b) => a - b);
    const body = nums.map((r) => {
      const cells = rows.get(r);
      const order = Object.keys(cells).sort((a, b) => colNum(a) - colNum(b));
      const ht = heights.has(r) ? ` ht="${heights.get(r)}" customHeight="1"` : '';
      return `<row r="${r}"${ht}>${order.map((c) => cells[c]).join('')}</row>`;
    }).join('');
    const last = nums.length ? nums[nums.length - 1] : 1;
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
      + 'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
      + '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'
      + `<dimension ref="A1:${lastCol}${last}"/>`
      + '<sheetViews><sheetView showGridLines="0" workbookViewId="0"/></sheetViews>'
      + '<sheetFormatPr defaultRowHeight="18"/>'
      + `<cols>${cols.map(([c, w]) => `<col min="${colNum(c)}" max="${colNum(c)}" width="${w}" customWidth="1"/>`).join('')}</cols>`
      + `<sheetData>${body}</sheetData>`
      + (merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '')
      + '<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>'
      + '<pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="0"/>'
      + '</worksheet>';
  };
  return { put, merge, height, toXml };
}

// 실제로 적힌 항목을 목 → 세목 → 항목 차례로 펼친다.
// planRow 는 1번 시트에서 그 항목이 적힌 행 — 편성액을 끌어올 주소다.
function entriesOf(calc, span) {
  const out = [];
  for (const r of budgetSheet.ROWS) {
    const items = calc.rows[r.key].items;
    items.forEach((it, k) => {
      if (!filled(it)) return;
      out.push({ r, it, planRow: span[r.key].first + k });
    });
  }
  return out;
}

// ---- 3~7. 목 탭 — 항목마다 빈 집행 블록 ----
// 돌려주는 값: 항목마다 블록 소계가 몇 행인지 (2번 시트가 실 사용액을 끌어올 주소)
function groupSheet(S, team, year, group, entries) {
  const w = sheetWriter(S);
  const teamName = (team && team.name) || '';
  w.put('A1', 'title', 's', `${teamName} ${year}년도 사업비 - ${group} 실 사용내역`);
  w.merge('A1:G1', 'title');
  w.height(1, 24);

  const subRows = [];
  let row = 3;
  if (!entries.length) {
    w.put('A3', 'note', 's', `워크스페이스 사업비 편성내역에 ${group} 항목이 없습니다.`);
    w.merge('A3:G3', 'note');
  }
  for (const e of entries) {
    const label = itemLabel(e.r, e.it);
    const planGov = ref(PLAN, `K${e.planRow}`);
    // "■ 보수 - 민경준   (정부출연금 편성액: 16,495,050원)" — 편성액은 1번 시트를 따라간다
    w.put(`A${row}`, 'block', 'f',
      `"■ ${e.r.item} - ${label.replace(/"/g, '""')}   (정부출연금 편성액: "&TEXT(${planGov},"#,##0")&"원)"`,
      `■ ${e.r.item} - ${label}   (정부출연금 편성액: ${won(e.it.gov)}원)`);
    w.merge(`A${row}:G${row}`, 'block');
    row++;
    ['집행일자', '집행내용', '정부출연금', '기업부담금_현물', '기업부담금_현금', '합계', '비고']
      .forEach((h, i) => w.put(`${'ABCDEFG'[i]}${row}`, 'head', 's', h));
    row++;
    const first = row;
    for (let i = 0; i < BLANK_LINES; i++, row++) {
      w.put(`A${row}`, 'date', 'b');
      w.put(`B${row}`, 'left', 'b');
      for (const c of 'CDE') w.put(`${c}${row}`, 'money', 'b');
      w.put(`F${row}`, 'money', 'f', `IF(SUM(C${row}:E${row})=0,"",SUM(C${row}:E${row}))`, '');
      w.put(`G${row}`, 'left', 'b');
    }
    const last = row - 1;
    w.put(`A${row}`, 'subLabel', 's', '소계');
    w.merge(`A${row}:B${row}`, 'subLabel');
    for (const c of 'CDEF') w.put(`${c}${row}`, 'subMoney', 'f', `SUM(${c}${first}:${c}${last})`, 0);
    w.put(`G${row}`, 'subBlank', 'b');
    subRows.push(row);
    row += 2;
  }
  if (entries.length) {
    w.put(`A${row}`, 'totLabel', 's', `${group} 합계`);
    w.merge(`A${row}:B${row}`, 'totLabel');
    for (const c of 'CDEF') {
      w.put(`${c}${row}`, 'totMoney', 'f', subRows.map((r) => `${c}${r}`).join('+'), 0);
    }
    w.put(`G${row}`, 'totBlank', 'b');
  }
  const cols = [['A', 13], ['B', 34], ['C', 15], ['D', 15], ['E', 15], ['F', 15], ['G', 25]];
  return { xml: w.toXml(cols, 'G'), subRows };
}

// ---- 2. 사업비 사용내역 — 편성액과 실 사용액을 한 표에 ----
function summarySheet(S, team, year, entries, subRowOf) {
  const w = sheetWriter(S);
  const teamName = (team && team.name) || '';
  w.put('B1', 'title', 's', `${teamName} ${year}년도 사업비 사용내역 (편성액 · 실 사용액)`);
  w.merge('B1:J1', 'title');
  w.height(1, 24);
  w.put('B2', 'note', 's',
    '편성액은 [사업비 편성내역] 탭에서, 실 사용액은 목별 탭(인건비 · 운영비 …)의 소계에서 자동으로 채워집니다.');
  w.merge('B2:J2', 'note');

  // 머리글 두 줄 (원본 4~5행)
  w.put('B4', 'group', 's', '목'); w.merge('B4:B5', 'group');
  w.put('C4', 'group', 's', '세목'); w.merge('C4:C5', 'group');
  w.put('D4', 'group', 's', '항목'); w.merge('D4:D5', 'group');
  w.put('E4', 'head', 's', '편성액'); w.merge('E4:G4', 'head');
  w.put('H4', 'head', 's', '실 사용액'); w.merge('H4:J4', 'head');
  ['정부출연금', '기업부담금_현물', '기업부담금_현금'].forEach((h, i) => {
    w.put(`${'EFG'[i]}5`, 'head', 's', h);
    w.put(`${'HIJ'[i]}5`, 'head', 's', h);
  });
  w.height(5, 30);

  const FIRST = 6;
  let row = FIRST;
  // 목·세목 칸을 세로로 합칠 범위
  const groupSpan = [];
  const itemSpan = [];
  entries.forEach((e, i) => {
    const prev = entries[i - 1];
    if (!prev || prev.r.group !== e.r.group) groupSpan.push({ name: e.r.group, first: row, last: row });
    else groupSpan[groupSpan.length - 1].last = row;
    if (!prev || prev.r.key !== e.r.key) itemSpan.push({ name: e.r.item, first: row, last: row });
    else itemSpan[itemSpan.length - 1].last = row;

    w.put(`D${row}`, 'text', 's', itemLabel(e.r, e.it));
    // 편성액 — 1번 시트의 K(정부출연금) · L(현물) · M(현금)
    w.put(`E${row}`, 'money', 'f', ref(PLAN, `K${e.planRow}`), e.it.gov);
    w.put(`F${row}`, 'money', 'f', ref(PLAN, `L${e.planRow}`), e.it.inkind);
    w.put(`G${row}`, 'money', 'f', ref(PLAN, `M${e.planRow}`), e.it.cash);
    // 실 사용액 — 그 목 탭의 블록 소계 (아직 비어 있으니 0)
    const sub = subRowOf(e);
    w.put(`H${row}`, 'money', 'f', ref(e.r.group, `C${sub}`), 0);
    w.put(`I${row}`, 'money', 'f', ref(e.r.group, `D${sub}`), 0);
    w.put(`J${row}`, 'money', 'f', ref(e.r.group, `E${sub}`), 0);
    row++;
  });
  for (const g of groupSpan) {
    w.put(`B${g.first}`, 'text', 's', g.name);
    if (g.last > g.first) w.merge(`B${g.first}:B${g.last}`, 'text');
  }
  for (const it of itemSpan) {
    w.put(`C${it.first}`, 'text', 's', it.name);
    if (it.last > it.first) w.merge(`C${it.first}:C${it.last}`, 'text');
  }
  if (!entries.length) {
    w.put(`B${row}`, 'note', 's', '워크스페이스 사업비 편성내역이 아직 비어 있습니다.');
    w.merge(`B${row}:J${row}`, 'note');
    row++;
  }

  // 합계 줄
  const lastItem = row - 1;
  w.put(`B${row}`, 'totLabel', 's', '합계');
  w.merge(`B${row}:D${row}`, 'totLabel');
  const sums = { E: 'gov', F: 'inkind', G: 'cash' };
  for (const c of 'EFGHIJ') {
    const f = entries.length ? `SUM(${c}${FIRST}:${c}${lastItem})` : '0';
    const cache = sums[c] ? entries.reduce((a, e) => a + (e.it[sums[c]] || 0), 0) : 0;
    w.put(`${c}${row}`, 'totMoney', 'f', f, cache);
  }
  const cols = [['A', 1.7], ['B', 11], ['C', 14], ['D', 30],
    ['E', 15.7], ['F', 15.7], ['G', 15.7], ['H', 15.7], ['I', 15.7], ['J', 15.7]];
  return w.toXml(cols, 'J');
}

// 통합문서에 시트를 더한다 — workbook.xml · rels · [Content_Types].xml 세 곳에 등록
function appendSheets(files, sheets) {
  const get = (name) => files.find((f) => f.name === name);
  const wb = get('xl/workbook.xml');
  const rels = get('xl/_rels/workbook.xml.rels');
  const types = get('[Content_Types].xml');
  let wbX = wb.data.toString('utf8');
  let relX = rels.data.toString('utf8');
  let typX = types.data.toString('utf8');

  const usedIds = (relX.match(/Id="rId(\d+)"/g) || []).map((m) => Number(/\d+/.exec(m)[0]));
  let nextRel = Math.max(0, ...usedIds) + 1;
  const usedSheet = (wbX.match(/sheetId="(\d+)"/g) || []).map((m) => Number(/\d+/.exec(m)[0]));
  let nextSheet = Math.max(0, ...usedSheet) + 1;

  let sheetTags = '';
  for (const sh of sheets) {
    const n = nextSheet++;
    const rid = `rId${nextRel++}`;
    const part = `worksheets/sheet${n}.xml`;
    files.push({ name: `xl/${part}`, data: Buffer.from(sh.xml, 'utf8') });
    sheetTags += `<sheet state="visible" name="${xml(sh.name)}" sheetId="${n}" r:id="${rid}"/>`;
    relX = relX.replace('</Relationships>',
      `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${part}"/></Relationships>`);
    typX = typX.replace('</Types>',
      `<Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" PartName="/xl/${part}"/></Types>`);
  }
  wbX = wbX.replace('</sheets>', `${sheetTags}</sheets>`);
  wb.data = Buffer.from(wbX, 'utf8');
  rels.data = Buffer.from(relX, 'utf8');
  types.data = Buffer.from(typX, 'utf8');
}

// team: { name, year } · raw: 저장된 사업비 계획서 입력값
function build(team, raw) {
  const { files, span, calc } = budgetXlsx.render(team, raw);
  const year = Number(team && team.year) || new Date().getFullYear();

  const stylesFile = files.find((f) => f.name === 'xl/styles.xml');
  const { styles, S } = addStyles(stylesFile.data.toString('utf8'));
  stylesFile.data = Buffer.from(styles, 'utf8');

  const entries = entriesOf(calc, span);
  // 목 탭을 먼저 만들어야 블록 소계 행을 알 수 있다
  const subRow = new Map();
  const tabs = GROUP_TABS.map((group) => {
    const mine = entries.filter((e) => e.r.group === group);
    const g = groupSheet(S, team, year, group, mine);
    mine.forEach((e, i) => subRow.set(e, g.subRows[i]));
    return { name: group, xml: g.xml };
  });
  const summary = summarySheet(S, team, year, entries, (e) => subRow.get(e));

  appendSheets(files, [{ name: SUMMARY, xml: summary }, ...tabs]);
  return zip.write(files);
}

function fileName(team, year) {
  const y = Number(year || (team && team.year)) || new Date().getFullYear();
  const name = String((team && team.name) || '팀').replace(/[\\/:*?"<>|]/g, '').trim();
  return `${y}년도_${name}_사업비 사용내역서.xlsx`;
}

module.exports = { build, fileName, SUMMARY, GROUP_TABS };
