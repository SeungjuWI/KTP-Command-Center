'use strict';
// 사무국의 손이 덜 가게 하는 세 가지 (2026-12 추가)
//   AWork   — 대시보드 맨 위 "처리할 일". 탭을 돌아다니지 않고 어디에 일이 남았는지 본다.
//   AReview — 검토 화면. 증빙을 새 창으로 열고 돌아와 드롭다운을 바꾸던 것을
//             한 화면에서 보고 → 승인/보완 → 다음 건으로 이어 가게 한다.
//   FixTpl  — 보완 사유를 매번 새로 쓰지 않게 자주 쓰는 문구를 눌러 넣는다.
// admin.js 의 전역($, $$, api, esc, won, toast, STATUS, catById, teamById, fmtDate, askFixReason …)을 쓴다.

// ===== 자주 쓰는 보완 사유 =====
const FixTpl = (() => {
  const KEY = 'ktp_fix_recent';
  const BASE = [
    '결제자 이름이 보이지 않습니다. 이름이 나온 영수증으로 다시 첨부해 주세요.',
    '신규 법인이 비용을 정산해 준 이체확인증이 빠져 있습니다.',
    '적어 주신 금액과 증빙의 금액이 다릅니다. 금액을 확인해 주세요.',
    '대상 월과 증빙의 기간이 맞지 않습니다.',
    '파일이 잘리거나 흐려서 내용을 확인할 수 없습니다. 원본으로 다시 올려 주세요.',
    '필수 증빙 중 일부가 빠져 있습니다. 체크리스트의 자료를 모두 합쳐 다시 제출해 주세요.',
  ];
  const recent = () => {
    try { return (JSON.parse(localStorage.getItem(KEY)) || []).filter((x) => typeof x === 'string'); }
    catch { return []; }
  };
  function remember(text) {
    const t = String(text || '').trim();
    if (!t || BASE.includes(t)) return;
    try { localStorage.setItem(KEY, JSON.stringify([t, ...recent().filter((x) => x !== t)].slice(0, 5))); } catch {}
  }
  // 모달이 열릴 때마다 다시 그린다 — 방금 쓴 사유가 바로 "최근" 에 올라오게
  function paint() {
    const box = $('#fixChips');
    if (!box) return;
    const rec = recent();
    const chip = (t) => `<button type="button" class="fix-chip" data-t="${esc(t)}">${esc(t.length > 34 ? t.slice(0, 33) + '…' : t)}</button>`;
    box.innerHTML =
      (rec.length ? `<p class="fix-chips-l">최근에 쓴 사유</p><div class="fix-chips-row">${rec.map(chip).join('')}</div>` : '') +
      `<p class="fix-chips-l">자주 쓰는 사유</p><div class="fix-chips-row">${BASE.map(chip).join('')}</div>`;
    box.querySelectorAll('.fix-chip').forEach((b) => b.addEventListener('click', () => {
      const ta = $('#fixReason');
      const cur = ta.value.trim();
      // 여러 개를 누르면 줄을 바꿔 이어 붙인다 — 한 건에 사유가 둘일 때가 많다
      ta.value = cur ? (cur.includes(b.dataset.t) ? cur : cur + '\n' + b.dataset.t) : b.dataset.t;
      ta.focus();
    }));
  }
  return { paint, remember };
})();

// ===== 처리할 일 =====
const AWork = (() => {
  let work = null;
  const DAY = 864e5;
  // "3일째" — 얼마나 묵었는지가 우선순위를 정한다
  function waited(iso) {
    if (!iso) return '';
    const d = Math.floor((Date.now() - Date.parse(iso)) / DAY);
    return d <= 0 ? '오늘 들어옴' : `가장 오래된 건 ${d}일째`;
  }
  const noti = (key) => {
    const items = (typeof notiLast !== 'undefined' && notiLast && notiLast.items) || [];
    return items.find((i) => i.key === key && i.act);
  };

  function tiles() {
    const w = work || { pending: { count: 0 }, fix: { count: 0 }, missing: [] };
    const out = [];
    if (w.pending.count) out.push({
      key: 'pending', tone: 'blue', icon: 'clock', n: w.pending.count, unit: '건',
      title: '검토 대기 증빙', sub: `${w.pending.teams}팀 · ${waited(w.pending.oldestAt)}`, cta: '검토 시작',
    });
    if (w.fix.count) out.push({
      key: 'fix', tone: 'red', icon: 'alert', n: w.fix.count, unit: '건',
      title: '보완 요청 후 대기', sub: `${w.fix.teams}팀이 다시 내야 해요 · ${waited(w.fix.oldestAt)}`, cta: '목록 보기',
    });
    const plan = noti('plan');
    if (plan) out.push({ key: 'plan', tone: 'blue', icon: 'edit', n: plan.count, unit: '건', title: '변경신청 검토 대기', sub: plan.detail, cta: '검토하기' });
    const req = noti('request');
    if (req) out.push({ key: 'request', tone: 'blue', icon: 'lock', n: req.count, unit: '건', title: '변경 권한 요청', sub: req.detail, cta: '승인하기' });
    const qna = noti('qna');
    if (qna) out.push({ key: 'qna', tone: 'blue', icon: 'chat', n: qna.count, unit: '건', title: '답변 안 한 질문', sub: qna.detail, cta: '답변하기' });
    const missTeams = new Set();
    (w.missing || []).forEach((m) => m.teams.forEach((t) => missTeams.add(String(t.id))));
    if (missTeams.size) out.push({
      key: 'missing', tone: 'grey', icon: 'users', n: missTeams.size, unit: '팀',
      title: '아직 안 낸 항목이 있는 팀',
      sub: w.missing.slice(0, 3).map((m) => `${m.label} ${m.teams.length}팀`).join(' · ') + (w.missing.length > 3 ? ' …' : ''),
      cta: '안내문 만들기',
    });
    return out;
  }

  function paint(next) {
    if (next) work = next;
    const box = $('#dashWork');
    if (!box) return;
    const list = tiles();
    if (!list.length) {
      box.innerHTML = `<div class="wk-empty">${ICONS.checkCircle}<b>지금 처리할 일이 없어요</b></div>`;
      return;
    }
    box.innerHTML = `<div class="wk-head"><b>처리할 일</b></div>
      <div class="wk-row">${list.map((t) => `
        <button type="button" class="wk-tile ${t.tone}" data-wk="${t.key}">
          <span class="wk-ic">${ICONS[t.icon] || ''}</span>
          <span class="wk-main">
            <span class="wk-title">${esc(t.title)}</span>
            <span class="wk-n">${t.n}<i>${t.unit}</i></span>
            <span class="wk-sub">${esc(t.sub)}</span>
          </span>
          <span class="wk-cta">${esc(t.cta)} →</span>
        </button>`).join('')}</div>`;
    box.querySelectorAll('[data-wk]').forEach((b) => b.addEventListener('click', () => go(b.dataset.wk)));
  }

  function go(key) {
    if (key === 'pending') return AReview.start({ status: 'submitted' });
    if (key === 'fix') {
      resetArchiveFilters();
      $('#arStatus').value = 'needs_fix';
      return activate('archive');
    }
    if (key === 'plan') { goBmTab('queue'); return activate('budgetmgmt'); }
    if (key === 'request') return activate('teams');
    if (key === 'qna') return activate('qna');
    if (key === 'missing') return openMissing();
  }

  // 아직 안 낸 팀 — 항목별로 모아 보여주고, 슬랙·메일에 붙일 안내문을 만들어 준다.
  // 1기에는 이 명단을 표에서 눈으로 세어 독촉 공지를 따로 썼다.
  function remindText(m) {
    return `[K-TECH PIONEERS] ${m.label} 증빙 제출 안내\n\n` +
      `아래 팀은 아직 ${m.label} 증빙이 접수되지 않았습니다.\n` +
      `워크스페이스의 [증빙 제출] 메뉴에서 제출해 주세요. 해당 사항이 없는 팀은 회신으로 알려 주세요.\n\n` +
      `대상 (${m.teams.length}팀): ${m.teams.map((t) => t.name).join(', ')}`;
  }
  function openMissing() {
    let m = $('#wkMissModal');
    if (!m) {
      document.body.insertAdjacentHTML('beforeend',
        `<div class="modal-overlay" id="wkMissModal"><div class="modal modal-lg">
           <h3>아직 안 낸 항목이 있는 팀</h3>
           <p class="sub" style="margin:-4px 0 16px">한 건도 내지 않은 팀을 항목별로 모았어요. 해당 사항이 없어 안 낸 팀도 섞여 있으니 보내기 전에 확인하세요.</p>
           <div id="wkMissBody"></div>
           <div class="row-btns"><button class="btn ghost" id="wkMissClose">닫기</button></div>
         </div></div>`);
      m = $('#wkMissModal');
      $('#wkMissClose').addEventListener('click', () => m.classList.remove('show'));
      m.addEventListener('click', (e) => { if (e.target === m) m.classList.remove('show'); });
    }
    const list = (work && work.missing) || [];
    $('#wkMissBody').innerHTML = list.map((x, i) => `
      <div class="wk-miss">
        <div class="wk-miss-head"><b>${esc(x.label)}</b><span>${x.teams.length}팀</span>
          <button type="button" class="btn ghost sm" data-copy="${i}">${ICONS.copy}<span>안내문 복사</span></button></div>
        <div class="wk-miss-teams">${x.teams.map((t) => `<span>${esc(t.name)}</span>`).join('')}</div>
      </div>`).join('');
    $('#wkMissBody').querySelectorAll('[data-copy]').forEach((b) => b.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(remindText(list[Number(b.dataset.copy)]));
        toast('안내문을 복사했어요. 슬랙이나 메일에 붙여 넣으세요', 'good');
      } catch { toast('복사하지 못했어요. 브라우저에서 클립보드 사용을 허용해 주세요', 'bad'); }
    }));
    m.classList.add('show');
  }

  return { paint };
})();

// ===== 검토 화면 =====
const AReview = (() => {
  let list = [];
  let idx = 0;
  let touched = false; // 닫을 때 목록을 다시 불러올지

  const el = () => $('#rvOverlay');
  function ensure() {
    if (el()) return;
    document.body.insertAdjacentHTML('beforeend', `
      <div class="rv-overlay" id="rvOverlay" role="dialog" aria-modal="true" aria-label="증빙 검토">
        <div class="rv">
          <div class="rv-doc" id="rvDoc"></div>
          <aside class="rv-side">
            <div class="rv-top">
              <b id="rvPos"></b>
              <button type="button" class="rv-x" id="rvClose" aria-label="닫기">${ICONS.close}</button>
            </div>
            <div class="rv-bar"><i id="rvBar"></i></div>
            <div class="rv-body" id="rvBody"></div>
            <div class="rv-acts">
              <button type="button" class="btn primary block" id="rvApprove">승인 <kbd>A</kbd></button>
              <button type="button" class="btn ghost block rv-fix" id="rvFix">보완 요청 <kbd>R</kbd></button>
              <div class="rv-nav">
                <button type="button" class="btn ghost sm" id="rvPrev">← 이전 <kbd>K</kbd></button>
                <button type="button" class="btn ghost sm" id="rvNext">다음 <kbd>J</kbd> →</button>
              </div>
            </div>
          </aside>
        </div>
      </div>`);
    $('#rvClose').addEventListener('click', close);
    $('#rvApprove').addEventListener('click', () => decide('approved'));
    $('#rvFix').addEventListener('click', () => decide('needs_fix'));
    $('#rvPrev').addEventListener('click', () => move(-1));
    $('#rvNext').addEventListener('click', () => move(1));
    document.addEventListener('keydown', onKey);
  }

  function onKey(e) {
    const o = el();
    if (!o || !o.classList.contains('show')) return;
    // 보완 사유를 적는 중이면 단축키를 먹지 않는다
    if ($('#fixModal') && $('#fixModal').classList.contains('show')) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '')) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'escape') { e.preventDefault(); close(); }
    else if (k === 'a') { e.preventDefault(); decide('approved'); }
    else if (k === 'r') { e.preventDefault(); decide('needs_fix'); }
    else if (k === 'j' || k === 'arrowright') { e.preventDefault(); move(1); }
    else if (k === 'k' || k === 'arrowleft') { e.preventDefault(); move(-1); }
  }

  const cur = () => list[idx];
  const leftCount = () => list.filter((s) => s.status === 'submitted').length;

  function row(label, value) {
    return value ? `<div class="rv-kv"><span>${label}</span><b>${value}</b></div>` : '';
  }

  function paint() {
    const s = cur();
    if (!s) return;
    const c = catById(s.category_id), t = teamById(s.team_id);
    $('#rvPos').textContent = `${idx + 1} / ${list.length}`;
    const done = list.length - leftCount();
    $('#rvBar').style.width = `${Math.round((done / list.length) * 100)}%`;
    const missing = s.fileMissing === true;
    $('#rvDoc').innerHTML = missing
      ? `<div class="rv-nodoc">${ICONS.alert}<b>구글드라이브에서 파일을 찾을 수 없어요</b><span>드라이브에서 직접 지웠거나 휴지통으로 옮긴 경우예요.</span></div>`
      : `<iframe title="증빙 파일" src="/api/admin/file/${encodeURIComponent(s.id)}?inline=1"></iframe>`;
    $('#rvBody').innerHTML = `
      <div class="rv-team">${esc(t ? t.name : s.team_id)}</div>
      <div class="rv-tags">
        <span class="arc-badge cat-${esc(s.category_id)}">${c ? catIcon(c.id) + '<span>' + esc(c.label) + '</span>' : esc(s.category_id)}</span>
        <span class="tag tag-${s.status}">${STATUS[s.status]}</span>
      </div>
      <div class="rv-kvs">
        ${row('대상자', esc(s.person_name || ''))}
        ${row('대상 월', esc(s.month || ''))}
        ${row('팀이 적은 금액', s.amount ? won(s.amount) : '')}
        ${row('제출', esc(fmtDate(s.submitted_at)))}
        ${row('파일', esc(s.stored_name || s.original_name || ''))}
      </div>
      ${s.status === 'needs_fix' && s.fix_reason ? `<div class="fix-note">${ICONS.alert}<span>보완 요청: ${esc(s.fix_reason)}</span></div>` : ''}
      <a class="rv-open" href="/api/admin/file/${encodeURIComponent(s.id)}" target="_blank" rel="noopener">${ICONS.external}<span>새 창에서 크게 보기</span></a>
      <p class="rv-left">${leftCount() ? `검토가 남은 증빙 ${leftCount()}건` : '이 묶음은 모두 검토했어요'}</p>`;
    $('#rvPrev').disabled = idx === 0;
    $('#rvNext').disabled = idx === list.length - 1;
    $('#rvApprove').disabled = s.status === 'approved';
  }

  function move(d) {
    const n = idx + d;
    if (n < 0 || n >= list.length) return;
    idx = n;
    paint();
  }

  // 판단한 뒤에는 아직 안 본 다음 건으로 넘어간다. 더 없으면 끝났다고 알리고 닫는다.
  function advance() {
    for (let step = 1; step <= list.length; step++) {
      const n = (idx + step) % list.length;
      if (list[n].status === 'submitted') { idx = n; paint(); return; }
    }
    paint();
    toast('이 묶음을 모두 검토했어요', 'good');
    close();
  }

  async function decide(next) {
    const s = cur();
    if (!s || (next === 'approved' && s.status === 'approved')) return;
    const prev = { status: s.status, fix_reason: s.fix_reason || null };
    const body = { status: next };
    if (next === 'needs_fix') {
      const r = await askFixReason(s.fix_reason || '');
      if (!r.ok) return;
      body.fix_reason = r.reason;
    }
    const patch = (b) => api('/api/admin/submissions/' + s.id, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b),
    });
    try {
      await patch(body);
    } catch (e) { toast(e.message, 'bad'); return; }
    s.status = next;
    s.fix_reason = body.fix_reason || null;
    touched = true;
    toast(next === 'approved' ? '승인했어요' : '보완을 요청했어요', 'good', {
      onUndo: async () => {
        await patch(prev);
        s.status = prev.status; s.fix_reason = prev.fix_reason;
        toast('되돌렸어요', 'undo');
        if (el().classList.contains('show')) { idx = list.indexOf(s); paint(); } else refresh();
      },
    });
    advance();
  }

  function refresh() {
    const active = (document.querySelector('.panel.active') || {}).id;
    if (active === 'panel-dashboard') loadDashboard();
    if (active === 'panel-archive') loadArchive();
    if (typeof loadNoti === 'function') loadNoti();
  }

  function open(rows, at) {
    if (!rows || !rows.length) return;
    ensure();
    list = rows;
    idx = Math.max(0, Math.min(at || 0, rows.length - 1));
    touched = false;
    el().classList.add('show');
    document.body.classList.add('rv-lock');
    paint();
  }

  function close() {
    const o = el();
    if (!o) return;
    o.classList.remove('show');
    document.body.classList.remove('rv-lock');
    $('#rvDoc').innerHTML = ''; // 파일 보기를 내려 메모리를 돌려준다
    if (touched) refresh();
  }

  // 조건에 맞는 증빙을 오래 기다린 순서로 불러와 첫 건부터 본다
  async function start(filter) {
    const p = new URLSearchParams({ pageSize: '100' });
    Object.entries(filter || {}).forEach(([k, v]) => { if (v) p.set(k, v); });
    let rows;
    try { rows = (await api('/api/admin/submissions?' + p.toString())).submissions || []; }
    catch (e) { toast(e.message, 'bad'); return; }
    if (!rows.length) { toast('검토할 증빙이 없어요', 'good'); return; }
    rows.sort((a, b) => Date.parse(a.submitted_at) - Date.parse(b.submitted_at));
    open(rows, 0);
  }

  return { open, start, close };
})();

window.AWork = AWork;
window.AReview = AReview;
window.FixTpl = FixTpl;
