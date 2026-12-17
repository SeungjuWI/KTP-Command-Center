'use strict';

/* 질의응답(Q&A) — 팀 화면.
   팀은 다른 팀의 질문을 볼 수 있지만 작성 팀은 알 수 없고, 고정 닉네임만 노출된다.
   team.js 가 먼저 로드되어 window.QNA_CTX / esc / toast / ICONS / renderNote 를 제공한다. */
(function () {
  const el = (s, root = document) => root.querySelector(s);
  const ic = (k) => (window.ICONS ? window.ICONS[k] || '' : '');

  let CTX = null; // { token, team }
  let ME = null; // { nickname, teamName }
  let VIEW = 'list'; // list | detail
  let CURRENT = null; // 상세 보고 있는 글 id
  let CATS = [];
  let STATUSES = []; // 진행 단계 정의 — 운영사무국이 관리자 화면에서 정한다
  // 내 글에 생긴 소식 — 공식답변 + 진행 상태 변경
  // [{ key, kind:'answer'|'status', postId, title, label?, note?, at }]
  let ANSWERS = [];
  let booted = false;

  // category 는 여러 개 고를 수 있다 (고를 때마다 필터 칩이 늘어난다)
  const state = { q: '', cats: [], status: 'all', sort: 'new', page: 1 };
  let WRITING = false; // 작성 중이면 목록을 다시 그려도 패널을 덮어쓰지 않는다
  let LAST = null; // 마지막 목록 응답 (상세를 열어도 목록을 다시 안 부르려고)
  const api = (p) => `/api/t/${encodeURIComponent(CTX.token)}/qna${p || ''}`;

  /* ---- 알림 "읽음" 표시는 로컬에 둔다 (팀 로그인이 없어서 서버가 읽음을 알 수 없음) ----
     소식 하나마다 key 를 받아 그것을 읽었는지로 센다.
     예전에는 글 하나당 답변 시각 하나만 봤는데, 이제 상태 변경도 소식이라
     같은 글에서 여러 건이 뜬다. */
  const seenKey = () => `ktp_qna_seen:${CTX.token}`;
  function seenMap() {
    try { return JSON.parse(localStorage.getItem(seenKey()) || '{}'); } catch { return {}; }
  }
  // 글을 열면 그 글의 소식은 다 읽은 것으로 친다
  function markSeen(postId) {
    const mine = ANSWERS.filter((x) => x.postId === postId);
    if (!mine.length) return;
    const m = seenMap();
    let changed = false;
    mine.forEach((x) => { if (!m[x.key]) { m[x.key] = 1; changed = true; } });
    if (!changed) return;
    try { localStorage.setItem(seenKey(), JSON.stringify(m)); } catch {}
    paintBadge();
  }
  const unreadAnswers = () => {
    const m = seenMap();
    return ANSWERS.filter((a) => !m[a.key]);
  };
  function paintBadge() {
    const unread = unreadAnswers();
    const dot = el('#qnaDot');
    if (dot) dot.classList.toggle('hidden', unread.length === 0);
    renderNoti(unread);
  }

  /* 단계 이름은 운영사무국이 짓는다 — 무엇이 올지 모른다.
     받침을 보고 조사를 고른다: "답변완료로" / "NIPA 확인중으로".
     (ㄹ 받침은 "서울로" 처럼 '로' 를 쓴다) */
  function ro(word) {
    const c = (word || '').trim().slice(-1).charCodeAt(0);
    if (!(c >= 0xac00 && c <= 0xd7a3)) return '(으)로'; // 한글이 아니면 판단하지 않는다
    const jong = (c - 0xac00) % 28;
    return jong === 0 || jong === 8 ? '로' : '으로';
  }

  // 소식 한 줄 — 공식답변이냐 상태 변경이냐에 따라 아이콘과 머리말이 다르다
  function notiItem(a, isNew) {
    // 자료실 공지 — 모든 팀에게 같은 소식. 누르면 자료실로 간다
    if (a.kind === 'notice')
      return `<button type="button" class="noti-item${isNew ? ' new' : ''}" data-notice="${esc(a.key)}">
        <span class="noti-ic nt">${ic('megaphone')}</span>
        <span class="noti-main">
          <b>KTP운영사무국이 자료실 공지를 ${a.edited ? '수정했어요' : '올렸어요'}</b>
          <em>${esc(a.title || '')}</em>
          <i>${when(a.at)}</i>
        </span>
      </button>`;
    const status = a.kind === 'status';
    const head = status
      ? `<b><span class="noti-st">${esc(a.label)}</span>${ro(a.label)} 바뀌었어요</b>`
      : '<b>KTP운영사무국 답변이 달렸어요</b>';
    return `<button type="button" class="noti-item${isNew ? ' new' : ''}" data-noti="${esc(a.postId)}">
      <span class="noti-ic${status ? ' st' : ''}">${ic(status ? 'clock' : 'checkFill')}</span>
      <span class="noti-main">
        ${head}
        <em>${esc(a.title || '')}</em>
        ${status && a.note ? `<u>${esc(a.note)}</u>` : ''}
        <i>${when(a.at)}</i>
      </span>
    </button>`;
  }

  // 사이드바 알림 — 버튼을 누르면 바로 아래로 목록이 펼쳐진다
  function renderNoti(unread) {
    const btn = el('#notiBtn');
    const box = el('#notiList');
    if (!btn || !box) return;
    // 받은 알림이 없어도 버튼은 남긴다 — 없으면 사라져 "어디 갔지?" 가 된다
    btn.classList.remove('hidden');
    const cnt = el('#notiCount');
    if (cnt) {
      cnt.textContent = String(unread.length);
      cnt.classList.toggle('hidden', unread.length === 0);
    }
    const seen = seenMap();
    box.innerHTML = ANSWERS.length
      ? ANSWERS.map((a) => notiItem(a, !seen[a.key])).join('')
      : '<div class="noti-none">아직 받은 알림이 없어요.</div>';
    box.querySelectorAll('[data-noti]').forEach((b) =>
      b.addEventListener('click', () => {
        closeNoti();
        if (window.goTab) goTab('qna');
        openPost(b.dataset.noti, { keepList: true });
      }));
    box.querySelectorAll('[data-notice]').forEach((b) =>
      b.addEventListener('click', () => {
        closeNoti();
        if (window.goTab) goTab('library'); // 자료실을 열면 공지 소식은 읽은 것이 된다
      }));
  }
  function closeNoti() {
    const btn = el('#notiBtn');
    const box = el('#notiList');
    if (!btn || !box) return;
    box.hidden = true;
    btn.setAttribute('aria-expanded', 'false');
    btn.classList.remove('open');
  }
  function bindNoti() {
    const btn = el('#notiBtn');
    const box = el('#notiList');
    if (!btn || !box || btn.dataset.bound) return;
    btn.dataset.bound = '1';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const on = box.hidden;
      box.hidden = !on;
      btn.setAttribute('aria-expanded', on ? 'true' : 'false');
      btn.classList.toggle('open', on);
    });
    document.addEventListener('click', (e) => {
      if (!box.hidden && !box.contains(e.target) && e.target !== btn) closeNoti();
    });
  }

  // ---- 첨부 이미지 고르기 (크기·형식·개수를 즉시 검사) ----
  const MAX_MB = 3, MAX_N = 5; // 서버(lib/qnaRoutes.js) 한도와 같게
  const mb = (b) =>
    b >= 1024 * 1024 ? (b / 1024 / 1024).toFixed(1) + 'MB' : Math.max(1, Math.round(b / 1024)) + 'KB';
  // 첨부 상태를 늘 보여준다 — 다 올린 뒤에 "왜 안 되지" 를 겪지 않게
  function attHint(id, picked, keep) {
    const box = el(id);
    if (!box) return;
    const n = (keep || 0) + picked.length;
    const size = picked.reduce((a, f) => a + f.size, 0);
    // 직접 줄여 올리라고 하지 않는다 — 올릴 때 자동으로 줄인다
    box.textContent = n
      ? `${n}/${MAX_N}장${size ? ' · ' + mb(size) : ''} · 줄여서 보냅니다`
      : `JPG · PNG · GIF · WEBP · 최대 ${MAX_N}장 · 큰 사진은 올릴 때 자동으로 줄입니다`;
    box.classList.toggle('full', n >= MAX_N);
  }
  const OK_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
  // 업로드 전에 사진을 줄인다.
  // 폰 사진은 한 장에 3~8MB인데, Vercel 함수는 요청 본문이 4.5MB를 넘으면
  // 서버에 닿기도 전에 끊는다. 긴 변 1600px · JPEG 로 줄이면 보통 200~400KB가 된다.
  const SHRINK_EDGE = 1600, SHRINK_Q = 0.82;
  // 축소 규칙은 ui.js 에 있다 — 관리자 화면도 같은 것을 쓴다
  const shrink = (file) => UI.shrinkImage(file, SHRINK_EDGE, SHRINK_Q);

  // 고른 파일을 검사·축소해 담는다. draw 는 미리보기 갱신 콜백.
  async function takeFiles(files, picked, already, draw) {
    const ok = [];
    for (const f of files) {
      if (already + picked.length + ok.length >= MAX_N) {
        toast(`이미지는 최대 ${MAX_N}장까지 올릴 수 있어요.`, 'bad');
        break;
      }
      if (!OK_TYPES.includes(f.type)) {
        toast(`"${f.name}" 은(는) 올릴 수 없는 형식이에요. JPG · PNG · GIF · WEBP 만 가능합니다.`, 'bad');
        continue;
      }
      const small = await shrink(f);
      if (small.size > MAX_MB * 1024 * 1024) {
        toast(`"${f.name}" 은(는) 줄여도 ${mb(small.size)}로 너무 큽니다.`, 'bad');
        continue;
      }
      ok.push(small);
    }
    ok.forEach((f) => picked.push(f));
    if (draw) draw();
    return ok.length;
  }

  // 드래그 & 붙여넣기 — 파일 선택 버튼을 안 눌러도 되게
  function bindDrop(zone, picked, already, draw) {
    if (!zone) return;
    ['dragenter', 'dragover'].forEach((ev) =>
      zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.add('drop-on'); }));
    ['dragleave', 'drop'].forEach((ev) =>
      zone.addEventListener(ev, (e) => { e.preventDefault(); zone.classList.remove('drop-on'); }));
    zone.addEventListener('drop', (e) => {
      const fs = [...(e.dataTransfer.files || [])].filter((f) => f.type.startsWith('image/'));
      if (fs.length) takeFiles(fs, picked, already(), draw);
    });
    // Ctrl/Cmd+V — 이 영역 안에 포커스가 있을 때만
    zone.addEventListener('paste', (e) => {
      const fs = [...(e.clipboardData.files || [])].filter((f) => f.type.startsWith('image/'));
      if (!fs.length) return;
      e.preventDefault();
      takeFiles(fs, picked, already(), draw);
    });
  }

  function pickImages(files, picked, already) {
    let added = 0;
    for (const f of files) {
      if (already + picked.length >= MAX_N) {
        toast(`이미지는 최대 ${MAX_N}장까지 올릴 수 있어요. ${added}장만 추가했습니다.`, 'bad');
        break;
      }
      if (!OK_TYPES.includes(f.type)) {
        toast(`"${f.name}" 은(는) 올릴 수 없는 형식이에요. JPG · PNG · GIF · WEBP 만 가능합니다.`, 'bad');
        continue;
      }
      if (f.size > MAX_MB * 1024 * 1024) {
        toast(
          `"${f.name}" 은(는) ${(f.size / 1024 / 1024).toFixed(1)}MB로 최대 ${MAX_MB}MB를 넘어요. ` +
          `사진 크기를 줄여서 올려주세요.`, 'bad');
        continue;
      }
      picked.push(f);
      added++;
    }
    return added;
  }

  // ---- 표시 헬퍼 ----
  function when(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    const min = Math.floor((Date.now() - d.getTime()) / 60000);
    if (min < 1) return '방금 전';
    if (min < 60) return `${min}분 전`;
    if (min < 1440) return `${Math.floor(min / 60)}시간 전`;
    if (min < 2880) return '어제';
    if (min < 10080) return `${Math.floor(min / 1440)}일 전`;
    return d.toLocaleDateString('ko-KR', { year: '2-digit', month: 'short', day: 'numeric' });
  }

  // 닉네임에서 아바타 색을 뽑는다 — 디자인 토큰 안에서만 고른다.
  const AV = ['#3182F6', '#1B64DA', '#194AA6', '#4E5968', '#333D4B', '#F04452', '#E42939', '#6B7684'];
  function avatar(author, small) {
    // 운영사무국은 피그마처럼 파란 인증 배지(별 모양 + 체크)
    if (author.isAdmin)
      return `<span class="qav${small ? ' sm' : ''} admin" title="KTP운영사무국 공식">${ic('verified')}</span>`;
    const n = author.nickname || '?';
    let h = 0;
    for (let i = 0; i < n.length; i++) h = (h * 31 + n.charCodeAt(i)) >>> 0;
    // "활기찬 독수리" → 마지막 낱말의 첫 글자("독")를 이니셜로
    const initial = (n.split(/\s+/).pop() || n)[0] || '?';
    return `<span class="qav${small ? ' sm' : ''}" style="background:${AV[h % AV.length]}">${esc(initial)}</span>`;
  }

  const catTag = (p) => `<span class="q-tag cat">${esc(p.categoryLabel)}</span>`;

  // ---- 진행 상태 ----
  // 단계 이름·색은 서버가 정해 내려준다. 화면에는 코드로 박힌 단계가 없다.
  const stOf = (p) => p.status || { label: p.answered ? '답변완료' : '접수완료', tone: p.answered ? 'green' : 'blue', kind: 'step', isDone: !!p.answered };
  function statusBadge(p) {
    const s = stOf(p);
    return `<span class="q-st tone-${esc(s.tone || 'blue')}${s.isDone ? ' is-done' : ''}">
      ${s.isDone ? ic('check') : '<i class="q-st-dot"></i>'}${esc(s.label)}</span>`;
  }

  /* 배달 추적처럼 — 지나온 단계는 채우고, 지금 단계에 점을 세운다.
     팀이 "답이 왜 없지" 대신 "지금 NIPA 확인중이구나" 를 읽게 하는 게 전부다.
     flow  : 단계 정의(활성만, 정렬순)
     events: 이 글이 실제로 지나온 이력 — 단계마다 시각을 찍는 데 쓴다 */
  function tracker(p, flow, events) {
    const s = stOf(p);
    const steps = (flow || []).filter((x) => x.kind === 'step');
    if (!steps.length) return '';
    // 되돌아온 적이 있으면 같은 단계가 이력에 여러 번 있다.
    // 시각은 처음 닿은 때, 설명은 마지막에 적은 것 — 둘의 쓸모가 다르다.
    const at = {};
    const past = {};
    (events || []).forEach((e) => {
      if (!at[e.statusId]) at[e.statusId] = e.at;
      if (e.note) past[e.statusId] = { note: e.note, at: e.at };
    });

    // 보류·답변불가는 진행선 위의 점이 아니다 — 선을 그리면 "곧 다음 단계" 로 읽힌다
    if (s.kind === 'terminal') {
      const note = (s.note || '').trim();
      return `<section class="qtk qtk-stop tone-${esc(s.tone || 'grey')}" aria-label="문의 진행 상태">
        <div class="qtk-stop-head">${ic('alert')}<b>${esc(s.label)}</b>
          ${s.at ? `<i>${when(s.at)}</i>` : ''}</div>
        ${note ? `<p class="qtk-stop-note">${esc(note)}</p>` : ''}
      </section>`;
    }

    const cur = Math.max(0, steps.findIndex((x) => x.id === s.id));
    // 단계마다 그때 적어둔 설명. 지금 단계는 최신 설명(기본 문구 폴백 포함)을 쓴다.
    const noteOf = (x, i) => {
      if (i === cur) return { note: (s.note || '').trim(), at: s.at };
      if (i < cur && past[x.id]) return past[x.id];
      return null;
    };
    // 지나온 설명까지 카드로 쌓으면 트래커보다 덩치가 커진다 — 한 줄 로그로 눕힌다.
    // 최근 것이 위 (방금 무슨 일이 있었는지가 먼저 읽혀야 한다)
    const log = steps
      .map((x, i) => ({ x, i, n: noteOf(x, i) }))
      .filter((r) => r.n && r.n.note)
      .reverse();

    return `<section class="qtk" aria-label="문의 진행 상태" style="--qtk-n:${steps.length}">
      <ol class="qtk-steps">
        ${steps.map((x, i) => {
          const k = i < cur ? 'is-past' : i === cur ? 'is-now' : 'is-next';
          // 아직 안 온 단계에는 시각을 쓰지 않는다 — 되돌린 적이 있으면
          // 이력에 시각이 남아 있어서, 그대로 찍으면 이미 지나온 것처럼 읽힌다
          const t = i <= cur ? at[x.id] : null;
          return `<li class="qtk-step ${k} tone-${esc(x.tone || 'blue')}"${i === cur ? ' aria-current="step"' : ''}>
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
      .map((im) => `<button type="button" class="qna-thumb" data-full="${esc(im.url)}"><img src="${esc(im.url)}" alt="${esc(im.name || '첨부 이미지')}" loading="lazy" /></button>`)
      .join('')}</div>`;
  }

  // ============ 상단 (알림 종만 남기고 검색은 피드 안으로) ============
  // 피그마 03 목록: 검색·질문하기·필터가 피드 첫 카드 안에 들어간다.
  // ============ 목록 ============
  async function loadList(keepDetail) {
    VIEW = 'list';
    if (!keepDetail) CURRENT = null;
    const feed = el('#qnaFeed');
    // 검색·필터로 다시 받아올 때는 뼈대로 갈아치우지 않는다.
    // 갈아치우면 검색칸이 사라져 치던 글자와 커서를 잃는다 (검색이 안 먹는 것처럼 보였다).
    const first = !el('#qnaQ');
    if (first) {
      feed.innerHTML = '<div class="qna-skel"><i style="height:187px"></i><i style="height:271px"></i><i style="height:252px"></i></div>';
    } else {
      feed.classList.add('is-busy');
    }
    const qs = new URLSearchParams({
      q: state.q, category: state.cats.join(','), status: state.status,
      sort: state.sort, page: String(state.page),
    });
    let d;
    try {
      const r = await fetch(api('?' + qs));
      d = await safeJson(r);
      if (!r.ok) throw new Error(d.error || '불러오지 못했습니다.');
    } catch (e) {
      feed.classList.remove('is-busy');
      feed.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
      return;
    }
    feed.classList.remove('is-busy');
    ME = d.me;
    CATS = d.categories || [];
    STATUSES = d.statuses || [];
    LAST = d;
    paintNickname();
    renderFeed(d);
    // 첫 진입에는 목록의 첫 글을 상세에 띄워둔다 (오른쪽이 비어 보이지 않게)
    // 처음에는 목록만 전체 폭으로. 글을 고르면 그때 2단으로 갈라진다.
    if (WRITING) return;           // 작성 중에는 오른쪽 패널을 건드리지 않는다
    if (CURRENT) openPost(CURRENT, { keepList: true });
    else closeDetail();
  }

  // 상세 닫기 → 목록 전체 폭
  function closeDetail() {
    CURRENT = null;
    WRITING = false;
    setSplit(false);
    el('#qnaRail').innerHTML = '';
    markSelected(null);
  }
  function setSplit(on) {
    const g = document.querySelector('.qna-grid');
    if (g) g.classList.toggle('split', !!on);
    // 목록 폭이 바뀌므로 사진이 가려지는지 다시 잰다
    requestAnimationFrame(() => syncShots());
  }

  function paintNickname() {
    const n = el('#sideNick');
    if (!n || !ME) return;
    n.innerHTML = `${ic('user')}<span>${esc(ME.nickname)}</span>`;
    n.hidden = false;
    n.title = '다른 팀에는 이 닉네임으로만 보여요';
  }

  // 지금 걸려 있는 필터를 칩으로 — 각 칩의 ✕ 로 하나씩 해제한다
  function filterChips() {
    const out = [];
    if (state.q) out.push({ k: 'q', label: `"${state.q}"` });
    if (state.status !== 'all') {
      const s = STATUSES.find((x) => x.id === state.status);
      out.push({ k: 'status', label: s ? s.label : state.status });
    }
    state.cats.forEach((id) => {
      const c = CATS.find((x) => x.id === id);
      out.push({ k: 'cat:' + id, label: c ? c.label : id });
    });
    if (state.sort !== 'new')
      out.push({ k: 'sort', label: state.sort === 'hot' ? '관심순' : '오래된순' });
    return out;
  }

  // 게시판 공지 — 검색·필터 위. 접어두면 그 상태를 기억한다.
  // (항목 관리의 '전역 공지'는 제출 화면용, 이건 질의응답 전용 안내)
  const noticeKey = () => `ktp_qna_notice_off:${CTX.token}`;
  function noticeOff() {
    try { return localStorage.getItem(noticeKey()) === '1'; } catch { return false; }
  }
  /* 게시판 공지 — 한 건이 한 줄로 끝나게 제목과 본문을 같은 줄에 흘린다.
     제목을 블록으로 띄우면 짧은 공지 세 건이 아홉 줄이 되어 아무도 안 읽는다. */
  function noticeHtml(notices) {
    if (!notices || !notices.length) return '';
    const off = noticeOff();
    const many = notices.length > 1;
    return `<section class="qna-notice${off ? ' folded' : ''}" id="qnaNotice">
      <button type="button" class="qn-head" id="qnNotiToggle" aria-expanded="${off ? 'false' : 'true'}">
        ${ic('megaphone')}
        <b>${many ? '게시판 공지' : esc(notices[0].title || '게시판 공지')}</b>
        ${many ? `<span class="qn-more">${notices.length}건</span>` : ''}
        <span class="qn-chev">${ic('back')}</span>
      </button>
      <div class="qn-body">${notices.map((n) => noticeItem(n, many)).join('')}</div>
    </section>`;
  }

  function noticeItem(n, many) {
    // 한 건일 때는 제목이 이미 머리줄에 있으니 본문만
    const t = many ? `<b class="qn-t">${esc(n.title)}</b>` : '';
    const body = n.body ? `<span class="qn-x">${renderNote(n.body)}</span>` : '';
    const link = n.linkUrl
      ? ` <a class="qn-link" href="${esc(n.linkUrl)}" target="_blank" rel="noopener noreferrer">자세히 보기${ic('external')}</a>`
      : '';
    return `<p class="qn-item">${t}${body}${link}</p>`;
  }

  function toolbarHtml() {
    const chips = filterChips();
    const opt = (v, cur, t) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${t}</option>`;
    return `<div class="qna-tool">
      <div class="qt-top">
        <div class="qt-search">${ic('search')}
          <input id="qnaQ" type="search" placeholder="Search" value="${esc(state.q)}" />
        </div>
        <button class="btn primary icon-btn qt-new" id="qnaNew">${ic('plus')}<span>질문하기</span></button>
      </div>
      <div class="qt-selects">
        <select id="qnaStatus" class="mini">
          ${opt('all', state.status, '전체 상태')}
          ${STATUSES.map((s) => opt(s.id, state.status, s.label)).join('')}
        </select>
        <select id="qnaSort" class="mini">
          ${opt('new', state.sort, '최신순')}${opt('hot', state.sort, '관심순')}${opt('oldest', state.sort, '오래된순')}
        </select>
        <select id="qnaCat" class="mini">
          <option value="">카테고리</option>
          ${CATS.filter((c) => !state.cats.includes(c.id))
            .map((c) => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}
        </select>
      </div>
      ${chips.length ? `<div class="qt-chips">
        <span class="qt-cnt">선택된 필터 <b>${chips.length}</b></span>
        <button type="button" class="qt-reset" id="qnaReset" title="필터 모두 해제">${ic('refresh')}</button>
        ${chips.map((c) => `<button type="button" class="qt-chip" data-off="${c.k}">
            <span>${esc(c.label)}</span><i>${ic('close')}</i></button>`).join('')}
      </div>` : ''}
    </div>`;
  }

  function renderFeed(d) {
    const feed = el('#qnaFeed');
    const pinnedHtml = d.pinned.length
      ? `<div class="qna-sec">
           <span class="qs-t">${ic('pin')}고정 <b>${d.pinned.length}건</b></span>
           ${d.pinned.length > 2 ? `<span class="qs-nav">
             <button type="button" class="qna-arrow" data-pin="-1" aria-label="이전">${ic('back')}</button>
             <button type="button" class="qna-arrow" data-pin="1" aria-label="다음">${ic('back')}</button>
           </span>` : ''}
         </div>
         <div class="pin-track" id="pinTrack">${d.pinned.map(pinCard).join('')}</div>`
      : '';
    const listHtml = d.posts.length
      ? `<div class="qna-sec"><span class="qs-t">${ic('list')}전체 <b>${d.total}건</b></span></div>
         <div class="qna-list">${d.posts.map(listRow).join('')}</div>${pager(d)}`
      : `<div class="empty">${state.q || state.cats.length || state.status !== 'all'
          ? '조건에 맞는 질문이 없습니다.'
          : '아직 등록된 질문이 없습니다. 첫 질문을 남겨보세요.'}</div>`;

    // 검색칸도 이 안에 있어 같이 다시 그려진다. 치던 글자·커서를 잃지 않게 감싼다.
    UI.keepTyping('#qnaQ', () => {
      feed.innerHTML = noticeHtml(d.notices) + toolbarHtml() + pinnedHtml + listHtml;
    });

    if (window.UI) ['#qnaStatus', '#qnaSort', '#qnaCat'].forEach((s2) => UI.refresh(el(s2)));
    const input = el('#qnaQ');
    let t;
    input.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const q = input.value.trim();
        if (q === state.q) return; // 같은 말이면 다시 받아오지 않는다
        state.q = q;
        state.page = 1;
        loadList(true);
      }, 320);
    });
    el('#qnaNew').addEventListener('click', () => openWriter());
    el('#qnaStatus').addEventListener('change', (e) => { state.status = e.target.value; state.page = 1; loadList(true); });
    el('#qnaSort').addEventListener('change', (e) => { state.sort = e.target.value; state.page = 1; loadList(true); });
    el('#qnaCat').addEventListener('change', (e) => {
      const v = e.target.value;
      if (!v) return;
      if (!state.cats.includes(v)) state.cats.push(v); // 고를 때마다 칩이 하나씩 늘어난다
      state.page = 1;
      loadList(true);
    });
    const reset = el('#qnaReset');
    if (reset) reset.addEventListener('click', () => {
      Object.assign(state, { q: '', cats: [], status: 'all', sort: 'new', page: 1 });
      loadList(true);
    });
    feed.querySelectorAll('[data-off]').forEach((b) => b.addEventListener('click', () => {
      const k = b.dataset.off;
      if (k.startsWith('cat:')) state.cats = state.cats.filter((x) => x !== k.slice(4));
      else state[k] = k === 'status' ? 'all' : k === 'sort' ? 'new' : '';
      state.page = 1;
      loadList(true);
    }));
    const nt = el('#qnNotiToggle');
    if (nt) nt.addEventListener('click', () => {
      const box = el('#qnaNotice');
      const folded = box.classList.toggle('folded');
      nt.setAttribute('aria-expanded', folded ? 'false' : 'true');
      try { localStorage.setItem(noticeKey(), folded ? '1' : '0'); } catch {}
    });

    const track = el('#pinTrack');
    feed.querySelectorAll('[data-pin]').forEach((b) => b.addEventListener('click', () => {
      if (!track) return;
      track.scrollBy({ left: Number(b.dataset.pin) * (track.clientWidth * 0.8), behavior: 'smooth' });
    }));
    bindShots(feed);
    watchShots();
    feed.querySelectorAll('[data-vote]').forEach((b) =>
      b.addEventListener('click', async (e) => {
        e.stopPropagation(); // 카드 열기로 번지지 않게
        b.disabled = true;
        try {
          const r = await fetch(api(`/${b.dataset.vote}/vote`), { method: 'POST' });
          const d = await safeJson(r);
          if (!r.ok) throw new Error(d.error || '실패했습니다.');
          b.classList.toggle('voted', d.voted);
          b.querySelector('b').textContent = d.voteCount;
        } catch (err) { toast(err.message, 'bad'); }
        b.disabled = false;
      }));
    feed.querySelectorAll('[data-post]').forEach((b) => {
      const go = () => openPost(b.dataset.post, { keepList: true });
      b.addEventListener('click', go);
      // div 로 만든 카드라 키보드 조작을 직접 붙인다
      b.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); }
      });
    });
    feed.querySelectorAll('[data-page]').forEach((b) =>
      b.addEventListener('click', () => { state.page = Number(b.dataset.page); loadList(); window.scrollTo({ top: 0, behavior: 'smooth' }); }));
  }

  const hashTags = (p) =>
    (p.tags && p.tags.length ? p.tags : [{ label: p.categoryLabel }])
      .map((t) => `<span class="q-hash">#${esc(t.label)}</span>`).join('');

  // 고정 질문 — 이미지가 있으면 위쪽에 썸네일이 깔린다
  function pinCard(p) {
    const on = CURRENT === p.id ? ' on' : '';
    const cover = p.images && p.images[0]
      ? `<div class="pin-cover"><img src="${esc(p.images[0].url)}" alt="" loading="lazy" />
           <span class="pin-pin">${ic('pin')}</span>${statusBadge(p)}</div>`
      : `<div class="pin-head"><span class="pin-pin">${ic('pin')}</span>${statusBadge(p)}</div>`;
    return `<div class="pin-card${on}${p.images && p.images[0] ? ' has-img' : ''}"
      role="button" tabindex="0" data-post="${p.id}">
      ${cover}
      <div class="pin-body">
        <div class="pin-who">${avatar(p.author, true)}<span class="pin-nick">${esc(p.author.nickname)}</span>
          <span class="pin-when">${when(p.createdAt)}</span></div>
        <div class="pin-title">${esc(p.title)}</div>
      </div>
      <div class="pin-foot">${hashTags(p)}</div>
    </div>`;
  }

  // 사진 줄 — 한 번에 3장까지 보이고 넘치면 ‹ › 로 넘긴다.
  // (카드/상세 양쪽에서 같은 모양을 쓴다)
  let shotSeq = 0;
  function shotStrip(images, big) {
    const imgs = images || [];
    if (!imgs.length) return '';
    const id = 'shot' + ++shotSeq;
    // 화살표·장수는 자리가 모자랄 때만 보인다 (넓은 화면에선 다 보이므로 필요 없다).
    // 실제 넘침 여부는 그린 뒤에 syncShots 가 재서 정한다.
    return `<div class="shots${big ? ' big' : ''}">
      <div class="shot-track" id="${id}">${imgs
        .map((im) => `<span class="shot"><img src="${esc(im.url)}" alt="${esc(im.name || '첨부 이미지')}"
              data-full="${esc(im.url)}" loading="lazy" /></span>`).join('')}</div>
      <button type="button" class="shot-arrow prev" data-shot="${id}" data-d="-1" aria-label="이전 사진" hidden>${ic('back')}</button>
      <button type="button" class="shot-arrow next" data-shot="${id}" data-d="1" aria-label="다음 사진" hidden>${ic('back')}</button>
      <span class="shot-count" hidden>${imgs.length}장</span>
    </div>`;
  }

  // 사진 줄이 넘치는지 재서 화살표·장수를 켜고 끈다
  function syncShots(root) {
    (root || document).querySelectorAll('.shots').forEach((box) => {
      const track = box.querySelector('.shot-track');
      if (!track) return;
      // 1px 이라도 가려지면 넘김 버튼을 띄운다
      const over = track.scrollWidth - track.clientWidth;
      const hidden = over > 1;
      const prev = box.querySelector('.shot-arrow.prev');
      const next = box.querySelector('.shot-arrow.next');
      const cnt = box.querySelector('.shot-count');
      if (cnt) cnt.hidden = !hidden;
      if (prev) prev.hidden = !hidden || track.scrollLeft <= 1;
      if (next) next.hidden = !hidden || track.scrollLeft >= over - 1;
    });
  }

  // 게시글 카드 — 사진은 본문 위
  function listRow(p) {
    const on = CURRENT === p.id ? ' on' : '';
    const body = p.body ? `<p class="qr-body">${esc(p.body)}</p>` : '';
    // 0이어도 보여야 한다 — 누를 곳이 없으면 "나도 궁금해요"가 동작하지 않는다
    const vote = `<button type="button" class="qr-vote${p.myVote ? ' voted' : ''}"
      data-vote="${p.id}">${ic('curious')}<span>나도 궁금해요</span><b>${p.voteCount}</b></button>`;
    return `<div class="qna-row${on}" role="button" tabindex="0" data-post="${p.id}">
      <div class="qr-main">
        ${statusBadge(p)}
        <div class="qr-who">${avatar(p.author, true)}<span class="qr-nick">${esc(p.author.nickname)}</span>
          <span class="qr-when">${when(p.createdAt)}</span></div>
        <div class="qr-title">${esc(p.title)}</div>
        ${shotStrip(p.images)}
        ${body}
      </div>
      <div class="qr-foot">${hashTags(p)}${vote}</div>
    </div>`;
  }

  // 사진 줄 넘기기 (목록·상세 공통) — 카드 클릭으로 새지 않게 전파를 막는다
  function bindShots(root) {
    root.querySelectorAll('[data-shot]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const t = document.getElementById(b.dataset.shot);
        if (t) t.scrollBy({ left: Number(b.dataset.d) * t.clientWidth, behavior: 'smooth' });
      }));
    root.querySelectorAll('.shot-track').forEach((t) =>
      t.addEventListener('scroll', () => syncShots(root), { passive: true }));
    syncShots(root);
    // 이미지가 늦게 뜨거나 창 크기가 바뀌면 다시 잰다
    root.querySelectorAll('.shot img').forEach((im) => {
      if (!im.complete) im.addEventListener('load', () => syncShots(root), { once: true });
    });
  }
  window.addEventListener('resize', () => syncShots());

  // 창 크기가 아니라 레이아웃 때문에 좁아지는 경우(상세 패널 열기 등)도 잡는다
  let shotRO = null;
  function watchShots() {
    if (shotRO || typeof ResizeObserver === 'undefined') return;
    shotRO = new ResizeObserver(() => syncShots());
    ['#qnaFeed', '#qnaRail'].forEach((sel) => {
      const n = el(sel);
      if (n) shotRO.observe(n);
    });
  }

  function pager(d) {
    const last = Math.max(1, Math.ceil(d.total / d.pageSize));
    if (last <= 1) return '';
    return `<div class="pager">
      <button class="btn ghost sm" data-page="${d.page - 1}" ${d.page <= 1 ? 'disabled' : ''}>이전</button>
      <span class="hint">${d.page} / ${last}</span>
      <button class="btn ghost sm" data-page="${d.page + 1}" ${d.page >= last ? 'disabled' : ''}>다음</button>
    </div>`;
  }

  function renderDetailEmpty() {
    el('#qnaRail').innerHTML =
      `<div class="qna-detail empty-detail">${ic('chat')}
        <p>왼쪽에서 질문을 고르면<br>여기에 내용과 답변이 보여요.</p></div>`;
  }

  // ============ 상세 ============
  // 목록 옆(오른쪽 패널)에 상세를 띄운다. keepList 면 목록은 그대로 두고
  // 고른 카드에 선택 표시만 옮긴다 — 페이지 이동 없이 여러 글을 훑어보게.
  async function openPost(id, opt) {
    const keepList = !!(opt && opt.keepList);
    VIEW = keepList ? 'list' : 'detail';
    CURRENT = id;
    WRITING = false;
    setSplit(true);
    markSelected(id);
    const pane = el('#qnaRail');
    pane.innerHTML = '<div class="qna-skel"><i style="height:260px"></i></div>';
    if (!keepList) window.scrollTo({ top: 0 });
    let d;
    try {
      const r = await fetch(api('/' + encodeURIComponent(id)));
      d = await safeJson(r);
      if (!r.ok) throw new Error(d.error || '불러오지 못했습니다.');
    } catch (e) {
      pane.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
      return;
    }
    markSeen(id);
    renderDetail(d.post, d.comments, d.statusFlow, d.statusEvents);
  }

  // 목록에서 지금 보고 있는 카드에 테두리 표시
  function markSelected(id) {
    document.querySelectorAll('#qnaFeed [data-post]').forEach((b) =>
      b.classList.toggle('on', b.dataset.post === String(id)));
  }

  function renderDetail(p, comments, flow, events) {
    const feed = el('#qnaRail');
    // 글이면 무엇이든 트래커를 붙인다. 예외를 두면 "왜 이 글엔 안 뜨지" 를
    // 설명해야 하는데, 그 설명이 트래커 하나 더 뜨는 것보다 비싸다.
    // (답변이 끝난 뒤에도 남긴다 — 어떤 과정을 거쳐 그 답이 나왔는지가 근거가 된다)
    const track = tracker(p, flow, events);
    const menu = p.author.isMine
      ? `<div class="qd-menu">
           <button type="button" class="qd-dots" id="qdDots" aria-label="더보기">${ic('dotsV')}</button>
           <div class="qd-pop" id="qdPop" hidden>
             <button type="button" id="qdEdit">${ic('edit')}<span>수정</span></button>
             <button type="button" class="danger" id="qdDel">${ic('trash')}<span>삭제</span></button>
           </div>
         </div>`
      : '';

    feed.innerHTML = `
      ${track}
      <article class="qna-detail">
        <div class="qd-tags">
          <span class="qd-tagl">
            ${p.pinned ? `<span class="qd-pin">${ic('pin')}</span>` : ''}
            ${statusBadge(p)}${hashTags(p)}
          </span>
          <span class="qd-tagr">
            <button type="button" class="qd-ico" id="qdWide" aria-label="넓게 보기">${ic('expand')}</button>
            <button type="button" class="qd-ico" id="qdClose" aria-label="닫기">${ic('close')}</button>
          </span>
        </div>
        <div class="qd-who">
          ${avatar(p.author)}
          <span class="qd-nick">${esc(p.author.nickname)}</span>
          <span class="qd-when">${when(p.createdAt)}</span>
          ${menu}
        </div>
        <h2 class="qd-title">${esc(p.title)}</h2>
        ${shotStrip(p.images, true)}
        <div class="qd-body">${renderNote(p.body)}</div>
        <div class="qd-actions">
          <button class="btn curious${p.myVote ? ' on' : ''}" id="qdVote">
            ${ic('curious')}<span>나도 궁금해요</span><b>${p.voteCount}</b>
          </button>
          <span class="hint">같은 질문이면 눌러주세요. KTP운영사무국이 우선 답변합니다.</span>
        </div>
      </article>

      <div class="qc-list">
        <div class="qc-head">답변 · 추가 질문 ${comments.length}개</div>
        ${comments.length
          ? comments.map(commentItem).join('')
          : '<div class="qc-none">아직 KTP운영사무국 답변이 없어요.</div>'}
      </div>

      ${p.author.isMine ? `<div class="card qc-write">
        <label>추가로 궁금한 점
          <div class="qc-mention"><b>@KTP운영사무국</b>
            <textarea id="qcBody" placeholder="답변을 보고 더 궁금한 점을 남겨주세요."></textarea>
          </div>
        </label>
        <div class="qna-attach" id="qcDrop" tabindex="-1" style="margin-top:10px">
          <label class="file-btn" for="qcFiles">${ic('image')}<span>이미지 첨부</span></label>
          <span class="att-hint" id="qcAttHint"></span>
          <span class="drop-tip">끌어다 놓거나 Ctrl/⌘+V</span>
          <input id="qcFiles" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple hidden />
          <div class="qna-preview" id="qcPreview"></div>
        </div>
        <div class="qc-write-foot">
          <span class="hint">KTP운영사무국에게만 전달됩니다. 다른 팀에는 이 글도 닉네임으로 보여요.</span>
          <button class="btn primary icon-btn" id="qcSend">${ic('send')}<span>질문 남기기</span></button>
        </div>
      </div>` : `<div class="qc-locked">${ic('curious')}
        <p>답변은 KTP운영사무국만 달 수 있습니다.<br>같은 점이 궁금하면 위 <b>나도 궁금해요</b>를 눌러주세요.</p>
      </div>`}`;

    bindShots(feed);
    bindLightbox(feed);
    el('#qdClose').addEventListener('click', closeDetail);
    el('#qdWide').addEventListener('click', () => {
      const g = document.querySelector('.qna-grid');
      if (g) g.classList.toggle('wide');
      requestAnimationFrame(() => syncShots());
    });
    const dots = el('#qdDots');
    if (dots) {
      const pop = el('#qdPop');
      dots.addEventListener('click', (e) => { e.stopPropagation(); pop.hidden = !pop.hidden; });
      document.addEventListener('click', () => { pop.hidden = true; }, { once: true });
    }

    el('#qdVote').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const r = await fetch(api(`/${p.id}/vote`), { method: 'POST' });
        const d = await safeJson(r);
        if (!r.ok) throw new Error(d.error || '실패했습니다.');
        btn.classList.toggle('on', d.voted);
        btn.querySelector('b').textContent = d.voteCount;
      } catch (err) { toast(err.message, 'bad'); }
      btn.disabled = false;
    });

    if (p.author.isMine) {
      el('#qdEdit').addEventListener('click', () => openWriter(p));
      el('#qdDel').addEventListener('click', async () => {
        const ok = await UI.confirm({
          title: '이 질문을 삭제할까요?',
          message: '달린 답변도 함께 보이지 않게 됩니다. 되돌릴 수 없습니다.',
          confirmText: '삭제', danger: true, icon: ic('trash'),
        });
        if (!ok) return;
        const r = await fetch(api('/' + p.id), { method: 'DELETE' });
        const d = await safeJson(r);
        if (!r.ok) return toast(d.error || '삭제 실패', 'bad');
        toast('삭제했습니다.');
        loadList();
      });
    }

    // 후속 질문 폼은 내 글에만 있다 — 없으면 아래 바인딩을 건너뛴다
    const input = el('#qcFiles');
    if (!input) return;
    const picked = [];
    const drawC = () => { drawPreview(el('#qcPreview'), picked); attHint('#qcAttHint', picked, 0); };
    drawC();
    input.addEventListener('change', async () => {
      await takeFiles([...input.files], picked, 0, drawC);
      input.value = '';
    });
    bindDrop(el('#qcDrop'), picked, () => 0, drawC);
    const cbody = el('#qcBody');
    if (cbody) bindDrop(cbody, picked, () => 0, drawC);

    el('#qcSend').addEventListener('click', async (e) => {
      const body = el('#qcBody').value.trim();
      if (!body) return toast('내용을 입력해주세요.', 'bad');
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>등록 중...';
      try {
        const fd = new FormData();
        fd.append('body', body);
        picked.forEach((f) => fd.append('images', f));
        const r = await fetch(api(`/${p.id}/comments`), { method: 'POST', body: fd });
        const d = await safeJson(r);
        if (!r.ok) throw new Error(d.error || '등록 실패');
        toast('답변을 등록했습니다.');
        openPost(p.id);
      } catch (err) {
        toast(err.message, 'bad');
        btn.disabled = false;
        btn.innerHTML = ic('send') + '<span>답변 등록</span>';
      }
    });

    feed.querySelectorAll('[data-delc]').forEach((b) =>
      b.addEventListener('click', async () => {
        const ok = await UI.confirm({ title: '답변을 삭제할까요?', confirmText: '삭제', danger: true, icon: ic('trash') });
        if (!ok) return;
        const r = await fetch(api('/comments/' + b.dataset.delc), { method: 'DELETE' });
        const d = await safeJson(r);
        if (!r.ok) return toast(d.error || '삭제 실패', 'bad');
        openPost(p.id);
      }));
  }

  // 대화창처럼 — 운영사무국은 왼쪽 파란 말풍선, 우리 팀 질문은 오른쪽
  function commentItem(c) {
    const mine = !c.author.isAdmin;
    return `<div class="qc-item${mine ? ' mine' : ' official'}">
      ${mine ? '' : avatar(c.author, true)}
      <div class="qc-main">
        <div class="qc-top">
          ${mine ? '' : `<b>${esc(c.author.nickname)}</b><span class="q-official">공식답변</span>`}
          <span class="qc-when">${when(c.createdAt)}</span>
          ${c.author.isMine ? `<button class="qc-del" data-delc="${c.id}">삭제</button>` : ''}
        </div>
        <div class="qc-bubble">
          ${mine ? '<span class="qc-at">@KTP운영사무국</span>' : ''}
          <div class="qc-body">${renderNote(c.body)}</div>
          ${thumbs(c.images)}
        </div>
      </div>
    </div>`;
  }

  // ============ 첨부 미리보기 / 라이트박스 ============
  function drawPreview(box, files) {
    box.innerHTML = files
      .map((f, i) => `<figure><img src="${URL.createObjectURL(f)}" alt="" /><button type="button" data-rm="${i}">${ic('close')}</button></figure>`)
      .join('');
    box.querySelectorAll('[data-rm]').forEach((b) =>
      b.addEventListener('click', () => { files.splice(Number(b.dataset.rm), 1); drawPreview(box, files); }));
  }

  function bindLightbox(root) {
    root.querySelectorAll('.qna-thumb').forEach((b) =>
      b.addEventListener('click', () => {
        const ov = document.createElement('div');
        ov.className = 'qna-lightbox';
        ov.innerHTML = `<img src="${esc(b.dataset.full)}" alt="" />`;
        const close = () => { ov.remove(); document.removeEventListener('keydown', onk, true); };
        const onk = (e) => e.key === 'Escape' && close();
        ov.addEventListener('click', close);
        document.addEventListener('keydown', onk, true);
        document.body.appendChild(ov);
      }));
  }

  // ============ 글쓰기 / 수정 ============
  // 질문 작성 — 모달로 덮지 않고 오른쪽 패널에 그대로 띄운다.
  // 목록을 보면서 쓸 수 있고, 화면이 가려지지 않는다.
  function openWriter(edit) {
    WRITING = true;
    setSplit(true);
    markSelected(edit ? edit.id : null);
    const ov = el('#qnaRail');
    ov.innerHTML = `<section class="qna-writer" aria-label="${edit ? '질문 수정' : '질문하기'}">
      <div class="qw-head">
        <h3>${edit ? '질문 수정' : '질문하기'}</h3>
        <button type="button" class="qd-ico" id="wClose" aria-label="닫기">${ic('close')}</button>
      </div>
      <p class="qw-sub">KTP운영사무국이 확인하고 답변합니다. 다른 팀에게는 <b>${esc(ME ? ME.nickname : '')}</b> 으로 보여요.</p>
      <div class="qna-form">
        <label>제목
          <input id="wTitle" type="text" maxlength="120" placeholder="예) 항공비 영수증에 좌석 등급이 안 나와 있어도 되나요?" />
        </label>
        <div id="wSimilar"></div>
        <label>태그 <span class="opt">(최대 5개)</span>
          <div class="tagbox" id="wTagBox">
            <span class="tagbox-chips" id="wTagChips"></span>
            <input id="wCat" list="wCatList" maxlength="20" autocomplete="off"
                   placeholder="고르거나 직접 입력 후 Enter" />
          </div>
          <datalist id="wCatList">${CATS.map((c) => `<option value="${esc(c.label)}"></option>`).join('')}</datalist>
          <span class="hint">목록에 없는 이름을 적으면 새 태그로 만들어져요.</span>
        </label>
        <label>내용
          <textarea id="wBody" maxlength="5000" placeholder="상황과 이미 확인한 내용을 함께 적어주시면 답변이 빨라집니다."></textarea>
        </label>
        <div class="qna-attach" id="wDrop" tabindex="-1">
          <label class="file-btn" for="wFiles">${ic('image')}<span>이미지 첨부</span></label>
          <span class="att-hint" id="wAttHint"></span>
          <span class="drop-tip">끌어다 놓거나 Ctrl/⌘+V 로 붙여넣어도 돼요</span>
          <input id="wFiles" type="file" accept="image/jpeg,image/png,image/gif,image/webp" multiple hidden />
          <div class="qna-preview" id="wPreview"></div>
        </div>
        <p class="qw-warn">${ic('alert')}여권번호나 계좌번호가 찍힌 사진과 같이 개인정보에 민감한 사진은
          가려서 올려주세요! 다른 팀도 볼 수 있습니다.</p>
        <div class="err" id="wErr"></div>
      </div>
      <div class="row-btns">
        <button class="btn ghost" id="wCancel">취소</button>
        <button class="btn primary" id="wSave">${edit ? '수정 완료' : '등록'}</button>
      </div>
    </section>`;
    ov.scrollIntoView({ block: 'start', behavior: 'smooth' });

    const picked = [];
    let keepImages = edit ? [...(edit.images || [])] : [];
    attHint('#wAttHint', picked, keepImages.length); // 열자마자 한도를 보여준다

    // ── 태그 (네이버 블로그처럼 여러 개) ──
    const TAG_MAX = 5;
    let tags = edit && edit.tags ? edit.tags.map((t) => t.label) : [];
    const tagInput = el('#wCat', ov);
    function drawTags() {
      el('#wTagChips', ov).innerHTML = tags
        .map((t, i) => `<span class="tagchip">#${esc(t)}<button type="button" data-rmt="${i}">${ic('close')}</button></span>`)
        .join('');
      el('#wTagChips', ov).querySelectorAll('[data-rmt]').forEach((b) =>
        b.addEventListener('click', () => { tags.splice(Number(b.dataset.rmt), 1); drawTags(); }));
      tagInput.placeholder = tags.length >= TAG_MAX ? `태그는 ${TAG_MAX}개까지예요` : '고르거나 직접 입력 후 Enter';
      tagInput.disabled = tags.length >= TAG_MAX;
    }
    function addTag(raw) {
      const v = String(raw || '').trim().replace(/^#/, '');
      if (!v) return;
      if (tags.length >= TAG_MAX) return toast(`태그는 ${TAG_MAX}개까지 달 수 있어요.`, 'bad');
      if (tags.includes(v)) return void (tagInput.value = '');
      tags.push(v);
      tagInput.value = '';
      drawTags();
    }
    tagInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addTag(tagInput.value); }
      else if (e.key === 'Backspace' && !tagInput.value && tags.length) { tags.pop(); drawTags(); }
    });
    // 목록에서 고르면 바로 태그가 된다
    tagInput.addEventListener('input', () => {
      if (CATS.some((c) => c.label === tagInput.value.trim())) addTag(tagInput.value);
    });
    tagInput.addEventListener('blur', () => addTag(tagInput.value));
    drawTags();

    if (edit) {
      el('#wTitle', ov).value = edit.title;
      el('#wBody', ov).value = edit.body;
      drawKeep();
    }

    function drawKeep() {
      const box = el('#wPreview', ov);
      attHint('#wAttHint', picked, keepImages.length);
      box.innerHTML =
        keepImages.map((im, i) => `<figure><img src="${esc(im.url)}" alt="" /><button type="button" data-rmk="${i}">${ic('close')}</button></figure>`).join('') +
        picked.map((f, i) => `<figure><img src="${URL.createObjectURL(f)}" alt="" /><button type="button" data-rm="${i}">${ic('close')}</button></figure>`).join('');
      box.querySelectorAll('[data-rmk]').forEach((b) =>
        b.addEventListener('click', () => { keepImages.splice(Number(b.dataset.rmk), 1); drawKeep(); }));
      box.querySelectorAll('[data-rm]').forEach((b) =>
        b.addEventListener('click', () => { picked.splice(Number(b.dataset.rm), 1); drawKeep(); }));
    }

    const fileInput = el('#wFiles', ov);
    fileInput.addEventListener('change', async () => {
      await takeFiles([...fileInput.files], picked, keepImages.length, drawKeep);
      fileInput.value = '';
    });
    // 드래그 & 붙여넣기 — 폼 전체가 드롭존 (안쪽에 또 걸면 같은 이벤트를 두 번 처리한다)
    bindDrop(ov.querySelector('.qna-form'), picked, () => keepImages.length, drawKeep);

    // 카테고리 직접 추가

    // 중복 질문 미리보기 — 제목을 치는 동안 비슷한 기존 질문을 띄운다
    let simT;
    el('#wTitle', ov).addEventListener('input', (e) => {
      clearTimeout(simT);
      const q = e.target.value.trim();
      if (q.length < 3) return void (el('#wSimilar', ov).innerHTML = '');
      simT = setTimeout(() => loadSimilar(q, ov), 380);
    });

    const back = edit ? edit.id : CURRENT;
    const close = () => {
      WRITING = false;
      document.removeEventListener('keydown', onk, true);
      if (back) openPost(back, { keepList: true });
      else closeDetail();
    };
    const onk = (e) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onk, true);
    el('#wCancel', ov).addEventListener('click', close);
    el('#wClose', ov).addEventListener('click', close);

    el('#wSave', ov).addEventListener('click', async (e) => {
      const title = el('#wTitle', ov).value.trim();
      const body = el('#wBody', ov).value.trim();
      const err = el('#wErr', ov);
      if (!title) return void (err.textContent = '제목을 입력해주세요.');
      if (!body) return void (err.textContent = '내용을 입력해주세요.');
      err.textContent = '';
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span>저장 중...';
      try {
        const fd = new FormData();
        fd.append('title', title);
        fd.append('body', body);
        addTag(tagInput.value); // 아직 확정 안 한 입력도 태그로
        const ids = [], labels = [];
        tags.forEach((t) => {
          const hit = CATS.find((c) => c.label === t);
          if (hit) ids.push(hit.id);
          else labels.push(t); // 없는 이름은 새 태그로 만들어진다
        });
        if (ids.length) fd.append('categoryId', ids.join(','));
        if (labels.length) fd.append('newCategory', labels.join(','));

        picked.forEach((f) => fd.append('images', f));
        if (edit) fd.append('keepImages', JSON.stringify(keepImages));
        const r = await fetch(edit ? api('/' + edit.id) : api(''), {
          method: edit ? 'PATCH' : 'POST', body: fd,
        });
        const d = await safeJson(r);
        if (!r.ok) throw new Error(d.error || '저장 실패');
        WRITING = false;
        document.removeEventListener('keydown', onk, true);
        toast(edit ? '수정했습니다.' : '질문을 등록했습니다.');
        if (edit) { CURRENT = edit.id; loadList(true); }
        else {
          // 방금 쓴 글이 바로 보이도록 필터를 풀고 그 글을 연다
          Object.assign(state, { page: 1, q: '', cats: [], status: 'all' });
          CURRENT = d.id || null;
          loadList(true);
        }
      } catch (e2) {
        err.textContent = e2.message;
        btn.disabled = false;
        btn.textContent = edit ? '수정 완료' : '등록';
      }
    });

    el('#wTitle', ov).focus();
  }

  async function loadSimilar(q, ov) {
    let items = [];
    try {
      const r = await fetch(api('/similar?q=' + encodeURIComponent(q)));
      const d = await safeJson(r);
      items = d.items || [];
    } catch { return; }
    const box = el('#wSimilar', ov);
    if (!items.length) return void (box.innerHTML = '');
    box.innerHTML = `<div class="sim-box">
      <b>${ic('alert')}<span>비슷한 질문이 이미 있어요</span></b>
      <div class="sim-list">${items.map((s) => `
        <button type="button" class="sim-item" data-go="${s.id}">
          <span>${esc(s.title)}</span>
          ${s.answered ? '<span class="q-tag answered">답변완료</span>' : '<span class="q-tag pending">대기</span>'}
        </button>`).join('')}</div>
    </div>`;
    box.querySelectorAll('[data-go]').forEach((b) =>
      b.addEventListener('click', () => { ov.remove(); openPost(b.dataset.go); }));
  }

  // ============ 진입점 ============
  // 알림 = 내 글 소식(질의응답이 열려 있을 때만) + 자료실 공지(늘)
  async function loadAnswerBadge() {
    const get = (url) => fetch(url).then(safeJson).then((d) => d.items || []).catch(() => []);
    const [answers, notices] = await Promise.all([
      CTX.qnaOn === false ? [] : get(api('/answers')),
      get(`/api/t/${encodeURIComponent(CTX.token)}/library/notices`),
    ]);
    ANSWERS = answers.concat(notices).sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 30);
    bindNoti();
    paintBadge();
  }

  // 자료실을 열면 공지 소식은 다 읽은 것으로 친다
  function seeNotices() {
    if (!CTX) return;
    const m = seenMap();
    let changed = false;
    ANSWERS.filter((x) => x.kind === 'notice').forEach((x) => {
      if (!m[x.key]) { m[x.key] = 1; changed = true; }
    });
    if (!changed) return;
    try { localStorage.setItem(seenKey(), JSON.stringify(m)); } catch {}
    paintBadge();
  }

  // 질의응답이 꺼져 있어도 알림(자료실 공지)은 받아야 해서 boot 는 늘 부른다
  function boot() {
    CTX = window.QNA_CTX;
    if (!CTX || booted) return;
    booted = true;
    loadAnswerBadge();
  }

  function open() {
    CTX = CTX || window.QNA_CTX;
    if (!CTX) return;
    // 상단 제목줄 오른쪽(플레이북 버튼)은 team.js 의 goTab 이 맡는다
    if (VIEW === 'detail' && CURRENT) openPost(CURRENT);
    else loadList();
    loadAnswerBadge();
  }

  window.QNA = { boot, open, seeNotices, refreshNoti: () => CTX && loadAnswerBadge() };
})();
