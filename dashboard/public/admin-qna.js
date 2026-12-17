'use strict';

/* 질의응답(Q&A) — 운영사무국 화면.
   팀 화면과 달리 어느 팀이 썼는지 실명으로 보이고, 공식답변·고정·삭제와
   카테고리·게시판 공지 관리를 한다.
   admin.js 가 먼저 로드되어 $ / esc / api / toast / ICONS / renderNote 를 제공한다. */
(function () {
  const el = (s, root = document) => root.querySelector(s);
  const ic = (k) => (window.ICONS ? window.ICONS[k] || '' : '');

  let CATS = [];
  let STATUSES = []; // 진행 단계 정의 — '진행 단계' 서브탭에서 우리가 만든다
  let VIEW = 'list'; // list | detail
  let CURRENT = null;
  // view: 'list'(표) | 'board'(상태 보드) | 'team'(팀 화면과 같은 UI)
  const state = { q: '', category: '', status: 'all', sort: 'waiting', team: '', page: 1, view: 'list' };

  const MAX_MB = 3, MAX_N = 5; // 서버(lib/qnaRoutes.js) 한도와 같게
  const OK_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  // 팀 화면처럼 올리기 전에 줄인다. 폰 사진(5~10MB)을 그냥 거절하면 답변을 못 단다.
  // already = 이미 붙어 있는 장수(수정할 때 남겨둔 기존 사진)
  async function pickImages(files, picked, already) {
    for (const f of files) {
      if ((already || 0) + picked.length >= MAX_N) { toast(`이미지는 최대 ${MAX_N}장까지 올릴 수 있어요.`, 'err'); break; }
      if (!OK_TYPES.includes(f.type)) { toast(`"${f.name}" 은(는) 올릴 수 없는 형식이에요. JPG · PNG · GIF · WEBP 만 가능합니다.`, 'err'); continue; }
      const small = window.UI ? await UI.shrinkImage(f) : f;
      if (small.size > MAX_MB * 1024 * 1024) {
        toast(`"${f.name}" 은(는) 줄여도 ${(small.size / 1024 / 1024).toFixed(1)}MB로 최대 ${MAX_MB}MB를 넘어요.`, 'err');
        continue;
      }
      picked.push(small);
    }
  }

  function when(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });
  }

  const AV = ['#3182F6', '#1B64DA', '#194AA6', '#4E5968', '#333D4B', '#F04452', '#E42939', '#6B7684'];
  function avatar(author, small) {
    if (author.isAdmin) return `<span class="qav${small ? ' sm' : ''} admin" title="KTP운영사무국 공식">${ic('verified')}</span>`;
    const n = author.nickname || '?';
    let h = 0;
    for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
    const initial = (n.split(/\s+/).pop() || n)[0] || '?';
    return `<span class="qav${small ? ' sm' : ''}" style="background:${AV[h % AV.length]}">${esc(initial)}</span>`;
  }

  // ---- 진행 상태 (팀 화면 public/qna.js 와 같은 마크업 — CSS 를 공유한다) ----
  const stOf = (p) => p.status || { label: p.answered ? '답변완료' : '접수완료', tone: 'blue', kind: 'step', isDone: !!p.answered };
  function statusBadge(p) {
    const s = stOf(p);
    return `<span class="q-st tone-${esc(s.tone || 'blue')}${s.isDone ? ' is-done' : ''}">
      ${s.isDone ? ic('check') : '<i class="q-st-dot"></i>'}${esc(s.label)}</span>`;
  }

  // 팀에게 보이는 트래커를 그대로 — 단계를 옮기기 전에 어떻게 읽힐지 보고 누르게 한다
  // only: 이 글이 거치는 단계 id 목록 (안 주면 전체). 관리자 화면은 체크박스를 켜고 끌 때마다
  // 이걸 바꿔 넘겨 팀에게 보일 모습을 미리 보여준다.
  function tracker(p, flow, events, only) {
    const s = stOf(p);
    const pick = only && only.length ? new Set(only) : null;
    const steps = (flow || []).filter((x) =>
      x.kind === 'step' && (!pick || pick.has(x.id) || x.id === s.id));
    if (!steps.length) return '';
    // 시각은 처음 닿은 때, 설명은 그 단계에서 마지막으로 적은 것
    const at = {};
    const past = {};
    (events || []).forEach((e) => {
      if (!at[e.statusId]) at[e.statusId] = e.at;
      if (e.note) past[e.statusId] = { note: e.note, at: e.at };
    });
    const note = (s.note || '').trim();

    if (s.kind === 'terminal') {
      return `<section class="qtk qtk-stop tone-${esc(s.tone || 'grey')}">
        <div class="qtk-stop-head">${ic('alert')}<b>${esc(s.label)}</b>${s.at ? `<i>${when(s.at)}</i>` : ''}</div>
        ${note ? `<p class="qtk-stop-note">${esc(note)}</p>` : ''}
      </section>`;
    }
    const cur = Math.max(0, steps.findIndex((x) => x.id === s.id));
    const noteOf = (x, i) => (i === cur ? { note, at: s.at } : (i < cur ? past[x.id] : null));
    const log = steps.map((x, i) => ({ x, i, n: noteOf(x, i) }))
      .filter((r) => r.n && r.n.note).reverse();

    return `<section class="qtk" style="--qtk-n:${steps.length}">
      <ol class="qtk-steps">
        ${steps.map((x, i) => {
          const k = i < cur ? 'is-past' : i === cur ? 'is-now' : 'is-next';
          const t = i <= cur ? at[x.id] : null; // 아직 안 온 단계엔 시각을 쓰지 않는다

          return `<li class="qtk-step ${k} tone-${esc(x.tone || 'blue')}">
            <span class="qtk-dot"></span>
            <b class="qtk-name">${esc(x.label)}</b>
            <i class="qtk-at">${t ? when(t) : ''}</i>
          </li>`;
        }).join('')}
      </ol>
      ${log.length ? `<ul class="qtk-log">
        ${log.map((r) => `<li${r.i === cur ? ' class="is-now"' : ''}>
          <b>${esc(r.x.label)}</b><i>${r.n.at ? when(r.n.at) : ''}</i>
          <span>${esc(r.n.note)}</span>
        </li>`).join('')}
      </ul>` : ''}
    </section>`;
  }

  function thumbs(images) {
    if (!images || !images.length) return '';
    return `<div class="qna-thumbs">${images
      .map((im) => `<a class="qna-thumb" href="${esc(im.url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(im.url)}" alt="" loading="lazy" /></a>`)
      .join('')}</div>`;
  }

  // ============ 서브탭 ============
  function initSubTabs() {
    document.querySelectorAll('.aq-tab').forEach((b) =>
      b.addEventListener('click', () => {
        document.querySelectorAll('.aq-tab').forEach((x) => x.classList.toggle('active', x === b));
        const k = b.dataset.aq;
        el('#aqPosts').classList.toggle('hidden', k !== 'posts');
        el('#aqSteps').classList.toggle('hidden', k !== 'steps');
        el('#aqCats').classList.toggle('hidden', k !== 'cats');
        el('#aqNotices').classList.toggle('hidden', k !== 'notices');
        if (k === 'steps') loadSteps();
        if (k === 'cats') loadCats();
        if (k === 'notices') loadNotices();
        if (k === 'posts') loadList();
      }));
  }

  // ============ 배지 ============
  async function refreshBadge() {
    try {
      const d = await api('/api/admin/qna/pending-count');
      paintBadge(d.pendingCount);
    } catch {}
  }
  function paintBadge(n) {
    const b = el('#qnaPending');
    if (!b) return;
    b.textContent = n > 99 ? '99+' : String(n);
    b.classList.toggle('hidden', !n);
  }

  // ============ 질문 목록 ============
  async function loadList() {
    VIEW = 'list';
    CURRENT = null;
    try {
      const v = localStorage.getItem('ktp_aqna_view');
      if (v === 'list' || v === 'board' || v === 'team') state.view = v;
    } catch {}
    const box = el('#aqPosts');
    // 검색·필터로 다시 받아올 때는 뼈대로 갈아치우지 않는다 —
    // 갈아치우면 검색칸이 사라져 치던 글자와 커서를 잃는다.
    const first = !el('#aqQ');
    if (first) box.innerHTML = '<div class="qna-skel"><i></i><i></i><i></i><i></i></div>';
    else box.classList.add('is-busy');
    let d;
    try {
      const qs = new URLSearchParams({
        q: state.q, category: state.category, status: state.status,
        sort: state.sort, team: state.team, page: String(state.page),
      });
      d = await api('/api/admin/qna?' + qs);
    } catch (e) {
      box.classList.remove('is-busy');
      box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
      return;
    }
    box.classList.remove('is-busy');
    CATS = d.categories || [];
    STATUSES = d.statuses || [];
    paintBadge(d.pendingCount);
    renderList(box, d);
  }

  function renderList(box, d) {
    const teamOpts = ['<option value="">전체 팀</option>']
      .concat((META.teams || []).map((t) => `<option value="${esc(t.id)}">${esc(t.name)}</option>`))
      .join('');
    const catOpts = ['<option value="">전체 카테고리</option>']
      .concat(CATS.map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`))
      .join('');

    const html = `
      <div class="card">
        <div class="card-head split">
          <div class="ch-left">
            <h2>질문 · 답변</h2>
            <p class="hint">팀에게는 닉네임만 보이지만 여기서는 어느 팀인지 확인할 수 있습니다.
              답변을 달면 해당 팀 화면에 "새 답변" 표시가 뜹니다.</p>
          </div>
          <div class="ch-right">
            <button class="btn primary sm icon-btn" id="aqNew">${ic('plus')}<span>공지형 질문 작성</span></button>
          </div>
        </div>
        <div class="filters aq-tds">
          <!-- 필터 줄만 토스 스타일(회색 채움 검색 · 회색 칩) — 아카이브 상단과 같은 모양 -->
          <label class="tds-search aq-search">
            <span class="tds-search-ic">${ic('search')}</span>
            <input id="aqQ" type="search" placeholder="제목 · 내용 검색" value="${esc(state.q)}" aria-label="제목 · 내용 검색" />
          </label>
          <select id="aqCat" class="mini">${catOpts}</select>
          <select id="aqTeam" class="mini">${teamOpts}</select>
          <select id="aqStatus" class="mini">
            <option value="all">전체 상태</option>
            <option value="pending">진행중(미완결)</option>
            ${STATUSES.filter((s) => s.active)
              .map((s) => `<option value="${esc(s.id)}">${esc(s.label)}</option>`).join('')}
          </select>
          <select id="aqSort" class="mini">
            <option value="waiting">답변 밀린 순</option>
            <option value="hot">나도 궁금해요 많은 순</option>
            <option value="oldest">게시된 지 오래된 순</option>
            <option value="new">최신순</option>
          </select>
          ${d.pendingCount ? `<span class="q-tag pending">진행중 ${d.pendingCount}건</span>` : ''}
          <span class="aq-views">
            <button type="button" class="aq-view${state.view === 'list' ? ' on' : ''}" data-view="list">${ic('list')}<span>리스트</span></button>
            <button type="button" class="aq-view${state.view === 'board' ? ' on' : ''}" data-view="board">${ic('board')}<span>상태 보드</span></button>
            <button type="button" class="aq-view${state.view === 'team' ? ' on' : ''}" data-view="team">${ic('users')}<span>팀 화면</span></button>
          </span>
        </div>
        ${state.view === 'team' ? teamView(d) : state.view === 'board' ? boardView(d) : tableView(d)}
        ${state.view === 'list' ? '<div class="pager" id="aqPager"></div>' : ''}
      </div>`;

    // 검색칸도 이 안에 있어 같이 다시 그려진다. 치던 글자·커서를 잃지 않게 감싼다.
    UI.keepTyping('#aqQ', () => { box.innerHTML = html; });

    el('#aqCat').value = state.category;
    el('#aqTeam').value = state.team;
    el('#aqStatus').value = state.status;
    el('#aqSort').value = state.sort;
    ['#aqCat', '#aqTeam', '#aqStatus', '#aqSort'].forEach((s) => window.UI && UI.refresh(el(s)));

    let t;
    el('#aqQ').addEventListener('input', (e) => {
      clearTimeout(t);
      t = setTimeout(() => {
        const q = e.target.value.trim();
        if (q === state.q) return; // 같은 말이면 다시 받아오지 않는다
        state.q = q;
        state.page = 1;
        loadList();
      }, 320);
    });
    const bind = (sel, key) => el(sel).addEventListener('change', (e) => {
      state[key] = e.target.value; state.page = 1; loadList();
    });
    bind('#aqCat', 'category'); bind('#aqTeam', 'team');
    bind('#aqStatus', 'status'); bind('#aqSort', 'sort');
    el('#aqNew').addEventListener('click', () => openWriter());
    // 리스트 ↔ 상태 보드
    box.querySelectorAll('[data-view]').forEach((b) =>
      b.addEventListener('click', () => {
        if (state.view === b.dataset.view) return;
        state.view = b.dataset.view;
        try { localStorage.setItem('ktp_aqna_view', state.view); } catch {}
        loadList();
      }));

    // 팀 화면 뷰 — 카드는 오른쪽 패널에 열린다 (팀 화면과 같은 동작).
    // div 로 만든 카드라 키보드 조작을 직접 붙인다.
    box.querySelectorAll('#aqFeed [data-post]').forEach((b) => {
      const go = () => openBoardPost(b.dataset.post);
      b.addEventListener('click', go);
      b.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
      });
    });

    box.querySelectorAll('[data-open]').forEach((b) =>
      b.addEventListener('click', () => openPost(b.dataset.open)));
    bindBoardDrag(box);
    box.querySelectorAll('[data-pin]').forEach((b) =>
      b.addEventListener('click', async (e) => {
        e.stopPropagation();
        await togglePin(b.dataset.pin, b.dataset.pinned !== '1');
      }));

    if (state.view !== 'list') return;
    renderPager(el('#aqPager'), {
      page: d.page, pageSize: d.pageSize, total: d.total,
      go: (p) => { state.page = p; loadList(); },
    });
  }

  // 며칠 지났는지 — 답변이 밀린 정도를 한눈에
  function ageDays(iso) {
    return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86400000));
  }
  function ageTag(p) {
    if (p.answered) return '';
    const d = ageDays(p.createdAt);
    if (d >= 7) return `<span class="age bad">${d}일째</span>`;
    if (d >= 3) return `<span class="age warn">${d}일째</span>`;
    return `<span class="age">${d === 0 ? '오늘' : d + '일째'}</span>`;
  }
  const teamName = (p) => (p.author.isAdmin ? 'KTP운영사무국' : (p.teamName || p.teamId || '—'));

  // ── 리스트(표) 뷰 ──
  function tableView(d) {
    if (!d.posts.length) return '<div class="empty">조건에 맞는 질문이 없습니다.</div>';
    return `<div class="aq-table-wrap"><table class="aq-table">
      <thead><tr>
        <th>질문</th><th>팀</th><th>태그</th><th>상태</th>
        <th class="num">관심</th><th class="num">답변</th><th>등록</th><th></th>
      </tr></thead>
      <tbody>${d.posts.map((p) => `<tr data-open="${p.id}">
        <td class="t-title">
          ${p.pinned ? `<span class="q-tag pin">${ic('pin')}</span>` : ''}
          <b>${esc(p.title)}</b>
        </td>
        <td class="t-team">${esc(teamName(p))}</td>
        <td class="t-tags"><div class="t-tagwrap">${(p.tags || [])
          .map((t) => `<span class="q-hash">#${esc(t.label)}</span>`).join('') || '<span class="t-none">—</span>'}</div></td>
        <td>${statusBadge(p)}${ageTag(p)}</td>
        <td class="num">${p.voteCount}</td>
        <td class="num">${p.commentCount}</td>
        <td class="t-when">${when(p.createdAt)}</td>
        <td class="t-act">
          <button class="btn ghost sm icon-btn aq-pin${p.pinned ? ' on' : ''}"
                  data-pin="${p.id}" data-pinned="${p.pinned ? 1 : 0}"
                  title="${p.pinned ? '고정 해제' : '상단 고정'}">${ic('pin')}</button>
        </td>
      </tr>`).join('')}</tbody>
    </table></div>`;
  }

  // ── 상태 보드 뷰 ──
  // 지금 페이지에 불러온 글을 단계별 열로 나눠 보여준다.
  // 열 구성은 '진행 단계' 탭에서 정한 그대로다 — 파이프라인이 바뀌면 보드도 따라 바뀐다.
  // (전체 건수는 위 필터의 '진행중' 배지 참고)
  function boardView(d) {
    const active = STATUSES.filter((s) => s.active);
    const cols = (active.length
      ? active.map((s) => ({
          k: s.isDone ? 'answered' : s.kind === 'terminal' ? 'stopped' : 'pending',
          label: s.label, id: s.id,
          rows: d.posts.filter((p) => p.status && p.status.id === s.id),
        }))
      : [
          { k: 'pending', label: '답변 대기', rows: d.posts.filter((p) => !p.answered) },
          { k: 'answered', label: '답변 완료', rows: d.posts.filter((p) => p.answered) },
        ]);
    // 숨긴 단계나 지워진 단계에 걸린 글도 어딘가엔 보여야 한다 — 보드에서 사라지면 잊힌다
    const shown = new Set(cols.flatMap((c) => c.rows.map((p) => p.id)));
    const orphans = d.posts.filter((p) => !shown.has(p.id));
    // 갈 곳이 없는 열이라 여기로는 끌어다 놓을 수 없다 (id 없음)
    if (orphans.length) cols.push({ k: 'stopped', label: '단계 미지정', rows: orphans });
    return `<div class="aq-board">${cols.map((c) => `<div class="aq-col ${c.k}"${c.id ? ` data-col="${esc(c.id)}"` : ''}>
      <div class="aq-col-head"><b>${esc(c.label)}</b><span>${c.rows.length}</span></div>
      <div class="aq-col-body">${c.rows.length
        ? c.rows.map((p) => `<div class="aq-card" data-open="${p.id}"${c.id ? ` draggable="true" data-card="${p.id}"` : ''}
            title="${c.id ? '끌어서 단계 변경 · ' : ''}오른쪽 클릭으로 삭제">
            <div class="aq-card-top">
              ${p.pinned ? `<span class="q-tag pin">${ic('pin')}</span>` : ''}
              ${ageTag(p)}
            </div>
            <b class="aq-card-title">${esc(p.title)}</b>
            <div class="aq-card-team">${esc(teamName(p))}</div>
            <div class="aq-card-tags">${(p.tags || []).map((t) => `<span class="q-hash">#${esc(t.label)}</span>`).join('')}</div>
            <div class="aq-card-foot">
              <span>${ic('curious')}${p.voteCount}</span>
              <span>${ic('chat')}${p.commentCount}</span>
              <span class="aq-card-when">${when(p.createdAt)}</span>
            </div>
          </div>`).join('')
        : '<div class="aq-col-empty">없습니다</div>'}</div>
    </div>`).join('')}</div>`;
  }

  /* 상태 보드에서 카드를 끌어 단계를 옮긴다.
     상세를 열어 버튼을 누르는 것보다 빠르다 — 밀린 문의를 훑으며 정리할 때 쓴다.
     설명까지 적으려면 카드를 눌러 상세로 들어가야 한다. */
  function bindBoardDrag(box) {
    const board = box.querySelector('.aq-board');
    if (!board) return;
    let held = null;

    /* 카드 위에서 오른쪽 클릭 → 삭제.
       보드는 훑으며 정리하는 화면이라 지울 것도 여기서 지우게 한다.
       (브라우저 기본 메뉴는 막는다 — 우리 확인창과 겹치면 둘 다 안 읽힌다) */
    board.querySelectorAll('[data-open]').forEach((card) => {
      card.addEventListener('contextmenu', async (e) => {
        e.preventDefault();
        const title = (card.querySelector('.aq-card-title') || {}).textContent || '';
        const ok = await UI.confirm({
          title: '이 질문을 삭제할까요?',
          message: `${title ? `"${esc(title.trim())}"<br>` : ''}팀 화면에서 질문과 답변이 모두 사라집니다.`,
          confirmText: '삭제', danger: true, icon: ic('trash'),
        });
        if (!ok) return;
        try {
          await api('/api/admin/qna/' + card.dataset.open, { method: 'DELETE' });
          toast('삭제했습니다.');
          refreshBadge();
          loadList();
        } catch (err) { toast(err.message, 'err'); }
      });
    });

    board.querySelectorAll('[data-card]').forEach((card) => {
      card.addEventListener('dragstart', (e) => {
        held = card;
        card.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', card.dataset.card); // Firefox 는 데이터가 있어야 시작한다
      });
      card.addEventListener('dragend', () => {
        card.classList.remove('dragging');
        board.querySelectorAll('.aq-col').forEach((c) => c.classList.remove('drop-on'));
        held = null;
      });
    });

    board.querySelectorAll('[data-col]').forEach((col) => {
      col.addEventListener('dragover', (e) => {
        if (!held) return;
        e.preventDefault();
        col.classList.add('drop-on');
      });
      col.addEventListener('dragleave', (e) => {
        // 자식 위로 옮겨간 것뿐이면 아직 이 열 안이다
        if (!col.contains(e.relatedTarget)) col.classList.remove('drop-on');
      });
      col.addEventListener('drop', async (e) => {
        e.preventDefault();
        col.classList.remove('drop-on');
        if (!held) return;
        const id = held.dataset.card;
        const to = col.dataset.col;
        const from = held.closest('.aq-col');
        if (!id || !to || from === col) return; // 제자리에 놓았으면 보낼 것이 없다

        // 응답을 기다리는 동안 카드를 먼저 옮겨둔다 — 손을 뗐는데 안 움직이면 실패로 읽힌다
        col.querySelector('.aq-col-body').appendChild(held);
        try {
          await api('/api/admin/qna/' + id + '/status', {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status: to }),
          });
          toast('상태를 바꿨습니다. 설명을 적으려면 카드를 열어주세요.');
          refreshBadge();
          loadList();
        } catch (err) {
          toast(err.message, 'err');
          loadList(); // 실패하면 서버 상태로 되돌린다
        }
      });
    });
  }

  function row(p) {
    const team = p.author.isAdmin
      ? '<span class="q-tag official">KTP운영사무국</span>'
      : `<span class="aq-team">${esc(p.teamName || p.teamId || '—')}</span>`;
    return `<div class="aq-row">
      <button type="button" class="aq-row-main" data-open="${p.id}">
        ${avatar(p.author)}
        <div class="qr-main">
          <div class="qr-title"><span>${esc(p.title)}</span>${statusBadge(p)}
            ${p.pinned ? `<span class="q-tag pin">${ic('pin')}고정</span>` : ''}</div>
          <div class="qr-meta">
            <span class="q-tag cat">${esc(p.categoryLabel)}</span>
            ${team}<span>·</span><span>${esc(p.author.nickname)}</span>
            <span>·</span><span>${when(p.createdAt)}</span>
          </div>
        </div>
        <div class="qr-stats">
          <span>${ic('curious')}${p.voteCount}</span>
          <span>${ic('chat')}${p.commentCount}</span>
        </div>
      </button>
      <button class="btn ghost sm icon-btn aq-pin${p.pinned ? ' on' : ''}"
              data-pin="${p.id}" data-pinned="${p.pinned ? 1 : 0}"
              data-tip="${p.pinned ? '고정 해제' : '상단 카드피드에 고정'}">${ic('pin')}</button>
    </div>`;
  }

  async function togglePin(id, pinned) {
    try {
      await api('/api/admin/qna/' + id, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned }),
      });
      toast(pinned ? '상단에 고정했습니다.' : '고정을 해제했습니다.');
      if (VIEW === 'detail' && CURRENT) openPost(CURRENT); else loadList();
    } catch (e) { toast(e.message, 'err'); }
  }

  /* ============ 진행 상태 바꾸기 ============
     위쪽엔 팀이 지금 보고 있는 트래커를 그대로 띄우고, 아래에서 단계를 옮긴다.
     설명은 이 문의에만 붙는다 — "왜 아직 답이 없는지" 를 팀에게 바로 알리는 자리다.
     비워두면 단계에 적어둔 기본 문구가 대신 보인다. */
  function statusPanel(p, flow, events, postSteps) {
    const s = stOf(p);
    const opts = (flow || []).filter((x) => x.active !== false);
    if (!opts.length) return '';
    const steps = opts.filter((x) => x.kind === 'step');
    const stops = opts.filter((x) => x.kind === 'terminal');
    const on = new Set(postSteps && postSteps.length ? postSteps : steps.map((x) => x.id));
    const btn = (x) => `<button type="button" class="aq-stbtn tone-${esc(x.tone || 'blue')}${x.id === s.id ? ' on' : ''}"
      data-st="${esc(x.id)}">${esc(x.label)}</button>`;

    // 시작·완료 단계와 지금 서 있는 단계는 빼면 트래커가 성립하지 않는다 — 아예 못 끄게 잠근다
    const locked = (x) => x.isInitial || x.isDone || x.id === s.id;

    return `<div class="card aq-status">
      <div class="card-head split">
        <div class="ch-left">
          <h2>진행 상태</h2>
          <p class="hint">팀 화면 맨 위에 아래 모습 그대로 뜹니다.
            NIPA 컨펌을 기다리는 중이라면 그 단계로 옮기고 사정을 적어두세요.</p>
        </div>
      </div>
      <div id="aqStTrack">${tracker(p, flow, events, [...on])}</div>

      <div class="aq-stfield">
        <span class="aq-stlabel">지금 단계</span>
        <div class="aq-stpick">
          <div class="aq-stbtns">${steps.map(btn).join('')}</div>
          ${stops.length ? `<div class="aq-stbtns stop">${stops.map(btn).join('')}</div>` : ''}
        </div>
      </div>

      <div class="aq-stfield">
        <span class="aq-stlabel">이 문의가 거칠 단계
          <em class="hint">해당 없는 단계는 꺼두세요. 팀 화면 트래커에서 아예 빠집니다.</em></span>
        <div class="aq-stchecks">
          ${steps.map((x) => `<label class="aq-stcheck${locked(x) ? ' locked' : ''}">
            <input type="checkbox" data-step="${esc(x.id)}"
              ${on.has(x.id) || locked(x) ? 'checked' : ''}${locked(x) ? ' disabled' : ''} />
            <span>${esc(x.label)}</span>
          </label>`).join('')}
        </div>
      </div>

      <label class="aq-stnote">이 문의에 붙일 설명 <span class="hint">(비우면 단계 기본 문구가 보입니다)</span>
        <textarea id="aqStNote" rows="2" maxlength="500"
          placeholder="예) 항공비 기준이 애매해 NIPA 회계팀까지 확인 중입니다. 7/5 회신 예정."></textarea>
      </label>
      <div class="row-btns">
        <button class="btn primary sm icon-btn" id="aqStSave">${ic('check')}<span>상태 저장</span></button>
      </div>
      ${(events || []).length > 1 ? `<details class="aq-sthist">
        <summary>지난 상태 기록 ${events.length}건</summary>
        <ul>${events.slice().reverse().map((e) => `<li>
          <b>${esc(e.label)}</b><i>${when(e.at)}</i>
          ${e.note ? `<p>${esc(e.note)}</p>` : ''}
        </li>`).join('')}</ul>
      </details>` : ''}
    </div>`;
  }

  function bindStatusPanel(p, flow, events, postSteps) {
    const box = el('.aq-status');
    if (!box) return;
    const note = el('#aqStNote');
    let pick = (p.status && p.status.id) || '';

    /* 설명은 '단계에 붙는 말'이다 — 고른 단계를 따라가야 한다.
       NIPA 에서 답변완료로 옮기면서 "NIPA 회신 대기 중" 이 그대로 남아 저장되면
       팀 화면에 "답변완료 · NIPA 회신 대기 중" 이 뜬다.
       단계별로 마지막에 적었던 말을 들고 있다가 갈아 끼운다. */
    const noteBy = {};
    (events || []).forEach((e) => { if (e.note) noteBy[e.statusId] = e.note; });
    noteBy[pick] = p.statusNote || ''; // 지금 단계는 저장된 값이 최신이다
    let auto = noteBy[pick] || '';
    note.value = auto;

    // 관리자가 직접 친 글은 단계를 바꿔도 지우지 않는다 —
    // 쓰다가 단계를 잘못 눌렀을 때 방금 쓴 문장이 날아가면 최악이다.
    const swapNote = (to) => {
      if (note.value.trim() !== auto.trim()) return;
      auto = noteBy[to] || '';
      note.value = auto;
    };

    const chosen = () => [...box.querySelectorAll('[data-step]')]
      .filter((c) => c.checked).map((c) => c.dataset.step);

    // 저장을 누르기 전에 팀에게 어떻게 보일지 바로 보여준다 —
    // 체크를 껐는데 화면이 그대로면 먹은 건지 알 수가 없다.
    const repaint = () => {
      const st = flow.find((f) => f.id === pick);
      const view = { ...p, status: { ...stOf(p), id: pick, label: (st || {}).label || stOf(p).label } };
      if (st) Object.assign(view.status, { kind: st.kind, tone: st.tone, isDone: st.isDone });
      // 지금 치고 있는 글이 그대로 보이게 — 저장 전에 팀 화면 모습을 확인하는 자리다
      view.status.note = note.value.trim() || (st ? st.description || '' : '');
      el('#aqStTrack').innerHTML = tracker(view, flow, events, chosen());
    };

    box.querySelectorAll('[data-st]').forEach((b) =>
      b.addEventListener('click', () => {
        swapNote(b.dataset.st); // pick 을 바꾸기 전에 — 지금 값이 자동인지 판별해야 한다
        pick = b.dataset.st;
        box.querySelectorAll('[data-st]').forEach((x) => x.classList.toggle('on', x === b));
        repaint();
      }));
    box.querySelectorAll('[data-step]').forEach((c) => c.addEventListener('change', repaint));
    note.addEventListener('input', repaint);

    el('#aqStSave').addEventListener('click', async (e) => {
      if (!pick) return toast('단계를 골라주세요.', 'err');
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        await api('/api/admin/qna/' + p.id + '/status', {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: pick, note: note.value.trim(), steps: chosen() }),
        });
        toast('상태를 바꿨습니다. 팀 화면에 바로 반영됩니다.');
        refreshBadge();
        openPost(p.id);
      } catch (err) {
        toast(err.message, 'err');
        btn.disabled = false;
      }
    });
  }

  // ============ 상세 + 답변 ============
  async function openPost(id) {
    VIEW = 'detail';
    CURRENT = id;
    const box = el('#aqPosts');
    box.innerHTML = '<div class="qna-skel"><i style="height:220px"></i></div>';
    let d;
    try { d = await api('/api/admin/qna/' + encodeURIComponent(id)); }
    catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    renderDetail(box, d.post, d.comments, d.teamLink, d.voters, d.statusFlow, d.statusEvents, d.postSteps);
  }

  function renderDetail(box, p, comments, teamLink, voters, flow, events, postSteps) {
    const catOpts = CATS.map((c) =>
      `<option value="${esc(c.id)}"${c.id === p.categoryId ? ' selected' : ''}>${esc(c.label)}</option>`).join('');

    box.innerHTML = `
      <button class="btn ghost sm icon-btn qd-back" id="aqBack">${ic('back')}<span>목록으로</span></button>
      ${statusPanel(p, flow, events, postSteps)}
      <div class="card">
        <div class="qd-head">
          ${p.pinned ? `<span class="q-tag pin">${ic('pin')}고정</span>` : ''}
          <span class="q-tag cat">${esc(p.categoryLabel)}</span>${statusBadge(p)}
          <h2 class="qd-title">${esc(p.title)}</h2>
        </div>
        <div class="qd-who">
          ${avatar(p.author)}
          <div>
            <b>${p.author.isAdmin ? 'KTP운영사무국' : esc(p.teamName || '알 수 없는 팀')}</b>
            <div class="qd-when">${p.author.isAdmin ? '' : `닉네임 ${esc(p.author.nickname)} · `}${when(p.createdAt)} · 조회 ${p.viewCount} · 나도 궁금해요 ${p.voteCount}</div>
          </div>
          <div class="qd-who-right">
            <select id="aqCatSet" class="mini">${catOpts}</select>
            ${teamLink
              ? `<a class="btn ghost sm icon-btn" href="${esc(teamLink)}" target="_blank" rel="noopener noreferrer"
                    title="이 팀에게 보이는 화면을 그대로 엽니다">${ic('expand')}<span>팀 화면으로 보기</span></a>`
              : ''}
            ${p.author.isAdmin
              ? `<button class="btn ghost sm icon-btn" id="aqEdit">${ic('edit')}<span>수정</span></button>`
              : ''}
            <button class="btn ghost sm icon-btn${p.pinned ? ' on' : ''}" data-pin="${p.id}" data-pinned="${p.pinned ? 1 : 0}">
              ${ic('pin')}<span>${p.pinned ? '고정 해제' : '고정'}</span></button>
            <button class="btn ghost sm icon-btn" id="aqDel">${ic('trash')}<span>삭제</span></button>
          </div>
        </div>
        <div class="qd-body">${renderNote(p.body)}</div>
        ${thumbs(p.images)}
        ${votersHtml(voters)}
      </div>

      <div class="card">
        <div class="card-head"><h2>답변 ${comments.length}개</h2></div>
        <div class="qc-list" style="margin-top:0">
          ${comments.length ? comments.map(comment).join('') : '<div class="empty">아직 답변이 없습니다.</div>'}
        </div>
      </div>

      <div class="card">
        <div class="card-head split">
          <div class="ch-left">
            <h2>공식답변 작성</h2>
            <p class="hint">KTP운영사무국 답변에는 파란 <b>공식답변</b> 배지가 붙고, 질문이 "답변완료"로 바뀝니다.</p>
          </div>
        </div>
        <div class="form-col">
          <textarea id="aqReply" rows="6" placeholder="**굵게** · __밑줄__ · [링크](https://...) 서식을 쓸 수 있습니다."></textarea>
          <div class="qna-attach">
            <label class="file-btn" for="aqFiles">${ic('image')}<span>이미지 첨부</span></label>
            <span class="att-hint">JPG · PNG · GIF · WEBP · 최대 ${MAX_N}장 · 큰 사진은 올릴 때 자동으로 줄입니다</span>
            <input id="aqFiles" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple hidden />
            <div class="qna-preview" id="aqPreview"></div>
          </div>
          <div class="row-btns">
            <button class="btn primary icon-btn" id="aqSend">${ic('send')}<span>답변 등록</span></button>
          </div>
        </div>
      </div>`;

    if (window.UI) UI.refresh(el('#aqCatSet'));
    el('#aqBack').addEventListener('click', loadList);
    bindStatusPanel(p, flow, events, postSteps);
    // 운영사무국이 올린 글만 고칠 수 있다 (팀 글은 원문 보존)
    if (el('#aqEdit')) el('#aqEdit').addEventListener('click', () => openWriter(p));
    box.querySelectorAll('[data-pin]').forEach((b) =>
      b.addEventListener('click', () => togglePin(b.dataset.pin, b.dataset.pinned !== '1')));

    el('#aqCatSet').addEventListener('change', async (e) => {
      try {
        await api('/api/admin/qna/' + p.id, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ categoryId: e.target.value }),
        });
        toast('카테고리를 변경했습니다.');
      } catch (err) { toast(err.message, 'err'); }
    });

    el('#aqDel').addEventListener('click', async () => {
      const ok = await UI.confirm({
        title: '이 질문을 삭제할까요?',
        message: '팀 화면에서 질문과 답변이 모두 사라집니다.',
        confirmText: '삭제', danger: true, icon: ic('trash'),
      });
      if (!ok) return;
      try {
        await api('/api/admin/qna/' + p.id, { method: 'DELETE' });
        toast('삭제했습니다.');
        loadList();
      } catch (e) { toast(e.message, 'err'); }
    });

    const picked = [];
    const files = el('#aqFiles');
    files.addEventListener('change', async () => {
      const list = [...files.files];
      files.value = '';
      await pickImages(list, picked);
      drawPreview(el('#aqPreview'), picked);
    });

    el('#aqSend').addEventListener('click', async (e) => {
      const body = el('#aqReply').value.trim();
      if (!body) return toast('답변 내용을 입력해주세요.', 'err');
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>등록 중...';
      try {
        const fd = new FormData();
        fd.append('body', body);
        picked.forEach((f) => fd.append('images', f));
        await api('/api/admin/qna/' + p.id + '/comments', { method: 'POST', body: fd });
        toast('답변을 등록했습니다.');
        refreshBadge();
        openPost(p.id);
      } catch (err) {
        toast(err.message, 'err');
        btn.disabled = false;
        btn.innerHTML = ic('send') + '<span>답변 등록</span>';
      }
    });

    box.querySelectorAll('[data-delc]').forEach((b) =>
      b.addEventListener('click', async () => {
        const ok = await UI.confirm({ title: '이 답변을 삭제할까요?', confirmText: '삭제', danger: true, icon: ic('trash') });
        if (!ok) return;
        try {
          await api('/api/admin/qna/comments/' + b.dataset.delc, { method: 'DELETE' });
          refreshBadge();
          openPost(p.id);
        } catch (e) { toast(e.message, 'err'); }
      }));
  }

  // 팀 화면과 같은 말풍선으로 보여준다 — 우리가 쓴 답변이 팀에게 어떻게 읽히는지
  // 그대로 확인하려면 배치도 같아야 한다.
  // 다른 점 하나: 팀 화면은 닉네임만 보여주지만 여기서는 팀명을 함께 붙인다.
  function comment(c) {
    const fromTeam = !c.author.isAdmin;
    return `<div class="qc-item${fromTeam ? ' mine' : ' official'}">
      ${fromTeam ? '' : avatar(c.author, true)}
      <div class="qc-main">
        <div class="qc-top">
          ${fromTeam
            ? `<b>${esc(c.teamName || c.author.nickname)}</b><span class="q-tag">${esc(c.author.nickname)}</span>`
            : '<b>KTP운영사무국</b><span class="q-official">공식답변</span>'}
          <span class="qc-when">${when(c.createdAt)}</span>
          <button class="qc-del" data-delc="${c.id}">삭제</button>
        </div>
        <div class="qc-bubble">
          ${fromTeam ? '<span class="qc-at">@KTP운영사무국</span>' : ''}
          <div class="qc-body">${renderNote(c.body)}</div>
          ${thumbs(c.images)}
        </div>
      </div>
    </div>`;
  }

  /* "나도 궁금해요" 를 누른 팀 — 관리자만 본다.
     숫자만 보면 "3건" 이 끝이지만, 어느 팀들이 눌렀는지 보이면
     그 팀들에게 한 번에 안내할 수 있고 답변 우선순위도 잡힌다.
     팀 화면에는 숫자만 나간다. */
  function votersHtml(voters) {
    if (!voters || !voters.length) return '';
    // toLocaleDateString 은 "7. 30." 처럼 점이 붙어 칩 안에서 어색하다
    const day = (iso) => {
      const t = new Date(iso);
      return `${t.getMonth() + 1}/${t.getDate()}`;
    };
    return `<div class="qd-voters">
      <div class="qv-head">${ic('curious')}<b>나도 궁금해요 ${voters.length}팀</b>
        <span class="hint">누른 순서 · 팀에게는 숫자만 보입니다</span>
      </div>
      <div class="qv-list">${voters
        .map((v) => `<span class="qv-team" title="${esc(v.nickname || '')} · ${esc(day(v.at))}">
          ${esc(v.teamName)}<i>${esc(day(v.at))}</i></span>`)
        .join('')}</div>
    </div>`;
  }

  /* ============ 팀 화면 뷰 ============
     팀이 보는 것과 **같은 UI**(고정 카드 · 목록 · 오른쪽 상세)로 질의응답을 보되,
     보는 사람은 어디까지나 **운영사무국**이다. 팀 흉내를 내는 게 아니라
     팀이 쓰는 화면 그대로에서 관리자 권한으로 일한다.

       팀 화면과 같은 것 — 레이아웃 · 카드 · 말풍선 · 고정 캐러셀 (CSS 를 그대로 공유)
       관리자만 있는 것 — 팀 실명, 전체 팀의 글, 답변 작성, 고정·삭제·수정,
                          「나도 궁금해요」 누른 팀

     ⚠️ 팀 화면(public/qna.js)의 카드 구조를 고치면 여기도 같이 고쳐야 한다.
        CSS 는 공유하므로 겉모습은 자동으로 따라가지만 마크업은 두 곳이다. */
  const aTags = (p) =>
    (p.tags && p.tags.length ? p.tags : [{ label: p.categoryLabel }])
      .map((t) => `<span class="q-hash">#${esc(t.label)}</span>`)
      .join('');
  // 팀 화면은 닉네임만 보여주지만 관리자는 어느 팀인지 알아야 한다
  const aWho = (p) =>
    `${avatar(p.author, true)}<span class="qr-nick">${
      p.author.isAdmin ? 'KTP운영사무국' : esc(p.teamName || '알 수 없는 팀')
    }</span>${p.author.isAdmin ? '' : `<span class="q-tag">${esc(p.author.nickname)}</span>`}`;

  function aPinCard(p) {
    const on = CURRENT === p.id ? ' on' : '';
    const cover = p.images && p.images[0]
      ? `<div class="pin-cover"><img src="${esc(p.images[0].url)}" alt="" loading="lazy" />
           <span class="pin-pin">${ic('pin')}</span>${statusBadge(p)}</div>`
      : `<div class="pin-head"><span class="pin-pin">${ic('pin')}</span>${statusBadge(p)}</div>`;
    return `<div class="pin-card${on}${p.images && p.images[0] ? ' has-img' : ''}"
      role="button" tabindex="0" data-post="${p.id}">
      ${cover}
      <div class="pin-body">
        <div class="pin-who">${aWho(p)}<span class="pin-when">${when(p.createdAt)}</span></div>
        <div class="pin-title">${esc(p.title)}</div>
      </div>
      <div class="pin-foot">${aTags(p)}</div>
    </div>`;
  }

  function aRow(p) {
    const on = CURRENT === p.id ? ' on' : '';
    const body = p.body ? `<p class="qr-body">${esc(p.body)}</p>` : '';
    // 관리자는 투표를 누르지 않는다 — 몇 팀이 눌렀는지만 읽는다
    const vote = `<span class="qr-vote as-count" title="상세에서 어느 팀이 눌렀는지 볼 수 있습니다">
      ${ic('curious')}<span>나도 궁금해요</span><b>${p.voteCount}</b></span>`;
    return `<div class="qna-row${on}" role="button" tabindex="0" data-post="${p.id}">
      <div class="qr-main">
        ${statusBadge(p)}${p.pinned ? `<span class="q-tag pin">${ic('pin')}고정</span>` : ''}
        <div class="qr-who">${aWho(p)}<span class="qr-when">${when(p.createdAt)}</span></div>
        <div class="qr-title">${esc(p.title)}</div>
        ${thumbs(p.images)}
        ${body}
      </div>
      <div class="qr-foot">${aTags(p)}${vote}</div>
    </div>`;
  }

  function teamView(d) {
    const posts = d.posts || [];
    if (!posts.length)
      return '<div class="empty">조건에 맞는 질문이 없습니다.</div>';
    const pinned = posts.filter((p) => p.pinned);
    const rest = posts.filter((p) => !p.pinned);
    return `<div class="qna-grid${CURRENT ? ' split' : ''}" id="aqTeamGrid">
      <div class="qna-feed" id="aqFeed">
        ${pinned.length
          ? `<div class="qna-sec"><span class="qs-t">${ic('pin')}고정 <b>${pinned.length}건</b></span></div>
             <div class="pin-track">${pinned.map(aPinCard).join('')}</div>`
          : ''}
        ${rest.length
          ? `<div class="qna-sec"><span class="qs-t">${ic('list')}전체 <b>${d.total}건</b></span></div>
             <div class="qna-list">${rest.map(aRow).join('')}</div>`
          : ''}
      </div>
      <aside class="qna-rail" id="aqRail">
        <div class="qna-detail empty-detail">${ic('chat')}
          <p>왼쪽에서 질문을 고르면 여기에 열립니다.<br>같은 자리에서 바로 답변할 수 있어요.</p>
        </div>
      </aside>
    </div>`;
  }

  // 팀 화면 뷰에서 글 열기 — 오른쪽에 상세와 답변칸을 함께 띄운다
  async function openBoardPost(id) {
    CURRENT = id;
    const rail = el('#aqRail');
    if (!rail) return;
    el('#aqTeamGrid').classList.add('split');
    rail.innerHTML = '<div class="qna-skel"><i style="height:320px"></i></div>';
    document.querySelectorAll('#aqFeed [data-post]').forEach((b) =>
      b.classList.toggle('on', b.dataset.post === String(id)));
    let d;
    try { d = await api('/api/admin/qna/' + encodeURIComponent(id)); }
    catch (e) { rail.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    renderBoardDetail(rail, d.post, d.comments, d.teamLink, d.voters);
  }

  function renderBoardDetail(rail, p, comments, teamLink, voters) {
    const catOpts = CATS.map((c) =>
      `<option value="${esc(c.id)}"${c.id === p.categoryId ? ' selected' : ''}>${esc(c.label)}</option>`).join('');
    rail.innerHTML = `
      <article class="qna-detail">
        <div class="qd-tags">
          <span class="qd-tagl">${p.pinned ? `<span class="qd-pin">${ic('pin')}</span>` : ''}${statusBadge(p)}${aTags(p)}</span>
          <span class="qd-tagr">
            <button type="button" class="qd-ico" id="abClose" aria-label="닫기">${ic('close')}</button>
          </span>
        </div>
        <div class="qd-who">
          ${avatar(p.author)}
          <div>
            <b>${p.author.isAdmin ? 'KTP운영사무국' : esc(p.teamName || '알 수 없는 팀')}</b>
            <div class="qd-when">${p.author.isAdmin ? '' : `닉네임 ${esc(p.author.nickname)} · `}${when(p.createdAt)} · 조회 ${p.viewCount}</div>
          </div>
        </div>
        <h2 class="qd-title">${esc(p.title)}</h2>
        ${thumbs(p.images)}
        <div class="qd-body">${renderNote(p.body)}</div>
        ${votersHtml(voters)}
        <div class="ab-acts">
          <select id="abCatSet" class="mini">${catOpts}</select>
          ${teamLink
            ? `<a class="btn ghost sm icon-btn" href="${esc(teamLink)}" target="_blank" rel="noopener noreferrer"
                  title="이 팀에게 보이는 화면을 그대로 엽니다">${ic('expand')}<span>팀 화면</span></a>`
            : ''}
          ${p.author.isAdmin
            ? `<button class="btn ghost sm icon-btn" id="abEdit">${ic('edit')}<span>수정</span></button>` : ''}
          <button class="btn ghost sm icon-btn${p.pinned ? ' on' : ''}" data-pin="${p.id}" data-pinned="${p.pinned ? 1 : 0}">
            ${ic('pin')}<span>${p.pinned ? '고정 해제' : '고정'}</span></button>
          <button class="btn ghost sm icon-btn" id="abDel">${ic('trash')}<span>삭제</span></button>
        </div>
      </article>

      <div class="qc-list">
        <div class="qc-head">답변 · 추가 질문 ${comments.length}개</div>
        ${comments.length ? comments.map(comment).join('')
          : '<div class="qc-none">아직 답변이 없습니다.</div>'}
      </div>

      <div class="card qc-write">
        <label>공식답변 작성
          <textarea id="abReply" rows="4" placeholder="**굵게** · __밑줄__ · [링크](https://...) 서식을 쓸 수 있습니다."></textarea>
        </label>
        <div class="qna-attach" id="abDrop" style="margin-top:10px">
          <label class="file-btn" for="abFiles">${ic('image')}<span>이미지 첨부</span></label>
          <span class="att-hint">최대 ${MAX_N}장 · 큰 사진은 올릴 때 자동으로 줄입니다</span>
          <input id="abFiles" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple hidden />
          <div class="qna-preview" id="abPreview"></div>
        </div>
        <div class="qc-write-foot">
          <span class="hint">파란 <b>공식답변</b> 배지가 붙고 질문이 "답변완료"로 바뀝니다.</span>
          <button class="btn primary icon-btn" id="abSend">${ic('send')}<span>답변 등록</span></button>
        </div>
      </div>`;

    if (window.UI) UI.refresh(el('#abCatSet'));
    el('#abClose').addEventListener('click', () => {
      CURRENT = null;
      el('#aqTeamGrid').classList.remove('split');
      document.querySelectorAll('#aqFeed [data-post]').forEach((b) => b.classList.remove('on'));
      rail.innerHTML = `<div class="qna-detail empty-detail">${ic('chat')}
        <p>왼쪽에서 질문을 고르면 여기에 열립니다.<br>같은 자리에서 바로 답변할 수 있어요.</p></div>`;
    });
    if (el('#abEdit')) el('#abEdit').addEventListener('click', () => openWriter(p));
    rail.querySelectorAll('[data-pin]').forEach((b) =>
      b.addEventListener('click', () => togglePin(b.dataset.pin, b.dataset.pinned !== '1')));
    el('#abDel').addEventListener('click', async () => {
      const ok = await UI.confirm({ title: '이 질문을 삭제할까요?', confirmText: '삭제', danger: true, icon: ic('trash') });
      if (!ok) return;
      try {
        await api('/api/admin/qna/' + p.id, { method: 'DELETE' });
        toast('삭제했습니다.');
        CURRENT = null;
        loadList();
      } catch (e) { toast(e.message, 'err'); }
    });
    el('#abCatSet').addEventListener('change', async (e) => {
      try {
        await api('/api/admin/qna/' + p.id, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ categoryId: e.target.value }),
        });
        toast('카테고리를 바꿨습니다.');
      } catch (err) { toast(err.message, 'err'); }
    });
    rail.querySelectorAll('[data-delc]').forEach((b) =>
      b.addEventListener('click', async () => {
        const ok = await UI.confirm({ title: '이 답변을 삭제할까요?', confirmText: '삭제', danger: true, icon: ic('trash') });
        if (!ok) return;
        try {
          await api('/api/admin/qna/comments/' + b.dataset.delc, { method: 'DELETE' });
          refreshBadge();
          openBoardPost(p.id);
        } catch (e) { toast(e.message, 'err'); }
      }));

    const picked = [];
    el('#abFiles').addEventListener('change', async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      await pickImages(files, picked);
      drawPreview(el('#abPreview'), picked);
    });
    el('#abSend').addEventListener('click', async (ev) => {
      const body = el('#abReply').value.trim();
      if (!body) return toast('답변 내용을 입력해주세요.', 'err');
      const btn = ev.currentTarget;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>등록 중...';
      try {
        const fd = new FormData();
        fd.append('body', body);
        picked.forEach((f) => fd.append('images', f));
        await api(`/api/admin/qna/${p.id}/comments`, { method: 'POST', body: fd });
        toast('답변을 등록했습니다.');
        openBoardPost(p.id);
        refreshBadge();
      } catch (e) {
        toast(e.message, 'err');
        btn.disabled = false;
        btn.innerHTML = `${ic('send')}<span>답변 등록</span>`;
      }
    });
  }

  // after 는 장수 안내처럼 목록이 바뀔 때 같이 갱신할 것
  function drawPreview(box, files, after) {
    box.innerHTML = files
      .map((f, i) => `<figure><img src="${URL.createObjectURL(f)}" alt="" /><button type="button" data-rm="${i}">${ic('close')}</button></figure>`)
      .join('');
    box.querySelectorAll('[data-rm]').forEach((b) =>
      b.addEventListener('click', () => {
        files.splice(Number(b.dataset.rm), 1);
        drawPreview(box, files, after);
        if (after) after();
      }));
  }

  // ============ 운영사무국이 직접 올리는 공지형 질문 ============
  // edit 가 있으면 그 글을 고친다 (운영사무국이 올린 글만 — 팀 글은 원문을 보존한다)
  function openWriter(edit) {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay show';
    ov.innerHTML = `<div class="modal modal-lg" role="dialog" aria-modal="true">
      <h3>${edit ? '글 수정' : '공지형 질문 작성'}</h3>
      <p>${edit
        ? '제목 · 카테고리 · 내용 · 사진을 고칠 수 있습니다.'
        : '자주 오는 질문을 KTP운영사무국 이름으로 올리고 상단에 고정하면, 같은 문의가 크게 줄어듭니다.'}</p>
      <div class="qna-form">
        <label>제목<input id="anTitle" type="text" maxlength="120" value="${edit ? esc(edit.title) : ''}"
          placeholder="예) 항공비 증빙은 어떤 서류가 필요한가요?" /></label>
        <label>카테고리
          <select id="anCat">${CATS.map((c) =>
            `<option value="${esc(c.id)}"${edit && c.id === edit.categoryId ? ' selected' : ''}>${esc(c.label)}</option>`).join('')}</select>
        </label>
        <label>내용
          <textarea id="anBody" maxlength="5000" placeholder="**굵게** · __밑줄__ · [링크](https://...) 서식을 쓸 수 있습니다.">${edit ? esc(edit.body || '') : ''}</textarea>
        </label>
        <div class="qna-attach">
          <label class="file-btn" for="anFiles">${ic('image')}<span>이미지 첨부</span></label>
          <span class="att-hint" id="anAttHint"></span>
          <input id="anFiles" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple hidden />
          <div class="qna-preview" id="anKeep"></div>
          <div class="qna-preview" id="anPreview"></div>
        </div>
        ${edit ? '' : '<label class="chk"><input type="checkbox" id="anPin" checked /> 상단 카드피드에 고정</label>'}
        <div class="err" id="anErr"></div>

        <div class="nv-wrap">
          <span class="nv-cap">팀 화면에서 이렇게 보입니다</span>
          <div class="nv-stage" id="anPrev"></div>
        </div>
      </div>
      <div class="row-btns">
        <button class="btn ghost" data-x>취소</button>
        <button class="btn primary" data-ok>${edit ? '수정 완료' : '등록'}</button>
      </div>
    </div>`;
    document.body.appendChild(ov);
    if (window.UI) UI.refresh(el('#anCat', ov));

    const picked = []; // 새로 고른 파일
    let keepImages = edit ? [...(edit.images || [])] : []; // 그대로 둘 기존 사진

    // 팀 화면에서 어떻게 보이는지 그대로 — 사진은 본문 위에 온다
    const drawPrev = () => {
      const title = el('#anTitle', ov).value.trim() || '(제목 없음)';
      const body = el('#anBody', ov).value;
      const shots = [...keepImages.map((im) => im.url), ...picked.map((f) => URL.createObjectURL(f))];
      el('#anPrev', ov).innerHTML =
        `<h2 class="qd-title">${esc(title)}</h2>
         ${shots.length ? `<div class="qna-thumbs">${shots.map((u) => `<span class="qna-thumb"><img src="${esc(u)}" alt="" /></span>`).join('')}</div>` : ''}
         <div class="qd-body">${body ? renderNote(body) : '<i class="hint">내용 없음</i>'}</div>`;
    };

    // 남은 자리를 늘 보여준다 — 다 고른 뒤에 "왜 안 되지" 를 겪지 않게
    const sync = () => {
      const n = keepImages.length + picked.length;
      el('#anAttHint', ov).textContent = n
        ? `${n}/${MAX_N}장 · 장당 최대 ${MAX_MB}MB`
        : `JPG · PNG · GIF · WEBP · 최대 ${MAX_N}장 · 큰 사진은 올릴 때 자동으로 줄입니다`;
      el('#anFiles', ov).disabled = n >= MAX_N;
      drawPrev();
    };

    // 기존 사진은 X 로 뺄 수 있다 (뺀 것은 저장할 때 실제로 지워진다)
    const drawKeep = () => {
      el('#anKeep', ov).innerHTML = keepImages
        .map((im, i) => `<figure><img src="${esc(im.url)}" alt="" /><button type="button" data-rmk="${i}">${ic('close')}</button></figure>`)
        .join('');
      el('#anKeep', ov).querySelectorAll('[data-rmk]').forEach((b) =>
        b.addEventListener('click', () => {
          keepImages.splice(Number(b.dataset.rmk), 1);
          drawKeep();
        }));
      sync();
    };
    drawKeep();

    el('#anFiles', ov).addEventListener('change', async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      await pickImages(files, picked, keepImages.length);
      drawPreview(el('#anPreview', ov), picked, sync);
      sync();
    });

    ['#anTitle', '#anBody'].forEach((s) => el(s, ov).addEventListener('input', drawPrev));

    const close = () => { ov.remove(); document.removeEventListener('keydown', onk, true); };
    const onk = (e) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onk, true);
    ov.querySelector('[data-x]').addEventListener('click', close);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });

    ov.querySelector('[data-ok]').addEventListener('click', async (e) => {
      const title = el('#anTitle', ov).value.trim();
      const body = el('#anBody', ov).value.trim();
      if (!title) return void (el('#anErr', ov).textContent = '제목을 입력해주세요.');
      const btn = e.currentTarget;
      const label = btn.textContent;
      btn.disabled = true;
      btn.innerHTML = `<span class="spinner"></span>${edit ? '저장' : '등록'} 중...`;
      try {
        // 사진이 붙으므로 수정도 등록과 같은 multipart 로 보낸다.
        // keepImages 에 없는 기존 사진은 서버가 저장소에서 지운다.
        const fd = new FormData();
        fd.append('title', title);
        fd.append('body', body);
        fd.append('categoryId', el('#anCat', ov).value);
        picked.forEach((f) => fd.append('images', f));
        if (edit) {
          fd.append('keepImages', JSON.stringify(keepImages));
          await api('/api/admin/qna/' + edit.id, { method: 'PATCH', body: fd });
          close();
          toast('수정했습니다.');
          openPost(edit.id);
          return;
        }
        fd.append('pinned', el('#anPin', ov).checked ? '1' : '0');
        await api('/api/admin/qna', { method: 'POST', body: fd });
        close();
        toast('등록했습니다.');
        state.page = 1;
        loadList();
      } catch (err) {
        el('#anErr', ov).textContent = err.message;
        btn.disabled = false;
        btn.textContent = label;
      }
    });
    el('#anTitle', ov).focus();
  }

  /* ============ 진행 단계 관리 ============
     단계를 코드에 박아두면 사업 사정이 바뀔 때마다 배포를 해야 한다.
     여기서 만들고 이름·순서·기본 문구를 고친다 — 팀 화면 트래커가 바로 따라온다. */
  const stepApi = (p, o) => api('/api/admin/qna-statuses' + (p || ''), o);
  const jsonPatch = (body) => ({
    method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  async function loadSteps() {
    const box = el('#aqSteps');
    box.innerHTML = '<div class="qna-skel"><i></i><i></i></div>';
    let d;
    try { d = await stepApi(); }
    catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    STATUSES = d.statuses || [];

    const preview = d.statuses.filter((s) => s.kind === 'step' && s.active);
    const toneOpt = (v, cur) =>
      `<option value="${v}"${v === cur ? ' selected' : ''}>${{ blue: '파랑 (진행)', grey: '회색 (세워둠)', red: '빨강 (문제)' }[v]}</option>`;

    box.innerHTML = `
      <div class="card">
        <div class="card-head split">
          <div class="ch-left">
            <h2>문의 진행 단계</h2>
            <p class="hint">팀 화면 문의 상세 맨 위에 아래 순서대로 트래커가 뜹니다.</p>
            <ul class="hint hint-list">
              <li><b>진행 단계</b> — 선 위의 점이 됩니다</li>
              <li><b>종결 상태</b>(보류·답변불가) — 선 대신 배너로 보입니다</li>
              <li><b>기본 문구</b> — 그 단계에 있는 모든 문의에 공통으로 보입니다.
                개별 문의에 따로 적은 설명이 있으면 그 쪽이 우선합니다</li>
            </ul>
          </div>
        </div>
        ${d.ready ? '' : `<div class="empty" style="margin-bottom:14px">
          <code>supabase/schema-qna-status.sql</code> 을 아직 적용하지 않아 기본값만 보입니다.
          적용해야 단계를 추가·수정할 수 있습니다.</div>`}

        ${preview.length ? `<div class="aq-steppreview">
          <span class="hint">팀에게 보이는 모습</span>
          <section class="qtk" style="--qtk-n:${preview.length}">
            <ol class="qtk-steps">
              ${preview.map((s, i) => `<li class="qtk-step ${i === 0 ? 'is-now' : 'is-next'} tone-${esc(s.tone)}">
                <span class="qtk-dot"></span><b class="qtk-name">${esc(s.label)}</b><i class="qtk-at"></i>
              </li>`).join('')}
            </ol>
          </section>
        </div>` : ''}

        <div class="team-add" style="grid-template-columns:1fr 150px auto">
          <input id="qsNewLabel" type="text" maxlength="20" placeholder="새 단계 이름 (예: NIPA 확인중)" />
          <select id="qsNewKind" class="mini">
            <option value="step">진행 단계</option>
            <option value="terminal">종결 상태</option>
          </select>
          <button class="btn primary" id="qsAdd">추가</button>
        </div>
        <p class="hint" style="margin:10px 0 0">새 단계는 맨 뒤에 붙습니다. 왼쪽 손잡이를 끌어 순서를 바꾸세요.</p>

        <div class="aq-items aq-steps" id="qsList">
          ${d.statuses.map((s) => `
            <div class="aq-item aq-stitem" draggable="true" data-row="${esc(s.id)}">
              <span class="aq-grip" aria-hidden="true">${ic('drag')}</span>
              <div class="tr-main">
                <b>${esc(s.label)}</b>
                <span class="q-st tone-${esc(s.tone)}${s.isDone ? ' is-done' : ''}">
                  ${s.kind === 'terminal' ? '종결' : '진행'}</span>
                ${s.isInitial ? '<span class="q-tag">시작</span>' : ''}
                ${s.isDone ? '<span class="q-tag answered">완료</span>' : ''}
                ${s.active ? '' : '<span class="q-tag pending">숨김</span>'}
                <div class="hint">문의 ${s.postCount}건</div>
              </div>
              <div class="tr-actions">
                <select class="mini" data-tone="${esc(s.id)}">${['blue', 'grey', 'red'].map((v) => toneOpt(v, s.tone)).join('')}</select>
                <button class="btn ghost sm" data-ren="${esc(s.id)}" data-label="${esc(s.label)}">이름 수정</button>
                ${s.kind === 'step' && !s.isInitial ? `<button class="btn ghost sm" data-init="${esc(s.id)}">시작으로</button>` : ''}
                ${s.kind === 'step' && !s.isDone ? `<button class="btn ghost sm" data-done="${esc(s.id)}">완료로</button>` : ''}
                <button class="btn ghost sm" data-vis="${esc(s.id)}" data-on="${s.active ? 1 : 0}">${s.active ? '숨기기' : '보이기'}</button>
                ${s.isInitial || s.isDone ? '' : `<button class="btn ghost sm danger" data-del="${esc(s.id)}" data-cnt="${s.postCount}" data-label="${esc(s.label)}">삭제</button>`}
              </div>
              <textarea class="aq-stdesc" data-desc="${esc(s.id)}" rows="2" maxlength="300"
                placeholder="이 단계의 기본 안내 문구 — 비우면 설명 없이 트래커만 보입니다">${esc(s.description)}</textarea>
            </div>`).join('')}
        </div>
      </div>`;

    box.querySelectorAll('select.mini').forEach((s) => window.UI && UI.refresh(s));

    const save = async (id, body, msg) => {
      try {
        await stepApi('/' + id, jsonPatch(body));
        if (msg) toast(msg);
        loadSteps();
      } catch (e) { toast(e.message, 'err'); }
    };

    el('#qsAdd').addEventListener('click', async () => {
      const label = el('#qsNewLabel').value.trim();
      if (!label) return toast('단계 이름을 입력해주세요.', 'err');
      try {
        await stepApi('', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            label, kind: el('#qsNewKind').value,
            // 맨 뒤에 붙인다 — 자리는 끌어서 옮긴다
            sortOrder: (d.statuses.length + 1) * 10,
            tone: el('#qsNewKind').value === 'terminal' ? 'grey' : 'blue',
          }),
        });
        toast('단계를 추가했습니다.');
        loadSteps();
      } catch (e) { toast(e.message, 'err'); }
    });

    // 기본 문구는 칸을 벗어날 때 저장한다 — 글자마다 보내면 요청이 쏟아진다
    box.querySelectorAll('[data-desc]').forEach((t) => {
      const was = t.value;
      t.addEventListener('blur', () => {
        if (t.value === was) return;
        save(t.dataset.desc, { description: t.value.trim() }, '기본 문구를 저장했습니다.');
      });
    });
    box.querySelectorAll('[data-tone]').forEach((s) =>
      s.addEventListener('change', () => save(s.dataset.tone, { tone: s.value })));
    box.querySelectorAll('[data-ren]').forEach((b) =>
      b.addEventListener('click', async () => {
        const name = await UI.prompt({
          title: '단계 이름 수정',
          message: '팀 화면 트래커에 이 이름 그대로 보입니다.',
          label: '단계 이름', value: b.dataset.label, maxLength: 20,
          confirmText: '저장', icon: ic('edit'),
        });
        if (name == null || name === b.dataset.label) return;
        save(b.dataset.ren, { label: name }, '이름을 바꿨습니다.');
      }));

    bindRowDrag(el('#qsList'), '/api/admin/qna-statuses/reorder', loadSteps);
    box.querySelectorAll('[data-init]').forEach((b) =>
      b.addEventListener('click', () => save(b.dataset.init, { isInitial: true }, '새 문의가 이 단계에서 시작합니다.')));
    box.querySelectorAll('[data-done]').forEach((b) =>
      b.addEventListener('click', () => save(b.dataset.done, { isDone: true }, '이 단계에 닿으면 완료로 집계합니다.')));
    box.querySelectorAll('[data-vis]').forEach((b) =>
      b.addEventListener('click', () => save(b.dataset.vis, { active: b.dataset.on !== '1' })));

    box.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const cnt = Number(b.dataset.cnt);
        const ok = await UI.confirm({
          title: `"${b.dataset.label}" 단계를 삭제할까요?`,
          message: cnt
            ? `이 단계에 있는 문의가 ${cnt}건 있습니다. 문의는 남지만 단계 표시가 사라집니다.`
            : '되돌릴 수 없습니다. 지난 상태 기록에는 이름이 남습니다.',
          confirmText: '삭제', danger: true, icon: ic('trash'),
        });
        if (!ok) return;
        try {
          await stepApi(`/${b.dataset.del}?force=1`, { method: 'DELETE' });
          toast('삭제했습니다.');
          loadSteps();
        } catch (e) { toast(e.message, 'err'); }
      }));
  }

  /* 단계 순서 바꾸기 — 끌어다 놓는다.
     끄는 동안에는 화면에서만 자리를 옮기고, 손을 뗀 뒤에 한 번만 서버에 보낸다.
     (움직일 때마다 보내면 요청이 쏟아지고 중간 순서가 DB 에 남는다) */
  function bindRowDrag(list, endpoint, reload) {
    if (!list) return;
    let held = null;

    list.querySelectorAll('[data-row]').forEach((row) => {
      row.addEventListener('dragstart', (e) => {
        held = row;
        row.classList.add('dragging');
        e.dataTransfer.effectAllowed = 'move';
        // Firefox 는 데이터가 없으면 드래그를 시작하지 않는다
        e.dataTransfer.setData('text/plain', row.dataset.row);
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('dragging');
        held = null;
        saveOrder();
      });
    });

    list.addEventListener('dragover', (e) => {
      if (!held) return;
      e.preventDefault();
      // 커서보다 아래에 있는 첫 행을 찾아 그 앞에 끼운다
      const after = [...list.querySelectorAll('[data-row]:not(.dragging)')]
        .find((r) => {
          const box = r.getBoundingClientRect();
          return e.clientY < box.top + box.height / 2;
        });
      if (after) list.insertBefore(held, after);
      else list.appendChild(held);
    });

    let saved = [...list.querySelectorAll('[data-row]')].map((r) => r.dataset.row).join(',');
    async function saveOrder() {
      const ids = [...list.querySelectorAll('[data-row]')].map((r) => r.dataset.row);
      if (ids.join(',') === saved) return; // 제자리에 놓았으면 보낼 것이 없다
      saved = ids.join(',');
      try {
        await api(endpoint, jsonPatch({ ids }));
        toast('순서를 바꿨습니다.');
        reload();
      } catch (e) {
        toast(e.message, 'err');
        reload(); // 실패하면 서버 순서로 되돌린다
      }
    }
  }

  // ============ 카테고리 관리 ============
  async function loadCats() {
    const box = el('#aqCats');
    box.innerHTML = '<div class="qna-skel"><i></i><i></i></div>';
    let d;
    try { d = await api('/api/admin/qna-categories'); }
    catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }
    CATS = d.categories.filter((c) => c.active);

    box.innerHTML = `
      <div class="card">
        <div class="card-head split">
          <div class="ch-left">
            <h2>Q&A 카테고리</h2>
            <p class="hint">팀이 글쓰기에서 직접 추가한 카테고리는 <b>팀 추가</b>로 표시됩니다.
              쓰지 않는 카테고리는 숨김으로 두면 새 글에서 선택되지 않습니다.</p>
          </div>
        </div>
        <div class="team-add" style="grid-template-columns:1fr auto">
          <input id="qcNewLabel" type="text" maxlength="20" placeholder="새 카테고리 이름" />
          <button class="btn primary" id="qcAdd">추가</button>
        </div>
        <p class="hint" style="margin:10px 0 0">새 카테고리는 맨 뒤에 붙습니다. 왼쪽 손잡이를 끌어 순서를 바꾸세요.</p>
        <div class="aq-items aq-steps" id="qcList">
          ${d.categories.map((c) => `
            <div class="aq-item aq-stitem" draggable="true" data-row="${esc(c.id)}">
              <span class="aq-grip" aria-hidden="true">${ic('drag')}</span>
              <div class="tr-main">
                <b>${esc(c.label)}</b>
                <div class="hint">글 ${c.postCount}건
                  ${c.createdBy === 'team' ? ' · <span class="q-tag">팀 추가</span>' : ''}
                  ${c.active ? '' : ' · <span class="q-tag pending">숨김</span>'}</div>
              </div>
              <div class="tr-actions">
                <button class="btn ghost sm" data-ren="${esc(c.id)}" data-label="${esc(c.label)}">이름 수정</button>
                <button class="btn ghost sm" data-vis="${esc(c.id)}" data-on="${c.active ? 1 : 0}">${c.active ? '숨기기' : '보이기'}</button>
                <button class="btn ghost sm danger" data-del="${esc(c.id)}" data-cnt="${c.postCount}" data-label="${esc(c.label)}">삭제</button>
              </div>
            </div>`).join('')}
        </div>
      </div>`;

    el('#qcAdd').addEventListener('click', async () => {
      const label = el('#qcNewLabel').value.trim();
      if (!label) return toast('카테고리 이름을 입력해주세요.', 'err');
      try {
        await api('/api/admin/qna-categories', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          // 맨 뒤에 붙인다 — 자리는 끌어서 옮긴다
          body: JSON.stringify({ label, sortOrder: (d.categories.length + 1) * 10 }),
        });
        toast('추가했습니다.');
        loadCats();
      } catch (e) { toast(e.message, 'err'); }
    });

    box.querySelectorAll('[data-ren]').forEach((b) =>
      b.addEventListener('click', async () => {
        const name = await UI.prompt({
          title: '카테고리 이름 수정',
          message: '팀 글쓰기 화면과 해시태그에 이 이름 그대로 보입니다.',
          label: '카테고리 이름', value: b.dataset.label, maxLength: 20,
          confirmText: '저장', icon: ic('edit'),
        });
        if (name == null || name === b.dataset.label) return;
        try {
          await api('/api/admin/qna-categories/' + b.dataset.ren, jsonPatch({ label: name }));
          toast('이름을 바꿨습니다.');
          loadCats();
        } catch (e) { toast(e.message, 'err'); }
      }));

    bindRowDrag(el('#qcList'), '/api/admin/qna-categories/reorder', loadCats);

    box.querySelectorAll('[data-vis]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          await api('/api/admin/qna-categories/' + b.dataset.vis, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ active: b.dataset.on !== '1' }),
          });
          loadCats();
        } catch (e) { toast(e.message, 'err'); }
      }));

    box.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const cnt = Number(b.dataset.cnt);
        const ok = await UI.confirm({
          title: `"${b.dataset.label}" 카테고리를 삭제할까요?`,
          message: cnt
            ? `이 카테고리를 쓰는 글이 ${cnt}건 있습니다. 글은 남고 카테고리만 "기타"로 표시됩니다.`
            : '되돌릴 수 없습니다.',
          confirmText: '삭제', danger: true, icon: ic('trash'),
        });
        if (!ok) return;
        try {
          await api(`/api/admin/qna-categories/${b.dataset.del}?force=1`, { method: 'DELETE' });
          toast('삭제했습니다.');
          loadCats();
        } catch (e) { toast(e.message, 'err'); }
      }));
  }

  // ============ 게시판 공지 (팀 질의응답 화면 상단 배너) ============
  async function loadNotices() {
    const box = el('#aqNotices');
    box.innerHTML = '<div class="qna-skel"><i></i><i></i></div>';
    let d;
    try { d = await api('/api/admin/qna-notices'); }
    catch (e) { box.innerHTML = `<div class="empty">${esc(e.message)}</div>`; return; }

    box.innerHTML = `
      <div class="card">
        <div class="card-head split">
          <div class="ch-left">
            <h2>게시판 공지 (질의응답 상단)</h2>
            <p class="hint">팀 질의응답 화면 <b>맨 위</b>에 파란 안내 카드로 뜹니다. 여러 건이면 첫 번째 제목이 보이고 <b>외 N건</b>이 붙으며, 팀이 접어둘 수 있습니다.
              증빙 제출·내 제출 현황 오른쪽에 뜨는 <b>전역 공지</b>(항목 관리 탭)와는 별개입니다 — 이건 질의응답에서만 보입니다.
              본문에는 <b>**굵게**</b> · <b>[링크](https://...)</b> 서식을 쓸 수 있습니다.</p>
          </div>
          <div class="ch-right">
            <button class="btn primary sm icon-btn" id="qnAdd">${ic('plus')}<span>공지 추가</span></button>
          </div>
        </div>
        <div class="aq-items" id="qnList">
          ${d.notices.length ? d.notices.map(noticeRow).join('') : '<div class="empty">등록된 공지가 없습니다.</div>'}
        </div>
      </div>`;

    el('#qnAdd').addEventListener('click', () => noticeModal(null));
    box.querySelectorAll('[data-edit]').forEach((b) =>
      b.addEventListener('click', () => noticeModal(d.notices.find((n) => n.id === b.dataset.edit))));
    box.querySelectorAll('[data-vis]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          await api('/api/admin/qna-notices/' + b.dataset.vis, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ active: b.dataset.on !== '1' }),
          });
          loadNotices();
        } catch (e) { toast(e.message, 'err'); }
      }));
    box.querySelectorAll('[data-del]').forEach((b) =>
      b.addEventListener('click', async () => {
        const ok = await UI.confirm({ title: '이 공지를 삭제할까요?', confirmText: '삭제', danger: true, icon: ic('trash') });
        if (!ok) return;
        try {
          await api('/api/admin/qna-notices/' + b.dataset.del, { method: 'DELETE' });
          toast('삭제했습니다.');
          loadNotices();
        } catch (e) { toast(e.message, 'err'); }
      }));
  }

  function noticeRow(n) {
    return `<div class="aq-item">
      <div class="tr-main">
        <b>${esc(n.title)}${n.active ? '' : ' <span class="q-tag pending">숨김</span>'}</b>
        <div class="hint">${n.body ? esc(n.body).slice(0, 90) : '(본문 없음)'} · 정렬 ${n.sortOrder}</div>
      </div>
      <div class="tr-actions">
        <button class="btn ghost sm" data-edit="${esc(n.id)}">편집</button>
        <button class="btn ghost sm" data-vis="${esc(n.id)}" data-on="${n.active ? 1 : 0}">${n.active ? '숨기기' : '보이기'}</button>
        <button class="btn ghost sm danger" data-del="${esc(n.id)}">삭제</button>
      </div>
    </div>`;
  }

  function noticeModal(n) {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay show';
    ov.innerHTML = `<div class="modal modal-lg" role="dialog" aria-modal="true">
      <h3>${n ? '공지 편집' : '공지 추가'}</h3>
      <div class="form-col">
        <label>제목<input id="nTitle" type="text" maxlength="80" value="${n ? esc(n.title) : ''}" placeholder="예) 8월 정산 일정 안내" /></label>
        <label>본문 <span class="opt">(선택)</span>
          <textarea id="nBody" rows="4" maxlength="1000" placeholder="**8월 15일(금)**까지 제출해주세요.">${n ? esc(n.body || '') : ''}</textarea>
          <span class="hint">**굵게** · __밑줄__ · [링크](https://...) 를 쓸 수 있습니다.
            한 건이 한두 줄로 끝나게 짧게 적어주세요.</span>
        </label>
        <label>링크 <span class="opt">(선택 · "자세히 보기" 버튼)</span>
          <input id="nLink" type="text" maxlength="500" value="${n ? esc(n.linkUrl || '') : ''}" placeholder="https://..." />
        </label>
        <label>정렬 순서 <span class="opt">(작을수록 위)</span>
          <input id="nOrder" type="number" value="${n ? n.sortOrder : 0}" />
        </label>
        <div class="err" id="nErr"></div>

        <div class="nv-wrap">
          <span class="nv-cap">팀 화면에서 이렇게 보입니다</span>
          <div class="nv-stage" id="nPrev"></div>
        </div>
      </div>
      <div class="row-btns">
        <button class="btn ghost" data-x>취소</button>
        <button class="btn primary" data-ok>저장</button>
      </div>
    </div>`;
    document.body.appendChild(ov);

    // 미리보기 — 팀 화면과 같은 마크업·클래스를 써서 서식이 실제로 어떻게 보이는지 확인
    const drawPrev = () => {
      const title = el('#nTitle', ov).value.trim() || '(제목 없음)';
      const body = el('#nBody', ov).value;
      const link = el('#nLink', ov).value.trim();
      el('#nPrev', ov).innerHTML = `<section class="qna-notice">
        <div class="qn-head">${ic('megaphone')}<b>${esc(title)}</b></div>
        <div class="qn-body"><p class="qn-item">${body ? `<span class="qn-x">${renderNote(body)}</span>` : '<i class="hint">본문 없음</i>'}${
          link ? ` <a class="qn-link" href="#" onclick="return false">자세히 보기${ic('external')}</a>` : ''
        }</p></div>
      </section>`;
    };
    ['#nTitle', '#nBody', '#nLink'].forEach((s) =>
      el(s, ov).addEventListener('input', drawPrev));
    drawPrev();

    const close = () => { ov.remove(); document.removeEventListener('keydown', onk, true); };
    const onk = (e) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onk, true);
    ov.querySelector('[data-x]').addEventListener('click', close);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });

    ov.querySelector('[data-ok]').addEventListener('click', async () => {
      const title = el('#nTitle', ov).value.trim();
      if (!title) return void (el('#nErr', ov).textContent = '제목을 입력해주세요.');
      const payload = {
        title,
        body: el('#nBody', ov).value,
        linkUrl: el('#nLink', ov).value.trim(),
        sortOrder: Number(el('#nOrder', ov).value) || 0,
      };
      try {
        await api(n ? '/api/admin/qna-notices/' + n.id : '/api/admin/qna-notices', {
          method: n ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        close();
        toast('저장했습니다.');
        loadNotices();
      } catch (e) { el('#nErr', ov).textContent = e.message; }
    });
    el('#nTitle', ov).focus();
  }

  // ============ 진입점 ============
  let inited = false;
  function open() {
    if (!inited) { initSubTabs(); inited = true; }
    const active = document.querySelector('.aq-tab.active');
    const k = active ? active.dataset.aq : 'posts';
    if (k === 'cats') loadCats();
    else if (k === 'notices') loadNotices();
    else if (VIEW === 'detail' && CURRENT) openPost(CURRENT);
    else loadList();
  }

  window.AQNA = { open, refreshBadge };
})();
