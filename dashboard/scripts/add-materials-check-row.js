'use strict';
// templates/budget-template.xlsx 의 '3. 비목별 편성 한도 자동점검' 에 재료비 줄을 끼워 넣는다.
//
// 사무국 원본 서식은 점검이 9줄(정부지원금 총액 ~ 자산취득비)이고 재료비 줄이 없다.
// 2026-11 사무국이 "재료비도 정부출연금 60% 이내" 로 확정해서, 화면(public/budget.js CHECKS)과
// 같은 차례로 임차비 바로 아래에 한 줄을 만든다.
//
//   32~37  정부지원금 총액 · 75% · 25% · 10% · 인건비 · 임차비   (그대로)
//   38     재료비 / 정부지원금   60% 이내                         ← 새로 끼운 줄
//   39~41  일반용역비 · 사업추진비 · 자산취득비                  (원래 38~40)
//   42     ※ 안내문                                              (원래 41)
//   44·46  확약문 · 서명                                         (원래 43·45)
//
// 한 번만 돌리면 되는 변환이다. 이미 재료비 줄이 있으면 아무것도 하지 않는다.
//
//   node scripts/add-materials-check-row.js

const fs = require('fs');
const path = require('path');
const zip = require('../lib/zip');

const FILE = path.join(__dirname, '..', 'templates', 'budget-template.xlsx');
const SHEET = 'xl/worksheets/sheet1.xml';
const AT = 37; // 임차비 줄 — 이 행 바로 아래에 끼운다
const LABEL = '재료비 / 정부지원금';
const MATERIALS_ROW = 23; // 서식의 세부 편성내역에서 재료비가 있는 줄

// AT 보다 아래 행을 가리키는 주소만 1 줄 민다 (수식 · 병합 범위 · 공유 수식 범위 공통)
const shift = (v) =>
  v.replace(/(\$?)([A-P])(\$?)(\d+)/g, (m, d1, col, d2, n) =>
    Number(n) > AT ? `${d1}${col}${d2}${Number(n) + 1}` : m);

function main() {
  const files = zip.read(fs.readFileSync(FILE));
  const sheetFile = files.find((f) => f.name === SHEET);
  if (!sheetFile) throw new Error('sheet1.xml 을 찾지 못했습니다');
  let s = sheetFile.data.toString('utf8');
  if (s.includes(LABEL)) {
    console.log('이미 재료비 점검 줄이 있습니다 — 그대로 둡니다');
    return;
  }

  const tpl = new RegExp(`<row r="${AT}"[^>]*>[\\s\\S]*?</row>`).exec(s);
  if (!tpl) throw new Error(`${AT}행을 찾지 못했습니다`);

  // 1) 아래 줄들을 민다
  s = s.replace(/<row r="(\d+)"/g, (m, n) => (Number(n) > AT ? `<row r="${Number(n) + 1}"` : m));
  s = s.replace(/<c r="([A-P]+)(\d+)"/g, (m, col, n) =>
    Number(n) > AT ? `<c r="${col}${Number(n) + 1}"` : m);
  s = s.replace(/ ref="([^"]*)"/g, (m, v) => ` ref="${shift(v)}"`);
  s = s.replace(/(<f[^>]*>)([^<]*)(<\/f>)/g, (m, open, body, close) => open + shift(body) + close);

  // 2) 임차비 줄을 본떠 재료비 줄을 만든다 — 서식(테두리·글꼴)은 그대로, 내용만 바꾼다
  const row = AT + 1;
  const made = tpl[0]
    .replace(`<row r="${AT}"`, `<row r="${row}"`)
    .replace(/<c r="([A-P])\d+"/g, (m, col) => `<c r="${col}${row}"`)
    .replace(new RegExp(`<c r="A${row}"([^>]*?) t="s"><v>\\d+</v></c>`),
      `<c r="A${row}"$1 t="inlineStr"><is><t>${LABEL}</t></is></c>`)
    .replace(new RegExp(`(<c r="E${row}"[^>]*>)<f>[^<]*</f>`),
      `$1<f>IFERROR(K${MATERIALS_ROW}/C6,0)</f>`)
    // 결과 칸은 임차비와 공유하던 식 대신 이 줄만의 식을 직접 적는다
    .replace(new RegExp(`(<c r="O${row}"[^>]*>)<f[^>]*/>`),
      `$1<f>IF(E${row}&lt;=0.6,&quot;적합&quot;,&quot;확인필요&quot;)</f>`);
  if (!made.includes(LABEL) || !made.includes(`IF(E${row}`)) {
    throw new Error('임차비 줄의 모양이 예상과 달라 재료비 줄을 만들지 못했습니다');
  }
  s = s.replace(new RegExp(`(<row r="${AT}"[^>]*>[\\s\\S]*?</row>)`), `$1${made}`);

  // 3) 새 줄의 병합 (다른 점검 줄과 같은 A:D · E:L · M:N · O:P)
  s = s.replace(/<mergeCells count="(\d+)">([\s\S]*?)<\/mergeCells>/, (m, n, inner) => {
    const add = ['A', 'E', 'M', 'O'].map((c, i) =>
      `<mergeCell ref="${c}${row}:${['D', 'L', 'N', 'P'][i]}${row}"/>`).join('');
    return `<mergeCells count="${Number(n) + 4}">${inner}${add}</mergeCells>`;
  });

  sheetFile.data = Buffer.from(s, 'utf8');
  fs.writeFileSync(FILE, zip.write(files));
  console.log(`재료비 점검 줄을 ${row}행에 넣었습니다`);
}

main();
