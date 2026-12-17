'use strict';
// 사업계획 변경신청서 — 원본 워드 서식(사업계획변경신청_탭.docx)을 그대로 옮긴 곳.
// public/ 에 두어 /assets/plan-change.js 로 서빙되고, server.js 는 require 로 같은 파일을 쓴다.
// (budget.js·won.js 와 같은 방식. 화면이 보낸 값은 서버가 여기서 다시 걸러 저장한다.)
//
// 서식의 네 덩어리
//   0. 유의사항 3줄 (NOTICES)          — 협약서 제7조(협약의 변경)
//   1. 신청기관 정보 (org)             — 법인명 · 사업자등록번호 · 대표자명 · 소재지
//   2. 협약 현황 (pact)                — 과제명 · 협약기간 · 협약금액
//   3. 변경 신청 내용 (items)          — 변경구분 6가지 × [변경 전 · 변경 후 · 변경 사유]
//   4. 확약 + 신청일 + 신청인 (applicant / appliedOn)
//
// ---- 변경구분은 표가 아니라 체크박스다 ----
// 원본 표에서는 변경구분이 '□ 사업화 방안' 처럼 칸 안의 글자였다. 화면에서는 실제
// 체크박스로 두어 무엇을 신청하는지 한눈에 보이게 하고, 체크한 것만 적게 한다.
// 예시 문구는 값이 아니라 placeholder 다 — 회색 이탤릭으로 비쳐 보이되 저장되지 않는다.

(function (root, factory) {
  // 금액 한글 표기는 won.js 를 그대로 쓴다 (서버·팀·사무국이 같은 문장을 만들도록)
  const won = (typeof module === 'object' && module.exports) ? require('./won') : root.WonText;
  const api = factory(won);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PlanChange = api;
})(typeof self !== 'undefined' ? self : this, function (WON) {
  // 공식 양식(공문과 같은 구성)은 letter.js 의 신청사항 목록 · 정리 규칙을 그대로 쓴다.
  // 불러오는 순서에 기대지 않도록 쓸 때 찾는다.
  const LT = () => (typeof module === 'object' && module.exports ? require('./letter')
    : (typeof self !== 'undefined' ? self : this).Letter);
  // 서식 맨 위 유의사항 (원본 표 그대로)
  const NOTICES = [
    '본 서식은 협약서 제7조(협약의 변경)에 따라 사업계획, 협력과제 내용, 사업기간, '
      + '사업비 편성내역 등 협약사항의 변경이 필요한 경우 작성합니다.',
    '참가팀은 변경사항 발생 전(사전) 수행기관이 정한 절차와 기한에 따라 변경을 신청하여 '
      + '사전 승인을 받아야 하며, 수행기관이 별도로 정한 경미한 변경사항은 사후 보고로 갈음할 수 있습니다.',
    '승인 전 임의로 변경사항을 집행할 경우 협약 위반에 해당할 수 있으므로 유의하시기 바랍니다.',
  ];

  // ---- 3. 변경 신청 내용 — 변경구분 6가지 ----
  //   ph      예시 문구(회색 이탤릭 placeholder). 원본 서식의 작성 예시를 그대로 쓴다.
  //   note    체크박스 아래 작은 안내 — 다른 탭에 상세를 함께 반영해야 하는 항목
  //   free    기타처럼 구분 이름을 직접 적는 항목
  const ITEMS = [
    {
      key: 'biz', label: '사업화 방안',
      ph: {
        before: 'AI 기반 이미지 인식 알고리즘 개발 및 시제품 1종 제작',
        after: 'AI 기반 이미지 인식 알고리즘 개발 및 시제품 2종 제작(적용 분야 확대)',
        reason: '해외 파트너사 요청에 따라 적용 분야가 확대되어 시제품 개발 범위를 조정할 필요가 있음',
      },
    },
    {
      key: 'dev', label: '개발계획 (과제 해결 방안)',
      ph: {
        before: '1단계(6~8월) 알고리즘 설계 → 2단계(9~10월) 프로토타입 제작 → 3단계(11~12월) 성능 검증',
        after: '1단계(6~9월) 알고리즘 설계 및 데이터셋 구축 → 2단계(10~11월) 프로토타입 제작 → 3단계(12월) 성능 검증',
        reason: '학습 데이터 수집이 지연되어 1단계 일정이 약 1개월 순연됨에 따라 전체 수행계획을 조정함',
      },
    },
    {
      key: 'output', label: '산출물 및 협업 계획',
      ph: {
        before: '[산출물] MVP(실행파일) 1식, PoC 결과 보고서 1식\n[협업] 협력기관 A와 기술 실증(PoC) 공동 수행',
        after: '[산출물] MVP(실행파일) 1식, 추가 시제품 1종, PoC 결과 보고서 1식\n'
          + '[협업] 협력기관 A·B와 기술 실증(PoC) 및 마케팅 협업 공동 수행',
        reason: '시제품 추가 제작 및 신규 협력기관과의 마케팅 협업이 필요해짐에 따라 산출물 및 협업 계획을 조정함',
      },
    },
    {
      key: 'budget', label: '사업비 편성내역',
      note: '정부지원금과 기업부담금 합산액 기준으로 작성하고, '
        + '[사업비 편성내역 관리] 탭에 상세 내용을 반영해주세요.',
      ph: {
        before: '- 인건비 80,000,000원\n- 자산취득비 7,000,000원',
        after: '- 인건비 65,000,000원\n- 자산취득비 25,000,000원',
        reason: '시제품 제작용 3D프린터 추가 구입이 필요하여 기자재비를 증액하고 인건비를 조정함',
      },
    },
    {
      key: 'people', label: '참여인력',
      note: '[참여 인력] 탭에 상세 내용을 반영해주세요.',
      ph: {
        before: '대표이사 ○○○\nCTO △△△ (2명)',
        after: '대표이사 ○○○, CTO △△△, 마케팅 담당 ☆☆☆ (3명)',
        reason: '사업 확대에 따라 마케팅 전담 인력을 신규 채용하여 참여인력에 추가함',
      },
    },
    {
      key: 'etc', label: '기타', free: true, freeHint: '변경할 항목을 적어주세요 (예: 사업기간)',
      ph: { before: '-', after: '-', reason: '(해당 시 구체적으로 기재)' },
    },
  ];

  const KEYS = ITEMS.map((i) => i.key);
  const byKey = (k) => ITEMS.find((i) => i.key === k) || null;

  // 협약 현황의 기본값 — 팀마다 다른 건 금액뿐이라 나머지는 채워둔다
  const PACT = { title: 'K-테크 파이오니어즈', from: '2026-06-08', to: '2026-12-31' };

  const str = (v, max) => String(v == null ? '' : v).slice(0, max || 2000).trim();
  // 여러 줄 칸은 줄바꿈을 지운다 — 표의 한 칸이 아니라 문단이라 그대로 남긴다
  const text = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').slice(0, max || 4000).trim();
  const num = (v) => {
    const n = Math.floor(Number(String(v == null ? '' : v).replace(/[^0-9.-]/g, '')) || 0);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };
  // YYYY-MM-DD 만 통과시킨다 (달력 칸이 아닌 값이 들어오는 걸 막는다)
  const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');

  function blankItem() {
    return { on: false, label: '', before: '', after: '', reason: '' };
  }

  function blank() {
    const items = {};
    KEYS.forEach((k) => { items[k] = blankItem(); });
    return {
      org: { corp: '', bizNo: '', ceo: '', parentLoc: '', subLoc: '' },
      pact: { title: PACT.title, from: PACT.from, to: PACT.to, amount: 0 },
      items,
      // 공식 양식 — 공문과 같은 구성 { kind: 'approval'|'notice', picks, rows:[{key,title,before,after,reason}] }.
      // 저장할 때는 items 칸(jsonb) 안 _official 에 같이 넣는다 (packItems) — 표를 새로 만들지 않으려고.
      official: blankOfficial(),
      applicant: '',
      appliedOn: '',
    };
  }
  function blankOfficial() {
    return { kind: 'approval', picks: [], rows: [] };
  }
  function normOfficial(raw) {
    const L = LT();
    if (!raw || !L) return blankOfficial();
    const d = L.normalize({ kind: raw.kind, picks: raw.picks, rows: raw.rows });
    return { kind: d.kind, picks: d.picks, rows: d.rows };
  }
  // 공식 양식으로 적었는가 — 신청사항을 하나라도 골랐으면 그 내용이 이 신청서의 내용이다
  const isOfficial = (input) => !!(input && input.official && input.official.picks && input.official.picks.length);
  // DB 의 items 칸에 넣을 모양 — 기존 양식 구분 6가지 + 공식 양식
  function packItems(input) {
    const d = normalize(input);
    return { ...d.items, _official: d.official };
  }

  // 저장된 값 / 화면이 보낸 값 → 늘 같은 모양으로. 없는 칸은 빈 칸으로 채운다.
  function normalize(raw) {
    const d = blank();
    const r = raw || {};
    const org = r.org || {};
    d.org = {
      // 사업자등록번호는 10자리면 000-00-00000 으로 맞춰 둔다 —
      // 서식 문서라 팀마다 다른 모양으로 남으면 사무국이 다시 손봐야 한다.
      // (자릿수가 다른 해외 법인 번호는 적은 그대로 둔다)
      corp: str(org.corp, 120), bizNo: bizNo(str(org.bizNo, 30)), ceo: str(org.ceo, 60),
      parentLoc: str(org.parentLoc, 200), subLoc: text(org.subLoc, 500),
    };
    const pact = r.pact || {};
    d.pact = {
      title: str(pact.title, 120) || PACT.title,
      from: date(pact.from) || PACT.from,
      to: date(pact.to) || PACT.to,
      amount: num(pact.amount),
    };
    const items = r.items || {};
    KEYS.forEach((k) => {
      const it = items[k] || {};
      d.items[k] = {
        on: !!it.on,
        label: byKey(k).free ? str(it.label, 60) : '',
        before: text(it.before), after: text(it.after), reason: text(it.reason),
      };
    });
    d.official = normOfficial(r.official || (r.items && r.items._official));
    d.applicant = str(r.applicant, 60);
    d.appliedOn = date(r.appliedOn);
    return d;
  }

  // 저장용 — 체크하지 않은 구분의 글은 남기지 않는다.
  // (체크를 풀었는데 예전 글이 신청서에 그대로 실려 나가는 일을 막는다)
  function trim(raw) {
    const d = normalize(raw);
    KEYS.forEach((k) => {
      if (!d.items[k].on) d.items[k] = blankItem();
    });
    return d;
  }

  // 체크한 구분만 골라낸다 (화면·메일·관리자 화면이 같은 순서로 읽는다)
  // 공식 양식으로 적은 신청서는 신청사항 줄이 곧 구분이다 (name = 줄 이름)
  function chosen(input) {
    const d = normalize(input);
    if (isOfficial(d))
      return d.official.rows.map((r) => ({ key: r.key, official: true, label: r.title, name: r.title,
        on: true, before: r.before, after: r.after, reason: r.reason }));
    return ITEMS.filter((i) => d.items[i.key].on)
      .map((i) => ({ ...i, ...d.items[i.key], name: i.free ? (d.items[i.key].label || '기타') : i.label }));
  }

  // 제출할 수 있는 상태인가. 못 내는 이유 한 줄을 돌려준다(없으면 null).
  // 저장(임시저장)은 언제든 되고, 이 검사는 [신청서 제출] 에서만 건다.
  function submitError(input) {
    const d = normalize(input);
    if (!d.org.corp) return '신청기관 정보의 법인명을 적어주세요.';
    if (!d.org.bizNo) return '신청기관 정보의 사업자등록번호를 적어주세요.';
    if (!d.org.ceo) return '신청기관 정보의 대표자명을 적어주세요.';
    if (!d.pact.amount) return '협약 현황의 협약금액을 적어주세요.';
    const picked = chosen(d);
    if (!picked.length) return isOfficial(d) || !ITEMS.some((i) => d.items[i.key].on)
      ? '신청사항을 하나 이상 골라주세요.' : '변경하려는 구분을 하나 이상 체크해주세요.';
    for (const p of picked) {
      if (p.official) {
        if (!p.before) return `[${p.name}] 의 변경 전 내용을 적어주세요.`;
        if (!p.after) return `[${p.name}] 의 변경 후 내용을 적어주세요.`;
        if (!p.reason) return `[${p.name}] 의 사유를 적어주세요.`;
        continue;
      }
      if (p.free && !p.label) return '기타 항목은 변경할 내용의 이름을 적어주세요.';
      if (!p.before) return `[${p.name}] 의 변경 전 내용을 적어주세요.`;
      if (!p.after) return `[${p.name}] 의 변경 후 내용을 적어주세요.`;
      if (!p.reason) return `[${p.name}] 의 변경 사유를 적어주세요.`;
    }
    if (!d.applicant) return '신청인(참가팀 대표자) 이름을 적어주세요.';
    return null;
  }

  // 사업자등록번호 000-00-00000 — 적는 사람이 하이픈을 넣든 말든 같게 보이게 한다
  function bizNo(v) {
    const n = String(v || '').replace(/[^0-9]/g, '').slice(0, 10);
    if (n.length !== 10) return String(v || '');
    return `${n.slice(0, 3)}-${n.slice(3, 5)}-${n.slice(5)}`;
  }

  // 2026-08-27 → "2026년 8월 27일" (확약문 아래 신청일)
  function dateKo(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
    if (!m) return '';
    return `${m[1]}년 ${Number(m[2])}월 ${Number(m[3])}일`;
  }

  // 협약금액 한 줄 — 서식 원문의 표기 그대로 "일금 270,000,000원(금이억칠천만원)"
  function amountText(n) {
    const v = Math.floor(Number(n) || 0);
    if (!v) return '';
    return `일금 ${WON.won(v)}(금${WON.koWon(v)})`;
  }

  // ==================== 문서 렌더 ====================
  // 원본 워드 서식을 그대로 옮긴 HTML. 팀 화면(입력 가능)과 사무국 화면(읽기 전용)이
  // 같은 함수를 쓴다 — 두 사람이 같은 종이를 보게 하려는 것이다.
  //   opts.readonly  칸 대신 적힌 글자만 (사무국 · 지난 이력)
  //   opts.locked    칸은 그대로 두되 손대지 못하게 (검토 중 · 승인된 신청서)
  //   opts.teamName  1번 표의 팀 명 (팀은 고르는 값이 아니다)
  //   opts.year      제목의 연도
  //   opts.status    이 신청서의 상태. 넘기면 팀이 바꾼 곳에 색이 붙는다 —
  //                  승인 전(작성 중·검토 중·보완 요청)은 파란색 + [승인 전] 표시,
  //                  승인되면 색을 걷고 [승인] 으로 바꾼다. 팀도 사무국도 종이만 보고
  //                  "이건 아직 승인 안 난 변경" 을 가려낼 수 있게 하려는 것이다.
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

  function docHtml(raw, opts) {
    const o = opts || {};
    const d = normalize(raw);
    const ro = !!o.readonly;
    const dis = o.locked ? ' disabled' : '';
    const year = o.year || new Date().getFullYear();
    // 상태를 안 넘긴 곳(인쇄용 등)은 색을 칠하지 않는다 — 지금까지 보던 모습 그대로.
    const done = o.status === 'approved';
    const pend = !!o.status && !done;

    // 한 칸 = 읽기 전용이면 적힌 글자, 아니면 입력칸. 표 안에서 칸을 꽉 채운다.
    const line = (path, v, ph, extra) => ro
      ? `<div class="pcd-val">${esc(v) || '<span class="pcd-none">—</span>'}</div>`
      : `<input type="text" class="pcd-in" data-pin="${path}" value="${esc(v)}"
           placeholder="${esc(ph || '')}"${extra || ''}${dis} />`;
    const area = (path, v, ph, rows) => ro
      ? `<div class="pcd-val pcd-multi">${esc(v) || '<span class="pcd-none">—</span>'}</div>`
      : `<textarea class="pcd-in" data-pin="${path}" rows="${rows || 3}"
           placeholder="${esc(ph || '')}"${dis}>${esc(v)}</textarea>`;

    // ---- 3. 변경 신청 내용 ----
    // 여기만 표가 아니다. 원본 서식은 4열 표지만, 표 안에서 변경 전·후를 읽는 건 힘들다.
    // 변경 구분은 체크박스로 두고, 체크한 것만 [변경 전 → 변경 후]와 사유를 펼쳐 보여준다.
    const itemBlock = (def) => {
      const v = d.items[def.key];
      const off = !v.on;
      const lock = off || o.locked ? ' disabled' : '';
      const name = def.free && v.label ? v.label : def.label;
      const box = ro
        ? `<span class="pcd-box${v.on ? ' on' : ''}">${v.on ? '☑' : '□'}</span>`
        : `<input type="checkbox" data-pcheck="${def.key}"${v.on ? ' checked' : ''}${dis} />`;

      // 읽는 쪽(사무국·지난 이력)에서는 체크하지 않은 구분을 한 줄로 접어둔다
      if (ro && !v.on)
        return `<div class="pcd-item"><div class="pcd-check">${box}
          <span class="pcd-kind-name">${esc(def.label)}</span></div></div>`;

      const fld = (f, label, rows) => `<div class="pcd-fld pcd-f-${f}">
          <span class="pcd-lb">${label}</span>
          ${ro
            ? `<div class="pcd-val pcd-multi">${esc(v[f]) || '<span class="pcd-none">—</span>'}</div>`
            : `<textarea class="pcd-in" data-pin="items.${def.key}.${f}" rows="${rows}"
                 placeholder="${esc(def.ph[f])}"${lock}>${esc(v[f])}</textarea>`}
        </div>`;

      // 체크한 구분에만 붙는 표시. 승인 전에는 파란 [승인 전], 승인되면 [승인] 이 된다.
      const flag = !v.on || !o.status ? ''
        : done
          ? '<span class="pcd-flag ok">승인</span>'
          : '<span class="pcd-flag">승인 전</span>';

      // 구분 이름까지 label 로 감싼다 — 글자를 눌러도 체크가 켜지게.
      // (기타의 '변경할 항목' 칸은 label 밖에 둔다. 안에 두면 그 칸을 누를 때마다 체크가 뒤집힌다)
      return `<div class="pcd-item${v.on ? ' on' : ''}" data-pitem="${def.key}">
        <div class="pcd-check">
          ${ro
            ? `${box}<span class="pcd-kind-name">${esc(name)}</span>`
            : `<label class="pcd-checkbox">${box}
                 <span class="pcd-kind-name">${esc(name)}</span></label>`}
          ${flag}
          ${def.free && !ro
            ? `<input type="text" class="pcd-in pcd-free" data-pin="items.${def.key}.label"
                 value="${esc(v.label)}" placeholder="${esc(def.freeHint || '')}"
                 maxlength="60"${lock} />`
            : ''}
          ${def.note ? `<span class="pcd-kind-note">${esc(def.note)}</span>` : ''}
        </div>
        <div class="pcd-item-body"${v.on ? '' : ' hidden'}>
          <div class="pcd-ba">
            ${fld('before', '변경 전', 4)}
            <span class="pcd-arrow" aria-hidden="true">→</span>
            ${fld('after', '변경 후', 4)}
          </div>
          ${fld('reason', '변경 사유', 3)}
        </div>
      </div>`;
    };

    // 협약금액 — 숫자를 적으면 괄호 안 한글이 그 자리에서 따라 바뀐다
    const amountCell = ro
      ? `<div class="pcd-val">${esc(amountText(d.pact.amount)) || '<span class="pcd-none">—</span>'}</div>`
      : `<span class="pcd-amt">일금
          <input type="text" inputmode="numeric" class="pcd-in pcd-amt-num" id="pcAmount"
            data-pin="pact.amount" value="${d.pact.amount ? WON.won(d.pact.amount).replace('원', '') : ''}"
            placeholder="270,000,000" maxlength="20"${dis} />원<span
            class="pcd-amt-ko" id="pcAmtWrap"${d.pact.amount ? '' : ' hidden'}>(금<span
            id="pcAmtKo">${esc(d.pact.amount ? WON.koWon(d.pact.amount) : '')}</span>)</span></span>`;

    const dateCell = (path, v) => ro
      ? esc(v || '—')
      : `<input type="date" class="pcd-in pcd-date" data-pin="${path}" value="${esc(v)}"${dis} />`;

    return `<div class="pcd${pend ? ' pcd-pending' : ''}${done ? ' pcd-approved' : ''}">
      <h1 class="pcd-title"><span>${esc(year)}년도 K-테크 파이오니어즈</span><b>사업(협약)변경신청서</b></h1>

      <table class="pcd-tb pcd-notice"><tbody><tr><td>
        ${NOTICES.map((n) => `<p>※ ${esc(n)}</p>`).join('')}
      </td></tr></tbody></table>

      <h2 class="pcd-h">1. 신청기관 정보</h2>
      <table class="pcd-tb pcd-org"><tbody>
        <tr>
          <th>팀 명</th><td>${ro
            ? `<div class="pcd-val">${esc(o.teamName || '')}</div>`
            : `<input type="text" class="pcd-in" value="${esc(o.teamName || '')}" disabled />`}</td>
          <th>법인명</th><td>${line('org.corp', d.org.corp, '예: 주식회사 뉴런에이아이')}</td>
        </tr>
        <tr>
          <th>사업자등록번호</th><td>${line('org.bizNo', d.org.bizNo, '000-00-00000')}</td>
          <th>대표자명</th><td>${line('org.ceo', d.org.ceo, '예: 홍길동')}</td>
        </tr>
        <tr>
          <th>모회사 소재지<br />(국가/도시)</th>
          <td colspan="3">${line('org.parentLoc', d.org.parentLoc, '(해당 시 작성) 예: 미국 / 샌프란시스코')}</td>
        </tr>
        <tr>
          <th>자회사 및<br />지사 소재지<br />(국가/도시)</th>
          <td colspan="3">${area('org.subLoc', d.org.subLoc,
            '(본 프로그램을 위해 신규 설립한 법인 외 자회사 및 지사를 모두 기재해주세요)', 2)}</td>
        </tr>
      </tbody></table>

      <h2 class="pcd-h">2. 협약 현황</h2>
      <table class="pcd-tb pcd-pact"><tbody>
        <tr><th>협약과제명</th><td>${line('pact.title', d.pact.title, 'K-테크 파이오니어즈')}</td></tr>
        <tr><th>협약기간</th><td class="pcd-period">
          ${dateCell('pact.from', d.pact.from)} <span>～</span> ${dateCell('pact.to', d.pact.to)}
        </td></tr>
        <tr><th>협약금액</th><td>
          ${amountCell}
          <p class="pcd-cellnote">※ 정부지원금 총액이 아닌 협약금액의 총액을 기재해야 합니다.</p>
        </td></tr>
      </tbody></table>

      <h2 class="pcd-h">3. 변경 신청 내용</h2>
      <p class="pcd-note">※ 해당하는 변경구분에 표시(☑)하고, 변경 전·후 내용과 변경 사유를 구체적으로 기재합니다.
        ${ro ? '' : '<em>회색 이탤릭 글씨는 작성 예시이며 저장되지 않습니다.</em>'}</p>
      ${pend
        ? `<p class="pcd-legend"><span class="pcd-flag">승인 전</span>
             파란색으로 표시된 항목이 이번에 신청한 변경 내용입니다.
             운영사무국이 승인하면 이 표시가 사라집니다.</p>`
        : ''}
      ${done
        ? `<p class="pcd-legend ok"><span class="pcd-flag ok">승인</span>
             아래 항목은 운영사무국의 승인을 받은 변경 내용입니다.</p>`
        : ''}
      ${isOfficial(d) ? officialHtml(d.official, { done, pend }) : `<div class="pcd-items">${ITEMS.map(itemBlock).join('')}</div>`}

      <div class="pcd-foot">
        <p class="pcd-pledge">본인은 위와 같이 사업(협약) 변경을 신청하며, 신청 내용이 사실과 다름없음을 확인합니다.</p>
        <p class="pcd-date">${esc(dateKo(d.appliedOn) || dateKo(o.today) || '')}</p>
        <p class="pcd-sign">신청인(참가팀 대표자) :
          ${ro
            ? `<b>${esc(d.applicant) || '—'}</b>`
            : `<input type="text" class="pcd-in pcd-signin" data-pin="applicant"
                 value="${esc(d.applicant)}" placeholder="대표자 성명" maxlength="60"${dis} />`}
          <span>(서명 또는 인)</span></p>
        <p class="pcd-to">㈜멋쟁이사자처럼 귀중</p>
      </div>
    </div>`;
  }

  // 공식 양식 내용 — 공문의 신청 구분 · 신청사항 · 세부 신청 내용 표와 같은 모양 (읽기 전용)
  function officialHtml(off, st) {
    const L = LT();
    const nl = (v) => esc(v).replace(/\n/g, '<br />') || '<span class="pcd-none">—</span>';
    const flag = st && st.done ? '<span class="pcd-flag ok">승인</span>'
      : st && st.pend ? '<span class="pcd-flag">승인 전</span>' : '';
    // 공문 종이처럼 구분마다 [신청 구분 · 신청(통보)사항 · 표] 한 블록, 번호는 블록마다 1 부터
    return `<div class="pcd-off">
      ${L.groups(off).map((g, gi) => `
      <p class="pcd-off-line"><b>신청 구분</b> ${esc(L.GUIDE[g.kind].name)} ${gi === 0 ? flag : ''}</p>
      <p class="pcd-off-line"><b>${g.kind === 'notice' ? '통보사항' : '신청사항'}</b></p>
      <ul class="pcd-off-picks">${g.picks.map((k) => `<li>${esc(L.byKey(k).label)}</li>`).join('')}</ul>
      <table class="pcd-tb pcd-off-tb">
        <thead><tr><th>변경 전</th><th>변경 후</th><th>사유</th></tr></thead>
        <tbody>${g.rows.map((r, i) => `<tr>
          <td><b>${i + 1}. ${esc(r.title)}</b><br />${nl(r.before)}</td>
          <td><b>${i + 1}. ${esc(r.title)}</b><br />${nl(r.after)}</td>
          <td><b>${i + 1}. ${esc(r.title)}</b><br />${nl(r.reason)}</td></tr>`).join('')}</tbody>
      </table>`).join('')}
    </div>`;
  }

  const STATUS_KO = {
    draft: '작성 중',
    submitted: '검토 중',
    approved: '승인',
    needs_fix: '보완 요청',
  };
  // 팀이 손댈 수 있는 상태 — 검토 중이거나 승인된 신청서는 잠긴다
  const editable = (status) => status === 'draft' || status === 'needs_fix';

  return {
    NOTICES, ITEMS, KEYS, PACT, STATUS_KO,
    blank, normalize, trim, chosen, submitError, bizNo, dateKo, editable, byKey,
    amountText, docHtml, blankOfficial, isOfficial, packItems, officialHtml,
  };
});
