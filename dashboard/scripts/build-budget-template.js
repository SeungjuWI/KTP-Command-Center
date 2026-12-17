'use strict';
// templates/budget-form-source.xlsx (운영사무국이 준 원본 서식) 에서
// '사업비편성내역 수식' 한 장만 뽑아 templates/budget-template.xlsx 를 만든다.
//
// 원본은 구글 시트에서 내보낸 파일이라 시트가 넷(틀 · 수식 · 수식+예시 · 사용계획)이고,
// 빈 행이 994줄까지 딸려 온다. 팀이 내려받는 파일에는 자기 계획서 한 장만 있으면 되므로
//   · '수식' 시트만 남기고 (칸이 비어 있고 계산식은 살아 있는 장)
//   · 46행 아래와 Q열 오른쪽의 빈 칸을 걷어낸다
//   · 열 때 전부 다시 계산하도록 fullCalcOnLoad 를 켠다
// 원본이 바뀌면 그 파일만 갈아끼우고 이 스크립트를 다시 돌리면 된다.
//
//   node scripts/build-budget-template.js

const fs = require('fs');
const path = require('path');
const zip = require('../lib/zip');

const DIR = path.join(__dirname, '..', 'templates');
const SRC = path.join(DIR, 'budget-form-source.xlsx');
const OUT = path.join(DIR, 'budget-template.xlsx');

const SRC_SHEET = 'xl/worksheets/sheet2.xml'; // '사업비편성내역 수식'
const LAST_ROW = 46;                          // 여기까지만 남긴다 (서명줄이 45행)
const LAST_COL = 'P';                         // 표의 오른쪽 끝

// 남길 부품. 시트는 sheet1.xml 한 장으로 이름을 바꿔 넣는다.
const KEEP = [
  '_rels/.rels', 'docProps/core.xml',
  'xl/workbook.xml', 'xl/_rels/workbook.xml.rels',
  'xl/styles.xml', 'xl/theme/theme1.xml', 'xl/sharedStrings.xml',
];

function main() {
  const src = zip.read(fs.readFileSync(SRC));
  const pick = (name) => {
    const f = src.find((x) => x.name === name);
    if (!f) throw new Error(`원본에 ${name} 이 없습니다`);
    return f;
  };

  // ---- 시트 한 장 ----
  let s = pick(SRC_SHEET).data.toString('utf8');

  // 46행 아래는 통째로 지운다 (구글이 붙여 보낸 빈 행 950줄)
  s = s.replace(/<row r="(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/row>)/g, (m, n) =>
    Number(n) > LAST_ROW ? '' : m);
  // Q열 오른쪽의 빈 칸도 지운다 (표는 P열에서 끝난다)
  s = s.replace(/<c r="([A-Z]+)(\d+)"[^>]*?(?:\/>|>[\s\S]*?<\/c>)/g, (m, col) =>
    col.length > 1 || col > LAST_COL ? '' : m);
  // 남은 범위를 실제에 맞춘다 (원본은 A1:Z994 로 적혀 있다)
  s = s.replace(/<dimension ref="[^"]*"\/>/, `<dimension ref="A1:${LAST_COL}${LAST_ROW}"/>`);
  // 구글이 붙인 빈 그림 앵커는 필요 없다 — 시트 rels 를 통째로 빼므로 참조도 지운다
  s = s.replace(/<drawing[^>]*\/>/g, '');

  // ---- 워크북 ----
  let wb = pick('xl/workbook.xml').data.toString('utf8');
  wb = wb
    .replace(/<sheets>[\s\S]*?<\/sheets>/,
      '<sheets><sheet state="visible" name="사업비 편성내역" sheetId="1" r:id="rId4"/></sheets>')
    // 구글 전용 메타데이터(rId8 → xl/metadata) 는 함께 지운다
    .replace(/<extLst>[\s\S]*?<\/extLst>/, '')
    .replace(/<calcPr[^>]*\/>|<calcPr[^>]*>[\s\S]*?<\/calcPr>/,
      '<calcPr calcId="191029" fullCalcOnLoad="1"/>');
  if (!wb.includes('<calcPr')) {
    wb = wb.replace('</workbook>', '<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>');
  }

  const rels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="theme/theme1.xml"/>'
    + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
    + '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>'
    + '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
    + '</Relationships>';

  const types = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default ContentType="application/xml" Extension="xml"/>'
    + '<Default ContentType="application/vnd.openxmlformats-package.relationships+xml" Extension="rels"/>'
    + '<Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml" PartName="/xl/worksheets/sheet1.xml"/>'
    + '<Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml" PartName="/xl/sharedStrings.xml"/>'
    + '<Override ContentType="application/vnd.openxmlformats-package.core-properties+xml" PartName="/docProps/core.xml"/>'
    + '<Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml" PartName="/xl/styles.xml"/>'
    + '<Override ContentType="application/vnd.openxmlformats-officedocument.theme+xml" PartName="/xl/theme/theme1.xml"/>'
    + '<Override ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml" PartName="/xl/workbook.xml"/>'
    + '</Types>';

  const files = [
    { name: '[Content_Types].xml', data: Buffer.from(types, 'utf8') },
    ...KEEP.map((name) => {
      if (name === 'xl/workbook.xml') return { name, data: Buffer.from(wb, 'utf8') };
      if (name === 'xl/_rels/workbook.xml.rels') return { name, data: Buffer.from(rels, 'utf8') };
      return { name, data: pick(name).data };
    }),
    { name: 'xl/worksheets/sheet1.xml', data: Buffer.from(s, 'utf8') },
  ];

  fs.writeFileSync(OUT, zip.write(files));
  console.log(`서식을 만들었습니다 → ${OUT} (${(fs.statSync(OUT).size / 1024).toFixed(1)}KB)`);
}

main();
