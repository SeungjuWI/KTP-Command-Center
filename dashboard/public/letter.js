'use strict';
// 협약 변경 공문 — 기업이 사무국에 보내는 신청 공문과, 사무국이 기업에 보내는 승인(회신) 공문.
// public/ 에 두어 /assets/letter.js 로 서빙되고, server.js 는 require 로 같은 파일을 쓴다.
// (plan-change.js 와 같은 방식. 화면이 보낸 값은 서버가 여기서 다시 걸러 저장한다.)
//
// 흐름: 변경신청서 · 사업계획서 · 편성내역 최종 제출 → 사무국 승인
//       → 기업이 공문 작성 · 제출 → 사무국이 승인하고 회신 공문을 만든다(직인은 사무국 내부 절차).
//
// 공문의 [세부 신청 내용] 표는 신청사항 하나가 한 줄이다. 줄의 변경 전 · 후 · 사유는
// 승인된 변경신청서(와 편성내역 승인 전 · 후)에서 자동으로 채우고, 기업이 고칠 수 있다.
// 원본 서식: KTP 협약 변경 신청 공문 예시 (기업).hwp · KTP 협약 변경 신청 승인 예시 (운영사무국).hwp

(function (root, factory) {
  const won = (typeof module === 'object' && module.exports) ? require('./won') : root.WonText;
  const api = factory(won);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Letter = api;
})(typeof self !== 'undefined' ? self : this, function (WON) {
  // ---- 신청사항 — 협약 변경 안내표의 승인사항 9 · 통보사항 4 (문구는 안내표 그대로) ----
  //   title  세부 신청 내용 표의 줄 이름 기본값 (기업이 고칠 수 있다)
  const APPROVAL = [
    { key: 'a1', label: '사업수행기관의 변경', title: '사업수행기관 변경' },
    { key: 'a2', label: '사업목표의 변경', title: '사업목표 변경' },
    { key: 'a3', label: '총괄책임자의 변경', title: '총괄책임자 변경' },
    { key: 'a4', label: '협약예산의 비목 간 변경 또는 세목 신설', title: '비목 간 변경' },
    { key: 'a5', label: '협약예산의 사업운영비, 연구용역비 20% 이상 증액', title: '사업운영비 20% 이상 증액' },
    { key: 'a6', label: '협약예산의 사업수행기관별 예산 총액의 변경', title: '예산 총액 변경' },
    { key: 'a7', label: '비목 중 인건비, 여비 세목 간 변경', title: '인건비 세목 간 변경' },
    { key: 'a8', label: '사업비 관리계좌의 변경', title: '사업비 관리계좌 변경' },
    {
      key: 'a9', title: '기자재 · 시설 변경',
      label: '취득가액 3천만원(부가세 포함) 이상인 기자재 및 시설 중 수행계획서에 포함되지 아니하였거나 '
        + '수행계획서에 포함된 기자재 및 시설과 다르게 변경하는 경우',
    },
  ].map((x) => ({ ...x, kind: 'approval' }));
  const NOTICE = [
    { key: 'n1', label: '사업수행기관의 주소(연락처), 대표자, 명칭의 변경', title: '주소 · 대표자 · 명칭 변경' },
    { key: 'n2', label: '최초 협약예산의 세목 간 변경', title: '세목 간 변경' },
    { key: 'n3', label: '참여연구원 및 참여율의 변경', title: '참여인력 변경' },
    { key: 'n4', label: '제3항의 승인사항을 제외한 그 밖의 협약내용 변경이 필요한 경우', title: '사업계획 변경' },
  ].map((x) => ({ ...x, kind: 'notice' }));
  const ALL = APPROVAL.concat(NOTICE);
  const KEYS = ALL.map((x) => x.key);
  const byKey = (k) => ALL.find((x) => x.key === k) || null;
  // 고른 신청사항에 들어 있는 구분 — 승인 먼저 (안내표 순서)
  const kindsOf = (picks) => ['approval', 'notice'].filter((k) => picks.some((p) => byKey(p).kind === k));

  // 협약변경 방법과 효력발생시기 (안내표 아래 칸 그대로)
  const GUIDE = {
    approval: {
      name: '승인사항',
      rules: [
        '사업종료 1개월 전에 협약 변경 신청에 대한 승인 획득 필요',
        '주관기관이 공문으로 승인요청 후 수행기관이 승인한 날로부터 효력 발생',
      ],
      docs: '공문, 협약변경신청서(별지서식 제2호), 변경된 수행계획서 등',
    },
    notice: {
      name: '통보사항',
      rules: ['변경사항의 발생일로부터 30일 이내에 수행기관에게 통보'],
      docs: '공문, 협약변경신청서(별지서식 제2호), 변경된 수행계획서 등',
    },
  };

  // 사무국(발신) 고정 정보 — 승인 예시 공문의 머리 · 꼬리 그대로
  const OFFICE = {
    name: '㈜멋쟁이사자처럼',
    zip: '06235',
    address: '서울특별시 강남구 테헤란로 132 (역삼동, 한독약품빌딩) 9층',
    homepage: 'http://likelion.net',
    phone: '02-6203-2206',
    fax: '02-6203-4222',
  };
  const BIZ = 'K-테크 파이오니어즈';

  // 직인 기본 자리 · 크기 — 서명줄(기업명) 오른쪽 끝에 살짝 걸치게. 단위는 종이 폭의 %.
  const SEAL = { x: 60, y: -5, w: 13 };
  const SEAL_MIN = 5;
  const SEAL_MAX = 30;

  const str = (v, max) => String(v == null ? '' : v).slice(0, max || 300).trim();
  const text = (v, max) => String(v == null ? '' : v).replace(/\r\n/g, '\n').slice(0, max || 3000).trim();
  const date = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : '');
  const clamp = (v, lo, hi, dflt) => {
    const n = Number(v);
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  };

  function blank() {
    return {
      // 신청 구분 — 고른 신청사항으로 정한다 (normalize). 승인사항이 하나라도 있으면 'approval'
      // (사무국 승인 · 회신 공문이 필요한 공문), 통보사항뿐이면 'notice'.
      // 2026-11-19 사무국 요청으로 승인 · 통보를 한 공문에 함께 담는다 — 실제 구분 목록은 kinds().
      kind: 'approval',
      picks: [], rows: [], docNo: '', appliedOn: '',
      corp: '',
      footer: { zip: '', address: '', homepage: '', phone: '', fax: '', email: '', submitter: '' },
      seal: { ...SEAL },
    };
  }

  // 저장본 / 화면 입력 → 늘 같은 모양. 고른 신청사항은 안내표 순서로, 줄도 그 순서로 맞춘다.
  function normalize(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const d = blank();
    const want = new Set(Array.isArray(r.picks) ? r.picks.map(String) : []);
    // 승인 · 통보 어느 쪽이든 고른 것은 모두 남긴다 (예전처럼 구분 하나로 거르지 않는다)
    d.picks = KEYS.filter((k) => want.has(k));
    // 구분은 고른 것으로 정한다. 아무것도 안 골랐을 때만 적어 둔 값(없으면 승인)을 쓴다.
    const ks = kindsOf(d.picks);
    d.kind = ks.length ? (ks.includes('approval') ? 'approval' : 'notice')
      : r.kind === 'notice' ? 'notice' : 'approval';
    const srcRows = Array.isArray(r.rows) ? r.rows : [];
    d.rows = d.picks.map((k) => {
      const s = srcRows.find((x) => x && x.key === k) || {};
      return {
        key: k,
        title: str(s.title, 80) || byKey(k).title,
        before: text(s.before), after: text(s.after), reason: text(s.reason),
      };
    });
    d.docNo = str(r.docNo, 60);
    d.appliedOn = date(r.appliedOn);
    d.corp = str(r.corp, 120);
    const f = r.footer || {};
    for (const k of Object.keys(d.footer)) d.footer[k] = str(f[k], k === 'address' ? 200 : 100);
    const s = r.seal || {};
    d.seal = {
      x: clamp(s.x, -20, 100, SEAL.x),
      y: clamp(s.y, -200, 60, SEAL.y),
      w: clamp(s.w, SEAL_MIN, SEAL_MAX, SEAL.w),
    };
    return d;
  }

  // 이 공문의 구분 — 고른 신청사항에 들어 있는 구분, 안내표 순서로
  //   ['approval'] · ['notice'] · ['approval', 'notice'] (아무것도 안 골랐으면 [kind])
  function kinds(input) {
    const d = normalize(input);
    const ks = kindsOf(d.picks);
    return ks.length ? ks : [d.kind];
  }
  const kindText = (ks) => ks.map((k) => (k === 'approval' ? '승인' : '통보')).join(' / ');
  // 구분별 묶음 — [{ kind, picks, rows }] (승인 먼저). 공문 종이 · 팀 화면 줄 번호가 같이 쓴다.
  // 아무것도 안 골랐으면 그 공문 구분의 빈 묶음 하나.
  function groups(input) {
    const d = normalize(input);
    return kinds(d).map((kind) => ({
      kind,
      picks: d.picks.filter((k) => byKey(k).kind === kind),
      rows: d.rows.filter((r) => byKey(r.key).kind === kind),
    }));
  }
  // 사무국 회신(승인) 공문이 필요한가 — 승인사항이 있을 때만.
  // 통보사항은 기업이 알리는 것이라 회신이 없다 (2026-11-19 사무국 확인)
  const needsReply = (input) => normalize(input).kind === 'approval';
  // 상태 글자 — 통보사항만 낸 공문은 사무국이 '승인' 하는 게 아니라 '확인' 한다
  const statusText = (status, input) =>
    (status === 'approved' && !needsReply(input) ? '확인' : STATUS_KO[status] || status);

  // 제출할 수 있는가 — 못 내는 이유 한 줄 (없으면 null). 저장은 언제든 된다.
  function submitError(input, opts) {
    const d = normalize(input);
    const o = opts || {};
    if (!d.picks.length) return '신청사항을 하나 이상 골라주세요.';
    for (const r of d.rows) {
      if (!r.before) return `[${r.title}] 의 변경 전 내용을 적어주세요.`;
      if (!r.after) return `[${r.title}] 의 변경 후 내용을 적어주세요.`;
      if (!r.reason) return `[${r.title}] 의 사유를 적어주세요.`;
    }
    if (!d.appliedOn) return '신청 날짜를 골라주세요.';
    if (!d.corp) return '기업명을 적어주세요.';
    if (!d.footer.address) return '기업 주소를 적어주세요.';
    if (!d.footer.phone) return '전화번호를 적어주세요.';
    if (!d.footer.email) return '제출자 이메일을 적어주세요.';
    if (!d.footer.submitter) return '제출자 이름을 적어주세요.';
    if (!o.hasSeal) return '기업 직인(인감) 이미지를 올려주세요.';
    return null;
  }

  // ==================== 변경신청서 → 공문 자동 채우기 ====================
  // source = {
  //   items:  승인된 변경신청서의 구분별 { on, label, before, after, reason } (plan-change.js 의 items)
  //   budget: { rows: [{ key, item, group, before, after }] } | null  — 세목별 총사업비(정부+기업), 승인 전 · 후
  //   org:    { corp, parentLoc } · applicant
  // }
  // 무엇을 고를지는 이 규칙으로 제안만 한다. 기업이 체크를 바꾸면 그 줄만 다시 채운다.
  const PEOPLE_ROWS = ['personnel', 'personnelReg', 'personnelDay'];
  // 사업비 편성내역에서 채우는 신청사항
  const BUDGET_KEYS = ['a4', 'a5', 'a6', 'a7', 'n2'];
  const wonText = (n) => (WON ? WON.won(n) : `${Number(n || 0).toLocaleString('ko-KR')}원`);
  const listLines = (pairs) => pairs.map(([name, v]) => `- ${name} ${wonText(v)}`).join('\n');

  function budgetFacts(source) {
    const rows = (source && source.budget && source.budget.rows) || [];
    const groups = [];
    for (const r of rows) {
      let g = groups.find((x) => x.name === r.group);
      if (!g) groups.push((g = { name: r.group, before: 0, after: 0 }));
      g.before += Number(r.before) || 0;
      g.after += Number(r.after) || 0;
    }
    const changed = (x) => x.before !== x.after;
    // 인건비 세목끼리 오간 것 (예시 공문의 '인건비 세목 간 변경') — 둘 이상 움직여야 '세목 간' 이다
    const people = rows.filter((r) => PEOPLE_ROWS.includes(r.key) && changed(r));
    return {
      rows,
      groups,
      groupMoves: groups.filter(changed),
      peopleMoves: people.length >= 2 ? people : [],
      // 협약 때 0원이던 세목에 새로 편성 — 인건비는 위 줄에서 다룬다
      newRows: rows.filter((r) => !PEOPLE_ROWS.includes(r.key) && !r.before && r.after),
      // 같은 비목 안 나머지 세목끼리 오간 것 (운영비 등 — 통보사항).
      // 한 비목에서 세목이 둘 이상 움직여야 '세목 간' 이다 — 재료비 하나만 늘었다면 그 돈은
      // 다른 비목에서 왔고, 그건 위의 비목 간 변경이 이미 담는다.
      otherMoves: groups.flatMap((g) => {
        const moved = rows.filter((r) => r.group === g.name && !PEOPLE_ROWS.includes(r.key)
          && r.before && changed(r));
        return moved.length >= 2 ? moved : [];
      }),
    };
  }

  const itemOf = (source, k) => {
    const it = source && source.items && source.items[k];
    return it && it.on ? it : null;
  };
  // 변경신청서의 사업계획 쪽 구분들(사업화 방안 · 개발계획 · 산출물 · 기타)을 한 줄로 묶는다
  const PLAN_KEYS = [['biz', '사업화 방안'], ['dev', '개발계획'], ['output', '산출물 및 협업 계획'], ['etc', '']];
  function planText(source, field) {
    const parts = [];
    for (const [k, name] of PLAN_KEYS) {
      const it = itemOf(source, k);
      if (!it || !it[field]) continue;
      const head = k === 'etc' ? (it.label || '기타') : name;
      parts.push(`[${head}]\n${it[field]}`);
    }
    return parts.join('\n');
  }

  // 신청사항 하나의 줄을 변경신청서에서 채운다. 채울 거리가 없으면 빈 줄.
  function rowFor(key, source) {
    const def = byKey(key);
    const row = { key, title: def.title, before: '', after: '', reason: '' };
    const f = budgetFacts(source);
    const budgetItem = itemOf(source, 'budget');
    const budgetReason = (budgetItem || {}).reason || '';
    const pair = (list, side) => listLines(list.map((r) => [r.item || r.name, r[side]]));
    // 편성내역 표 없이 승인된 변경신청(표 기능 전에 낸 건 등)은 신청서에 적은 사업비 변경 글을 그대로 옮긴다
    if (BUDGET_KEYS.includes(key) && !f.rows.length) {
      if (budgetItem) Object.assign(row, { before: budgetItem.before || '', after: budgetItem.after || '', reason: budgetReason });
      return row;
    }
    if (key === 'a4') {
      const parts = { before: [], after: [] };
      const both = f.groupMoves.length >= 2 && f.newRows.length;
      if (f.groupMoves.length >= 2) {
        parts.before.push(pair(f.groupMoves.map((g) => ({ item: g.name, ...g })), 'before'));
        parts.after.push(pair(f.groupMoves.map((g) => ({ item: g.name, ...g })), 'after'));
      }
      if (f.newRows.length) {
        const pre = both ? '[세목 신설]\n' : '';
        parts.before.push(pre + pair(f.newRows, 'before'));
        parts.after.push(pre + pair(f.newRows, 'after'));
      }
      row.title = both ? '비목 간 변경 및 세목 신설' : f.newRows.length && f.groupMoves.length < 2 ? '세목 신설' : def.title;
      row.before = parts.before.join('\n');
      row.after = parts.after.join('\n');
      row.reason = budgetReason;
    } else if (key === 'a5') {
      const g = f.groups.find((x) => x.name === '운영비');
      if (g) {
        row.before = listLines([['운영비', g.before]]);
        row.after = listLines([['운영비', g.after]]);
      }
      row.reason = budgetReason;
    } else if (key === 'a6') {
      const sum = (side) => f.rows.reduce((a, r) => a + (Number(r[side]) || 0), 0);
      if (f.rows.length) {
        row.before = listLines([['총사업비', sum('before')]]);
        row.after = listLines([['총사업비', sum('after')]]);
      }
      row.reason = budgetReason;
    } else if (key === 'a7') {
      row.before = pair(f.peopleMoves, 'before');
      row.after = pair(f.peopleMoves, 'after');
      row.reason = budgetReason;
    } else if (key === 'n2') {
      row.before = pair(f.otherMoves, 'before');
      row.after = pair(f.otherMoves, 'after');
      row.reason = budgetReason;
    } else if (key === 'n3') {
      const it = itemOf(source, 'people');
      if (it) Object.assign(row, { before: it.before, after: it.after, reason: it.reason });
    } else if (key === 'a2' || key === 'n4') {
      row.before = planText(source, 'before');
      row.after = planText(source, 'after');
      row.reason = planText(source, 'reason');
    }
    return row;
  }

  // 승인된 변경신청서를 보고 고를 신청사항을 제안한다
  function suggestPicks(source) {
    const f = budgetFacts(source);
    const picks = [];
    // 표가 없으면 무엇이 움직였는지 알 수 없다 — 가장 흔한 비목 간 변경으로 제안하고 기업이 고친다
    if (!f.rows.length && itemOf(source, 'budget')) picks.push('a4');
    if (f.groupMoves.length >= 2 || f.newRows.length) picks.push('a4');
    const ops = f.groups.find((x) => x.name === '운영비');
    if (ops && ops.before && ops.after >= ops.before * 1.2) picks.push('a5');
    const total = (side) => f.rows.reduce((a, r) => a + (Number(r[side]) || 0), 0);
    if (f.rows.length && total('before') !== total('after')) picks.push('a6');
    if (f.peopleMoves.length) picks.push('a7');
    if (f.otherMoves.length) picks.push('n2');
    if (itemOf(source, 'people')) picks.push('n3');
    if (PLAN_KEYS.some(([k]) => itemOf(source, k))) picks.push('n4');
    return KEYS.filter((k) => picks.includes(k));
  }

  // 새 공문 — 변경신청서가 있으면 신청사항 · 표 · 기관 정보까지 채운다
  function fromSource(source) {
    const d = blank();
    if (!source) return d;
    const org0 = source.org || {};
    // 공식 양식으로 쓴 변경신청서는 공문과 구성이 같다 — 구분 · 신청사항 · 줄을 그대로 옮긴다
    const off = source.official;
    if (off && Array.isArray(off.picks) && off.picks.length) {
      d.kind = off.kind;
      d.picks = off.picks;
      d.rows = off.rows;
      d.corp = str(org0.corp, 120);
      d.footer.address = str(org0.parentLoc, 200);
      d.footer.submitter = str(source.applicant, 100);
      return normalize(d);
    }
    // 제안한 신청사항은 승인 · 통보 모두 한 공문에 (구분은 normalize 가 고른 것으로 정한다)
    d.picks = suggestPicks(source);
    d.rows = d.picks.map((k) => rowFor(k, source));
    const org = source.org || {};
    d.corp = str(org.corp, 120);
    d.footer.address = str(org.parentLoc, 200);
    d.footer.submitter = str(source.applicant, 100);
    return normalize(d);
  }

  // ==================== 사무국 회신(승인) 공문 ====================
  // 기업 공문을 보고 자동으로 채우는 문장들. 사무국이 고친 칸만 저장되고, 빈 칸은 늘 다시 만든다.
  function replyDefaults(letterRaw, opts) {
    const L = normalize(letterRaw);
    const o = opts || {};
    const year = o.year || (L.appliedOn ? L.appliedOn.slice(0, 4) : new Date().getFullYear());
    const onlyNotice = !needsReply(L);
    // 승인 · 통보를 함께 낸 공문의 회신은 승인사항만 다룬다 — 통보사항은 회신이 없다
    const ks = onlyNotice ? ['notice'] : ['approval'];
    const titles = L.rows.filter((r) => onlyNotice || byKey(r.key).kind === 'approval')
      .map((r) => r.title).filter(Boolean);
    return {
      subject: `${year}년 ${BIZ} 협약 변경 ${onlyNotice ? '통보 확인' : '승인'} 안내`,
      body: onlyNotice
        ? '위 호와 관련하여, 귀 사에서 통보하신 협약 변경 사항을 아래와 같이 확인하였으니, '
          + '변경된 내역 및 관련 사업비 집행 지침에 따라 사업비를 집행하여 주시기 바랍니다.'
        : '위 호와 관련하여, 귀 사에서 신청하신 협약 변경 사항을 아래와 같이 승인하오니, '
          + '승인된 변경 내역 및 관련 사업비 집행 지침에 따라 사업비를 집행하여 주시기 바랍니다.',
      kind: ks.map((k) => GUIDE[k].name).join(' · '),
      content: titles.join(' 및 '),
      detail: '귀 사에서 제출한 협약 변경 신청서의 변경 후 내역과 같음',
      coop: onlyNotice
        ? '변경된 내역에 따라 사업을 수행하고, 사업비 집행에 따른 증빙자료를 구비·관리하여 주시기 바랍니다.'
        : '승인된 변경 내역에 따라 사업을 수행하고, 사업비 집행에 따른 증빙자료를 구비·관리하여 주시기 바랍니다.',
    };
  }
  const REPLY_TEXT = ['subject', 'body', 'kind', 'content', 'detail', 'coop'];
  function normalizeReply(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const out = { docNo: str(r.docNo, 60), date: date(r.date), email: str(r.email, 100) };
    for (const k of REPLY_TEXT) out[k] = text(r[k], 1000);
    return out;
  }
  // 저장된 회신 + 기본 문장 → 종이에 찍을 값 (빈 칸은 기본 문장)
  function replyFilled(replyRaw, letterRaw, opts) {
    const r = normalizeReply(replyRaw);
    const dflt = replyDefaults(letterRaw, opts);
    const out = { ...r };
    for (const k of REPLY_TEXT) out[k] = r[k] || dflt[k];
    return out;
  }

  // ==================== 종이 렌더 ====================
  // 팀 미리보기 · 인쇄 · 사무국 화면이 같은 함수를 쓴다. 크기는 전부 종이 폭 기준(cqw)이라
  // 화면 폭이 달라도, 인쇄해도 글자와 직인의 자리가 그대로다.
  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const blankMark = (v, ph) => (v ? esc(v) : `<span class="olp-ph">${esc(ph)}</span>`);

  function dateKo(v) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
    return m ? `${m[1]}년 ${Number(m[2])}월 ${Number(m[3])}일` : '';
  }

  function head(name, opts) {
    const logo = opts && opts.logo
      ? `<img class="olp-logo" src="${esc(opts.logo)}" alt="" />` : '';
    return `<div class="olp-head">${logo}<div class="olp-org">${name}</div></div>`;
  }
  const meta = (to, from, subject) => `
    <table class="olp-meta"><tbody>
      <tr><th>수&nbsp;&nbsp;신</th><td>${to}</td></tr>
      <tr><th>발&nbsp;&nbsp;신</th><td>${from}</td></tr>
      <tr><th>제&nbsp;&nbsp;목</th><td><b>${subject}</b></td></tr>
    </tbody></table>`;
  function foot(f) {
    const line1 = [f.zip ? `(우) ${esc(f.zip)}` : '', esc(f.address)].filter(Boolean).join(' ');
    const l1 = [line1, f.homepage ? esc(f.homepage) : ''].filter(Boolean).join(' / ');
    const l2 = [
      [f.phone ? `전화번호 ${esc(f.phone)}` : '', f.fax ? `팩스 ${esc(f.fax)}` : ''].filter(Boolean).join(' '),
      f.email ? esc(f.email) : '',
    ].filter(Boolean).join(' / ');
    const who = f.submitter ? `<div>제출자 ${esc(f.submitter)}</div>` : '';
    return `<div class="olp-foot">${who}${l1 ? `<div>${l1}</div>` : ''}${l2 ? `<div>${l2}</div>` : ''}</div>`;
  }
  // 표 한 칸 — "1. 비목 간 변경" 머리 + 적은 글(줄바꿈 그대로)
  const cell = (i, title, body, ph) =>
    `<td><div class="olp-cellh">${i + 1}. ${esc(title)}</div><div class="olp-cellb">${blankMark(body, ph)}</div></td>`;

  // 기업 → 사무국 신청 공문
  //   opts.year · opts.sealUrl(직인 이미지) · opts.edit(직인 끌기 손잡이) · opts.focus(강조할 줄 key)
  function letterHtml(raw, opts) {
    const o = opts || {};
    const d = normalize(raw);
    const year = o.year || (d.appliedOn ? d.appliedOn.slice(0, 4) : new Date().getFullYear());
    const corp = d.corp || '';
    // 구분마다 [신청 구분 · 신청(통보)사항 · 세부 신청 내용 표] 한 블록 — 표 번호는 블록마다 1 부터.
    // 승인 · 통보를 섞으면 승인 블록 다음에 통보 블록 (사무국 예시 공문, 2026-11-19)
    const block = (g) => {
      const picks = g.picks.map((k) => `<div class="olp-dash">- ${esc(byKey(k).label)}</div>`).join('');
      const rows = g.rows.map((r, i) => `<tr data-olrow="${r.key}"${o.focus === r.key ? ' class="on"' : ''}>
        ${cell(i, r.title, r.before, '변경 전 내용')}${cell(i, r.title, r.after, '변경 후 내용')}${cell(i, r.title, r.reason, '사유')}
      </tr>`).join('');
      return `<p class="olp-bullet">• <b>신 청 구 분 :</b> ${esc(kindText([g.kind]))}</p>
        <p class="olp-bullet">• <b>${g.kind === 'notice' ? '통 보 사 항' : '신 청 사 항'}</b></p>
        ${picks || '<div class="olp-dash"><span class="olp-ph">- 신청사항을 골라주세요</span></div>'}
        <p class="olp-bullet">• <b>세부 신청 내용</b></p>
        <table class="olp-table">
          <thead><tr><th>변경 전</th><th>변경 후</th><th>사유</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="3" class="olp-ph olp-empty">신청사항을 고르면 한 줄씩 생겨요</td></tr>'}</tbody>
        </table>`;
    };
    const seal = o.sealUrl
      ? `<img class="olp-seal${o.edit ? ' edit' : ''}" data-olseal src="${esc(o.sealUrl)}" alt="직인"
           style="--sx:${d.seal.x};--sy:${d.seal.y};--sw:${d.seal.w}" draggable="false" />` : '';
    return `<div class="olp" data-olpaper>
      ${head(blankMark(corp, '기업명'))}
      ${meta(esc(OFFICE.name), blankMark(corp, '기업명'), `${year}년 ${BIZ} 협약 변경 신청`)}
      <div class="olp-body">
        <p>1. 귀 기관의 무궁한 발전을 기원합니다.</p>
        <p>2. 당사는 ${year}년 “${BIZ}” 사업 추진을 위하여 아래와 같이 협약 변경을 신청하고자 하오니 검토하여 주시기 바랍니다.</p>
        <p class="olp-center">- 아 래 -</p>
        ${groups(d).map(block).join('<div class="olp-gap"></div>')}
      </div>
      <div class="olp-end">
        <div class="olp-date">${d.appliedOn ? esc(dateKo(d.appliedOn)) : '<span class="olp-ph">20○○년 ○월 ○○일</span>'}</div>
        <div class="olp-signwrap">
          <div class="olp-sign">${blankMark(corp, '기업명')}</div>
          ${seal}
        </div>
        ${foot(d.footer)}
      </div>
    </div>`;
  }

  // 사무국 → 기업 회신(승인) 공문 — 직인 자리는 비워 둔다 (사무국 내부 절차로 찍는다)
  function replyHtml(replyRaw, letterRaw, opts) {
    const o = opts || {};
    const L = normalize(letterRaw);
    const r = replyFilled(replyRaw, L, o);
    const year = o.year || (L.appliedOn ? L.appliedOn.slice(0, 4) : new Date().getFullYear());
    const rel = [L.docNo, dateKo(L.appliedOn)].filter(Boolean).join(', ');
    const nl = (v) => esc(v).replace(/\n/g, '<br />');
    // 제목을 고쳐도 구분은 공문 구분으로 — 통보는 '확인', 승인은 '승인'
    const word = L.kind === 'notice' ? '확인' : '승인';
    return `<div class="olp olp-office" data-olpaper>
      ${head(esc(OFFICE.name), { logo: o.logo })}
      ${meta(blankMark(L.corp, '기업명'), esc(OFFICE.name), nl(r.subject))}
      <div class="olp-body">
        <p>1. 귀 기관의 무궁한 발전을 기원합니다.</p>
        <p>2. 관련: 귀 사의 「${year}년 ${BIZ} 협약 변경 신청」${rel ? `(${esc(rel)})` : ''}</p>
        <p>3. ${nl(r.body)}</p>
        <p class="olp-center">- 아 래 -</p>
        <p class="olp-ga">가. 신청 구분 : ${nl(r.kind)}</p>
        <p class="olp-ga">나. ${word} 내용 : ${nl(r.content)}</p>
        <p class="olp-ga">다. ${word} 내역 : ${nl(r.detail)}</p>
        <p class="olp-ga">라. 협조 사항 : ${nl(r.coop)} 끝.</p>
      </div>
      <div class="olp-end">
        <div class="olp-date">${r.date ? esc(dateKo(r.date)) : '<span class="olp-ph">20○○년 ○월 ○○일</span>'}</div>
        <div class="olp-signwrap"><div class="olp-sign">${esc(OFFICE.name)}</div></div>
        <div class="olp-foot">
          <div>시행 ${r.docNo ? esc(r.docNo) : '<span class="olp-ph">LL-OF-0000-00-00</span>'}</div>
          <div>(우) ${OFFICE.zip} ${esc(OFFICE.address)} / ${OFFICE.homepage}</div>
          <div>전화번호 ${OFFICE.phone} 팩스 ${OFFICE.fax}${r.email ? ` / ${esc(r.email)}` : ''}</div>
        </div>
      </div>
    </div>`;
  }

  // ==================== PDF 장 나누기 ====================
  // 날짜 · 사명 · 구분선 · 꼬리말(olp-end)은 본문 길이와 상관없이 마지막 장 맨 아래에 둔다.
  // 브라우저에게 장 나누기를 맡기면 "몇 장째 맨 아래"를 정할 수 없다 — 장이 넘어갈 때 표 머리줄이
  // 반복되고 줄이 밀려서, 높이로 어림하든 화면 밖 다단으로 재든 꼬리가 다음 장 맨 위로 떨어졌다.
  // 그래서 인쇄 직전에 문단 · 표 줄 높이를 재서 직접 A4 장(.olp-page)으로 나눈다. 장마다 높이가
  // 한 장보다 작으니 브라우저는 장 안을 다시 자르지 않고, 마지막 장의 꼬리는 margin-top:auto 로 맨 아래다.

  // 본문 조각들을 장으로 나눈다 (순수 계산 — 테스트가 직접 부른다)
  //   items[i] = { h: 높이, t: 표 번호(표 줄일 때), th: 그 표 머리줄 높이, keep: 다음 조각과 같은 장에 }
  //   o.page   한 장에 쓸 수 있는 높이   o.first  첫 장의 머리(기관명 · 수신 · 제목) 높이
  //   o.end    꼬리 높이
  // 반환: 장마다 들어갈 조각 번호 배열. 머리는 첫 장에만, 꼬리는 마지막 장 맨 아래에만 놓인다.
  function paginate(items, o) {
    const pages = [[]];
    let used = Number(o.first) || 0;
    let table = null; // 지금 장에서 이어 붙이는 표 번호
    const need = (it, sameTable) => (Number(it.h) || 0) + (it.t != null && !sameTable ? Number(it.th) || 0 : 0);
    items.forEach((it, i) => {
      let h = need(it, it.t != null && it.t === table);
      // 소제목(• 세부 신청 내용 등)은 다음 조각과 떨어져 장 끝에 홀로 남지 않게
      const next = it.keep && items[i + 1] ? need(items[i + 1], items[i + 1].t != null && items[i + 1].t === table) : 0;
      if (pages[pages.length - 1].length && used + h + next > o.page) {
        pages.push([]);
        used = 0;
        table = null;
        h = need(it, false);
      }
      pages[pages.length - 1].push(i);
      used += h;
      table = it.t != null ? it.t : null;
    });
    // 꼬리가 마지막 장에 안 들어가면 빈 장에 꼬리만 두지 않는다 (한글 공문처럼 마지막 장에 본문 끝 + 꼬리).
    // 본문 마지막 조각(과 그 앞 소제목)을 다음 장으로 데려간다. 조각이 하나뿐이면 어쩔 수 없이 꼬리만 넘긴다.
    if (used + (Number(o.end) || 0) > o.page) {
      const last = pages[pages.length - 1];
      let k = last.length - 1;
      while (k > 0 && items[last[k - 1]].keep) k--;
      pages.push(k > 0 ? last.splice(k) : []);
    }
    return pages;
  }

  const PRINT_W_MM = 180; // A4 210mm - 좌우 여백 15mm × 2 (styles.css @page)
  const PRINT_H_MM = 264; // A4 297mm - 위아래 여백 15mm × 2 - 반올림 여유 3mm (styles.css .olp-page 와 같게)
  // 인쇄용 종이(#olPrintSheet)를 장으로 나눈다 — admin-letter · team-letter 의 [인쇄 · PDF] 가 부른다.
  // 반환: 장 수
  function fitPrint(sheet) {
    const src = sheet && sheet.querySelector('.olp');
    if (!src || typeof document === 'undefined') return 1;
    const box = document.createElement('div');
    box.className = 'olp-measure';
    box.appendChild(src.cloneNode(true));
    document.body.appendChild(box);
    const paper = box.firstElementChild;
    const body = paper.querySelector('.olp-body');
    const end = paper.querySelector('.olp-end');
    if (!body || !end) { box.remove(); return 1; }
    const mm = box.getBoundingClientRect().width / PRINT_W_MM;
    const top = (el) => el.getBoundingClientRect().top;

    // 본문 조각 — 문단은 통째로, 표는 줄 하나씩 (머리줄은 장마다 다시 단다)
    const units = [];
    const tables = [];
    for (const el of Array.from(body.children)) {
      if (el.tagName === 'TABLE') {
        const rows = Array.from(el.tBodies[0] ? el.tBodies[0].rows : []);
        const t = tables.push(el) - 1;
        rows.forEach((tr, k) => units.push({ el: tr, start: k ? top(tr) : top(el), t, th: rows.length ? top(rows[0]) - top(el) : 0 }));
        if (!rows.length) units.push({ el, start: top(el) });
      } else {
        units.push({ el, start: top(el), keep: el.classList.contains('olp-bullet') || el.classList.contains('olp-center') });
      }
    }
    const bodyEnd = body.getBoundingClientRect().bottom;
    units.forEach((u, i) => {
      u.h = (i + 1 < units.length ? units[i + 1].start : bodyEnd) - u.start;
      if (u.t != null && units[i].start === top(tables[u.t])) u.h -= u.th; // 첫 줄 높이에서 머리줄은 뺀다
    });
    const first = units.length ? units[0].start - paper.getBoundingClientRect().top : 0;
    const pages = paginate(units, { page: PRINT_H_MM * mm, first, end: end.getBoundingClientRect().height });

    // 장 만들기 — 첫 장에만 머리, 마지막 장에만 꼬리
    const pre = Array.from(paper.children).filter((el) => el !== body && el !== end);
    const out = document.createElement('div');
    out.className = 'olp-pages';
    pages.forEach((idx, p) => {
      const page = paper.cloneNode(false);
      page.classList.add('olp-page');
      if (p === 0) pre.forEach((el) => page.appendChild(el.cloneNode(true)));
      const pb = body.cloneNode(false);
      let cur = null; // 이 장에서 이어 붙이는 표의 tbody
      let curT = null;
      for (const i of idx) {
        const u = units[i];
        if (u.t != null && u.el.tagName === 'TR') {
          if (curT !== u.t) {
            const tb = tables[u.t].cloneNode(false);
            if (tables[u.t].tHead) tb.appendChild(tables[u.t].tHead.cloneNode(true));
            cur = document.createElement('tbody');
            tb.appendChild(cur);
            pb.appendChild(tb);
            curT = u.t;
          }
          cur.appendChild(u.el.cloneNode(true));
        } else {
          pb.appendChild(u.el.cloneNode(true));
          curT = null;
        }
      }
      page.appendChild(pb);
      if (p === pages.length - 1) page.appendChild(end.cloneNode(true));
      out.appendChild(page);
    });
    box.remove();
    sheet.replaceChildren(out);
    return pages.length;
  }

  const STATUS_KO = { draft: '작성 중', submitted: '검토 중', approved: '승인', needs_fix: '보완 요청' };
  const editable = (status) => status === 'draft' || status === 'needs_fix';

  // 직인 이미지 — PNG/JPEG data URL 만, 크기 상한 (화면이 줄여서 보낸다)
  const SEAL_MAX_BYTES = 400 * 1024;
  function sealOk(v) {
    const s = String(v || '');
    const m = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/=]+)$/.exec(s);
    if (!m || s.length > SEAL_MAX_BYTES) return false;
    // 형식 이름만 바꾼 다른 파일을 막는다 — base64 첫머리가 PNG(89 50 4E 47) · JPEG(FF D8 FF) 서명인지
    return m[1] === 'png' ? m[2].startsWith('iVBORw0KGgo') : m[2].startsWith('/9j/');
  }

  // 신청사항별 작성 예시 — 변경신청서(공식 양식) · 공문 칸의 회색 예시 글과 [작성 예시] 풍선이 쓴다
  const GUIDE_EX = {
    a1: { before: '- 수행기관 : 주식회사 ○○○', after: '- 수행기관 : 주식회사 △△△',
      reason: '- 법인 전환에 따라 사업수행기관을 신규 법인으로 변경' },
    a2: { before: '- AI 이미지 인식 시제품 1종 개발', after: '- AI 이미지 인식 시제품 2종 개발 (적용 분야 확대)',
      reason: '- 해외 파트너사 요청으로 적용 분야가 확대되어 사업목표를 조정' },
    a3: { before: '- 총괄책임자 : 대표이사 ○○○', after: '- 총괄책임자 : CTO △△△',
      reason: '- 대표이사 해외 체류 기간 증가로 국내 수행 총괄을 CTO 가 맡음' },
    a4: { before: '- 인건비 98,000,000원\n- 운영비 101,550,000원', after: '- 인건비 88,500,000원\n- 운영비 111,050,000원',
      reason: '- 참여인력 ○○○ 퇴사로 인한 인건비 감액 및 재료비 증액을 위한 비목 간 예산 조정' },
    a5: { before: '- 운영비 50,000,000원', after: '- 운영비 65,000,000원',
      reason: '- 시제품 추가 제작에 필요한 재료비 · 외주용역비 증가' },
    a6: { before: '- 총사업비 270,000,000원', after: '- 총사업비 290,000,000원',
      reason: '- 기업부담금(현금) 추가 투입에 따른 총사업비 증액' },
    a7: { before: '- 보수 98,000,000원\n- 일용임금 0원', after: '- 보수 87,000,000원\n- 일용임금 1,500,000원',
      reason: '- 참여인력 퇴사 및 컨퍼런스 지원인력 사용' },
    a8: { before: '- ○○은행 000-000000-00-000', after: '- △△은행 000-000000-00-000',
      reason: '- 신규 법인 명의 사업비 관리계좌 개설' },
    a9: { before: '- 해당 없음', after: '- GPU 서버 1대 (35,000,000원, 부가세 포함)',
      reason: '- 모델 학습량 증가로 자체 학습 장비 도입 필요' },
    n1: { before: '- 주소 : 서울특별시 ○○구 ○○길 00', after: '- 주소 : 서울특별시 △△구 △△길 00',
      reason: '- 사무실 이전' },
    n2: { before: '- 일반수용비 30,000,000원\n- 임차료 18,000,000원', after: '- 일반수용비 15,000,000원\n- 임차료 33,000,000원',
      reason: '- 클라우드 사용량 증가로 임차료 증액, 일반수용비 감액' },
    n3: { before: '- 대표이사 ○○○ (참여율 50%)\n- CTO △△△ (참여율 50%)', after: '- 대표이사 ○○○ (참여율 50%)\n- CTO △△△ (참여율 50%)\n- 마케팅 ☆☆☆ (참여율 100%, 신규)',
      reason: '- 사업 확대에 따라 마케팅 전담 인력 신규 채용' },
    n4: { before: '- 협력기관 A 와 기술 실증(PoC)', after: '- 협력기관 A · B 와 기술 실증(PoC) 및 마케팅 협업',
      reason: '- 신규 협력기관과의 마케팅 협업 필요' },
  };
  const exampleOf = (key) => GUIDE_EX[key] || { before: '- 변경 전 내용', after: '- 변경 후 내용', reason: '- 변경 사유' };

  // 작성 예시 — 사무국이 배포한 「협약 변경 신청 공문 예시 (기업)」과 같은 내용.
  // 팀 화면 [작성 예시 보기]가 이 값으로 종이를 그린다 (예시 원본의 보수 금액만 합계가 맞게 고쳤다).
  // 2026-11-19 사무국이 보낸 새 예시(… (기업) (1).hwp)로 바꿈 — 승인 · 통보를 함께 낸 공문
  const EXAMPLE = normalize({
    picks: ['a4', 'a7', 'n2', 'n3'],
    rows: [
      { key: 'a4', title: '비목 간 변경',
        before: '- 인건비 98,000,000원\n- 운영비 101,550,000원',
        after: '- 인건비 88,500,000원\n- 운영비 111,050,000원',
        reason: '- 참여인력 ○○○ 퇴사로 인한 인건비 감액 및 재료비 증액을 위한 비목 간 예산 조정' },
      { key: 'a7', title: '인건비 세목 간 변경',
        before: '- 보수 98,000,000원\n- 일용임금 0원',
        after: '- 보수 87,000,000원\n- 일용임금 1,500,000원',
        reason: '- 참여인력 퇴사 및 컨퍼런스 지원인력 사용' },
      { key: 'n2', title: '최초 협약예산의 세목 간 변경',
        before: '- 운영비_임차료 11,000,000원\n- 운영비_재료비 12,500,000원',
        after: '- 운영비_임차료 8,000,000원\n- 운영비_재료비 15,500,000원',
        reason: '- 사무실 임차료 할인에 따른 운영비 감액\n- 임차료 감액분을 재료비에 추가하여 프로토타입 제작 관련 재료 구매' },
      { key: 'n3', title: '참여연구원 및 참여율의 변경',
        before: '- 홍길동 (대표), 100%\n- 김철수 (CTO), 100%\n- 김숙희 (BD), 100%',
        after: '- 홍길동 (대표), 100%\n- 김철수 (CTO), 80%\n- 최영희 (BD), 100%',
        reason: '- 참여인력 김숙희의 퇴사 및 신규인원 채용' },
    ],
    docNo: '○○○-2026-001', appliedOn: '2026-11-13', corp: '주식회사 ○○○',
    footer: { zip: '00000', address: '서울특별시 ○○구 ○○길 00', homepage: 'https://www.example.co.kr',
      phone: '00-000-0000', fax: '00-000-0000', email: 'name@company.com', submitter: '홍길동' },
  });

  return {
    APPROVAL, NOTICE, ALL, KEYS, GUIDE, OFFICE, BIZ, SEAL, SEAL_MIN, SEAL_MAX, STATUS_KO, SEAL_MAX_BYTES, EXAMPLE,
    byKey, blank, normalize, kinds, groups, exampleOf, kindText, needsReply, statusText, submitError, editable, sealOk, dateKo,
    budgetFacts, rowFor, suggestPicks, fromSource,
    replyDefaults, normalizeReply, replyFilled,
    letterHtml, replyHtml, paginate, fitPrint,
  };
});
