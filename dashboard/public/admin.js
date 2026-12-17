'use strict';

// 새 화면(/admin) 안에 끼워 보일 때(?embed=1) — 메뉴바와 상단바를 숨기고 본문만 보인다.
// 탭은 주소의 # 뒤 값으로 정한다 (/admin/classic?embed=1#qna).
const EMBED = new URLSearchParams(location.search).get('embed') === '1';
if (EMBED) document.documentElement.classList.add('embed');

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const won = (n) => (n == null ? '—' : Number(n).toLocaleString('ko-KR') + '원');
// HTML 이스케이프 — 팀이 제출한 값(이름·파일명 등)을 innerHTML에 넣기 전 반드시 통과.
// (저장형 XSS 방지: 악성 스크립트가 관리자 세션에서 실행되는 것을 차단)
const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (m) => ESC_MAP[m]);
const nfmt = (n) => Number(n || 0).toLocaleString('ko-KR');
const fmtDate = (v) =>
  v ? new Date(v).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' }) : '';

// 페이지네이션 컨트롤 렌더 (el: 컨테이너, go: 페이지 이동 콜백)
// 번호 페이지네이션 — 팀 화면과 같은 public/ui.js 를 쓴다
function renderPager(el, opts) {
  UI.pager(el, opts);
}

let META = { categories: [], teams: [] };
// 파일 크기 표기 — 브라우저·OS 와 같은 1024 기준
function fileSize(bytes) {
  if (!bytes) return '';
  const mb = bytes / 1024 / 1024;
  if (mb >= 1) return `${mb.toFixed(1)}MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}KB`;
}
let QNA_ON = false; // 질의응답 게시판 오픈 여부 (서버 QNA_ENABLED)

async function api(url, opts) {
  const r = await fetch(url, opts);
  if (r.status === 401) {
    showLogin();
    // 로그인 요청 자체의 401 은 서버가 알려준 이유(미등록 이메일·비밀번호 오류)를 그대로 보여준다
    const d = url === '/api/admin/login' ? await r.json().catch(() => ({})) : {};
    throw new Error(d.error || '로그인이 필요합니다.');
  }
  // 파일이 크면 플랫폼이 함수 앞에서 413 을 평문으로 돌려준다 → JSON 파싱 실패
  const text = await r.text();
  let d = {};
  try { d = text ? JSON.parse(text) : {}; }
  catch {
    if (r.status === 413) throw new Error('파일이 너무 커서 서버가 받지 못했습니다. 이미지 크기를 줄여 다시 시도해주세요.');
    throw new Error(`요청을 처리하지 못했습니다. (오류 ${r.status})`);
  }
  if (!r.ok) throw new Error(d.error || '요청 실패');
  return d;
}

// 되돌리기 불가 작업 — 지정 문구(예: 팀명)를 정확히 입력해야 실행. (실수 방지 강화)
function confirmTyped({ title, message, phrase, confirmText, danger = true }) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay show';
    ov.innerHTML = `
      <div class="modal" role="dialog" aria-modal="true">
        <div class="modal-ic danger">${ICONS.trash || ICONS.alert || ''}</div>
        <h3>${esc(title)}</h3>
        ${message ? `<p>${esc(message)}</p>` : ''}
        <p class="type-hint">확인을 위해 <b>${esc(phrase)}</b> 를 그대로 입력하세요.</p>
        <input class="type-input" type="text" autocomplete="off" placeholder="${esc(phrase)}" />
        <div class="row-btns">
          <button class="btn ghost" data-x>취소</button>
          <button class="btn ${danger ? 'danger-solid' : 'primary'}" data-ok disabled>${esc(confirmText || '삭제')}</button>
        </div>
      </div>`;
    document.body.appendChild(ov);
    const input = ov.querySelector('.type-input');
    const okBtn = ov.querySelector('[data-ok]');
    const close = (v) => { ov.remove(); document.removeEventListener('keydown', onKey, true); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(false); };
    input.addEventListener('input', () => { okBtn.disabled = input.value.trim() !== phrase; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !okBtn.disabled) close(true); });
    okBtn.addEventListener('click', () => { if (!okBtn.disabled) close(true); });
    ov.querySelector('[data-x]').addEventListener('click', () => close(false));
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(false); });
    document.addEventListener('keydown', onKey, true);
    setTimeout(() => input.focus(), 30);
  });
}
// kind: '' 기본(어두움) · 'good' 확인/복사(blue50/blue500 + 체크) · 'undo' 취소·되돌림(grey400/grey800) · 'bad' 오류
// opts.onUndo 를 주면 [되돌리기] 버튼이 붙는다.
function toast(msg, kind = '', opts = {}) {
  const t = $('#toast');
  const ic = kind === 'good' && window.ICONS ? `<span class="toast-ic">${ICONS.checkFill}</span>` : '';
  const undo = opts.onUndo ? '<button type="button" class="toast-undo">되돌리기</button>' : '';
  t.innerHTML = `${ic}<span class="toast-msg">${msg}</span>${undo}`;
  t.className = 'toast show ' + kind;
  clearTimeout(t._t);
  if (opts.onUndo) {
    t.querySelector('.toast-undo').addEventListener('click', () => {
      clearTimeout(t._t); t.className = 'toast'; opts.onUndo();
    });
  }
  t._t = setTimeout(() => (t.className = 'toast'), opts.duration || (opts.onUndo ? 5200 : 2600));
}
const catById = (id) => META.categories.find((c) => c.id === id);
// 팀 id 는 곳에 따라 문자열/숫자로 온다(요청 목록의 data-* 는 늘 문자열) — 문자열로 맞춰 찾는다
const teamById = (id) => META.teams.find((t) => String(t.id) === String(id));
const STATUS = { submitted: '제출됨', needs_fix: '보완 필요', approved: '승인' };

// ===== 로그인 =====
function showLogin() {
  $('#loginView').classList.remove('hidden', 'is-leaving');
  $('#appView').classList.add('hidden');
}
function showApp() { $('#loginView').classList.add('hidden'); $('#appView').classList.remove('hidden'); }
$('#loginBtn').addEventListener('click', doLogin);
$('#email').addEventListener('keydown', (e) => e.key === 'Enter' && $('#password').focus());
$('#password').addEventListener('keydown', (e) => e.key === 'Enter' && doLogin());
// 다시 입력하면 에러 표시를 지운다
['#email', '#password'].forEach((sel) => $(sel).addEventListener('input', clearLoginErr));
function clearLoginErr() {
  $('#loginView').classList.remove('has-err');
  $('#loginErr').textContent = '';
}
function setLoginLoading(on) {
  const btn = $('#loginBtn');
  btn.disabled = on;
  btn.classList.toggle('is-loading', on);
  btn.setAttribute('aria-busy', on ? 'true' : 'false');
}
async function doLogin() {
  if ($('#loginBtn').disabled) return;
  clearLoginErr();
  setLoginLoading(true);
  try {
    await api('/api/admin/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: $('#email').value, password: $('#password').value }),
    });
    $('#loginView').classList.add('is-leaving');
    await new Promise((r) => setTimeout(r, 220));
    await boot();
  } catch (e) {
    const view = $('#loginView');
    view.classList.remove('is-leaving', 'has-err');
    void view.offsetWidth; // 흔들림 애니메이션을 매번 다시 재생
    view.classList.add('has-err');
    $('#loginErr').textContent = e.message;
  } finally {
    setLoginLoading(false);
  }
}
$('#logoutBtn').addEventListener('click', async () => {
  await api('/api/admin/logout', { method: 'POST' });
  showLogin();
});

// ===== 메뉴 (왼쪽 메뉴바) =====
// 상단바 제목·설명 — 메뉴를 고르면 여기로 바뀐다 (팀 화면의 ws-top 과 같은 자리)
const PAGE_HEAD = {
  dashboard: ['대시보드', '팀별 제출 상태와 사무국이 인정한 집행액을 한눈에 봐요'],
  archive: ['증빙 아카이브', '팀이 올린 증빙을 찾아보고 검토해요'],
  teams: ['팀 관리', '선정팀 정보와 명단, 변경 요청을 관리해요'],
  categories: ['항목 관리', '제출 항목과 팀 화면 공지를 설정해요'],
  library: ['자료실', '팀에 나눠 줄 양식과 안내 자료를 올려요'],
  budgetmgmt: ['사업비 관리', '팀이 최종 제출한 사업비 변경을 검토하고 승인해요'],
  qna: ['질의응답', '팀 질문에 답하고 진행 단계를 관리해요'],
  audit: ['보안 로그', '관리자 계정 보안 기록과 팀의 PDF 불러오기 기록(개발 로그)이에요'],
};
const navItems = () => $$('.adm-nav [data-tab]');
function activate(tab) {
  navItems().forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'panel-' + tab));
  const [title, sub] = PAGE_HEAD[tab] || ['', ''];
  $('#admTitle').textContent = title;
  $('#admSub').textContent = sub;
  closeSide();
  if (tab === 'dashboard') loadDashboard();
  if (tab === 'archive') loadArchive();
  if (tab === 'teams') { loadTeams(); loadMemberRequests(); loadTeamChanges(); }
  if (tab === 'budgetmgmt') loadBudgetMgmt();
  if (tab === 'categories') { loadCategories(); loadAnnouncement(); }
  if (tab === 'library' && window.ALIB) ALIB.open();
  if (tab === 'qna' && QNA_ON && window.AQNA) AQNA.open();
  if (tab === 'audit') goAuTab(auTab);
  if (notiTimer) loadNoti(); // 메뉴를 옮길 때마다 알림도 새로
}
const AR_FILTERS = ['#arTeam', '#arCategory', '#arMonth', '#arStatus'];
function resetArchiveFilters() {
  arPage = 1;
  AR_FILTERS.forEach((s) => { $(s).value = ''; if (window.UI) UI.refresh($(s)); });
  renderArCatTabs();
}
// 메뉴로 아카이브 진입 시엔 항상 전체를 보여준다(드릴다운 필터 초기화).
navItems().forEach((b) => b.addEventListener('click', () => {
  if (b.dataset.tab === 'archive') resetArchiveFilters();
  activate(b.dataset.tab);
}));
// 로고 클릭 → 대시보드로 이동
$('#admHome').addEventListener('click', () => activate('dashboard'));

// 좁은 화면(≤1000px)에서는 메뉴바가 서랍이 된다 — 팀 화면과 같은 ws-side 규칙
function closeSide() {
  $('#admSide').classList.remove('open');
  $('#admBurger').setAttribute('aria-expanded', 'false');
}
$('#admBurger').addEventListener('click', (e) => {
  e.stopPropagation();
  const open = $('#admSide').classList.toggle('open');
  $('#admBurger').setAttribute('aria-expanded', String(open));
});
document.addEventListener('click', (e) => {
  if ($('#admSide').classList.contains('open') && !e.target.closest('#admSide')) closeSide();
});

// ===== 연도 폴더 탭 공용 렌더러 =====
// 대시보드와 팀 관리가 같은 모양을 쓴다 — 고른 연도가 흰색으로 아래 카드와 이어진다.
// onAdd 를 주면 탭 오른쪽에 [＋ 새 연도] 가 붙고, onDelete 를 주면 우클릭으로 지운다.
function renderYearTabs(sel, { years, selected, onSelect, onAdd, onDelete }) {
  const el = typeof sel === 'string' ? $(sel) : sel;
  if (!el) return;
  const cur = new Date().getFullYear();
  const list = (years && years.length ? years.slice() : [cur]).sort((a, b) => a - b);
  let html = list.map((y) => {
    const on = String(y) === String(selected);
    return `<button class="year-tab${on ? ' active' : ''}" role="tab" aria-selected="${on}" data-y="${y}"` +
      `${onDelete ? ' data-tip="우클릭하여 연도 삭제"' : ''}>${y}</button>`;
  }).join('');
  if (onAdd) html += '<button class="year-tab add" data-addyear data-tip="다음 연도 코호트 만들기">＋ 새 연도</button>';
  el.innerHTML = html;
  el.querySelectorAll('[data-y]').forEach((b) => {
    b.addEventListener('click', () => {
      if (b.classList.contains('active')) return;
      onSelect(b.dataset.y);
    });
    if (onDelete) b.addEventListener('contextmenu', (e) => { e.preventDefault(); onDelete(b.dataset.y); });
  });
  const add = el.querySelector('[data-addyear]');
  if (add && onAdd) add.addEventListener('click', onAdd);
}

// ===== 대시보드 =====
// 팀마다 두 줄: 윗줄 = 제출 현황(건수·인원, 글자색으로 상태), 아랫줄 = 사무국이 적는 집행액.
// 누적액·합계는 집행액만 더한다. 금액을 고치면 저장하고 합계를 그 자리에서 다시 계산한다.
// 집행액은 달마다, 그 안에서 다시 1차·2차로 나눠 적는다.
// 전체는 모든 달의 합, N월 전체는 1차+2차 합이라 보기만 한다 — 1차·2차를 골라야 적을 수 있다.
let dashYearSel = null;
let dashMonth = ''; // 고른 달 '2026-06' — 비면 전체. 연도를 바꾸면 비운다
let dashRound = 0;  // 고른 차수 1·2 — 0 이면 그 달 전체(1차 + 2차). 달을 바꾸면 0
let DASH = null; // 마지막으로 받은 대시보드 (칸을 고치면 여기 값도 같이 바꾼다)

// 대시보드·CSV 가 같은 조건을 쓴다
function dashParams() {
  const p = new URLSearchParams();
  if (dashYearSel) p.set('year', dashYearSel);
  if (dashMonth) p.set('month', dashMonth);
  if (dashMonth && dashRound) p.set('round', String(dashRound));
  return p;
}

// ----- 월 선택 (전체 / 1~12월 중 하나 → 오른쪽에 N월 전체 / 1차 / 2차) -----
const dashMonthN = () => Number(dashMonth.slice(5));
// "9월 1차" · "9월 전체" · "전체 기간" — 버튼·제목·합계 머리가 같은 이름을 쓴다
const dashRangeLabel = () => !dashMonth ? '전체 기간'
  : `${dashMonthN()}월 ${dashRound ? `${dashRound}차` : '전체'}`;
function paintDashMonths() {
  const y = dashYearSel || new Date().getFullYear();
  $('#dashMonthYear').textContent = `${y}년`;
  $('#dashMonthGrid').innerHTML = Array.from({ length: 12 }, (_, i) => {
    const m = `${y}-${String(i + 1).padStart(2, '0')}`;
    return `<button type="button" data-m="${m}" aria-pressed="${dashMonth === m}">${i + 1}월</button>`;
  }).join('');
  $('#dashMonthPop [data-mall]').setAttribute('aria-pressed', String(!dashMonth));
  // 차수 패널 — 달을 골랐을 때만 펼친다
  const panel = $('#dashRoundPanel');
  panel.hidden = !dashMonth;
  if (dashMonth) {
    const n = dashMonthN();
    $('#dashRoundTitle').textContent = `${n}월`;
    $('#dashRoundList').innerHTML = [0, 1, 2].map((r) =>
      `<button type="button" data-round="${r}" aria-pressed="${dashRound === r}">` +
      `${n}월 ${r ? `${r}차` : '전체'}</button>`).join('');
  }
  $('#dashMonthLabel').textContent = dashRangeLabel();
  $('#dashMonthBtn').classList.toggle('on', !!dashMonth);
  $('#dashTotalLabel').textContent = dashMonth
    ? `${dashRangeLabel()} 국내유입지원금 (집행액)` : '누적 국내유입지원금 (집행액)';
}
// 달을 고르면 "N월 전체" 로 보고, 팝오버는 열어 둔 채 오른쪽에 차수를 펼친다
function setDashMonth(m) {
  dashMonth = m;
  dashRound = 0;
  if (!m) toggleDashMonthPop(false);
  paintDashMonths();
  loadDashboard();
}
// 차수를 고르면 그 범위로 보고 닫는다 (1차·2차는 금액을 적을 수 있다)
function setDashRound(r) {
  dashRound = r;
  toggleDashMonthPop(false);
  paintDashMonths();
  loadDashboard();
}
function toggleDashMonthPop(open) {
  const pop = $('#dashMonthPop');
  const show = open == null ? pop.hidden : open;
  pop.hidden = !show;
  $('#dashMonthBtn').setAttribute('aria-expanded', String(show));
  if (show) paintDashMonths();
}
$('#dashMonthBtn').addEventListener('click', () => toggleDashMonthPop());
$('#dashMonthPop').addEventListener('click', (e) => {
  if (e.target.closest('[data-mall]')) return setDashMonth('');
  const rb = e.target.closest('[data-round]');
  if (rb) return setDashRound(Number(rb.dataset.round) || 0);
  const b = e.target.closest('[data-m]');
  if (b) setDashMonth(b.dataset.m);
});
document.addEventListener('click', (e) => {
  // 달을 누르면 그리드를 다시 그려 e.target 이 문서에서 떨어진다 — 누른 순간의 경로로 판단
  const inside = e.composedPath().some((n) => n.classList && n.classList.contains('mx-months'));
  if (!$('#dashMonthPop').hidden && !inside) toggleDashMonthPop(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#dashMonthPop').hidden) { toggleDashMonthPop(false); $('#dashMonthBtn').focus(); }
});

// 상단바 높이 → 표 머리행이 그 아래에 붙도록 CSS 변수로 넘긴다 (설명이 줄바꿈되면 높이가 바뀐다)
(function trackTopbar() {
  const bar = $('#admTop');
  if (!bar) return;
  const set = () => document.documentElement.style.setProperty('--topbar-h', bar.offsetHeight + 'px');
  set();
  if (window.ResizeObserver) new ResizeObserver(set).observe(bar);
})();

const digits = (s) => String(s || '').replace(/[^\d]/g, '');

// 합계들(팀 누적액 · 항목별 합계 · 전체)을 DASH 에서 다시 계산해 화면에 적는다
function paintDashTotals() {
  const d = DASH;
  const cats = d.categories;
  const catTot = Object.fromEntries(cats.map((c) => [c.id, 0]));
  d.matrix.forEach((r) => {
    r.total = cats.reduce((a, c) => a + (r.cells[c.id].executed || 0), 0);
    cats.forEach((c) => { catTot[c.id] += r.cells[c.id].executed || 0; });
    const td = $(`#matrix [data-total="${CSS.escape(String(r.teamId))}"]`);
    if (td) td.textContent = won(r.total);
  });
  d.categoryTotals = catTot;
  d.grandTotal = Object.values(catTot).reduce((a, v) => a + v, 0);
  cats.forEach((c) => {
    const td = $(`#matrix [data-cattotal="${CSS.escape(c.id)}"]`);
    if (td) td.textContent = won(catTot[c.id]);
  });
  const g = $('#matrix .cell-total.grand');
  if (g) g.textContent = won(d.grandTotal);
  countUp($('#dashTotal'), d.grandTotal);
}

// 큰 숫자가 이전 값에서 새 값으로 올라가며 바뀐다 (동작 줄이기 설정이면 바로 바꾼다)
function countUp(el, to) {
  const from = Number(el.dataset.v) || 0;
  el.dataset.v = to;
  const paint = (v) => { el.innerHTML = `${nfmt(Math.round(v))}<span class="u">원</span>`; };
  if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) return paint(to);
  const t0 = performance.now(), dur = 700;
  const step = (now) => {
    if (Number(el.dataset.v) !== to) return; // 그사이 또 바뀌었으면 새 애니메이션에 맡긴다
    const k = Math.min(1, (now - t0) / dur);
    paint(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// 금액 칸 폭 = 글자 수 (작은 글자처럼 보이게, 가운데 정렬이 흐트러지지 않게)
const fitEx = (inp) => { inp.size = Math.max(1, inp.value.length); };

async function saveExecuted(input) {
  const { team, cat } = input.dataset;
  const prev = Number(input.dataset.v) || 0;
  const next = Number(digits(input.value)) || 0;
  input.value = nfmt(next);
  fitEx(input);
  if (next === prev) return;
  input.classList.add('saving');
  try {
    const r = await api('/api/admin/executed', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ teamId: team, categoryId: cat, month: dashMonth, round: dashRound, amount: next }),
    });
    input.dataset.v = String(r.amount);
    input.closest('.ex-box').classList.toggle('has', r.amount > 0);
    const row = DASH.matrix.find((x) => String(x.teamId) === team);
    if (row) row.cells[cat].executed = r.amount;
    paintDashTotals();
    input.classList.remove('saving');
    input.classList.add('saved');
    setTimeout(() => input.classList.remove('saved'), 900);
  } catch (e) {
    input.classList.remove('saving');
    input.value = nfmt(prev);
    fitEx(input);
    toast(e.message, 'bad');
  }
}

// 승인액 한 칸 채우기 — 입력칸에 넣고 평소 저장 길(saveExecuted)을 그대로 탄다
async function fillFromClaim(btn) {
  const inp = btn.closest('.mxc').querySelector('.ex-in');
  inp.value = nfmt(Number(btn.dataset.fill));
  fitEx(inp);
  btn.remove();
  await saveExecuted(inp);
  paintFillBar(true, 0);
}
// 표 위 안내 줄 — 채울 수 있는 칸이 있으면 한 번에 채우는 버튼을, 보기 전용이면 어긋난 칸 수를 알린다
function paintFillBar(editable, gap) {
  const bar = $('#dashFillBar');
  if (!bar) return;
  const chips = $$('#matrix .ex-fill');
  if (editable && chips.length) {
    bar.innerHTML = `<span>승인한 증빙 금액을 집행액에 넣을 수 있는 칸이 <b>${chips.length}곳</b> 있어요.</span>` +
      `<button type="button" class="btn ghost sm" id="dashFillAll">모두 채우기</button>`;
    bar.classList.remove('hidden');
    $('#dashFillAll').addEventListener('click', async () => {
      const n = chips.length;
      for (const b of $$('#matrix .ex-fill')) await fillFromClaim(b);
      toast(`${n}칸에 승인액을 넣었어요`, 'good');
    });
  } else if (!editable && gap) {
    bar.innerHTML = `<span>승인한 증빙 금액과 집행액이 다른 칸이 <b>${gap}곳</b> 있어요. 달과 차수를 고르면 승인액을 눌러 채울 수 있어요.</span>`;
    bar.classList.remove('hidden');
  } else {
    bar.classList.add('hidden');
    bar.innerHTML = '';
  }
}

async function loadDashboard() {
  const d = await api('/api/admin/dashboard?' + dashParams().toString());
  DASH = d;
  META.categories = d.categories;
  if (window.AWork) AWork.paint(d.work);
  dashYearSel = d.selectedYear;
  dashMonth = d.selectedMonth || '';
  dashRound = d.selectedRound || 0;
  paintDashMonths();
  renderYearTabs('#dashYearTabs', {
    years: d.years, selected: d.selectedYear,
    onSelect: (y) => { dashYearSel = y; dashMonth = ''; dashRound = 0; loadDashboard(); },
  });

  const ready = d.executedReady !== false;
  const warn = $('#dashExecWarn');
  warn.classList.toggle('hidden', ready);
  warn.textContent = ready ? '' : '집행액 저장소가 아직 준비되지 않았어요. supabase/schema-executed.sql, schema-executed-month.sql, schema-executed-round.sql 을 차례로 실행해주세요.';
  // 전체 = 달별 합, N월 전체 = 1차+2차 합 → 보기만. 1차·2차를 골라야 적을 수 있다
  const editable = ready && !!dashMonth && !!dashRound;
  const roTip = !ready ? ''
    : dashMonth ? ` title="${dashMonthN()}월 전체는 1차·2차 합계예요. ${dashMonthN()}월 1차·2차를 고르면 적을 수 있어요."`
      : ' title="전체는 달별 합계예요. 달과 차수를 고르면 집행액을 적을 수 있어요."';

  const cats = d.categories;
  const head = `<thead><tr><th class="th-team">선정팀</th>` +
    cats.map((c) => `<th class="th-cat-h">${esc(c.label)}</th>`).join('') +
    `<th class="th-total">${dashMonth ? `${dashRangeLabel()} 합계` : '누적액'}</th><th class="th-prog">진행률</th></tr></thead>`;
  let gap = 0; // 승인액과 집행액이 다른 칸 수 (보기 전용일 때만 센다)
  const rows = d.matrix.map((r) => {
    const tid = esc(r.teamId);
    // 한 칸 = 작은 체크 상자(제출 상태) + 그 아래 작은 집행액 (팀 이름 아래 "· T04" 처럼)
    const cells = cats.map((c) => {
      const cell = r.cells[c.id];
      // 검토가 남은 칸(pend)을 승인이 끝난 칸(done)과 구분한다 — 어디에 일이 남았는지 표에서 바로 보이게
      const state = cell.needsFix ? 'fix' : cell.pending ? 'pend' : cell.submitted ? 'done' : 'none';
      const icon = state === 'fix' ? ICONS.alert : state === 'pend' ? ICONS.clock : state === 'done' ? ICONS.check : ICONS.dash;
      const stLabel = state === 'fix' ? '보완필요' : state === 'pend' ? `검토 대기 ${cell.pending}건` : state === 'done' ? '승인' : '미제출';
      const v = cell.executed || 0;
      const mk = state === 'none'
        ? `<span class="mk-s" role="img" aria-label="${stLabel}">${icon}</span>`
        : state === 'pend'
          ? `<button type="button" class="mk-s" data-review data-tip="${stLabel} · 눌러서 검토"` +
            ` aria-label="${esc(r.teamName)} ${esc(c.label)} ${stLabel} — 검토하기">${icon}</button>`
          : `<button type="button" class="mk-s" data-go data-tip="${state === 'fix' ? '보완필요 · ' : ''}증빙 보기"` +
            ` aria-label="${esc(r.teamName)} ${esc(c.label)} ${stLabel} — 증빙 보기">${icon}</button>`;
      // 승인한 증빙의 금액 합에서 이 달 다른 차수에 이미 적은 금액을 뺀 값 — 누르면 집행액에 들어간다
      const offer = editable ? (cell.claimed || 0) - ((cell.executedMonth || 0) - v) : 0;
      const fill = offer > 0 && offer !== v
        ? `<button type="button" class="ex-fill" data-fill="${offer}">승인액 ${nfmt(offer)}</button>`
        : '';
      if (!editable && (cell.claimed || 0) > 0 && (cell.claimed || 0) !== v) gap += 1;
      return `<td class="mxc ${state}" data-team="${tid}" data-cat="${esc(c.id)}">${mk}` +
        `<label class="ex-box${v ? ' has' : ''}"><input class="ex-in" inputmode="numeric" autocomplete="off"` +
        ` aria-label="${esc(r.teamName)} ${esc(c.label)} 집행액" data-team="${tid}" data-cat="${esc(c.id)}"` +
        ` data-v="${v}" value="${nfmt(v)}" size="${nfmt(v).length}"` +
        `${!ready ? ' disabled' : editable ? '' : ` readonly${roTip}`} />` +
        `</label>${fill}</td>`;
    }).join('');
    return `<tr><td class="team"><span class="team-name">${esc(r.teamName)}</span>` +
      `<small>${esc(r.country || '')} · ${tid}</small></td>${cells}` +
      `<td class="cell-total" data-total="${tid}">${won(r.total)}</td>` +
      `<td class="prog"><span class="mx-prog${r.progress === 100 ? ' full' : r.progress === 0 ? ' zero' : ''}">` +
      `<span class="mx-bar"><i style="--w:${r.progress}%"></i></span><b>${r.progress}%</b></span></td></tr>`;
  }).join('');
  const foot = `<tr class="mx-foot"><td class="team">항목별 합계</td>` +
    cats.map((c) => `<td class="cell-total" data-cattotal="${esc(c.id)}">${won(d.categoryTotals[c.id])}</td>`).join('') +
    `<td class="cell-total grand">${won(d.grandTotal)}</td><td></td></tr>`;
  $('#matrix').innerHTML = head + `<tbody>${rows}</tbody><tfoot>${foot}</tfoot>`;
  paintDashTotals();
  paintFillBar(editable, gap);

  // 검토 대기 칸 → 그 팀·항목의 검토 대기 증빙만 모아 검토 화면으로
  $$('#matrix [data-review]').forEach((btn) => btn.addEventListener('click', () => {
    const td = btn.closest('.mxc');
    AReview.start({ teamId: td.dataset.team, categoryId: td.dataset.cat, status: 'submitted' });
  }));
  // 승인액 → 집행액에 넣고 바로 저장
  $$('#matrix .ex-fill').forEach((btn) => btn.addEventListener('click', () => fillFromClaim(btn)));

  // 체크 상자 → 해당 팀·항목 증빙으로 이동
  $$('#matrix [data-go]').forEach((btn) => btn.addEventListener('click', () => {
    const td = btn.closest('.mxc');
    $('#arTeam').value = td.dataset.team; $('#arCategory').value = td.dataset.cat;
    $('#arMonth').value = ''; $('#arStatus').value = '';
    AR_FILTERS.forEach((s) => { if (window.UI) UI.refresh($(s)); });
    renderArCatTabs();
    arPage = 1;
    activate('archive');
    const row = d.matrix.find((r) => String(r.teamId) === td.dataset.team) || {};
    const cn = (cats.find((c) => c.id === td.dataset.cat) || {}).label || '';
    toast(`${esc(row.teamName || td.dataset.team)} · ${esc(cn)} 증빙으로 이동`, 'good');
  }));
  // 아랫줄(집행액) — 쉼표를 붙여가며 입력, Enter/칸 벗어나면 저장, Esc 는 취소 (전체 보기는 읽기만)
  $$('#matrix .ex-in:not([readonly])').forEach((inp) => {
    // 들어오자마자(타이머 없이) 전체 선택 — 빨리 치면 "0" 앞에 글자가 붙어 1,200,000 이
    // 12,000,000 이 됐다. 0원 칸은 아예 비워서 치는 대로 들어가게 한다(비우고 나가면 다시 0).
    inp.addEventListener('focus', () => {
      if (digits(inp.value) === '0') inp.value = '';
      inp.select();
    });
    // 마우스로 누르면 mouseup 이 방금 한 선택을 풀어버린다 — 들어올 때 한 번만 막는다
    inp.addEventListener('mousedown', () => {
      if (document.activeElement === inp) return;
      inp.addEventListener('mouseup', (e) => e.preventDefault(), { once: true });
    });
    inp.addEventListener('input', () => {
      const d0 = digits(inp.value).replace(/^0+(?=\d)/, '');
      inp.value = d0 ? nfmt(Number(d0)) : '';
      fitEx(inp);
    });
    inp.addEventListener('keydown', (e) => {
      // Tab 은 금액 칸끼리만 오간다 — 사이에 있는 체크 상자(증빙 보기)를 건너뛰어
      // 팀 → 항목 순서로 쭉 입력할 수 있게 한다
      if (e.key === 'Tab') {
        const all = $$('#matrix .ex-in:not(:disabled):not([readonly])');
        const next = all[all.indexOf(inp) + (e.shiftKey ? -1 : 1)];
        if (next) { e.preventDefault(); next.focus(); }
        return;
      }
      if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
      if (e.key === 'Escape') { inp.value = nfmt(Number(inp.dataset.v) || 0); fitEx(inp); inp.blur(); }
    });
    inp.addEventListener('blur', () => saveExecuted(inp));
  });
}

// 보완 요청 사유 입력 모달 → Promise<{ok, reason}>
function askFixReason(current, saveLabel) {
  return new Promise((resolve) => {
    const m = $('#fixModal');
    $('#fixReason').value = current || '';
    $('#fixSave').textContent = saveLabel || '보완 요청 보내기';
    if (window.FixTpl) FixTpl.paint();
    m.classList.add('show');
    setTimeout(() => $('#fixReason').focus(), 30);
    const done = (ok) => {
      m.classList.remove('show');
      $('#fixSave').onclick = null; $('#fixCancel').onclick = null;
      if (ok && window.FixTpl) FixTpl.remember($('#fixReason').value);
      resolve(ok ? { ok: true, reason: $('#fixReason').value.trim() } : { ok: false });
    };
    $('#fixSave').onclick = () => done(true);
    $('#fixCancel').onclick = () => done(false);
  });
}
$('#dashExport').addEventListener('click', () => {
  window.open('/api/admin/dashboard.csv?' + dashParams().toString(), '_blank');
});

// ===== 아카이브 =====
function archiveParams() {
  const p = new URLSearchParams();
  if ($('#arSearch') && $('#arSearch').value.trim()) p.set('q', $('#arSearch').value.trim());
  if ($('#arTeam').value) p.set('teamId', $('#arTeam').value);
  if ($('#arCategory').value) p.set('categoryId', $('#arCategory').value);
  if ($('#arMonth').value) p.set('month', $('#arMonth').value);
  if ($('#arStatus').value) p.set('status', $('#arStatus').value);
  return p;
}
let arPage = 1;
const ARCHIVE_SIZE = 20; // 기본값
const arSize = () => Number($('#arPageSize') && $('#arPageSize').value) || ARCHIVE_SIZE;
async function loadArchive() {
  const p = archiveParams();
  p.set('page', arPage); p.set('pageSize', arSize());
  const { submissions, total, page, pageSize } = await api('/api/admin/submissions?' + p.toString());
  const list = $('#archiveList');
  renderPager($('#archivePager'), { page: page || arPage, pageSize: pageSize || arSize(), total: total || 0, go: (n) => { arPage = n; loadArchive(); window.scrollTo({ top: 0, behavior: 'smooth' }); } });
  paintArFilterState(total || 0);
  if (!submissions.length) { list.innerHTML = '<div class="empty">해당 조건의 증빙이 없습니다.</div>'; return; }

  // 드라이브에서 파일이 사라진 기록 안내 — 장부는 자동으로 지우지 않는다
  const missingIds = submissions.filter((s) => s.fileMissing === true).map((s) => s.id);
  const banner = missingIds.length
    ? `<div class="arc-missing-bar">
         ${ICONS.alert}
         <div>
           <b>구글드라이브에 없는 파일이 ${missingIds.length}건 있습니다.</b>
           <span class="hint">드라이브에서 직접 지웠거나 휴지통으로 옮긴 경우입니다. 제출 기록(장부)은 그대로 남아 있습니다.</span>
         </div>
         <button class="btn ghost sm danger" id="purgeMissing">기록도 정리</button>
       </div>`
    : '';

  list.innerHTML = banner + submissions.map((s, si) => {
    const c = catById(s.category_id), t = teamById(s.team_id);
    const date = new Date(s.submitted_at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
    const metaBits = [`<span class="meta-team">${esc(t ? t.name : s.team_id)}</span>`];
    if (s.person_name) metaBits.push(`<span class="meta-person">${ICONS.user}${esc(s.person_name)}</span>`);
    if (s.month) metaBits.push(`<span class="mon-pill">${esc(s.month)}</span>`);
    if (s.amount) metaBits.push(`<span class="meta-amt">${won(s.amount)}</span>`);
    // 파일 크기는 구글드라이브에서 읽어온다 (존재 확인과 같은 호출이라 추가 비용 없음)
    if (s.fileSize) metaBits.push(`<span class="meta-size">${fileSize(s.fileSize)}</span>`);
    metaBits.push(`<span class="meta-date">${date}</span>`);
    // 드라이브에서 파일이 사라진 기록 — 장부는 남기되 눈에 보이게 표시한다
    const missing = s.fileMissing === true;
    return `<div class="arc-item${missing ? ' arc-missing' : ''}">
      <span class="arc-badge cat-${s.category_id}">${c ? catIcon(c.id) + '<span>' + esc(c.label) + '</span>' : esc(s.category_id)}</span>
      <div class="arc-main">
        <div class="name">${esc(s.stored_name || s.original_name)} <span class="tag tag-${s.status}">${STATUS[s.status]}</span>${missing ? '<span class="tag tag-missing" title="구글드라이브에서 파일을 찾을 수 없습니다">파일 없음</span>' : ''}</div>
        <div class="meta">${metaBits.join('<span class="meta-sep">·</span>')}</div>
        ${s.status === 'needs_fix' ? `<div class="fix-note">${ICONS.alert}<span>${s.fix_reason ? '보완 요청: ' + esc(s.fix_reason) : '사유 미입력'}</span><button type="button" class="fix-edit" data-fixedit="${s.id}" data-reason="${esc(s.fix_reason || '')}">사유 수정</button></div>` : ''}
      </div>
      <div class="arc-actions">
        <button type="button" class="btn ${s.status === 'submitted' ? 'primary' : 'ghost'} sm icon-btn" data-rv="${si}" >${ICONS.eye}<span>검토</span></button>
        <a class="btn ghost sm icon-btn${missing ? ' disabled' : ''}" href="/api/admin/file/${s.id}" target="_blank" title="${missing ? '드라이브에 파일이 없습니다' : '파일 열기'}">${ICONS.external}<span>파일</span></a>
        <select class="mini status-sel" data-id="${s.id}" data-reason="${esc(s.fix_reason || '')}">
          ${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${k === s.status ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
        <button class="btn ghost sm icon-btn danger" data-del="${s.id}" title="삭제">${ICONS.trash}</button>
      </div></div>`;
  }).join('');
  // 검토 — 지금 보이는 목록을 그대로 넘겨 이 건부터 이어서 본다
  $$('#archiveList [data-rv]').forEach((b) => b.addEventListener('click', () => {
    AReview.open(submissions, Number(b.dataset.rv));
  }));
  $$('.status-sel').forEach((sel) => {
    const prevStatus = sel.value; // 변경 전 상태(되돌리기용)
    sel.addEventListener('change', async () => {
      const id = sel.dataset.id, next = sel.value;
      const patch = (body) => api('/api/admin/submissions/' + id, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      // 보완 필요로 바꿀 땐 사유 입력받기
      if (next === 'needs_fix') {
        const r = await askFixReason(sel.dataset.reason || '');
        if (!r.ok) { sel.value = prevStatus; if (window.UI) UI.refresh(sel); return; }
        await patch({ status: next, fix_reason: r.reason });
      } else {
        await patch({ status: next });
      }
      toast(`상태 변경 → ${STATUS[next]}`, 'good', {
        onUndo: async () => { await patch({ status: prevStatus }); toast('상태를 되돌렸어요', 'undo'); loadArchive(); },
      });
      loadArchive();
    });
  });
  $$('[data-fixedit]').forEach((b) => b.addEventListener('click', async () => {
    const r = await askFixReason(b.dataset.reason || '', '사유 저장');
    if (!r.ok) return;
    await api('/api/admin/submissions/' + b.dataset.fixedit, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'needs_fix', fix_reason: r.reason }),
    });
    toast('보완 사유를 수정했어요', 'good');
    loadArchive();
  }));
  const purgeBtn = $('#purgeMissing');
  if (purgeBtn) purgeBtn.addEventListener('click', async () => {
    const ok = await confirmTyped({
      title: `파일이 사라진 기록 ${missingIds.length}건을 지울까요?`,
      message: '드라이브에 파일이 없는 제출 기록만 지웁니다. 정산 장부에서 사라지므로 되돌릴 수 없습니다.',
      phrase: '정리',
      confirmText: '기록 정리',
    });
    if (!ok) return;
    try {
      const r = await api('/api/admin/submissions/purge-missing', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: missingIds }),
      });
      toast(r.deleted ? `${r.deleted}건 정리했습니다.` : (r.note || '정리할 기록이 없습니다.'), 'good');
      loadArchive();
    } catch (e) { toast(e.message, 'err'); }
  });

  $$('[data-del]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await UI.confirm({
      title: '증빙 삭제', message: '이 증빙을 삭제할까요? 드라이브에 저장된 파일도 함께 삭제됩니다.',
      confirmText: '삭제', danger: true, icon: ICONS.trash,
    });
    if (!ok) return;
    await api('/api/admin/submissions/' + b.dataset.del, { method: 'DELETE' });
    toast('삭제됨', 'good'); loadArchive();
  }));
}
['#arTeam', '#arMonth'].forEach((s) => $(s).addEventListener('change', () => { arPage = 1; loadArchive(); }));
// 상태 세그먼트 — 누르면 숨은 #arStatus 값을 바꾸고 다시 불러온다
$$('#arStatusSeg [data-st]').forEach((b) => b.addEventListener('click', () => {
  if ($('#arStatus').value === b.dataset.st) return;
  $('#arStatus').value = b.dataset.st;
  arPage = 1;
  loadArchive();
}));
// 걸린 조건 표시 — 세그먼트 선택, 건수, [필터 초기화] 는 조건이 하나라도 있을 때만
function paintArFilterState(total) {
  const st = $('#arStatus').value;
  $$('#arStatusSeg [data-st]').forEach((b) => {
    const on = b.dataset.st === st;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  });
  const any = !!(st || $('#arTeam').value || $('#arMonth').value || $('#arCategory').value
    || ($('#arSearch') && $('#arSearch').value.trim()));
  $('#arClear').hidden = !any;
  $('#arCount').innerHTML = `${any ? '조건에 맞는 증빙' : '전체 증빙'} <b>${nfmt(total)}</b>건`;
}
let arSearchTimer;
$('#arSearch').addEventListener('input', () => { clearTimeout(arSearchTimer); arSearchTimer = setTimeout(() => { arPage = 1; loadArchive(); }, 300); });
$('#arExport').addEventListener('click', () => window.open('/api/admin/export.csv?' + archiveParams().toString(), '_blank'));
$('#arClear').addEventListener('click', () => {
  if ($('#arSearch')) $('#arSearch').value = '';
  resetArchiveFilters();
  loadArchive();
});

// ===== 팀 관리 (CRUD) =====
let teamYearSel = null;
let teamYearsCache = [];
async function loadTeams() {
  const { teams, years } = await api('/api/admin/teams');
  META.teams = teams;
  const cur = new Date().getFullYear();
  teamYearsCache = (years && years.length) ? years : [cur];
  const ys = teamYearsCache.map(String);
  if (teamYearSel == null || !ys.includes(String(teamYearSel)))
    teamYearSel = ys.includes(String(cur)) ? cur : teamYearsCache[teamYearsCache.length - 1];
  paintTeams();
}
function paintTeams() {
  renderYearTabs('#teamYearTabs', {
    years: teamYearsCache, selected: teamYearSel,
    onSelect: (y) => { teamYearSel = y; paintTeams(); },
    onAdd: addNewYear, onDelete: deleteYear,
  });
  renderTeamList();
}
// "＋ 새 연도" — 연도만 추가(다음 연도), 그 빈 연도로 전환. 팀은 이후 [＋ 팀 추가]로.
function addNewYear() {
  const nums = teamYearsCache.map(Number).filter(Boolean);
  const ny = Math.max(new Date().getFullYear() - 1, ...nums) + 1;
  if (!teamYearsCache.map(String).includes(String(ny))) teamYearsCache = [...teamYearsCache, ny].sort((a, b) => a - b);
  teamYearSel = ny;
  paintTeams();
  toast(ny + '년 코호트 추가됨 · [＋ 팀 추가]로 팀을 등록하세요', 'good');
}
// 연도 pill 우클릭 → 삭제 (팀이 있는 연도는 불가)
async function deleteYear(y) {
  if (META.teams.some((t) => String(t.year) === String(y)))
    return toast(`${y}년에 등록된 팀이 있어 삭제할 수 없습니다. 팀을 먼저 삭제하세요.`, 'bad');
  const ok = await UI.confirm({
    title: `${y}년 삭제`, message: `${y}년 코호트를 삭제하시겠습니까?`,
    confirmText: '삭제', danger: true, icon: ICONS.trash,
  });
  if (!ok) return;
  teamYearsCache = teamYearsCache.filter((yr) => String(yr) !== String(y));
  if (String(teamYearSel) === String(y))
    teamYearSel = teamYearsCache[teamYearsCache.length - 1] || new Date().getFullYear();
  paintTeams();
  toast(`${y}년 삭제됨`, 'good');
}
function renderTeamList() {
  const list = META.teams.filter((t) => String(t.year) === String(teamYearSel));
  $('#teamList').innerHTML = list.length ? list.map((t) => `
    <div class="team-link-row">
      <div class="tl-name"><b>${esc(t.name)}</b> <span class="muted">${esc(t.id)}${t.year ? ' · ' + t.year : ''}${t.country ? ' · ' + esc(t.country) : ''}</span>
        <span class="tl-members">${t.memberCount ? `팀원 ${t.memberCount}명` : '팀원 미등록'}</span>
        ${t.rosterLocked ? `<span class="tl-lock" data-tip="명단 확정됨 — 변경은 사무국 승인 필요">${ICONS.lock}명단 확정</span>` : ''}
        ${t.budgetLocked ? `<span class="tl-lock" data-tip="사업비 계획서 확정됨 — 수정은 사무국 승인 필요">${ICONS.lock}계획서 확정</span>` : ''}</div>
      <input class="link-input" value="${t.submitUrl}" readonly />
      <button class="btn ghost sm icon-btn" data-copy="${t.submitUrl}" data-tip="제출 링크 복사">${ICONS.copy}</button>
      <a class="btn ghost sm icon-btn" href="${esc(t.submitUrl)}" target="_blank" rel="noopener noreferrer"
         data-tip="이 팀 화면 열기 (새 탭)">${ICONS.external}<span>이동</span></a>
      <button class="btn ghost sm icon-btn" data-teaminfo="${t.id}" data-tip="팀 정보 보기(팀원 명단)">${ICONS.user}</button>
      <div class="tl-menu">
        <button type="button" class="btn ghost sm icon-btn tl-dots" data-tlmenu aria-label="더보기"
                aria-haspopup="menu" aria-expanded="false">${ICONS.dotsV}</button>
        <div class="tl-pop" role="menu" hidden>
          <a role="menuitem" href="/api/admin/teams/${encodeURIComponent(t.id)}/usage.xlsx" download
             title="편성내역 + 실 사용내역 양식 (엑셀)">${ICONS.download}<span>사용내역서 다운로드</span></a>
          <button type="button" role="menuitem" data-edit="${t.id}">${ICONS.edit}<span>수정</span></button>
          <button type="button" role="menuitem" data-regen="${t.id}">${ICONS.refresh}<span>링크 재발급</span></button>
          <button type="button" role="menuitem" class="danger" data-delteam="${t.id}">${ICONS.trash}<span>삭제</span></button>
        </div>
      </div>
    </div>`).join('') : '<div class="empty">해당 연도에 등록된 팀이 없습니다.</div>';

  // ⋮ 메뉴 — 한 번에 하나만 열린다. 메뉴 항목을 누르거나 바깥을 누르면 닫힌다.
  $$('[data-tlmenu]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    const pop = b.nextElementSibling;
    const open = pop.hidden;
    closeTeamMenus();
    pop.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
  }));
  $$('.tl-pop [role="menuitem"]').forEach((m) => m.addEventListener('click', closeTeamMenus));

  $$('[data-copy]').forEach((b) => b.addEventListener('click', () => {
    navigator.clipboard.writeText(b.dataset.copy); toast('링크 복사됨', 'good');
  }));
  $$('[data-regen]').forEach((b) => b.addEventListener('click', async () => {
    const ok = await UI.confirm({ title: '제출 링크 재발급', message: '재발급하면 기존 링크는 즉시 무효화됩니다. 계속할까요?', confirmText: '재발급', icon: ICONS.refresh });
    if (!ok) return;
    await api('/api/admin/teams/' + b.dataset.regen + '/regenerate-link', { method: 'POST' });
    toast('링크 재발급됨', 'good'); loadTeams();
  }));
  $$('[data-edit]').forEach((b) => b.addEventListener('click', () => openTeamModal(META.teams.find((t) => t.id === b.dataset.edit))));
  $$('[data-teaminfo]').forEach((b) => b.addEventListener('click', () => openTeamInfo(b.dataset.teaminfo)));
  $$('[data-delteam]').forEach((b) => b.addEventListener('click', async () => {
    const team = META.teams.find((t) => t.id === b.dataset.delteam);
    const ok = await confirmTyped({
      title: '팀 삭제',
      message: `${team.name} 팀과 그 팀의 모든 제출·드라이브 파일이 영구 삭제됩니다. 되돌릴 수 없어요.`,
      phrase: team.name, confirmText: '영구 삭제',
    });
    if (!ok) return;
    await api('/api/admin/teams/' + b.dataset.delteam, { method: 'DELETE' });
    toast('팀 삭제됨', 'good'); loadTeams();
  }));
}

function closeTeamMenus() {
  $$('.tl-pop').forEach((p) => { p.hidden = true; });
  $$('[data-tlmenu], [data-dots]').forEach((b) => b.setAttribute('aria-expanded', 'false'));
}
document.addEventListener('click', (e) => { if (!e.target.closest('.tl-menu')) closeTeamMenus(); });

// ⋮ 메뉴 공용 — 팀관리와 같은 모양. 항목 관리 · 자료실처럼 줄마다 버튼이 많은 곳에서 쓴다.
//   items: [{ icon, label, attrs, danger }]   attrs 는 기존 버튼의 data-* 를 그대로 옮겨 적는다
//   (메뉴 안 버튼도 같은 data-* 라서 원래 클릭 연결이 그대로 동작한다)
function dotsMenuHtml(items, label = '더보기') {
  return `<div class="tl-menu">
    <button type="button" class="btn ghost sm icon-btn tl-dots" data-dots aria-label="${esc(label)}"
            aria-haspopup="menu" aria-expanded="false">${ICONS.dotsV}</button>
    <div class="tl-pop" role="menu" hidden>
      ${items.filter(Boolean).map((it) => `<button type="button" role="menuitem"${it.danger ? ' class="danger"' : ''} ${it.attrs}>${it.icon || ''}<span>${esc(it.label)}</span></button>`).join('')}
    </div>
  </div>`;
}
// 다시 그려지는 목록이 많아 문서 한 곳에서 받는다 (팀관리 ⋮ 는 자기 버튼에 직접 묶여 있다)
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-dots]');
  if (b) {
    e.stopPropagation();
    const pop = b.nextElementSibling;
    const open = pop.hidden;
    closeTeamMenus();
    pop.hidden = !open;
    b.setAttribute('aria-expanded', String(open));
    return;
  }
  if (e.target.closest('.tl-pop [role="menuitem"]')) closeTeamMenus();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeTeamMenus(); });

// ===== 팀 정보 보기 — 팀이 마이페이지에 적은 팀원 명단(읽기 전용) + 명단 잠금 =====
const INSURED_KO = { yes: '가입', no: '미가입', unknown: '미선택' };
const REQ_KIND_KO = { add: '추가', update: '정보 수정', delete: '삭제', budget: '수정' };
// 목록 배지처럼 "팀원" 을 앞에 붙일 수 없는 자리에서 쓰는 온전한 이름.
// (계획서 요청에 '팀원' 을 붙이면 "팀원 사업비 계획서 수정" 이 된다)
const REQ_KIND_FULL = {
  add: '팀원 추가', update: '팀원 정보 수정', delete: '팀원 삭제',
  budget: '사업비 계획서 수정',
};
// 팀원이 본 사업에서 받는 금전 수혜 — 열쇠는 server.js 의 BENEFITS 와 같다
const BENEFIT_KO = { airfare: '항공권', stay: '체류비', payroll: '인건비(기술사업화지원금)' };
// 팀이 고른 나라를 국기·이름과 함께 보여준다 (번호만 보면 어느 나라인지 알기 어렵다)
function phoneWithFlag(m) {
  const c = window.COUNTRIES ? COUNTRIES.resolve(m.phoneCountry, m.phoneCc) : null;
  return c ? `${c.flag} ${c.name} ${m.phone}` : m.phone;
}
let tiTeamId = null;
// tab: 'roster'(기본) | 'budget' — 계획서 요청에서 열 때는 그 탭부터 보여준다
async function openTeamInfo(teamId, tab) {
  // 변경신청 · 편성내역은 [사업비 관리] 로 옮겼다 — 예전 링크(알림 등)는 그쪽으로 보낸다
  if (tab === 'plan' || tab === 'budget') return activate('budgetmgmt');
  const t = teamById(teamId) || { id: teamId, name: teamId };
  tiTeamId = teamId;
  $('#tiTitle').textContent = `${t.name} · 팀 정보`;
  $('#tiSub').textContent = '팀이 마이페이지에서 직접 적은 내용입니다. 확정(잠금)만 여기서 바꿉니다.';
  $('#tiBody').innerHTML = '<div class="empty">불러오는 중…</div>';
  // 다른 팀을 열었으면 계획서·변경신청서도 새로 받는다
  tiBudgetLoaded = false;
  tiPlanLoaded = false;
  $('#tiBudget').innerHTML = '';
  $('#tiPlan').innerHTML = '';
  goTiTab(tab);
  $('#teamInfoModal').classList.add('show');
  try {
    const d = await api(`/api/admin/teams/${encodeURIComponent(teamId)}/members`);
    // 목록에 없는 팀(다른 연도 코호트)에서 열렸을 수도 있어 제목은 받아온 이름으로 확정한다
    $('#tiTitle').textContent = `${d.team.name} · 팀 정보`;
    renderTeamInfo(d.team, d.members || [], d.requests || []);
  } catch (e) {
    $('#tiBody').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}
// 이 팀원이 받는 금전 수혜. 인건비는 4대보험 가입자만 받을 수 있어 따로 눈에 띄게 둔다.
const hasPayroll = (m) => (m.benefits || []).includes('payroll');
function benefitsText(m) {
  const list = m.benefits || [];
  if (!list.length) return '<span class="muted">미선택</span>';
  return list.map((k) =>
    `<span class="ti-ben${k === 'payroll' ? ' pay' : ''}">${esc(BENEFIT_KO[k] || k)}</span>`).join(' ');
}

function renderTeamInfo(team, members, requests) {
  const insured = members.filter((m) => m.insured === 'yes').length;
  const noReason = members.filter((m) => m.insured === 'no' && !m.insuredReason).length;
  // 규칙이 생기기 전에 저장된 행이 남아 있을 수 있다 — 사무국이 바로 보게 짚어준다
  const badPayroll = members.filter((m) => hasPayroll(m) && m.insured !== 'yes');
  const locked = !!team.rosterLocked;
  const head = `<dl class="kv ti-kv">
      <dt>팀명</dt><dd>${esc(team.name)}</dd>
      <dt>팀 코드</dt><dd>${esc(team.id)}</dd>
      <dt>거주국가</dt><dd>${team.country ? esc(team.country) : '<span class="muted">미입력</span>'}</dd>
      <dt>선정 연도</dt><dd>${team.year ? team.year + '년' : '<span class="muted">미입력</span>'}</dd>
      <dt>팀 인원</dt><dd><b>${members.length}명</b>${members.length ? ` <span class="muted">· 4대보험 가입 ${insured}명</span>` : ''}</dd>
    </dl>`;

  // 명단 확정 — 잠근 뒤부터 팀은 승인 없이 명단을 못 고친다
  const lockBox = `<div class="ti-lock ${locked ? 'on' : 'off'}">
      <div class="ti-lock-txt">
        <b>${locked ? '명단 확정됨 · 변경 잠김' : '명단 미확정 · 팀이 자유롭게 수정 중'}</b>
        <span>${locked
          ? '팀은 추가·수정·삭제 때마다 사무국 승인을 받아야 합니다.'
          : '지금은 팀이 승인 없이 명단을 고칠 수 있습니다. 명단이 다 채워졌으면 확정해 잠가주세요.'}</span>
      </div>
      <button class="btn ${locked ? 'ghost' : 'primary'} sm" data-lock="${locked ? '0' : '1'}">
        ${locked ? '잠금 해제' : '명단 확정 · 잠금'}</button>
    </div>`;

  const warn = (noReason
    ? `<div class="ti-warn">4대보험 <b>미가입</b>인데 사유를 적지 않은 팀원이 ${noReason}명 있습니다.</div>`
    : '')
    + (badPayroll.length
      ? `<div class="ti-warn"><b>인건비</b>를 받는데 4대보험에 가입하지 않은 팀원이 ${badPayroll.length}명 있습니다 —
         ${badPayroll.map((m) => `<b>${esc(m.name || '이름 미입력')}</b>(4대보험 ${INSURED_KO[m.insured]})`).join(' · ')}.
         인건비는 4대보험 가입자만 받을 수 있어 확인이 필요합니다.</div>`
      : '');

  // 계획서 요청은 같은 표에 있지만 계획서 탭에서 처리한다 — 여기 섞이면 어느 쪽 이야기인지 흐려진다
  const roster = (requests || []).filter((r) => r.kind !== 'budget');
  const pending = roster.filter((r) => r.status === 'pending');
  const approved = roster.filter((r) => r.status === 'approved');
  const reqBox = (pending.length || approved.length)
    ? `<div class="ti-reqs">
        ${pending.map((r) => `<div class="ti-req wait">
          <b>${REQ_KIND_KO[r.kind]} 요청</b>${r.memberName ? ` · ${esc(r.memberName)}` : ''}
          <span class="ti-req-why">${esc(r.reason)}</span>
          <span class="ti-req-act">
            <button class="btn primary sm" data-decide="${esc(r.id)}" data-approve="1">승인</button>
            <button class="btn ghost sm danger" data-decide="${esc(r.id)}" data-approve="0">반려</button>
          </span></div>`).join('')}
        ${approved.map((r) => `<div class="ti-req ok">
          <b>${REQ_KIND_KO[r.kind]} 권한 승인됨</b>${r.memberName ? ` · ${esc(r.memberName)}` : ''}
          <span class="ti-req-why">아직 사용하지 않음${r.expiresAt ? ` · ${fmtDate(r.expiresAt)} 만료` : ''}</span>
        </div>`).join('')}
      </div>`
    : '';

  const rows = members.map((m, i) => `
    <div class="ti-member">
      <div class="ti-m-head">
        <span class="mc-no">${i + 1}</span>
        <b>${m.name ? esc(m.name) : '<span class="muted">이름 미입력</span>'}</b>
        ${m.jobTitle ? `<span class="ti-role">${esc(m.jobTitle)}</span>` : ''}
        <span class="mc-badge ${m.insured === 'unknown' ? 'none' : m.insured === 'yes' ? 'on' : 'off'}">4대보험 ${INSURED_KO[m.insured]}</span>
      </div>
      <dl class="kv ti-m-kv">
        <dt>이메일</dt><dd>${m.email ? esc(m.email) : '<span class="muted">미입력</span>'}</dd>
        <dt>전화번호</dt><dd>${m.phone ? esc(phoneWithFlag(m)) : '<span class="muted">미입력</span>'}</dd>
        ${m.contact && !m.email && !m.phone
          ? `<dt>이전 연락처</dt><dd>${esc(m.contact)} <span class="muted">· 분리 입력 전</span></dd>` : ''}
        ${m.insured === 'no'
          ? `<dt>미가입 사유</dt><dd>${m.insuredReason
              ? esc(m.insuredReason).replace(/\n/g, '<br>')
              : '<span class="warn-txt">미입력</span>'}</dd>` : ''}
        <dt>금전 수혜</dt><dd>${benefitsText(m)}</dd>
        <dt>업무 범위</dt><dd>${m.workScope ? esc(m.workScope).replace(/\n/g, '<br>') : '<span class="muted">미입력</span>'}</dd>
      </dl>
    </div>`).join('');

  $('#tiBody').innerHTML = head + lockBox + warn + reqBox +
    (members.length ? `<div class="ti-members">${rows}</div>`
      : '<div class="empty">이 팀은 아직 팀원 명단을 등록하지 않았습니다.</div>');

  $('#tiBody').querySelectorAll('[data-lock]').forEach((b) =>
    b.addEventListener('click', () => toggleRosterLock(team.id, b.dataset.lock === '1')));
  $('#tiBody').querySelectorAll('[data-decide]').forEach((b) =>
    b.addEventListener('click', () =>
      decideRequest(b.dataset.decide, b.dataset.approve === '1', () => openTeamInfo(tiTeamId))));
}

// ===== 사업비 편성내역 관리 (읽기 전용) =====
// 팀이 마이페이지에서 적은 표를 그대로 본다. 구성비·소계·합계·한도점검은
// 저장된 값이 아니라 /assets/budget.js 로 여기서 다시 계산한 것이다 (팀 화면과 같은 식).
let tiTab = 'roster';
let tiBudgetLoaded = false;

const TI_TABS = ['roster', 'budget', 'plan'];
function goTiTab(name) {
  tiTab = TI_TABS.includes(name) ? name : 'roster';
  $$('#tiTabs .ti-tab').forEach((b) => b.classList.toggle('active', b.dataset.ti === tiTab));
  $('#tiBody').hidden = tiTab !== 'roster';
  $('#tiBudget').hidden = tiTab !== 'budget';
  $('#tiPlan').hidden = tiTab !== 'plan';
  // 계획서 표는 명단보다 훨씬 넓다 — 그 탭에서만 모달을 넓힌다
  $('#teamInfoModal').querySelector('.modal').classList.toggle('bd-open', tiTab === 'budget');
  // 변경신청서는 A4 문서라 그만한 폭이 필요하다 (계획서 표만큼 넓지는 않다)
  $('#teamInfoModal').querySelector('.modal').classList.toggle('pl-open', tiTab === 'plan');
  if (tiTab === 'budget' && !tiBudgetLoaded) loadTeamBudget(tiTeamId);
  if (tiTab === 'plan' && !tiPlanLoaded) loadTeamPlan(tiTeamId);
}

async function loadTeamBudget(teamId) {
  const box = $('#tiBudget');
  if (!box || !window.BudgetSheet) return;
  box.innerHTML = '<div class="empty">불러오는 중…</div>';
  try {
    const d = await api(`/api/admin/teams/${encodeURIComponent(teamId)}/budget`);
    tiBudgetLoaded = true;
    renderTeamBudget(d);
  } catch (e) {
    box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// 계획서 확정(잠금) + 이 계획서에 걸린 수정 권한 요청.
// 명단 잠금(ti-lock)과 같은 모양으로 둔다 — 사무국이 두 가지를 같은 방식으로 다룬다.
function budgetLockHtml(team, requests) {
  const locked = !!team.budgetLocked;
  const reqs = (requests || []).filter((r) => r.kind === 'budget');
  const pending = reqs.filter((r) => r.status === 'pending');
  const approved = reqs.filter((r) => r.status === 'approved');

  const lockBox = `<div class="ti-lock ${locked ? 'on' : 'off'}">
      <div class="ti-lock-txt">
        <b>${locked ? '계획서 확정됨 · 수정 잠김' : '계획서 미확정 · 팀이 자유롭게 수정 중'}</b>
        <span>${locked
          ? '팀은 고칠 때마다 사무국 승인을 받아야 하고, 한 번 저장하면 다시 잠깁니다.'
          : '지금은 팀이 승인 없이 계획서를 고칠 수 있습니다. 내용이 확정됐으면 잠가주세요.'}</span>
      </div>
      <button class="btn ${locked ? 'ghost' : 'primary'} sm" data-bdlock="${locked ? '0' : '1'}">
        ${locked ? '잠금 해제' : '계획서 확정 · 잠금'}</button>
    </div>`;

  const reqBox = (pending.length || approved.length)
    ? `<div class="ti-reqs">
        ${pending.map((r) => `<div class="ti-req wait">
          <b>계획서 수정 권한 요청</b>
          <span class="ti-req-why">${esc(r.reason)}</span>
          <span class="ti-req-act">
            <button class="btn primary sm" data-decide="${esc(r.id)}" data-approve="1">승인</button>
            <button class="btn ghost sm danger" data-decide="${esc(r.id)}" data-approve="0">반려</button>
          </span></div>`).join('')}
        ${approved.map((r) => `<div class="ti-req ok">
          <b>수정 권한 승인됨</b>
          <span class="ti-req-why">아직 사용하지 않음${r.expiresAt ? ` · ${fmtDate(r.expiresAt)} 만료` : ''}</span>
        </div>`).join('')}
      </div>`
    : '';

  return lockBox + reqBox;
}

// opt.box : 그릴 곳 (기본은 팀 정보 창) · opt.bare : 잠금 상자 · 엑셀 버튼 없이 표만 (사업비 관리 검토 창)
function renderTeamBudget(d, opt = {}) {
  const B = window.BudgetSheet;
  const box = opt.box || $('#tiBudget');
  const calc = d.calc;
  const b = d.budget;
  const won = (n) => B.won(n);
  const pct = (v) => B.pct(v);
  // 잠금은 계획서를 아직 안 쓴 팀에게도 걸 수 있어야 한다 — 내용보다 먼저 그린다
  const lock = opt.bare ? '' : budgetLockHtml(d.team, d.requests);
  const bindLock = () => {
    box.querySelectorAll('[data-bdlock]').forEach((el) =>
      el.addEventListener('click', () => toggleBudgetLock(d.team.id, el.dataset.bdlock === '1')));
    box.querySelectorAll('[data-decide]').forEach((el) =>
      el.addEventListener('click', () =>
        decideRequest(el.dataset.decide, el.dataset.approve === '1', () => openTeamInfo(tiTeamId, 'budget'))));
  };

  if (!d.ready) {
    box.innerHTML = '<div class="empty">사업비 계획서 테이블이 아직 없습니다. supabase/schema-budget.sql 을 적용해주세요.</div>';
    return;
  }
  if (!d.updatedAt) {
    box.innerHTML = lock + '<div class="empty">이 팀은 아직 사업비 계획서를 작성하지 않았습니다.</div>';
    return bindLock();
  }

  const meta = `<div class="bd-ro-head">
      <dl class="kv ti-kv">
        <dt>책임자(팀 리더)</dt><dd>${b.leader ? esc(b.leader) : '<span class="muted">미입력</span>'}</dd>
        <dt>작성일</dt><dd>${b.writtenAt ? esc(b.writtenAt) : '<span class="muted">미입력</span>'}</dd>
        <dt>총사업비</dt><dd><b>${won(calc.total)}원</b></dd>
        <dt>최종 수정</dt><dd>${fmtDate(d.updatedAt)}</dd>
      </dl>
      ${opt.bare ? '' : `<a class="btn ghost sm icon-btn" href="/api/admin/teams/${encodeURIComponent(d.team.id)}/budget.xlsx"
         data-tip="팀이 적은 내용을 원본 엑셀 서식에 채워 내려받습니다">
        ${ICONS.file || ''}<span>엑셀 내려받기</span></a>`}
    </div>`;

  const sum = `<table class="bd-table bd-sum bd-ro">
      <colgroup><col style="width:18%" /><col style="width:14%" /><col /><col style="width:20%" /></colgroup>
      <thead><tr><th colspan="2">구분</th><th>금액(원)</th><th>구성비(%)</th></tr></thead>
      <tbody>
        <tr><th colspan="2" class="bd-rowhead">정부출연금</th>
          <td class="num">${won(calc.gov)}</td><td>${pct(calc.share.gov)}</td></tr>
        <tr><th rowspan="3" class="bd-rowhead">기업부담금</th><th class="bd-subhead">현물</th>
          <td class="num">${won(calc.inkind)}</td><td>${pct(calc.share.inkind)}</td></tr>
        <tr><th class="bd-subhead">현금</th>
          <td class="num">${won(calc.cash)}</td><td>${pct(calc.share.cash)}</td></tr>
        <tr class="bd-sub"><th class="bd-subhead">소계</th>
          <td class="num">${won(calc.burden)}</td><td>${pct(calc.share.burden)}</td></tr>
        <tr class="bd-total"><th colspan="2" class="bd-rowhead">합 계</th>
          <td class="num">${won(calc.total)}</td><td>${pct(calc.share.total)}</td></tr>
      </tbody></table>`;

  // '목' 칸 병합 — 팀 화면과 같은 모양으로 본다. 세목마다 항목 줄 수가 다르므로
  // 그 세목이 차지하는 줄 수를 먼저 세고, '목' 칸은 그 합만큼 세로로 합친다.
  const count = {};
  for (const r of B.ROWS) count[r.key] = Math.max(calc.rows[r.key].items.length, 1);
  const groupSpan = {};
  for (const r of B.ROWS) groupSpan[r.group] = (groupSpan[r.group] || 0) + count[r.key];

  // 정부출연금 비율 칸 — 인건비는 세목 셋을 합쳐 한 칸으로 본다(팀 화면·엑셀과 같게).
  // firstOfGroup 인 줄에만 목 전체를 세로로 합친 칸을 놓고, 나머지 줄에서는 아예 뺀다.
  const shareCell = (r, firstOfGroup, isFirstItem, span) => {
    if (B.isGroupShare(r.group)) {
      return firstOfGroup && isFirstItem
        ? `<td rowspan="${groupSpan[r.group]}">${pct(calc.groupShare[r.group])}</td>`
        : '';
    }
    return isFirstItem ? `<td rowspan="${span}">${pct(calc.rows[r.key].govShare)}</td>` : '';
  };

  const detailRows = B.ROWS.map((r, ri) => {
    const v = calc.rows[r.key];
    const prev = B.ROWS[ri - 1];
    const firstOfGroup = !prev || prev.group !== r.group;
    const item = r.tip
      ? `<span class="bd-tip" data-tip="${esc(r.tip)}">${esc(r.item)}</span>`
      : esc(r.item);
    const note = v.note ? esc(v.note).replace(/\n/g, '<br>') : '<span class="muted">—</span>';
    // 한 줄도 적지 않은 세목은 "미입력" 한 줄로 자리를 지킨다
    if (!v.items.length) {
      return `<tr>
        ${firstOfGroup ? `<th class="bd-rowhead" rowspan="${groupSpan[r.group]}">${esc(r.group)}</th>` : ''}
        <th class="bd-subhead">${item}</th>
        <td class="bd-basis-cell" colspan="5"><span class="muted">미입력</span></td>
        <td class="num">0</td><td class="num">0</td><td class="num">0</td><td class="num">0</td>
        ${shareCell(r, firstOfGroup, true, 1)}
        <td class="bd-basis-cell">${note}</td></tr>`;
    }
    return v.items.map((it, i) => `<tr>
      ${firstOfGroup && i === 0
        ? `<th class="bd-rowhead" rowspan="${groupSpan[r.group]}">${esc(r.group)}</th>` : ''}
      ${i === 0 ? `<th class="bd-subhead" rowspan="${v.items.length}">${item}</th>` : ''}
      <td class="bd-basis-cell">${it.name ? esc(it.name) : '<span class="muted">항목명 미입력</span>'}</td>
      <td>${it.role ? esc(it.role) : '<span class="muted">—</span>'}</td>
      <td class="num">${B.priceText(it.price)}</td>
      <td>${B.qtyText(it.qty)}${esc(it.qtyUnit)}</td>
      <td>${B.qtyText(it.rate)}${esc(it.rateUnit)}</td>
      <td class="num${it.gov < 0 ? ' bad' : ''}">${won(it.gov)}</td>
      <td class="num">${won(it.inkind)}</td><td class="num">${won(it.cash)}</td>
      <td class="num"><b>${won(it.sum)}</b></td>
      ${shareCell(r, firstOfGroup, i === 0, v.items.length)}
      ${i === 0
        ? `<td class="bd-basis-cell" rowspan="${v.items.length}">${note}</td>` : ''}
    </tr>`).join('');
  }).join('');
  // 칸 폭은 팀 화면과 같게 못박는다 (table-layout: fixed — 열이 열셋이라 눌리기 쉽다)
  const cols = [70, 104, 148, 80, 122, 130, 130, 122, 106, 106, 122, 76, 148];
  const detail = `<div class="bd-scroll"><table class="bd-table bd-detail bd-ro">
      <colgroup>${cols.map((w) => `<col style="width:${w}px" />`).join('')}</colgroup>
      <thead>
        <tr><th rowspan="2">목</th><th rowspan="2">세목</th>
          <th colspan="5">산출근거(항목별 내역)</th>
          <th rowspan="2">정부출연금</th><th colspan="2">기업부담금</th>
          <th rowspan="2">소계</th><th rowspan="2">정부출연금<br /><small>비율(%)</small></th>
          <th rowspan="2">비고</th></tr>
        <tr><th class="bd-sub2 bd-icol-name">항목명 <small>· 성명</small></th>
          <th class="bd-sub2 bd-icol-role">직책</th>
          <th class="bd-sub2 bd-icol-price">단가 <small>· 월 급여</small></th>
          <th class="bd-sub2 bd-icol-qty">수량 <small>· 개월</small></th>
          <th class="bd-sub2 bd-icol-qty">산정단위 <small>· 참여율</small></th>
          <th class="bd-sub2">현물</th><th class="bd-sub2">현금</th></tr>
      </thead>
      <tbody>${detailRows}</tbody>
      <tfoot><tr class="bd-total">
        <th colspan="7" class="bd-rowhead">합 계</th>
        <td class="num">${won(calc.totals.gov)}</td><td class="num">${won(calc.totals.inkind)}</td>
        <td class="num">${won(calc.totals.cash)}</td><td class="num">${won(calc.totals.sum)}</td>
        <td>${pct(calc.share.total)}</td><td></td>
      </tr></tfoot></table></div>`;

  const checks = `<table class="bd-table bd-check bd-ro">
      <colgroup><col /><col style="width:16%" /><col style="width:16%" /><col style="width:16%" /></colgroup>
      <thead><tr><th>점검 항목</th><th>계산값</th><th>기준</th><th>결과</th></tr></thead>
      <tbody>${calc.checks.map((c) => `<tr>
        <th class="bd-rowhead left">${esc(c.label)}</th>
        <td${c.unit === 'won' ? ' class="num"' : ''}>${c.unit === 'won' ? `${won(c.value)}원` : pct(c.value)}</td>
        <td class="bd-basis-cell">${esc(c.basis)}</td>
        <td><span class="bd-verdict ${c.verdict}">${c.verdictKo}</span></td>
      </tr>`).join('')}</tbody></table>`;

  // 기준을 벗어난 항목은 표를 다 읽지 않아도 보이게 위로 끌어올린다
  const bad = calc.checks.filter((c) => c.verdict === 'over' || c.verdict === 'under');
  const warn = bad.length
    ? `<div class="ti-warn">편성 한도 기준을 벗어난 항목이 ${bad.length}건 있습니다 —
       ${bad.map((c) => `<b>${esc(c.label)}</b> ${c.unit === 'won' ? `${won(c.value)}원` : pct(c.value)} (${esc(c.basis)})`).join(' · ')}</div>`
    : '';
  // 총괄표는 세부내역에서 자동 합산되므로 두 표가 어긋날 일은 없다.
  // 남은 어긋남은 항목의 기업부담금이 소계보다 커서 정부출연금이 음수가 된 경우뿐이다.
  const mismatch = calc.valid
    ? ''
    : `<div class="ti-warn">기업부담금이 소계보다 큰 항목이 있습니다 —
       ${calc.over.map((x) => `<b>${esc(x.label)}</b>${x.name ? ` ${esc(x.name)}` : ''} ${won(x.diff)}원 초과`).join(' · ')}</div>`;

  box.innerHTML = lock + meta + warn + mismatch +
    `<section class="bd-sec"><h3>1. 사업비 총괄표 <small>(2번에서 자동 합산)</small></h3>${sum}</section>` +
    `<section class="bd-sec"><h3>2. 사업비 세부 편성내역 <small>(단위: 원)</small></h3>${detail}</section>` +
    `<section class="bd-sec"><h3>3. 비목별 편성 한도 자동점검 <small>(가이드 기준)</small></h3>${checks}</section>`;
  bindLock();
}

// 편성 한도를 넘긴 채 '사무국 승인 받음'을 체크하고 낸 신청 — 검토할 때 놓치지 않게 표시한다
function limitOvChip(c) {
  return c && c.limitOverride
    ? '<span class="limit-ov" data-tip="편성 한도 자동점검을 벗어난 채, 팀이 한도 초과 승인을 확인하고 제출했습니다">한도 초과 승인 제출</span>'
    : '';
}

async function toggleLimitExempt(teamId, exempt) {
  const t = teamById(teamId) || { name: teamId };
  const ok = await UI.confirm({
    title: exempt ? '편성 한도 초과 승인' : '한도 초과 승인 취소',
    message: exempt
      ? `${esc(t.name)} 팀은 편성 한도 자동점검에서 벗어난 항목(초과 · 미달)이 있어도, 팀이 확인 체크를 하면 사업(협약)변경신청을 최종 제출할 수 있게 됩니다. 그렇게 낸 신청은 검토 화면에 <b>한도 초과 승인 제출</b>로 표시됩니다.`
      : `${esc(t.name)} 팀은 다시 한도 안으로 고쳐야 최종 제출할 수 있습니다. 이미 낸 신청에는 영향이 없습니다.`,
    confirmText: exempt ? '승인' : '승인 취소',
    icon: ICONS.alert,
  });
  if (!ok) return;
  try {
    await api(`/api/admin/teams/${encodeURIComponent(teamId)}/limit-exempt`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ exempt }),
    });
    toast(exempt ? '한도 초과를 승인했습니다' : '한도 초과 승인을 취소했습니다', 'good');
    await loadTeams();
    loadBudgetMgmt();
  } catch (e) {
    toast(e.message || '처리하지 못했습니다', 'bad');
  }
}

async function toggleBudgetLock(teamId, locked) {
  const t = teamById(teamId) || { name: teamId };
  const ok = await UI.confirm({
    title: locked ? '사업비 계획서 확정 · 잠금' : '계획서 잠금 해제',
    message: locked
      ? `${esc(t.name)} 팀의 사업계획서 · 사업비 편성내역을 확정합니다. 이후로는 팀이 <b>사업(협약)변경신청</b>을 써서 최종 제출해야 바뀌고, 사무국이 승인할 때 반영됩니다.`
      : `${esc(t.name)} 팀이 승인 없이 사업계획서 · 편성내역을 바로 고칠 수 있게 됩니다. 계속할까요?`,
    confirmText: locked ? '확정하고 잠그기' : '잠금 해제',
    icon: ICONS.lock,
  });
  if (!ok) return;
  try {
    await api(`/api/admin/teams/${encodeURIComponent(teamId)}/budget-lock`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locked }),
    });
    toast(locked ? '계획서를 잠갔습니다' : '잠금을 해제했습니다', 'good');
    // 잠금 상태는 teams 목록에서 온다 — 새로 받아야 다시 열었을 때 어긋나지 않는다
    await loadTeams();
    if ($('#panel-budgetmgmt').classList.contains('active')) loadBudgetMgmt();
    else openTeamInfo(teamId, 'budget');
  } catch (e) {
    toast(e.message || '변경하지 못했습니다', 'bad');
  }
}

$$('#tiTabs .ti-tab').forEach((b) => b.addEventListener('click', () => goTiTab(b.dataset.ti)));

async function toggleRosterLock(teamId, locked) {
  const t = teamById(teamId) || { name: teamId };
  const ok = await UI.confirm({
    title: locked ? '명단 확정 · 잠금' : '명단 잠금 해제',
    message: locked
      ? `${esc(t.name)} 팀의 명단을 확정합니다. 이후 팀은 추가·수정·삭제 때마다 사무국 승인을 받아야 합니다.`
      : `${esc(t.name)} 팀이 승인 없이 명단을 고칠 수 있게 됩니다. 계속할까요?`,
    confirmText: locked ? '확정하고 잠그기' : '잠금 해제',
    icon: ICONS.lock,
  });
  if (!ok) return;
  try {
    await api(`/api/admin/teams/${encodeURIComponent(teamId)}/roster-lock`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locked }),
    });
    toast(locked ? '명단을 잠갔습니다' : '잠금을 해제했습니다', 'good');
    openTeamInfo(teamId);
    loadTeams();
  } catch (e) {
    toast(e.message || '변경하지 못했습니다', 'bad');
  }
}

// ===== 팀원 변경 권한 요청 — 승인 · 반려 =====
// 승인하면 그 팀의 해당 작업 1건만 열린다(1회용). 반려는 팀이 볼 사유를 반드시 남긴다.
async function decideRequest(id, approve, after) {
  let note = '';
  if (approve) {
    const ok = await UI.confirm({
      title: '요청 승인',
      message: '이 팀에 해당 작업 <b>1건</b>의 권한을 엽니다. 팀이 한 번 반영하면 자동으로 다시 잠깁니다.',
      confirmText: '승인',
      icon: ICONS.checkCircle,
    });
    if (!ok) return;
  } else {
    note = await UI.reason({
      title: '요청 반려',
      message: '팀이 그대로 보게 되는 사유입니다. 무엇이 부족한지 적어주세요.',
      label: '반려 사유',
      placeholder: '예: 퇴사 확인이 필요합니다. 퇴사일과 후임 여부를 함께 알려주세요.',
      confirmText: '반려',
      danger: true,
      icon: ICONS.alert,
    });
    if (note == null) return;
  }
  try {
    await api(`/api/admin/member-requests/${encodeURIComponent(id)}/decide`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approve, note }),
    });
    toast(approve ? '승인했습니다' : '반려했습니다', 'good');
    loadMemberRequests();
    loadNoti();
    if (after) after();
  } catch (e) {
    toast(e.message || '처리하지 못했습니다', 'bad');
  }
}

async function refreshRequestDot() {
  try {
    const d = await api('/api/admin/member-requests');
    return d;
  } catch { return { requests: [], count: 0 }; }
}

// 팀 관리 화면 맨 위 — 승인을 기다리는 요청이 있으면 여기서 바로 처리한다
async function loadMemberRequests() {
  const box = $('#memberRequests');
  if (!box) return;
  const d = await refreshRequestDot();
  const pending = (d.requests || []).filter((r) => r.status === 'pending');
  const dot = $('#teamDot');
  if (dot && pending.length) dot.classList.remove('hidden');
  if (!pending.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }

  box.innerHTML = `
    <div class="mr-head">
      <span class="mr-ic">${ICONS.lock || ''}</span>
      <b>변경 권한 요청</b>
      <span class="mr-count">${pending.length}건 승인 대기</span>
    </div>
    <ul class="mr-list">${pending.map((r) => `
      <li>
        <div class="mr-what">
          <b>${esc(r.teamName)}</b> 팀 ·
          <span class="mr-kind ${r.kind}">${REQ_KIND_FULL[r.kind] || '변경'}</span>
          ${r.kind !== 'budget' && r.memberName ? `<span class="mr-who">${esc(r.memberName)}</span>` : ''}
          <span class="mr-at">${fmtDate(r.createdAt)}</span>
        </div>
        <p class="mr-why">${esc(r.reason)}</p>
        <div class="mr-act">
          <button class="btn ghost sm" data-mropen="${esc(r.teamId)}" data-mrtab="${r.kind === 'budget' ? 'budget' : 'roster'}">
            ${r.kind === 'budget' ? '계획서 보기' : '팀 정보 보기'}</button>
          <button class="btn primary sm" data-decide="${esc(r.id)}" data-approve="1">승인</button>
          <button class="btn ghost sm danger" data-decide="${esc(r.id)}" data-approve="0">반려</button>
        </div>
      </li>`).join('')}</ul>`;
  box.classList.remove('hidden');
  // 요청 종류에 맞는 탭으로 바로 데려간다 — 계획서 요청인데 명단이 열리면 다시 눌러야 한다
  box.querySelectorAll('[data-mropen]').forEach((b) =>
    b.addEventListener('click', () => openTeamInfo(b.dataset.mropen, b.dataset.mrtab)));
  box.querySelectorAll('[data-decide]').forEach((b) =>
    b.addEventListener('click', () => decideRequest(b.dataset.decide, b.dataset.approve === '1')));
}
$('#tiClose').addEventListener('click', () => $('#teamInfoModal').classList.remove('show'));
$('#teamInfoModal').addEventListener('mousedown', (e) => {
  if (e.target === $('#teamInfoModal')) $('#teamInfoModal').classList.remove('show');
});

// ===== 사업계획 변경신청 검토 =====
// 팀이 마이페이지에서 제출한 신청서를 그대로 보고, 승인하거나 보완을 요청한다.
// 서식·구분 이름의 정본은 /assets/plan-change.js 다 (팀 화면과 같은 파일).
let tiPlanLoaded = false;
const pc = () => window.PlanChange;
const planAmtText = (n) =>
  Number(n) > 0 && window.WonText
    ? `일금 ${WonText.won(n)}(금${WonText.koWon(n)})`
    : '<span class="muted">미입력</span>';

async function loadTeamPlan(teamId) {
  const box = $('#tiPlan');
  if (!box || !pc()) return;
  box.innerHTML = '<div class="empty">불러오는 중…</div>';
  try {
    const d = await api(`/api/admin/teams/${encodeURIComponent(teamId)}/plan-change`);
    tiPlanLoaded = true;
    renderTeamPlan(d);
  } catch (e) {
    box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// 신청서 한 건을 원본 서식 그대로 펼친다 — 팀이 보는 문서와 같은 종이다.
// (렌더는 /assets/plan-change.js 의 docHtml 하나로 모았다)
function planSheetHtml(cur, team) {
  return pc().docHtml(cur, {
    readonly: true,
    // 승인 전 변경 내용은 파란색으로 뜬다 — 사무국도 팀과 같은 종이를 본다
    status: (cur && cur.status) || '',
    teamName: (team && team.name) || '',
    year: (team && team.year) || new Date().getFullYear(),
  });
}

function renderTeamPlan(d) {
  const box = $('#tiPlan');
  const P = pc();
  if (!d.ready) {
    box.innerHTML = '<div class="empty">사업(협약)변경신청 테이블이 아직 없습니다. supabase/schema-plan-change.sql 을 적용해주세요.</div>';
    return;
  }
  const cur = d.current;
  if (!cur) {
    box.innerHTML = '<div class="empty">이 팀은 아직 사업(협약)변경신청서를 작성하지 않았습니다.</div>';
    return;
  }

  const st = cur.status;
  const head = `<div class="ti-lock ${st === 'submitted' ? 'off' : 'on'}">
      <div class="ti-lock-txt">
        <b>${esc(P.STATUS_KO[st] || st)}${
          st === 'submitted' ? ` · ${fmtDate(cur.submittedAt)} 제출` : ''
        }${limitOvChip(cur)}</b>
        <span>${
          st === 'submitted'
            ? '검토를 기다리고 있습니다. 승인하거나, 무엇을 고쳐야 하는지 적어 보완을 요청하세요.'
            : st === 'approved'
              ? `${fmtDate(cur.decidedAt)} 승인 · ${esc(cur.decidedBy || '')}`
              : st === 'needs_fix'
                ? `${fmtDate(cur.decidedAt)} 보완 요청 · 팀이 고쳐서 다시 제출하면 여기에 뜹니다.`
                : '팀이 아직 작성 중입니다. 제출해야 접수됩니다.'
        }</span>
        ${cur.decisionNote ? `<span class="pl-note">사무국 메모: ${esc(cur.decisionNote)}</span>` : ''}
      </div>
      ${
        st === 'submitted'
          ? `<span class="ti-req-act">
              <button class="btn primary sm" data-plan="${esc(cur.id)}" data-approve="1">승인</button>
              <button class="btn ghost sm danger" data-plan="${esc(cur.id)}" data-approve="0">보완 요청</button>
            </span>`
          : ''
      }
    </div>`;

  const hist = (d.history || []).length
    ? `<div class="pl-hist"><h4>지난 신청 이력 (${d.history.length}건)</h4>
        ${d.history.map((h) => `<details class="pl-hist-item">
          <summary><span class="pc-hs ${h.status}">${esc(P.STATUS_KO[h.status] || h.status)}</span>
            ${esc(P.chosen(h).map((p) => p.name).join(' · ') || '내용 없음')}
            <i>${esc(fmtDate(h.submittedAt || h.updatedAt))}</i></summary>
          ${planSheetHtml(h, d.team)}</details>`).join('')}
      </div>`
    : '';

  box.innerHTML = head + `<div class="pc-paper">${planSheetHtml(cur, d.team)}</div>` + hist;
  box.querySelectorAll('[data-plan]').forEach((b) =>
    b.addEventListener('click', () =>
      decidePlan(b.dataset.plan, b.dataset.approve === '1', () => openTeamInfo(tiTeamId, 'plan'))));
}

async function decidePlan(id, approve, after) {
  let note = '';
  if (approve) {
    const ok = await UI.confirm({
      title: '최종 승인',
      message: '이 변경 묶음을 <b>최종 승인</b>합니다. 팀이 고친 사업계획서 · 사업비 편성내역이 공식본으로 반영되고, 바꾸기 전 내용은 이력으로 남습니다.',
      confirmText: '최종 승인',
      icon: ICONS.checkCircle,
    });
    if (!ok) return;
    // 승인에도 메모를 남길 수 있게 두되, 없으면 그냥 승인한다
  } else {
    note = await UI.reason({
      title: '보완 요청',
      message: '팀이 그대로 보게 되는 사유입니다. 무엇을 고쳐야 하는지 적어주세요.',
      label: '보완 사유',
      placeholder: '예: 사업비 변경 후 금액이 편성내역 탭과 다릅니다. 두 곳을 맞춰 다시 제출해주세요.',
      confirmText: '보완 요청',
      minLength: 5,
      danger: true,
      icon: ICONS.alert,
    });
    if (note == null) return;
  }
  try {
    await api(`/api/admin/plan-changes/${encodeURIComponent(id)}/decide`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ approve, note }),
    });
    toast(approve ? '승인했습니다' : '보완을 요청했습니다', 'good');
    tiPlanLoaded = false;
    loadPlanReviews();
    loadNoti();
    if ($('#panel-budgetmgmt').classList.contains('active')) loadBudgetMgmt();
    if (after) after();
  } catch (e) {
    toast(e.message || '처리하지 못했습니다', 'bad');
  }
}

async function refreshPlanDot() {
  try { return await api('/api/admin/plan-changes'); }
  catch { return { changes: [], count: 0 }; }
}

// [팀 관리] 맨 위 — 검토를 기다리는 변경신청을 여기서 바로 열어본다
async function loadPlanReviews() {
  const box = $('#planReviews');
  if (!box || !pc()) return;
  const d = await refreshPlanDot();
  const wait = (d.changes || []).filter((c) => c.status === 'submitted');
  const dot = $('#teamDot');
  if (dot && wait.length) dot.classList.remove('hidden');
  if (!wait.length) { box.classList.add('hidden'); box.innerHTML = ''; return; }

  box.innerHTML = `
    <div class="mr-head">
      <span class="mr-ic">${ICONS.edit || ''}</span>
      <b>사업(협약)변경신청</b>
      <span class="mr-count">${wait.length}건 검토 대기</span>
    </div>
    <ul class="mr-list">${wait.map((c) => `
      <li>
        <div class="mr-what">
          <b>${esc(c.teamName)}</b> 팀 ·
          <span class="mr-kind budget">사업(협약) 변경</span>
          <span class="mr-who">${esc(pc().chosen(c).map((p) => p.name).join(' · ') || '내용 없음')}</span>
          ${limitOvChip(c)}
          <span class="mr-at">${fmtDate(c.submittedAt)}</span>
        </div>
        <p class="mr-why">협약금액 ${esc(
          c.pact && c.pact.amount && window.WonText
            ? `일금 ${WonText.won(c.pact.amount)}(금${WonText.koWon(c.pact.amount)})` : '미입력',
        )} · 신청인 ${esc(c.applicant || '—')}</p>
        <div class="mr-act">
          <button class="btn ghost sm" data-plopen="${esc(c.teamId)}">신청서 보기</button>
          <button class="btn primary sm" data-plan="${esc(c.id)}" data-approve="1">승인</button>
          <button class="btn ghost sm danger" data-plan="${esc(c.id)}" data-approve="0">보완 요청</button>
        </div>
      </li>`).join('')}</ul>`;
  box.classList.remove('hidden');
  box.querySelectorAll('[data-plopen]').forEach((b) =>
    b.addEventListener('click', () => openTeamInfo(b.dataset.plopen, 'plan')));
  box.querySelectorAll('[data-plan]').forEach((b) =>
    b.addEventListener('click', () => decidePlan(b.dataset.plan, b.dataset.approve === '1')));
}

// ===== 사업비 관리 =====
// 팀이 변경신청서 · 사업계획서 · 편성내역을 한 번에 최종 제출하면 여기서 한 묶음으로 보고
// 최종 승인(초안 → 공식본) 또는 보완 요청을 한다. 오른쪽은 증빙 제출 기한.
const PK_STATUS = { draft: '작성 중', submitted: '검토 대기', needs_fix: '보완 요청', approved: '승인' };
let BM = { teams: [] };
// ---- 사업비 관리 안쪽 탭 (사업비 기록 · 검토 대기 · 협약 변경 공문 · 한도 초과 승인) — 처음엔 사업비 기록 ----
const BM_TABS = ['records', 'queue', 'letters', 'exempt'];
let bmTab = (() => {
  try { const v = localStorage.getItem('ktp.bmTab'); return BM_TABS.includes(v) ? v : 'records'; }
  catch { return 'records'; }
})();
function goBmTab(k) {
  if (!BM_TABS.includes(k)) k = 'records';
  bmTab = k;
  try { localStorage.setItem('ktp.bmTab', k); } catch { /* 저장 못 해도 화면은 그대로 */ }
  $$('#bmTabs [data-bm]').forEach((b) => {
    const on = b.dataset.bm === k;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  $$('#panel-budgetmgmt [data-bmview]').forEach((v) => v.classList.toggle('on', v.dataset.bmview === k));
}
// 탭 옆 숫자 — 할 일이 있는 탭만 (0이면 숨김)
function setBmTabCount(k, n) {
  const el = document.querySelector(`#bmTabs [data-bmn="${k}"]`);
  if (el) el.textContent = n ? String(n) : '';
}
$$('#bmTabs [data-bm]').forEach((b) => b.addEventListener('click', () => goBmTab(b.dataset.bm)));
goBmTab(bmTab);

async function loadBudgetMgmt() {
  // 공문 목록은 사업비 API 와 따로 — 그쪽이 실패해도 공문은 보인다
  if (window.AdminLetter) AdminLetter.load();
  // 결재 · 확정을 바꿨으면 열려 있던 패널도 바뀐 상태로 다시 그린다.
  // 목록 조회와 따로 — 목록이 실패해도 패널은 지난 상태(승인 버튼 등)로 남지 않는다
  if (PK && PK.data) {
    if (PK.kind === 'pkg') openPackage(PK.id, pkTab);
    else openOfficial(PK.id, pkTab);
  }
  try {
    const [ov, hist] = await Promise.all([api('/api/admin/budget-overview'), api('/api/admin/plan-changes?all=1')]);
    BM = { ...ov, history: hist.changes || [] };
  }
  catch (e) { $('#bmTeams').innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  paintBmPending();
  renderBmQueue();
  renderBmExempt();
  renderBmTeams();
}

// 편성 한도 초과 승인 카드 — 승인한 팀 · 지금 한도를 벗어난 팀만 보여준다 (나머지는 [모두 보기])
let bmExAll = false;
function renderBmExempt() {
  const box = $('#bmExempt');
  if (!box) return;
  const teams = (BM.teams || []).slice().sort((a, b) =>
    (b.limitExempt - a.limitExempt) || ((b.limitOver || []).length - (a.limitOver || []).length)
    || String(a.name).localeCompare(String(b.name), 'ko'));
  const hot = teams.filter((t) => t.limitExempt || (t.limitOver || []).length);
  const shown = bmExAll ? teams : hot;
  const on = teams.filter((t) => t.limitExempt).length;
  // 탭 옆 숫자는 '처리할 일'만 (검토 대기 · 공문) — 승인한 팀 수는 카드 제목 옆에만 둔다
  $('#bmExCount').textContent = on ? `${on}팀 승인` : '';
  const row = (t) => {
    const over = t.limitOver || [];
    const why = over.length
      ? over.map((c) => `${esc(c.label)} ${esc(c.value)} (기준 ${esc(c.basis)} · ${esc(c.verdict)})`).join('<br />')
      : '편성 한도 기준 안';
    return `<label class="bm-dl bm-ex cm-switch">
      <span class="bm-dl-main"><b>${esc(t.name)}</b><small>${why}</small></span>
      <span class="bm-dl-st${over.length ? ' closed' : ''}">${over.length ? `한도 벗어남 ${over.length}건` : '기준 안'}</span>
      <input type="checkbox" role="switch" data-exteam="${esc(t.id)}" ${t.limitExempt ? 'checked' : ''}
        aria-label="${esc(t.name)} 편성 한도 초과 승인" />
    </label>`;
  };
  const rest = teams.length - hot.length;
  box.innerHTML = (shown.length ? shown.map(row).join('') : '<div class="bm-empty">한도를 벗어난 팀도, 승인한 팀도 없어요.</div>')
    + (rest > 0 ? `<button type="button" class="tds-text-btn bm-ex-more" data-exall>${bmExAll ? '접기' : `기준 안인 팀 ${rest}곳도 보기`}</button>` : '');
  box.querySelectorAll('[data-exteam]').forEach((el) => el.addEventListener('change', async () => {
    const want = el.checked;
    el.checked = !want; // 확인창에서 [승인]을 누를 때만 바뀐다
    await toggleLimitExempt(el.dataset.exteam, want);
  }));
  const more = box.querySelector('[data-exall]');
  if (more) more.addEventListener('click', () => { bmExAll = !bmExAll; renderBmExempt(); });
}
function paintBmPending() {
  const n = (BM.teams || []).filter((t) => t.change && t.change.status === 'submitted').length;
  const el = $('#bmPending');
  if (!el) return;
  el.textContent = n;
  el.classList.toggle('hidden', !n);
}
const docChips = (c) => [
  `<span class="bm-chip on">사업(협약)변경신청서</span>`,
  `<span class="bm-chip${c.docChanged ? ' on' : ''}">사업계획서${c.docChanged ? '' : ' 그대로'}</span>`,
  `<span class="bm-chip${c.budgetChanged ? ' on' : ''}">편성내역${c.budgetChanged ? '' : ' 그대로'}</span>`,
].join('');
function renderBmQueue() {
  const wait = (BM.teams || []).filter((t) => t.change && t.change.status === 'submitted')
    .sort((a, b) => String(a.change.submittedAt).localeCompare(String(b.change.submittedAt)));
  $('#bmQueueCount').textContent = wait.length ? `${wait.length}건` : '';
  setBmTabCount('queue', wait.length);
  $('#bmQueue').innerHTML = wait.length ? wait.map((t) => {
    const c = t.change;
    const what = pc() ? pc().chosen(c).map((p) => p.name).join(' · ') : '';
    return `<div class="bm-item">
      <div class="bm-main">
        <div class="bm-name"><b>${esc(t.name)}</b>${limitOvChip(c)}<span class="bm-when">${fmtDate(c.submittedAt)} 제출</span></div>
        <div class="bm-what">${esc(what || '변경 구분 없음')}</div>
        <div class="bm-chips">${docChips(c)}</div>
      </div>
      <div class="bm-act">
        <button class="btn tds-tertiary sm" type="button" data-pkopen="${esc(c.id)}">세 문서 보기</button>
        <button class="btn primary sm" type="button" data-plan="${esc(c.id)}" data-approve="1">최종 승인</button>
        <button class="btn ghost sm danger" type="button" data-plan="${esc(c.id)}" data-approve="0">보완 요청</button>
      </div>
    </div>`;
  }).join('') : '<div class="bm-empty">검토를 기다리는 변경이 없어요.</div>';
  bindBmActions($('#bmQueue'));
}
// 사업비 기록 — 팀을 골라 들어가지 않고 한 표에 쌓는다.
//   변경 묶음(낼 때마다 한 줄) + 팀마다 공식본 한 줄(확정 · 확정 해제는 여기서)
let bmDbKind = '';   // '' 전체 · submitted · needs_fix · approved · base(공식본)
const BM_TEAM_HUES = ['#3182f6', '#03b26c', '#fe9800', '#8b5cf6', '#18a5a7', '#f04452', '#4e5968'];
function bmTeamHue(id) {
  const ids = (BM.teams || []).map((t) => String(t.id)).sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  const i = ids.indexOf(String(id));
  return BM_TEAM_HUES[(i < 0 ? 0 : i) % BM_TEAM_HUES.length];
}
const bmTeamLabel = (id, name) =>
  `<button type="button" class="bm-tlabel" data-bmteam="${esc(String(id))}" style="--hue:${bmTeamHue(id)}"` +
  ` data-tip="${esc(name)} 공식본 보기"><i></i>${esc(name)}</button>`;
// 문서 칩 — 누르면 오른쪽 패널에 그 문서 탭으로 바로 열린다.
//   변경 줄은 그 묶음(data-pkopen), 공식본 · 최초 등록 줄은 팀 공식본(data-bmoff)
const bmFile = (label, tab, id, on, attr = 'pkopen') => on
  ? `<button type="button" class="bm-file" data-${attr}="${esc(id)}" data-pktab="${tab}">${ICONS.file || ''}<span>${label}</span></button>`
  : '';
function bmRecords() {
  const teamName = (id) => ((BM.teams || []).find((t) => String(t.id) === String(id)) || {}).name || String(id);
  const changes = (BM.history || []).map((c) => ({
    kind: c.status, id: c.id, teamId: String(c.teamId), team: c.teamName || teamName(c.teamId),
    date: c.submittedAt || c.createdAt, who: c.applicant || '', c,
  }));
  const bases = (BM.teams || []).map((t) => ({
    kind: 'base', id: 'base-' + t.id, teamId: String(t.id), team: t.name,
    date: t.lockedAt || t.budgetAt || t.docAt || null, who: '', t,
  }));
  // 사업계획서 최초 등록 — 사무국이 채웠거나 팀이 등록한 팀만 한 줄
  const regs = (BM.teams || []).filter((t) => t.register).map((t) => ({
    kind: 'register', id: 'reg-' + t.id, teamId: String(t.id), team: t.name,
    date: t.register.registeredAt || t.register.autoFilledAt || t.docAt || null, who: '', t,
  }));
  return [...changes, ...regs, ...bases].sort((a, b) =>
    (b.date ? 1 : 0) - (a.date ? 1 : 0) || String(b.date || '').localeCompare(String(a.date || '')));
}
function renderBmTeams() {
  const q = ($('#bmDbSearch').value || '').trim().toLowerCase();
  const all = bmRecords();
  const rows = all.filter((r) =>
    (!bmDbKind || r.kind === bmDbKind)
    && (!q || r.team.toLowerCase().includes(q) || r.who.toLowerCase().includes(q)));
  $('#bmDbCount').textContent = `${rows.length}건`;
  $$('#bmDbSeg [data-k]').forEach((b) => {
    const on = b.dataset.k === bmDbKind;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
  });

  const tr = (r) => {
    if (r.kind === 'register') {
      const g = r.t.register;
      const how = g.autoFilledAt
        ? `수정사업계획서로 채움${g.sourceName ? `<small>${esc(g.sourceName)}</small>` : ''}`
        : '팀이 직접 작성';
      const by = !g.waiting && g.registeredBy && g.registeredBy !== 'team' && g.registeredBy !== 'change'
        ? '<small>사무국이 대신 등록</small>' : '';
      return `<tr class="bm-row base" data-bmoff="${esc(r.teamId)}" data-bmtab="doc" tabindex="0">
        <td>${bmTeamLabel(r.teamId, r.team)}</td>
        <td><span class="bm-kind">최초 등록</span></td>
        <td class="bm-files">${bmFile('사업계획서', 'doc', r.teamId, true, 'bmoff')}</td>
        <td class="bm-desc">${how}</td>
        <td><span class="bm-badge ${g.waiting ? 'submitted' : 'approved'}">${g.waiting ? '팀 확인 대기' : '등록 완료'}</span>${by}</td>
        <td class="bm-date">${r.date ? fmtDate(r.date) : '—'}</td>
        <td class="bm-act-cell">${g.waiting ? `<button class="btn ghost sm" type="button" data-bmreg="${esc(r.teamId)}">대신 등록</button>` : ''}</td>
      </tr>`;
    }
    if (r.kind === 'base') {
      const t = r.t;
      // 확인 대기 중인 사업계획서는 아직 공식본이 아니다 (최초 등록 줄에 따로 뜬다)
      const docOk = !!t.docAt && !(t.register && t.register.waiting);
      const files = bmFile('사업계획서', 'doc', t.id, docOk, 'bmoff') + bmFile('편성내역', 'budget', t.id, !!t.budgetAt, 'bmoff');
      return `<tr class="bm-row base" data-bmoff="${esc(t.id)}" tabindex="0">
        <td>${bmTeamLabel(t.id, t.name)}</td>
        <td><span class="bm-kind">공식본</span></td>
        <td class="bm-files">${files || '<span class="muted">아직 없음</span>'}</td>
        <td class="bm-desc">${t.total ? `총사업비 <b>${won(t.total)}</b>` : '<span class="muted">사업비 미작성</span>'}</td>
        <td><span class="bm-badge ${t.locked ? 'lock' : 'free'}">${t.locked ? '확정' : '확정 전'}</span>${t.limitExempt
          ? '<small class="limit-ov" data-tip="편성 한도를 넘겨도 팀이 확인 체크 후 최종 제출할 수 있어요">한도 초과 승인</small>' : ''}</td>
        <td class="bm-date">${r.date ? fmtDate(r.date) : '—'}</td>
        <td class="bm-act-cell"><button class="btn ghost sm" type="button" data-bmlock="${esc(t.id)}" data-lock="${t.locked ? '0' : '1'}">${t.locked ? '확정 해제' : '확정'}</button></td>
      </tr>`;
    }
    const c = r.c;
    const what = pc() ? pc().chosen(c).map((p) => p.name).join(' · ') : '';
    const files = bmFile('사업(협약)변경신청서', 'plan', c.id, true)
      + bmFile('사업계획서', 'doc', c.id, c.docChanged)
      + bmFile('편성내역', 'budget', c.id, c.budgetChanged);
    const decided = c.decidedAt ? `<small>${fmtDate(c.decidedAt)} 처리</small>` : '';
    return `<tr class="bm-row" data-pkopen="${esc(c.id)}" tabindex="0">
      <td>${bmTeamLabel(r.teamId, r.team)}</td>
      <td><span class="bm-kind">변경</span></td>
      <td class="bm-files">${files}</td>
      <td class="bm-desc">${esc(what || '변경 구분 없음')}${r.who ? `<small>신청 ${esc(r.who)}</small>` : ''}
        ${c.status === 'needs_fix' && c.decisionNote ? `<small class="bm-note">“${esc(c.decisionNote)}”</small>` : ''}</td>
      <td><span class="bm-badge ${c.status}">${PK_STATUS[c.status] || c.status}</span>${decided}</td>
      <td class="bm-date">${r.date ? fmtDate(r.date) : '—'}</td>
      <td class="bm-act-cell"><span class="bm-open" aria-hidden="true">›</span></td>
    </tr>`;
  };
  $('#bmTeams').innerHTML = rows.length ? `<table class="bm-db">
    <thead><tr><th>팀</th><th>종류</th><th>문서</th><th>내용</th><th>상태</th><th>날짜</th><th></th></tr></thead>
    <tbody>${rows.map(tr).join('')}</tbody></table>`
    : `<div class="bm-empty">${all.length ? '조건에 맞는 기록이 없어요.' : '아직 기록이 없어요.'}</div>`;

  // 팀 라벨 → 그 팀 공식본 (줄 열기로 번지지 않게)
  $$('#bmTeams [data-bmteam]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    openOfficial(b.dataset.bmteam);
  }));
  // 문서 칩 → 그 문서 탭, 줄 → 첫 탭부터
  $$('#bmTeams .bm-file').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (b.dataset.pkopen) openPackage(b.dataset.pkopen, b.dataset.pktab);
    else openOfficial(b.dataset.bmoff, b.dataset.pktab);
  }));
  $$('#bmTeams tr[data-pkopen], #bmTeams tr[data-bmoff]').forEach((row) => {
    const go = () => (row.dataset.pkopen
      ? openPackage(row.dataset.pkopen)
      : openOfficial(row.dataset.bmoff, row.dataset.bmtab));
    row.addEventListener('click', go);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target === row) go(); });
  });
  markBmRail();
  $$('#bmTeams [data-bmlock]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleBudgetLock(b.dataset.bmlock, b.dataset.lock === '1');
  }));
  $$('#bmTeams [data-bmreg]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation();
    registerForTeam(b.dataset.bmreg);
  }));
}
// 팀이 [등록 완료]를 미룰 때 — 사무국이 대신 누른다
async function registerForTeam(teamId) {
  const t = (BM.teams || []).find((x) => String(x.id) === String(teamId)) || { name: teamId };
  const ok = await UI.confirm({
    title: '사업계획서를 대신 등록할까요?',
    message: `${esc(t.name)} 팀이 아직 확인하지 않은 사업계획서를 그대로 <b>공식본</b>으로 등록합니다. ` +
      '그 뒤로는 팀이 변경신청으로만 바꿀 수 있어요.',
    confirmText: '대신 등록',
    icon: ICONS.lock,
  });
  if (!ok) return;
  try {
    await api(`/api/admin/teams/${encodeURIComponent(teamId)}/plan-doc/register`, { method: 'POST' });
    toast(`${t.name} 사업계획서를 등록했어요`, 'good');
    loadBudgetMgmt();
  } catch (e) { toast(e.message, 'bad'); }
}

// ---- 제출된 수정사업계획서로 사업계획서 채우기 ----
// 대상 팀의 최신 수정사업계획서를 차례로 받아 팀 화면과 같은 plan-doc.js 로 읽고, 읽은 글만 서버에 보낸다.
// 실패한 팀(스캔 PDF · 다른 양식)은 팀이 직접 PDF 를 올리면 된다 — 팀 화면에 그렇게 안내된다.
let AF = null;      // { category, teams }
let afBusy = false; // 도는 중에는 창을 닫지 않는다
const AF_TONE = { ready: '', waiting: 'muted', done: 'muted', skip: 'muted' };
const AF_FAIL = {
  PDF_EMPTY: '글자 없는 PDF (스캔본)', PDF_FORM: '서식 칸을 못 찾음',
  PDF_PASSWORD: '암호 걸린 PDF', PDF_BROKEN: '열 수 없는 파일',
};
async function openAutofill() {
  $('#afErr').textContent = '';
  $('#afSum').textContent = '';
  $('#afList').innerHTML = '<div class="bm-empty">불러오는 중…</div>';
  $('#afRun').disabled = true;
  $('#afRun').textContent = '채우기';
  $('#afModal').classList.add('show');
  try { AF = await api('/api/admin/plan-doc/autofill'); }
  catch (e) { $('#afList').innerHTML = `<div class="bm-empty">${esc(e.message)}</div>`; return; }
  renderAutofill();
}
function renderAutofill() {
  if (!AF.category) {
    $('#afList').innerHTML = '<div class="bm-empty">이름에 ‘수정사업계획서’가 들어간 제출 항목이 없어요.</div>';
    return;
  }
  // 채울 팀을 먼저, 나머지는 이유와 함께 아래에
  const order = { ready: 0, waiting: 1, skip: 2, done: 3 };
  const teams = [...AF.teams].sort((a, b) => order[a.state] - order[b.state] || String(a.name).localeCompare(String(b.name)));
  $('#afList').innerHTML = teams.map((t) => {
    const ready = t.state === 'ready';
    // 이름이 길어도 제출 시각은 다 보이게 — 아랫줄에 따로 둔다
    const file = t.file
      ? `<span class="af-fname" title="${esc(t.file.name)}">${esc(t.file.name)}</span><small>${fmtDate(t.file.at)} 제출</small>` : '';
    return `<label class="af-row ${AF_TONE[t.state]}${ready ? '' : ' off'}" data-afrow="${esc(String(t.id))}">
      <input type="checkbox" data-afteam="${esc(String(t.id))}" ${ready ? 'checked' : 'disabled'} />
      <span class="af-team" title="${esc(t.name)}">${esc(t.name)}</span>
      <span class="af-file">${ready ? file : esc(t.reason)}</span>
      <span class="af-res" data-afres></span>
    </label>`;
  }).join('');
  $$('#afList [data-afteam]').forEach((c) => c.addEventListener('change', paintAfRun));
  paintAfRun();
}
const afChecked = () => $$('#afList [data-afteam]:checked').map((c) => c.dataset.afteam);
function paintAfRun() {
  const n = afChecked().length;
  $('#afRun').disabled = !n || afBusy;
  $('#afRun').textContent = n ? `${n}팀 채우기` : '채우기';
  $('#afSum').textContent = `${AF.category.label} 항목에서 · 채울 수 있는 팀 ${AF.teams.filter((t) => t.state === 'ready').length}곳`;
}
// 한 팀 — PDF 받기 → 읽기 → 보내기. 결과 문장을 돌려준다 ([종류, 문장])
async function autofillOne(t) {
  const r = await fetch(`/api/admin/plan-doc/autofill/file/${encodeURIComponent(t.file.id)}`);
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    throw new Error(d.error || '파일을 받지 못했어요');
  }
  const got = await window.PlanDoc.read(await r.arrayBuffer());
  // [별첨] 표는 팀 화면의 [PDF 불러오기]와 같은 규칙으로 넣는다
  const B = window.BudgetSheet;
  const bud = got.budget && !got.budget.error && got.budget.input && B ? B.normalize(got.budget.input) : null;
  await api(`/api/admin/teams/${encodeURIComponent(t.id)}/plan-doc/autofill`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      info: got.info, sections: got.sections,
      budget: bud && !B.compute(bud).empty ? bud : null, source: t.file.name,
    }),
  });
  // 팀 화면이 빨갛게 표시할 칸 수 — 비었거나 모양이 이상한 칸 (plan-doc.js 의 checks)
  const left = window.PlanDoc.checks(got, { teamName: t.name });
  return left.length
    ? ['warn', `채움 · 확인할 곳 ${left.length}곳 (${left.slice(0, 2).map((c) => c.label).join(', ')}${left.length > 2 ? ' 등' : ''})`]
    : ['good', '채움 · 모든 칸'];
}
async function runAutofill() {
  const ids = afChecked();
  if (!ids.length) return;
  afBusy = true;
  $('#afRun').disabled = true;
  $('#afCancel').disabled = true;
  let ok = 0, bad = 0;
  for (const id of ids) {
    const t = AF.teams.find((x) => String(x.id) === id);
    const row = $(`#afList [data-afrow="${CSS.escape(id)}"]`);
    const res = row.querySelector('[data-afres]');
    row.querySelector('input').disabled = true;
    res.className = 'af-res busy';
    res.textContent = '읽는 중…';
    try {
      const [tone, text] = await autofillOne(t);
      res.className = `af-res ${tone}`;
      res.textContent = text;
      t.state = 'waiting';
      ok++;
    } catch (e) {
      res.className = 'af-res bad';
      // 한 줄에 들어가게 짧게 — 자세한 문장은 마우스를 올리면 보인다
      res.textContent = `실패 · ${AF_FAIL[e.code] || '읽지 못했어요'}`;
      res.title = e.message || '';
      bad++;
    }
  }
  afBusy = false;
  $('#afCancel').disabled = false;
  $('#afRun').textContent = '채우기';
  $('#afSum').textContent = `${ok}팀 채움${bad ? ` · ${bad}팀 실패 (팀이 직접 PDF 를 올리면 돼요)` : ''}`;
  if (ok) loadBudgetMgmt();
}
$('#afOpen').addEventListener('click', openAutofill);
$('#afRun').addEventListener('click', runAutofill);
$('#afCancel').addEventListener('click', () => { if (!afBusy) closeModal($('#afModal')); });
$('#afModal').addEventListener('click', (e) => { if (e.target.id === 'afModal' && !afBusy) closeModal($('#afModal')); });
$('#bmDbSearch').addEventListener('input', () => renderBmTeams());
$$('#bmDbSeg [data-k]').forEach((b) => b.addEventListener('click', () => { bmDbKind = b.dataset.k; renderBmTeams(); }));
function bindBmActions(root) {
  root.querySelectorAll('[data-pkopen]').forEach((b) => b.addEventListener('click', () => openPackage(b.dataset.pkopen)));
  root.querySelectorAll('[data-plan]').forEach((b) =>
    b.addEventListener('click', () => decidePlan(b.dataset.plan, b.dataset.approve === '1')));
  root.querySelectorAll('[data-bmlock]').forEach((b) =>
    b.addEventListener('click', () => toggleBudgetLock(b.dataset.bmlock, b.dataset.lock === '1')));
}
// 항목 관리 오른쪽 — 증빙 제출 기한 (항목별). [기한] 은 항목 편집, [팀별 권한] 은 권한 창을 연다.
async function renderBmDeadlines() {
  const box = $('#catDeadlines');
  if (!box) return;
  let cats = META.cats;
  if (!cats) {
    try { cats = (await api('/api/admin/categories')).categories; META.cats = cats; }
    catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
  }
  const on = cats.filter((c) => c.team_visible !== false);
  const today = todayKST();
  box.innerHTML = on.length ? on.map((c) => {
    const until = c.open_until;
    const closed = until && today > until;
    const d = until ? Math.round((new Date(until + 'T00:00:00Z') - new Date(today + 'T00:00:00Z')) / 864e5) : null;
    const state = !until ? '<span class="bm-dl-st">상시</span>'
      : closed ? '<span class="bm-dl-st closed">마감</span>'
        : `<span class="bm-dl-st open">${d === 0 ? '오늘 마감' : `D-${d}`}</span>`;
    return `<div class="bm-dl">
      <div class="bm-dl-main"><b>${esc(c.label)}</b><small>${until ? `~ ${esc(until)}` : '기한 없음'}</small></div>
      ${state}
      <div class="bm-dl-act">
        <button class="tds-text-btn" type="button" data-dlcat="${esc(c.id)}">기한</button>
        <button class="tds-text-btn" type="button" data-dlaccess="${esc(c.id)}">팀별 권한</button>
      </div>
    </div>`;
  }).join('') : '<div class="bm-empty">활성화된 항목이 없어요.</div>';
  box.querySelectorAll('[data-dlcat]').forEach((b) => b.addEventListener('click', () =>
    openDeadline(META.cats.find((x) => x.id === b.dataset.dlcat))));
  box.querySelectorAll('[data-dlaccess]').forEach((b) => b.addEventListener('click', () => openAccess(b.dataset.dlaccess)));
}

// ---- 문서 패널 (사업비 기록 표 오른쪽) ----
// 두 가지를 같은 자리에 연다.
//   변경 묶음 — 변경신청서 · 사업계획서 · 편성내역 + 최종 승인 / 보완 요청
//   팀 공식본 — 팀 이름 · 공식본 · 최초 등록 줄. 지금 공식 사업계획서 · 편성내역
let PK = null;          // 지금 열린 것 { kind: 'pkg' | 'team', id, data }
let pkTab = 'plan';
let pkSeq = 0;          // 빨리 연달아 누르면 늦게 온 응답이 덮어쓰지 않게
const PK_TABS = {
  pkg: [['plan', '사업(협약)변경신청서'], ['doc', '사업계획서'], ['budget', '사업비 편성내역']],
  team: [['doc', '사업계획서'], ['budget', '사업비 편성내역']],
};
function showBmRail() {
  $('#bmRail').hidden = false;
  $('.bm-split').classList.add('open');
}
function closeBmRail() {
  pkSeq++;
  PK = null;
  $('#bmRail').hidden = true;
  $('.bm-split').classList.remove('open', 'wide');
  setPkWide(false);
  markBmRail();
}
function setPkWide(on) {
  $('.bm-split').classList.toggle('wide', on);
  const b = $('#pkWide');
  b.setAttribute('aria-pressed', String(on));
  b.setAttribute('aria-label', on ? '표와 나란히 보기' : '전체보기');
  b.dataset.tip = on ? '표와 나란히 보기' : '전체보기';
}
// 표에서 지금 패널에 열린 줄 · 팀 라벨을 표시한다 (표를 다시 그려도 유지)
function markBmRail() {
  $$('#bmTeams tr.bm-row').forEach((r) => r.classList.toggle('on', !!PK && (
    PK.kind === 'pkg' ? r.dataset.pkopen === String(PK.id) : r.dataset.bmoff === String(PK.id))));
  $$('#bmTeams [data-bmteam]').forEach((b) =>
    b.classList.toggle('on', !!PK && PK.kind === 'team' && b.dataset.bmteam === String(PK.id)));
}
function paintPkTabs(kind, changed) {
  $('#pkTabs').innerHTML = PK_TABS[kind].map(([k, label]) => {
    const same = changed && !changed(k);
    return `<button class="ti-tab${same ? ' pk-same' : ''}" type="button" role="tab" data-pk="${k}">${label}${same ? ' <small>변경 없음</small>' : ''}</button>`;
  }).join('');
  $$('#pkTabs [data-pk]').forEach((b) => b.addEventListener('click', () => goPkTab(b.dataset.pk)));
}
async function loadIntoRail(kind, id, url, tab) {
  const seq = ++pkSeq;
  PK = { kind, id: String(id), data: null };
  showBmRail();
  markBmRail();
  $('#pkTitle').textContent = '';
  $('#pkSub').textContent = '';
  $('#pkAct').innerHTML = '';
  $('#pkTabs').innerHTML = '';
  $('#pkBody').innerHTML = '<div class="empty">불러오는 중…</div>';
  let d;
  try { d = await api(url); }
  catch (e) {
    if (seq === pkSeq) $('#pkBody').innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    return null;
  }
  if (seq !== pkSeq) return null;
  PK.data = d;
  return d;
}
async function openPackage(id, tab) {
  const d = await loadIntoRail('pkg', id, `/api/admin/plan-changes/${encodeURIComponent(id)}/package`);
  if (!d) return;
  const c = d.change;
  $('#pkTitle').textContent = `${d.team.name} · 사업비 변경`;
  $('#pkSub').textContent = `${PK_STATUS[c.status] || c.status}${c.submittedAt ? ` · ${fmtDate(c.submittedAt)} 제출` : ''}`
    + (c.limitOverride ? ' · 한도 초과 승인 제출' : '')
    + (c.decisionNote ? ` · 사무국 메모: ${c.decisionNote}` : '');
  $('#pkAct').innerHTML = c.status === 'submitted'
    ? `<button class="btn primary sm" type="button" data-plan="${esc(c.id)}" data-approve="1">최종 승인</button>
       <button class="btn ghost sm danger" type="button" data-plan="${esc(c.id)}" data-approve="0">보완 요청</button>`
    : '';
  // 결재 뒤에도 패널은 그대로 — loadBudgetMgmt 가 바뀐 상태로 다시 연다
  $('#pkAct').querySelectorAll('[data-plan]').forEach((b) => b.addEventListener('click', () =>
    decidePlan(b.dataset.plan, b.dataset.approve === '1')));
  paintPkTabs('pkg', (k) => k === 'plan' || (d[k] && d[k].changed));
  goPkTab(tab || 'plan');
}
async function openOfficial(teamId, tab) {
  const d = await loadIntoRail('team', teamId, `/api/admin/teams/${encodeURIComponent(teamId)}/official`);
  if (!d) return;
  const total = d.budget.updatedAt ? d.budget.calc.total : 0;
  $('#pkTitle').textContent = `${d.team.name} · 공식본`;
  $('#pkSub').textContent = (d.locked ? '확정' : '확정 전') + (total ? ` · 총사업비 ${won(total)}` : '')
    + (d.limitExempt ? ' · 편성 한도 초과 승인됨' : '');
  paintPkTabs('team');
  goPkTab(tab || 'doc');
}
function goPkTab(k) {
  if (!PK || !PK.data) return;
  if (!PK_TABS[PK.kind].some(([x]) => x === k)) k = PK_TABS[PK.kind][0][0];
  pkTab = k;
  $$('#pkTabs [data-pk]').forEach((b) => {
    b.classList.toggle('active', b.dataset.pk === k);
    b.setAttribute('aria-selected', String(b.dataset.pk === k));
  });
  const box = $('#pkBody');
  box.scrollTop = 0;
  const note = (txt) => `<p class="pk-note">${txt}</p>`;
  // 사업계획서 + [별첨] 사업비 편성 기준 — 팀 화면과 같은 표
  const annex = (doc) => {
    const b = doc && doc.budget;
    if (b && window.BudgetSheet) return `<div class="pdd-bud">${PlanDoc.annexHtml(BudgetSheet.compute(b))}</div>`;
    return `<div class="pdd-bud"><div class="pdd-bud-head"><h2 class="pcd-h">[별첨] 사업비 편성 기준</h2></div>
      <div class="pdd-bud-empty">저장된 [별첨]이 없어요. 팀이 PDF 를 불러오지 않았거나, PDF 에서 표를 읽지 못했어요.</div></div>`;
  };
  const docHtml = (doc) => (window.PlanDoc
    ? `<div class="pc-paper">${PlanDoc.docHtml(doc || {}, { readonly: true })}${annex(doc)}</div>`
    : '<div class="empty">사업계획서 화면을 불러오지 못했습니다.</div>');
  const budgetInto = (show, team, at) => {
    box.insertAdjacentHTML('beforeend', '<div id="pkBudget"></div>');
    renderTeamBudget({ ...show, ready: true, team, updatedAt: show.updatedAt || at }, { box: $('#pkBudget'), bare: true });
  };

  if (PK.kind === 'team') {
    const d = PK.data;
    if (!d[k].ready) {
      box.innerHTML = `<div class="empty">${k === 'doc' ? '사업계획서' : '사업비 계획서'}를 불러오지 못했습니다. 잠시 뒤 다시 열어주세요.</div>`;
      return;
    }
    if (k === 'doc') {
      const has = !!d.doc.updatedAt;
      box.innerHTML = (!has ? '<div class="empty">이 팀은 아직 사업계획서를 작성하지 않았습니다.</div>'
        : (d.doc.waiting ? note('팀이 아직 <b>등록 완료</b>를 누르지 않은 사업계획서입니다. 등록하기 전까지는 공식본이 아닙니다.') : '')
          + docHtml(d.doc.doc));
      return;
    }
    if (!d.budget.updatedAt) {
      box.innerHTML = '<div class="empty">이 팀은 아직 사업비 계획서를 작성하지 않았습니다.</div>';
      return;
    }
    box.innerHTML = '';
    budgetInto(d.budget, d.team);
    return;
  }

  const P = PK.data;
  const done = P.change.status === 'approved';
  if (k === 'plan') {
    box.innerHTML = `<div class="pc-paper">${planSheetHtml(P.change, P.team)}</div>`;
    return;
  }
  const part = P[k];
  const show = part.changed ? part.draft : part.official;
  if (k === 'doc') {
    box.innerHTML = note(part.changed
      ? (done ? '이 변경으로 반영된 사업계획서입니다.' : '팀이 고친 사업계획서입니다. 최종 승인하면 이 내용이 공식본이 됩니다.')
      : '이번 변경에서 사업계획서는 고치지 않았습니다. 지금 공식본을 보여줍니다.')
      + docHtml(show);
    return;
  }
  box.innerHTML = note(part.changed
    ? `팀이 고친 편성내역입니다.${part.official ? ` 총사업비 ${won(part.official.calc.total)} → <b>${won(part.draft.calc.total)}</b>` : ''}`
    : '이번 변경에서 편성내역은 고치지 않았습니다. 지금 공식본을 보여줍니다.');
  // 고친 초안은 저장일이 없어 신청서 날짜를 쓰지만, 손대지 않은 공식본은 실제 저장일이 없으면 미작성이다
  if (!part.changed && show && !show.updatedAt) {
    box.insertAdjacentHTML('beforeend', '<div class="empty">이 팀은 아직 사업비 계획서를 작성하지 않았습니다.</div>');
    return;
  }
  if (show) budgetInto(show, P.team, P.change.updatedAt);
}
$('#pkWide').innerHTML = ICONS.expand || '';
$('#pkClose').innerHTML = ICONS.close || '';
$('#pkWide').addEventListener('click', () => setPkWide(!$('.bm-split').classList.contains('wide')));
$('#pkClose').addEventListener('click', closeBmRail);

// ===== 팀 명단 변경 알림 — 탭 빨간불 + [팀 관리] 상단 확인표시 =====
// 확인은 [팀 관리]를 실제로 열었을 때만 처리한다(빨간불만 보고 지나치지 않게).
async function refreshTeamDot() {
  // 빨간불은 세 가지를 함께 본다: 이미 반영된 명단 변경 + 승인을 기다리는 권한 요청
  // + 검토를 기다리는 사업계획 변경신청.
  // 뒤의 둘은 "확인" 으로 꺼지지 않는다 — 처리해야 사라진다.
  const [changes, reqs, plans] = await Promise.all([
    api('/api/admin/team-changes').catch(() => ({ events: [], count: 0 })),
    refreshRequestDot(),
    refreshPlanDot(),
  ]);
  const dot = $('#teamDot');
  if (dot) dot.classList.toggle('hidden', !(changes.count || reqs.count || plans.count));
  return changes;
}
const CHANGE_KO = { add: '추가', update: '수정', delete: '삭제' };
async function loadTeamChanges() {
  const box = $('#teamChanges');
  if (!box) return;
  const d = await refreshTeamDot();
  if (!d.count) { box.classList.add('hidden'); box.innerHTML = ''; return; }

  // 팀별로 묶어 "어느 팀에서 무엇이" 한 줄씩 — 건별로 늘어놓으면 읽기 어렵다
  const byTeam = new Map();
  for (const e of d.events) {
    if (!byTeam.has(e.teamId)) byTeam.set(e.teamId, { name: e.teamName, items: [] });
    byTeam.get(e.teamId).items.push(e);
  }
  // 명단과 사업비 계획서는 같은 통로로 오지만 읽는 사람에겐 다른 일이라 갈라 적는다
  let budgetSeen = false;
  const lines = [...byTeam.entries()].map(([id, g]) => {
    const mem = g.items.filter((e) => e.kind !== 'budget' && e.kind !== 'plan');
    const bud = g.items.filter((e) => e.kind === 'budget');
    const pln = g.items.filter((e) => e.kind === 'plan');
    if (bud.length || pln.length) budgetSeen = true;
    const bits = [];
    if (mem.length) {
      const n = { add: 0, update: 0, delete: 0 };
      mem.forEach((e) => { n[e.action] = (n[e.action] || 0) + 1; });
      const sum = Object.keys(n).filter((k) => n[k]).map((k) => `${CHANGE_KO[k]} ${n[k]}건`).join(' · ');
      const who = [...new Set(mem.map((e) => e.memberName).filter(Boolean))].slice(0, 4).join(', ');
      bits.push(`팀원 <span class="tc-sum">${sum}</span>${who ? ` <span class="tc-who">${esc(who)}</span>` : ''}`);
    }
    if (bud.length)
      // 계획서는 몇 번 고쳤는지보다 "지금 얼마로 적혀 있는지"가 중요하다 — 마지막 것만 보여준다
      bits.push(`<span class="tc-sum">사업비 계획서 수정</span>`
        + `${bud[0].detail ? ` <span class="tc-who">${esc(bud[0].detail)}</span>` : ''}`);
    if (pln.length)
      // 변경신청은 위쪽 [사업계획 변경신청] 카드에서 처리한다 — 여기서는 왔다는 사실만 알린다
      bits.push(`<span class="tc-sum">사업(협약)변경신청 제출</span>`
        + `${pln[0].detail ? ` <span class="tc-who">${esc(pln[0].detail)}</span>` : ''}`);
    return `<li>
        <b>${esc(g.name)}</b> 팀에서 ${bits.join(' · ')}
        <button class="btn ghost sm" data-tcopen="${esc(id)}">팀 정보 보기</button>
      </li>`;
  }).join('');
  box.innerHTML = `
    <div class="tc-head">
      <span class="tc-ic">${ICONS.bell || ''}</span>
      <b>${budgetSeen ? '팀이 마이페이지에서 내용을 바꿨습니다' : '팀원 명단이 바뀌었습니다'}</b>
      <span class="tc-count">${byTeam.size}개 팀 · ${d.count}건</span>
      <button class="btn ghost sm" id="tcDismiss">확인</button>
    </div>
    <ul class="tc-list">${lines}</ul>`;
  box.classList.remove('hidden');
  box.querySelectorAll('[data-tcopen]').forEach((b) =>
    b.addEventListener('click', () => openTeamInfo(b.dataset.tcopen)));
  $('#tcDismiss').addEventListener('click', () => { box.classList.add('hidden'); box.innerHTML = ''; });

  // 화면에 띄웠으니 확인 처리 — 다만 아직 처리하지 않은 요청·변경신청이 있으면
  // 빨간불은 그대로 둔다 (그건 읽었다고 사라질 일이 아니다)
  try {
    await api('/api/admin/team-changes/seen', { method: 'POST' });
    loadNoti(); // 명단 변경은 이제 확인했으니 알림에서도 뺀다
    const [reqs, plans] = await Promise.all([refreshRequestDot(), refreshPlanDot()]);
    const dot = $('#teamDot');
    if (dot && !reqs.count && !plans.count) dot.classList.add('hidden');
  } catch {}
}

// 팀 추가/수정 모달
let editingTeamId = null;
function openTeamModal(team) {
  editingTeamId = team ? team.id : null;
  $('#teamModalTitle').textContent = team ? '팀 수정' : '팀 추가';
  $('#tmName').value = team ? team.name : '';
  $('#tmCountry').value = team ? (team.country || '') : '';
  // 연도 옵션: 기존 연도 + 현재연도 + 향후 2년 (새 연도 코호트 추가 가능)
  const cur = new Date().getFullYear();
  const set = new Set(META.teams.map((t) => t.year).filter(Boolean));
  [cur, cur + 1, cur + 2].forEach((y) => set.add(y));
  if (team && team.year) set.add(team.year);
  const yrs = [...set].sort((a, b) => a - b);
  $('#tmYear').innerHTML = yrs.map((y) => `<option value="${y}">${y}년</option>`).join('');
  $('#tmYear').value = String(team ? team.year : (Number(teamYearSel) || cur));
  if (window.UI) UI.refresh($('#tmYear'));
  $('#tmErr').textContent = '';
  $('#teamModal').classList.add('show');
}
$('#addTeamBtn').addEventListener('click', () => openTeamModal(null));
$('#copyAllLinks').addEventListener('click', () => {
  const list = META.teams.filter((t) => String(t.year) === String(teamYearSel));
  if (!list.length) return toast('복사할 팀이 없습니다', 'bad');
  const text = list.map((t) => `${t.name}\t${t.submitUrl}`).join('\n');
  navigator.clipboard.writeText(text);
  toast(`${teamYearSel}년 ${list.length}개 팀 링크 복사됨`, 'good');
});
$('#tmCancel').addEventListener('click', () => $('#teamModal').classList.remove('show'));
$('#tmSave').addEventListener('click', async () => {
  $('#tmErr').textContent = '';
  const body = { name: $('#tmName').value.trim(), country: $('#tmCountry').value.trim(), year: $('#tmYear').value };
  if (!body.name) return ($('#tmErr').textContent = '팀명을 입력하세요.');
  try {
    if (editingTeamId) await api('/api/admin/teams/' + editingTeamId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    else await api('/api/admin/teams', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    $('#teamModal').classList.remove('show');
    toast(editingTeamId ? '팀 수정됨' : '팀 추가됨', 'good');
    loadTeams();
  } catch (e) { $('#tmErr').textContent = e.message; }
});

// 아카이브 필터용 팀/항목 셀렉트 채우기
function fillFilters() {
  $('#arTeam').innerHTML = '<option value="">전체 팀</option>' +
    META.teams.map((t) => `<option value="${t.id}">${esc(t.name)}</option>`).join('');
  if (window.UI) UI.refresh($('#arTeam'));
  renderArCatTabs();
}

// 아카이브 항목 폴더 탭 — 고른 항목이 흰색으로 아래 카드와 이어진다 (대시보드 연도 탭과 같은 모양)
function renderArCatTabs() {
  const el = $('#arCatTabs');
  if (!el) return;
  const cur = $('#arCategory').value;
  const tabs = [{ id: '', label: '전체' }].concat(META.categories || []);
  el.innerHTML = tabs.map((c) => {
    const on = c.id === cur;
    return `<button class="year-tab${on ? ' active' : ''}" role="tab" aria-selected="${on}" data-arcat="${esc(c.id)}">${esc(c.label)}</button>`;
  }).join('');
  el.querySelectorAll('[data-arcat]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.arcat === $('#arCategory').value) return;
    $('#arCategory').value = b.dataset.arcat;
    arPage = 1;
    renderArCatTabs();
    loadArchive();
  }));
}

// ===== 항목 관리 (폼 빌더) =====
const FIELD_TYPES = {
  text: '텍스트', number: '숫자', select: '드롭다운',
  radio: '라디오(하나 선택)', checkboxes: '체크박스(여러 개 선택)',
  checkbox: '체크박스(예/아니오)', month: '월(달력)', file: '파일(PDF)',
};
// 옵션 목록을 갖는 타입
const OPTION_TYPES = ['select', 'radio', 'checkboxes'];
// 저장 파일명에 값을 넣을 수 있는 타입과 기본값 (lib/categories.js NAME_DEFAULT 와 동일)
// text/select 는 원래부터 들어갔으므로 기본 켜짐 — 기존 파일명이 바뀌면 안 된다.
const NAME_DEFAULT = { text: true, select: true, radio: false, checkboxes: false, month: false };
function inFileName(f) {
  if (!f || !(f.type in NAME_DEFAULT)) return false;
  const cfg = f.config || {};
  return cfg.inName != null ? !!cfg.inName : NAME_DEFAULT[f.type];
}
const ROLES = { '': '역할 없음', amount: '금액(집계)', month: '월(집계)', person: '대상자(집계)' };
const ICON_KEYS = ['airfare', 'stay', 'office', 'aitool', 'file'];
const ICON_LABELS = { airfare: '✈️ 항공', stay: '🏠 체류', office: '🏢 오피스', aitool: '✨ AI', file: '📄 문서' };
const catIconByKey = (k) => (window.ICONS && ICONS[k]) ? ICONS[k] : (window.ICONS ? ICONS.file : '');
let cmFields = [];       // 편집 중 필드 배열
let editingCatId = null;

const todayKST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
function catVisBadge(c) {
  if (c.team_visible === false) return ' <span class="vis-badge admin">비활성화 · 팀에게 숨김</span>';
  const from = c.open_from, until = c.open_until;
  if (!from && !until) return ''; // 상시 열림
  const t = todayKST();
  if (from && t < from) return ` <span class="vis-badge soon">${from}부터 열림</span>`;
  if (until && t > until) return ` <span class="vis-badge closed">마감됨 (~${until})</span>`;
  const range = from && until ? `${from}~${until}` : until ? `~${until}` : `${from}~`;
  return ` <span class="vis-badge open">열림 · ${range}</span>`;
}
// ===== 전역 공지 (팀 화면 우측 "운영 공지" 카드) =====
function refreshAnnPreview() {
  // 팀 화면 우측 레일의 "운영 공지" 카드와 같은 규칙 — 첫 줄이 제목, 나머지가 본문
  const lines = $('#annText').value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const on = $('#annOn').checked;
  const box = $('#annPreview');
  if (lines.length && on) {
    const ic = box.querySelector('.ann-ic');
    if (ic && window.ICONS && !ic.innerHTML) ic.innerHTML = ICONS.megaphone || '';
    $('#annPreviewTitle').textContent = lines[0];
    const body = $('#annPreviewBody');
    body.innerHTML = lines.slice(1).map(esc).join('<br>');
    body.hidden = lines.length < 2;
    box.classList.remove('hidden');
  } else box.classList.add('hidden');
}
async function loadAnnouncement() {
  try {
    const d = await api('/api/admin/announcement');
    $('#annText').value = d.announcement || '';
    $('#annOn').checked = !!d.announcement_on;
    $('#annErr').textContent = '';
  } catch (e) {
    $('#annErr').textContent = e.message;
  }
  refreshAnnPreview();
}
$('#annText').addEventListener('input', refreshAnnPreview);
$('#annOn').addEventListener('change', refreshAnnPreview);
$('#annSave').addEventListener('click', async () => {
  $('#annErr').textContent = '';
  const btn = $('#annSave');
  btn.disabled = true;
  try {
    await api('/api/admin/announcement', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ announcement: $('#annText').value.trim(), announcement_on: $('#annOn').checked }),
    });
    toast('공지를 저장했습니다.', 'good');
  } catch (e) {
    $('#annErr').textContent = e.message; toast(e.message, 'bad');
  } finally {
    btn.disabled = false;
  }
});

// 활성화 / 비활성화 폴더 탭.
// 비활성화 = 팀 제출 폼에서 숨긴 항목(team_visible=false). 이미 제출된 건이 남아 있어
// 지울 수 없는 항목(예: 수정사업계획서)은 여기로 옮겨 둔다 — 아카이브·대시보드의 과거 제출은 그대로다.
let catTab = 'on';
const catIsOn = (c) => c.team_visible !== false;
function renderCatTabs(categories) {
  const on = categories.filter(catIsOn).length;
  const off = categories.length - on;
  const tab = (key, label, n) => {
    const sel = catTab === key;
    return `<button class="year-tab${sel ? ' active' : ''}" role="tab" aria-selected="${sel}" data-cattab="${key}">${label} <span class="cat-tab-n">${n}</span></button>`;
  };
  $('#catTabs').innerHTML = tab('on', '활성화', on) + tab('off', '비활성화', off);
  $$('[data-cattab]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.cattab === catTab) return;
    catTab = b.dataset.cattab;
    renderCatList();
  }));
  $('#catTabHint').textContent = catTab === 'on'
    ? '팀 제출 폼에 보이는 항목과 입력 필드를 직접 만들고 편집합니다.'
    : '팀 제출 폼에서 숨긴 항목입니다. 이미 제출된 건은 아카이브에 그대로 남아 있어요.';
}

async function setCatActive(id, on) {
  const cat = META.cats.find((c) => c.id === id);
  try {
    await api('/api/admin/categories/' + id, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ team_visible: on }),
    });
    toast(`"${cat ? cat.label : id}" 항목을 ${on ? '활성화' : '비활성화'}했습니다.`, 'good');
    loadCategories();
  } catch (e) { toast(e.message, 'bad'); }
}

async function loadCategories() {
  const { categories } = await api('/api/admin/categories');
  META.cats = categories;
  renderCatList();
  renderBmDeadlines();
}

function renderCatList() {
  const all = META.cats || [];
  renderCatTabs(all);
  const categories = all.filter((c) => (catTab === 'on') === catIsOn(c));
  $('#catList').innerHTML = categories.length ? categories.map((c) => {
    const fsum = (c.fields || []).map((f) => `${esc(f.label)}<span class="fb-type">${FIELD_TYPES[f.type] || esc(f.type)}</span>`).join('');
    return `<div class="cat-card${c.team_visible === false ? ' cat-hidden' : ''}">
      <div class="cat-ic cat-${c.id}">${catIconByKey(c.icon)}</div>
      <div class="cat-main">
        <div class="cat-name">${esc(c.label)}${catVisBadge(c)}${c.repeat_enabled ? ` <span class="tagm">${esc(c.repeat_label)} 최대 ${Number(c.repeat_max) || 1}명</span>` : ''}</div>
        <div class="cat-fieldsum">${fsum || '<span class="muted">필드 없음</span>'}</div>
      </div>
      <div class="cat-actions">
        ${dotsMenuHtml([
          { icon: ICONS.edit, label: '수정', attrs: `data-editcat="${esc(c.id)}"` },
          { icon: ICONS.eye, label: '미리보기', attrs: `data-previewcat="${esc(c.id)}"` },
          { icon: ICONS.lock, label: '팀별 제출 권한', attrs: `data-accesscat="${esc(c.id)}"` },
          catIsOn(c)
            ? { icon: ICONS.eyeoff, label: '비활성화', attrs: `data-offcat="${esc(c.id)}"` }
            : { icon: ICONS.eye, label: '활성화', attrs: `data-oncat="${esc(c.id)}"` },
          { icon: ICONS.trash, label: '삭제', attrs: `data-delcat="${esc(c.id)}"`, danger: true },
        ], `${c.label} 메뉴`)}
      </div>
    </div>`;
  }).join('') : catTab === 'on'
    ? '<div class="empty">활성화된 항목이 없습니다. [＋ 항목 추가]로 만드세요.</div>'
    : '<div class="empty">비활성화된 항목이 없습니다. 항목의 ⋮ 메뉴에서 [비활성화]를 누르면 여기로 옮겨집니다.</div>';
  $$('[data-accesscat]').forEach((b) => b.addEventListener('click', () => openAccess(b.dataset.accesscat)));
  $$('[data-offcat]').forEach((b) => b.addEventListener('click', () => setCatActive(b.dataset.offcat, false)));
  $$('[data-oncat]').forEach((b) => b.addEventListener('click', () => setCatActive(b.dataset.oncat, true)));
  $$('[data-editcat]').forEach((b) => b.addEventListener('click', () => openCatModal(META.cats.find((c) => c.id === b.dataset.editcat))));
  $$('[data-previewcat]').forEach((b) => b.addEventListener('click', () => openPreview(META.cats.find((c) => c.id === b.dataset.previewcat))));
  $$('[data-delcat]').forEach((b) => b.addEventListener('click', () => deleteCat(b.dataset.delcat)));
}

// ===== 팀별 제출 권한 =====
// 항목의 제출 기한이 지나면 모든 팀에게 닫힌다. 보완 요청을 받은 팀은 그 항목이 자동으로
// 계속 열리고(다시 고쳐 내야 하니까), 그 밖의 사정은 여기서 팀마다 [열기]/[잠그기] 한다.
let accessCat = null;
const ACCESS_MODES = [
  { mode: 'auto', label: '자동' },
  { mode: 'open', label: '열기' },
  { mode: 'locked', label: '잠그기' },
];
async function openAccess(catId) {
  accessCat = catId;
  $('#acErr').textContent = '';
  $('#acBody').innerHTML = '<div class="muted" style="padding:12px 4px">불러오는 중…</div>';
  $('#accessModal').classList.add('show');
  await paintAccess();
}
async function paintAccess() {
  let d;
  try { d = await api('/api/admin/submit-access?categoryId=' + encodeURIComponent(accessCat)); }
  catch (e) { $('#acErr').textContent = e.message; return; }
  const c = d.category;
  $('#acTitle').textContent = `${c.label} · 팀별 제출 권한`;
  const range = c.openFrom || c.openUntil
    ? `${c.openFrom || '처음'} ~ ${c.openUntil || '계속'}` : '기간 없음 (상시)';
  $('#acPeriod').innerHTML = `
    <div class="ac-period-row">
      <span class="ac-k">제출 기간</span><b>${esc(range)}</b>
      <span class="vis-badge ${d.periodOpen ? 'open' : 'closed'}">${d.periodOpen ? '지금 열림' : '지금 닫힘'}</span>
      <button type="button" class="btn ghost sm" id="acEditPeriod">기한 바꾸기</button>
    </div>
    <p class="hint">기한이 지나면 모든 팀에게 닫힙니다. <b>보완 요청을 받은 팀은 자동으로 계속 열려</b> 고쳐 낼 수 있어요.
      그 밖에 예외가 필요한 팀만 아래에서 <b>열기</b>·<b>잠그기</b>를 고르세요.</p>
    ${d.ready ? '' : '<p class="err">팀별 열기·잠그기를 저장하려면 supabase/schema-submit-access.sql 을 먼저 실행해야 합니다.</p>'}`;
  $('#acEditPeriod').addEventListener('click', () => {
    $('#accessModal').classList.remove('show');
    openCatModal(META.cats.find((x) => x.id === accessCat));
  });

  // 연도가 여럿이면 최근 연도 팀이 위로
  const teams = d.teams.slice().sort((a, b) => (b.year || 0) - (a.year || 0) || a.name.localeCompare(b.name, 'ko'));
  $('#acBody').innerHTML = teams.length ? teams.map((t) => `
    <div class="ac-row">
      <div class="ac-team">
        <b>${esc(t.name)}</b>
        <span class="muted">${t.year ? esc(t.year) + ' · ' : ''}제출 ${t.count}건${t.needsFix ? ' · <em class="ac-fix">보완 요청 있음</em>' : ''}</span>
      </div>
      <span class="ac-state ${t.open ? 'on' : 'off'}">${t.open ? '제출 가능' : '닫힘'}<small>${esc(t.reasonKo)}</small></span>
      <div class="ac-seg" role="radiogroup" aria-label="${esc(t.name)} 제출 권한">
        ${ACCESS_MODES.map((m) => `<button type="button" role="radio" aria-checked="${t.mode === m.mode}"
          class="${t.mode === m.mode ? 'on' : ''}" data-acteam="${esc(t.id)}" data-acmode="${m.mode}"${d.ready || m.mode === 'auto' ? '' : ' disabled'}>${m.label}</button>`).join('')}
      </div>
    </div>`).join('') : '<div class="empty">팀이 없습니다.</div>';
  $$('#acBody [data-acmode]').forEach((b) => b.addEventListener('click', async () => {
    if (b.classList.contains('on')) return;
    $('#acErr').textContent = '';
    try {
      await api('/api/admin/submit-access', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamId: b.dataset.acteam, categoryId: accessCat, mode: b.dataset.acmode }),
      });
      paintAccess();
    } catch (e) { $('#acErr').textContent = e.message; }
  }));
}
$('#acClose').addEventListener('click', () => $('#accessModal').classList.remove('show'));

// ===== 미리보기 (팀 제출 화면 렌더) =====
// 자동 안내 문구 — 서버(lib/categories.js limitLabelOf)와 문구를 맞춘다.
const cmNorm = (v) => (v === true ? '1' : (v === false || v == null) ? '' : String(v));
// 조건 한 줄을 사람이 읽는 말로 (lib/categories.js ruleLabel 과 동일)
function cmRuleLabel(r, fields) {
  const f = (fields || []).find((x) => x.key === r.field);
  if (!f) return cmNorm(r.value) || '조건';
  if (f.type === 'checkbox') return cmNorm(r.value) === '1' ? f.label : (f.offLabel || `${f.label} 아니오`);
  return cmNorm(r.value) || f.label;
}
function autoLimitLabel(amountF, repeatMax, fields) {
  const cfg = (amountF && amountF.config) || {};
  const w = (n) => (window.WonText ? WonText.wonFull(n) : Number(n).toLocaleString('ko-KR') + '원');
  const rules = (Array.isArray(cfg.perPersonRules) ? cfg.perPersonRules : [])
    .filter((r) => r && r.field && r.limit != null);
  const parts = [];
  if (rules.length) {
    const bits = rules.map((r) => `${cmRuleLabel(r, fields)} 1인당 최대 ${w(r.limit)}`);
    if (cfg.perPersonLimit) bits.push(`그 외 ${w(cfg.perPersonLimit)}`);
    parts.push(bits.join(' · '));
    const top = Math.max(...rules.map((r) => Number(r.limit)), Number(cfg.perPersonLimit) || 0);
    if (repeatMax > 1) parts.push(`최대 ${repeatMax}명 · 팀 합계 최대 ${w(top * repeatMax)}`);
  } else if (cfg.perPersonLimit) {
    parts.push(`1인당 최대 ${w(cfg.perPersonLimit)}`);
    if (repeatMax > 1) parts.push(`최대 ${repeatMax}명 · 팀 합계 ${w(cfg.perPersonLimit * repeatMax)}`);
  }
  if (cfg.limit) parts.push(`팀당 최대 ${w(cfg.limit)}`);
  return parts.length ? parts.join(' · ') : '실비 정산';
}

function pvField(f) {
  const label = esc(f.label || '(라벨 없음)');
  if (f.type === 'file')
    return `<label class="pc-file-label"><span class="fld-head">${label}${f.required ? '<span class="req-mark">필수</span>' : ''}</span><span class="file-btn">파일 선택</span></label>`;
  if (f.type === 'checkbox')
    return `<label class="chk pc-chk"><input type="checkbox" disabled /><span>${label}${f.required ? '<span class="req-mark">필수</span>' : ''}</span></label>`;
  const tag = f.required ? '<span class="req-mark">필수</span>' : '<span class="opt">(선택)</span>';
  // 라디오·여러 개 선택은 팀 화면과 같은 알약 버튼 모양으로 보여준다
  if (f.type === 'radio' || f.type === 'checkboxes') {
    const opts = f.options || [];
    const many = f.type === 'checkboxes';
    return `<div class="fld-optgroup">
      <span class="fld-head">${label}${tag}${many ? '<em class="opt-hint">여러 개 고를 수 있어요</em>' : ''}</span>
      <div class="optbtns">${
        opts.length
          ? opts.map((o, n) => `<label class="optbtn">
              <input type="${many ? 'checkbox' : 'radio'}" name="pv-${esc(f.key || label)}" disabled ${n === 0 && !many ? 'checked' : ''} />
              <span>${esc(o)}</span></label>`).join('')
          : '<span class="hint">아래 칸에 선택지를 쉼표로 적어주세요.</span>'
      }</div>
    </div>`;
  }
  let control;
  if (f.type === 'number') control = '<div class="pv-control">예: 8,500,000</div>';
  else if (f.type === 'select') control = `<div class="pv-control">${esc((f.options && f.options[0]) || '선택')} ▾</div>`;
  else if (f.type === 'month')
    control = f.config && f.config.multi
      ? `<div class="pv-control">📅 월 선택 (여러 달 가능${f.config.multiMax ? ` · 최대 ${f.config.multiMax}개` : ''})</div>`
      : '<div class="pv-control">📅 월 선택</div>';
  else control = `<div class="pv-control">${esc(f.placeholder || f.label || '')}</div>`;
  return `<label><span class="fld-head">${label}${tag}</span>${control}</label>`;
}
function previewFormHtml(c) {
  const fields = c.fields || [];
  const shared = fields.filter((f) => f.scope === 'shared');
  const entry = fields.filter((f) => f.scope !== 'shared');
  const amountF = fields.find((f) => f.role === 'amount') || fields.find((f) => f.type === 'number');
  // lib/categories.js 의 limitLabelOf 와 같은 규칙 (미리보기가 실제 팀 화면과 어긋나지 않게)
  const limitLabel = (c.notice && c.notice.trim())
    || autoLimitLabel(amountF, c.repeat ? (Number(c.repeatMax) || 1) : 1, fields);
  // 링크/줄바꿈/강조/밑줄/기울임 — 팀 화면과 동일한 렌더러(ui.js) 공유.
  const limitLabelHtml = window.renderNote(limitLabel);
  const countHtml = c.repeat
    ? `<label class="pv-count-label">${esc(c.repeatLabel)} 수<div class="pv-control">1명 ▾</div></label>` : '';
  return `
    <div class="limit-note show">${catIconByKey(c.icon)}<b>${esc(c.label || '(항목명)')}</b> — ${limitLabelHtml}</div>
    ${shared.map(pvField).join('')}
    ${countHtml}
    <div class="person-card">
      <div class="pc-head"><b>${c.repeat ? esc(c.repeatLabel) + ' 1' : '증빙'}</b><span class="pc-status">미완료</span></div>
      <div class="pc-grid">${entry.map(pvField).join('') || '<span class="muted">입력 필드가 없습니다.</span>'}</div>
      ${pvFileName(c, fields)}
    </div>
    ${pvChecklist(c)}`;
}

// 필수 제출 증빙자료 체크리스트 — 팀 화면(team.js renderChecklist)과 같은 모양으로 보여준다.
// 여기서 적은 것이 제출 버튼을 잠그는 관문이라, 실제로 어떻게 보이는지 함께 확인해야 한다.
function pvChecklist(c) {
  const groups = (c.checklist || []).filter((g) => (g.items || []).length);
  if (!groups.length) return '';
  const total = groups.reduce((n, g) => n + g.items.filter((it) => it.required !== false).length, 0);
  const numbered = groups.filter((g) => (g.title || '').trim()).length > 1;
  const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
  let tno = 0;
  const body = groups.map((g) => {
    const head = (g.title || '').trim()
      ? `<p class="dc-gtitle">${numbered ? `<span class="dc-no">${CIRCLED[tno++] || '•'}</span>` : ''}${esc(g.title)}</p>`
      : '';
    const rows = g.items.map((it) => `<span class="dc-item">
        <span class="dc-box">${ICONS.check}</span>
        <span class="dc-txt"><b>${esc(it.label)}${it.required === false ? '<span class="dc-tag opt">선택</span>' : ''}${
          it.multiple ? '<span class="dc-tag">여러 개 가능</span>' : ''}</b>${it.hint ? `<span class="dc-hint">${esc(it.hint)}</span>` : ''}${
          (it.reuse || '').trim()
            ? `<span class="dc-reused">${ICONS.check}이전 제출본 자동 첨부 · "${esc(it.reuse.trim())}"${it.reusePer === 'person' ? ' (대상자별)' : ''}</span>`
            : ''}</span>
      </span>`).join('');
    return `<div class="dc-group">${head}${rows}</div>`;
  }).join('');
  return `<section class="doccheck">
    <div class="dc-head">
      <div class="dc-title"><b>필수 제출 증빙자료</b>
        <span>자료마다 <b>PDF</b>를 하나씩 올려주세요. 제출하면 <b>하나의 PDF로 합쳐져</b> 저장됩니다.</span></div>
      <span class="dc-count"><b>0</b>/${total}</span>
    </div>
    <div class="dc-bar"><i style="width:0"></i></div>
    <div class="dc-body">${body}</div>
    <p class="dc-foot">${ICONS.alert}빠진 자료가 있으면 보완 요청을 받게 됩니다. 확인한 항목만 체크해주세요.</p>
  </section>`;
}

// 저장될 파일명 미리보기 — 어느 필드가 파일명에 들어가는지 눈으로 확인하는 곳.
// 값 자리에 필드 라벨을 그대로 넣어, 순서와 참여 여부가 바로 보이게 한다.
// 팀 화면과 같은 public/filename.js 를 쓰므로 실제 저장명과 어긋나지 않는다.
function pvFileName(c, fields) {
  if (!fields.some((f) => f.type === 'file')) return '';
  const nameFields = fields.filter(inFileName);
  if (!window.FileName) return '';
  const name = FileName.build({
    team: '선정팀명',
    values: nameFields.map((f) => f.label || f.key),
    category: c.label || '제출항목',
  });
  return `<div class="pc-fname pv-fname">
    <span class="fn-cap">저장될 파일명</span>
    <b>${esc(name)}</b>
    ${nameFields.length
      ? ''
      : '<p class="hint">파일명에 넣을 필드가 없습니다. 필드 줄의 <b>파일명</b> 체크박스로 고르세요.</p>'}
  </div>`;
}
function currentCatLike() {
  return {
    label: $('#cmLabel').value.trim(),
    icon: $('#cmIcon').value,
    fields: cmFields,
    repeat: $('#cmRepeat').checked,
    repeatLabel: $('#cmRepeatLabel').value || '대상자',
    repeatMax: Number($('#cmRepeatMax').value) || 1,
    notice: $('#cmNotice').value.trim(),
    checklist: checklistClean(),
  };
}
function refreshPreview() {
  const el = $('#cmPreview');
  if (el) el.innerHTML = previewFormHtml(currentCatLike());
}
function openPreview(cat) {
  $('#pvTitle').innerHTML = `${catIconByKey(cat.icon)} ${esc(cat.label)} 미리보기`;
  $('#pvBody').innerHTML = previewFormHtml({
    label: cat.label, icon: cat.icon, fields: cat.fields || [],
    repeat: !!cat.repeat_enabled, repeatLabel: cat.repeat_label || '대상자',
    repeatMax: Number(cat.repeat_max) || 1,
    notice: cat.notice || '',
    checklist: cat.checklist || [],
  });
  $('#previewModal').classList.add('show');
}
$('#pvClose').addEventListener('click', () => $('#previewModal').classList.remove('show'));

// 구버전 설정(perPersonToggleKey/perPersonLimitOff)을 조건 규칙 목록으로 옮긴다.
// 편집기에서 열면 새 형식으로 보이고, 저장하면 새 형식으로 기록된다.
function migrateLegacyLimits(fields) {
  for (const f of fields) {
    const c = f.config;
    if (!c || !c.perPersonToggleKey || c.perPersonLimitOff == null) continue;
    if (Array.isArray(c.perPersonRules) && c.perPersonRules.length) continue;
    c.perPersonRules = [{ field: c.perPersonToggleKey, value: '1', limit: Number(c.perPersonLimit) }];
    c.perPersonLimit = Number(c.perPersonLimitOff); // 미체크 값이 곧 '기본 한도'
    delete c.perPersonToggleKey;
    delete c.perPersonLimitOff;
    delete c.perPersonLimitOffLabel;
  }
}

function openCatModal(cat) {
  editingCatId = cat ? cat.id : null;
  $('#catModalTitle').textContent = cat ? '항목 편집' : '항목 추가';
  $('#cmLabel').value = cat ? cat.label : '';
  $('#cmIcon').innerHTML = ICON_KEYS.map((k) => `<option value="${k}">${ICON_LABELS[k]}</option>`).join('');
  $('#cmIcon').value = cat ? (cat.icon || 'file') : 'file';
  if (window.UI) UI.refresh($('#cmIcon'));
  $('#cmRepeat').checked = cat ? !!cat.repeat_enabled : false;
  $('#cmRepeatLabel').value = cat ? (cat.repeat_label || '대상자') : '대상자';
  $('#cmRepeatMax').value = cat ? (cat.repeat_max || 2) : 2;
  $('#cmNotice').value = cat ? (cat.notice || '') : '';
  cmChecklist = cat && Array.isArray(cat.checklist)
    ? JSON.parse(JSON.stringify(cat.checklist))
    : [];
  renderCmChecklist();
  $('#cmTeamVisible').checked = cat ? cat.team_visible !== false : true;
  $('#cmOpenFrom').value = cat ? (cat.open_from || '') : '';
  $('#cmOpenUntil').value = cat ? (cat.open_until || '') : '';
  toggleRepeatOpts();
  cmFields = cat ? JSON.parse(JSON.stringify(cat.fields || [])) : [];
  migrateLegacyLimits(cmFields);
  renderCmFields();
  $('#cmErr').textContent = '';
  $('#catModal').classList.add('show');
  $('#cmScroll').scrollTop = 0;
  setCmNav('cmSecBasic');
  if (!cat) setTimeout(() => $('#cmLabel').focus(), 60);
}
// 미리보기에 영향 주는 상단 입력들(재렌더를 안 거치는 것들) 바인딩
['cmLabel', 'cmRepeatLabel', 'cmNotice'].forEach((id) => $('#' + id).addEventListener('input', refreshPreview));
$('#cmIcon').addEventListener('change', refreshPreview);
function toggleRepeatOpts() { $('#cmRepeatOpts').classList.toggle('hidden', !$('#cmRepeat').checked); }

function renderCmFields() {
  const repeat = $('#cmRepeat').checked;
  $('#cmFields').innerHTML = cmFields.length
    ? cmFields.map((f, i) => fieldRowHtml(f, i, repeat)).join('')
    : '<div class="muted" style="padding:8px 4px">아래 [＋ 필드 추가]로 입력칸을 만드세요.</div>';
  bindCmFields();
  refreshPreview();
}
function fieldRowHtml(f, i, repeat) {
  const cfg = f.config || {};
  // 조건으로 쓸 수 있는 필드 — 값이 정해져 있는 타입(체크박스·드롭다운)만
  const CONDITION_TYPES = ['checkbox', 'select', 'radio', 'checkboxes'];
  const condFields = cmFields.filter((x) => x.key && x.key !== f.key && CONDITION_TYPES.includes(x.type));
  const rules = Array.isArray(cfg.perPersonRules) ? cfg.perPersonRules : [];

  // 한 조건 줄: [필드] 가 [값] 이면 1인당 [금액] 원
  const ruleRow = (r, ri) => {
    const src = condFields.find((x) => x.key === r.field);
    const cur = String(r.value ?? '');
    // 체크박스는 값이 둘뿐이라 드롭다운 그대로.
    // 드롭다운·라디오·여러 개 선택은 **직접 타이핑도 되게** 한다.
    // (필드에 옵션을 아직 안 적었으면 고를 게 없어서 조건을 못 만들었다)
    let valueCtrl;
    if (!src) {
      // 필드를 아직 안 골랐어도 값은 미리 쳐둘 수 있게 한다.
      // (잠가두면 "글씨를 못 쓴다" 는 불편이 생긴다)
      valueCtrl = `<input class="fb-rvalue" data-i="${i}" data-r="${ri}"
        value="${esc(cur)}" placeholder="값 입력 (예: 왕복)" />`;
    } else if (src.type === 'checkbox') {
      const values = [{ v: '1', t: '체크됨' }, { v: '', t: '체크 안 됨' }];
      valueCtrl = `<select class="fb-rvalue" data-i="${i}" data-r="${ri}">
        ${values.map((o) => `<option value="${esc(o.v)}" ${cur === o.v ? 'selected' : ''}>${esc(o.t)}</option>`).join('')}
      </select>`;
    } else {
      const opts = src.options || [];
      const dlId = `dl-rv-${i}-${ri}`;
      const unknown = cur && !opts.includes(cur);
      valueCtrl = `<span class="fb-rvwrap">
        <input class="fb-rvalue" list="${dlId}" data-i="${i}" data-r="${ri}"
               value="${esc(cur)}" placeholder="${opts.length ? `예: ${esc(opts[0])}` : '값을 직접 입력 (예: 왕복)'}" />
        <datalist id="${dlId}">${opts.map((o) => `<option value="${esc(o)}"></option>`).join('')}</datalist>
        ${unknown ? `<button type="button" class="fb-raddopt" data-i="${i}" data-r="${ri}"
             data-tip="이 값을 '${esc(src.label || src.key)}' 선택지에 넣습니다">＋ 선택지에 추가</button>` : ''}
      </span>`;
    }
    return `<div class="fb-rule" data-i="${i}" data-r="${ri}">
      <div class="fb-rule-when">
        <select class="fb-rfield" data-i="${i}" data-r="${ri}">
          <option value="">필드 선택</option>
          ${condFields.map((x) => `<option value="${esc(x.key)}" ${r.field === x.key ? 'selected' : ''}>${esc(x.label || x.key)}</option>`).join('')}
        </select>
        <span class="fb-rule-sep">가</span>
        ${valueCtrl}
        <span class="fb-rule-sep">이면</span>
        <button class="btn ghost sm icon-btn danger fb-rdel" data-i="${i}" data-r="${ri}" data-tip="조건 삭제">${ICONS.trash}</button>
      </div>
      <label class="fb-rule-amt">1인당 한도 <span class="opt">(원)</span>
        <input class="fb-rlimit" data-i="${i}" data-r="${ri}" type="number" placeholder="예: 4000000" value="${r.limit != null ? r.limit : ''}" />
      </label>
    </div>`;
  };

  const condBlock = condFields.length
    ? `<div class="fb-rules-head">
         <span>조건별 한도</span>
         <button class="btn ghost sm icon-btn fb-raddrule" data-i="${i}">${ICONS.plus || '＋'}<span>조건 추가</span></button>
       </div>
       ${rules.length
         ? `<div class="fb-rules">${rules.map(ruleRow).join('')}</div>
            <p class="hint">※ 위에서부터 먼저 맞는 조건이 적용됩니다. 드래그 대신 삭제 후 다시 추가해 순서를 바꾸세요.</p>`
         : '<p class="hint fb-nochk">조건을 추가하면 값에 따라 1인당 한도를 다르게 줄 수 있습니다. (예: 왕복 400만 · 다구간 500만)</p>'}`
    : `<p class="hint fb-nochk">조건별 한도를 쓰려면 먼저 위 <b>[＋ 필드 추가]</b>로
         <b>체크박스</b> 또는 <b>드롭다운</b> 필드를 만드세요. (예: "왕복" 체크박스, "항공권 종류" 드롭다운)</p>`;

  const teamCapHint = cfg.perPersonLimit || rules.some((r) => r.limit)
    ? `비우면 <b>1인당 한도 × 인원수</b>로 자동 계산`
    : '비우면 한도 없음 (실비 정산)';

  const numExtra = `
    <div class="fb-limits">
      <div class="fb-limits-head">금액 한도</div>
      <label>기본 1인당 한도 <span class="opt">(원 · 아래 조건에 안 걸릴 때)</span>
        <input class="fb-pplimit" data-i="${i}" type="number" placeholder="예: 2000000" value="${cfg.perPersonLimit || ''}" />
      </label>
      ${condBlock}
      <label>팀 전체 한도 <span class="opt">(원 · 선택)</span>
        <input class="fb-limit" data-i="${i}" type="number" placeholder="보통 비워둡니다" value="${cfg.limit || ''}" />
        <span class="hint">${teamCapHint}</span>
      </label>
    </div>`;
  // 월 필드 — 여러 달 선택 허용 (체류비·오피스처럼 몰아서 낼 때)
  const monthExtra = `
    <div class="fb-month">
      <label class="chk"><input type="checkbox" class="fb-monthmulti" data-i="${i}" ${f.config && f.config.multi ? 'checked' : ''} /> 여러 달 선택 허용</label>
      <label class="fb-monthmax${f.config && f.config.multi ? '' : ' hidden'}">최대 선택 개수
        <input class="fb-monthmaxv" type="number" min="2" data-i="${i}" placeholder="제한 없음" value="${(f.config && f.config.multiMax) || ''}" />
      </label>
      <span class="hint">켜면 팀이 고른 달마다 입력칸이 한 벌씩 생기고, 제출도 달별로 나뉘어 저장됩니다.
        ${f.scope === 'shared' ? '' : '<b>공통</b>으로 지정해야 동작합니다.'}</span>
    </div>`;
  const extra = f.type === 'month' ? monthExtra
    : OPTION_TYPES.includes(f.type)
    ? `<input class="fb-options" type="text" data-i="${i}" placeholder="옵션 (쉼표로 구분: 예) 왕복,편도" value="${(f.options || []).join(',')}" />
       <p class="hint">${f.type === 'checkboxes' ? '팀이 <b>여러 개</b>를 고를 수 있습니다.' : '팀이 <b>하나만</b> 고를 수 있습니다.'}
         쉼표로 구분해 적으면 그대로 선택지가 됩니다.</p>`
    : f.type === 'checkbox'
      ? `<input class="fb-offlabel" type="text" data-i="${i}" placeholder="체크 안 했을 때 부를 이름 (예: 편도) · 비우면 &quot;${esc(f.label || '체크박스')} 아니오&quot;" value="${esc(f.offLabel || '')}" />`
    : f.type === 'number' ? numExtra : '';
  return `<div class="fb-row" data-i="${i}">
    <div class="fb-line">
      <input class="fb-label" type="text" data-i="${i}" placeholder="필드 라벨 (예: 이름)" value="${f.label || ''}" />
      <select class="fb-typesel" data-i="${i}">${Object.entries(FIELD_TYPES).map(([k, v]) => `<option value="${k}" ${f.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <select class="fb-role" data-i="${i}">${Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${(f.role || '') === k ? 'selected' : ''}>${v}</option>`).join('')}</select>
      <label class="chk"><input type="checkbox" class="fb-req" data-i="${i}" ${f.required ? 'checked' : ''} /> 필수</label>
      ${repeat ? `<label class="chk"><input type="checkbox" class="fb-shared" data-i="${i}" ${f.scope === 'shared' ? 'checked' : ''} /> 공통</label>` : ''}
      ${f.type in NAME_DEFAULT
        ? `<label class="chk" data-tip="이 값을 저장 파일명에 넣습니다"><input type="checkbox" class="fb-inname" data-i="${i}" ${inFileName(f) ? 'checked' : ''} /> 파일명</label>`
        : ''}
      <button class="btn ghost sm icon-btn danger fb-del" data-i="${i}" data-tip="필드 삭제">${ICONS.trash}</button>
    </div>
    ${extra ? `<div class="fb-extra">${extra}</div>` : ''}
  </div>`;
}
function bindCmFields() {
  const g = (sel) => $$(sel);
  g('.fb-label').forEach((el) => el.addEventListener('input', () => { cmFields[+el.dataset.i].label = el.value; refreshPreview(); }));
  g('.fb-typesel').forEach((el) => el.addEventListener('change', () => { cmFields[+el.dataset.i].type = el.value; renderCmFields(); }));
  g('.fb-role').forEach((el) => el.addEventListener('change', () => { cmFields[+el.dataset.i].role = el.value || undefined; refreshPreview(); }));
  g('.fb-req').forEach((el) => el.addEventListener('change', () => { cmFields[+el.dataset.i].required = el.checked; refreshPreview(); }));
  g('.fb-shared').forEach((el) => el.addEventListener('change', () => { cmFields[+el.dataset.i].scope = el.checked ? 'shared' : 'entry'; refreshPreview(); }));
  g('.fb-options').forEach((el) => el.addEventListener('input', () => { cmFields[+el.dataset.i].options = el.value.split(',').map((s) => s.trim()).filter(Boolean); refreshPreview(); }));
  g('.fb-offlabel').forEach((el) => el.addEventListener('input', () => { cmFields[+el.dataset.i].offLabel = el.value.trim() || undefined; refreshPreview(); }));
  const setCfg = (i, patch) => { cmFields[i].config = { ...(cmFields[i].config || {}), ...patch }; };
  g('.fb-inname').forEach((el) => el.addEventListener('change', () => {
    // 명시값을 항상 저장한다 — 나중에 타입별 기본값이 바뀌어도 설정이 흔들리지 않게
    setCfg(+el.dataset.i, { inName: el.checked });
    refreshPreview();
  }));
  g('.fb-monthmulti').forEach((el) => el.addEventListener('change', () => {
    const i = +el.dataset.i;
    setCfg(i, { multi: el.checked || undefined, multiMax: el.checked ? cmFields[i].config?.multiMax : undefined });
    // 여러 달은 제출 1건에 하나여야 의미가 있다 — 켜면 자동으로 공통으로 돌린다
    if (el.checked) cmFields[i].scope = 'shared';
    renderCmFields();
  }));
  g('.fb-monthmaxv').forEach((el) => el.addEventListener('input', () => {
    setCfg(+el.dataset.i, { multiMax: Number(el.value) || undefined });
    refreshPreview();
  }));
  g('.fb-limit').forEach((el) => el.addEventListener('input', () => { setCfg(+el.dataset.i, { limit: Number(el.value) || undefined }); refreshPreview(); }));
  g('.fb-pplimit').forEach((el) => el.addEventListener('input', () => {
    setCfg(+el.dataset.i, { perPersonLimit: Number(el.value) || undefined });
    refreshPreview();
  }));

  // ---- 조건별 한도 규칙 ----
  const rulesOf = (i) => {
    const c = cmFields[i].config || (cmFields[i].config = {});
    if (!Array.isArray(c.perPersonRules)) c.perPersonRules = [];
    return c.perPersonRules;
  };
  g('.fb-raddrule').forEach((el) => el.addEventListener('click', () => {
    const i = +el.dataset.i;
    rulesOf(i).push({ field: '', value: '', limit: undefined });
    renderCmFields();
  }));
  g('.fb-rdel').forEach((el) => el.addEventListener('click', () => {
    const i = +el.dataset.i;
    rulesOf(i).splice(+el.dataset.r, 1);
    renderCmFields();
  }));
  // 조건 필드가 바뀌면 고를 수 있는 값 목록이 달라지므로 다시 그린다
  g('.fb-rfield').forEach((el) => el.addEventListener('change', () => {
    const i = +el.dataset.i, r = +el.dataset.r;
    const src = cmFields.find((x) => x.key === el.value);
    const rule = rulesOf(i)[r];
    const typed = String(rule.value ?? '').trim(); // 필드보다 값을 먼저 친 경우
    rule.field = el.value || '';
    if (!src) {
      // 필드를 비운 것 — 쳐둔 값은 그대로 둔다
    } else if (src.type === 'checkbox') {
      // 체크박스는 '1'(체크됨) / ''(체크 안 됨) 둘뿐
      if (typed !== '1' && typed !== '') rule.value = '1';
    } else if (!typed) {
      // 옵션이 아직 없으면 빈 값으로 두고 직접 입력하게 한다
      rule.value = (src.options || [])[0] || '';
    }
    renderCmFields();
  }));
  g('.fb-rvalue').forEach((el) => {
    const save = () => {
      rulesOf(+el.dataset.i)[+el.dataset.r].value = el.value.trim();
      refreshPreview();
    };
    el.addEventListener('change', save);
    // 타이핑 중에도 미리보기가 따라오게. "선택지에 추가" 버튼은
    // 값을 다 친 뒤(blur/change)에 나타나야 덜 산만하다.
    el.addEventListener('input', save);
    el.addEventListener('blur', () => renderCmFields());
  });
  // 필드 선택지에 없는 값을 조건으로 쓴 경우 → 그 값을 선택지에 넣어준다
  g('.fb-raddopt').forEach((el) => el.addEventListener('click', () => {
    const i = +el.dataset.i, r = +el.dataset.r;
    const rule = rulesOf(i)[r];
    const src = cmFields.find((x) => x.key === rule.field);
    if (!src || !rule.value) return;
    src.options = [...(src.options || []), rule.value];
    renderCmFields();
    toast(`"${rule.value}" 을(를) ${src.label || src.key} 선택지에 추가했습니다.`, 'good');
  }));
  g('.fb-rlimit').forEach((el) => el.addEventListener('input', () => {
    rulesOf(+el.dataset.i)[+el.dataset.r].limit = el.value === '' ? undefined : Number(el.value);
    refreshPreview();
  }));

  g('.fb-del').forEach((el) => el.addEventListener('click', () => { cmFields.splice(+el.dataset.i, 1); renderCmFields(); }));
}
$('#cmRepeat').addEventListener('change', () => { toggleRepeatOpts(); renderCmFields(); });
// key 는 생성 시점에 부여한다 — 숫자 필드의 "1인 한도 토글" 드롭다운이 저장 전에도 이 key 를 참조하기 때문
$('#cmAddField').addEventListener('click', () => {
  cmFields.push({ key: 'f' + Math.random().toString(36).slice(2, 7), label: '', type: 'text', required: true, scope: 'entry' });
  renderCmFields();
});
// ---- 필수 제출 증빙자료 체크리스트 ----
// 팀 제출 폼의 마지막 관문 — 여기 적은 자료를 전부 체크해야 제출 버튼이 켜진다.
// 사무국이 자주 고치는 자리라 입력 필드 빌더와 같은 방식으로 눌러서 만든다.
//   묶음(①②) 하나 = 제목 + 자료 줄 여러 개.  제목은 비워도 된다(묶음이 하나뿐인 항목).
let cmChecklist = []; // [{ title, items: [{ label, hint }] }]

const CHECK_SAMPLE = {
  title: '모회사 혹은 개인이 선 지출한 비용에 대한 증빙',
  label: '항공권 (이티켓)',
  hint: '보딩패스의 출입국 날짜와 일치해야 합니다',
};

function renderCmChecklist() {
  const box = $('#cmChecklist');
  if (!box) return;
  // 제목이 붙은 묶음이 둘 이상일 때만 팀 화면에 ①② 가 붙는다 — 여기서도 같게 보여준다
  const numbered = cmChecklist.filter((g) => (g.title || '').trim()).length > 1;
  const CIRCLED = ['①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧', '⑨', '⑩'];
  let tno = 0;

  box.innerHTML = cmChecklist.length
    ? cmChecklist
        .map((g, gi) => {
          const no = (g.title || '').trim() && numbered ? CIRCLED[tno++] || '•' : '';
          const rows = g.items
            .map(
              (it, ii) => `<div class="dcb-row">
              <div class="dcb-item">
                <span class="dcb-dot"></span>
                <input class="dcb-label" data-g="${gi}" data-i="${ii}"
                  value="${esc(it.label || '')}" placeholder="자료명 (예: ${esc(CHECK_SAMPLE.label)})" />
                <input class="dcb-hint" data-g="${gi}" data-i="${ii}"
                  value="${esc(it.hint || '')}" placeholder="설명 (선택 · 예: ${esc(CHECK_SAMPLE.hint)})" />
                <button type="button" class="btn ghost sm icon-btn danger dcb-idel"
                  data-g="${gi}" data-i="${ii}" data-tip="이 자료 삭제">${ICONS.trash}</button>
              </div>
              ${checkOptsHtml(it, gi, ii)}
              </div>`,
            )
            .join('');
          return `<div class="dcb-group">
            <div class="dcb-ghead">
              ${no ? `<span class="dcb-no">${no}</span>` : ''}
              <input class="dcb-title" data-g="${gi}" value="${esc(g.title || '')}"
                placeholder="묶음 제목 (선택 · 예: ${esc(CHECK_SAMPLE.title)})" />
              <button type="button" class="btn ghost sm icon-btn dcb-gup" data-g="${gi}"
                data-tip="위로"${gi === 0 ? ' disabled' : ''}>↑</button>
              <button type="button" class="btn ghost sm icon-btn dcb-gdown" data-g="${gi}"
                data-tip="아래로"${gi === cmChecklist.length - 1 ? ' disabled' : ''}>↓</button>
              <button type="button" class="btn ghost sm icon-btn danger dcb-gdel" data-g="${gi}"
                data-tip="묶음 삭제">${ICONS.trash}</button>
            </div>
            <div class="dcb-items">${rows}</div>
            <button type="button" class="dcb-add" data-g="${gi}">＋ 자료 추가</button>
          </div>`;
        })
        .join('')
    : `<div class="dcb-empty">
         체크리스트가 없으면 팀 제출 폼에 상자가 뜨지 않습니다.
         <b>[＋ 묶음 추가]</b>로 필요한 자료를 적어주세요.
       </div>`;
  box.insertAdjacentHTML('beforeend', `<datalist id="dcbReuseKeys">${
    reuseKeySuggestions().map((k) => `<option value="${esc(k)}"></option>`).join('')}</datalist>`);
  bindCmChecklist();
  refreshPreview();
}

// 자료 한 줄의 옵션 — 필수/선택 · 여러 파일 · 이전 제출본 자동 불러오기.
//   선택: 매출전표·카드전표처럼 둘 중 하나만 있을 수도 있는 자료 (없어도 제출된다)
//   여러 파일: 한 자료에 PDF 를 여러 개 (제출할 때 그 자리에 차례로 합친다)
//   자동 불러오기: 법인계좌사본처럼 항목마다 또 내는 서류. 같은 "재사용 키" 로 전에 낸 쪽을
//   팀 화면이 자동으로 붙인다. 항목이 달라도 키가 같으면 같은 서류로 본다.
function checkOptsHtml(it, gi, ii) {
  const at = `data-g="${gi}" data-i="${ii}"`;
  const reuse = (it.reuse || '').trim() !== '' || it.reuse === '';
  return `<div class="dcb-opts">
    <label class="chk" data-tip="끄면 선택 자료 — 안 올려도 제출됩니다"><input type="checkbox" class="dcb-req" ${at} ${it.required !== false ? 'checked' : ''} /> 필수</label>
    <label class="chk" data-tip="한 자료에 PDF 를 여러 개 올릴 수 있습니다"><input type="checkbox" class="dcb-multi" ${at} ${it.multiple ? 'checked' : ''} /> 여러 파일</label>
    <label class="chk" data-tip="팀이 전에 낸 같은 서류를 자동으로 붙여 줍니다"><input type="checkbox" class="dcb-reuse" ${at} ${reuse ? 'checked' : ''} /> 이전 제출본 자동 불러오기</label>
    ${reuse
      ? `<span class="dcb-reusebox">
          <input class="dcb-reusekey" ${at} list="dcbReuseKeys" value="${esc(it.reuse || '')}"
            placeholder="재사용 키 (예: 법인계좌사본)" aria-label="재사용 키" />
          <select class="dcb-reuseper" ${at} aria-label="불러오는 범위">
            <option value="team" ${it.reusePer !== 'person' ? 'selected' : ''}>팀 공통</option>
            <option value="person" ${it.reusePer === 'person' ? 'selected' : ''}>대상자별 (같은 이름)</option>
          </select>
        </span>`
      : ''}
  </div>`;
}

// 재사용 키 자동완성 — 다른 항목에서 이미 쓰는 키를 먼저 보여 같은 서류에 같은 키를 달게 한다
function reuseKeySuggestions() {
  const keys = new Set(['법인계좌사본', '사업자등록증', '해외거주증명서']);
  (META.cats || []).forEach((c) => (c.checklist || []).forEach((g) =>
    (g.items || []).forEach((it) => { if (it.reuse) keys.add(it.reuse); })));
  cmChecklist.forEach((g) => (g.items || []).forEach((it) => { if ((it.reuse || '').trim()) keys.add(it.reuse.trim()); }));
  return [...keys];
}

function bindCmChecklist() {
  // 글자를 칠 때마다 다시 그리면 커서가 튄다 — 값만 담고 화면은 그대로 둔다
  $$('#cmChecklist .dcb-title').forEach((el) =>
    el.addEventListener('input', () => { cmChecklist[+el.dataset.g].title = el.value; refreshPreview(); }));
  $$('#cmChecklist .dcb-label').forEach((el) =>
    el.addEventListener('input', () => { cmChecklist[+el.dataset.g].items[+el.dataset.i].label = el.value; refreshPreview(); }));
  $$('#cmChecklist .dcb-hint').forEach((el) =>
    el.addEventListener('input', () => { cmChecklist[+el.dataset.g].items[+el.dataset.i].hint = el.value; refreshPreview(); }));

  // 자료 옵션 — 필수/선택 · 여러 파일 · 이전 제출본 자동 불러오기
  const itemOf = (el) => cmChecklist[+el.dataset.g].items[+el.dataset.i];
  $$('#cmChecklist .dcb-req').forEach((el) =>
    el.addEventListener('change', () => { itemOf(el).required = el.checked; refreshPreview(); }));
  $$('#cmChecklist .dcb-multi').forEach((el) =>
    el.addEventListener('change', () => { itemOf(el).multiple = el.checked; refreshPreview(); }));
  $$('#cmChecklist .dcb-reuse').forEach((el) =>
    el.addEventListener('change', () => {
      const it = itemOf(el);
      // 켜면 자료명을 그대로 키로 넣어 둔다 — 대부분 그 이름 그대로 쓴다
      if (el.checked) {
        it.reuse = (it.reuse || it.label || '').trim() || '반복 서류';
        it.reusePer = it.reusePer || 'team';
      } else {
        delete it.reuse;
        delete it.reusePer;
      }
      renderCmChecklist();
    }));
  $$('#cmChecklist .dcb-reusekey').forEach((el) =>
    el.addEventListener('input', () => { itemOf(el).reuse = el.value; refreshPreview(); }));
  $$('#cmChecklist .dcb-reuseper').forEach((el) =>
    el.addEventListener('change', () => { itemOf(el).reusePer = el.value; refreshPreview(); }));

  // 줄이 늘고 주는 조작은 번호가 밀리므로 다시 그린다
  const focusLast = (gi) => {
    const rows = $$(`#cmChecklist .dcb-group:nth-child(${gi + 1}) .dcb-label`);
    if (rows.length) rows[rows.length - 1].focus();
  };
  $$('#cmChecklist .dcb-add').forEach((el) =>
    el.addEventListener('click', () => {
      const gi = +el.dataset.g;
      cmChecklist[gi].items.push({ label: '', hint: '', required: true });
      renderCmChecklist();
      focusLast(gi);
    }));
  $$('#cmChecklist .dcb-idel').forEach((el) =>
    el.addEventListener('click', () => {
      cmChecklist[+el.dataset.g].items.splice(+el.dataset.i, 1);
      renderCmChecklist();
    }));
  $$('#cmChecklist .dcb-gdel').forEach((el) =>
    el.addEventListener('click', () => {
      cmChecklist.splice(+el.dataset.g, 1);
      renderCmChecklist();
    }));
  const move = (gi, to) => {
    if (to < 0 || to >= cmChecklist.length) return;
    const [g] = cmChecklist.splice(gi, 1);
    cmChecklist.splice(to, 0, g);
    renderCmChecklist();
  };
  $$('#cmChecklist .dcb-gup').forEach((el) =>
    el.addEventListener('click', () => move(+el.dataset.g, +el.dataset.g - 1)));
  $$('#cmChecklist .dcb-gdown').forEach((el) =>
    el.addEventListener('click', () => move(+el.dataset.g, +el.dataset.g + 1)));
}

// 저장 직전 — 빈 줄·빈 묶음은 버린다 (적다 만 자리가 팀 화면에 나가지 않게)
function checklistClean() {
  return cmChecklist
    .map((g) => ({
      title: (g.title || '').trim(),
      items: (g.items || [])
        .map((it) => {
          const out = {
            label: (it.label || '').trim(),
            hint: (it.hint || '').trim(),
            required: it.required !== false,
            multiple: !!it.multiple,
          };
          const key = (it.reuse || '').trim();
          if (key) {
            out.reuse = key;
            out.reusePer = it.reusePer === 'person' ? 'person' : 'team';
          }
          return out;
        })
        .filter((it) => it.label),
    }))
    .filter((g) => g.items.length);
}

$('#cmAddGroup').addEventListener('click', () => {
  cmChecklist.push({ title: '', items: [{ label: '', hint: '', required: true }] });
  renderCmChecklist();
  const groups = $$('#cmChecklist .dcb-title');
  if (groups.length) groups[groups.length - 1].focus();
});

$('#addCatBtn').addEventListener('click', () => openCatModal(null));
// 창 닫기 — 살짝 가라앉으며 사라진 뒤 숨긴다
function closeModal(el) {
  if (!el.classList.contains('show') || el.classList.contains('closing')) return;
  el.classList.add('closing');
  setTimeout(() => el.classList.remove('show', 'closing'), 160);
}
$('#cmCancel').addEventListener('click', () => closeModal($('#catModal')));
$('#cmClose').addEventListener('click', () => closeModal($('#catModal')));
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  // 드롭다운이 열려 있으면 그것부터 닫히게 둔다
  if (document.querySelector('.xsel.open')) return;
  if ($('#dlModal').classList.contains('show')) closeModal($('#dlModal'));
  else if ($('#catModal').classList.contains('show')) closeModal($('#catModal'));
  else if ($('#afModal').classList.contains('show') && !afBusy) closeModal($('#afModal'));
});

// 편집 창 위쪽 구역 탭 — 누르면 그 구역으로, 스크롤하면 지금 구역에 불이 들어온다
function setCmNav(id) {
  $$('#cmNav [data-sec]').forEach((b) => b.classList.toggle('active', b.dataset.sec === id));
}
// 스크롤 칸 안에서의 구역 위치 (탭 높이만큼 빼서 제목이 탭 밑에 가리지 않게)
const cmSecTop = (sec) => {
  const box = $('#cmScroll');
  return box.scrollTop + sec.getBoundingClientRect().top - box.getBoundingClientRect().top - $('#cmNav').offsetHeight;
};
$$('#cmNav [data-sec]').forEach((b) => b.addEventListener('click', () => {
  $('#cmScroll').scrollTo({ top: Math.max(0, cmSecTop($('#' + b.dataset.sec)) - 4), behavior: 'smooth' });
  setCmNav(b.dataset.sec);
}));
$('#cmScroll').addEventListener('scroll', () => {
  const box = $('#cmScroll');
  const secs = $$('#cmScroll .cm-sec');
  // 끝까지 내리면 마지막 구역
  const atEnd = box.scrollTop + box.clientHeight >= box.scrollHeight - 4;
  const cur = atEnd ? secs[secs.length - 1] : secs.filter((s) => cmSecTop(s) <= box.scrollTop + 40).pop() || secs[0];
  setCmNav(cur.id);
}, { passive: true });

// ---- 증빙 제출 기한만 바꾸는 작은 창 ----
let dlCat = null;
const addDays = (ymd, n) => {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const endOfMonth = (ymd, plus) => {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + plus + 1, 0)).toISOString().slice(0, 10);
};
function dlQuickValue(q) {
  const t = todayKST();
  return { none: '', w1: addDays(t, 7), w2: addDays(t, 14), eom: endOfMonth(t, 0), neom: endOfMonth(t, 1) }[q];
}
function renderDlSummary() {
  const until = $('#dlUntil').value, from = $('#dlFrom').value;
  $$('#dlQuick [data-q]').forEach((b) => b.classList.toggle('on', dlQuickValue(b.dataset.q) === until));
  const box = $('#dlSummary');
  if (!until) {
    box.className = 'dl-summary';
    box.innerHTML = '<b>상시 열려 있어요</b><span>팀은 언제든 제출할 수 있어요.</span>';
    return;
  }
  const t = todayKST();
  const d = Math.round((new Date(until + 'T00:00:00Z') - new Date(t + 'T00:00:00Z')) / 864e5);
  const dt = new Date(until + 'T00:00:00Z');
  const wd = '일월화수목금토'[dt.getUTCDay()];
  const label = `${dt.getUTCFullYear()}년 ${dt.getUTCMonth() + 1}월 ${dt.getUTCDate()}일(${wd})까지`;
  const badge = d < 0 ? '마감됨' : d === 0 ? '오늘 마감' : `D-${d}`;
  box.className = 'dl-summary ' + (d < 0 ? 'closed' : 'open');
  box.innerHTML = `<b>${label}</b><span><em>${badge}</em>${from ? ` · ${esc(from)}부터 열림` : ''}</span>`;
}
function openDeadline(cat) {
  if (!cat) return;
  dlCat = cat;
  $('#dlTitle').textContent = `${cat.label} 제출 기한`;
  $('#dlUntil').value = cat.open_until || '';
  $('#dlFrom').value = cat.open_from || '';
  $('#dlErr').textContent = '';
  renderDlSummary();
  $('#dlModal').classList.add('show');
}
$$('#dlQuick [data-q]').forEach((b) => b.addEventListener('click', () => {
  $('#dlUntil').value = dlQuickValue(b.dataset.q);
  if (b.dataset.q === 'none') $('#dlFrom').value = '';
  $('#dlErr').textContent = '';
  renderDlSummary();
}));
['#dlUntil', '#dlFrom'].forEach((sel) => $(sel).addEventListener('input', () => { $('#dlErr').textContent = ''; renderDlSummary(); }));
$('#dlCancel').addEventListener('click', () => closeModal($('#dlModal')));
$('#dlModal').addEventListener('click', (e) => { if (e.target.id === 'dlModal') closeModal($('#dlModal')); });
$('#dlSave').addEventListener('click', async () => {
  const until = $('#dlUntil').value || null, from = $('#dlFrom').value || null;
  if (from && until && until < from) return ($('#dlErr').textContent = '마감일이 시작일보다 빨라요.');
  const btn = $('#dlSave');
  btn.disabled = true;
  try {
    await api('/api/admin/categories/' + dlCat.id, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ open_from: from, open_until: until }),
    });
    closeModal($('#dlModal'));
    toast(until ? `${dlCat.label} 기한을 저장했어요` : `${dlCat.label}을 상시 열림으로 바꿨어요`, 'good');
    loadCategories();
  } catch (e) { $('#dlErr').textContent = e.message; }
  finally { btn.disabled = false; }
});
$('#cmSave').addEventListener('click', async () => {
  $('#cmErr').textContent = '';
  const label = $('#cmLabel').value.trim();
  if (!label) return ($('#cmErr').textContent = '항목명을 입력하세요.');
  if (!cmFields.length) return ($('#cmErr').textContent = '필드를 최소 1개 추가하세요.');
  for (const f of cmFields) {
    if (!(f.label && f.label.trim())) return ($('#cmErr').textContent = '모든 필드의 라벨을 입력하세요.');
    if (!f.key) f.key = 'f' + Math.random().toString(36).slice(2, 7);
    if (!f.scope) f.scope = 'entry';
    if (f.type === 'select' && (!f.options || !f.options.length)) return ($('#cmErr').textContent = `드롭다운 필드 "${f.label}"의 옵션을 입력하세요.`);
    if (f.type === 'number' && f.config) {
      const cfg = f.config;
      const rules = Array.isArray(cfg.perPersonRules) ? cfg.perPersonRules : [];
      // 빈 줄은 조용히 버린다 (조건 추가만 하고 안 채운 경우)
      cfg.perPersonRules = rules.filter((r) => r && r.field && r.limit != null);
      if (!cfg.perPersonRules.length) delete cfg.perPersonRules;
      for (const r of cfg.perPersonRules || []) {
        const src = cmFields.find((x) => x.key === r.field);
        if (!src)
          return ($('#cmErr').textContent = `"${f.label}"의 조건이 가리키는 필드를 찾을 수 없습니다. 조건을 다시 선택하세요.`);
        if (src.scope !== f.scope)
          return ($('#cmErr').textContent = `"${f.label}"와 조건 필드 "${src.label}"의 공통/개별 설정이 달라 한도를 계산할 수 없습니다.`);
      }
      if ((cfg.perPersonRules || []).length && !cfg.perPersonLimit)
        return ($('#cmErr').textContent = `"${f.label}": 조건에 안 걸릴 때 쓸 기본 1인당 한도를 입력하세요.`);
      if (cfg.perPersonLimit && cfg.limit && cfg.limit < cfg.perPersonLimit)
        return ($('#cmErr').textContent = `"${f.label}": 팀 전체 한도가 1인당 한도보다 작습니다.`);
    }
  }
  // 자동 불러오기를 켜고 키를 비워 두면 조용히 꺼진다 — 저장 전에 짚어준다
  for (const g of cmChecklist)
    for (const it of g.items || [])
      if ((it.label || '').trim() && it.reuse != null && !String(it.reuse).trim())
        return ($('#cmErr').textContent = `"${it.label.trim()}"의 재사용 키를 입력하세요. (자동 불러오기를 쓰지 않으려면 체크를 끄세요)`);
  const from = $('#cmOpenFrom').value || null, until = $('#cmOpenUntil').value || null;
  if (from && until && until < from) return ($('#cmErr').textContent = '제출 마감일이 시작일보다 빠릅니다.');
  const body = {
    label, icon: $('#cmIcon').value,
    repeat_enabled: $('#cmRepeat').checked,
    repeat_label: $('#cmRepeatLabel').value || '대상자',
    repeat_max: Number($('#cmRepeatMax').value) || 1,
    team_visible: $('#cmTeamVisible').checked,
    open_from: from, open_until: until,
    notice: $('#cmNotice').value.trim() || null,
    checklist: checklistClean(),
    fields: cmFields,
  };
  try {
    if (editingCatId) await api('/api/admin/categories/' + editingCatId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    else await api('/api/admin/categories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    closeModal($('#catModal'));
    toast(editingCatId ? '항목 수정됨' : '항목 추가됨', 'good');
    loadCategories();
  } catch (e) { $('#cmErr').textContent = e.message; }
});
async function deleteCat(id) {
  const cat = META.cats.find((c) => c.id === id);
  const ok = await UI.confirm({ title: '항목 삭제', message: `"${cat.label}" 항목을 삭제할까요? 제출 건이 있으면 삭제할 수 없습니다.`, confirmText: '삭제', danger: true, icon: ICONS.trash });
  if (!ok) return;
  try { await api('/api/admin/categories/' + id, { method: 'DELETE' }); toast('항목 삭제됨', 'good'); loadCategories(); }
  catch (e) { toast(e.message, 'bad'); }
}

// ===== 보안 로그(감사 로그) =====
const AUDIT_LABEL = {
  view_devlog_file: '개발 로그 원본 열람', resolve_devlog: '개발 로그 확인 완료',
  login_success: '로그인 성공', login_fail: '로그인 실패', login_blocked: '로그인 차단(시도 과다)',
  export_csv: 'CSV 내보내기', update_status: '상태 변경', delete_submission: '증빙 삭제',
  delete_team: '팀 삭제', regenerate_link: '링크 재발급', delete_category: '항목 삭제',
  view_file: '파일 열람', force_logout_all: '전체 강제 로그아웃', change_password: '비밀번호 변경',
  approve_plan_change: '사업(협약) 변경 승인', fix_plan_change: '사업(협약) 변경 보완요청',
  approve_letter: '협약 변경 공문 승인', fix_letter: '협약 변경 공문 보완요청',
  update_executed: '집행액 수정', submit_access: '팀별 제출 권한 변경',
};
const AUDIT_CLASS = {
  login_fail: 'warn', login_blocked: 'bad',
  delete_submission: 'bad', delete_team: 'bad', delete_category: 'bad',
  export_csv: 'warn', force_logout_all: 'bad', change_password: 'bad',
};
let auPage = 1;
const AUDIT_SIZE = 50;
async function loadAudit() {
  const t = $('#auditTable');
  t.innerHTML = '<tr><td class="muted" style="padding:14px">불러오는 중…</td></tr>';
  try {
    const { entries, total, page, pageSize } = await api('/api/admin/audit?page=' + auPage);
    renderPager($('#auditPager'), { page: page || auPage, pageSize: pageSize || AUDIT_SIZE, total: total || 0, go: (n) => { auPage = n; loadAudit(); } });
    if (!entries.length) { t.innerHTML = '<tr><td class="muted" style="padding:14px">기록이 없습니다.</td></tr>'; return; }
    const head = '<tr><th>시각</th><th>행위</th><th>관리자</th><th>대상</th><th>IP</th></tr>';
    const rows = entries.map((e) => {
      const when = new Date(e.at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
      const cls = AUDIT_CLASS[e.action] || '';
      const meta = e.meta && Object.keys(e.meta).length ? ` <span class="muted">${esc(JSON.stringify(e.meta))}</span>` : '';
      return `<tr>
        <td class="au-when">${esc(when)}</td>
        <td><span class="au-badge ${cls}">${esc(AUDIT_LABEL[e.action] || e.action)}</span></td>
        <td>${esc(e.actor || '—')}</td>
        <td class="au-target">${esc(e.target || '—')}${meta}</td>
        <td class="au-ip">${esc(e.ip || '—')}</td>
      </tr>`;
    }).join('');
    t.innerHTML = head + rows;
  } catch (e) {
    t.innerHTML = `<tr><td class="bad" style="padding:14px">${esc(e.message)}</td></tr>`;
  }
}
$('#auditRefresh').addEventListener('click', () => { auPage = 1; loadAudit(); });

// ----- 개발 로그: 팀의 PDF 불러오기 결과 -----
// 서버가 보안 로그와 같은 audit_log 에서 pdf_read_* 만 골라 준다 (kind=dev).
var auTab = 'security'; // var — 메뉴 activate() 가 이 줄보다 먼저 불릴 수 있다
var devPage = 1;
function goAuTab(tab) {
  auTab = tab === 'dev' ? 'dev' : 'security';
  $$('#auTabs .ti-tab').forEach((b) => {
    const on = b.dataset.au === auTab;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', on ? 'true' : 'false');
  });
  $('#auSecurity').hidden = auTab !== 'security';
  $('#auDev').hidden = auTab !== 'dev';
  if (auTab === 'dev') { devPage = 1; loadDevLog(); } else { auPage = 1; loadAudit(); }
}
$$('#auTabs .ti-tab').forEach((b) => b.addEventListener('click', () => goAuTab(b.dataset.au)));

// 색은 셋만 — 정상은 회색으로 가라앉히고, 확인 필요(파랑) · 못 읽음(빨강)만 눈에 띄게
const DEV_RESULT = {
  pdf_read_ok: ['quiet', '정상'],
  pdf_read_warn: ['', '확인 필요'],
  pdf_read_fail: ['bad', '못 읽음'],
};
// 금액은 짧게 — 1,200,000 → 120만 · 270,000,000 → 2.7억
function devWon(n) {
  const v = Number(n) || 0;
  if (v >= 1e8) return `${Math.round(v / 1e7) / 10}억`;
  if (v >= 1e4) return `${Math.round(v / 1e4).toLocaleString('ko-KR')}만`;
  return `${v.toLocaleString('ko-KR')}원`;
}
// 한 줄의 "빠진 곳" — 무엇을 확인하면 되는지 문장으로
function devDetail(e) {
  const m = e.meta || {};
  if (e.action === 'pdf_read_fail') return [esc((m.error && m.error.message) || 'PDF 를 읽지 못했어요')];
  const sec = (k) => {
    const s = window.PlanDoc && window.PlanDoc.SECTIONS.find((x) => x.key === k);
    return s ? s.label : k;
  };
  const row = (k) => {
    const r = window.BudgetSheet && window.BudgetSheet.ROW_BY_KEY[k];
    return r ? r.item : k;
  };
  const out = [];
  if (m.empty && m.empty.length) out.push(`본문 빈 칸: <b>${esc(m.empty.map(sec).join(', '))}</b>`);
  if (m.budget === 'none') out.push('<b>[별첨] 표를 찾지 못함</b>');
  if (m.budget === 'error') out.push(`<b>[별첨] 표 읽기 오류</b> ${esc(m.budgetError || '')}`);
  if (m.unknown && m.unknown.length)
    out.push(`넣지 못한 세목: <b>${esc(m.unknown.map((u) => `${u.item} ${devWon(u.sum)}`).join(', '))}</b>`);
  if (m.pdfTotal != null && m.readTotal != null && m.pdfTotal !== m.readTotal)
    // 차이가 작으면 줄인 금액(2.7억)으로는 같아 보인다 — 여기만 원 단위로
    out.push(`합계 다름: PDF <b>${esc(Number(m.pdfTotal).toLocaleString('ko-KR'))}원</b> · 읽은 값 <b>${esc(Number(m.readTotal).toLocaleString('ko-KR'))}원</b>`);
  if (!out.length) out.push('모두 들어감');
  if (m.check && m.check.length)
    out.push(`<span class="muted">한 줄로 넣은 세목: ${esc(m.check.map(row).join(', '))} (금액은 맞음)</span>`);
  return out;
}
// 원본 칸 — 문제가 있던 줄만. 원본 보기(드라이브에 보관 중일 때) · [확인 완료](원본을 휴지통으로)
const devDay = (iso) => new Date(iso).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' });
function devOriginal(e) {
  if (e.action === 'pdf_read_ok') return '<span class="muted">—</span>';
  const m = e.meta || {};
  const o = m.original;
  if (m.resolved) return `<span class="muted">확인 완료 · ${esc(devDay(m.resolved.at))}${o ? '<br />원본 지움' : ''}</span>`;
  let file = '<span class="muted">원본 없음</span>';
  if (o && !o.removedAt)
    file = `<a class="btn ghost sm" href="/api/admin/dev-log/${encodeURIComponent(e.id)}/file" target="_blank" rel="noopener">원본 보기</a>`;
  else if (o && o.removedBy === 'expire') file = '<span class="muted">30일 지나 지움</span>';
  return `${file}<button class="btn ghost sm" type="button" data-devresolve="${esc(e.id)}">확인 완료</button>`;
}
async function resolveDev(id) {
  const ok = await UI.confirm({
    title: '확인 완료로 표시할까요?',
    message: '보관해 둔 원본 PDF 는 구글 드라이브 <b>휴지통</b>으로 옮겨져요 (30일 안에는 드라이브에서 되살릴 수 있어요).<br />어디가 빠졌는지 적힌 기록은 그대로 남아요.',
    confirmText: '확인 완료',
  });
  if (!ok) return;
  try {
    await api(`/api/admin/dev-log/${encodeURIComponent(id)}/resolve`, { method: 'POST' });
    toast('확인 완료로 표시했어요', 'good');
    loadDevLog();
  } catch (err) {
    toast(err.message, 'bad');
  }
}
$('#devTable').addEventListener('click', (ev) => {
  const b = ev.target.closest && ev.target.closest('[data-devresolve]');
  if (b) resolveDev(b.dataset.devresolve);
});
const DEV_SIZE = 50;
async function loadDevLog() {
  const t = $('#devTable');
  t.innerHTML = '<tr><td class="muted" style="padding:14px">불러오는 중…</td></tr>';
  try {
    const only = $('#devProblems').checked ? '&problems=1' : '';
    const { entries, total, page, pageSize } = await api(`/api/admin/audit?kind=dev&page=${devPage}${only}`);
    renderPager($('#devPager'), { page: page || devPage, pageSize: pageSize || DEV_SIZE, total: total || 0, go: (n) => { devPage = n; loadDevLog(); } });
    if (!entries.length) {
      t.innerHTML = `<tr><td class="muted" style="padding:14px">${only ? '문제가 있었던 불러오기가 없어요.' : '아직 기록이 없어요.'}</td></tr>`;
      return;
    }
    const head = '<tr><th>시각</th><th>팀</th><th>파일</th><th>결과</th><th>확인할 곳</th><th>원본</th></tr>';
    const bare = (s) => String(s || '').toLowerCase().replace(/[^0-9a-z가-힣]/g, '');
    const rows = entries.map((e) => {
      const m = e.meta || {};
      const when = new Date(e.at).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
      const [cls, label] = DEV_RESULT[e.action] || ['', e.action];
      // PDF 에 적힌 팀명이 우리 팀과 다르면 — 다른 팀 파일을 올렸을 수 있다
      const other = m.pdfTeam && m.team && !bare(m.pdfTeam).includes(bare(m.team)) && !bare(m.team).includes(bare(m.pdfTeam))
        ? `<div class="muted">PDF 팀명: ${esc(m.pdfTeam)}</div>` : '';
      const size = m.file && m.file.size ? ` <span class="muted">${Math.max(1, Math.round(m.file.size / 1024))}KB</span>` : '';
      return `<tr>
        <td class="au-when">${esc(when)}</td>
        <td>${esc(m.team || e.target || '—')}${other}</td>
        <td class="au-target">${esc((m.file && m.file.name) || '—')}${size}</td>
        <td><span class="au-badge ${cls}">${esc(label)}</span></td>
        <td class="au-target">${devDetail(e).join('<br />')}</td>
        <td class="dev-act">${devOriginal(e)}</td>
      </tr>`;
    }).join('');
    t.innerHTML = head + rows;
  } catch (e) {
    t.innerHTML = `<tr><td class="bad" style="padding:14px">${esc(e.message)}</td></tr>`;
  }
}
$('#devRefresh').addEventListener('click', () => { devPage = 1; loadDevLog(); });
$('#devProblems').addEventListener('change', () => { devPage = 1; loadDevLog(); });

// ----- 보안 조치: 전체 강제 로그아웃 -----
$('#forceLogoutBtn').addEventListener('click', async () => {
  const ok = await UI.confirm({
    title: '모든 기기에서 로그아웃',
    message: '지금까지 발급된 모든 관리자 세션이 즉시 무효화됩니다. 본인도 재로그인해야 합니다. 계속할까요?',
    confirmText: '전체 로그아웃', danger: true, icon: ICONS.logout,
  });
  if (!ok) return;
  try {
    await api('/api/admin/force-logout', { method: 'POST' });
    toast('모든 세션을 종료했어요. 다시 로그인해주세요.', 'undo');
    setTimeout(showLogin, 900);
  } catch (e) { toast(e.message, 'bad'); }
});

// ----- 보안 조치: 비밀번호 변경 -----
$('#changePwBtn').addEventListener('click', () => {
  ['#pwCurrent', '#pwNew', '#pwNew2'].forEach((s) => ($(s).value = ''));
  $('#pwErr').textContent = '';
  $('#pwModal').classList.add('show');
});
$('#pwCancel').addEventListener('click', () => $('#pwModal').classList.remove('show'));
$('#pwSave').addEventListener('click', async () => {
  $('#pwErr').textContent = '';
  const cur = $('#pwCurrent').value, nw = $('#pwNew').value, nw2 = $('#pwNew2').value;
  if (nw.length < 10) return ($('#pwErr').textContent = '새 비밀번호는 10자 이상이어야 합니다.');
  if (nw !== nw2) return ($('#pwErr').textContent = '새 비밀번호가 서로 일치하지 않습니다.');
  const btn = $('#pwSave'); btn.disabled = true; btn.textContent = '변경 중...';
  try {
    await api('/api/admin/change-password', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currentPassword: cur, newPassword: nw }),
    });
    $('#pwModal').classList.remove('show');
    toast('비밀번호를 변경했어요. 다시 로그인해주세요.', 'good');
    setTimeout(showLogin, 900);
  } catch (e) { $('#pwErr').textContent = e.message; }
  finally { btn.disabled = false; btn.textContent = '변경'; }
});

// ===== 상단바 알림 =====
// 이미 있는 API 다섯 개를 모아 AdminNoti.summarize 로 한 줄씩 요약한다.
// 결정이 필요한 것(변경신청·권한 요청·미답변·명단 변경)은 처리해야 사라지고,
// 새 증빙은 알림을 열어보면 배지에서 빠진다(목록에는 7일 동안 남는다).
const NOTI_SEEN_KEY = 'ktp_adm_noti_seen';
// 서버가 밀어주는 통로가 없어 짧게 물어본다 — 15초면 "방금 들어왔다" 로 느껴진다
const NOTI_POLL_MS = 15e3;
const POP_MS = 7000; // 팝업이 떠 있는 시간 (마우스를 올리면 멈춘다)
const POP_MAX = 3; // 한 번에 쌓아 두는 팝업 수 — 넘치면 한 장으로 묶는다
let notiTimer = null;
let notiLast = null;
let notiPrevIds = null; // 지난번에 본 알림 id — 처음 한 번은 기준선만 잡는다
const notiSeenAt = () => { try { return Number(localStorage.getItem(NOTI_SEEN_KEY)) || 0; } catch { return 0; } };
const notiMarkSeen = () => { try { localStorage.setItem(NOTI_SEEN_KEY, String(Date.now())); } catch {} };

async function loadNoti() {
  if (!window.AdminNoti) return;
  const [plans, reqs, roster, qna, subs] = await Promise.all([
    refreshPlanDot(),
    refreshRequestDot(),
    api('/api/admin/team-changes').catch(() => ({ events: [], count: 0 })),
    QNA_ON ? api('/api/admin/qna/pending-count').catch(() => ({ pendingCount: 0 })) : { pendingCount: 0 },
    api('/api/admin/submissions?status=submitted&pageSize=100').catch(() => ({ submissions: [] })),
  ]);
  notiLast = AdminNoti.summarize({
    plans: plans.changes, requests: reqs.requests, roster,
    qna: { on: QNA_ON, pending: qna.pendingCount },
    submissions: subs.submissions, seenAt: notiSeenAt(),
    teamName: (id) => (teamById(id) || {}).name || String(id),
    catLabel: (id) => (catById(id) || {}).label || id,
  });
  const fresh = AdminNoti.fresh(notiPrevIds, notiLast.events);
  notiPrevIds = new Set(notiLast.events.map((e) => e.id));
  paintNoti();
  if (fresh.length) showPops(fresh);
}

// ---- 오른쪽 아래 팝업 ----
function showPops(list) {
  const box = $('#admPops');
  const shown = list.length > POP_MAX ? list.slice(0, POP_MAX - 1) : list;
  shown.forEach((e) => pushPop(e));
  if (list.length > shown.length) {
    pushPop({ id: 'more', tab: null, icon: 'bell', title: '새 알림', text: `외 ${list.length - shown.length}건이 더 있어요 — 눌러서 알림 열기` });
  }
  // 오래된 것부터 밀어낸다
  while (box.children.length > POP_MAX) box.firstElementChild.remove();
}
function pushPop(e) {
  const el = document.createElement('div');
  el.className = 'adm-pop';
  el.setAttribute('role', 'status');
  // macOS 알림 배너 순서 — 앱 이름 · 시간 / 굵은 제목 / 본문
  el.innerHTML = `
    <span class="adm-pop-ic">${ICONS[e.icon] || ICONS.bell}</span>
    <span class="adm-pop-main">
      <span class="adm-pop-app"><span>KTP운영사무국</span><i>${esc(e.at ? AdminNoti.ago(e.at, Date.now()) : '방금')}</i></span>
      <b>${esc(e.title)}</b>
      <span class="adm-pop-text">${esc(e.text)}</span>
    </span>
    <button type="button" class="adm-pop-x" aria-label="닫기">${ICONS.close}</button>`;
  const kill = () => {
    if (el.classList.contains('out')) return;
    el.classList.add('out');
    setTimeout(() => el.remove(), 320);
  };
  // 남은 시간 — 마우스를 올려 읽는 동안은 줄어들지 않는다
  let left = POP_MS, t0 = Date.now(), timer = setTimeout(kill, left);
  el.addEventListener('mouseenter', () => { clearTimeout(timer); left -= Date.now() - t0; });
  el.addEventListener('mouseleave', () => { t0 = Date.now(); timer = setTimeout(kill, Math.max(800, left)); });
  el.querySelector('.adm-pop-x').addEventListener('click', (ev) => { ev.stopPropagation(); kill(); });
  el.addEventListener('click', (ev) => {
    // 문서 전체의 "바깥 클릭이면 알림 닫기" 까지 올라가면 방금 연 알림이 바로 닫힌다
    ev.stopPropagation();
    kill();
    if (!e.tab) { openNoti(); return; }
    if (e.tab === 'archive') resetArchiveFilters();
    if (e.tab === 'budgetmgmt') goBmTab('queue'); // 변경신청 알림 — 검토 대기에서 처리한다
    activate(e.tab);
  });
  $('#admPops').appendChild(el);
}

function paintNoti() {
  if (window.AWork) AWork.paint(); // 변경신청·질문 건수는 알림과 같은 데이터를 쓴다
  const { items, badge } = notiLast || { items: [], badge: 0 };
  const n = $('#admBellN');
  n.textContent = badge > 99 ? '99+' : String(badge);
  n.classList.toggle('hidden', !badge);
  $('#admBell').classList.toggle('has', badge > 0);
  const todo = items.filter((i) => i.act).reduce((s, i) => s + i.count, 0);
  $('#admNotiSum').textContent = todo ? `처리할 일 ${todo}건` : '';
  $('#admNotiBody').innerHTML = items.length
    ? items.map((i) => `
      <button type="button" class="adm-noti-item${i.act ? ' act' : ''}${i.fresh ? ' fresh' : ''}" data-go="${esc(i.tab)}" data-key="${esc(i.key)}">
        <span class="adm-noti-ic ${esc(i.key)}">${ICONS[i.icon] || ''}</span>
        <span class="adm-noti-main">
          <span class="adm-noti-line">
            <b>${esc(i.title)}</b>
            <span class="adm-noti-n">${i.count > 99 ? '99+' : i.count}</span>
            <span class="adm-noti-st">${esc(i.state)}</span>
          </span>
          <span class="adm-noti-detail">${esc(i.detail)}</span>
        </span>
        <span class="adm-noti-at">${esc(i.ago)}${i.fresh ? `<i class="adm-noti-new">새 ${i.fresh}</i>` : ''}</span>
      </button>`).join('')
    : `<div class="adm-noti-empty">${ICONS.checkCircle}<b>모두 처리했어요</b><span>새로 들어온 요청이 없어요</span></div>`;
  $$('#admNotiBody [data-go]').forEach((b) => b.addEventListener('click', () => {
    closeNoti();
    if (b.dataset.go === 'archive') resetArchiveFilters();
    if (b.dataset.go === 'budgetmgmt') goBmTab('queue');
    activate(b.dataset.go);
  }));
}

function openNoti() {
  $('#admNotiPop').hidden = false;
  $('#admBell').setAttribute('aria-expanded', 'true');
  $('#admBell').classList.add('open');
  // 연 순간의 목록(새 표시 포함)은 그대로 보여주고, 배지만 "봤음" 으로 내린다
  loadNoti().then(() => {
    notiMarkSeen();
    if (notiLast) {
      const badge = notiLast.items.reduce((s, i) => s + (i.act ? i.count : 0), 0);
      $('#admBellN').textContent = badge > 99 ? '99+' : String(badge);
      $('#admBellN').classList.toggle('hidden', !badge);
      $('#admBell').classList.toggle('has', badge > 0);
    }
  });
}
function closeNoti() {
  $('#admNotiPop').hidden = true;
  $('#admBell').setAttribute('aria-expanded', 'false');
  $('#admBell').classList.remove('open');
}
$('#admBell').addEventListener('click', (e) => {
  e.stopPropagation();
  if ($('#admNotiPop').hidden) openNoti(); else closeNoti();
});
$('#admNotiRefresh').addEventListener('click', (e) => { e.stopPropagation(); loadNoti(); });
document.addEventListener('click', (e) => {
  if (!$('#admNotiPop').hidden && !e.target.closest('.adm-noti')) closeNoti();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('#admNotiPop').hidden) { closeNoti(); $('#admBell').focus(); }
});

function startNoti() {
  loadNoti();
  clearInterval(notiTimer);
  notiTimer = setInterval(() => { if (!document.hidden) loadNoti(); }, NOTI_POLL_MS);
}

// ===== 부팅 =====
async function boot() {
  const me = await api('/api/admin/me');
  if (!me.admin) return showLogin();
  showApp();
  QNA_ON = !!me.qnaEnabled;
  $('#aqSoon').hidden = QNA_ON;
  $('#aqBoard').hidden = !QNA_ON;
  if (!QNA_ON) {
    const t = document.querySelector('.adm-nav [data-tab="qna"]');
    if (t && !t.querySelector('.ws-soon')) t.insertAdjacentHTML('beforeend', '<span class="ws-soon">준비중</span>');
    // 관리자 화면은 .input-ic 만 아이콘을 채우므로 여기서 직접 넣는다
    const ic = $('#aqSoon .soon-ic');
    if (ic && window.ICONS) ic.innerHTML = ICONS.chat || '';
  }
  $('#adminBadge').textContent = 'KTP운영사무국 · ' + me.admin.email;
  // 데이터 로드 실패(예: DB 미설정으로 인한 503)는 인증 문제와 무관하므로
  // 로그인 화면으로 되돌리지 않고, 앱 화면은 유지한 채 안내만 표시한다.
  try {
    const t = await api('/api/admin/teams'); META.teams = t.teams || [];
    await loadDashboard();
    fillFilters();
    loadDriveFolderBtn();
    refreshTeamDot(); // 팀이 명단을 바꿨으면 [팀 관리] 탭에 빨간불
    if (QNA_ON && window.AQNA) AQNA.refreshBadge(); // 미답변 질문 개수 배지
    startNoti(); // 상단바 알림 — 처리할 일 요약
    // 새 화면에서 넘어올 때 /admin/classic#qna 처럼 탭을 지정한다
    const want = location.hash.slice(1);
    if (PAGE_HEAD[want] && want !== 'dashboard') activate(want);
    // 끼워진 상태에서 바깥 메뉴가 탭을 바꾸면 주소의 # 만 바뀐다
    window.addEventListener('hashchange', () => {
      const h = location.hash.slice(1);
      if (PAGE_HEAD[h]) activate(h);
    });
    // 새 화면의 사업비 메뉴가 문서 하나(?doc=team:ID | pkg:ID) 또는 안쪽 탭 하나(?bm=letters)만 끼워 보일 때
    const sp = new URLSearchParams(location.search);
    if (EMBED && (sp.get('doc') || sp.get('bm'))) {
      activate('budgetmgmt');
      if (sp.get('bm')) {
        document.documentElement.classList.add('bmonly');
        goBmTab(sp.get('bm'));
        if (sp.get('af')) openAutofill();
      }
      if (sp.get('doc')) {
        document.documentElement.classList.add('docmode');
        const [kind, ...rest] = sp.get('doc').split(':');
        (kind === 'pkg' ? openPackage : openOfficial)(rest.join(':'), sp.get('tab') || undefined);
      }
    }
  } catch (e) {
    META.teams = META.teams || [];
    toast(e.message || '데이터를 불러오지 못했습니다', 'err');
  }
}
// 아카이브의 "드라이브 폴더" 버튼 — 구글드라이브 연결 시에만 표시
async function loadDriveFolderBtn() {
  const btn = $('#driveFolderBtn');
  if (!btn) return;
  try {
    const { url } = await api('/api/admin/drive-folder');
    if (url) {
      btn.href = url;
      btn.innerHTML = (window.ICONS ? ICONS.folder : '') + '<span>구글드라이브에서 보기</span>'
        + (window.ICONS ? `<span class="tds-out">${ICONS.external}</span>` : '');
      btn.classList.remove('hidden');
    } else btn.classList.add('hidden');
  } catch { btn.classList.add('hidden'); }
}
// 정적 버튼/입력 아이콘 주입 (핸들러는 유지됨 — innerHTML 교체는 자식만 갱신)
(function injectIcons() {
  if (!window.ICONS) return;
  $$('.input-ic[data-ic], .ws-navic[data-ic], .adm-bell-ic[data-ic], #panel-archive [data-ic]').forEach((el) => {
    el.innerHTML = ICONS[el.dataset.ic] || '';
  });
  const re = $('#admNotiRefresh');
  if (re) re.innerHTML = ICONS.refresh;
  const tg = $('#pwToggle');
  if (tg) {
    tg.innerHTML = ICONS.eye;
    tg.addEventListener('click', () => {
      const pw = $('#password');
      const show = pw.type === 'password';
      pw.type = show ? 'text' : 'password';
      tg.innerHTML = show ? ICONS.eyeoff : ICONS.eye;
      tg.setAttribute('aria-label', show ? '비밀번호 숨기기' : '비밀번호 표시');
      pw.focus();
    });
  }
})();

(async function init() {
  try { const me = await api('/api/admin/me'); if (me.admin) await boot(); else showLogin(); }
  catch { showLogin(); }
})();
