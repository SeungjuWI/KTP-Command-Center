'use strict';
// 팀이 적은 사업비 계획서를 원본 엑셀 서식(templates/budget-template.xlsx)에 채워 내려준다.
//
// 새 파일을 만들지 않고 원본을 열어 "입력칸만" 갈아끼운다. 그래서 표 모양·병합·테두리·글꼴이
// 그대로 살아 있는 채로 내려간다 — 받는 쪽에서 보면 사람이 손으로 채운 것과 같다.
// 서식은 scripts/build-budget-template.js 가 운영사무국 원본에서 뽑아 만든다.
//
// ---- 줄 수가 정해져 있지 않다 ----
// 세목마다 항목을 몇 줄이든 적을 수 있으므로, 서식의 세부 편성내역 11줄(17~27)을
// 실제 항목 수만큼 늘린 다음 그 아래(합계·한도점검·확약문·서명)를 통째로 밀어 둔다.
//
// 채우는 칸 (서식 셀 주소, 아래 표는 항목이 1줄씩일 때 = 원본 그대로)
//   A1  제목의 연도        A2  팀명 · 책임자 · 작성일     C15 표 머리글
//   C6  정부출연금 =K28    C7 현물 =L28   C8 현금 =M28   C9 소계 =C7+C8
//   17~27행  C 항목명 · D 직책 · E 단가 · F'원' · G 수량 · H 단위 · I 산정단위 · J 단위
//            K 정부출연금(=N-L-M) · L 현물 · M 현금 · N 소계(=E*G*I) · O 비율 · P 비고
//   28행     합계 =SUM(…)
//   32~41행  한도 자동점검 계산값(E) · 결과(O)  (38행 재료비는 scripts/add-materials-check-row.js 가 넣음)
//   44·46행  확약문 · 서명줄
//
// 열 때 전부 다시 계산(fullCalcOnLoad)하도록 서식에 켜 두었으므로 엑셀이 스스로 채운다.
// 다만 슬랙·메일 미리보기나 Finder 훑어보기는 계산하지 않고 캐시만 읽으므로,
// 우리가 센 값을 <v> 에 같이 적어 둔다.

const fs = require('fs');
const path = require('path');
const zip = require('./zip');
const budgetSheet = require('../public/budget');

const TEMPLATE = path.join(__dirname, '..', 'templates', 'budget-template.xlsx');
const SHEET = 'xl/worksheets/sheet1.xml';

// 서식에서 세부 편성내역이 시작하는 행과, 세목 하나에 한 줄씩 들어 있는 원래 줄 수
const FIRST_DETAIL_ROW = 17;
const TEMPLATE_DETAIL_ROWS = budgetSheet.ROWS.length; // 11 (17~27행)

// 합계 줄 아래 자리들 — 합계 줄에서 몇 줄 떨어져 있는지 (서식이 바뀌면 여기만 고친다)
const CHECK_OFFSET = 4;   // 합계 +4 = 한도점검 첫 줄
const PLEDGE_OFFSET = 16; // 합계 +16 = 확약문
const SIGN_OFFSET = 18;   // 합계 +18 = 서명줄

const xml = (s) =>
  String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// 셀 하나를 갈아끼운다. 원본의 스타일(s=…)은 그대로 두고 내용만 바꾼다.
//   kind: 'n' 숫자 | 's' 글자 | 'f' 수식 | 'b' 빈 칸
function setCell(sheet, ref, kind, value) {
  const re = new RegExp(`<c r="${ref}"([^>]*?)(?:/>|>[\\s\\S]*?</c>)`);
  const m = re.exec(sheet);
  // 원본에 없는 칸은 건드리지 않는다 (서식이 바뀌어도 파일이 깨지지 않게)
  if (!m) return sheet;
  // t 는 우리가 새로 정한다 — 원본이 공유문자열(t="s")이었어도 여기서는 인라인으로 쓴다
  const attrs = m[1].replace(/\s*t="[^"]*"/g, '');
  let body = '';
  let t = '';
  if (kind === 'b') body = '';
  else if (kind === 'n') body = `<v>${Number(value) || 0}</v>`;
  else if (kind === 'f') body = `<f>${xml(value)}</f>`;
  else { t = ' t="inlineStr"'; body = `<is><t xml:space="preserve">${xml(value)}</t></is>`; }
  return sheet.slice(0, m.index)
    + (body ? `<c r="${ref}"${attrs}${t}>${body}</c>` : `<c r="${ref}"${attrs}/>`)
    + sheet.slice(m.index + m[0].length);
}

// 수식이 들어 있는 칸의 "계산해둔 값" 만 바꾼다. 수식(<f>)은 건드리지 않는다.
function setFormulaCache(sheet, ref, value, isText) {
  const re = new RegExp(`<c r="${ref}"([^>]*?)>([\\s\\S]*?)</c>`);
  const m = re.exec(sheet);
  if (!m || !m[2].includes('<f')) return sheet;
  const v = isText ? `<v>${xml(value)}</v>` : `<v>${Number(value) || 0}</v>`;
  const inner = m[2].includes('<v>') ? m[2].replace(/<v>[\s\S]*?<\/v>/, v) : m[2] + v;
  // 글자를 캐시할 때는 t="str" 이어야 엑셀이 수식 결과로 읽는다
  const attrs = isText
    ? m[1].replace(/\s*t="[^"]*"/g, '') + ' t="str"'
    : m[1].replace(/\s*t="str"/g, '');
  return sheet.slice(0, m.index) + `<c r="${ref}"${attrs}>${inner}</c>`
    + sheet.slice(m.index + m[0].length);
}

// ---- 소수 수량·참여율 칸의 표시 형식 ----
// 서식의 수량(G)·산정단위(I) 칸은 정수 회계 형식(#,##0), 인건비 참여율 칸은 0% 라서
// 2.5개월이 "3", 참여율 62.5% 가 "63%" 로 보인다(값은 그대로인데 반올림돼 보임).
// 소수가 들어간 칸만, 그 칸의 원래 스타일을 본떠 적은 자리 수만큼 보이는 형식을 덧붙여 쓴다.
// 정수 칸은 원래 스타일 그대로 둔다 — 서식을 받는 쪽에서 보이는 모양이 바뀌지 않게.
function decimalPlaces(n) {
  const t = budgetSheet.qtyText(n);
  const dot = t.indexOf('.');
  return dot < 0 ? 0 : t.length - dot - 1;
}
function makeDecimalStyler(files) {
  const file = files.find((f) => f.name === 'xl/styles.xml');
  let st = file.data.toString('utf8');
  const xfs = [...(/<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(st)[1]).matchAll(/<xf\b[^>]*?(?:\/>|>[\s\S]*?<\/xf>)/g)]
    .map((m) => m[0]);
  let nextFmt = Math.max(163, ...[...st.matchAll(/numFmtId="(\d+)"/g)].map((m) => Number(m[1]))) + 1;
  let nextXf = xfs.length;
  const fmts = []; const newXfs = []; const memo = new Map(); const fmtIds = new Map();
  const styleFor = (base, places, pct) => {
    const key = `${base}|${places}|${pct}`;
    if (memo.has(key)) return memo.get(key);
    const z = '0'.repeat(places);
    const code = pct ? `0.${z}%` : `_-* #,##0.${z}_-;\\-* #,##0.${z}_-;_-* "-"_-;_-@_-`;
    // 같은 형식은 한 번만 등록한다 (스타일만 칸마다 다를 수 있다)
    if (!fmtIds.has(code)) {
      fmtIds.set(code, nextFmt);
      fmts.push(`<numFmt numFmtId="${nextFmt++}" formatCode="${xml(code)}"/>`);
    }
    const id = fmtIds.get(code);
    const src = xfs[base] || '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>';
    newXfs.push(src.replace(/numFmtId="\d+"/, `numFmtId="${id}"`)
      .replace(/<xf\b/, (m) => (/applyNumberFormat=/.test(src) ? m : `${m} applyNumberFormat="1"`))
      .replace(/applyNumberFormat="0"/, 'applyNumberFormat="1"'));
    memo.set(key, nextXf);
    return nextXf++;
  };
  return {
    // 칸 하나에 소수 형식을 입힌다 (정수면 그대로)
    apply(sheet, ref, value, pct) {
      const places = decimalPlaces(value);
      if (!places) return sheet;
      return sheet.replace(new RegExp(`<c r="${ref}"([^>]*?)(/?>)`), (m, attrs, end) => {
        const base = Number((/ s="(\d+)"/.exec(attrs) || [0, 0])[1]);
        const s2 = styleFor(base, places, pct);
        const a = / s="\d+"/.test(attrs) ? attrs.replace(/ s="\d+"/, ` s="${s2}"`) : `${attrs} s="${s2}"`;
        return `<c r="${ref}"${a}${end}`;
      });
    },
    save() {
      if (!newXfs.length) return;
      if (/<numFmts count="\d+">/.test(st)) {
        st = st.replace(/<numFmts count="(\d+)">([\s\S]*?)<\/numFmts>/, (m, n, inner) =>
          `<numFmts count="${Number(n) + fmts.length}">${inner}${fmts.join('')}</numFmts>`);
      } else {
        st = st.replace(/(<styleSheet\b[^>]*>)/, `$1<numFmts count="${fmts.length}">${fmts.join('')}</numFmts>`);
      }
      st = st.replace(/<cellXfs count="(\d+)">([\s\S]*?)<\/cellXfs>/, (m, n, inner) =>
        `<cellXfs count="${Number(n) + newXfs.length}">${inner}${newXfs.join('')}</cellXfs>`);
      file.data = Buffer.from(st, 'utf8');
    },
  };
}

// 2026-08-06 → "2026년 8월 6일" (원본 A2 의 "2026년 월 일" 자리에 맞춘다)
function koDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ''));
  if (!m) return '';
  return `${m[1]}년 ${Number(m[2])}월 ${Number(m[3])}일`;
}

// 행 하나를 통째로 집어낸다
const rowRe = (n) => new RegExp(`<row r="${n}"[^>]*?(?:/>|>[\\s\\S]*?</row>)`);

// 서식의 한 줄을 본떠 새 줄을 만든다.
// 공유 수식(t="shared")은 여기서 쓰지 않는다 — 줄마다 식을 직접 적는 편이,
// 줄 수가 달라지는 표에서 정의 줄과 따라 쓰는 줄이 어긋날 일이 없다.
function cloneRow(tpl, to) {
  return tpl
    .replace(/<row r="\d+"/, `<row r="${to}"`)
    .replace(/<c r="([A-P]+)\d+"/g, (m, col) => `<c r="${col}${to}"`)
    .replace(/<f[^>]*\/>|<f[^>]*>[\s\S]*?<\/f>/g, '');
}

// 한 세목의 항목 한 줄을 채운다.
//   r    세목 정의 (budget.js ROWS)
//   it   계산까지 끝난 항목 (없으면 빈 줄)
function fillItemRow(s, r, row, it, opts) {
  // A '목' · B '세목' 은 그 묶음의 첫 줄에만 남긴다 (나머지는 병합에 먹힌다)
  s = setCell(s, 'A' + row, opts.groupHead ? 's' : 'b', r.group);
  s = setCell(s, 'B' + row, opts.first ? 's' : 'b', r.item);
  if (!it) {
    // 한 줄도 적지 않은 세목 — 빈 서식처럼 두되, 단위는 그 세목의 기본값으로 보여준다
    for (const col of ['C', 'D', 'E', 'G', 'I', 'L', 'M']) s = setCell(s, col + row, 'b');
    s = setCell(s, 'H' + row, 's', r.personnel ? '개월' : (r.qtyUnit || '회'));
    s = setCell(s, 'J' + row, 's', r.personnel ? '%' : (r.rateUnit || '식'));
  } else {
    // 인건비는 성명(미정이면 비움) + 직책, 그 외는 항목명 한 칸
    s = setCell(s, 'C' + row, 's', it.name);
    s = setCell(s, 'D' + row, 's', r.personnel ? it.role : '-');
    s = setCell(s, 'E' + row, 'n', it.price);
    s = setCell(s, 'G' + row, 'n', it.qty);
    s = setCell(s, 'H' + row, 's', it.qtyUnit);
    // 인건비 참여율 칸은 서식이 백분율(0%)이라 비율로 넣는다 — 100 을 넣으면 10000% 로 보인다
    // 비율로 바꿀 때 생기는 부동소수 꼬리(0.6212345678909999)는 걷어낸다
    s = setCell(s, 'I' + row, 'n', r.personnel ? Number((it.rate / 100).toPrecision(15)) : it.rate);
    s = setCell(s, 'J' + row, 's', it.rateUnit);
    if (opts.decimals) {
      s = opts.decimals.apply(s, 'G' + row, it.qty, false);
      s = opts.decimals.apply(s, 'I' + row, it.rate, r.personnel);
    }
    s = setCell(s, 'L' + row, 'n', it.inkind);
    s = setCell(s, 'M' + row, 'n', it.cash);
  }
  // 소계 = 단가 × 수량 × 산정단위. 인건비 참여율은 칸에 이미 비율(50% = 0.5)로 들어 있으므로
  // 나누지 않는다. 팀이 칸에 "50%" 를 다시 적어도 맞는다.
  // 화면(budget.js itemSum)처럼 원 단위로 반올림한다 — 소수 수량에서 엑셀만 60.00004% 로
  // 계산돼 한도 점검이 화면(적합)과 다르게(초과) 나오지 않게.
  s = setCell(s, 'N' + row, 'f', `ROUND(E${row}*G${row}*I${row},0)`);
  s = setCell(s, 'K' + row, 'f', `N${row}-L${row}-M${row}`);
  s = setFormulaCache(s, 'N' + row, it ? it.sum : 0);
  s = setFormulaCache(s, 'K' + row, it ? it.gov : 0);
  // O 정부출연금 비율 — 아래 줄들과 병합되므로 그 묶음의 첫 줄에만 적는다.
  // 인건비는 세목 셋(보수·상용임금·일용임금)을 합쳐 한 칸이라 묶음이 목 전체다
  // (원본 서식의 O17:O19 병합). 나머지 목은 세목 하나가 곧 묶음이다.
  if (opts.shareHead) {
    s = setCell(s, 'O' + row, 'f',
      `IFERROR(SUM(K${opts.shareFirst}:K${opts.shareLast})/$K$${opts.totalRow},0)`);
    s = setFormulaCache(s, 'O' + row, opts.shareValue);
  } else {
    s = setCell(s, 'O' + row, 'b');
  }
  // P 비고는 세목마다 하나 (인건비도 세목별로 따로 적는다)
  if (opts.first) s = setCell(s, 'P' + row, 's', opts.note);
  else s = setCell(s, 'P' + row, 'b');
  return s;
}

// 한도점검 10줄의 계산값(E열) — public/budget.js 의 CHECKS 와 같은 차례·같은 뜻이어야 한다.
// 비목 한도는 전부 "그 비목의 정부출연금 / 정부출연금 총액" 이다.
function checkFormula(key, at) {
  const span = (rowKey) => {
    const p = at.span[rowKey];
    return `SUM(K${p.first}:K${p.last})`;
  };
  const group = (name) => {
    const keys = budgetSheet.ROWS.filter((r) => r.group === name).map((r) => r.key);
    const first = at.span[keys[0]].first;
    const last = at.span[keys[keys.length - 1]].last;
    return `SUM(K${first}:K${last})`;
  };
  switch (key) {
    case 'govTotal': return `K${at.totalRow}`;
    case 'govShare': return 'IFERROR(C6/C10,0)';
    case 'burdenShare': return 'IFERROR(C9/C10,0)';
    case 'cashShare': return 'IFERROR(C8/C9,0)';
    case 'personnelShare': return `IFERROR(${group('인건비')}/$C$6,0)`;
    case 'rentShare': return `IFERROR(${span('rent')}/$C$6,0)`;
    case 'materialsShare': return `IFERROR(${span('materials')}/$C$6,0)`;
    case 'serviceShare': return `IFERROR(${span('service')}/$C$6,0)`;
    case 'promotionShare': return `IFERROR(${span('promotion')}/$C$6,0)`;
    case 'assetShare': return `IFERROR(${span('asset')}/$C$6,0)`;
    default: return null;
  }
}

// 한도점검 결과(O열) — public/budget.js compute() 의 판정과 같은 규칙.
//   분모가 0 이면 미입력 (정부출연금 총액은 총사업비가 0 일 때)
//   최대 한도(dir max) 는 넘으면 초과, 최소 기준(dir min) 은 못 미치면 미달
//   비율은 기준선에 걸친 값이 반올림으로 뒤집히지 않게 화면과 같은 여유(1E-9)를 둔다
const CHECK_DEN = {
  govTotal: '$C$10', govShare: '$C$10', burdenShare: '$C$10', cashShare: '$C$9',
};
function verdictFormula(c, valueRef) {
  const den = CHECK_DEN[c.key] || '$C$6';
  const won = c.unit === 'won';
  const pass = c.dir === 'min'
    ? `${valueRef}>=${c.limit}${won ? '' : '-1E-9'}`
    : `${valueRef}<=${c.limit}${won ? '' : '+1E-9'}`;
  const fail = c.dir === 'min' ? '미달' : '초과';
  return `IF(${den}=0,"미입력",IF(${pass},"적합","${fail}"))`;
}

// team: { name, year } · raw: 저장된 입력값
function build(team, raw) {
  return zip.write(render(team, raw).files);
}

// 채운 통합문서를 묶기 전 상태로 돌려준다 — 사용내역서(usageXlsx)가 이 시트 뒤에
// 탭을 더 붙이고, 세목마다 몇 행에 적혔는지(span)를 보고 편성액 칸을 끌어다 쓴다.
function render(team, raw) {
  const calc = budgetSheet.compute(raw);
  const b = calc.input;
  const year = Number(team && team.year) || new Date().getFullYear();

  const files = zip.read(fs.readFileSync(TEMPLATE));
  const sheetFile = files.find((f) => f.name === SHEET);
  if (!sheetFile) throw new Error('엑셀 서식이 올바르지 않습니다 (sheet1 없음)');
  let s = sheetFile.data.toString('utf8');

  // ---- 1) 세목마다 몇 줄을 쓸지 정하고, 그 아래를 그만큼 민다 ----
  const span = {};   // 세목 → { first, last }  (실제 행 번호)
  let row = FIRST_DETAIL_ROW;
  for (const r of budgetSheet.ROWS) {
    const n = Math.max(calc.rows[r.key].items.length, 1);
    span[r.key] = { first: row, last: row + n - 1, count: n };
    row += n;
  }
  const totalRow = row;                                  // 합계 줄
  // '목' 이 차지하는 행 범위 — '목' 칸 병합과, 인건비처럼 합쳐 보는 비율 칸에 함께 쓴다
  const groupSpan = {};
  for (const r of budgetSheet.ROWS) {
    const p = span[r.key];
    if (!groupSpan[r.group]) groupSpan[r.group] = { first: p.first, last: p.last };
    else groupSpan[r.group].last = Math.max(groupSpan[r.group].last, p.last);
  }
  const delta = totalRow - (FIRST_DETAIL_ROW + TEMPLATE_DETAIL_ROWS);
  const lastDetail = totalRow - 1;

  // 서식의 세목 줄 11개를 본으로 떼어 둔다 (밀기 전에)
  const tplRows = budgetSheet.ROWS.map((r, i) => {
    const m = rowRe(FIRST_DETAIL_ROW + i).exec(s);
    if (!m) throw new Error(`서식의 ${FIRST_DETAIL_ROW + i}행을 찾지 못했습니다`);
    return m[0];
  });

  // 원래의 17~27행을 통째로 들어낸다
  for (let i = 0; i < TEMPLATE_DETAIL_ROWS; i++) {
    s = s.replace(rowRe(FIRST_DETAIL_ROW + i), '');
  }

  // 합계 줄(28) 아래는 전부 delta 만큼 민다 — 행 번호 · 셀 주소 · 병합 범위 · 수식 안의 주소
  if (delta !== 0) {
    const base = FIRST_DETAIL_ROW + TEMPLATE_DETAIL_ROWS - 1; // 27 — 이보다 큰 행만 민다
    const shiftRef = (v) =>
      v.replace(/(\$?)([A-P])(\$?)(\d+)/g, (m, d1, col, d2, n) =>
        Number(n) > base ? `${d1}${col}${d2}${Number(n) + delta}` : m);
    s = s.replace(/<row r="(\d+)"/g, (m, n) =>
      Number(n) > base ? `<row r="${Number(n) + delta}"` : m);
    s = s.replace(/<c r="([A-P]+)(\d+)"/g, (m, col, n) =>
      Number(n) > base ? `<c r="${col}${Number(n) + delta}"` : m);
    s = s.replace(/ ref="([^"]*)"/g, (m, v) => ` ref="${shiftRef(v)}"`);
    s = s.replace(/(<f[^>]*>)([^<]*)(<\/f>)/g, (m, open, body, close) =>
      open + shiftRef(body) + close);
  }

  // ---- 2) 세부 편성내역을 실제 항목 수만큼 새로 만든다 ----
  const made = [];
  budgetSheet.ROWS.forEach((r, i) => {
    const p = span[r.key];
    for (let k = 0; k < p.count; k++) made.push(cloneRow(tplRows[i], p.first + k));
  });
  // 만든 줄들을 합계 줄 바로 앞에 끼워 넣는다
  s = s.replace(rowRe(totalRow), (m) => made.join('') + m);

  // 값 채우기는 줄이 다 자리 잡은 뒤에 (setCell 이 셀 주소로 찾기 때문)
  const decimals = makeDecimalStyler(files);
  budgetSheet.ROWS.forEach((r, i) => {
    const p = span[r.key];
    const v = calc.rows[r.key];
    const prev = budgetSheet.ROWS[i - 1];
    const firstOfGroup = !prev || prev.group !== r.group;
    // 비율 칸이 걸치는 범위 — 합쳐 보는 목(인건비)은 목 전체, 아니면 이 세목만
    const merged = budgetSheet.isGroupShare(r.group);
    const range = merged ? groupSpan[r.group] : p;
    for (let k = 0; k < p.count; k++) {
      s = fillItemRow(s, r, p.first + k, v.items[k] || null, {
        first: k === 0,
        groupHead: firstOfGroup && k === 0,
        last: p.last, totalRow, note: v.note,
        shareHead: merged ? firstOfGroup && k === 0 : k === 0,
        shareFirst: range.first, shareLast: range.last,
        shareValue: merged ? calc.groupShare[r.group] : v.govShare,
        decimals,
      });
    }
  });

  // ---- 3) 병합 다시 잡기 ----
  // 서식이 쥐고 있던 세부내역 병합(A17:A19 · A20:A24 · O17:O19 · C27:D27)은 버리고,
  // 실제 줄 수에 맞춰 '목' · '세목' · 비율 · 비고를 세로로 합친다.
  const merges = [];
  for (const r of budgetSheet.ROWS) {
    const p = span[r.key];
    if (p.count > 1) {
      merges.push(`B${p.first}:B${p.last}`, `P${p.first}:P${p.last}`);
      // 비율 칸은 합쳐 보는 목(인건비)이면 아래에서 목 단위로 한 번에 합친다
      if (!budgetSheet.isGroupShare(r.group)) merges.push(`O${p.first}:O${p.last}`);
    }
  }
  for (const [name, g] of Object.entries(groupSpan)) {
    if (g.last > g.first) merges.push(`A${g.first}:A${g.last}`);
    // 인건비의 O17:O19 — 세목이 한 줄씩이어도 셋을 묶어 한 칸으로 만든다
    if (budgetSheet.isGroupShare(name) && g.last > g.first) {
      merges.push(`O${g.first}:O${g.last}`);
    }
  }
  s = s.replace(/<mergeCells count="\d+">([\s\S]*?)<\/mergeCells>/, (m, inner) => {
    const kept = (inner.match(/<mergeCell ref="[^"]*"\/>/g) || []).filter((x) => {
      const ref = /ref="([^"]*)"/.exec(x)[1];
      const top = Number(/[A-P](\d+)/.exec(ref)[1]);
      // 세부내역 구간(17행 ~ 합계 직전)에 걸린 병합만 새로 만든다
      return top < FIRST_DETAIL_ROW || top > lastDetail;
    });
    const all = kept.concat(merges.map((ref) => `<mergeCell ref="${ref}"/>`));
    return `<mergeCells count="${all.length}">${all.join('')}</mergeCells>`;
  });

  // ---- 4) 머리글 ----
  s = setCell(s, 'A1', 's', `${year}년도 K-테크 파이오니어즈 사업비 편성내역 및 사용계획서`);
  s = setCell(s, 'A2', 's',
    `팀명 : ${(team && team.name) || ''}    책임자(팀 리더) : ${b.leader}    `
    + `작성일 : ${koDate(b.writtenAt) || `${year}년   월   일`}`);
  s = setCell(s, 'C15', 's', '산출근거(항목별 내역)');

  // ---- 5) 1. 사업비 총괄표 — 전부 세부내역에서 합산된다 ----
  s = setCell(s, 'C6', 'f', `K${totalRow}`);
  s = setCell(s, 'C7', 'f', `L${totalRow}`);
  s = setCell(s, 'C8', 'f', `M${totalRow}`);
  s = setCell(s, 'C9', 'f', 'C7+C8');
  s = setFormulaCache(s, 'C6', calc.gov);
  s = setFormulaCache(s, 'C7', calc.inkind);
  s = setFormulaCache(s, 'C8', calc.cash);
  s = setFormulaCache(s, 'C9', calc.burden);
  s = setFormulaCache(s, 'C10', calc.total);           // =C6+C9 (서식의 수식)
  s = setFormulaCache(s, 'O6', calc.share.gov);
  s = setFormulaCache(s, 'O7', calc.share.inkind);
  s = setFormulaCache(s, 'O8', calc.share.cash);
  s = setFormulaCache(s, 'O9', calc.share.burden);
  s = setFormulaCache(s, 'O10', calc.share.total);

  // ---- 6) 합계 줄 ----
  for (const col of ['K', 'L', 'M', 'N']) {
    s = setCell(s, col + totalRow, 'f', `SUM(${col}${FIRST_DETAIL_ROW}:${col}${lastDetail})`);
  }
  s = setFormulaCache(s, 'K' + totalRow, calc.totals.gov);
  s = setFormulaCache(s, 'L' + totalRow, calc.totals.inkind);
  s = setFormulaCache(s, 'M' + totalRow, calc.totals.cash);
  s = setFormulaCache(s, 'N' + totalRow, calc.totals.sum);
  s = setFormulaCache(s, 'O' + totalRow, calc.share.total);

  // ---- 7) 3. 비목별 편성 한도 자동점검 ----
  const firstCheck = totalRow + CHECK_OFFSET;
  calc.checks.forEach((c, i) => {
    const at = { span, totalRow };
    const f = checkFormula(c.key, at);
    if (f) {
      s = setCell(s, 'E' + (firstCheck + i), 'f', f);
      s = setFormulaCache(s, 'E' + (firstCheck + i), c.value);
    }
    // 결과 칸 — 원본 서식 식은 IF(E<=한도,"적합","확인필요") 라서 팀이 숫자를 고치면
    // 초과·미달이 모두 "확인필요" 로 뭉개지고, 비었을 때도 "적합" 이 됐다.
    // 화면과 같은 말(적합 / 초과 / 미달 / 미입력)로 다시 판정하는 식을 줄마다 새로 쓴다.
    // (2026-11 사무국 확인: 화면과 엑셀 판정 문구 통일)
    const ref = 'O' + (firstCheck + i);
    s = setCell(s, ref, 'f', verdictFormula(c, 'E' + (firstCheck + i)));
    s = setFormulaCache(s, ref, c.verdict === 'na' ? '미입력' : c.verdictKo, true);
  });

  // ---- 8) 확약문 · 서명 ----
  s = setCell(s, 'A' + (totalRow + PLEDGE_OFFSET), 's',
    `${year}년 K-테크 파이오니어즈 사업 수행을 위하여 상기와 같이 사업비를 편성하고, `
    + '「사업비 편성 및 사용 가이드」에서 정한 편성기준, 집행방법 및 사용기한을 준수하여 사업비를 집행하며, '
    + '기업부담금을 성실히 납부할 것을 확약합니다. 이를 이행하지 않을 경우 협약의 해약, 사업 참여제한 등의 '
    + '제재조치를 감수할 것을 확약합니다.');
  s = setCell(s, 'A' + (totalRow + SIGN_OFFSET), 's',
    `팀 리더 : ${b.leader}  (서명 또는 인)          정보통신산업진흥원장 귀하`);

  s = s.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:P${totalRow + SIGN_OFFSET + 1}"/>`);
  sheetFile.data = Buffer.from(s, 'utf8');
  decimals.save();
  return { files, span, calc, totalRow };
}

// 내려받을 때 보이는 파일명 — 팀 이름이 들어가야 사무국이 모아놓고 구분할 수 있다
function fileName(team, year) {
  const y = Number(year || (team && team.year)) || new Date().getFullYear();
  const name = String((team && team.name) || '팀').replace(/[\\/:*?"<>|]/g, '').trim();
  return `${y}년도_${name}_사업비 편성내역 및 사용계획서.xlsx`;
}

module.exports = { build, render, fileName, SHEET_NAME: '사업비 편성내역' };
