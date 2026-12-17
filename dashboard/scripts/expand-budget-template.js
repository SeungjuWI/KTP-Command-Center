'use strict';
// templates/budget-template.xlsx 에 인건비 세목 2줄(상용임금 · 일용임금)을 끼워 넣는다.
//
// 원본 서식은 인건비가 '보수' 한 줄뿐이라 세부 편성내역이 17~25행(9줄)이었다.
// 화면(public/budget.js ROWS)이 11줄이 되면서 엑셀도 같은 줄 수여야 내려받은 파일의
// 합계·비율이 맞는다. 그래서 18·19행을 새로 만들고 그 아래를 전부 2행씩 밀어 둔다.
//
//   17     인건비 / 보수        (그대로)
//   18·19  인건비 / 상용임금 · 일용임금   ← 새로 끼운 줄
//   20~27  운영비 5 · 여비 · 업무추진비 · 유형자산   (원래 18~25)
//   28     합계                 (원래 26)
//   32~38  한도 자동점검        (원래 30~36)
//   41·43  확약문 · 서명        (원래 39·41)
//
// 한 번만 돌리면 되는 변환이다. 다시 돌려도 되도록 이미 늘어난 서식(=B18 이 '상용임금')
// 이면 아무것도 하지 않는다.
//
//   node scripts/expand-budget-template.js

const fs = require('fs');
const path = require('path');
const zip = require('../lib/zip');

const FILE = path.join(__dirname, '..', 'templates', 'budget-template.xlsx');
const SHEET = 'xl/worksheets/sheet1.xml';
const AT = 17; // 이 행 바로 아래에 끼운다
const N = 2; // 끼우는 줄 수

// 17행 아래로 밀리는 모든 셀 주소를 +2 한다.
// 수식 안의 주소도 같은 규칙으로 따라간다 — SUM(D17:D25) 는 SUM(D17:D27) 이 되어야 하고,
// 시작점 D17 은 그대로 있어야 하므로 "18 이상만 민다" 가 정확히 들어맞는다.
const shift = (s) =>
  s.replace(/([A-I])(\$?)(\d+)/g, (m, col, dollar, n) =>
    Number(n) > AT ? `${col}${dollar}${Number(n) + N}` : m,
  );

function main() {
  const files = zip.read(fs.readFileSync(FILE));
  const sheetFile = files.find((f) => f.name === SHEET);
  if (!sheetFile) throw new Error('sheet1.xml 을 찾지 못했습니다');
  let s = sheetFile.data.toString('utf8');

  if (s.includes('상용임금')) {
    console.log('이미 늘어난 서식입니다 — 그대로 둡니다.');
    return;
  }

  const rowRe = (n) => new RegExp(`<row r="${n}"[^>]*>[\\s\\S]*?</row>`);
  const src = rowRe(AT).exec(s);
  if (!src) throw new Error(`${AT}행을 찾지 못했습니다`);

  // ---- 1) 18행부터 아래를 전부 2행씩 민다 (행 번호 · 셀 주소 · 병합 · 수식) ----
  // 열 문자 없이 숫자만 있는 값(s="18" · si="2" · <v>0</v>)은 규칙에 걸리지 않는다.
  s = s.replace(/<row r="(\d+)"/g, (m, n) =>
    Number(n) > AT ? `<row r="${Number(n) + N}"` : m,
  );
  s = s.replace(/<c r="([A-I])(\d+)"/g, (m, col, n) =>
    Number(n) > AT ? `<c r="${col}${Number(n) + N}"` : m,
  );
  // 공유 수식의 적용 범위(ref="G17:G25")와 셀 병합(ref="A18:A22")
  s = s.replace(/ ref="([^"]*)"/g, (m, v) => ` ref="${shift(v)}"`);
  // 수식 본문 — SUM(D17:D25) 처럼 시작점은 그대로 두고 끝점만 밀린다
  s = s.replace(/(<f[^>]*>)([^<]*)(<\/f>)/g, (m, open, body, close) => open + shift(body) + close);

  // ---- 2) 17행을 본떠 18·19행을 만든다 ----
  // 값이 든 칸(C~F)은 비우고, 소계·비율은 17행이 쥔 공유 수식(si)을 따라가게 둔다.
  const cellRe = (col) => new RegExp(`<c r="${col}\\d+"[^>]*?(?:/>|>[\\s\\S]*?</c>)`);
  const made = ['상용임금', '일용임금']
    .map((label, i) => {
      const n = AT + 1 + i;
      let row = src[0]
        .replace(/<row r="17"/, `<row r="${n}"`)
        // 17행의 셀 주소를 새 행 번호로
        .replace(/<c r="([A-I])17"/g, (m, col) => `<c r="${col}${n}"`)
        // 공유 수식을 처음 정의하는 자리(ref=…)는 17행에만 있어야 한다 — 여기서는 따라만 쓴다
        .replace(/<f t="shared" ref="[^"]*" (si="\d+")>[\s\S]*?<\/f>/g, '<f t="shared" $1/>');
      // 산출내역·금액 칸은 빈 칸으로 (원본 17행도 비어 있지만, 값이 있어도 지워지게)
      for (const col of ['C', 'D', 'E', 'F']) {
        row = row.replace(cellRe(col), (m) => {
          const st = /\ss="\d+"/.exec(m);
          return `<c r="${col}${n}"${st ? st[0] : ''}/>`;
        });
      }
      // A 칸은 인건비 병합에 먹히는 자리 — 이어지는 칸 모양(s="13")으로 비운다
      row = row.replace(cellRe('A'), `<c r="A${n}" s="13"/>`);
      // B 칸에 세목 이름
      row = row.replace(
        cellRe('B'),
        `<c r="B${n}" s="11" t="inlineStr"><is><t xml:space="preserve">${label}</t></is></c>`,
      );
      return row;
    })
    .join('');
  s = s.replace(rowRe(AT), (m) => m + made);

  // ---- 3) 인건비 3줄의 '목' 칸을 세로로 합친다 (운영비 A20:A24 와 같은 모양) ----
  s = s
    .replace('<mergeCell ref="A20:A24"/>', '<mergeCell ref="A17:A19"/><mergeCell ref="A20:A24"/>')
    .replace(/<mergeCells count="(\d+)">/, (m, n) => `<mergeCells count="${Number(n) + 1}">`);

  // ---- 4) 인건비 한도점검은 이제 세 줄의 합이다 (G17 → SUM(G17:G19)) ----
  s = s.replace('IFERROR(G17/C6,0)', 'IFERROR(SUM(G17:G19)/C6,0)');

  sheetFile.data = Buffer.from(s, 'utf8');
  fs.writeFileSync(FILE, zip.write(files));
  console.log('인건비 2줄을 끼워 넣었습니다 →', FILE);
}

main();
