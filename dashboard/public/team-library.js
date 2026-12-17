'use strict';

/* 자료실 — 팀 화면.
   사무국이 올린 서식을 묶음별로 보여주고 내려받게만 한다. 팀은 올리거나 고칠 수 없다.
   team.js 가 먼저 로드되어 TOKEN / esc / ICONS / goTab 을 제공한다. */
(function () {
  const el = (s, root = document) => root.querySelector(s);
  const ic = (k) => (window.ICONS ? window.ICONS[k] || '' : '');

  let GROUPS = [];
  let NOTICES = []; // 자료실 공지 — 오른쪽 레일 맨 위
  let q = '';

  // 파일 크기 표기 — 관리자 화면과 같은 1024 기준
  function size(bytes) {
    if (!bytes) return '';
    const mb = bytes / 1024 / 1024;
    if (mb >= 1) return `${mb.toFixed(1)}MB`;
    return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  }

  const base = () => `/api/t/${encodeURIComponent(TOKEN)}/library`;

  function match(f) {
    if (!q) return true;
    const hay = `${f.title} ${f.fileName}`.toLowerCase();
    return hay.includes(q);
  }

  function paint() {
    const wrap = el('#libList');
    if (!wrap) return;
    const groups = GROUPS
      .map((g) => ({ ...g, files: g.files.filter(match) }))
      .filter((g) => g.files.length);

    if (!GROUPS.length) {
      wrap.innerHTML = `<div class="empty">아직 올라온 자료가 없습니다. 자료가 등록되면 이곳에 표시됩니다.</div>`;
      return;
    }
    if (!groups.length) {
      wrap.innerHTML = `<div class="empty">"${esc(q)}" 와(과) 맞는 자료가 없습니다.</div>`;
      return;
    }
    wrap.innerHTML = groups.map(groupBlock).join('');
  }

  function groupBlock(g) {
    const n = g.files.length;
    return `
      <section class="libt-group">
        <div class="libt-head">
          <div class="libt-head-l">
            <h3>${esc(g.label)}</h3>
            <p class="hint">${esc(g.description || '')}${g.description ? ' · ' : ''}자료 ${n}개</p>
          </div>
          ${g.id ? `
          <a class="btn ghost sm icon-btn" href="${base()}/groups/${encodeURIComponent(g.id)}/zip"
             data-tip="이 묶음 전체를 압축파일 하나로 받습니다">${ic('file')}<span>전체 받기</span></a>` : ''}
        </div>
        <div class="libt-files">${g.files.map(fileRow).join('')}</div>
      </section>`;
  }

  function fileRow(f) {
    const ext = (f.ext || '').toLowerCase();
    return `
      <a class="libt-file" href="${base()}/files/${encodeURIComponent(f.id)}/download">
        <span class="lib-ext" data-t="${esc(extTone(ext))}">${esc(ext || 'file')}</span>
        <span class="libt-file-main">
          <span class="libt-file-title">${esc(f.title)}</span>
          <span class="libt-file-sub">${esc(f.fileName)}${f.size ? ` · ${size(f.size)}` : ''}</span>
        </span>
        <span class="libt-get">${ic('upload')}<span>받기</span></span>
      </a>`;
  }

  const TONE = {
    xlsx: 'x', xls: 'x', csv: 'x',
    hwp: 'h', hwpx: 'h',
    doc: 'w', docx: 'w',
    pdf: 'p', zip: 'z',
    png: 'i', jpg: 'i', jpeg: 'i',
  };
  const extTone = (e) => TONE[e] || '';

  // 사무국이 자료실에 쓴 공지 — 상단 고정이 먼저, 그다음 최신순 (서버가 정렬해 준다)
  function noticeCard() {
    if (!NOTICES.length) return '';
    const day = (t) => (t ? new Date(t).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) : '');
    const note = (b) => (window.renderNote ? window.renderNote(b) : esc(b));
    return `
      <div class="rail-card lib-notice-card">
        <h3>${ic('megaphone')}<span>자료실 공지</span></h3>
        ${NOTICES.map((n) => `
          <div class="rail-notice${n.pinned ? ' pinned' : ''}">
            <b>${n.pinned ? `<span class="lib-pin">${ic('pin')}고정</span>` : ''}${esc(n.title)}</b>
            ${n.body ? `<div class="lib-notice-body">${note(n.body)}</div>` : ''}
            ${n.createdAt ? `<span class="lib-notice-date">${esc(day(n.createdAt))}</span>` : ''}
          </div>`).join('')}
      </div>`;
  }

  function paintRail() {
    const rail = el('#railLibrary');
    if (rail) rail.innerHTML = noticeCard() + railHtml();
  }

  function railHtml() {
    return `
      <div class="rail-card">
        <h3><span class="ann-ic">${ic('book')}</span><span>자료실 이용 안내</span></h3>
        <ul class="rail-list">
          <li>서식은 <b>묶음별</b>로 모여 있습니다. 묶음 전체를 한 번에 받으려면 <b>전체 받기</b>를 누르세요.</li>
          <li>받은 서식을 작성한 뒤에는 <b>증빙 제출</b>에서 올려주세요.</li>
          <li>서식이 바뀌면 이곳 파일도 함께 바뀝니다. <b>제출 직전에 다시 받는 것</b>을 권합니다.</li>
        </ul>
      </div>`;
  }

  async function load() {
    const wrap = el('#libList');
    try {
      const r = await fetch(base());
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || '자료를 불러오지 못했습니다.');
      GROUPS = d.groups || [];
      NOTICES = d.notices || [];
      paint();
      paintRail();
    } catch (e) {
      if (wrap) wrap.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    }
  }

  function init() {
    const rail = el('#railLibrary');
    if (rail && !rail.innerHTML.trim()) paintRail();
    const s = el('#libSearch');
    if (s && !s.dataset.on) {
      s.dataset.on = '1';
      s.addEventListener('input', () => { q = s.value.trim().toLowerCase(); paint(); });
    }
  }

  window.TLIB = {
    // 열 때마다 새로 받는다 — 사무국이 방금 쓴 공지·바꾼 서식이 탭을 다시 열면 바로 보이게
    // (처음 한 번만 "불러오는 중", 그 뒤로는 그려 둔 목록 위에 조용히 갈아끼운다)
    open() {
      init();
      load();
    },
    reload() { load(); },
  };
})();
