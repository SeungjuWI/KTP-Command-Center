'use strict';

/* 자료실 — 운영사무국 화면.
   팀에게 내려줄 서식 파일을 묶음별로 올리고, 이름·순서·공개 여부를 고친다.
   팀 화면(자료실)에는 여기서 [보임]으로 둔 파일만, 이 순서 그대로 나간다.
   admin.js 가 먼저 로드되어 $ / esc / api / toast / fileSize / ICONS / UI 를 제공한다. */
(function () {
  const el = (s, root = document) => root.querySelector(s);
  const ic = (k) => (window.ICONS ? window.ICONS[k] || '' : '');

  let GROUPS = [];
  let MAX_MB = 15;
  let busy = false;

  const fileCount = (g) => g.files.length;
  const hiddenCount = (g) => g.files.filter((f) => !f.visible).length;
  const totalSize = (g) => g.files.reduce((a, f) => a + (f.size || 0), 0);

  // 확장자 뱃지 — 파일 종류를 한눈에 (엑셀/한글/PDF 가 섞여 온다)
  const EXT_TONE = {
    xlsx: 'x', xls: 'x', csv: 'x',
    hwp: 'h', hwpx: 'h',
    doc: 'w', docx: 'w',
    pdf: 'p', zip: 'z',
    png: 'i', jpg: 'i', jpeg: 'i',
  };

  async function load() {
    const d = await api('/api/admin/library');
    GROUPS = d.groups || [];
    MAX_MB = d.maxMb || MAX_MB;
    paint();
  }

  function paintTargetSelect() {
    const sel = el('#libTarget');
    const keep = sel.value;
    const real = GROUPS.filter((g) => g.id); // '기타 자료'(묶음 없음)는 고를 수 없다
    sel.innerHTML = real.map((g) => `<option value="${esc(g.id)}">${esc(g.label)}</option>`).join('')
      || '<option value="">먼저 묶음을 추가하세요</option>';
    if (keep && real.some((g) => g.id === keep)) sel.value = keep;
    if (window.UI) UI.refresh(sel);
  }

  function paint() {
    paintTargetSelect();
    const wrap = el('#libGroups');
    if (!GROUPS.length) {
      wrap.innerHTML = `<div class="card"><div class="empty">아직 묶음이 없습니다. [＋ 묶음 추가]로 시작하세요.</div></div>`;
      return;
    }
    wrap.innerHTML = GROUPS.map(groupCard).join('');
    bind(wrap);
  }

  function groupCard(g) {
    const n = fileCount(g);
    const hid = hiddenCount(g);
    const loose = !g.id; // 묶음이 지워져 남은 파일들
    return `
      <div class="card lib-group${g.active === false ? ' off' : ''}" data-g="${esc(g.id)}">
        <div class="card-head split">
          <div class="ch-left">
            <h2 class="lib-g-name">
              ${esc(g.label)}
              ${g.active === false ? '<span class="lib-badge off">팀에 안 보임</span>' : ''}
            </h2>
            <p class="hint">
              ${n ? `자료 ${n}개 · ${fileSize(totalSize(g)) || '0KB'}` : '아직 자료가 없습니다.'}
              ${hid ? ` · <b>${hid}개는 팀에 안 보임</b>` : ''}
              ${g.description ? ` · ${esc(g.description)}` : ''}
            </p>
          </div>
          ${loose ? '' : `
          <div class="ch-right">
            <button class="btn ghost sm" data-act="upload" data-g="${esc(g.id)}">＋ 자료 올리기</button>
            ${dotsMenuHtml([
              { icon: ic('edit'), label: '이름·설명 수정', attrs: `data-act="rename-g" data-g="${esc(g.id)}"` },
              { icon: g.active === false ? ic('eye') : ic('eyeoff'), label: g.active === false ? '팀에게 다시 보이기' : '팀에게 감추기', attrs: `data-act="toggle-g" data-g="${esc(g.id)}"` },
              { icon: ic('trash'), label: '묶음 삭제', attrs: `data-act="del-g" data-g="${esc(g.id)}"`, danger: true },
            ], `${g.label} 메뉴`)}
          </div>`}
        </div>
        ${n ? `<div class="lib-files">${g.files.map((f, i) => fileRow(f, i, n)).join('')}</div>`
            : `<div class="empty lib-empty">이 묶음에 자료를 올리면 팀 화면에 바로 보입니다.</div>`}
      </div>`;
  }

  function fileRow(f, i, n) {
    const ext = (f.ext || '').toLowerCase();
    return `
      <div class="lib-file${f.visible ? '' : ' off'}" data-f="${esc(f.id)}">
        <span class="lib-ext" data-t="${esc(EXT_TONE[ext] || '')}">${esc(ext || 'file')}</span>
        <div class="lib-file-main">
          <div class="lib-file-title">${esc(f.title)}</div>
          <div class="lib-file-sub">
            ${esc(f.fileName)}
            ${f.size ? ` · ${fileSize(f.size)}` : ''}
            ${f.downloadCount ? ` · 내려받음 ${f.downloadCount}회` : ''}
            ${f.visible ? '' : ' · <b>팀에 안 보임</b>'}
          </div>
        </div>
        <div class="lib-file-acts">
          <button class="btn ghost sm icon-btn" data-act="up" data-f="${esc(f.id)}" data-tip="위로"${i === 0 ? ' disabled' : ''}>↑</button>
          <button class="btn ghost sm icon-btn" data-act="down" data-f="${esc(f.id)}" data-tip="아래로"${i === n - 1 ? ' disabled' : ''}>↓</button>
          <a class="btn ghost sm icon-btn" href="/api/admin/library/files/${encodeURIComponent(f.id)}/download" data-tip="내려받아 확인">${ic('file')}</a>
          ${dotsMenuHtml([
            { icon: ic('edit'), label: '이름 수정', attrs: `data-act="rename-f" data-f="${esc(f.id)}"` },
            { icon: f.visible ? ic('eyeoff') : ic('eye'), label: f.visible ? '팀에게 감추기' : '팀에게 보이기', attrs: `data-act="toggle-f" data-f="${esc(f.id)}"` },
            { icon: ic('trash'), label: '삭제', attrs: `data-act="del-f" data-f="${esc(f.id)}"`, danger: true },
          ], `${f.title} 메뉴`)}
        </div>
      </div>`;
  }

  const findFile = (id) => {
    for (const g of GROUPS) {
      const f = g.files.find((x) => String(x.id) === String(id));
      if (f) return { group: g, file: f };
    }
    return null;
  };

  function bind(root) {
    root.querySelectorAll('[data-act]').forEach((b) => {
      b.addEventListener('click', () => act(b.dataset.act, b.dataset.g, b.dataset.f));
    });
    if (window.UI) UI.scan(root);
  }

  async function act(kind, gid, fid) {
    if (busy) return;
    const hit = fid ? findFile(fid) : null;
    try {
      if (kind === 'upload') { el('#libTarget').value = gid; pick(); return; }

      if (kind === 'rename-g') {
        const g = GROUPS.find((x) => x.id === gid);
        const label = await UI.prompt({ title: '묶음 이름', label: '팀 화면에 이 이름으로 보입니다', value: g.label, maxLength: 60 });
        if (!label || label === g.label) return;
        await api(`/api/admin/library/groups/${encodeURIComponent(gid)}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }),
        });
        toast('묶음 이름을 바꿨습니다.', 'good');
        return load();
      }

      if (kind === 'toggle-g') {
        const g = GROUPS.find((x) => x.id === gid);
        const active = g.active === false;
        await api(`/api/admin/library/groups/${encodeURIComponent(gid)}`, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ active }),
        });
        toast(active ? '팀 화면에 다시 보입니다.' : '팀 화면에서 감췄습니다.', active ? 'good' : 'undo');
        return load();
      }

      if (kind === 'del-g') {
        const g = GROUPS.find((x) => x.id === gid);
        const n = fileCount(g);
        const ok = n
          ? await confirmTyped({
              title: `${g.label} 삭제`,
              message: `이 묶음과 안에 있는 자료 ${n}개가 함께 지워집니다. 되돌릴 수 없습니다.`,
              phrase: g.label, confirmText: '묶음 삭제',
            })
          : await UI.confirm({ title: `${g.label} 삭제`, message: '빈 묶음을 삭제합니다.', confirmText: '삭제', danger: true, icon: ic('trash') });
        if (!ok) return;
        await api(`/api/admin/library/groups/${encodeURIComponent(gid)}?force=1`, { method: 'DELETE' });
        toast('묶음을 삭제했습니다.', 'undo');
        return load();
      }

      if (!hit) return;

      if (kind === 'rename-f') {
        const title = await UI.prompt({
          title: '자료 이름', label: '팀 화면에 이 이름으로 보입니다 (내려받는 파일명은 그대로)',
          value: hit.file.title, maxLength: 120,
        });
        if (!title || title === hit.file.title) return;
        await patchFile(fid, { title });
        toast('이름을 바꿨습니다.', 'good');
        return load();
      }

      if (kind === 'toggle-f') {
        const visible = !hit.file.visible;
        await patchFile(fid, { visible });
        toast(visible ? '팀 화면에 보입니다.' : '팀 화면에서 감췄습니다.', visible ? 'good' : 'undo');
        return load();
      }

      if (kind === 'del-f') {
        const ok = await UI.confirm({
          title: '자료 삭제', message: `"${hit.file.title}" 을(를) 삭제합니다. 되돌릴 수 없습니다.`,
          confirmText: '삭제', danger: true, icon: ic('trash'),
        });
        if (!ok) return;
        await api(`/api/admin/library/files/${encodeURIComponent(fid)}`, { method: 'DELETE' });
        toast('자료를 삭제했습니다.', 'undo');
        return load();
      }

      if (kind === 'up' || kind === 'down') return move(hit, kind);
    } catch (e) {
      toast(e.message, 'bad');
    }
  }

  function patchFile(id, patch) {
    return api(`/api/admin/library/files/${encodeURIComponent(id)}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
    });
  }

  // 순서 바꾸기 — 화면에서 먼저 옮겨 보여주고, 그 순서를 그대로 저장한다
  async function move(hit, dir) {
    const list = hit.group.files;
    const i = list.indexOf(hit.file);
    const j = dir === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= list.length) return;
    list.splice(j, 0, list.splice(i, 1)[0]);
    paint();
    try {
      await api('/api/admin/library/order', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: list.map((f) => f.id) }),
      });
    } catch (e) {
      toast(e.message, 'bad');
      load();
    }
  }

  // ----- 올리기 -----
  function pick() { el('#libFile').click(); }

  async function upload(files) {
    if (!files || !files.length || busy) return;
    const groupId = el('#libTarget').value;
    if (!groupId) return toast('먼저 묶음을 추가하세요.', 'bad');

    const big = [...files].filter((f) => f.size > MAX_MB * 1024 * 1024);
    if (big.length) return toast(`"${big[0].name}" 이(가) ${MAX_MB}MB를 넘습니다.`, 'bad');

    const fd = new FormData();
    fd.append('groupId', groupId);
    [...files].forEach((f) => fd.append('files', f));

    busy = true;
    const box = el('#libUploading');
    box.classList.remove('hidden');
    box.innerHTML = `<span class="spinner"></span>${files.length}개 올리는 중…`;
    try {
      const d = await api('/api/admin/library/files', { method: 'POST', body: fd });
      const okN = (d.files || []).length;
      const bad = d.failed || [];
      await load();
      if (bad.length) toast(`${okN}개 올렸습니다. ${bad.length}개는 실패: ${bad[0].error}`, 'bad');
      else toast(`${okN}개를 올렸습니다.`, 'good');
    } catch (e) {
      toast(e.message, 'bad');
    } finally {
      busy = false;
      box.classList.add('hidden');
      box.innerHTML = '';
      el('#libFile').value = '';
    }
  }

  // ----- 자료실 공지 -----
  // 팀 자료실 오른쪽 레일에 그대로 뜬다 (public/team-library.js noticeCard 와 같은 마크업).
  // 서식이 바뀌었다 · 이 양식으로 내달라 같은 안내를 파일 옆에서 바로 쓰게 한다.
  let NOTICES = [];
  const day = (t) => (t ? new Date(t).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) : '');
  const note = (b) => (window.renderNote ? window.renderNote(b) : esc(b));

  async function loadNotices() {
    const box = el('#libNoticeList');
    try {
      const d = await api('/api/admin/library/notices');
      NOTICES = d.notices || [];
      paintNotices();
    } catch (e) {
      box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    }
  }

  function paintNotices() {
    const box = el('#libNoticeList');
    if (!NOTICES.length) {
      box.innerHTML = `<div class="empty">아직 공지가 없습니다.<br />[＋ 공지 쓰기]로 팀에게 알릴 내용을 적어주세요.</div>`;
      return;
    }
    box.innerHTML = NOTICES.map((n) => `
      <div class="lib-nrow${n.active ? '' : ' off'}">
        <div class="lib-nrow-main">
          <b>${n.pinned ? `<span class="lib-pin">${ic('pin')}고정</span>` : ''}${esc(n.title)}${
            n.active ? '' : ' <span class="lib-badge off">팀에 안 보임</span>'}</b>
          ${n.body ? `<div class="lib-notice-body">${note(n.body)}</div>` : ''}
          <span class="lib-notice-date">${esc(day(n.createdAt))}${n.updatedAt ? ' · 수정됨' : ''}</span>
        </div>
        <div class="lib-nrow-act">
          ${dotsMenuHtml([
            { icon: ic('edit'), label: '수정', attrs: `data-nact="edit" data-n="${esc(n.id)}"` },
            { icon: ic('eye'), label: '미리보기', attrs: `data-nact="preview" data-n="${esc(n.id)}"` },
            { icon: n.active ? ic('eyeoff') : ic('eye'), label: n.active ? '팀에게 감추기' : '팀에게 다시 보이기', attrs: `data-nact="toggle" data-n="${esc(n.id)}"` },
            { icon: ic('trash'), label: '삭제', attrs: `data-nact="del" data-n="${esc(n.id)}"`, danger: true },
          ], `${n.title} 메뉴`)}
        </div>
      </div>`).join('');
    if (window.UI) UI.scan(box);
  }

  async function noticeAct(kind, id) {
    const n = NOTICES.find((x) => x.id === id);
    if (!n) return;
    try {
      if (kind === 'edit') return noticeModal(n);
      if (kind === 'preview') return previewNotice(n);
      if (kind === 'toggle') {
        await api('/api/admin/library/notices/' + encodeURIComponent(id), {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ active: !n.active }),
        });
        toast(n.active ? '팀에게 감췄습니다.' : '팀에게 다시 보입니다.', 'good');
      } else if (kind === 'del') {
        const ok = await UI.confirm({
          title: '공지 삭제', message: `"${n.title}" 공지를 삭제할까요? 팀 화면에서도 사라집니다.`,
          confirmText: '삭제', danger: true, icon: ic('trash'),
        });
        if (!ok) return;
        await api('/api/admin/library/notices/' + encodeURIComponent(id), { method: 'DELETE' });
        toast('공지를 삭제했습니다.', 'good');
      }
      await loadNotices();
    } catch (e) { toast(e.message, 'bad'); }
  }

  // 팀 자료실 오른쪽 레일과 같은 마크업 — 올린 공지가 팀에게 어떻게 보이는지
  function noticeCardHtml(list) {
    return `<div class="rail-card lib-notice-card">
      <h3>${ic('megaphone')}<span>자료실 공지</span></h3>
      ${list.map((n) => `<div class="rail-notice${n.pinned ? ' pinned' : ''}">
        <b>${n.pinned ? `<span class="lib-pin">${ic('pin')}고정</span>` : ''}${esc(n.title)}</b>
        ${n.body && n.body.trim() ? `<div class="lib-notice-body">${note(n.body)}</div>` : ''}
        ${n.createdAt ? `<span class="lib-notice-date">${esc(day(n.createdAt))}</span>` : ''}
      </div>`).join('')}
    </div>`;
  }

  function previewNotice(n) {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay show';
    ov.innerHTML = `<div class="modal" role="dialog" aria-modal="true">
      <h3>미리보기</h3>
      <p class="hint">팀 <b>[자료실]</b> 오른쪽에 이렇게 보입니다.${n.active ? '' : ' 지금은 <b>팀에게 감춰져</b> 있어요.'}</p>
      <div class="nv-stage lib-nv">${noticeCardHtml([n])}</div>
      <div class="row-btns"><button class="btn primary" data-x>닫기</button></div>
    </div>`;
    document.body.appendChild(ov);
    const close = () => { ov.remove(); document.removeEventListener('keydown', onk, true); };
    const onk = (e) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onk, true);
    ov.querySelector('[data-x]').addEventListener('click', close);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  }

  function noticeModal(n) {
    const ov = document.createElement('div');
    ov.className = 'modal-overlay show';
    ov.innerHTML = `<div class="modal modal-lg" role="dialog" aria-modal="true">
      <h3>${n ? '공지 고치기' : '자료실 공지 쓰기'}</h3>
      <div class="form-col">
        <label>제목<input id="lnTitle" type="text" maxlength="80" value="${n ? esc(n.title) : ''}"
          placeholder="예) 정산내역서 서식이 바뀌었습니다" /></label>
        <label>본문 <span class="opt">(선택)</span>
          <textarea id="lnBody" rows="6" maxlength="2000"
            placeholder="**10월 제출분부터** 새 서식으로 작성해주세요.&#10;- 예전 서식으로 낸 경우 보완 요청을 받을 수 있습니다.">${n ? esc(n.body || '') : ''}</textarea>
          <span class="hint">**굵게** · __밑줄__ · [링크](https://...) · "- " 로 시작하면 목록이 됩니다.</span>
        </label>
        <label class="chk"><input type="checkbox" id="lnPinned" ${n && n.pinned ? 'checked' : ''} /> 맨 위에 고정</label>
        <label class="chk"><input type="checkbox" id="lnActive" ${!n || n.active ? 'checked' : ''} /> 팀에게 보이기</label>
        <div class="err" id="lnErr"></div>
        <div class="nv-wrap">
          <span class="nv-cap">팀 자료실 오른쪽에 이렇게 보입니다</span>
          <div class="nv-stage lib-nv" id="lnPrev"></div>
        </div>
      </div>
      <div class="row-btns">
        <button class="btn ghost" data-x>취소</button>
        <button class="btn primary" data-ok>${n ? '저장' : '올리기'}</button>
      </div>
    </div>`;
    document.body.appendChild(ov);
    const q = (sel) => el(sel, ov);

    const drawPrev = () => {
      const title = q('#lnTitle').value.trim() || '(제목 없음)';
      const body = q('#lnBody').value;
      q('#lnPrev').innerHTML = noticeCardHtml([{
        title, body, pinned: q('#lnPinned').checked,
        createdAt: n ? n.createdAt : new Date().toISOString(),
      }]);
    };
    ['#lnTitle', '#lnBody'].forEach((sel) => q(sel).addEventListener('input', drawPrev));
    q('#lnPinned').addEventListener('change', drawPrev);
    drawPrev();

    const close = () => { ov.remove(); document.removeEventListener('keydown', onk, true); };
    const onk = (e) => e.key === 'Escape' && close();
    document.addEventListener('keydown', onk, true);
    ov.querySelector('[data-x]').addEventListener('click', close);
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });

    ov.querySelector('[data-ok]').addEventListener('click', async () => {
      const title = q('#lnTitle').value.trim();
      if (!title) return void (q('#lnErr').textContent = '제목을 입력해주세요.');
      const payload = {
        title,
        body: q('#lnBody').value,
        pinned: q('#lnPinned').checked,
        active: q('#lnActive').checked,
      };
      try {
        await api(n ? '/api/admin/library/notices/' + encodeURIComponent(n.id) : '/api/admin/library/notices', {
          method: n ? 'PATCH' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        close();
        toast(n ? '공지를 고쳤습니다.' : '공지를 올렸습니다. 팀 자료실에 바로 보입니다.', 'good');
        loadNotices();
      } catch (e) { q('#lnErr').textContent = e.message; }
    });
    q('#lnTitle').focus();
  }

  // ----- 화면 연결 -----
  function init() {
    const drop = el('#libDrop');
    const input = el('#libFile');
    if (!drop || drop.dataset.on) return;
    drop.dataset.on = '1';

    // 묶음 고르는 칸을 누를 때까지 파일 선택창이 뜨면 안 된다
    drop.addEventListener('click', (e) => { if (!e.target.closest('#libTargetWrap')) pick(); });
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    input.addEventListener('change', () => upload(input.files));

    ['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => {
      e.preventDefault(); drop.classList.add('over');
    }));
    ['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => {
      e.preventDefault();
      if (t === 'dragleave' && drop.contains(e.relatedTarget)) return;
      drop.classList.remove('over');
    }));
    drop.addEventListener('drop', (e) => upload(e.dataTransfer.files));

    el('#libNoticeAdd').addEventListener('click', () => noticeModal(null));
    el('#libNoticeList').addEventListener('click', (e) => {
      const b = e.target.closest('[data-nact]');
      if (b) noticeAct(b.dataset.nact, b.dataset.n);
    });

    el('#libAddGroup').addEventListener('click', async () => {
      const label = await UI.prompt({ title: '묶음 추가', label: '묶음 이름', placeholder: '예: 증빙서류 양식', maxLength: 60 });
      if (!label) return;
      try {
        await api('/api/admin/library/groups', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ label }),
        });
        toast('묶음을 추가했습니다.', 'good');
        await load();
      } catch (e) { toast(e.message, 'bad'); }
    });
  }

  window.ALIB = {
    open() {
      init();
      load().catch((e) => {
        el('#libGroups').innerHTML = `<div class="card"><div class="empty">${esc(e.message)}</div></div>`;
      });
      loadNotices();
    },
  };
})();
