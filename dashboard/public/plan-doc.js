'use strict';
// 사업계획서 — 마이페이지 맨 앞 탭. 『글로벌 인재·팀 사업계획서』 서식을 그대로 옮긴 문서.
// 팀이 서식대로 쓴 PDF 를 올리면 칸이 자동으로 채워지고, 이후로는 시스템 안에서 고쳐 쓴다.
// 팀 화면(/assets/plan-doc.js)과 서버(require)가 같은 파일을 쓴다 — 칸 목록과 저장 전
// 정리(clean)가 한 곳에만 있어야 화면과 서버가 어긋나지 않는다.
//
// PDF 읽기는 브라우저에서 한다(pdf.js). 파일은 서버로 가지 않고, 읽어낸 글만 저장된다.
// 서식의 표 테두리를 기준으로 칸을 가른다 — 왼쪽 칸의 제목(기술 경쟁력 …)으로 어느 칸인지
// 알아내고, 오른쪽 칸의 줄을 모아 본문을 만든다. 칸이 쪽을 넘어가면(제목 없는 칸) 앞 칸에 잇는다.
//
// [별첨] 사업비 편성 기준 표는 사업비 편성내역 탭의 입력값(budget.js 모양)으로 바꿔 함께 돌려준다.
// 산출내역 글("65만원 x2회 x2인")을 단가·수량·단위 항목 줄로 쪼개고, 다시 더한 값이 PDF 의
// 세목 소계와 1원까지 맞을 때만 쪼갠 대로 쓴다. 안 맞으면 소계 한 줄로 넣고 확인 필요로 표시한다
// — 그래서 총액은 언제나 PDF 와 같다. 합계·구성비·한도점검은 편성내역 탭이 늘 하던 대로 다시 센다.
//
//   PlanDoc.read(bytes)   → Promise<{ info, sections, found, missing, budget }>   PDF 에서 읽기
//   PlanDoc.fromPages(p)  → 위와 같음 (pdf.js 없이 쪽별 글자·선으로 — 테스트가 쓴다)
//   PlanDoc.clean(body)   → { info, sections }   저장 전 정리 (모르는 칸·지나친 길이 버림)
//   PlanDoc.docHtml(doc, { readonly, locked })   서식 그대로의 문서 (입력칸 또는 읽기 전용)
//
// 오류는 e.code 로 구분한다: PDF_BROKEN · PDF_PASSWORD · PDF_EMPTY · PDF_FORM · PDF_LIB

(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlanDoc = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const LIB = '/assets/vendor/pdfjs/pdf.min.mjs';
  const WORKER = '/assets/vendor/pdfjs/pdf.worker.min.mjs';
  const IN_NODE = typeof module === 'object' && module.exports && typeof require === 'function';
  // 사업비 편성내역의 세목 목록·계산식 (/assets/budget.js — 화면에서는 이 파일보다 먼저 불러온다)
  const BS = () => (IN_NODE ? require('./budget') : root.BudgetSheet);

  // 서식의 기본정보 표. label 은 PDF 에 적힌 그대로다 (읽을 때 이 글자로 칸을 찾는다).
  const INFO = [
    { key: 'teamName', label: '팀명' },
    { key: 'headcount', label: '인원수', unit: '명' },
    { key: 'country', label: '국가' },
    { key: 'leaderName', label: '성명' },
    { key: 'phone', label: '휴대전화' },
    { key: 'talent', label: '인재' },
    { key: 'nationality', label: '국적' },
    { key: 'email', label: '이메일' },
  ];
  // 기본정보 표에 있지만 값이 아닌 머리 글자 — 값을 읽다가 여기서 멈춘다
  const INFO_STOP = ['기본', '정보', '책임자', '(팀리더)', '팀리더'];

  // 본문 여섯 칸. match 는 왼쪽 제목 칸의 글자(공백·괄호를 뺀 것)에 들어 있으면 그 칸으로 본다.
  const SECTIONS = [
    { key: 'tech', label: '기술 경쟁력', match: '기술경쟁력' },
    { key: 'biz', label: '사업화 방안', match: '사업화방안' },
    // 제목을 "개발비 및 용역비 계획 (과제 해결 방안)" 으로 바꿔 쓴 팀도 있다 (콘토로)
    { key: 'dev', label: '개발계획', sub: '과제 해결 방안', match: ['개발계획', '과제해결방안'] },
    { key: 'output', label: '산출물 및 협업 계획', match: '산출물' },
    { key: 'social', label: '사회적 가치', match: '사회적가치' },
    { key: 'etc', label: '기타', sub: '역량, 특장점 등', match: '기타' },
  ];
  // 여기부터는 [별첨] 사업비 편성 기준 — 사업비 편성내역 탭에서 따로 관리한다
  const STOP_AT = ['[별첨]', '사업비편성기준', '사업비총괄표'];

  const MAX_INFO = 200;
  const MAX_SECTION = 20000;

  const squash = (s) => String(s || '').replace(/[\s()（）]/g, '');
  const isBlank = (s) => !String(s || '').trim();
  // 줄 머리에 오면 앞 줄과 잇지 않는 글자 (번호·글머리표)
  const BULLET = /^[①-⑳❶-❿・•·\-*※▪■□◦○●>]|^\d+[.)]\s|^[가-하][.)]\s/;

  function fail(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
  }

  // ---- 글자 조각 → 칸 단위 덩어리 ----
  // 같은 높이(y)의 조각을 한 줄로 묶고, 세로 테두리를 넘거나 크게 떨어지면 덩어리를 끊는다.
  // 공백 조각은 칸 사이를 메우기도 해서(Word 가 빈 칸에 넓은 공백을 넣는다) 끊는 기준에서 뺀다.
  function chunksOf(page) {
    // 세로 테두리는 그 높이에 걸친 줄에서만 칸을 가른다 (기본정보 표의 선이 본문을 자르지 않게)
    const vAt = (y) => (page.vlines || []).filter((v) => y > v.y0 - 1 && y < v.y1 + 1).map((v) => v.x);
    const items = (page.items || []).filter((i) => i.s !== '' && i.s != null);
    const lines = [];
    for (const it of items.slice().sort((a, b) => b.y - a.y || a.x - b.x)) {
      let line = lines.find((l) => Math.abs(l.y - it.y) < 2.5);
      if (!line) lines.push((line = { y: it.y, items: [] }));
      line.items.push(it);
    }
    const out = [];
    for (const line of lines) {
      const its = line.items.sort((a, b) => a.x - b.x);
      const vx = vAt(line.y);
      let cur = null;
      let lastEnd = null;
      let pendingSpace = false;
      for (const it of its) {
        if (isBlank(it.s)) { pendingSpace = true; continue; }
        const crosses = lastEnd != null && vx.some((x) => x > lastEnd - 1 && x < it.x + 1);
        const far = lastEnd != null && it.x - lastEnd > 12;
        if (!cur || crosses || far) {
          cur = { y: line.y, x0: it.x, x1: it.x + it.w, text: '' };
          out.push(cur);
        } else if (pendingSpace || it.x - lastEnd > 1.5) cur.text += ' ';
        cur.text += it.s;
        cur.x1 = it.x + it.w;
        lastEnd = cur.x1;
        pendingSpace = false;
      }
    }
    return out.sort((a, b) => b.y - a.y || a.x0 - b.x0);
  }

  // 제목 칸 글자는 짧다. 본문 줄이 "산출물: …" 처럼 제목 낱말로 시작해도 제목으로 보지 않는다.
  const sectionOf = (label) => {
    const t = squash(label);
    if (!t || t.length > 16) return null;
    return SECTIONS.find((s) => [].concat(s.match).some((m) => t.includes(m))) || null;
  };
  const isStop = (text) => {
    const t = squash(text);
    return STOP_AT.some((m) => t.includes(m));
  };

  // ---- 기본정보 ----
  // 같은 높이의 덩어리를 한 줄 글로 이어 붙이고, 그 안에서 칸 이름(팀명·성명 …)을 찾아
  // 이름 뒤부터 다음 이름 앞까지를 그 칸의 값으로 본다. 서식이 비어 있으면 이름 다음에 바로
  // 다른 이름이 온다 — 그때는 빈 값이다.
  // 칸 이름을 "국 가" · "휴 대 전 화" 처럼 한 글자씩 띄운 서식이 많아 글자 사이 공백을 허용하고,
  // 덩어리 경계와 상관없이 찾는다 ("4 명 국 가" 처럼 값과 이름이 한 덩어리로 붙어 와도 가른다).
  const spaced = (w) => [...w].map((ch) => ch.replace(/[()]/g, '\\$&')).join('\\s*');
  const INFO_RE = INFO.map((f) => ({
    f, re: f.key === 'headcount' ? `(?:${spaced('참여')}\\s*)?${spaced(f.label)}` : spaced(f.label),
  }));
  const INFO_ANY = new RegExp(
    `(?:^|\\s)(${[...INFO_RE.map((x) => x.re), ...INFO_STOP.map(spaced)].join('|')})(?=\\s|$)`, 'g');
  const infoField = (t) => (INFO_RE.find((x) => new RegExp(`^${x.re}$`).test(t)) || {}).f || null;

  // 한 줄 = 같은 높이의 덩어리들. 글자마다 x 를 어림해 두어, 찾은 이름·값이 어디쯤인지 안다.
  function infoLines(chunks) {
    const lines = [];
    for (const c of chunks.slice().sort((a, b) => b.y - a.y || a.x0 - b.x0)) {
      let l = lines.find((x) => Math.abs(x.y - c.y) < 2.5);
      if (!l) lines.push((l = { y: c.y, cs: [] }));
      l.cs.push(c);
    }
    return lines.map((l) => {
      let text = '';
      const xs = [];
      for (const c of l.cs.sort((a, b) => a.x0 - b.x0)) {
        if (text) { text += ' '; xs.push(c.x0); }
        const t = c.text;
        const per = (c.x1 - c.x0) / Math.max(1, t.length);
        for (let k = 0; k < t.length; k++) { text += t[k]; xs.push(c.x0 + per * k); }
      }
      const marks = [];
      INFO_ANY.lastIndex = 0;
      let m;
      while ((m = INFO_ANY.exec(text))) {
        const at = m.index + m[0].indexOf(m[1]);
        marks.push({ at, end: at + m[1].length, f: infoField(m[1]) });
      }
      return { y: l.y, text, xs, marks };
    });
  }
  // 기본정보 표의 줄 — 칸 이름이 둘 이상 든 줄 (본문의 "국가 R&D …" 같은 한 낱말은 거른다)
  const isInfoLine = (l) => l.marks.filter((k) => k.f).length >= 2;

  // "미 국" · "/ 미 국" 처럼 한 글자씩 띄운 한글은 붙인다
  const tidy = (v) => v.replace(/\s+/g, ' ').trim()
    .replace(/(^|\s)((?:[가-힣] )+[가-힣])(?=\s|$)/g, (m, a, run) => a + run.replace(/ /g, ''));

  // 칸 안 글이 두 줄이면(팀명 "LinqAlpha (링크 / 알파)" · 전화번호 둘) 칸 이름 줄의 위아래로 나뉘어 온다.
  // 그래서 칸 이름이 있는 줄마다 위아래 범위(다음 이름 줄과의 가운데까지)를 잡고, 그 안에서
  // 칸 이름 오른쪽 · 다음 이름 왼쪽에 있는 글자를 위에서부터 모은다.
  function readInfo(chunks) {
    const info = {};
    const lines = infoLines(chunks);
    const named = lines.filter((l) => l.marks.some((k) => k.f));
    // 이름 · 머리 글자(기본 · 정보 · 책임자 …) 자리는 값에서 뺀다
    const inMark = (l, k) => l.marks.some((m) => k >= m.at && k < m.end);
    named.forEach((l, i) => {
      const up = i ? (named[i - 1].y + l.y) / 2 : l.y + 15;
      const down = i < named.length - 1 ? (l.y + named[i + 1].y) / 2 : l.y - 15;
      const rows = lines.filter((x) => x.y < up && x.y > down).sort((a, b) => b.y - a.y);
      l.marks.forEach((m, j) => {
        if (!m.f || info[m.f.key]) return;
        const next = l.marks[j + 1];
        const x0 = l.xs[m.end - 1] + 1;
        const x1 = next ? l.xs[next.at] - 1 : Infinity;
        const parts = rows
          .map((r) => tidy([...r.text].filter((_, k) => !inMark(r, k) && r.xs[k] > x0 && r.xs[k] < x1).join('')))
          .filter(Boolean);
        // 줄 끝이 "-" 면 전화번호가 넘어간 것 — 붙인다. 번호가 둘이면 " / " 로 가른다.
        let v = '';
        for (const p of parts) {
          if (!v) v = p;
          else if (/-$/.test(v)) v += p;
          else if (/\d{3,}/.test(v) && /\d{3,}/.test(p) && m.f.key === 'phone') v += ` / ${p}`;
          else v += ` ${p}`;
        }
        if (m.f.unit) v = v.replace(new RegExp(`\\s*${m.f.unit}$`), '').trim();
        // 글자 인식(OCR)은 인재 칸의 O 를 숫자 0 으로 읽곤 한다
        if (m.f.key === 'talent' && v === '0') v = 'O';
        info[m.f.key] = v;
      });
    });
    return info;
  }

  // ---- 본문 줄 → 글 ----
  // 워드가 줄을 넘긴 것(자동 줄바꿈)은 다음 줄과 잇는다. 다음 줄 첫 낱말이 이 줄 끝 남은 자리에
  // 들어갔을 텐데 넘어갔다면 그건 쓴 사람이 친 줄바꿈이다. 번호로 시작하는 줄도 원래 줄바꿈이고,
  // 줄 사이가 크게 벌어지면 빈 줄(문단 구분)이다.
  //
  // 한국어 Word 는 기본 설정('한글 단어 잘림 허용')에서 줄 끝의 낱말을 글자 단위로 잘라 넘긴다
  // ("데이터베이 / 스 구축"). PDF 에는 잘린 것인지 띄어쓰기에서 넘어간 것인지 남지 않아서,
  // 문서 전체를 보고 정한다 — 넘어간 줄이 "스", "발", "고," 처럼 한 글자 조각으로 자주 시작하면
  // 글자 단위로 자른 문서다(실제 팀 PDF: 낱말 단위 0~8%, 글자 단위 18~39%).
  // o.charWrap 이면 한글끼리 이어지는 줄은 띄어쓰기 없이 붙인다. o.stats 에는 그 판단 재료를 센다.
  // 조사는 띄어 쓰지 않는다 — 다음 줄이 조사 하나로 시작하면 앞 줄 낱말에 붙는 것이다
  const PARTICLE = /^(을|를|은|는|과|와|의|로|으로|에|에서|에게|까지|부터)(?=[\s,.)·]|$)/;
  const joinable = (out, t, corpus) => {
    if (PARTICLE.test(t)) return true;
    const head = (out.match(/[가-힣]+$/) || [''])[0];
    return !!corpus && corpus.includes(head + t[0]);
  };
  function joinLines(lines, opts) {
    const o = opts || {};
    if (!lines.length) return '';
    const right = Math.max(...lines.map((l) => l.x1));
    const gaps = [];
    // 같은 줄에서 갈린 덩어리(높이 차 0)는 줄 간격 어림에서 뺀다
    for (let i = 1; i < lines.length; i++)
      if (lines[i].page === lines[i - 1].page && lines[i - 1].y - lines[i].y >= 2.5)
        gaps.push(lines[i - 1].y - lines[i].y);
    const sorted = gaps.slice().sort((a, b) => a - b);
    const lineH = sorted.length ? sorted[Math.floor(sorted.length / 2)] : 0;
    const wrapped = (a, b) => {
      const t = b.text.trim();
      const per = (b.x1 - b.x0) / Math.max(1, t.length); // 글자 한 자 폭(어림)
      const first = t.split(/\s/)[0];
      return right - a.x1 < (first.length + 2) * per;
    };
    let out = lines[0].text.trim();
    for (let i = 1; i < lines.length; i++) {
      const a = lines[i - 1];
      const b = lines[i];
      const t = b.text.trim();
      const samePage = a.page === b.page;
      // 같은 높이 = 같은 줄. 양쪽 정렬로 낱말 사이가 넓어 덩어리가 갈렸을 뿐이라 띄어 잇는다
      if (samePage && Math.abs(a.y - b.y) < 2.5) { out += ` ${t}`; continue; }
      if (samePage && lineH && a.y - b.y > lineH * 1.6) out += '\n\n';
      else if (wrapped(a, b) && !BULLET.test(t)) {
        const hangul = /[가-힣]$/.test(out) && /^[가-힣]/.test(t);
        if (hangul && o.stats) {
          o.stats.joins++;
          if (/^[가-힣](?=[\s,.)·]|$)/.test(t)) o.stats.oneChar++;
        }
        // 같은 문서에도 낱말이 잘린 줄과 띄어쓰기에서 넘어간 줄이 섞여 있다. 그래서 하나씩 본다 —
        // 오른쪽 끝까지 꽉 찬 줄이고, 다음 줄이 조사 하나로 시작하거나("서비스 / 를") 붙인 낱말이
        // 문서 다른 곳에도 나올 때만("개 / 발" → 개발) 붙인다. 모르면 지금처럼 띄운다.
        const per = (b.x1 - b.x0) / Math.max(1, t.length);
        if (hangul && o.charWrap && right - a.x1 < per * 0.6 && joinable(out, t, o.corpus || '')) out += '';
        else out += /[A-Za-z]-$/.test(out) && /^[A-Za-z]/.test(t) ? '' : ' ';
      } else out += '\n';
      out += t;
    }
    return out;
  }

  // ---- 쪽별 글자·선 → 사업계획서 ----
  // pages: [{ items: [{ s, x, y, w }], hlines: [{ y, x0, x1 }], vlines: [{ x, y0, y1 }] }]
  //        (PDF 좌표 — y 는 아래가 0)
  function fromPages(pages) {
    const all = (pages || []).map((p, i) => ({ page: i, chunks: chunksOf(p), p }));

    // 왼쪽 제목 칸과 오른쪽 본문 칸의 경계. 제목은 가장 왼쪽 열에 모여 있다 — 제목 낱말이 든
    // 덩어리 중 가장 왼쪽 것에서 50pt 안에 있는 것만 제목으로 본다 ("산출물: …" 같은 본문 줄을 거른다).
    // 경계는 제목 오른쪽 끝과 본문이 가장 많이 시작하는 x 사이의 세로 테두리 (없으면 둘의 가운데).
    // [별첨] 뒤 쪽의 "4. 예상 산출물" 같은 제목은 서식 제목이 아니다 — 끝 표시 앞에서만 찾는다.
    // (거기서 왼쪽 끝부터 길게 이어진 제목을 집으면 제목 칸 폭이 넓어져 본문이 통째로 빠졌다)
    const stopPg = all.findIndex((pg) => pg.chunks.some((c) => isStop(c.text)));
    const stopY = stopPg < 0 ? -Infinity : Math.max(...all[stopPg].chunks.filter((c) => isStop(c.text)).map((c) => c.y));
    const beforeStop = (pg, c) => stopPg < 0 || pg.page < stopPg || (pg.page === stopPg && c.y > stopY);
    const cands = all.flatMap((pg) => pg.chunks.filter((c) => sectionOf(c.text) && beforeStop(pg, c)));
    if (!cands.length) throw fail('PDF_FORM', '사업계획서 서식의 항목(기술 경쟁력, 사업화 방안 …)을 찾지 못했습니다.');
    const labelLeft = Math.min(...cands.map((c) => c.x0));
    const isLabel = (c) => !!sectionOf(c.text) && c.x0 < labelLeft + 50;
    const labelRight = Math.max(...cands.filter(isLabel).map((c) => c.x1));
    const starts = {};
    for (const pg of all)
      for (const c of pg.chunks)
        if (c.x0 > labelRight) starts[Math.round(c.x0)] = (starts[Math.round(c.x0)] || 0) + 1;
    const bodyLeft = Object.keys(starts).length
      ? +Object.keys(starts).sort((a, b) => starts[b] - starts[a])[0]
      : labelRight + 10;
    const vAll = all
      .flatMap((pg) => (pg.p.vlines || []).map((v) => v.x))
      .filter((x) => x > labelRight - 1 && x < bodyLeft + 1);
    const divider = vAll.length ? Math.min(...vAll) : (labelRight + bodyLeft) / 2;

    // 쪽마다 본문 칸을 가로지르는 가로 테두리로 띠(칸)를 나눈다.
    // 본문 칸의 선이 경계보다 조금 오른쪽(본문 글 바로 앞)에서 시작하는 서식도 있다.
    const bands = [];
    const lineFrom = Math.max(divider + 5, bodyLeft - 2);
    for (const pg of all) {
      const ys = (pg.p.hlines || [])
        .filter((h) => h.x0 <= lineFrom && h.x1 >= divider + 40)
        .map((h) => h.y)
        .sort((a, b) => b - a)
        .filter((y, i, arr) => i === 0 || arr[i - 1] - y > 2);
      const edges = [Infinity, ...ys, -Infinity];
      for (let i = 0; i < edges.length - 1; i++) {
        const top = edges[i];
        const bottom = edges[i + 1];
        const inBand = pg.chunks.filter((c) => c.y < top && c.y > bottom);
        if (inBand.length) bands.push({ page: pg.page, chunks: inBand });
      }
    }

    // 첫 본문 칸이 나오기 전까지의 덩어리 = 기본정보 표.
    // 표 아래 선을 못 찾으면 표가 첫 본문 칸에 섞여 온다 — 칸 이름이 든 줄까지는 기본정보로 떼어 낸다.
    const head = [];
    for (const b of bands) {
      if (!b.chunks.some(isLabel)) { head.push(...b.chunks); continue; }
      const rows = infoLines(b.chunks).filter(isInfoLine);
      if (rows.length) {
        const bottom = Math.min(...rows.map((l) => l.y)) - 2.5;
        head.push(...b.chunks.filter((c) => c.y >= bottom));
        b.chunks = b.chunks.filter((c) => c.y < bottom);
      }
      break;
    }
    const info = readInfo(head);
    const found = {};
    const sectionLines = {};
    let cur = null;
    let started = false;
    for (const band of bands) {
      if (band.chunks.some((c) => isStop(c.text))) break;
      const left = band.chunks.filter((c) => c.x1 <= divider + 2);
      const right = band.chunks.filter((c) => c.x0 >= divider - 2);
      const labelText = left.map((c) => c.text).join(' ');
      // 테두리를 못 찾아 한 띠에 제목이 여럿 들어온 경우: 제목 높이의 가운데에서 가른다
      const marks = left
        .map((c) => ({ y: c.y, s: sectionOf(c.text) }))
        .filter((m) => m.s)
        .filter((m, i, arr) => i === 0 || arr[i - 1].s !== m.s);
      if (marks.length > 1) {
        for (const c of right) {
          let s = marks[0].s;
          for (let k = 1; k < marks.length; k++) if (c.y < (marks[k - 1].y + marks[k].y) / 2) s = marks[k].s;
          (sectionLines[s.key] = sectionLines[s.key] || []).push({ ...c, page: band.page });
          found[s.key] = true;
        }
        cur = marks[marks.length - 1].s;
        started = true;
        continue;
      }
      const s = sectionOf(labelText);
      if (s) { cur = s; started = true; found[s.key] = true; }
      else if (!isBlank(labelText)) { if (started) cur = null; continue; } // 모르는 제목 칸
      if (!cur) continue;
      for (const c of right) (sectionLines[cur.key] = sectionLines[cur.key] || []).push({ ...c, page: band.page });
    }

    // 한 번 이어 보며 줄 넘김 방식을 세고, 글자 단위로 자른 문서면 다시 잇는다 (joinLines 설명 참고)
    // 처음 이은 글(줄 이음은 띄움)은 "이 낱말이 문서 다른 곳에 나오나" 를 찾는 사전이 된다
    const stats = { joins: 0, oneChar: 0 };
    const corpus = SECTIONS.map((s) => joinLines(sectionLines[s.key] || [], { stats })).join('\n');
    const charWrap = stats.joins >= 3 && stats.oneChar / stats.joins >= 0.15;
    const sections = {};
    for (const s of SECTIONS) sections[s.key] = joinLines(sectionLines[s.key] || [], { charWrap, corpus });
    const missing = SECTIONS.filter((s) => !found[s.key]).map((s) => s.key);
    // [별첨] 표는 못 읽어도 사업계획서 본문까지 버리지 않는다
    let budget = null;
    try {
      budget = readBudget(all);
    } catch (e) {
      budget = { error: '사업비 편성 기준 표를 읽지 못했습니다.' };
    }
    if (budget && !budget.error) {
      const leader = info.leaderName || '';
      budget.input.leader = leader;
      budget.input.writtenAt = writtenAtOf(all) || '';
    }
    return { info, sections, found: Object.keys(found), missing, budget };
  }

  // ==== [별첨] 사업비 편성 기준 → 사업비 편성내역 입력값 ====

  const won = (s) => {
    const d = String(s || '').replace(/[^\d]/g, '');
    return d ? Number(d) : 0;
  };
  const MULT = '[×xX*✕]';
  const UNIT_OF = { 대: '개', 명: '인', 월: '개월' }; // 편성내역 칸에 없는 단위는 가까운 것으로

  // 금액 하나 — "2,000 만원" · "300 만 원" · "41,547,954 원"
  // "20만X6월" 처럼 '원' 을 빼고 곱셈이 바로 붙은 것도 금액이다
  const AMT = '([\\d,]+(?:\\.\\d+)?)\\s*(만\\s*원|원|만(?=\\s*[×xX*✕]))';
  // 금액 뒤에 붙는 곱셈 — "× 2대" · "x2 회 x2 인"
  const TAIL = `((?:\\s*${MULT}\\s*[\\d.]+\\s*[가-힣]*)*)`;
  // 금액 앞에 오는 곱셈 — "5 개월(8~12 월) x 364,000 원"
  const HEAD = `(?:([\\d.]+)\\s*([가-힣]+)\\s*(?:\\([^)]*\\))?\\s*${MULT}\\s*)?`;
  const amount = (n, man) => Math.round(Number(String(n).replace(/,/g, '')) * (/만/.test(man) ? 10000 : 1));

  // 이름 다듬기 — 괄호·빗금·더하기 같은 이음 글자를 걷어낸다
  const cleanName = (s) => String(s || '')
    .replace(/^[\s/+,·]+|[\s/+,·]+$/g, '')
    .replace(/^\(([^()]*)\)$/, '$1') // 통째로 괄호일 때만 벗긴다
    .replace(/\s+/g, ' ')
    .trim();

  // 인건비 산출내역 — "이민기/사업총괄(대표)/참여율 100%/월 7,901,790 원×5 개월" 이 사람마다 이어진다
  function personnelItems(text) {
    const re = new RegExp(
      `([^\\s/]+)\\s*/\\s*([^/]+?)\\s*/\\s*참여율\\s*([\\d.]+)\\s*%\\s*/?\\s*월\\s*${AMT}\\s*${MULT}\\s*([\\d.]+)\\s*개월`,
      'g',
    );
    const out = [];
    let m;
    while ((m = re.exec(text))) {
      out.push({
        name: m[1], role: m[2].replace(/\s+/g, ''), rate: Number(m[3]),
        price: amount(m[4], m[5]), qty: Number(m[6]), qtyUnit: '개월', rateUnit: '%',
      });
    }
    if (out.length) return out;
    // 짧게 적은 표 — "(윤영목) 800만원x5월" (콘토로). 참여율은 적지 않았으니 100%
    const short = new RegExp(`\\(([^()]+)\\)\\s*${AMT}\\s*${MULT}\\s*([\\d.]+)\\s*(?:개월|월)`, 'g');
    while ((m = short.exec(text))) {
      out.push({
        name: m[1].replace(/\s+/g, ''), role: '', rate: 100,
        price: amount(m[2], m[3]), qty: Number(m[4]), qtyUnit: '개월', rateUnit: '%',
      });
    }
    return out;
  }

  // 그 외 산출내역 — 금액이 나올 때마다 한 항목. 이름은 앞 금액과 이 금액 사이의 글이다.
  function otherItems(text, fallbackName) {
    const re = new RegExp(`${HEAD}${AMT}${TAIL}`, 'g');
    const out = [];
    let m;
    let last = 0;
    // 줄 맨 앞 괄호 글 "(세미나 및 …)" 은 그 세목의 소제목 — 이름이 비는 항목에 쓴다
    const lead = (/^\s*\(([^)]+)\)/.exec(text) || [])[1];
    while ((m = re.exec(text))) {
      let between = text.slice(last, m.index);
      // 금액 바로 뒤의 괄호가 "+" 로 이어지면 앞 항목의 설명이다 — "29,546 원(일할계산) + …"
      // 그냥 괄호만 있으면 다음 항목의 소제목이다 — "60 만원 (회계/법무사 수수료) 200 만원"
      const note = /^\s*\(([^)]*)\)(?=\s*\+)/.exec(between);
      if (note && out.length) {
        out[out.length - 1].name = cleanName(`${out[out.length - 1].name} (${note[1]})`);
        between = between.slice(note[0].length);
      }
      const mults = [];
      if (m[1]) mults.push({ n: Number(m[1]), u: m[2] });
      const tail = new RegExp(`${MULT}\\s*([\\d.]+)\\s*([가-힣]*)`, 'g');
      let t;
      while ((t = tail.exec(m[5] || ''))) mults.push({ n: Number(t[1]), u: t[2] });
      const unitOf = (u) => UNIT_OF[u] || u;
      out.push({
        name: cleanName(between) || cleanName(lead) || fallbackName,
        price: amount(m[3], m[4]),
        qty: mults[0] ? mults[0].n : 1, qtyUnit: mults[0] ? unitOf(mults[0].u) : '',
        rate: mults[1] ? mults[1].n : 1, rateUnit: mults[1] ? unitOf(mults[1].u) : '',
        // 곱셈이 셋 이상이면 남는 것은 단가에 미리 곱해 둔다 (칸이 둘뿐이다)
        extra: mults.slice(2).reduce((p, x) => p * x.n, 1),
      });
      last = m.index + m[0].length;
    }
    return out.map((it) => {
      const { extra, ...rest } = it;
      return extra !== 1 ? { ...rest, price: Math.round(rest.price * extra) } : rest;
    });
  }

  // 산출내역 한 칸 → 항목 줄. 다시 더한 값이 PDF 소계와 같을 때만 쪼갠 것을 쓴다.
  function basisItems(r, text, sum, name) {
    const B = BS();
    const items = r.personnel ? personnelItems(text) : otherItems(text, name || r.item);
    const total = items.reduce((s, it) => s + B.compute({ rows: { [r.key]: { items: [it] } } }).rows[r.key].sum, 0);
    if (items.length && total === sum) return { items, exact: true };
    // 못 쪼갰다 — 소계 금액 한 줄로. 이름은 금액 표기를 뺀 산출내역 앞부분.
    let label = cleanName(text.replace(new RegExp(`${AMT}${TAIL}`, 'g'), ' ').replace(/\s+/g, ' '));
    const one = { name: '', role: '', price: sum, qty: 1, rate: r.personnel ? 100 : 1 };
    // 금액 없이 "개발×1 식" 처럼 수량만 적힌 경우 — 수량은 살리고 단가는 소계에서 거꾸로 센다
    const q = !r.personnel && new RegExp(`${MULT}\\s*([\\d.]+)\\s*([가-힣]+)\\s*$`).exec(label);
    if (q && Number(q[1]) > 0 && sum % Number(q[1]) === 0) {
      Object.assign(one, { qty: Number(q[1]), qtyUnit: UNIT_OF[q[2]] || q[2], price: sum / Number(q[1]) });
      label = cleanName(label.slice(0, q.index));
    }
    one.name = label.slice(0, 60) || name || r.item;
    return { items: [one], exact: false };
  }

  // 기업부담금(현물·현금)은 PDF 에 세목 단위로만 있다. 항목마다 소계를 넘지 않게 앞에서부터 나눠 담는다
  // (항목의 부담금이 그 항목 소계보다 크면 편성내역 탭이 저장을 막는다).
  function spreadBurden(r, items, inkind, cash) {
    const B = BS();
    const left = { inkind, cash };
    return items.map((it) => {
      let room = B.compute({ rows: { [r.key]: { items: [it] } } }).rows[r.key].sum;
      const take = (k) => {
        const v = Math.min(room, left[k]);
        left[k] -= v;
        room -= v;
        return v;
      };
      return { ...it, inkind: take('inkind'), cash: take('cash') };
    });
  }

  // 확약 아래의 "2026 년 7 월 28 일" → 편성내역 작성일 (YYYY-MM-DD)
  function writtenAtOf(all) {
    let hit = null;
    for (const pg of all)
      for (const c of pg.chunks) {
        const m = /(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/.exec(c.text);
        if (m) hit = m; // 마지막 것 = 서명 위 날짜
      }
    if (!hit) return '';
    const p2 = (n) => String(n).padStart(2, '0');
    return `${hit[1]}-${p2(hit[2])}-${p2(hit[3])}`;
  }

  // 세목 이름은 팀마다 조금씩 다르게 적는다 — "공공요금" · "공공요금 및 제세공과금" · "공공요금/제세"
  // 이음 글자(· / , 및)와 끝의 "공과금", 앞의 번호("2 일반수용비")를 걷어내고,
  // 통째로 같거나 · 로 나뉜 한쪽과 같으면 그 세목이다
  const normItem = (s) => squash(String(s || '').replace(/^\s*\d+[.)]?\s*/, ''))
    .replace(/[·ㆍ・/,]|및/g, '').replace(/공과금$/, '');
  function rowOfItem(t) {
    const B = BS();
    const n = normItem(t);
    if (!B || !n) return null;
    const one = (x) => B.ROWS.find((r) => normItem(r.item) === x || r.item.split('·').some((p) => normItem(p) === x)
      || (r.aliases || []).some((a) => normItem(a) === x)) || null;
    const hit = one(n);
    if (hit) return hit;
    // 한 칸에 같은 목의 세목을 여럿 적은 표 — "1 보수 상용임금 1 일용임금" → 맨 앞 세목(보수)으로
    const parts = String(t).split(/\s*\d+[.)]?\s+|\s+|\s*[·ㆍ・,/]\s*/).map(normItem).filter(Boolean);
    const rows = parts.map(one);
    if (parts.length > 1 && rows.every((r) => r && r.group === rows[0].group)) return rows[0];
    return null;
  }

  // 표 찾기 → 세목 행 → 편성내역 입력값
  function readBudget(all) {
    const B = BS();
    if (!B) return null;
    const rowOf = rowOfItem;

    // 세부 내역 머리줄 — "산출내역" 이 있는 쪽·높이. 그 높이에 걸친 세로 테두리가 칸 경계다.
    let start = null;
    for (const pg of all) {
      const h = pg.chunks.find((c) => squash(c.text) === '산출내역');
      if (h) { start = { page: pg.page, y: h.y }; break; }
    }
    if (!start) return null;
    // 머리줄 칸 = "산출내역" 글자를 위아래로 감싼 가로 테두리 사이. 그 칸에 걸친 세로 테두리를 다 센다.
    // "부담금" 아래 "현물 | 현금" 선은 머리줄 아래 반쪽에만 있어서, 글자 높이를 지나는 선만 세면
    // 글자가 조금 위에 놓인 PDF(Storika)에서 그 선을 놓친다.
    const sp = all[start.page];
    const hx = sp.chunks.find((c) => squash(c.text) === '산출내역');
    const across = (sp.p.hlines || []).filter((h) => h.x0 <= hx.x0 + 1 && h.x1 >= hx.x1 - 1).map((h) => h.y);
    const top = Math.min(...across.filter((y) => y > start.y + 1));
    const bottom = Math.max(...across.filter((y) => y < start.y - 1));
    const inHeader = isFinite(top) && isFinite(bottom)
      ? (v) => v.y1 > bottom + 1 && v.y0 < top - 1
      : (v) => start.y > v.y0 - 1 && start.y < v.y1 + 1;
    const vx = (sp.p.vlines || [])
      .filter(inHeader)
      .map((v) => v.x)
      .sort((a, b) => a - b)
      .filter((x, i, arr) => i === 0 || x - arr[i - 1] > 2);
    if (vx.length !== 9) return { error: '세부 내역 표의 칸(목·세목·산출내역·금액)을 찾지 못했습니다.' };
    const colOf = (c) => {
      const mid = c.x0 + 2;
      for (let i = 0; i < 8; i++) if (mid >= vx[i] - 1 && mid < vx[i + 1]) return i;
      return -1;
    };

    // 행: 산출내역 칸을 가로지르는 가로 테두리 사이
    const rows = [];
    let done = false;
    // 칸 k 를 가로지르는 가로 테두리 높이 (위에서 아래로)
    const edgesOf = (pg, a, b) => (pg.p.hlines || [])
      .filter((h) => h.x0 <= a + 2 && h.x1 >= b - 2)
      .map((h) => h.y)
      .sort((p, q) => q - p)
      .filter((y, i, arr) => i === 0 || arr[i - 1] - y > 2);
    for (const pg of all.slice(start.page)) {
      if (done) break;
      const ys = edgesOf(pg, vx[2], vx[3]);
      // 목·세목 칸은 여러 행을 합친 칸일 수 있다 (콘토로 — "일반수용비" 한 칸에 산출내역 두 줄,
      // 글자는 두 행 가운데에 걸쳐 놓인다). 그 칸의 위아래 테두리 사이 글자를 행마다 같이 쓴다.
      const cellEdges = [0, 1].map((k) => edgesOf(pg, vx[k], vx[k + 1]));
      const inHead = (c) => pg.page === start.page && c.y >= start.y - 2;
      const cellText = (k, top, bottom) => {
        const es = cellEdges[k];
        const up = es.filter((y) => y >= top - 1).pop();
        const down = es.find((y) => y <= bottom + 1);
        if (up == null || down == null) return null;
        return pg.chunks.filter((c) => colOf(c) === k && c.y < up && c.y > down && !inHead(c))
          .sort((a, b) => b.y - a.y || a.x0 - b.x0).map((c) => c.text).join(' ').trim();
      };
      for (let i = 0; i < ys.length - 1 && !done; i++) {
        const inBand = pg.chunks.filter((c) => c.y < ys[i] && c.y > ys[i + 1] && !inHead(c));
        if (!inBand.length) continue;
        const col = (k) => inBand.filter((c) => colOf(c) === k);
        const own = (k) => col(k).sort((a, b) => b.y - a.y || a.x0 - b.x0).map((c) => c.text).join(' ').trim();
        const textOf = (k) => {
          if (k > 1) return own(k);
          const t = cellText(k, ys[i], ys[i + 1]);
          return t == null ? own(k) : t;
        };
        // 금액 칸 — 줄마다 따로 읽어 더한다 (한 칸에 여러 줄 금액이 있으면 숫자를 이어 붙이지 않게)
        const amt = (k) => {
          const lines = [];
          for (const c of col(k).sort((a, b) => b.y - a.y || a.x0 - b.x0)) {
            const l = lines.find((x) => Math.abs(x.y - c.y) < 8);
            if (l) l.t += c.text; else lines.push({ y: c.y, t: c.text });
          }
          // 줄마다 온전한 금액(1,234,000)이면 따로 더하고, 아니면(칸이 좁아 숫자가 줄바꿈됨) 이어 읽는다
          const whole = (t) => /^\s*\d{1,3}(,\d{3})+\s*(원)?\s*$/.test(t);
          if (lines.length > 1 && lines.every((l) => whole(l.t) || !/\d/.test(l.t))) return lines.reduce((s, l) => s + won(l.t), 0);
          return won(lines.map((l) => l.t).join(''));
        };
        const head = squash(textOf(0) + textOf(1));
        if (/^합계/.test(head)) {
          rows.push({ total: true, gov: amt(3), inkind: amt(4), cash: amt(5), sum: amt(6) });
          done = true;
          break;
        }
        if (/^(부담금)?(현물)?(현금)?$/.test(squash(inBand.map((c) => c.text).join('')))) continue; // 머리줄 아래칸
        rows.push({
          group: textOf(0), item: textOf(1), basis: textOf(2),
          gov: amt(3), inkind: amt(4), cash: amt(5), sum: amt(6),
        });
      }
    }

    // 세목 없는 행 = 앞 쪽에서 넘어온 행 → 앞 행에 산출내역을 잇는다
    const merged = [];
    for (const row of rows) {
      if (!row.total && !squash(row.item) && merged.length && !merged[merged.length - 1].total) {
        const prev = merged[merged.length - 1];
        prev.basis = `${prev.basis} ${row.basis}`.trim();
        for (const k of ['gov', 'inkind', 'cash', 'sum']) prev[k] += row[k];
      } else merged.push({ ...row });
    }

    const out = B.blank();
    const check = []; // 쪼개지 못해 한 줄로 넣은 세목
    const unknown = []; // 편성내역 탭에 없는 세목
    const pdf = merged.find((r) => r.total) || null;
    for (const row of merged) {
      if (row.total) continue;
      // 세목 이름을 목 칸에 적은 표도 있다 (콘토로 — 목 "국내여비" · 세목 "출장비") — 세목으로 못 찾으면 목 칸으로
      const byItem = rowOf(row.item);
      const r = byItem || rowOf(row.group);
      // 편성내역에 없는 세목 — 금액이 있는 줄만 알린다 ("정산위탁수수료 -" 처럼 빈 줄은 빼도 그만)
      if (!r) {
        const amt = row.sum || row.gov + row.inkind + row.cash;
        if (amt) unknown.push({ item: (row.item || row.basis.slice(0, 20)).replace(/\s+/g, ' ').trim(), sum: amt });
        continue;
      }
      // 정부출연금 + 부담금을 믿는다 — 소계 칸은 원본에서 오타가 잦다 (CyrenCare "120,00,000" · WayFinder 국내여비)
      const parts = row.gov + row.inkind + row.cash;
      const sum = parts || row.sum;
      // 목 칸으로 찾았으면 세목 칸 글("출장비" · "클라우딩컴퓨팅")을 항목 이름으로 쓴다
      const name = byItem ? null : cleanName(row.item).replace(/([가-힣]) (?=[가-힣])/g, '$1') || null;
      const { items, exact } = basisItems(r, row.basis, sum, name);
      out.rows[r.key].items.push(...spreadBurden(r, items, row.inkind, row.cash));
      // 산출내역 칸의 원문 — [별첨] 표는 이 글을 그대로 보여준다. 같은 세목이 여러 행이면 줄을 바꿔 잇는다.
      const said = row.basis.replace(/\s+/g, ' ').trim();
      if (said) out.rows[r.key].basis = out.rows[r.key].basis ? `${out.rows[r.key].basis}\n${said}` : said;
      const typo = !!(parts && row.sum && parts !== row.sum);
      if (!exact || typo) {
        if (!check.includes(r.key)) check.push(r.key);
        // 같은 세목이 여러 행이면(합친 세목 칸) 앞 행의 메모를 지우지 않고 잇는다
        const prevNote = out.rows[r.key].note;
        out.rows[r.key].note = (prevNote ? `${prevNote} / ` : '') + (typo
          ? `PDF 소계 칸(${row.sum.toLocaleString('ko-KR')}원)이 정부출연금+부담금(${parts.toLocaleString('ko-KR')}원)과 달라 정부출연금+부담금으로 넣었어요. `
          : '') + (exact ? '' : `PDF 산출내역: ${row.basis}`).slice(0, 300);
      }
    }
    return { input: out, check, unknown, pdf };
  }

  // ---- pdf.js ----
  let libP = null;
  function lib() {
    if (!libP) {
      // 서버·테스트에서는 같은 파일을 파일 경로로 불러온다
      const local = (f) => require('url').pathToFileURL(require('path').join(__dirname, f)).href;
      libP = import(IN_NODE ? local('vendor/pdfjs/pdf.min.mjs') : LIB).then((m) => {
        m.GlobalWorkerOptions.workerSrc = IN_NODE ? local('vendor/pdfjs/pdf.worker.min.mjs') : WORKER;
        return m;
      }).catch((e) => {
        libP = null;
        throw fail('PDF_LIB', 'PDF 읽기 도구를 불러오지 못했습니다. ' + (e && e.message ? e.message : ''));
      });
    }
    return libP;
  }

  // 그리기 명령에서 테두리 선을 뽑는다. 좌표는 변환 행렬(cm)을 따라가며 쪽 좌표로 바꾼다.
  function rulesOf(pdfjs, ops) {
    const O = pdfjs.OPS;
    const mul = (m, n) => [
      m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
      m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
      m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
    ];
    const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    const hlines = [];
    const vlines = [];
    for (let k = 0; k < ops.fnArray.length; k++) {
      const fn = ops.fnArray[k];
      const args = ops.argsArray[k];
      if (fn === O.save) stack.push(ctm);
      else if (fn === O.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      else if (fn === O.transform) ctm = mul(ctm, args);
      else if (fn === O.constructPath && args && args[2]) {
        const push = (pts) => {
          if (!pts.length) return;
          const xs = pts.map((q) => q[0]); const ys = pts.map((q) => q[1]);
          const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
          if (y1 - y0 <= 2.5 && x1 - x0 >= 20) hlines.push({ y: (y0 + y1) / 2, x0, x1 });
          else if (x1 - x0 <= 2.5 && y1 - y0 >= 8) vlines.push({ x: (x0 + x1) / 2, y0, y1 });
        };
        // 한 그리기 명령에 선 · 사각형 여러 개를 묶어 그린 PDF(Linqalpha 등) — 조각마다 따로 선인지 본다.
        // 명령 목록 모양이 예상과 다르면 예전처럼 바깥 상자 하나로 본다.
        const opsA = Array.isArray(args[0]) ? args[0] : null, co = args[1] || [];
        if (!opsA) {
          const [a, b, c, d] = args[2];
          push([apply(ctm, a, b), apply(ctm, c, d), apply(ctm, a, d), apply(ctm, c, b)]);
          continue;
        }
        let j = 0, cur = [];
        for (const op of opsA) {
          if (op === O.moveTo) { push(cur); cur = [apply(ctm, co[j], co[j + 1])]; j += 2; }
          else if (op === O.lineTo) { cur.push(apply(ctm, co[j], co[j + 1])); j += 2; }
          else if (op === O.rectangle) { push(cur); const [x, y, w, h] = co.slice(j, j + 4); j += 4;
            cur = [apply(ctm, x, y), apply(ctm, x + w, y + h), apply(ctm, x, y + h), apply(ctm, x + w, y)]; push(cur); cur = []; }
          else if (op === O.curveTo) { cur.push(apply(ctm, co[j + 4], co[j + 5])); j += 6; }
          else if (op === O.curveTo2 || op === O.curveTo3) { cur.push(apply(ctm, co[j + 2], co[j + 3])); j += 4; }
        }
        push(cur);
      }
    }
    return { hlines, vlines };
  }

  async function readPdf(bytes) {
    const pdfjs = await lib();
    let doc;
    try {
      doc = await pdfjs.getDocument({ data: new Uint8Array(bytes), isEvalSupported: false }).promise;
    } catch (e) {
      if (e && e.name === 'PasswordException') throw fail('PDF_PASSWORD', '암호가 걸린 PDF 는 읽을 수 없습니다.');
      throw fail('PDF_BROKEN', 'PDF 파일을 열지 못했습니다.');
    }
    const pages = [];
    try {
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n);
        const tc = await page.getTextContent();
        const items = tc.items
          .filter((i) => typeof i.str === 'string')
          .map((i) => ({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width }));
        const { hlines, vlines } = rulesOf(pdfjs, await page.getOperatorList());
        pages.push({ items, hlines, vlines });
      }
    } finally {
      doc.destroy();
    }
    return pages;
  }

  // ---- docx(.docx) 읽기 ----
  // 같은 서식을 Word(docx)로 낸 사업계획서도 읽는다. PDF 가 자주 깨져 docx·hwp 로 받자는 요청(2026-12).
  // docx 는 zip 안의 XML(word/document.xml)이라 글자 좌표 대신 표(w:tbl)·문단(w:p)으로 들어 있다.
  // 그래서 표를 PDF 와 똑같은 모양(글자 조각 + 가로·세로 테두리)으로 펴서, PDF 와 같은 규칙(fromPages)
  // 으로 읽는다 — 파서를 둘로 나누지 않으려는 것. 칸 병합은 '테두리 없음'으로 그린다: 가로 병합
  // (gridSpan)은 그 행의 세로선을, 세로 병합(vMerge)은 그 칸의 가로선을 뺀다. 그러면 [별첨] 머리줄의
  // "현물|현금" 선이 아래 반쪽에만 생기는 실제 PDF 와 저절로 같아진다.

  const XML_ENT = (s) => String(s)
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');

  // zip 에서 한 파일의 바이트를 꺼낸다 — 중앙 디렉터리로 찾는다(크기가 믿을 만하다).
  async function unzipEntry(u8, name) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let eo = -1;
    for (let i = u8.length - 22; i >= 0 && i >= u8.length - 22 - 65536; i--) {
      if (dv.getUint32(i, true) === 0x06054b50) { eo = i; break; } // EOCD
    }
    if (eo < 0) throw fail('PDF_BROKEN', '파일을 열지 못했습니다.');
    let p = dv.getUint32(eo + 16, true);     // 중앙 디렉터리 시작
    const n = dv.getUint16(eo + 10, true);   // 항목 수
    for (let k = 0; k < n; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true);
      const csize = dv.getUint32(p + 20, true);
      const fnLen = dv.getUint16(p + 28, true);
      const exLen = dv.getUint16(p + 30, true);
      const cmLen = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      const fn = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + fnLen));
      if (fn === name) {
        const lfn = dv.getUint16(lho + 26, true);
        const lex = dv.getUint16(lho + 28, true);
        const start = lho + 30 + lfn + lex;
        const comp = u8.subarray(start, start + csize);
        if (method === 0) return comp.slice();
        if (method !== 8) throw fail('PDF_BROKEN', '파일을 열지 못했습니다.');
        return inflateRaw(comp);
      }
      p += 46 + fnLen + exLen + cmLen;
    }
    throw fail('PDF_FORM', '사업계획서 내용을 찾지 못했습니다.');
  }

  // raw deflate 풀기 — 브라우저·Node 공용(DecompressionStream)
  async function inflateRaw(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const buf = await new Response(new Blob([bytes]).stream().pipeThrough(ds)).arrayBuffer();
    return new Uint8Array(buf);
  }

  // document.xml → 본문 블록 목록. { t:'p', lines } 또는 { t:'tbl', grid:[twip], rows:[[cell]] }
  // cell: { span, vmerge:'restart'|'cont'|null, lines:[문단줄] }
  function readDocxXml(xml) {
    const bi = xml.indexOf('<w:body');
    const body = bi >= 0 ? xml.slice(bi) : xml;
    const blocks = [];
    // 표·행·칸은 겹쳐 들 수 있다(칸 안에 또 표) — 스택으로 든다. 안쪽 표는 그 칸의 글줄로 편다.
    const tbls = [], rows = [], cells = [];
    const top = (a) => a[a.length - 1] || null;
    let curLines = null, curLine = '', inT = false;
    const tagRe = /<(\/?)(w:[A-Za-z]+)((?:"[^"]*"|[^>"])*)>|([^<]+)/g;
    const attr = (a, name) => { const m = new RegExp(`${name}="([^"]*)"`).exec(a || ''); return m ? m[1] : null; };
    const endPara = () => {
      if (curLines == null) return;
      curLines.push(curLine);
      const cell = top(cells);
      if (cell) cell.lines.push(...curLines);
      else blocks.push({ t: 'p', lines: curLines });
      curLines = null; curLine = '';
    };
    let m;
    while ((m = tagRe.exec(body))) {
      const close = m[1], tag = m[2], a = m[3], text = m[4];
      if (text != null) { if (inT && curLines != null) curLine += XML_ENT(text); continue; }
      const selfClose = /\/\s*$/.test(a);
      if (tag === 'w:tbl') {
        if (close) {
          const tb = tbls.pop();
          if (!tb) continue;
          if (top(cells)) for (const r of tb.rows) for (const c of r) top(cells).lines.push(...c.lines); // 중첩 표 → 칸 글줄
          else blocks.push(tb);
        } else tbls.push({ t: 'tbl', grid: [], rows: [] });
      } else if (tag === 'w:gridCol' && !close) { if (top(tbls)) top(tbls).grid.push(parseInt(attr(a, 'w:w') || '0', 10)); }
      else if (tag === 'w:tr') { if (close) { const r = rows.pop(); if (r && top(tbls)) top(tbls).rows.push(r); } else rows.push([]); }
      else if (tag === 'w:tc') { if (close) { endPara(); const c = cells.pop(); if (c && top(rows)) top(rows).push(c); } else cells.push({ span: 1, vmerge: null, lines: [] }); }
      else if (tag === 'w:gridSpan' && !close) { if (top(cells)) top(cells).span = parseInt(attr(a, 'w:val') || '1', 10); }
      else if (tag === 'w:vMerge' && !close) { if (top(cells)) top(cells).vmerge = attr(a, 'w:val') === 'restart' ? 'restart' : 'cont'; }
      else if (tag === 'w:p') { if (close) endPara(); else { curLines = []; curLine = ''; if (selfClose) endPara(); } }
      else if (tag === 'w:t') { if (close) inT = false; else if (!selfClose) inT = true; }
      else if ((tag === 'w:br' || tag === 'w:cr') && !close) { if (curLines != null) { curLines.push(curLine); curLine = ''; } }
      else if (tag === 'w:tab' && !close) { if (curLines != null) curLine += ' '; }
    }
    return blocks;
  }

  // 본문 블록 → PDF 모양의 쪽(글자 조각 + 테두리). 좌표는 포인트(twip/20)에 맞춘다.
  function docxToPages(blocks) {
    const items = [], hlines = [], vlines = [];
    const ML = 40, CW = 9, PAD = 3, LH = 13, ROWPAD = 5, GAP = 6;
    let y = 100000;
    const emit = (t, x, yy, maxW) => { if (t !== '') items.push({ s: t, x, y: yy, w: Math.min(t.length * CW, maxW) }); };
    for (const blk of blocks) {
      if (blk.t === 'p') {
        for (const ln of blk.lines) { y -= LH; emit(ln, ML, y, 1e9); }
        y -= GAP;
        continue;
      }
      const grid = blk.grid.length ? blk.grid : [10000];
      const ncol = grid.length;
      const colX = [ML];
      for (let i = 0; i < ncol; i++) colX.push(colX[i] + Math.max(14, grid[i] / 20));
      const rows = blk.rows, R = rows.length;
      if (!R) continue;
      // 칸 자리 — occ[r][c] = 그 칸 객체(가로·세로 병합은 같은 객체를 가리킨다)
      const occ = [], cells = [];
      for (let r = 0; r < R; r++) {
        occ[r] = []; let c = 0;
        for (const cd of rows[r]) {
          const span = Math.max(1, cd.span || 1);
          if (cd.vmerge === 'cont' && occ[r - 1] && occ[r - 1][c]) {
            const up = occ[r - 1][c];
            for (let k = 0; k < span && c + k < ncol; k++) occ[r][c + k] = up;
          } else {
            const o = { cStart: c, span, lines: cd.lines || [], rowTop: r };
            cells.push(o);
            for (let k = 0; k < span && c + k < ncol; k++) occ[r][c + k] = o;
          }
          c += span;
        }
        for (let cc = 0; cc < ncol; cc++) if (!occ[r][cc]) occ[r][cc] = { cStart: cc, span: 1, lines: [], rowTop: r };
      }
      // 행 높이 — 그 행에서 시작하는 칸의 줄 수로 잡는다
      const topY = [], botY = [];
      for (let r = 0; r < R; r++) {
        let L = 1;
        for (let c = 0; c < ncol; c++) { const o = occ[r][c]; if (o.rowTop === r) L = Math.max(L, o.lines.length || 1); }
        topY[r] = y; botY[r] = y - (L * LH + ROWPAD); y = botY[r];
      }
      // 칸 글자 — 칸마다 한 번, 시작 행의 위에서부터
      for (const o of cells) {
        const x = colX[o.cStart] + PAD;
        const maxW = colX[Math.min(ncol, o.cStart + o.span)] - colX[o.cStart] - 2 * PAD;
        const ls = o.lines.filter((s) => s !== '');
        for (let i = 0; i < ls.length; i++) emit(ls[i], x, topY[o.rowTop] - LH * (i + 1), maxW);
      }
      // 바깥 테두리
      hlines.push({ y: topY[0], x0: colX[0], x1: colX[ncol] });
      hlines.push({ y: botY[R - 1], x0: colX[0], x1: colX[ncol] });
      vlines.push({ x: colX[0], y0: botY[R - 1], y1: topY[0] });
      vlines.push({ x: colX[ncol], y0: botY[R - 1], y1: topY[0] });
      // 가로선 — 아래 행이 세로로 안 이어진 칸에서만 (세로 병합이면 건너뛴다)
      for (let i = 0; i < R - 1; i++) {
        let c = 0;
        while (c < ncol) {
          if (occ[i][c] !== occ[i + 1][c]) {
            let c2 = c;
            while (c2 + 1 < ncol && occ[i][c2 + 1] !== occ[i + 1][c2 + 1]) c2++;
            hlines.push({ y: botY[i], x0: colX[c], x1: colX[c2 + 1] });
            c = c2 + 1;
          } else c++;
        }
      }
      // 세로선 — 가로로 안 이어진 칸에서만 (가로 병합이면 건너뛴다)
      for (let b = 1; b < ncol; b++) {
        let r = 0;
        while (r < R) {
          if (occ[r][b - 1] !== occ[r][b]) {
            let r2 = r;
            while (r2 + 1 < R && occ[r2 + 1][b - 1] !== occ[r2 + 1][b]) r2++;
            vlines.push({ x: colX[b], y0: botY[r2], y1: topY[r] });
            r = r2 + 1;
          } else r++;
        }
      }
      y -= GAP;
    }
    return [{ items, hlines, vlines }];
  }

  async function readDocxFile(u8) {
    const xml = new TextDecoder('utf-8').decode(await unzipEntry(u8, 'word/document.xml'));
    return docxToPages(readDocxXml(xml));
  }

  // PDF · docx 를 가려 읽는다. zip(docx)은 'PK', PDF 는 '%PDF'.
  async function read(bytes) {
    const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    const pages = u8[0] === 0x50 && u8[1] === 0x4b ? await readDocxFile(u8) : await readPdf(u8);
    if (!pages.some((p) => p.items.some((i) => !isBlank(i.s))))
      throw fail('PDF_EMPTY', '글자를 읽을 수 없는 파일입니다. 스캔본이라면 원본(Word·한글)에서 다시 저장해 올려주세요.');
    return fromPages(pages);
  }

  // ---- 저장 전 정리 ----
  // 정해진 칸만 남기고, 글자가 아닌 값·지나치게 긴 값은 버리거나 자른다.
  function clean(body) {
    const b = body && typeof body === 'object' ? body : {};
    const src = (o) => (o && typeof o === 'object' ? o : {});
    const str = (v, max) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').slice(0, max);
    const info = {};
    for (const f of INFO) info[f.key] = str(src(b.info)[f.key], MAX_INFO).trim();
    const sections = {};
    for (const s of SECTIONS) sections[s.key] = str(src(b.sections)[s.key], MAX_SECTION).replace(/\r\n?/g, '\n');
    // [별첨] 사업비 편성 기준 — [사업비 편성내역 관리] 탭과는 따로 둔다. 모양·계산식만 budget.js 를 빌려 쓴다.
    // 화면에서는 budget 으로 오고, 저장본에서는 sections._budget 에 들어 있다 (표를 따로 만들지 않으려고)
    const raw = b.budget !== undefined ? b.budget : src(b.sections)._budget;
    const bud = raw && typeof raw === 'object' && BS() ? BS().trim(raw) : null;
    return { info, sections, budget: bud && !BS().compute(bud).empty ? bud : null };
  }

  // ---- 등록 전에 다시 볼 곳 ----
  // PDF 를 옮겨 담은 내용이라 비었거나 모양이 이상한 칸이 남을 수 있다. 팀 화면이 그 칸에 표시를 하고,
  // [등록 완료] 때 한 번 더 보여준다. 틀렸다고 막지는 않는다 — 원본이 그렇게 적혀 있을 수도 있어서.
  //   { at: 'info.phone' | 'sections.tech', label, text }
  function checks(raw, opts) {
    const d = clean(raw);
    const o = opts || {};
    const out = [];
    const add = (at, label, text) => out.push({ at, label, text });
    for (const f of INFO) {
      const v = d.info[f.key];
      const at = `info.${f.key}`;
      if (!v) { add(at, f.label, '비어 있어요'); continue; }
      if (f.key === 'headcount' && !/^\d+$/.test(v)) add(at, f.label, '숫자만 적어주세요');
      if (f.key === 'phone' && (v.match(/\d/g) || []).length < 7) add(at, f.label, '전화번호가 맞는지 확인해주세요');
      if (f.key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) add(at, f.label, '이메일 주소가 맞는지 확인해주세요');
      // 서식의 "O / X" 가 고르지 않은 채 그대로 남은 경우
      if (f.key === 'talent' && (!/^[OXox○×]/.test(v) || /[Oo○].*[Xx×]|[Xx×].*[Oo○]/.test(v)))
        add(at, f.label, 'O 또는 X 중 하나로 적어주세요');
    }
    // 기호(™ · 괄호 · 하이픈)는 빼고 견준다 — "Pen-AI™ SMT" 와 "Pen-AI SMT" 는 같은 팀이다
    const bare = (s) => String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
    const team = bare(o.teamName);
    const mine = bare(d.info.teamName);
    if (team && mine && !mine.includes(team) && !team.includes(mine))
      add('info.teamName', '팀명', `우리 팀(${o.teamName})과 이름이 달라요. 맞는지 확인해주세요`);
    for (const s of SECTIONS)
      if (isBlank(d.sections[s.key])) add(`sections.${s.key}`, s.label, '비어 있어요 — 원본을 보고 채워주세요');
    return out;
  }

  // ---- 개발 로그 — PDF 불러오기 결과 요약 ----
  // 사무국 [보안 로그 › 개발 로그] 에 남길 것. 본문 글 · 금액 표 · 연락처는 담지 않고,
  // "어디가 빠졌나" 만 남긴다 (PDF 원본도 보내지 않는다).
  //   ok   — 다 들어감 (한 줄로 넣은 세목은 금액이 맞으니 문제로 치지 않는다)
  //   warn — 빈 본문 칸 · [별첨] 못 찾음 · 못 넣은 세목 · PDF 합계와 다름
  //   fail — PDF 를 아예 못 읽음 (스캔본 · 서식 아님 · 깨진 파일)
  const cut = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);
  function readSummary(r, file, err) {
    const f = { name: cut(file && file.name, 200), size: Math.max(0, Math.round(Number(file && file.size) || 0)) };
    if (err) return { file: f, status: 'fail', error: { code: cut(err.code, 40), message: cut(err.message, 200) } };
    const B = BS();
    const bud = r && r.budget;
    const out = {
      file: f,
      pdfTeam: cut(r && r.info && r.info.teamName, 80),
      missing: ((r && r.missing) || []).slice(0, SECTIONS.length),
      // 내용이 빈 칸 — 제목은 찾았는데 글이 없는 경우도 센다
      empty: SECTIONS.filter((s) => r && r.sections && isBlank(r.sections[s.key])).map((s) => s.key),
      budget: 'none',
      unknown: [], check: [], pdfTotal: null, readTotal: null,
    };
    if (bud && bud.error) { out.budget = 'error'; out.budgetError = cut(bud.error, 120); }
    else if (bud && bud.input) {
      out.budget = 'ok';
      out.unknown = (bud.unknown || []).slice(0, 20).map((u) => ({ item: cut(u.item, 40), sum: Number(u.sum) || 0 }));
      out.check = (bud.check || []).slice(0, 20);
      const calc = B ? B.compute(B.normalize(bud.input)) : null;
      out.readTotal = calc ? calc.total : null;
      out.pdfTotal = bud.pdf ? Number(bud.pdf.sum) || 0 : null;
    }
    const totalOff = out.pdfTotal != null && out.readTotal != null && out.pdfTotal !== out.readTotal;
    out.status = out.empty.length || out.budget !== 'ok' || out.unknown.length || totalOff ? 'warn' : 'ok';
    return out;
  }

  // 서버가 받은 요약을 다시 거른다 — 화면이 보낸 값은 믿지 않고, 아는 칸 · 정해진 길이만 남긴다
  const KEYS = SECTIONS.map((s) => s.key);
  function cleanSummary(x) {
    const v = x && typeof x === 'object' ? x : {};
    const f = v.file || {};
    const keys = (a) => (Array.isArray(a) ? a.filter((k) => KEYS.includes(k)) : []);
    const num = (n) => (n == null || n === '' || !Number.isFinite(Number(n)) ? null : Math.round(Number(n)));
    const out = {
      file: { name: cut(f.name, 200), size: Math.max(0, num(f.size) || 0) },
      status: ['ok', 'warn', 'fail'].includes(v.status) ? v.status : 'warn',
    };
    if (out.status === 'fail') {
      const e = v.error || {};
      out.error = { code: cut(e.code, 40), message: cut(e.message, 200) };
      return out;
    }
    const B = BS();
    const rowKeys = B ? B.ROW_KEYS : [];
    Object.assign(out, {
      pdfTeam: cut(v.pdfTeam, 80),
      missing: keys(v.missing),
      empty: keys(v.empty),
      budget: ['ok', 'none', 'error'].includes(v.budget) ? v.budget : 'none',
      unknown: (Array.isArray(v.unknown) ? v.unknown : []).slice(0, 20)
        .map((u) => ({ item: cut(u && u.item, 40), sum: num(u && u.sum) || 0 })),
      check: (Array.isArray(v.check) ? v.check : []).filter((k) => rowKeys.includes(k)).slice(0, 20),
      pdfTotal: num(v.pdfTotal),
      readTotal: num(v.readTotal),
    });
    if (out.budget === 'error') out.budgetError = cut(v.budgetError, 120);
    return out;
  }

  // 한 칸이라도 적혀 있으면 작성된 문서다
  const isEmpty = (doc) => {
    const d = clean(doc);
    return INFO.every((f) => !d.info[f.key]) && SECTIONS.every((s) => isBlank(d.sections[s.key]));
  };

  // ---- 서식 그대로 그리기 ----
  // 사업계획 변경신청서와 같은 종이 모양(.pcd)을 쓴다. 입력칸은 data-dpin="info.팀명키" 처럼
  // 저장할 자리를 적어 두고, 화면은 그 자리대로 값을 걷어 간다.
  const PH = {
    tech: '우리 팀의 핵심 기술과 경쟁 우위를 적어주세요.\n예) ① 실시간 데이터 연동 기술 …',
    biz: '국내 시장에서 어떻게 사업화할지 적어주세요.',
    dev: '사업 기간 동안의 개발 계획과 과제 해결 방안을 적어주세요.',
    output: '산출물과 국내 기업·기관과의 협업 계획을 적어주세요.',
    social: '이 사업이 만들어낼 사회적 가치를 적어주세요.',
    etc: '팀의 역량, 특장점 등을 적어주세요.',
  };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  function docHtml(raw, opts) {
    const o = opts || {};
    const d = clean(raw);
    const ro = !!o.readonly;
    const dis = o.locked ? ' disabled' : '';
    const none = '<span class="pcd-none">—</span>';
    const line = (k, ph, extra) => ro
      ? `<div class="pcd-val">${esc(d.info[k]) || none}</div>`
      : `<input type="text" class="pcd-in" data-dpin="info.${k}" value="${esc(d.info[k])}"
           placeholder="${esc(ph || '')}" maxlength="${MAX_INFO}"${extra || ''}${dis} />`;
    const body = (s) => ro
      ? `<div class="pcd-val pcd-multi">${esc(d.sections[s.key]) || none}</div>`
      : `<textarea class="pcd-in pdd-area" data-dpin="sections.${s.key}" rows="6"
           placeholder="${esc(PH[s.key] || '')}" maxlength="${MAX_SECTION}"${dis}>${esc(d.sections[s.key])}</textarea>`;

    return `<div class="pcd pdd">
      <h1 class="pcd-title"><span>『K-테크 파이오니어즈 지원 사업』</span><b>글로벌 인재·팀 사업계획서</b></h1>

      <table class="pcd-tb pdd-info">
        <colgroup><col style="width:7%" /><col style="width:11%" /><col style="width:10%" />
          <col style="width:17%" /><col style="width:11%" /><col style="width:19%" />
          <col style="width:8%" /><col style="width:17%" /></colgroup>
        <tbody>
        <tr>
          <th rowspan="3" class="pdd-g">기본<br />정보</th>
          <th colspan="2">팀명</th><td>${line('teamName', '팀명')}</td>
          <th>인원수</th><td class="pdd-unit">${line('headcount', '0', ' inputmode="numeric"')}<span>명</span></td>
          <th>국가</th><td>${line('country', '예: 일본')}</td>
        </tr>
        <tr>
          <th rowspan="2" class="pdd-lead">책임자<small>(팀리더)</small></th>
          <th>성명</th><td>${line('leaderName', '홍길동')}</td>
          <th>휴대전화</th><td>${line('phone', '010-0000-0000', ' inputmode="tel"')}</td>
          <th>인재</th><td>${line('talent', 'O / X')}</td>
        </tr>
        <tr>
          <th>국적</th><td>${line('nationality', '대한민국')}</td>
          <th>이메일</th><td colspan="3">${line('email', 'name@company.com', ' inputmode="email"')}</td>
        </tr>
      </tbody></table>

      <table class="pcd-tb pdd-body"><tbody>
        ${SECTIONS.map((s) => `<tr data-dsec="${s.key}">
          <th>${esc(s.label)}${s.sub ? `<small>(${esc(s.sub)})</small>` : ''}</th>
          <td>${body(s)}</td>
        </tr>`).join('')}
      </tbody></table>
    </div>`;
  }

  // ---- 인쇄 · PDF 저장용 서식 ----
  // 화면의 입력 서식이 아니라 사무국이 나눠 준 Word 원본(A4, 표 테두리, 회색 제목 칸,
  // 노란 머리 칸)과 같은 모양으로 그린다. [별첨] 은 새 쪽에서 시작하고
  // 확약 문구 · 날짜 · 팀 리더 서명 · "정보통신산업진흥원장 귀하" 로 끝난다.
  //   raw  : 사업계획서 입력값 (clean 전이어도 된다)
  //   calc : [별첨] 편성 기준 budget.js compute 결과 (없으면 [별첨] 표는 빈 서식)
  //   opts : { year, date: 'YYYY-MM-DD' }
  function printHtml(raw, calc, opts) {
    const o = opts || {};
    const d = clean(raw);
    const v = (k) => esc(d.info[k]);
    const B = BS();
    const won = (n) => (n ? Number(n).toLocaleString('ko-KR') : '-');
    const pct = (x) => (calc && calc.total ? (x * 100).toFixed(2) : '-');
    const para = (t) => esc(t).replace(/\n/g, '<br />');
    const year = o.year || new Date().getFullYear();
    const day = o.date ? o.date.split('-').map(Number) : null;
    const dateText = day ? `${day[0]}년 ${day[1]}월 ${day[2]}일` : `${year}년&emsp;&emsp;월&emsp;&emsp;일`;

    // 본문 표 — 왼쪽 회색 제목 칸 + 오른쪽 내용
    const info = `<table class="pdp-tb pdp-info">
      <colgroup><col style="width:8.8%" /><col style="width:10.5%" /><col style="width:8.9%" />
        <col style="width:18.8%" /><col style="width:12%" /><col style="width:16.3%" />
        <col style="width:7.4%" /><col style="width:17.3%" /></colgroup>
      <tr><th rowspan="3">기본<br />정보</th><th colspan="2">팀명</th><td>${v('teamName')}</td>
        <th>인원수</th><td class="r">${v('headcount')} 명</td><th>국가</th><td>${v('country')}</td></tr>
      <tr><th rowspan="2">책임자<br />(팀리더)</th><th>성명</th><td>${v('leaderName')}</td>
        <th>휴대전화</th><td>${v('phone')}</td><th>인재</th><td>${v('talent')}</td></tr>
      <tr><th>국적</th><td>${v('nationality')}</td><th>이메일</th><td colspan="3">${v('email')}</td></tr>
    </table>`;
    const body = `<table class="pdp-tb pdp-body">
      <colgroup><col style="width:19%" /><col /></colgroup>
      ${SECTIONS.map((s) => `<tr><th>${esc(s.label)}${s.sub ? `<br />(${esc(s.sub)})` : ''}</th>
        <td class="pdp-text">${para(d.sections[s.key])}</td></tr>`).join('')}
    </table>`;

    // [별첨] 기본정보 — 원본처럼 팀명 · 책임자만 짧게
    const annexInfo = `<table class="pdp-tb pdp-info">
      <colgroup><col style="width:9%" /><col style="width:13%" /><col style="width:11%" />
        <col style="width:22%" /><col style="width:13%" /><col style="width:32%" /></colgroup>
      <tr><th rowspan="3">기본<br />정보</th><th>팀명</th><td colspan="4">${v('teamName')}</td></tr>
      <tr><th rowspan="2">책임자<br />(팀리더)</th><th>성명</th><td>${v('leaderName')}</td>
        <th>휴대전화</th><td>${v('phone')}</td></tr>
      <tr><th>국적</th><td>${v('nationality')}</td><th>이메일</th><td>${v('email')}</td></tr>
    </table>`;

    const c = calc || { gov: 0, inkind: 0, cash: 0, burden: 0, total: 0, share: {}, rows: {} };
    const sh = c.share || {};
    const summary = `<table class="pdp-tb pdp-sum">
      <colgroup><col style="width:16%" /><col style="width:16%" /><col style="width:40%" /><col style="width:28%" /></colgroup>
      <tr><th colspan="4" class="pdp-cap">사업비 총괄표</th></tr>
      <tr><th colspan="2">구분</th><th>금액(원)</th><th>%</th></tr>
      <tr><th colspan="2">정부출연금</th><td class="r">${won(c.gov)}</td><td class="r">${pct(sh.gov)}</td></tr>
      <tr><th rowspan="3">부담금</th><th>현물</th><td class="r">${won(c.inkind)}</td><td class="r">${pct(sh.inkind)}</td></tr>
      <tr><th>현금</th><td class="r">${won(c.cash)}</td><td class="r">${pct(sh.cash)}</td></tr>
      <tr><th>소계</th><td class="r">${won(c.burden)}</td><td class="r">${pct(sh.burden)}</td></tr>
      <tr class="pdp-total"><th colspan="2">합 계</th><td class="r">${won(c.total)}</td><td class="r">${c.total ? '100' : '-'}</td></tr>
    </table>`;

    // 세부 내역 — 적은 세목만, 하나도 없는 목은 첫 세목을 "-" 로 남긴다 (원본 서식처럼 목은 다 보이게)
    const has = (r) => {
      const row = c.rows[r.key];
      return !!(row && row.items && row.items.some((it) => it.sum || it.name));
    };
    const groups = [];
    for (const r of B.ROWS) {
      let g = groups.find((x) => x.name === r.group);
      if (!g) groups.push((g = { name: r.group, rows: [], first: r }));
      if (has(r)) g.rows.push(r);
    }
    const detailRows = groups.map((g) => {
      const rows = g.rows.length ? g.rows : [g.first];
      return rows.map((r, i) => {
        const row = c.rows[r.key] || {};
        const empty = !has(r);
        const basis = empty ? '-' : row.basis ? esc(row.basis).replace(/\n/g, '<br />')
          : row.items.filter((it) => it.sum || it.name).map((it) => esc(B.itemText(r, it))).join('<br />');
        return `<tr>${i === 0 ? `<th rowspan="${rows.length}">${esc(g.name)}</th>` : ''}
          <th>${esc(r.item)}</th><td class="pdp-basis">${basis}</td>
          <td class="r">${empty ? '-' : won(row.gov)}</td><td class="r">${empty ? '-' : won(row.inkind)}</td>
          <td class="r">${empty ? '-' : won(row.cash)}</td><td class="r">${empty ? '-' : won(row.sum)}</td>
          <td class="r">${empty || !c.total ? '-' : ((row.sum / c.total) * 100).toFixed(2)}</td></tr>`;
      }).join('');
    }).join('');
    const detail = `<table class="pdp-tb pdp-detail">
      <colgroup><col style="width:8%" /><col style="width:9%" /><col /><col style="width:12%" />
        <col style="width:11%" /><col style="width:11%" /><col style="width:12%" /><col style="width:6.5%" /></colgroup>
      <tr><th colspan="8" class="pdp-cap pdp-cap-grey">세부 내역(단위 : 원)</th></tr>
      <tr class="pdp-head"><th rowspan="2">목</th><th rowspan="2">세목</th><th rowspan="2">산출내역</th><th rowspan="2">정부출연금</th>
        <th colspan="2">부담금</th><th rowspan="2">소계</th><th rowspan="2">%</th></tr>
      <tr class="pdp-head"><th>현물</th><th>현금</th></tr>
      ${detailRows}
      <tr class="pdp-total"><th colspan="3">합 계</th><td class="r">${won(c.gov)}</td><td class="r">${won(c.inkind)}</td>
        <td class="r">${won(c.cash)}</td><td class="r">${won(c.total)}</td><td class="r">${c.total ? '100' : '-'}</td></tr>
    </table>`;

    return `<div class="pdp">
      <div class="pdp-title"><b>『K-테크 파이오니어즈 지원 사업』</b><span>글로벌 인재·팀 사업계획서</span></div>
      ${info}
      ${body}
      <section class="pdp-annex">
        <p class="pdp-annex-h">[별첨] 사업비 편성 기준</p>
        ${annexInfo}
        ${summary}
        ${detail}
        <p class="pdp-pledge">${year}년 K-테크 파이오니어즈 사업 수행을 위하여 기관부담금을 성실히 납부할 것을 확약하며,
          이를 이행하지 않을 경우 협약의 해약, 사업 참여제한 등의 제재조치를 감수할 것을 확약합니다.</p>
        <p class="pdp-date">${dateText}</p>
        <p class="pdp-sign">팀 리더 : ${v('leaderName') || '&emsp;&emsp;&emsp;&emsp;'}<span class="pdp-sign-gap"></span>(서명/인)</p>
        <p class="pdp-to">정보통신산업진흥원장 귀하</p>
      </section>
    </div>`;
  }

  // 산출내역 한 칸 → 항목 줄 (테스트용 창구)
  const basisOf = (key, text, sum) => basisItems(BS().ROW_BY_KEY[key], text, sum);

  // ---- [별첨] 사업비 편성 기준 (읽기 전용 표) ----
  // 팀 화면 사업계획서 아래와 사무국 화면이 같은 표를 본다 — 두 사람이 같은 종이를 보게.
  // [사업비 편성내역 관리] 탭과는 연동하지 않고, 소계·합계 계산식(budget.js)만 같이 쓴다.
  // 세목 구성비는 원본 [별첨] 처럼 총사업비 대비다 (편성내역 탭은 정부출연금 대비라 다르다).
  //   opts.pending  아직 저장 전 (팀 화면에서 PDF 를 막 불러온 때)
  function annexHtml(calc, opts) {
    const B = BS();
    const o = opts || {};
    const w = (n) => B.won(n);
    const p = (v) => B.pct(v);
    const head = `<div class="pdd-bud-head"><h2 class="pcd-h">[별첨] 사업비 편성 기준</h2></div>
      <p class="pcd-note">※ PDF 에서 불러온 내용입니다. 소계·합계는 사업비 편성내역 표와 같은 방식으로, 구성비는 총사업비 대비로 계산했습니다.
        [사업비 편성내역 관리] 탭과는 따로 관리됩니다.${o.pending ? ' <b>(아직 저장 전)</b>' : ''}</p>`;
    const sum = `<table class="pcd-tb pdd-sum">
      <thead><tr><th colspan="2">구분</th><th>금액(원)</th><th>%</th></tr></thead>
      <tbody>
        <tr><th colspan="2">정부출연금</th><td class="num">${w(calc.gov)}</td><td class="num">${p(calc.share.gov)}</td></tr>
        <tr><th rowspan="3">부담금</th><th>현물</th><td class="num">${w(calc.inkind)}</td><td class="num">${p(calc.share.inkind)}</td></tr>
        <tr><th>현금</th><td class="num">${w(calc.cash)}</td><td class="num">${p(calc.share.cash)}</td></tr>
        <tr><th>소계</th><td class="num">${w(calc.burden)}</td><td class="num">${p(calc.share.burden)}</td></tr>
        <tr class="pdd-total"><th colspan="2">합 계</th><td class="num">${w(calc.total)}</td><td class="num">${p(calc.share.total)}</td></tr>
      </tbody></table>`;
    // 항목이 있는 세목만, 목끼리 묶어서 (원본 [별첨] 처럼)
    const shown = B.ROWS.filter((r) => calc.rows[r.key].items.some((it) => it.sum || it.name));
    const span = {};
    shown.forEach((r) => { span[r.group] = (span[r.group] || 0) + 1; });
    const seen = {};
    const body = shown.map((r) => {
      const v = calc.rows[r.key];
      // PDF 에서 불러온 원문이 있으면 그대로, 없으면(예전 저장본) 항목 줄 문장으로
      const basis = v.basis
        ? v.basis.split('\n').map((l) => `<div>${esc(l)}</div>`).join('')
        : v.items.filter((it) => it.sum || it.name).map((it) => `<div>${esc(B.itemText(r, it))}</div>`).join('');
      const grp = seen[r.group] ? '' : `<td rowspan="${span[r.group]}" class="pdd-grp">${esc(r.group)}</td>`;
      seen[r.group] = true;
      return `<tr>${grp}<td class="pdd-grp">${esc(r.item)}</td><td class="pdd-basis">${basis}</td>
        <td class="num">${w(v.gov)}</td><td class="num">${w(v.inkind)}</td><td class="num">${w(v.cash)}</td>
        <td class="num">${w(v.sum)}</td><td class="num">${p(calc.total ? v.sum / calc.total : 0)}</td></tr>`;
    }).join('');
    const detail = `<div class="pdd-scroll"><table class="pcd-tb pdd-detail">
      <thead>
        <tr><th rowspan="2">목</th><th rowspan="2">세목</th><th rowspan="2">산출내역</th><th rowspan="2">정부출연금</th>
          <th colspan="2">부담금</th><th rowspan="2">소계</th><th rowspan="2">구성비</th></tr>
        <tr><th>현물</th><th>현금</th></tr>
      </thead>
      <tbody>${body}
        <tr class="pdd-total"><th colspan="3">합 계</th><td class="num">${w(calc.gov)}</td>
          <td class="num">${w(calc.inkind)}</td><td class="num">${w(calc.cash)}</td>
          <td class="num">${w(calc.total)}</td><td class="num">${p(1)}</td></tr>
      </tbody></table></div>
      <p class="pcd-cellnote">※ 세부 내역의 구성비는 사업계획서 원본처럼 <b>총사업비 대비</b>(세목 소계 ÷ 총사업비)입니다.
        [사업비 편성내역 관리] 탭의 구성비는 정부출연금 대비라 값이 다릅니다.</p>`;
    return `${head}<h3 class="pdd-sub">사업비 총괄표</h3>${sum}<h3 class="pdd-sub">세부 내역 <small>(단위: 원)</small></h3>${detail}`;
  }

  return { INFO, SECTIONS, MAX_SECTION, read, fromPages, clean, isEmpty, checks, docHtml, printHtml, basisOf, rowOfItem, annexHtml, readSummary, cleanSummary };
});
