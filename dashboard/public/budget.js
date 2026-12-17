'use strict';
// 사업비 편성내역 관리 — 엑셀 원본의 계산식을 그대로 옮긴 곳.
// public/ 에 두어 /assets/budget.js 로 서빙되고, server.js 는 require 로 같은 파일을 쓴다.
// (won.js·filename.js 와 같은 방식. 화면이 보낸 합계는 믿지 않고 서버가 다시 계산한다.)
//
// 원본 시트의 셀 ↔ 이 파일의 값
//   1. 사업비 총괄표 — 이제 전부 계산값이다. 사람이 적지 않는다.
//     C6  정부출연금 = K28   O6 = C6/$C$10
//     C7  부담금 현물 = L28  O7 = C7/$C$10
//     C8  부담금 현금 = M28  O8 = C8/$C$10
//     C9  부담금 소계 = C7+C8         O9  = C9/$C$10
//     C10 합 계      = C6+C9          O10 = C10/$C$10
//   2. 사업비 세부 편성내역 (17행부터, 세목마다 항목을 여러 줄 적는다)
//     C~J 산출근거(항목별 내역) — 항목명 · 직책 · 단가 · 수량 · 산정단위
//     N   소계         = E*G*I          (단가 × 수량 × 산정단위)
//     K   정부출연금   = N - L - M      (소계에서 기업부담금을 뺀 나머지)
//     L·M 기업부담금 현물 · 현금        (팀이 적는다)
//     O   정부출연금 비율 = 세목 K합 / $K$28
//     28행 합계 = SUM(각 열)
//   3. 비목별 편성 한도 자동점검
//
// ---- 정부출연금은 적는 값이 아니라 남는 값이다 ----
// 예전에는 세목마다 정부출연금·현물·현금을 따로 적었다. 그러면 인건비처럼 대상자별로
// 적는 자리에서 적은 금액이 전부 정부출연금으로 잡혀, 기업이 부담하기로 한 몫까지
// 국고에서 나가는 것처럼 보였다.
// 이제는 항목마다 "얼마짜리인지(소계)" 와 "그중 기업이 얼마를 대는지(현물·현금)" 만 적고,
// 정부출연금은 그 차액으로 자동 감액된다. 적는 사람이 두 번 셈하지 않아도 되고,
// 총괄표는 이 값들을 그대로 더해 스스로 채워진다.

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BudgetSheet = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // 수량·산정단위 칸에서 고를 수 있는 단위 (엑셀 H·J 열)
  const UNITS = ['회', '건', '개', '개월', '인', '식'];

  // ---- 세부 편성내역의 세목 11줄 (엑셀 17~27행) ----
  // group 이 같은 줄끼리는 화면에서 '목' 칸을 세로로 합친다 (엑셀 A17:A19 · A20:A24 병합).
  //   personnel 인건비 계열 — 산출근거가 [성명 · 직책 · 월 급여 × 참여 개월 수 × 참여율(%)] 이다
  //   tip       세목 이름에 마우스를 올렸을 때 뜨는 설명 — 이름만으로는 무엇을 넣는 자리인지 모르는 세목
  //   nameHint  항목명 칸의 예시   qtyUnit·rateUnit 새 항목을 만들 때의 기본 단위
  const ROWS = [
    { key: 'personnel', group: '인건비', item: '보수', personnel: true,
      nameHint: '홍길동', roleHint: '대표' },
    { key: 'personnelReg', group: '인건비', item: '상용임금', personnel: true,
      nameHint: '홍길동', roleHint: '단기계약직' },
    { key: 'personnelDay', group: '인건비', item: '일용임금', personnel: true,
      nameHint: '홍길동', roleHint: '아르바이트' },
    { key: 'supplies', group: '운영비', item: '일반수용비',
      tip: '사무용품비 · 수수료 및 사용료 · 세미나/컨퍼런스 참가등록비처럼 '
        + '사업을 굴리는 데 드는 일반 경비',
      nameHint: '사무용품비', qtyUnit: '회', rateUnit: '식' },
    { key: 'utilities', group: '운영비', item: '공공요금·제세',
      tip: 'AWS 등 서버·스토리지·데이터 전송 이용료, OpenAI·Claude API 등 '
        + '사용량에 따라 과금되는 클라우드·API 이용료',
      nameHint: 'AWS 서버 사용료', qtyUnit: '개월', rateUnit: '식' },
    { key: 'rent', group: '운영비', item: '임차료',
      tip: 'ChatGPT·Claude 월 구독료, GitHub Team·Enterprise 등 '
        + '기간 또는 계정 단위 소프트웨어·플랫폼 구독료, 행사장·장비 대관료',
      nameHint: 'GPU 임차료', qtyUnit: '개월', rateUnit: '식' },
    { key: 'materials', group: '운영비', item: '재료비',
      nameHint: '○○센서', qtyUnit: '개', rateUnit: '식' },
    { key: 'service', group: '운영비', item: '일반(연구)용역비',
      // 예전 이름 · 팀마다 달리 적은 이름 — PDF 불러오기에서 같은 세목으로 읽는다
      aliases: ['일반용역비', '연구용역비'],
      nameHint: '○○제작 외주용역', qtyUnit: '건', rateUnit: '식' },
    { key: 'travel', group: '여비', item: '국내여비',
      nameHint: '○○출장 여비', qtyUnit: '회', rateUnit: '인' },
    { key: 'promotion', group: '업무추진비', item: '사업추진비',
      nameHint: '회의비', qtyUnit: '회', rateUnit: '인' },
    { key: 'asset', group: '유형자산', item: '자산취득비',
      nameHint: '노트북', qtyUnit: '개', rateUnit: '식' },
  ];
  const ROW_KEYS = ROWS.map((r) => r.key);
  const ROW_BY_KEY = {};
  for (const r of ROWS) ROW_BY_KEY[r.key] = r;

  // ---- 정부출연금 비율을 '목' 단위로 묶어 보는 곳 ----
  // 인건비는 보수·상용임금·일용임금 셋으로 나뉘어 있지만 편성 한도도, 사무국이 보는 눈도
  // '인건비' 한 덩어리다. 셋을 따로 나누면 각각 20%씩이라 60% 한도에 걸리는지 한눈에 안 보인다.
  // 그래서 비율은 셋을 합쳐 한 칸으로 보여준다 — 원본 엑셀도 O17:O19 를 병합해 그렇게 쓴다.
  // 운영비는 세목마다 성격이 달라(수용비·공공요금·임차료…) 원본대로 세목별로 둔다.
  const SHARE_GROUPS = ['인건비'];
  const isGroupShare = (group) => SHARE_GROUPS.indexOf(group) >= 0;

  // 항목 줄 — 화면에서 세목마다 한 줄로 시작하고, 이만큼까지 늘릴 수 있다.
  const ITEM_MIN = 1;
  const ITEM_MAX = 30;

  // ---- 비목별 편성 한도 자동점검 (엑셀 32~40행) ----
  // dir: 'max' 기준 이내여야 함 / 'min' 기준 이상이어야 함
  // unit: 'pct' 비율 / 'won' 금액
  //
  // 비목 한도는 전부 "그 비목의 정부출연금 / 정부출연금 총액" 으로 본다.
  // 사무국이 확인해야 하는 것은 국고가 어디에 얼마나 쏠렸는지이지, 기업부담금까지
  // 포함한 비율이 아니다. (인건비 60% 한도도 정부출연금 기준이다)
  const GOV_CAP = 200000000; // 정부출연금 최대 2억원
  const CHECKS = [
    { key: 'govTotal', label: '정부출연금 총액', basis: '2억원 이하',
      limit: GOV_CAP, dir: 'max', unit: 'won',
      num: (c) => c.gov, den: () => 1 },
    { key: 'govShare', label: '정부출연금 / 총사업비', basis: '75% 이내', limit: 0.75, dir: 'max',
      num: (c) => c.gov, den: (c) => c.total },
    { key: 'burdenShare', label: '기업부담금 / 총사업비', basis: '25% 이상', limit: 0.25, dir: 'min',
      num: (c) => c.burden, den: (c) => c.total },
    { key: 'cashShare', label: '현금부담금 / 기업부담금', basis: '10% 이상', limit: 0.10, dir: 'min',
      num: (c) => c.cash, den: (c) => c.burden },
    // 인건비는 세목이 셋(보수·상용임금·일용임금)이라 '목' 전체를 더해서 본다
    { key: 'personnelShare', label: '인건비 / 정부출연금', basis: '60% 이내', limit: 0.60, dir: 'max',
      num: (c) => c.groups['인건비'], den: (c) => c.gov },
    { key: 'rentShare', label: '임차료 / 정부출연금', basis: '60% 이내', limit: 0.60, dir: 'max',
      num: (c) => c.rows.rent.gov, den: (c) => c.gov },
    // 사무국 원본 엑셀·가이드에는 없던 줄 — 2026-11 사무국이 "재료비도 정부출연금 60% 이내" 로 확정
    { key: 'materialsShare', label: '재료비 / 정부출연금', basis: '60% 이내', limit: 0.60, dir: 'max',
      num: (c) => c.rows.materials.gov, den: (c) => c.gov },
    { key: 'serviceShare', label: '일반(연구)용역비 / 정부출연금', basis: '25% 이내', limit: 0.25, dir: 'max',
      num: (c) => c.rows.service.gov, den: (c) => c.gov },
    { key: 'promotionShare', label: '사업추진비 / 정부출연금', basis: '5% 이내', limit: 0.05, dir: 'max',
      num: (c) => c.rows.promotion.gov, den: (c) => c.gov },
    { key: 'assetShare', label: '자산취득비 / 정부출연금', basis: '20% 이내', limit: 0.20, dir: 'max',
      num: (c) => c.rows.asset.gov, den: (c) => c.gov },
  ];

  const VERDICT_KO = { ok: '적합', over: '초과', under: '미달', na: '입력 전' };

  // 금액은 원 단위 정수. 붙여넣은 쉼표·원 표시를 걷어내고 음수·비정상 값을 막는다.
  const MAX_AMOUNT = 999999999999; // 조 단위에서 자른다 (오타로 0을 더 붙인 값 방지)
  function money(v) {
    const n = Math.floor(Number(String(v == null ? 0 : v).replace(/[^\d.-]/g, '')) || 0);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(n, MAX_AMOUNT);
  }
  // 수량 · 참여 개월 수 · 참여율 — 소수점 열째 자리까지 (2.7인 · 참여율 62.5% · 0.3333333333식)
  // 2026-11 사무국 요청: 팀이 안분 비율을 그대로 적을 수 있게 둘째 자리 반올림을 열째 자리로 늘림
  const DECIMALS = 10;
  const roundDec = (n) => Number(n.toFixed(DECIMALS));
  // 숫자를 글자로 — 사람이 적은 그대로(String)를 쓰되, 지수 표기만 펼친다.
  // String(0.0000001) 은 "1e-7" 이라 글자로 걸러내면 17 이 된다.
  const numText = (v) => {
    if (typeof v !== 'number') return String(v == null ? '' : v);
    if (!Number.isFinite(v)) return '';
    const t = String(v);
    return /e/i.test(t) ? v.toFixed(20) : t;
  };
  // 글자 그대로 십진수 열째 자리에서 반올림한다 (열한째 자리 5 이상 올림).
  // Number 로 먼저 바꾸면 1.00500000005 가 1.0050000000499… 이 되어 한 자리가 틀린다.
  function decRound(t) {
    const m = /^(\d*)(?:\.(\d*))?/.exec(t);
    const int = m[1] || '0';
    const frac = m[2] || '';
    if (frac.length <= DECIMALS) return Number(`${int}.${frac || '0'}`);
    let big = BigInt(int + frac.slice(0, DECIMALS));
    if (frac[DECIMALS] >= '5') big += 1n;
    const d = big.toString().padStart(DECIMALS + 1, '0');
    return Number(`${d.slice(0, -DECIMALS)}.${d.slice(-DECIMALS)}`);
  }
  function count(v, max) {
    const t = numText(v).replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
    if (!/\d/.test(t)) return 0;
    const n = decRound(t);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(n, max);
  }
  // 비워둔 곱셈 칸은 곱의 중립값으로 — 수량 1 · 산정단위 1식 · 참여율 100%.
  //
  // 소계는 단가 × 수량 × 산정단위다. 그중 하나라도 0으로 두면 나머지를 제대로 적어도
  // 곱이 통째로 0이 되어 소계가 사라진다("노트북 120만원 × 2개" 인데 소계가 0원).
  // 게다가 그 0이 그대로 저장되므로 다시 열어도 계속 0이다.
  // 그래서 아무것도 적지 않은 곱셈 칸은 1(인건비 참여율은 100%)로 본다 —
  // "단가만 적으면 그 단가가 곧 소계" 가 가장 덜 놀라운 셈법이다.
  //
  // 단가(price)는 여기서 뺀다. 단가까지 1로 채우면 아무것도 안 적은 줄이
  // 1원짜리 항목이 되어 표에 눌러앉는다.
  // 사람이 직접 0을 적었다면 그 뜻은 존중한다 — 빈 칸과 0은 다르다.
  function countOr(v, max, fallback) {
    const s = numText(v).replace(/[^\d.]/g, '');
    if (s === '') return fallback;
    return count(s, max);
  }
  // 단가 · 월 급여 — 소수점 열째 자리까지 (2026-11 사무국 요청)
  // 엑셀에 7,899,188.29원으로 적은 단가를 원 단위로 자르면 × 5.55개월 소계가 2원 어긋났다.
  // 소계·정부출연금·현물·현금은 그대로 원 단위 정수다 — 소계에서 한 번만 반올림한다(itemSum).
  // 음수는 금액 칸(money)과 같게 0 — count 는 '-' 를 글자로 걸러내 양수로 읽기 때문에 먼저 막는다.
  const unitPrice = (v) =>
    (typeof v === 'number' ? v < 0 : /^\s*-/.test(String(v == null ? '' : v)))
      ? 0 : count(v, MAX_AMOUNT);
  const text = (v, n) => String(v == null ? '' : v).slice(0, n).trim();
  const unit = (v, fallback) => (UNITS.indexOf(String(v)) >= 0 ? String(v) : fallback);

  // 나눗셈은 전부 엑셀의 IFERROR(x/y, 0) 과 같게 — 분모가 0이면 0.
  const div = (a, b) => (b ? a / b : 0);

  // 항목 한 줄의 소계 — 엑셀 N = E*G*I.
  // 인건비의 참여율만 백분율로 적으므로(참여율 80 → 0.8) 여기서 나눠준다.
  function itemSum(r, it) {
    const factor = r.personnel ? it.rate / 100 : it.rate;
    return Math.round(it.price * it.qty * factor);
  }

  function blankItem(r) {
    return {
      name: '', role: '', price: 0,
      // 곱셈 칸은 1로 시작한다 — 단가만 적어도 그 자리에서 소계가 뜬다
      qty: 1, qtyUnit: r.personnel ? '개월' : (r.qtyUnit || '회'),
      rate: r.personnel ? 100 : 1, rateUnit: r.personnel ? '%' : (r.rateUnit || '식'),
      inkind: 0, cash: 0,
    };
  }

  function normalizeItem(r, raw) {
    const v = raw && typeof raw === 'object' ? raw : {};
    return {
      name: text(v.name, 60),                 // 인건비는 성명 (미정이면 비우고 직책만)
      role: r.personnel ? text(v.role, 40) : '',
      price: unitPrice(v.price),              // 단가 · 월 급여 (여기는 1로 채우지 않는다 · 소수 열째 자리까지)
      qty: countOr(v.qty, 100000, 1),         // 수량 · 참여 개월 수 (비우면 1)
      qtyUnit: r.personnel ? '개월' : unit(v.qtyUnit, r.qtyUnit || '회'),
      // 인건비의 참여율은 %(0~100), 나머지는 산정단위의 개수.
      // 비워두면 곱의 중립값(100% · 1식)이다 — countOr 참고.
      rate: r.personnel ? countOr(v.rate, 100, 100) : countOr(v.rate, 100000, 1),
      rateUnit: r.personnel ? '%' : unit(v.rateUnit, r.rateUnit || '식'),
      inkind: money(v.inkind),                // 기업부담금 현물
      cash: money(v.cash),                    // 기업부담금 현금
    };
  }

  // 아무것도 적히지 않은 줄인지 — 저장할 때만 걸러낸다(trim).
  // 계산할 때는 남겨둔다: 화면의 줄 번호와 계산 결과의 줄 번호가 어긋나면
  // 방금 만든 빈 줄에 엉뚱한 금액이 찍힌다.
  //
  // 수량·산정단위(qty·rate)는 보지 않는다. 비워두면 1로 채워지므로 그것까지 세면
  // 손대지 않은 빈 줄이 전부 "적은 줄"로 둔갑해 세목마다 쌓인다.
  // 사람이 실제로 적어야 값이 생기는 칸 — 이름·직책·단가·현물·현금 — 만 센다.
  const itemFilled = (it) =>
    !!(it.name || it.role || it.price || it.inkind || it.cash);

  function itemList(r, v) {
    const arr = Array.isArray(v) ? v : [];
    return arr.slice(0, ITEM_MAX).map((it) => normalizeItem(r, it));
  }

  // 저장 직전에 빈 줄을 걷어낸다 (화면에서 비워둔 줄이 그대로 쌓이지 않게)
  function trim(input) {
    const d = normalize(input);
    for (const r of ROWS) d.rows[r.key].items = d.rows[r.key].items.filter(itemFilled);
    return d;
  }

  // ---- 예전 저장본을 새 모양으로 옮긴다 ----
  // 예전에는 세목마다 { gov, inkind, cash, basis, people:[{name, amount}] } 였다.
  // 금액이 사라지지 않게 항목 줄로 옮기고, 자유롭게 적던 산출내역(basis)은 비고 앞에 붙인다.
  function migrateRow(r, v) {
    const items = [];
    const people = Array.isArray(v.people) ? v.people : [];
    for (const p of people) {
      const amount = money(p && p.amount);
      if (!amount && !text(p && p.name, 60)) continue;
      items.push(normalizeItem(r, {
        name: p && p.name, price: amount, qty: 1,
        rate: r.personnel ? 100 : 1,
      }));
    }
    // 예전 셈법: 그 세목의 합 = 정부출연금 + 현물 + 현금 (셋을 따로 적었다).
    // 새 셈법에서는 항목의 소계 안에 부담금이 들어 있으므로, 합이 달라지지 않게 옮긴다.
    const inkind = money(v.inkind);
    const cash = money(v.cash);
    if (!items.length) {
      // 대상자를 적지 않던 세목 — 셋을 더한 금액 한 줄로 (정부출연금 = 소계 - 현물 - 현금)
      const flat = money(v.gov) + inkind + cash;
      if (flat) {
        items.push(normalizeItem(r, {
          name: '', price: flat, qty: 1, rate: r.personnel ? 100 : 1, inkind, cash,
        }));
      }
    } else if (inkind || cash) {
      // 대상자 금액은 전부 정부출연금이었다 — 세목에 걸려 있던 부담금은 한 줄 더 붙인다
      items.push(normalizeItem(r, {
        name: '기업부담금(항목 확인 필요)', price: inkind + cash, qty: 1,
        rate: r.personnel ? 100 : 1, inkind, cash,
      }));
    }
    const basis = text(v.basis, 500);
    const note = text(v.note, 300);
    return {
      items,
      note: text(basis && note ? `${basis}\n${note}` : basis || note, 300),
    };
  }

  function blank() {
    const rows = {};
    for (const r of ROWS) rows[r.key] = { items: [], note: '' };
    return { leader: '', writtenAt: '', rows };
  }

  // 어디서 온 데이터든(예전 저장본·화면 입력·직접 붙여넣기) 같은 모양으로 만든다.
  function normalize(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const srcRows = src.rows && typeof src.rows === 'object' ? src.rows : {};
    const out = {
      leader: text(src.leader, 60),
      // 작성일은 YYYY-MM-DD 만 받는다 (엑셀의 "2026년 월 일" 자리)
      writtenAt: /^\d{4}-\d{2}-\d{2}$/.test(String(src.writtenAt || '')) ? String(src.writtenAt) : '',
      rows: {},
    };
    for (const r of ROWS) {
      const v = srcRows[r.key] && typeof srcRows[r.key] === 'object' ? srcRows[r.key] : {};
      out.rows[r.key] = Array.isArray(v.items)
        ? { items: itemList(r, v.items), note: text(v.note, 300) }
        : migrateRow(r, v);
      // 사업계획서 [별첨]을 PDF 에서 불러온 경우의 산출내역 원문 — 보여주기만 한다 (계산은 항목 줄로).
      // 편성내역 탭 저장본에는 없으니 있을 때만 둔다.
      const basis = Array.isArray(v.items) ? text(v.basis, 1000) : '';
      if (basis) out.rows[r.key].basis = basis;
    }
    return out;
  }

  // 엑셀 함수 자리. 입력값만 받아 나머지를 전부 다시 만든다.
  function compute(raw) {
    const d = normalize(raw);

    // --- 2. 세부 편성내역 --- (총괄표가 여기서 나오므로 먼저 센다)
    const rows = {};
    const totals = { gov: 0, inkind: 0, cash: 0, sum: 0 };
    const over = []; // 기업부담금이 소계를 넘어 정부출연금이 음수가 되는 줄
    for (const r of ROWS) {
      const v = d.rows[r.key];
      const items = v.items.map((it, i) => {
        const sum = itemSum(r, it);            // N = E*G*I
        const gov = sum - it.inkind - it.cash; // K = N-L-M
        if (gov < 0) {
          over.push({
            rowKey: r.key, label: `${r.group} · ${r.item}`, index: i,
            name: it.name, sum, burden: it.inkind + it.cash, diff: -gov,
          });
        }
        return { ...it, sum, gov };
      });
      const agg = { gov: 0, inkind: 0, cash: 0, sum: 0 };
      for (const it of items) {
        agg.gov += it.gov; agg.inkind += it.inkind;
        agg.cash += it.cash; agg.sum += it.sum;
      }
      rows[r.key] = { ...v, items, ...agg, govShare: 0 };
      totals.gov += agg.gov; totals.inkind += agg.inkind;
      totals.cash += agg.cash; totals.sum += agg.sum;
    }
    // O 열 — 이 세목의 정부출연금이 정부출연금 전체에서 차지하는 몫
    for (const k of ROW_KEYS) rows[k].govShare = div(rows[k].gov, totals.gov);

    // '목' 단위로 합친 정부출연금과 그 비율.
    // 인건비처럼 세목 여럿이 한 덩어리인 목은 화면·엑셀이 이 값을 한 칸에 쓰고,
    // 한도점검(인건비 60%)도 같은 합을 본다.
    const groups = {};
    for (const r of ROWS) groups[r.group] = (groups[r.group] || 0) + rows[r.key].gov;
    const groupShare = {};
    for (const g of Object.keys(groups)) groupShare[g] = div(groups[g], totals.gov);

    // 그 세목 자리에 실제로 보여줄 비율 — 합쳐 보는 목이면 목의 비율, 아니면 세목의 비율.
    // (govShare 는 세목별 값 그대로 남겨둔다. 관리자 화면·통계가 세목 단위로 훑는다.)
    for (const r of ROWS) {
      rows[r.key].shareValue = isGroupShare(r.group)
        ? groupShare[r.group]
        : rows[r.key].govShare;
    }

    // --- 1. 총괄표 --- 전부 세부내역에서 자동으로 채워진다
    const gov = totals.gov;
    const inkind = totals.inkind;
    const cash = totals.cash;
    const burden = inkind + cash;              // C9  = C7+C8
    const total = gov + burden;                // C10 = C6+C9  (= 세부내역 소계 합)
    const share = {
      gov: div(gov, total),                    // O6
      inkind: div(inkind, total),              // O7
      cash: div(cash, total),                  // O8
      burden: div(burden, total),              // O9
      total: div(total, total),                // O10
    };

    const ctx = { gov, inkind, cash, burden, total, rows, totals, groups };

    // --- 3. 비목별 편성 한도 자동점검 ---
    const checks = CHECKS.map((c) => {
      const den = c.den(ctx);
      const value = c.unit === 'won' ? c.num(ctx) : div(c.num(ctx), den);
      // 기준선에 정확히 걸친 값(75.00%)이 반올림 때문에 초과로 뒤집히지 않게 여유를 둔다
      const e = c.unit === 'won' ? 0 : 1e-9;
      const verdict = !den || (c.unit === 'won' && !total)
        ? 'na'
        : c.dir === 'max'
          ? (value <= c.limit + e ? 'ok' : 'over')
          : (value >= c.limit - e ? 'ok' : 'under');
      return {
        key: c.key, label: c.label, basis: c.basis, limit: c.limit, dir: c.dir,
        unit: c.unit || 'pct', value, verdict, verdictKo: VERDICT_KO[verdict],
      };
    });

    return {
      input: d,
      gov, inkind, cash, burden, total, share,
      rows, totals, groups, groupShare, checks,
      over,
      valid: over.length === 0,
      // 아무것도 안 적은 계획서인지 — 화면이 "아직 작성 전" 을 판단하는 기준
      empty: total === 0 && !over.length,
    };
  }

  // 엑셀 표시 형식 0.00% 와 같게
  const pct = (v) => (Number(v || 0) * 100).toFixed(2) + '%';
  const won = (n) => Number(n || 0).toLocaleString('ko-KR');
  // 수량·참여율은 정수면 정수로, 소수면 적은 자리까지 (6 · 2.7 · 62.5 · 0.3333333333)
  // String(0.0000001) 은 "1e-7" 이 되므로 고정 소수로 만든 뒤 끝의 0 만 걷어낸다.
  const qtyText = (n) => {
    const v = Number(n || 0);
    if (Number.isInteger(v)) return String(v);
    return v.toFixed(DECIMALS).replace(/0+$/, '').replace(/\.$/, '');
  };
  // 단가는 세 자리 쉼표 + 적은 소수 자리까지 (7,899,188.29).
  // 큰 수에 toFixed(10) 을 쓰면 7899188.2899999996 처럼 부동소수 찌꺼기가 보이므로
  // 지수 표기가 아닌 한 String() 의 가장 짧은 표기를 쓴다.
  const priceText = (n) => {
    const v = Number(n || 0);
    const t = /e/i.test(String(v))
      ? v.toFixed(DECIMALS).replace(/0+$/, '').replace(/\.$/, '')
      : String(v);
    const [int, frac] = t.split('.');
    return Number(int).toLocaleString('ko-KR') + (frac ? `.${frac}` : '');
  };

  // 항목의 산출근거를 한 줄 글로 — 엑셀 내려받기·관리자 화면이 같은 문장을 쓴다.
  //   인건비 : 홍길동(대표) 8,000,000원 × 6개월 × 100%
  //   그 외  : 사무용품비 500,000원 × 6회 × 1식
  function itemText(r, it) {
    const who = r.personnel && it.role
      ? `${it.name || '(미정)'}(${it.role})`
      : (it.name || '(항목명 미입력)');
    const rate = r.personnel
      ? `${qtyText(it.rate)}%`
      : `${qtyText(it.rate)}${it.rateUnit}`;
    return `${who} ${priceText(it.price)}원 × ${qtyText(it.qty)}${it.qtyUnit} × ${rate}`;
  }

  // 저장을 막는 이유가 있으면 그 문장을, 없으면 null.
  //
  // 항목의 기업부담금(현물+현금)이 그 항목의 소계보다 크면 정부출연금이 음수가 된다.
  // 그대로 두면 총괄표의 합산 금액이 세부내역과 어긋난 서류가 나가므로 저장하지 않는다.
  // 화면(team.js)과 서버(server.js)가 같은 문장을 쓰도록 여기서 한 번만 만든다.
  function saveError(calc) {
    if (!calc || calc.empty || calc.valid) return null;
    const lines = calc.over.map((x) =>
      `· ${x.label}${x.name ? ` — ${x.name}` : ''} : 소계 ${won(x.sum)}원 /`
      + ` 기업부담금 ${won(x.burden)}원 (${won(x.diff)}원 초과)`);
    return '기업부담금(현물·현금)이 그 항목의 소계보다 큽니다.\n'
      + '합산 금액이 일치하지 않으면 저장되지 않습니다. 아래 항목을 고쳐주세요.\n'
      + lines.join('\n');
  }

  // 최종 제출을 막는 점검 — 3번 한도 자동점검 10줄 중 하나라도 기준을 벗어나면(초과 · 미달)
  // 사업(협약)변경신청을 최종 제출하지 않는다. (2026-11 사무국 요청)
  // 저장은 그대로 된다 — 고치는 동안 적어 둔 것을 잃지 않게. '입력 전'(분모가 0)은 막지 않는다
  // (그 경우는 앞 줄이 이미 미달이거나 표가 비어 있다).
  function limitBlocks(calc) {
    if (!calc || calc.empty) return [];
    return calc.checks.filter((c) => c.verdict === 'over' || c.verdict === 'under');
  }
  function submitError(calc) {
    const bad = limitBlocks(calc);
    if (!bad.length) return null;
    return '사업비 편성 기준을 벗어난 항목이 있어 최종 제출할 수 없습니다.\n'
      + '[사업비 편성내역] 3. 비목별 편성 한도 자동점검에서 아래 항목을 기준 안으로 고친 뒤 저장해주세요.\n'
      + bad.map((c) => `· ${c.label} ${c.unit === 'won' ? won(c.value) + '원' : pct(c.value)}`
        + ` (기준 ${c.basis} · ${c.verdictKo})`).join('\n');
  }

  return {
    ROWS, ROW_KEYS, ROW_BY_KEY, CHECKS, VERDICT_KO, UNITS, GOV_CAP,
    ITEM_MIN, ITEM_MAX, SHARE_GROUPS, isGroupShare,
    blank, blankItem, normalize, trim, compute, saveError, limitBlocks, submitError, itemText,
    money, count, countOr, unitPrice, pct, won, qtyText, priceText, DECIMALS, MAX_AMOUNT,
  };
});
