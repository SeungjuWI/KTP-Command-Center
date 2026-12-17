'use strict';

/* 협약 변경 공문 — 운영사무국 화면 (사업비 관리 탭 안).
   팀이 낸 신청 공문을 열어 확인하고, 승인하면서 회신(승인) 공문을 만든다.
   회신 공문은 기업 공문으로 자동 채우고, 날짜 · 시행 번호처럼 사무국이 정할 칸만 직접 적는다.
   직인은 회사 절차로 찍으므로 화면에서는 비워 둔다 — [인쇄 · PDF] 로 뽑아 찍는다.
   admin.js 가 먼저 로드되어 $ / esc / api / toast / fmtDate / UI / ICONS 를 제공한다. */
(function () {
  const L = () => window.Letter;
  const ic = (k) => (window.ICONS ? ICONS[k] || '' : '');
  const LOGO = '/assets/letter-logo.jpg';

  let LIST = [];
  let filter = 'wait'; // wait | all
  let OPEN = null; // { team, letter }
  let REPLY = null; // 회신 공문 칸 (화면에서 고치는 중)
  let tab = 'reply';
  let dirty = false;

  async function load() {
    const box = $('#olAdminList');
    if (!box || !L()) return;
    try {
      const d = await api(`/api/admin/letters${filter === 'all' ? '?all=1' : ''}`);
      if (d.ready === false) {
        box.innerHTML = '<div class="empty">공문 테이블이 아직 없습니다. supabase/schema-letter.sql 을 적용해주세요.</div>';
        return;
      }
      LIST = d.letters || [];
      const n = filter === 'all' ? LIST.filter((x) => x.status === 'submitted').length : LIST.length;
      $('#olAdminCount').textContent = n ? `${n}건 대기` : '';
      // 사업비 관리 안쪽 탭 옆 숫자는 '검토 대기' 공문 수 — 보기(전체/대기)와 상관없이
      if (typeof setBmTabCount === 'function') setBmTabCount('letters', LIST.filter((x) => x.status === 'submitted').length);
      paintList();
    } catch (e) {
      box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    }
  }

  function paintList() {
    const box = $('#olAdminList');
    if (!LIST.length) {
      box.innerHTML = `<div class="empty">${filter === 'all' ? '받은 공문이 없어요.' : '검토를 기다리는 공문이 없어요.'}</div>`;
      return;
    }
    box.innerHTML = `<div class="bm-queue">${LIST.map((x) => {
      const titles = x.body.rows.map((r) => r.title).join(' · ');
      const ks = L().kinds(x.body).map((k) => L().GUIDE[k].name).join(' · ');
      return `<div class="bm-item">
        <div class="bm-main">
          <div class="bm-name"><b>${esc(x.teamName)}</b>
            <span class="pc-badge ${x.status}">${esc(L().statusText(x.status, x.body))}</span>
            <span class="bm-when">${fmtDate(x.submittedAt)} 제출</span></div>
          <div class="bm-what">${esc(ks || '구분 없음')} · ${esc(titles || '신청사항 없음')}</div>
        </div>
        <div class="bm-act">
          <button class="btn ${x.status === 'submitted' ? 'primary' : 'tds-tertiary'} sm" type="button" data-olopen="${esc(x.id)}">
            ${x.status === 'submitted' ? '검토하기' : '열기'}</button>
        </div>
      </div>`;
    }).join('')}</div>`;
  }

  // ==================== 한 건 열기 ====================
  let openSeq = 0;
  let opener = null; // 닫으면 초점을 돌려줄 [검토하기] 버튼
  async function openOne(id) {
    const my = ++openSeq;
    try {
      const d = await api(`/api/admin/letters/${encodeURIComponent(id)}`);
      if (my !== openSeq) return; // 늦게 온 앞 요청은 버린다
      OPEN = d;
      const year = (d.team && d.team.year) || undefined;
      REPLY = L().replyFilled(d.letter.reply, d.letter.body, { year });
      // 통보사항만 낸 공문은 회신 공문이 없다 — 기업 공문만 본다 (예전에 저장한 회신이 있으면 그건 보여준다)
      tab = d.letter.status === 'submitted' || !hasReply(d.letter) ? 'letter' : 'reply';
      dirty = false;
      paintModal();
    } catch (e) {
      toast(e.message, 'bad');
    }
  }

  const yearOf = () => (OPEN && OPEN.team && OPEN.team.year) || undefined;
  // 회신(승인) 공문을 다루는 공문인가 — 승인사항이 있거나, 예전 흐름에서 통보 공문에도 회신을
  // 저장해 둔 경우(2026-11-19 이전 승인 건). 예전 회신은 계속 보고 · 인쇄 · 고칠 수 있게 둔다.
  const savedReply = (x) => !!(x.reply && (x.reply.date || x.reply.docNo));
  const hasReply = (x) => L().needsReply(x.body) || (x.status === 'approved' && savedReply(x));

  function modalEl() {
    let ov = $('#olAdminModal');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'olAdminModal';
      ov.className = 'modal-overlay ol-modal';
      document.body.appendChild(ov);
      ov.addEventListener('click', onClick);
      ov.addEventListener('input', onInput);
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
    }
    return ov;
  }

  function fieldsHtml() {
    const r = REPLY;
    const dflt = L().replyDefaults(OPEN.letter.body, { year: yearOf() });
    const inp = (k, label, type, ph) => `<label class="ol-f"><span>${label}</span>
      <input type="${type || 'text'}" data-olr="${k}" value="${esc(r[k])}" placeholder="${esc(ph || '')}" /></label>`;
    const area = (k, label, rows) => `<label class="ol-f wide"><span>${label}
        ${r[k] !== dflt[k] ? `<button type="button" class="ol-reset" data-olrreset="${k}">자동 문구로</button>` : ''}</span>
      <textarea data-olr="${k}" rows="${rows || 2}">${esc(r[k])}</textarea></label>`;
    return `<div class="ol-info">
        ${inp('date', '회신 날짜 *', 'date')}
        ${inp('docNo', '시행 번호', 'text', 'LL-OF-2026-00-00')}
        ${area('subject', '제목', 1)}
        ${area('body', '3. 본문', 3)}
        ${area('kind', '가. 신청 구분', 1)}
        ${area('content', '나. 내용', 2)}
        ${area('detail', '다. 내역', 2)}
        ${area('coop', '라. 협조 사항', 2)}
        ${inp('email', '담당자 이메일 (꼬리말)', 'email', '선택')}
      </div>
      <p class="ol-help">기업 공문으로 자동으로 채운 문구예요. 고친 칸만 바뀌고, 직인은 인쇄한 뒤 회사 절차로 찍어주세요.</p>`;
  }

  function letterInfoHtml() {
    const x = OPEN.letter;
    const b = x.body;
    const g = (k) => L().GUIDE[k];
    const ks = L().kinds(b);
    return `<div class="ol-adm-info">
      <dl class="kv">
        <dt>신청 구분</dt><dd>${esc(ks.map((k) => g(k).name).join(' · ') || '—')}</dd>
        <dt>신청 날짜</dt><dd>${esc(L().dateKo(b.appliedOn) || '—')}</dd>
        <dt>제출</dt><dd>${esc(fmtDate(x.submittedAt) || '—')}</dd>
        <dt>제출자</dt><dd>${esc(b.footer.submitter || '—')} · ${esc(b.footer.email || '—')}</dd>
        <dt>변경신청</dt><dd>${x.changeId ? '승인된 변경신청으로 작성' : '<b>변경신청 없이 공문만 작성</b>'}</dd>
        <dt>직인</dt><dd>${x.hasSeal ? '있음' : '<b>없음</b>'}</dd>
        ${x.decisionNote ? `<dt>사무국 메모</dt><dd>${esc(x.decisionNote)}</dd>` : ''}
      </dl>
      ${ks.map((k) => `<div class="ol-guide"><b>${g(k).name}</b><ul>${g(k).rules.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`).join('')}
    </div>`;
  }

  function paperHtml() {
    const x = OPEN.letter;
    return tab === 'letter'
      ? L().letterHtml(x.body, { year: yearOf(), sealUrl: x.sealImg })
      : L().replyHtml(REPLY, x.body, { year: yearOf(), logo: LOGO });
  }
  // 화면용 — 좁은 화면에서도 글자가 읽히게 종이 폭을 지키고 가로로 넘긴다
  function paperBoxHtml() {
    return `<div class="ol-paperin">${paperHtml()}</div>`;
  }

  function paintModal() {
    const ov = modalEl();
    const x = OPEN.letter;
    const wait = x.status === 'submitted';
    // 승인사항이 있을 때만 회신(승인) 공문을 만든다. 통보사항은 기업이 알리는 것이라 회신 없이 '확인' 으로 끝낸다
    // (2026-11-19 사무국 확인). 승인 · 통보를 함께 낸 공문의 회신은 승인사항 줄만 담는다 (letter.js replyDefaults).
    const reply = hasReply(x);
    if (!reply) tab = 'letter';
    const mixed = L().needsReply(x.body) && L().kinds(x.body).includes('notice');
    ov.innerHTML = `<div class="ol-modal-box" role="dialog" aria-modal="true" aria-labelledby="olAdmTitle" tabindex="-1">
      <div class="ol-modal-head">
        <div><h3 id="olAdmTitle">${esc(OPEN.team.name || x.teamName)} · 협약 변경 공문</h3>
          <p class="hint">${esc(x.body.rows.map((r) => r.title).join(' · '))}</p></div>
        <span class="pc-badge ${x.status}">${esc(L().statusText(x.status, x.body))}</span>
        <button type="button" class="qd-ico" data-olclose aria-label="닫기">${ic('close')}</button>
      </div>
      ${reply ? `<div class="ol-modal-tabs tds-seg" role="tablist">
        <button type="button" data-oltab="letter" class="${tab === 'letter' ? 'on' : ''}">기업 신청 공문</button>
        <button type="button" data-oltab="reply" class="${tab === 'reply' ? 'on' : ''}">회신(승인) 공문</button>
      </div>` : ''}
      ${!reply ? `<p class="ol-help ol-adm-note">${ic('send')}<span><b>통보사항만 낸 공문이에요.</b> 회신 공문 없이 확인만 하면 돼요.</span></p>`
        : mixed ? `<p class="ol-help ol-adm-note">${ic('check')}<span><b>승인 · 통보를 함께 낸 공문이에요.</b> 회신 공문은 승인사항 줄만 담아요.</span></p>` : ''}
      <div class="ol-split">
        <div class="ol-edit">${tab === 'letter' ? letterInfoHtml() : fieldsHtml()}</div>
        <div class="ol-view"><div class="ol-view-head"><b>${tab === 'letter' ? '기업이 낸 공문' : '회신 공문 미리보기'}</b>
          <span>A4</span></div><div class="ol-paperbox" id="olAdmPaper">${paperBoxHtml()}</div></div>
      </div>
      <div class="ol-modal-foot">
        <span class="mc-state" id="olAdmState"></span>
        <button class="btn ghost sm icon-btn" type="button" data-olprint>${ic('file')}<span>${tab === 'letter' ? '기업 공문' : '회신 공문'} 인쇄 · PDF</span></button>
        ${reply && !wait && x.status === 'approved' ? '<button class="btn ghost sm" type="button" data-olrsave>회신 저장</button>' : ''}
        ${wait ? `<button class="btn ghost sm danger" type="button" data-oldecide="0">보완 요청</button>
                  <button class="btn primary sm" type="button" data-oldecide="1">${reply ? '승인하고 회신 공문 만들기' : '확인 완료'}</button>` : ''}
      </div>
    </div>`;
    const was = ov.classList.contains('show');
    ov.classList.add('show');
    if (!was) ov.querySelector('.ol-modal-box').focus();
    setDirty(dirty);
  }

  function setDirty(on) {
    dirty = on;
    const s = $('#olAdmState');
    if (s) s.textContent = on ? '저장하지 않은 회신 내용이 있어요' : '';
  }

  let t = null;
  function onInput(e) {
    const el = e.target;
    if (!el.matches('[data-olr]')) return;
    REPLY[el.dataset.olr] = el.value;
    setDirty(true);
    clearTimeout(t);
    t = setTimeout(() => { const p = $('#olAdmPaper'); if (p) p.innerHTML = paperBoxHtml(); }, 80);
  }

  async function close() {
    if (dirty && !(await UI.confirm({ title: '저장하지 않은 회신 내용이 있어요', message: '닫으면 고친 내용은 사라져요.', confirmText: '닫기' }))) return;
    const ov = $('#olAdminModal');
    if (ov) ov.classList.remove('show');
    OPEN = null;
    dirty = false;
    if (opener && document.contains(opener)) opener.focus();
  }

  async function saveReply() {
    try {
      await api(`/api/admin/letters/${encodeURIComponent(OPEN.letter.id)}/reply`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reply: REPLY, seenAt: OPEN.letter.submittedAt }),
      });
      OPEN.letter.reply = { ...REPLY };
      setDirty(false);
      toast('회신 공문을 저장했어요.', 'good');
    } catch (e) {
      toast(e.message, 'bad');
    }
  }

  async function decide(approve) {
    let note = '';
    const reply = L().needsReply(OPEN.letter.body);
    if (approve && !reply) {
      // 통보사항만 — 회신 공문 없이 확인으로 끝낸다
      const ok = await UI.confirm({
        title: '통보 내용을 확인할까요?',
        message: `${esc(OPEN.team.name || '')} 팀이 통보한 협약 변경을 확인으로 처리합니다.<br />회신 공문은 만들지 않고, 팀 화면에 확인으로 표시돼요.`,
        confirmText: '확인 완료',
        icon: ic('check'),
      });
      if (!ok) return;
    } else if (approve) {
      if (!REPLY.date) {
        tab = 'reply';
        paintModal();
        toast('회신 공문의 날짜를 먼저 골라주세요.', 'bad');
        const d = document.querySelector('[data-olr="date"]');
        if (d) d.focus();
        return;
      }
      const ok = await UI.confirm({
        title: '공문을 승인할까요?',
        message: `${esc(OPEN.team.name || '')} 팀 공문을 승인하고 회신 공문 내용을 저장합니다.<br />팀 화면에 승인으로 표시돼요.`,
        confirmText: '승인',
        icon: ic('check'),
      });
      if (!ok) return;
    } else {
      note = await UI.reason({
        title: '보완 요청', message: '팀이 무엇을 고쳐야 하는지 적어주세요. 팀 화면에 그대로 보여요.',
        confirmText: '보완 요청', danger: true,
      });
      if (!note) return;
    }
    try {
      await api(`/api/admin/letters/${encodeURIComponent(OPEN.letter.id)}/decide`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approve, note, reply: approve && reply ? REPLY : undefined, seenAt: OPEN.letter.submittedAt }),
      });
      toast(!approve ? '보완을 요청했어요.'
        : reply ? '승인했어요. 회신 공문을 인쇄해 직인을 찍어 보내주세요.' : '확인으로 처리했어요.', 'good');
      dirty = false;
      const id = OPEN.letter.id;
      await load();
      if (approve) await openOne(id);
      else close();
    } catch (e) {
      toast(e.message, 'bad');
    }
  }

  function print() {
    let sheet = $('#olPrintSheet');
    if (!sheet) {
      sheet = document.createElement('div');
      sheet.id = 'olPrintSheet';
      document.body.appendChild(sheet);
    }
    sheet.innerHTML = paperHtml();
    L().fitPrint(sheet); // 꼬리(날짜 · 사명 · 꼬리말)를 마지막 장 맨 아래로
    document.body.classList.add('ol-printing');
    const done = () => {
      document.body.classList.remove('ol-printing');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
  }

  function onClick(e) {
    const tEl = e.target;
    if (tEl.closest('[data-olclose]')) return close();
    const tb = tEl.closest('[data-oltab]');
    if (tb) { tab = tb.dataset.oltab; return paintModal(); }
    if (tEl.closest('[data-olprint]')) return print();
    if (tEl.closest('[data-olrsave]')) return saveReply();
    const dc = tEl.closest('[data-oldecide]');
    if (dc) return decide(dc.dataset.oldecide === '1');
    const rs = tEl.closest('[data-olrreset]');
    if (rs) {
      e.preventDefault();
      const k = rs.dataset.olrreset;
      REPLY[k] = L().replyDefaults(OPEN.letter.body, { year: yearOf() })[k];
      setDirty(true);
      return paintModal();
    }
  }

  document.addEventListener('click', (e) => {
    const o = e.target.closest('[data-olopen]');
    if (o) { opener = o; return openOne(o.dataset.olopen); }
    const f = e.target.closest('#olAdminSeg [data-k]');
    if (f) {
      filter = f.dataset.k;
      document.querySelectorAll('#olAdminSeg [data-k]').forEach((b) => {
        b.classList.toggle('on', b === f);
        b.setAttribute('aria-checked', String(b === f));
      });
      load();
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && OPEN && $('#olAdminModal.show') && !document.querySelector('.modal-overlay.show:not(#olAdminModal)')) close();
  });

  window.AdminLetter = { load };
})();
