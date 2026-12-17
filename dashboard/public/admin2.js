'use strict';
// KTP 운영 — 새 관리자 화면 (2026-12)
// 화면은 넷이다: 오늘 할 일 · 증빙 검토 · 정산 · 팀.
// 예전 화면(/admin/classic)과 같은 서버 API 를 쓴다. 아직 옮기지 않은 기능은 왼쪽 아래 링크로 예전 화면을 연다.

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
// 팀이 적어낸 이름·파일명이 그대로 화면에 들어가므로 반드시 통과시킨다
const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (m) => ESC[m]);
const nf = (n) => Number(n || 0).toLocaleString('ko-KR');
const won = (n) => nf(n) + '원';
const digits = (v) => String(v || '').replace(/[^\d]/g, '');
const DAY = 864e5;
const daysAgo = (iso) => Math.max(0, Math.floor((Date.now() - Date.parse(iso)) / DAY));
const dateShort = (iso) => {
  const d = new Date(iso);
  return `${d.getMonth() + 1}. ${d.getDate()}.`;
};
const dateFull = (iso) => new Date(iso).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });

const IC = {
  inbox: '<path d="M3 13.5 5.6 5.8A1.5 1.5 0 0 1 7 4.8h10a1.5 1.5 0 0 1 1.4 1L21 13.5v4.2a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 17.7Z"/><path d="M3 13.5h5l1.2 2.4h5.6l1.2-2.4h5"/>',
  doc: '<path d="M7 3.5h7l4.5 4.5v11A1.5 1.5 0 0 1 17 20.5H7A1.5 1.5 0 0 1 5.5 19V5A1.5 1.5 0 0 1 7 3.5Z"/><path d="M14 3.5V8h4.5"/><path d="m9 14 2.2 2.2L15.3 12"/>',
  won: '<circle cx="12" cy="12" r="8.5"/><path d="m8 9.5 1.6 5.5L12 10l2.4 5L16 9.5"/><path d="M7.5 12h9"/>',
  team: '<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19a5.5 5.5 0 0 1 11 0"/><path d="M16 5.8a3 3 0 0 1 0 5.6"/><path d="M17.5 14.3a5.5 5.5 0 0 1 3 4.7"/>',
  chev: '<path d="m7 10 5 5 5-5"/>',
  pouch: '<path d="M9 4h6l-1.4 3.2h-3.2Z"/><path d="M10.4 7.2C6.8 8.8 4.5 12 4.5 15.2c0 3 2.4 4.8 7.5 4.8s7.5-1.8 7.5-4.8c0-3.2-2.3-6.400-5.900-8"/><path d="M12 11v5.500"/>',
  chat: '<path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.500 3.500V16h0A2.500 2.500 0 0 1 4 13.500Z"/>',
  list: '<path d="M8.500 6.500h11M8.500 12h11M8.500 17.500h11"/><path d="M4.500 6.500h.01M4.500 12h.01M4.500 17.500h.01"/>',
  book: '<path d="M4 5.500A1.500 1.500 0 0 1 5.500 4H10a2 2 0 0 1 2 2v13a1.600 1.600 0 0 0-1.600-1.600H4Z"/><path d="M20 5.500A1.500 1.500 0 0 0 18.500 4H14a2 2 0 0 0-2 2v13a1.600 1.600 0 0 1 1.600-1.600H20Z"/>',
  lock: '<rect x="5" y="10.500" width="14" height="9.500" rx="2"/><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  folder: '<path d="M3.500 7A1.500 1.500 0 0 1 5 5.500h4.200l2 2.200H19a1.500 1.500 0 0 1 1.500 1.500v8.300A1.500 1.500 0 0 1 19 19H5a1.500 1.500 0 0 1-1.500-1.500Z"/>',
  check: '<path d="m5.5 12.5 4.2 4.2L18.5 8"/>',
  out: '<path d="M14 5h5v5"/><path d="M19 5 10.5 13.5"/><path d="M18 14v4.5A1.5 1.5 0 0 1 16.5 20h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10"/>',
  down: '<path d="M12 4v11"/><path d="m7.5 11 4.5 4.5 4.5-4.5"/><path d="M5 19.5h14"/>',
  copy: '<rect x="8.5" y="8.5" width="11" height="11" rx="2"/><path d="M5.5 15.5h-1a1 1 0 0 1-1-1v-10a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/>',
  back: '<path d="m14 6-6 6 6 6"/>',
  next: '<path d="m10 6 6 6-6 6"/>',
};
const icon = (k) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${IC[k] || ''}</svg>`;

const STATUS = { submitted: '검토 대기', needs_fix: '보완 요청 중', approved: '승인' };
const ST_CLASS = { submitted: 'wait', needs_fix: 'fix', approved: 'ok' };
const st = (status) => `<span class="st ${ST_CLASS[status] || 'none'}">${STATUS[status] || status}</span>`;

// ---- 드롭다운 ----
// 브라우저 기본 select 는 운영체제마다 모양과 화살표 위치가 달라서 직접 그린다.
// 원래 select 는 값 보관용으로 숨겨 두고, 고르면 change 를 그대로 일으켜 기존 코드가 그대로 돈다.
function enhanceSelects(root = document) {
  $$('select', root).forEach((sel) => {
    if (sel.dataset.dd) {
      // 이미 바꾼 select — 옵션이 새로 채워졌을 수 있으니 버튼 글자만 다시 맞춘다
      const lab = sel.parentElement.querySelector('.dd-label');
      if (lab) lab.textContent = (sel.selectedOptions[0] || {}).textContent || '';
      return;
    }
    sel.dataset.dd = '1';
    const wrap = document.createElement('div');
    wrap.className = 'dd' + (sel.closest('.cohort') ? ' dd-block' : '');
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.hidden = true;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'dd-btn';
    btn.setAttribute('aria-haspopup', 'listbox');
    btn.setAttribute('aria-expanded', 'false');
    if (sel.getAttribute('aria-label')) btn.setAttribute('aria-label', sel.getAttribute('aria-label'));
    btn.innerHTML = `<span class="dd-label"></span>${icon('chev')}`;
    const pop = document.createElement('div');
    pop.className = 'dd-pop';
    pop.setAttribute('role', 'listbox');
    pop.hidden = true;
    wrap.append(btn, pop);
    const label = $('.dd-label', btn);
    let active = -1;
    const opts = () => [...sel.options];
    const sync = () => { label.textContent = (sel.selectedOptions[0] || {}).textContent || ''; };
    const paint = () => {
      pop.innerHTML = opts().map((o, i) => `<button type="button" role="option" class="dd-opt${o.selected ? ' sel' : ''}${i === active ? ' act' : ''}" data-i="${i}" aria-selected="${o.selected}"><span>${esc(o.textContent)}</span>${o.selected ? icon('check') : ''}</button>`).join('');
      const a = $('.dd-opt.act', pop);
      if (a) a.scrollIntoView({ block: 'nearest' });
    };
    const close = () => { pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); wrap.classList.remove('open'); };
    const open = () => {
      $$('.dd.open').forEach((w) => w !== wrap && w.dispatchEvent(new Event('dd-close')));
      active = sel.selectedIndex;
      paint();
      pop.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
      wrap.classList.add('open');
      // 화면 오른쪽 끝에 가까우면 오른쪽에 맞춰 연다
      pop.classList.toggle('right', btn.getBoundingClientRect().left + pop.offsetWidth > window.innerWidth - 12);
    };
    const pick = (i) => {
      if (i < 0 || i >= sel.options.length) return;
      const changed = sel.selectedIndex !== i;
      sel.selectedIndex = i;
      sync(); close(); btn.focus();
      if (changed) sel.dispatchEvent(new Event('change', { bubbles: true }));
    };
    wrap.addEventListener('dd-close', close);
    btn.addEventListener('click', () => (pop.hidden ? open() : close()));
    pop.addEventListener('click', (e) => { const o = e.target.closest('.dd-opt'); if (o) pick(Number(o.dataset.i)); });
    btn.addEventListener('keydown', (e) => {
      if (pop.hidden) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
        return;
      }
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(sel.options.length - 1, active + 1); paint(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(0, active - 1); paint(); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(active); }
      else if (e.key === 'Tab') close();
    });
    sync();
  });
}
document.addEventListener('click', (e) => {
  $$('.dd.open').forEach((w) => { if (!w.contains(e.target)) w.dispatchEvent(new Event('dd-close')); });
});

// ---- 서버 ----
async function api(url, opts) {
  const r = await fetch(url, opts);
  let body = null;
  try { body = await r.json(); } catch {}
  if (r.status === 401) { showLogin(); throw new Error('로그인이 필요합니다.'); }
  if (!r.ok) throw new Error((body && body.error) || `요청을 처리하지 못했습니다 (${r.status})`);
  return body;
}
const send = (url, method, data) => api(url, {
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
});

// ---- 알림 ----
let toastTimer;
function toast(msg, opt = {}) {
  const t = $('#toast');
  t.className = 'toast show' + (opt.bad ? ' bad' : '');
  t.innerHTML = `<span>${esc(msg)}</span>${opt.undo ? '<button type="button">되돌리기</button>' : ''}`;
  if (opt.undo) $('button', t).addEventListener('click', () => { t.className = 'toast'; opt.undo(); });
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, opt.undo ? 5500 : 2600);
}
const fail = (e) => toast(e.message || '문제가 생겼습니다.', { bad: true });

// ---- 대화상자 ----
// body 안의 name 달린 입력값을 { 이름: 값 } 으로 돌려준다. 취소하면 null.
// must: 되돌릴 수 없는 일 — 이 글자를 그대로 쳐야 확인 버튼이 켜진다.
function dialog({ title, body = '', ok = '확인', danger = false, must = '' }) {
  return new Promise((resolve) => {
    const back = $('#dlg');
    back.innerHTML = `<form class="dlg" novalidate>
      <h3>${esc(title)}</h3>
      <div class="dlg-body">${body}${must ? `<label><span>확인: <b>${esc(must)}</b> 입력</span><input name="_must" autocomplete="off" /></label>` : ''}</div>
      <div class="dlg-acts"><button type="button" class="btn" data-x>취소</button><button type="submit" class="btn ${danger ? 'solid-danger' : 'primary'}">${esc(ok)}</button></div>
    </form>`;
    back.hidden = false;
    const form = $('form', back);
    const okBtn = $('[type=submit]', form);
    const done = (val) => { back.hidden = true; back.innerHTML = ''; document.removeEventListener('keydown', onKey, true); resolve(val); };
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); done(null); } };
    document.addEventListener('keydown', onKey, true);
    if (must) {
      okBtn.disabled = true;
      form.elements._must.addEventListener('input', (e) => { okBtn.disabled = e.target.value.trim() !== must; });
    }
    $('[data-x]', form).addEventListener('click', () => done(null));
    back.addEventListener('mousedown', (e) => { if (e.target === back) done(null); }, { once: false });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const out = {};
      [...form.elements].forEach((el) => { if (el.name && el.name !== '_must') out[el.name] = el.value.trim(); });
      done(out);
    });
    const first = $('input, textarea', form);
    if (first) first.focus(); else okBtn.focus();
  });
}

// ---- 공통 상태 ----
const S = {
  me: null, year: null, years: [], teams: [], cats: [], dash: null,
  side: { plan: 0, req: 0, qna: 0 }, requests: [], driveUrl: null,
};
const teamOf = (id) => S.teams.find((t) => String(t.id) === String(id));
const catOf = (id) => S.cats.find((c) => c.id === id);
const teamName = (id) => (teamOf(id) || {}).name || String(id);
const catName = (id) => (catOf(id) || {}).label || id;

async function loadCore() {
  const q = S.year ? `?year=${S.year}` : '';
  const dash = await api('/api/admin/dashboard' + q);
  S.dash = dash;
  S.cats = dash.categories || [];
  S.years = dash.years || [];
  S.year = dash.selectedYear;
  S.teams = (await api(`/api/admin/teams?year=${S.year}`)).teams || [];
  const ys = $('#yearSel');
  ys.innerHTML = (S.years.length ? S.years : [S.year]).map((y) => `<option value="${y}"${String(y) === String(S.year) ? ' selected' : ''}>${y}년 선정팀</option>`).join('');
  enhanceSelects($('.side'));
  paintSide();
  loadSideCounts();
}
// 아직 예전 화면에서 처리하는 일의 건수 — 실패해도 화면은 그대로 쓴다
async function loadSideCounts() {
  const [plan, req, qna] = await Promise.all([
    api('/api/admin/plan-changes').catch(() => ({})),
    api('/api/admin/member-requests').catch(() => ({})),
    S.me && S.me.qnaEnabled ? api('/api/admin/qna/pending-count').catch(() => ({})) : {},
  ]);
  S.side.plan = (plan.changes || []).filter((p) => p.status === 'submitted').length;
  S.side.req = (req.requests || []).filter((r) => r.status === 'pending').length;
  S.side.qna = qna.pendingCount || 0;
  S.requests = (req.requests || []).filter((r) => r.status === 'pending');
  paintSide();
  if (route().page === 'today') pageToday();
}
// 다른 사람이 낸 증빙·요청이 메뉴 숫자에 늦지 않게 반영되도록 30초마다 맞춘다
setInterval(() => { if (!document.hidden && S.me) { refreshCore(); loadSideCounts(); } }, 30000);
function badge(sel, n) {
  const el = $(sel);
  el.hidden = !n;
  el.textContent = n > 99 ? '99+' : String(n);
}
function paintSide() {
  const w = (S.dash && S.dash.work) || { pending: { count: 0 }, fix: { count: 0 } };
  badge('#nvReview', w.pending.count);
  badge('#nvToday', w.pending.count + S.side.plan + S.side.req + S.side.qna);
  if (route().page === 'today') return;
  badge('#nvPlan', S.side.plan);
  badge('#nvReq', S.side.req);
  badge('#nvQna', S.side.qna);
}

// ---- 길 찾기 (#/review?status=submitted&team=3) ----
function route() {
  const [path, qs] = location.hash.replace(/^#\/?/, '').split('?');
  const [page, id] = path.split('/');
  return { page: page || 'today', id: id || '', q: new URLSearchParams(qs || '') };
}
function go(hash) {
  if (location.hash === hash) render(); else location.hash = hash;
}
function render() {
  const r = route();
  $$('.nav [data-nav]').forEach((a) => a.classList.toggle('on', a.dataset.nav === r.page));
  if (EMBED_TABS[r.page]) return pageEmbed(EMBED_TABS[r.page]);
  if (r.page === 'review') return pageReview(r);
  if (r.page === 'settle') return pageSettle();
  if (r.page === 'budget') return r.id ? pageBudgetTeam(r.id, r.q.get('v') || '') : pageBudget();
  if (r.page === 'teams') return r.id ? pageTeam(r.id) : pageTeams();
  return pageToday();
}
window.addEventListener('hashchange', () => { render(); loadSideCounts(); });

// 사업비 · 질의응답 · 제출 항목 · 자료실 · 보안 로그는 예전 화면의 본문을 이 틀 안에 끼워 보여준다.
// 기능은 그대로이고 메뉴와 상단바만 새 틀의 것을 쓴다.
const EMBED_TABS = { qna: 'qna', forms: 'categories', library: 'library', audit: 'audit' };
function pageEmbed(tab) {
  const f = $('#embedFrame');
  // 이미 끼워져 있으면 다시 불러오지 않고 탭만 바꾼다
  if (f && f.contentWindow) { f.contentWindow.location.hash = tab; return; }
  $('#view').innerHTML = `<iframe id="embedFrame" class="embed" title="${esc(tab)}" src="/admin/classic?embed=1#${tab}"></iframe>`;
}
const view = (html, wide) => {
  const v = $('#view');
  v.innerHTML = `<div class="page${wide ? ' wide' : ''}">${html}</div>`;
  enhanceSelects(v);
  return v;
};

// =====================================================================
// 오늘 할 일
// =====================================================================
function remindText(m) {
  return `[K-TECH PIONEERS] ${m.label} 증빙 제출 안내\n\n` +
    `아래 팀은 아직 ${m.label} 증빙이 접수되지 않았습니다.\n` +
    `워크스페이스의 [증빙 제출] 메뉴에서 제출해 주세요. 해당 사항이 없는 팀은 회신으로 알려 주세요.\n\n` +
    `대상 (${m.teams.length}팀): ${m.teams.map((t) => t.name).join(', ')}`;
}
function pageToday() {
  const d = S.dash;
  const w = d.work;
  const waited = (iso) => (iso && daysAgo(iso) ? ` · 최장 ${daysAgo(iso)}일` : '');
  const todos = [];
  if (w.pending.count) todos.push({ n: w.pending.count, wait: true, title: '검토 대기', sub: `${w.pending.teams}팀${waited(w.pending.oldestAt)}`, btn: '검토 시작', primary: true, href: '#/review?status=submitted' });
  if (S.side.plan) todos.push({ n: S.side.plan, title: '변경신청', sub: '사업비', btn: '검토', href: '#/budget' });
  if (S.side.req) todos.push({ n: S.side.req, title: '권한 요청', sub: '명단 · 계획서 수정', btn: '처리', href: '#/teams' });
  if (S.side.qna) todos.push({ n: S.side.qna, title: '미답변 질문', sub: '질의응답', btn: '답변', href: '#/qna' });
  if (w.fix.count) todos.push({ n: w.fix.count, red: true, title: '보완 요청 중', sub: `${w.fix.teams}팀${waited(w.fix.oldestAt)}`, btn: '목록 보기', href: '#/review?status=needs_fix' });

  let subs = 0, approved = 0;
  d.matrix.forEach((r) => S.cats.forEach((c) => { subs += r.cells[c.id].count; approved += r.cells[c.id].approved || 0; }));

  const v = view(`
    <div class="head"><div><h1>오늘 할 일</h1><p>${S.year}년 선정팀 ${S.teams.length}팀</p></div></div>

    <div class="box">${todos.length ? todos.map((t) => `
      <a class="todo${t.red ? ' red' : t.wait ? ' wait' : ''}" href="${t.href}">
        <span class="todo-n">${t.n}</span>
        <div class="todo-main"><b>${esc(t.title)}</b><span>${esc(t.sub)}</span></div>
        ${icon('next')}
      </a>`).join('') : '<div class="empty"><b>처리할 일 없음</b></div>'}
    </div>

    <p class="sec">현황</p>
    <div class="box stats">
      <div class="stat"><span>누적 집행액</span><b>${nf(d.grandTotal)}<small>원</small></b></div>
      <div class="stat"><span>승인한 증빙</span><b>${nf(approved)}<small>/ ${nf(subs)}건</small></b></div>
      <div class="stat"><span>검토 대기 · 보완 요청 중</span><b>${nf(w.pending.count)}<small>건</small> · ${nf(w.fix.count)}<small>건</small></b></div>
    </div>

    ${w.missing.length ? `
    <p class="sec">미제출 팀</p>
    <div class="box"><table class="t">
      <thead><tr><th style="width:140px">항목</th><th>팀</th><th style="width:1%"></th></tr></thead>
      <tbody>${w.missing.map((m, i) => `
        <tr><td class="name">${esc(m.label)} <span class="meta">${m.teams.length}팀</span></td>
        <td><div class="chips">${m.teams.map((t) => `<span>${esc(t.name)}</span>`).join('')}</div></td>
        <td><button class="btn" type="button" data-copy="${i}">${icon('copy')}안내문 복사</button></td></tr>`).join('')}
      </tbody></table></div>` : ''}
  `);
  $$('[data-copy]', v).forEach((b) => b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(remindText(w.missing[Number(b.dataset.copy)]));
      toast('안내문을 복사했습니다.');
    } catch { toast('복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.', { bad: true }); }
  }));
}

// =====================================================================
// 증빙 검토 — 왼쪽 목록에서 고르고 오른쪽에서 보고 정한다
// =====================================================================
const FIX_KEY = 'ktp_fix_recent';
const FIX_BASE = [
  '결제자 이름이 보이지 않습니다. 이름이 나온 영수증으로 다시 첨부해 주세요.',
  '신규 법인이 비용을 정산해 준 이체확인증이 빠져 있습니다.',
  '적어 주신 금액과 증빙의 금액이 다릅니다. 금액을 확인해 주세요.',
  '대상 월과 증빙의 기간이 맞지 않습니다.',
  '파일이 잘리거나 흐려서 내용을 확인할 수 없습니다. 원본으로 다시 올려 주세요.',
  '필수 증빙 중 일부가 빠져 있습니다. 체크리스트의 자료를 모두 합쳐 다시 제출해 주세요.',
];
const fixRecent = () => { try { return (JSON.parse(localStorage.getItem(FIX_KEY)) || []).filter((x) => typeof x === 'string'); } catch { return []; } };
function fixRemember(t) {
  if (!t || FIX_BASE.includes(t)) return;
  try { localStorage.setItem(FIX_KEY, JSON.stringify([t, ...fixRecent().filter((x) => x !== t)].slice(0, 4))); } catch {}
}

const R = { status: 'submitted', team: '', cat: '', month: '', q: '', rows: [], total: 0, counts: {}, sel: null, fixOpen: false, page: 1 };

function reviewParams(extra) {
  const p = new URLSearchParams({ year: S.year, pageSize: '100' });
  if (R.status) p.set('status', R.status);
  if (R.team) p.set('teamId', R.team);
  if (R.cat) p.set('categoryId', R.cat);
  if (R.month) p.set('month', R.month);
  if (R.q) p.set('q', R.q);
  Object.entries(extra || {}).forEach(([k, v]) => p.set(k, v));
  return p;
}
async function loadReview(keepSel) {
  R.page = 1;
  const [list, ...cnt] = await Promise.all([
    api('/api/admin/submissions?' + reviewParams()),
    ...['submitted', 'needs_fix', 'approved'].map((s) => api(`/api/admin/submissions?year=${S.year}&status=${s}&pageSize=1`)),
  ]);
  R.rows = list.submissions || [];
  R.total = list.total || 0;
  R.counts = { submitted: cnt[0].total || 0, needs_fix: cnt[1].total || 0, approved: cnt[2].total || 0 };
  sortRows();
  if (!keepSel || !R.rows.some((s) => String(s.id) === String(R.sel))) R.sel = R.rows.length ? R.rows[0].id : null;
  R.fixOpen = false;
}
// 검토 대기는 오래 기다린 것부터, 나머지는 최근 것부터
function sortRows() {
  const asc = R.status === 'submitted';
  R.rows.sort((a, b) => (Date.parse(a.submitted_at) - Date.parse(b.submitted_at)) * (asc ? 1 : -1));
}

async function pageReview(r) {
  if (r) {
    R.status = r.q.has('status') ? r.q.get('status') : R.status;
    R.team = r.q.get('team') || '';
    R.cat = r.q.get('cat') || '';
    R.month = '';
    R.q = '';
    if (r.q.get('id')) R.sel = r.q.get('id');
  }
  try { await loadReview(!!(r && r.q.get('id'))); } catch (e) { return fail(e); }
  paintReview();
}

function paintReview() {
  const tabs = [['submitted', '검토 대기'], ['needs_fix', '보완 요청 중'], ['approved', '승인'], ['', '전체']];
  const v = view(`
    <div class="head">
      <div><h1>증빙 검토</h1></div>
      <div class="head-acts">${S.driveUrl ? `<a class="btn" href="${esc(S.driveUrl)}" target="_blank" rel="noopener">${icon('folder')}드라이브</a>` : ''}<a class="btn" href="/api/admin/export.csv?${reviewParams().toString()}" target="_blank" rel="noopener">${icon('down')}CSV</a></div>
    </div>
    <div class="bar">
      <div class="seg" role="tablist">${tabs.map(([k, l]) => `<button type="button" data-st="${k}" class="${R.status === k ? 'on' : ''}">${l}${k ? `<i>${nf(R.counts[k])}</i>` : ''}</button>`).join('')}</div>
      <span class="grow"></span>
      <select class="field" id="rvTeam" aria-label="팀"><option value="">모든 팀</option>${S.teams.map((t) => `<option value="${esc(t.id)}"${String(t.id) === String(R.team) ? ' selected' : ''}>${esc(t.name)}</option>`).join('')}</select>
      <select class="field" id="rvCat" aria-label="항목"><option value="">모든 항목</option>${S.cats.map((c) => `<option value="${esc(c.id)}"${c.id === R.cat ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
      <select class="field" id="rvMonth" aria-label="대상 월"><option value="">모든 달</option>${Array.from({ length: 12 }, (_, i) => `${S.year}-${String(i + 1).padStart(2, '0')}`).map((m) => `<option value="${m}"${m === R.month ? ' selected' : ''}>${Number(m.slice(5))}월</option>`).join('')}</select>
      <input class="field" id="rvQ" type="search" placeholder="이름 · 파일명" value="${esc(R.q)}" style="width:170px" />
    </div>
    <div class="box split">
      <div class="list" id="rvList"></div>
      <div class="detail" id="rvDetail"></div>
    </div>`, true);

  $$('[data-st]', v).forEach((b) => b.addEventListener('click', async () => {
    R.status = b.dataset.st;
    try { await loadReview(); } catch (e) { return fail(e); }
    paintReview();
  }));
  const refetch = async () => {
    R.team = $('#rvTeam').value; R.cat = $('#rvCat').value; R.month = $('#rvMonth').value; R.q = $('#rvQ').value.trim();
    try { await loadReview(); } catch (e) { return fail(e); }
    paintList(); paintDetail();
  };
  $('#rvTeam').addEventListener('change', refetch);
  $('#rvCat').addEventListener('change', refetch);
  $('#rvMonth').addEventListener('change', refetch);
  let qt;
  $('#rvQ').addEventListener('input', () => { clearTimeout(qt); qt = setTimeout(refetch, 300); });
  paintList();
  paintDetail();
}

function paintList() {
  const el = $('#rvList');
  if (!el) return;
  if (!R.rows.length) {
    el.innerHTML = `<div class="empty"><b>증빙 없음</b></div>`;
    return;
  }
  el.innerHTML = R.rows.map((s) => {
    // 탭의 상태와 달라진 줄 = 방금 판단한 줄. 흐리게 남겨 되돌릴 수 있게 한다
    const moved = R.status && s.status !== R.status;
    const right = s.status === 'submitted' ? (daysAgo(s.submitted_at) ? `${daysAgo(s.submitted_at)}일` : '오늘') : dateShort(s.submitted_at);
    return `<button type="button" class="row${String(s.id) === String(R.sel) ? ' on' : ''}${moved ? ' done' : ''}" data-id="${esc(s.id)}">
      <span class="name">${esc(teamName(s.team_id))}</span>
      <span class="amt-s">${s.amount ? nf(s.amount) : ''}</span>
      <span class="meta">${esc([catName(s.category_id), s.person_name, s.month].filter(Boolean).join(' · '))}</span>
      <span class="meta r">${moved || !R.status ? st(s.status) : esc(right)}</span>
    </button>`;
  }).join('') + (R.rows.length < R.total ? `<button type="button" class="more" id="rvMore">더 보기 (${nf(R.total - R.rows.length)}건 남음)</button>` : '');
  $$('.row', el).forEach((b) => b.addEventListener('click', () => select(b.dataset.id)));
  const more = $('#rvMore');
  if (more) more.addEventListener('click', async () => {
    R.page += 1;
    try {
      const next = await api('/api/admin/submissions?' + reviewParams({ page: R.page }));
      R.rows.push(...(next.submissions || []));
      sortRows();
      paintList();
    } catch (e) { fail(e); }
  });
}

const curRow = () => R.rows.find((s) => String(s.id) === String(R.sel));
function select(id) {
  R.sel = id;
  R.fixOpen = false;
  $$('#rvList .row').forEach((b) => b.classList.toggle('on', b.dataset.id === String(id)));
  paintDetail();
}

function paintDetail() {
  const el = $('#rvDetail');
  if (!el) return;
  const s = curRow();
  if (!s) { el.innerHTML = '<div class="empty" style="margin:auto"><b>선택한 증빙 없음</b></div>'; return; }
  const sub = [catName(s.category_id), s.person_name, s.month].filter(Boolean).join(' · ');
  const acts = s.status === 'submitted'
    ? `<button class="btn danger" type="button" id="dFix">보완 요청 <kbd>R</kbd></button><button class="btn primary" type="button" id="dOk">승인 <kbd>A</kbd></button>`
    : s.status === 'needs_fix'
      ? `${st(s.status)}<button class="btn" type="button" id="dFix">사유 고치기</button><button class="btn primary" type="button" id="dOk">승인 <kbd>A</kbd></button>`
      : `${st(s.status)}<button class="btn" type="button" id="dBack">검토 대기로 되돌리기</button>`;
  const quick = [...fixRecent(), ...FIX_BASE];
  el.innerHTML = `
    <div class="d-head">
      <div class="d-title"><h2>${esc(teamName(s.team_id))}</h2><p>${esc(sub)}</p></div>
      <div class="d-acts">${acts}</div>
    </div>
    <div class="d-facts">
      <div><span>팀이 적은 금액</span><b>${s.amount ? won(s.amount) : '적지 않음'}</b></div>
      <div><span>제출</span><b>${esc(dateFull(s.submitted_at))}</b></div>
      <div class="file"><span>파일</span><b>${esc(s.stored_name || s.original_name || '')}</b></div>
      <div><a class="link" href="/api/admin/file/${encodeURIComponent(s.id)}" target="_blank" rel="noopener">새 창에서 보기</a></div>
      <div><button type="button" class="link quiet" id="dDel">삭제</button></div>
    </div>
    ${R.fixOpen ? `
    <div class="d-fix">
      <b>보완 사유 (팀에게 표시)</b>
      <textarea id="dReason" placeholder="보완 사유">${esc(s.fix_reason || '')}</textarea>
      <div class="quick">${quick.map((t) => `<button type="button" data-t="${esc(t)}">${esc(t.length > 30 ? t.slice(0, 29) + '…' : t)}</button>`).join('')}</div>
      <div class="acts"><button class="btn" type="button" id="dFixCancel">취소</button><button class="btn primary" type="button" id="dFixSend">보완 요청 보내기</button></div>
    </div>` : s.status === 'needs_fix' ? `<div class="d-note">보완 요청: ${esc(s.fix_reason || '사유를 적지 않았습니다')}</div>` : ''}
    <div class="d-doc">${s.fileMissing === true
      ? '<div class="empty" style="padding-top:120px"><b>드라이브에 파일이 없습니다</b></div>'
      : `<iframe title="증빙 파일" src="/api/admin/file/${encodeURIComponent(s.id)}?inline=1"></iframe>`}</div>`;

  const on = (id, fn) => { const b = $('#' + id); if (b) b.addEventListener('click', fn); };
  on('dOk', () => decide('approved'));
  on('dBack', () => decide('submitted'));
  on('dFix', () => openFix());
  on('dDel', async () => {
    const ok = await dialog({ title: '증빙 삭제', body: '<p>드라이브의 파일과 제출 기록이 함께 지워집니다. 되돌릴 수 없습니다.</p>', ok: '삭제', danger: true });
    if (!ok) return;
    try { await api('/api/admin/submissions/' + s.id, { method: 'DELETE' }); } catch (e) { return fail(e); }
    const i = R.rows.indexOf(s);
    R.rows.splice(i, 1);
    if (R.counts[s.status] != null) R.counts[s.status] -= 1;
    R.sel = (R.rows[i] || R.rows[i - 1] || {}).id || null;
    toast('삭제했습니다.');
    paintReview(); refreshCore();
  });
  on('dFixCancel', () => { R.fixOpen = false; paintDetail(); });
  on('dFixSend', () => decide('needs_fix', $('#dReason').value.trim()));
  $$('.d-fix .quick button', el).forEach((b) => b.addEventListener('click', () => {
    const ta = $('#dReason');
    const cur = ta.value.trim();
    ta.value = cur ? (cur.includes(b.dataset.t) ? cur : cur + '\n' + b.dataset.t) : b.dataset.t;
    ta.focus();
  }));
}
function openFix() {
  if (!curRow()) return;
  R.fixOpen = true;
  paintDetail();
  const ta = $('#dReason');
  if (ta) ta.focus();
}

async function decide(next, reason) {
  const s = curRow();
  if (!s || s.status === next && next !== 'needs_fix') return;
  const prev = { status: s.status, fix_reason: s.fix_reason || null };
  const body = { status: next };
  if (next === 'needs_fix') body.fix_reason = reason || '';
  try { await send('/api/admin/submissions/' + s.id, 'PATCH', body); } catch (e) { return fail(e); }
  if (next === 'needs_fix') fixRemember(reason);
  const apply = (to) => {
    if (R.counts[s.status] != null) R.counts[s.status] -= 1;
    s.status = to.status; s.fix_reason = to.fix_reason || null;
    if (R.counts[s.status] != null) R.counts[s.status] += 1;
    $$('.seg [data-st]').forEach((b) => { const i = $('i', b); if (i && b.dataset.st) i.textContent = nf(R.counts[b.dataset.st]); });
  };
  apply({ status: next, fix_reason: body.fix_reason });
  R.fixOpen = false;
  toast({ approved: '승인했습니다.', needs_fix: '보완을 요청했습니다.', submitted: '검토 대기로 되돌렸습니다.' }[next], {
    undo: async () => {
      try { await send('/api/admin/submissions/' + s.id, 'PATCH', prev); } catch (e) { return fail(e); }
      apply(prev);
      R.sel = s.id;
      paintList(); paintDetail(); refreshCore();
    },
  });
  // 판단했으면 아직 안 본 다음 건으로 — 없으면 그 자리에 머문다
  const i = R.rows.indexOf(s);
  const nextRow = [...R.rows.slice(i + 1), ...R.rows.slice(0, i)].find((x) => x.status === 'submitted');
  if (next !== 'submitted' && nextRow) R.sel = nextRow.id;
  paintList(); paintDetail(); refreshCore();
}
// 왼쪽 메뉴 숫자와 다른 화면의 집계를 조용히 다시 맞춘다
async function refreshCore() {
  try { S.dash = await api(`/api/admin/dashboard?year=${S.year}`); paintSide(); } catch {}
}

document.addEventListener('keydown', (e) => {
  if (route().page !== 'review' || e.metaKey || e.ctrlKey || e.altKey) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test((e.target && e.target.tagName) || '') || !!(e.target && e.target.closest && e.target.closest('.dd'));
  if (e.key === 'Escape' && R.fixOpen) { R.fixOpen = false; paintDetail(); return; }
  if (typing) return;
  const k = e.key.toLowerCase();
  const s = curRow();
  if (k === 'a' && s && s.status !== 'approved') { e.preventDefault(); decide('approved'); }
  else if (k === 'r' && s && s.status !== 'approved') { e.preventDefault(); openFix(); }
  else if (k === 'j' || k === 'arrowdown' || k === 'k' || k === 'arrowup') {
    const i = R.rows.indexOf(s);
    const n = R.rows[i + (k === 'j' || k === 'arrowdown' ? 1 : -1)];
    if (n) {
      e.preventDefault();
      select(n.id);
      const b = $(`#rvList .row[data-id="${CSS.escape(String(n.id))}"]`);
      if (b) b.scrollIntoView({ block: 'nearest' });
    }
  }
});

// =====================================================================
// 정산 — 달과 차수를 정해 인정 집행액을 적는다
// =====================================================================
const T = { month: '', round: 0, data: null };

async function pageSettle() {
  const p = new URLSearchParams({ year: S.year });
  if (T.month) p.set('month', T.month);
  if (T.month && T.round) p.set('round', T.round);
  try { T.data = await api('/api/admin/dashboard?' + p); } catch (e) { return fail(e); }
  const d = T.data;
  const editable = !!(T.month && T.round) && d.executedReady !== false;
  const months = Array.from({ length: 12 }, (_, i) => `${S.year}-${String(i + 1).padStart(2, '0')}`);

  let fills = 0, gap = 0;
  const body = d.matrix.map((r) => {
    const tds = S.cats.map((c) => {
      const cell = r.cells[c.id];
      const v = cell.executed || 0;
      // 승인한 증빙 금액 합에서 이 달 다른 차수에 이미 적은 금액을 뺀 값
      const offer = editable ? (cell.claimed || 0) - ((cell.executedMonth || 0) - v) : 0;
      const showFill = offer > 0 && offer !== v;
      if (showFill) fills += 1;
      if (!editable && (cell.claimed || 0) !== v && (cell.claimed || 0) > 0) gap += 1;
      return `<td class="num">
        <input class="amt${v ? '' : ' zero'}" inputmode="numeric" autocomplete="off" value="${nf(v)}" data-v="${v}"
          data-team="${esc(r.teamId)}" data-cat="${esc(c.id)}" aria-label="${esc(r.teamName)} ${esc(c.label)} 집행액"${editable ? '' : ' readonly tabindex="-1"'} />
        ${showFill ? `<button type="button" class="fill" data-fill="${offer}">승인액 ${nf(offer)} 넣기</button>` : ''}
      </td>`;
    }).join('');
    return `<tr><td><span class="name">${esc(r.teamName)}</span></td>${tds}<td class="num name" data-rowsum="${esc(r.teamId)}">${nf(r.total)}</td></tr>`;
  }).join('');

  const note = editable
    ? (fills ? `<div class="note" id="stNote"><span>승인액을 넣을 수 있는 칸 <b>${fills}곳</b></span><button class="btn primary" type="button" id="stFillAll">모두 넣기</button></div>` : '')
    : `<div class="note"><span>${T.month ? '차수' : '달과 차수'}를 고르면 입력할 수 있습니다.${gap ? ` 승인액과 다른 칸 <b>${gap}곳</b>` : ''}</span></div>`;

  const v = view(`
    <div class="head">
      <div><h1>정산</h1><p>사무국 인정 집행액</p></div>
      <div class="head-acts"><a class="btn" href="/api/admin/dashboard.csv?${p.toString()}" target="_blank" rel="noopener">${icon('down')}CSV</a></div>
    </div>
    <div class="bar">
      <select class="field" id="stMonth" aria-label="달"><option value="">전체 기간</option>${months.map((m) => `<option value="${m}"${m === T.month ? ' selected' : ''}>${Number(m.slice(5))}월</option>`).join('')}</select>
      <div class="seg"${T.month ? '' : ' hidden'}>${[[0, '1 · 2차 합계'], [1, '1차'], [2, '2차']].map(([k, l]) => `<button type="button" data-round="${k}" class="${T.round === k ? 'on' : ''}">${l}</button>`).join('')}</div>
    </div>
    ${d.executedReady === false ? '<div class="note"><span>집행액 저장소가 아직 준비되지 않았습니다. supabase/schema-executed*.sql 을 먼저 실행해 주세요.</span></div>' : note}
    <div class="box" style="overflow-x:auto"><table class="t">
      <thead><tr><th>팀</th>${S.cats.map((c) => `<th class="num">${esc(c.label)}</th>`).join('')}<th class="num">합계</th></tr></thead>
      <tbody>${body || `<tr><td colspan="${S.cats.length + 2}"><div class="empty">팀이 없습니다.</div></td></tr>`}</tbody>
      <tfoot><tr><td>합계</td>${S.cats.map((c) => `<td class="num" data-colsum="${esc(c.id)}">${nf(d.categoryTotals[c.id])}</td>`).join('')}<td class="num" id="stGrand">${nf(d.grandTotal)}</td></tr></tfoot>
    </table></div>`);

  $('#stMonth').addEventListener('change', (e) => { T.month = e.target.value; if (!T.month) T.round = 0; pageSettle(); });
  $$('[data-round]', v).forEach((b) => b.addEventListener('click', () => { T.round = Number(b.dataset.round); pageSettle(); }));
  if (!editable) return;

  $$('.amt', v).forEach((inp) => {
    inp.addEventListener('focus', () => { if (digits(inp.value) === '0') inp.value = ''; inp.select(); });
    inp.addEventListener('input', () => { const dg = digits(inp.value).replace(/^0+(?=\d)/, ''); inp.value = dg ? nf(Number(dg)) : ''; });
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
      if (e.key === 'Escape') { inp.value = nf(Number(inp.dataset.v)); inp.blur(); }
    });
    inp.addEventListener('blur', () => saveAmt(inp));
  });
  $$('.fill', v).forEach((b) => b.addEventListener('click', () => fillOne(b)));
  const all = $('#stFillAll');
  if (all) all.addEventListener('click', async () => {
    const list = $$('.fill');
    for (const b of list) await fillOne(b);
    toast(`${list.length}칸에 승인액을 넣었습니다.`);
  });
}
async function fillOne(btn) {
  const inp = $('.amt', btn.parentElement);
  inp.value = nf(Number(btn.dataset.fill));
  btn.remove();
  await saveAmt(inp);
  const left = $$('.fill').length;
  const note = $('#stNote');
  if (note) { if (left) $('b', note).textContent = `${left}곳`; else note.remove(); }
}
async function saveAmt(inp) {
  const prev = Number(inp.dataset.v) || 0;
  const next = Number(digits(inp.value)) || 0;
  inp.value = nf(next);
  inp.classList.toggle('zero', !next);
  if (next === prev) return;
  try {
    const r = await send('/api/admin/executed', 'PUT', { teamId: inp.dataset.team, categoryId: inp.dataset.cat, month: T.month, round: T.round, amount: next });
    inp.dataset.v = String(r.amount);
    inp.classList.add('saved');
    setTimeout(() => inp.classList.remove('saved'), 900);
    sumSettle();
  } catch (e) {
    inp.value = nf(prev);
    inp.classList.toggle('zero', !prev);
    fail(e);
  }
}
// 저장한 뒤 합계는 화면의 값으로 다시 더한다 (서버를 한 번 더 부르지 않는다)
function sumSettle() {
  const col = {}, row = {};
  $$('.amt').forEach((i) => {
    const n = Number(i.dataset.v) || 0;
    col[i.dataset.cat] = (col[i.dataset.cat] || 0) + n;
    row[i.dataset.team] = (row[i.dataset.team] || 0) + n;
  });
  $$('[data-colsum]').forEach((td) => { td.textContent = nf(col[td.dataset.colsum]); });
  $$('[data-rowsum]').forEach((td) => { td.textContent = nf(row[td.dataset.rowsum]); });
  $('#stGrand').textContent = nf(Object.values(col).reduce((a, b) => a + b, 0));
}

// =====================================================================
// 팀
// =====================================================================
function cellState(cell) {
  if (cell.fix) return `<span class="st fix">보완 ${cell.fix}</span>`;
  if (cell.pending) return `<span class="st wait">대기 ${cell.pending}</span>`;
  if (cell.approved) return '<span class="st ok">승인</span>';
  return '<span class="st none">없음</span>';
}
const REQ_KIND = { add: '팀원 추가', update: '팀원 정보 수정', delete: '팀원 삭제', budget: '사업비 계획서 수정' };
const INSURED = { yes: '가입', no: '미가입', unknown: '미확인' };

async function teamForm(team) {
  const v = await dialog({
    title: team ? '팀 정보 수정' : '팀 추가',
    body: `<label>팀 이름<input name="name" value="${esc(team ? team.name : '')}" required /></label>
      <label>국가<input name="country" value="${esc(team ? team.country || '' : '')}" /></label>
      <label>선정 연도<input name="year" inputmode="numeric" value="${esc(team ? team.year || S.year : S.year)}" /></label>`,
    ok: team ? '저장' : '추가',
  });
  if (!v) return null;
  if (!v.name) { toast('팀 이름을 입력하세요.', { bad: true }); return null; }
  if (!/^\d{4}$/.test(v.year)) { toast('선정 연도는 네 자리 숫자로 입력하세요.', { bad: true }); return null; }
  return { name: v.name, country: v.country, year: Number(v.year) };
}

async function decideRequest(r, approve) {
  let note = '';
  if (!approve) {
    const v = await dialog({ title: '요청 반려', body: '<label>반려 사유 (팀에게 표시)<textarea name="note" rows="3"></textarea></label>', ok: '반려', danger: true });
    if (!v) return;
    if (!v.note) return toast('반려 사유를 입력하세요.', { bad: true });
    note = v.note;
  }
  try { await send(`/api/admin/member-requests/${r.id}/decide`, 'POST', { approve, note }); } catch (e) { return fail(e); }
  toast(approve ? '승인했습니다.' : '반려했습니다.');
  await loadSideCounts();
  render();
}
function requestsBox(list) {
  if (!list.length) return '';
  return `<p class="sec">권한 요청 ${list.length}건</p>
    <div class="box"><table class="t"><tbody>${list.map((r, i) => `
      <tr><td style="width:1%;white-space:nowrap"><span class="name">${esc(r.teamName)}</span></td>
      <td style="width:1%;white-space:nowrap">${esc(REQ_KIND[r.kind] || r.kind)}${r.memberName ? ` · ${esc(r.memberName)}` : ''}</td>
      <td class="meta">${esc(r.reason)}</td>
      <td style="width:1%;white-space:nowrap"><button class="btn danger" type="button" data-rq="${i}" data-ok="0">반려</button> <button class="btn primary" type="button" data-rq="${i}" data-ok="1">승인</button></td></tr>`).join('')}
    </tbody></table></div>`;
}
function bindRequests(v, list) {
  $$('[data-rq]', v).forEach((b) => b.addEventListener('click', () => decideRequest(list[Number(b.dataset.rq)], b.dataset.ok === '1')));
}

function pageTeams() {
  const d = S.dash;
  const reqs = S.requests.filter((r) => teamOf(r.teamId));
  const v = view(`
    <div class="head"><div><h1>팀</h1><p>${S.year}년 선정팀 ${d.matrix.length}팀</p></div>
      <div class="head-acts"><button class="btn" type="button" id="tmCopyAll">${icon('copy')}전체 링크 복사</button><button class="btn primary" type="button" id="tmAdd">${icon('plus')}팀 추가</button></div></div>
    ${requestsBox(reqs)}
    ${reqs.length ? '<p class="sec">팀 목록</p>' : ''}
    <div class="box" style="overflow-x:auto"><table class="t">
      <thead><tr><th>팀</th>${S.cats.map((c) => `<th>${esc(c.label)}</th>`).join('')}<th class="num">누적 집행액</th></tr></thead>
      <tbody>${d.matrix.map((r) => `
        <tr class="go" data-id="${esc(r.teamId)}">
          <td><span class="name">${esc(r.teamName)}</span> <span class="meta">${esc(r.country || '')}</span></td>
          ${S.cats.map((c) => `<td>${cellState(r.cells[c.id])}</td>`).join('')}
          <td class="num name">${nf(r.total)}</td>
        </tr>`).join('') || `<tr><td colspan="${S.cats.length + 2}"><div class="empty"><b>등록된 팀 없음</b></div></td></tr>`}
      </tbody></table></div>`);
  bindRequests(v, reqs);
  $$('tr.go', v).forEach((tr) => tr.addEventListener('click', () => go('#/teams/' + tr.dataset.id)));
  $('#tmCopyAll').addEventListener('click', async () => {
    const text = S.teams.map((t) => `${t.name}\t${t.submitUrl}`).join('\n');
    try { await navigator.clipboard.writeText(text); toast(`${S.teams.length}팀의 링크를 복사했습니다.`); }
    catch { toast('복사하지 못했습니다.', { bad: true }); }
  });
  $('#tmAdd').addEventListener('click', async () => {
    const f = await teamForm(null);
    if (!f) return;
    try {
      await send('/api/admin/teams', 'POST', f);
      S.year = f.year; // 새 연도로 추가했으면 그 연도로 옮겨 간다
      await loadCore();
    } catch (e) { return fail(e); }
    toast('팀을 추가했습니다.');
    render();
  });
}

async function pageTeam(id) {
  const team = teamOf(id);
  const row = S.dash.matrix.find((r) => String(r.teamId) === String(id));
  if (!team || !row) return go('#/teams');
  let subs = [], info = { members: [], requests: [] };
  try {
    [subs, info] = await Promise.all([
      api(`/api/admin/submissions?teamId=${encodeURIComponent(id)}&pageSize=100`).then((r) => r.submissions || []),
      api(`/api/admin/teams/${encodeURIComponent(id)}/members`).catch(() => ({ members: [], requests: [] })),
    ]);
  } catch (e) { return fail(e); }
  const members = info.members || [];
  const reqs = S.requests.filter((r) => String(r.teamId) === String(id));
  const v = view(`
    <a class="crumb" href="#/teams">${icon('back')}팀</a>
    <div class="head">
      <div><h1>${esc(team.name)}</h1><p>${esc([team.country, `${team.year}년`, team.id].filter(Boolean).join(' · '))}</p></div>
      <div class="head-acts">
        <button class="btn" type="button" id="tmEdit">정보 수정</button>
        <button class="btn" type="button" id="tmCopy">${icon('copy')}제출 링크 복사</button>
        <a class="btn" href="${esc(team.submitUrl)}" target="_blank" rel="noopener">${icon('out')}팀 화면</a>
      </div>
    </div>

    ${requestsBox(reqs)}

    <p class="sec">항목별</p>
    <div class="box"><table class="t">
      <thead><tr><th>항목</th><th>상태</th><th class="num">증빙</th><th class="num">승인한 금액</th><th class="num">집행액</th></tr></thead>
      <tbody>${S.cats.map((c) => { const cell = row.cells[c.id]; return `
        <tr><td class="name">${esc(c.label)}</td><td>${cellState(cell)}</td><td class="num">${cell.count ? cell.count + '건' : ''}</td>
        <td class="num">${cell.claimed ? nf(cell.claimed) : ''}</td><td class="num name">${cell.executed ? nf(cell.executed) : ''}</td></tr>`; }).join('')}
      </tbody>
      <tfoot><tr><td colspan="4">합계</td><td class="num">${nf(row.total)}</td></tr></tfoot>
    </table></div>

    <div class="sec-row"><p class="sec">증빙 ${subs.length}건</p></div>
    <div class="box"><table class="t">
      <thead><tr><th>제출</th><th>항목</th><th>대상자</th><th>대상 월</th><th class="num">금액</th><th>상태</th></tr></thead>
      <tbody>${subs.map((s) => `
        <tr class="go" data-sid="${esc(s.id)}" data-status="${esc(s.status)}">
          <td class="meta">${esc(dateShort(s.submitted_at))}</td><td class="name">${esc(catName(s.category_id))}</td>
          <td>${esc(s.person_name || '')}</td><td>${esc(s.month || '')}</td>
          <td class="num">${s.amount ? nf(s.amount) : ''}</td><td>${st(s.status)}</td>
        </tr>`).join('') || '<tr><td colspan="6"><div class="empty"><b>증빙 없음</b></div></td></tr>'}
      </tbody></table></div>

    <div class="sec-row"><p class="sec">참여 인력 ${members.length}명${team.rosterLocked ? ' · 확정됨' : ''}</p>
      <button class="btn" type="button" id="tmLock">${team.rosterLocked ? '확정 해제' : '명단 확정'}</button></div>
    <div class="box"><table class="t">
      <thead><tr><th>이름</th><th>직책</th><th>이메일</th><th>연락처</th><th>4대보험</th><th>담당 업무</th></tr></thead>
      <tbody>${members.map((m) => `
        <tr><td class="name">${esc(m.name)}</td><td>${esc(m.jobTitle)}</td><td>${esc(m.email)}</td><td>${esc(m.phone || m.contact)}</td>
        <td>${esc(INSURED[m.insured] || '')}</td><td class="meta">${esc(m.workScope)}</td></tr>`).join('') || '<tr><td colspan="6"><div class="empty"><b>등록된 인력 없음</b></div></td></tr>'}
      </tbody></table></div>

    <p class="sec">위험 구역</p>
    <div class="box"><table class="t"><tbody>
      <tr><td><span class="name">제출 링크 재발급</span><br /><span class="meta">기존 링크는 즉시 쓸 수 없게 됩니다</span></td><td class="num"><button class="btn danger" type="button" id="tmRegen">재발급</button></td></tr>
      <tr><td><span class="name">팀 삭제</span><br /><span class="meta">제출 기록과 드라이브 파일이 함께 지워집니다</span></td><td class="num"><button class="btn danger" type="button" id="tmDel">삭제</button></td></tr>
    </tbody></table></div>`);
  bindRequests(v, reqs);
  $('#tmCopy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(team.submitUrl); toast('제출 링크를 복사했습니다.'); }
    catch { toast('복사하지 못했습니다.', { bad: true }); }
  });
  $('#tmEdit').addEventListener('click', async () => {
    const f = await teamForm(team);
    if (!f) return;
    try { await send('/api/admin/teams/' + encodeURIComponent(id), 'PATCH', f); S.year = f.year; await loadCore(); } catch (e) { return fail(e); }
    toast('저장했습니다.');
    render();
  });
  $('#tmLock').addEventListener('click', async () => {
    try { await send(`/api/admin/teams/${encodeURIComponent(id)}/roster-lock`, 'PATCH', { locked: !team.rosterLocked }); await loadCore(); } catch (e) { return fail(e); }
    toast(team.rosterLocked ? '확정을 해제했습니다.' : '명단을 확정했습니다.');
    render();
  });
  $('#tmRegen').addEventListener('click', async () => {
    const ok = await dialog({ title: '제출 링크 재발급', body: `<p>${esc(team.name)} 팀의 기존 링크는 즉시 쓸 수 없게 됩니다. 새 링크를 팀에 다시 전달해야 합니다.</p>`, ok: '재발급', danger: true });
    if (!ok) return;
    try { await send(`/api/admin/teams/${encodeURIComponent(id)}/regenerate-link`, 'POST', {}); await loadCore(); } catch (e) { return fail(e); }
    toast('새 링크를 발급했습니다.');
    render();
  });
  $('#tmDel').addEventListener('click', async () => {
    const ok = await dialog({ title: '팀 삭제', body: `<p>${esc(team.name)} 팀의 제출 기록 ${subs.length}건과 드라이브 파일이 함께 지워집니다. 되돌릴 수 없습니다.</p>`, ok: '삭제', danger: true, must: team.name });
    if (!ok) return;
    try { await api('/api/admin/teams/' + encodeURIComponent(id), { method: 'DELETE' }); await loadCore(); } catch (e) { return fail(e); }
    toast('팀을 삭제했습니다.');
    go('#/teams');
  });
  $$('tr.go', v).forEach((tr) => tr.addEventListener('click', () => {
    go(`#/review?status=${tr.dataset.status}&team=${encodeURIComponent(id)}&id=${encodeURIComponent(tr.dataset.sid)}`);
  }));
}

// =====================================================================
// 사업비 — 팀 목록 → 팀을 누르면 그 팀의 문서와 결재
// 문서(사업계획서 · 편성내역 · 변경신청서) 그리기는 예전 화면의 것을 문서만 끼워 쓴다.
// =====================================================================
const PLAN_ST = { submitted: ['wait', '검토 대기'], needs_fix: ['fix', '보완 요청 중'], approved: ['ok', '승인'], draft: ['none', '작성 중'] };
const planSt = (c) => (c && PLAN_ST[c.status] ? `<span class="st ${PLAN_ST[c.status][0]}">${PLAN_ST[c.status][1]}</span>` : '');
const B = { teams: [], only: false };
async function loadBudgetTeams() {
  const ov = await api('/api/admin/budget-overview');
  B.teams = (ov.teams || []).filter((t) => !t.year || Number(t.year) === Number(S.year));
}

async function pageBudget() {
  try { await loadBudgetTeams(); } catch (e) { return fail(e); }
  const waiting = B.teams.filter((t) => t.change && t.change.status === 'submitted');
  if (!waiting.length) B.only = false;
  const order = { submitted: 0, needs_fix: 1 };
  const rows = (B.only ? waiting : B.teams).slice().sort((a, b) =>
    ((order[(a.change || {}).status] ?? 2) - (order[(b.change || {}).status] ?? 2)) || a.name.localeCompare(b.name, 'ko'));
  const v = view(`
    <div class="head"><div><h1>사업비</h1><p>${S.year}년 선정팀 ${B.teams.length}팀</p></div>
      <div class="head-acts"><a class="btn" href="#/budget/autofill">계획서 채우기</a><a class="btn" href="#/budget/letters">협약 변경 공문</a></div></div>
    <div class="bar"><div class="seg">
      <button type="button" data-only="0" class="${B.only ? '' : 'on'}">전체</button>
      <button type="button" data-only="1" class="${B.only ? 'on' : ''}"${waiting.length ? '' : ' disabled'}>검토 대기<i>${waiting.length}</i></button>
    </div></div>
    <div class="box"><table class="t">
      <thead><tr><th>팀</th><th class="num">총사업비</th><th>계획서</th><th>변경신청</th><th></th></tr></thead>
      <tbody>${rows.map((t) => `
        <tr class="go" data-id="${esc(t.id)}">
          <td class="name">${esc(t.name)}</td>
          <td class="num">${t.total ? nf(t.total) : ''}</td>
          <td>${t.locked ? '<span class="st ok">확정</span>' : (t.docAt || t.budgetAt ? '<span class="st none">확정 전</span>' : '<span class="st none">미작성</span>')}</td>
          <td>${planSt(t.change)}</td>
          <td class="num chev">${icon('next')}</td>
        </tr>`).join('') || '<tr><td colspan="5"><div class="empty"><b>팀 없음</b></div></td></tr>'}
      </tbody></table></div>`);
  $$('[data-only]', v).forEach((b) => b.addEventListener('click', () => { B.only = b.dataset.only === '1'; pageBudget(); }));
  $$('tr.go', v).forEach((tr) => tr.addEventListener('click', () => go('#/budget/' + encodeURIComponent(tr.dataset.id))));
}

async function pageBudgetTeam(id, want) {
  // 목록에 딸린 화면 둘 — 예전 화면의 해당 부분만 끼워 보인다
  if (id === 'letters' || id === 'autofill') {
    const title = id === 'letters' ? '협약 변경 공문' : '계획서 채우기';
    view(`<a class="crumb" href="#/budget">${icon('back')}사업비</a>
      <div class="head"><div><h1>${title}</h1></div></div>
      <iframe class="docframe" title="${title}" src="/admin/classic?embed=1&bm=${id === 'letters' ? 'letters' : 'records&af=1'}#budgetmgmt"></iframe>`, true);
    return;
  }
  try { await loadBudgetTeams(); } catch (e) { return fail(e); }
  const t = B.teams.find((x) => String(x.id) === String(id));
  if (!t) return go('#/budget');
  const c = t.change && t.change.status !== 'draft' ? t.change : null;
  const tabs = [
    ...(c ? [['pkg:plan', '변경신청서'], ['pkg:doc', '변경 계획서'], ['pkg:budget', '변경 편성내역']] : []),
    ['team:doc', c ? '현재 계획서' : '사업계획서'], ['team:budget', c ? '현재 편성내역' : '편성내역'],
  ];
  const cur = tabs.some(([k]) => k === want) ? want : tabs[0][0];
  const [kind, tab] = cur.split(':');
  const src = `/admin/classic?embed=1&doc=${kind}:${encodeURIComponent(kind === 'pkg' ? c.id : t.id)}&tab=${tab}#budgetmgmt`;
  const over = (t.limitOver || []).length;
  const facts = [t.total ? `총사업비 ${nf(t.total)}원` : '', t.locked ? '확정' : '확정 전', t.limitExempt ? '한도 초과 승인됨' : (over ? `한도 초과 ${over}건` : '')].filter(Boolean).join(' · ');
  const v = view(`
    <a class="crumb" href="#/budget">${icon('back')}사업비</a>
    <div class="head">
      <div><h1>${esc(t.name)}</h1><p>${esc(facts)}</p></div>
      <div class="head-acts">
        ${over || t.limitExempt ? `<button class="btn" type="button" id="bgEx">${t.limitExempt ? '한도 초과 승인 취소' : '한도 초과 승인'}</button>` : ''}
        <button class="btn" type="button" id="bgLock">${t.locked ? '확정 해제' : '계획서 확정'}</button>
      </div>
    </div>
    ${c ? `<div class="box decide">
      <div class="decide-main">${planSt(c)}<span class="meta">${esc([c.submittedAt ? `${dateShort(c.submittedAt)} 제출` : '', c.limitOverride ? '한도 초과 승인 제출' : '', c.decisionNote ? `메모: ${c.decisionNote}` : ''].filter(Boolean).join(' · '))}</span></div>
      ${c.status === 'submitted' ? '<div class="decide-acts"><button class="btn danger" type="button" id="bgFix">보완 요청</button><button class="btn primary" type="button" id="bgOk">승인</button></div>' : ''}
    </div>` : ''}
    <div class="bar"><div class="seg">${tabs.map(([k, l]) => `<button type="button" data-v="${k}" class="${k === cur ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <iframe class="docframe" title="문서" src="${src}"></iframe>`, true);
  $$('[data-v]', v).forEach((b) => b.addEventListener('click', () => go(`#/budget/${encodeURIComponent(id)}?v=${b.dataset.v}`)));
  const act = async (fn, msg) => { try { await fn(); } catch (e) { return fail(e); } toast(msg); render(); loadSideCounts(); };
  $('#bgLock').addEventListener('click', async () => {
    if (t.locked) {
      const ok = await dialog({ title: '확정 해제', body: `<p>${esc(t.name)} 팀이 계획서를 다시 고칠 수 있게 됩니다.</p>`, ok: '해제', danger: true });
      if (!ok) return;
    }
    act(() => send(`/api/admin/teams/${encodeURIComponent(id)}/budget-lock`, 'PATCH', { locked: !t.locked }), t.locked ? '확정을 해제했습니다.' : '확정했습니다.');
  });
  const ex = $('#bgEx');
  if (ex) ex.addEventListener('click', () => act(() => send(`/api/admin/teams/${encodeURIComponent(id)}/limit-exempt`, 'PATCH', { exempt: !t.limitExempt }), t.limitExempt ? '승인을 취소했습니다.' : '한도 초과를 승인했습니다.'));
  const okB = $('#bgOk'), fixB = $('#bgFix');
  if (okB) okB.addEventListener('click', async () => {
    const ok = await dialog({ title: '변경신청 승인', body: '<p>변경 내용이 공식본이 됩니다.</p>', ok: '승인' });
    if (ok) act(() => send(`/api/admin/plan-changes/${encodeURIComponent(c.id)}/decide`, 'POST', { approve: true, note: '' }), '승인했습니다.');
  });
  if (fixB) fixB.addEventListener('click', async () => {
    const r = await dialog({ title: '보완 요청', body: '<label>보완 사유 (팀에게 표시)<textarea name="note" rows="4"></textarea></label>', ok: '보완 요청', danger: true });
    if (!r) return;
    if (r.note.length < 5) return toast('사유를 5자 이상 입력하세요.', { bad: true });
    act(() => send(`/api/admin/plan-changes/${encodeURIComponent(c.id)}/decide`, 'POST', { approve: false, note: r.note }), '보완을 요청했습니다.');
  });
}

// =====================================================================
// 시작
// =====================================================================
function showLogin() {
  $('#app').hidden = true;
  $('#login').hidden = false;
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#loginErr').textContent = '';
  $('#loginBtn').disabled = true;
  try {
    await send('/api/admin/login', 'POST', { email: $('#loginEmail').value, password: $('#loginPw').value });
    await boot();
  } catch (err) { $('#loginErr').textContent = err.message; }
  $('#loginBtn').disabled = false;
});
$('#logoutBtn').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
  showLogin();
});
$('#yearSel').addEventListener('change', async (e) => {
  S.year = Number(e.target.value);
  try { await loadCore(); } catch (err) { return fail(err); }
  go('#/today');
});

async function boot() {
  const me = await fetch('/api/admin/me').then((r) => r.json()).catch(() => ({}));
  if (!me.admin) return showLogin();
  S.me = me;
  $('#login').hidden = true;
  $('#app').hidden = false;
  $('#meEmail').textContent = me.admin.email;
  $$('[data-ic]').forEach((el) => { el.outerHTML = icon(el.dataset.ic); });
  try { await loadCore(); } catch (e) { fail(e); return; }
  api('/api/admin/drive-folder').then((r) => { S.driveUrl = r.url || null; }).catch(() => {});
  render();
}
boot();
