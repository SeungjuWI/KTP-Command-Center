'use strict';

/* 커스텀 폼 컴포넌트 — 네이티브 select / month input 을 자체 디자인으로 교체.
   원본 요소는 DOM에 숨긴 채 값의 원본(source of truth)으로 유지하고,
   그 위에 커스텀 UI를 씌워 양방향 동기화한다. 기존 .value / change / 옵션
   렌더링 코드를 수정할 필요가 없다. icons.js 이후, 앱 스크립트 이전에 로드. */
(function () {
  const h = (tag, cls, html) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (html != null) e.innerHTML = html;
    return e;
  };
  const CHEV =
    '<svg class="ic xsel-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" ' +
    'stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';

  let openWrap = null;
  function closeOpen() {
    if (!openWrap) return;
    openWrap.classList.remove('open');
    openWrap = null;
    document.removeEventListener('mousedown', onDocDown, true);
    document.removeEventListener('keydown', onKey, true);
  }
  function onDocDown(e) { if (openWrap && !openWrap.contains(e.target)) closeOpen(); }
  function onKey(e) { if (e.key === 'Escape') closeOpen(); }
  function setOpen(wrap) {
    closeOpen();
    wrap.classList.add('open');
    openWrap = wrap;
    document.addEventListener('mousedown', onDocDown, true);
    document.addEventListener('keydown', onKey, true);
  }

  /* ============ 커스텀 셀렉트 ============ */
  function enhanceSelect(sel) {
    // data-noenh 를 붙인 셀렉트는 손대지 않는다.
    // 커스텀 목록은 화면 위에 겹쳐 뜨는 div 라, 가로로 밀리는 상자(overflow:auto) 안에서는
    // 상자 밖으로 못 나가 잘린다 — 사업비 편성내역 표처럼 그런 자리는 네이티브가 낫다.
    // 값 없이 붙여도(data-noenh) 걸리도록 dataset 이 아니라 속성 유무로 본다
    if (sel.hasAttribute('data-noenh')) return;
    if (sel.dataset.enh) { syncSelect(sel); return; }
    sel.dataset.enh = '1';

    const wrap = h('div', 'xsel');
    if (sel.classList.contains('mini')) wrap.classList.add('xsel-mini');
    const btn = h('button', 'xsel-btn', '<span class="xsel-label"></span>' + CHEV);
    btn.type = 'button';
    const pop = h('div', 'xsel-pop');

    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    wrap.appendChild(btn);
    wrap.appendChild(pop);
    sel.classList.add('xsel-native');
    sel._wrap = wrap; sel._btn = btn; sel._pop = pop;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      // 커스텀 버튼은 원래 select 와 다른 요소라, disabled 를 손수 옮겨오지 않으면
      // 잠근 칸도 그대로 열려 값이 바뀐다 (잠긴 팀원 카드의 국가 선택이 그랬다)
      if (sel.disabled) return;
      if (wrap.classList.contains('open')) return closeOpen();
      setOpen(wrap);
      const find = pop.querySelector('.xsel-find');
      if (find) { find.value = ''; filterOpts(pop, ''); find.focus(); }
      const active = pop.querySelector('.xsel-opt.active');
      if (active) active.scrollIntoView({ block: 'nearest' });
    });

    syncSelect(sel);
    new MutationObserver(() => syncSelect(sel)).observe(sel, { childList: true });
    sel.addEventListener('change', () => updateLabel(sel));
  }

  function updateLabel(sel) {
    const opt = sel.options[sel.selectedIndex];
    const lbl = sel._btn.querySelector('.xsel-label');
    // 버튼에는 짧은 표기를 쓸 수 있게 한다 (국가코드는 칸이 좁아 "🇰🇷 +82" 만 보인다)
    lbl.textContent = opt ? opt.dataset.short || opt.textContent : '';
    lbl.classList.toggle('placeholder', !!opt && opt.value === '');
    // 잠금 상태도 함께 옮긴다 (모양은 CSS 의 .xsel-btn:disabled 가 맡는다)
    sel._btn.disabled = sel.disabled;
    sel._wrap.classList.toggle('disabled', sel.disabled);
    sel._pop.querySelectorAll('.xsel-opt')
      .forEach((li) => li.classList.toggle('active', li.dataset.val === sel.value));
  }

  /* 목록이 긴 셀렉트(국가코드처럼 100개 넘는 것)만 찾기 칸을 얻는다.
     data-search="1" 이 붙은 셀렉트에만 붙으므로 기존 셀렉트 동작은 그대로다. */
  function filterOpts(pop, q) {
    const needle = q.trim().toLowerCase();
    let hit = 0;
    pop.querySelectorAll('.xsel-opt').forEach((li) => {
      const on = !needle || (li.dataset.find || '').includes(needle);
      li.style.display = on ? '' : 'none';
      if (on) hit++;
    });
    const empty = pop.querySelector('.xsel-empty');
    if (empty) empty.style.display = hit ? 'none' : '';
  }

  function syncSelect(sel) {
    if (!sel._pop) return;
    sel._pop.innerHTML = '';
    if (sel.dataset.search === '1') {
      const bar = h('div', 'xsel-findbar');
      const find = h('input', 'xsel-find');
      find.type = 'text';
      find.placeholder = sel.dataset.searchPlaceholder || '검색';
      // 팝업 안의 입력이라 클릭·키 입력이 밖으로 새어 나가면 팝업이 닫힌다
      find.addEventListener('mousedown', (e) => e.stopPropagation());
      find.addEventListener('click', (e) => e.stopPropagation());
      find.addEventListener('input', () => filterOpts(sel._pop, find.value));
      find.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        // Enter 는 지금 보이는 첫 항목을 고른다 — 한 글자만 쳐도 끝나게
        const first = [...sel._pop.querySelectorAll('.xsel-opt')].find((li) => li.style.display !== 'none');
        if (first) first.click();
      });
      bar.appendChild(find);
      sel._pop.appendChild(bar);
    }
    [...sel.options].forEach((o) => {
      const li = h('div', 'xsel-opt', o.textContent);
      li.dataset.val = o.value;
      // 찾을 때 쓸 문자열 — 보이는 글자 + data-find(예: 국가 영문명·ISO 코드)
      li.dataset.find = (o.textContent + ' ' + (o.dataset.find || '')).toLowerCase();
      li.addEventListener('click', (e) => {
        e.stopPropagation();
        if (sel.value !== o.value) {
          sel.value = o.value;
          sel.dispatchEvent(new Event('change', { bubbles: true }));
        }
        updateLabel(sel);
        closeOpen();
      });
      sel._pop.appendChild(li);
    });
    // "결과 없음"은 목록 끝에 둔다 (검색 중에만 보인다)
    if (sel.dataset.search === '1') {
      const empty = h('div', 'xsel-empty', '검색 결과가 없습니다');
      empty.style.display = 'none';
      sel._pop.appendChild(empty);
    }
    updateLabel(sel);
  }

  /* ============ 커스텀 월 선택기 ============ */
  const MONTHS = ['1월', '2월', '3월', '4월', '5월', '6월', '7월', '8월', '9월', '10월', '11월', '12월'];
  function fmtMonth(v) {
    if (!v) return '';
    const [y, m] = v.split('-');
    return `${y}년 ${Number(m)}월`;
  }

  function enhanceMonth(inp) {
    if (inp.dataset.enh) return;
    inp.dataset.enh = '1';

    const wrap = h('div', 'xsel xmonth');
    const ph = inp.getAttribute('placeholder') || '월 선택';
    const btn = h('button', 'xsel-btn',
      '<span class="xsel-label placeholder"></span>' +
      '<svg class="ic xsel-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="5.5" width="16" height="15" rx="2.5"/><path d="M4 10h16M8 3.5v4M16 3.5v4"/></svg>');
    btn.type = 'button';
    const pop = h('div', 'xsel-pop xmonth-pop');

    inp.parentNode.insertBefore(wrap, inp);
    wrap.appendChild(inp);
    wrap.appendChild(btn);
    wrap.appendChild(pop);
    inp.classList.add('xsel-native');
    inp._wrap = wrap; inp._btn = btn; inp._pop = pop; inp._ph = ph;

    // data-multi="1" 이면 여러 달을 고를 수 있다. 값은 '2026-06,2026-07' 처럼 콤마로 잇는다.
    // 단 <input type="month"> 는 이런 값을 무효로 보고 지워버리므로 text 로 바꾼다.
    // (원래 입력칸은 감춰져 있고 화면에는 커스텀 버튼만 보인다)
    const multi = inp.dataset.multi === '1';
    if (multi) inp.type = 'text';
    const maxPick = Number(inp.dataset.multiMax) || 0; // 0 = 제한 없음
    const picked = () => (inp.value ? inp.value.split(',').filter(Boolean) : []);

    let viewYear = (() => {
      const first = picked()[0];
      return first ? Number(first.split('-')[0]) : new Date().getFullYear();
    })();

    function render() {
      pop.innerHTML =
        `<div class="xmonth-head">
           <button type="button" class="xmonth-nav" data-d="-1" aria-label="이전 해">${chev('left')}</button>
           <span class="xmonth-year">${viewYear}년</span>
           <button type="button" class="xmonth-nav" data-d="1" aria-label="다음 해">${chev('right')}</button>
         </div>
         <div class="xmonth-grid">${
           MONTHS.map((mm, i) => {
             const val = `${viewYear}-${String(i + 1).padStart(2, '0')}`;
             const on = picked().includes(val) ? ' on' : '';
             return `<button type="button" class="xmonth-cell${on}" data-val="${val}">${mm}</button>`;
           }).join('')
         }</div>` + (multi ? '<div class="xmonth-foot">여러 달을 고를 수 있어요' +
           (maxPick ? ` (최대 ${maxPick}개)` : '') + '<button type="button" class="xmonth-done">완료</button></div>' : '');
      pop.querySelectorAll('.xmonth-nav').forEach((b) =>
        b.addEventListener('click', (e) => { e.stopPropagation(); viewYear += Number(b.dataset.d); render(); }));
      const commit = () => {
        // 값을 코드로 바꿀 때는 브라우저가 이벤트를 안 쏜다.
        // input/change 를 모두 보내야 어느 쪽을 듣고 있든 값이 전달된다.
        inp.dispatchEvent(new Event('input', { bubbles: true }));
        inp.dispatchEvent(new Event('change', { bubbles: true }));
        updateMonthLabel(inp);
      };
      pop.querySelectorAll('.xmonth-cell').forEach((b) =>
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!multi) {
            inp.value = b.dataset.val;
            commit();
            return closeOpen();
          }
          // 고른 달을 토글. 오름차순으로 정렬해 6월→7월 순서가 유지되게 한다.
          const cur = picked();
          const at = cur.indexOf(b.dataset.val);
          if (at >= 0) cur.splice(at, 1);
          else {
            if (maxPick && cur.length >= maxPick) return; // 상한 도달 — 무시
            cur.push(b.dataset.val);
          }
          inp.value = cur.sort().join(',');
          commit();
          render(); // 체크 표시 갱신 (팝업은 열어둔다)
        }));
      const doneBtn = pop.querySelector('.xmonth-done');
      if (doneBtn) doneBtn.addEventListener('click', (e) => { e.stopPropagation(); closeOpen(); });
    }
    function chev(dir) {
      const p = dir === 'left' ? '15 6 9 12 15 18' : '9 6 15 12 9 18';
      return `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="${p}"/></svg>`;
    }

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (wrap.classList.contains('open')) return closeOpen();
      const first = picked()[0];
      viewYear = first ? Number(first.split('-')[0]) : new Date().getFullYear();
      render();
      setOpen(wrap);
    });
    // 외부에서 value 가 초기화(초기화 버튼)될 때 라벨 갱신
    inp.addEventListener('change', () => updateMonthLabel(inp));
    updateMonthLabel(inp);
  }

  function updateMonthLabel(inp) {
    const lbl = inp._btn.querySelector('.xsel-label');
    const vals = inp.value ? inp.value.split(',').filter(Boolean) : [];
    lbl.textContent = vals.length ? vals.map(fmtMonth).join(', ') : inp._ph;
    lbl.classList.toggle('placeholder', !vals.length);
  }

  /* ============ 자동 적용 ============ */
  function scan(root) {
    if (!root.querySelectorAll) return;
    root.querySelectorAll('select').forEach(enhanceSelect);
    root.querySelectorAll('input[type="month"]').forEach(enhanceMonth);
  }

  /* ============ 커스텀 확인 다이얼로그 ============ */
  // UI.confirm({ title, message, confirmText, cancelText, danger, icon, ack }) → Promise<boolean>
  // ack : 확인 문구(HTML). 주면 체크박스가 생기고, 체크해야 확인 버튼이 눌린다.
  function confirmDialog(opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const ov = h('div', 'modal-overlay show');
      const iconHtml = opts.icon
        ? `<div class="modal-ic${opts.danger ? ' danger' : ''}">${opts.icon}</div>` : '';
      ov.innerHTML =
        `<div class="modal" role="dialog" aria-modal="true">
           ${iconHtml}
           <h3>${opts.title || '확인'}</h3>
           ${opts.message ? `<p>${opts.message}</p>` : ''}
           ${opts.ack ? `<label class="modal-ack"><input type="checkbox" data-ack /><span>${opts.ack}</span></label>` : ''}
           <div class="row-btns">
             <button class="btn ghost" data-x>${opts.cancelText || '취소'}</button>
             <button class="btn ${opts.danger ? 'danger-solid' : 'primary'}" data-ok>${opts.confirmText || '확인'}</button>
           </div>
         </div>`;
      document.body.appendChild(ov);
      const close = (v) => { ov.remove(); document.removeEventListener('keydown', onk, true); resolve(v); };
      const okBtn = ov.querySelector('[data-ok]');
      const ack = ov.querySelector('[data-ack]');
      const ready = () => !ack || ack.checked;
      if (ack) {
        okBtn.disabled = true;
        ack.addEventListener('change', () => { okBtn.disabled = !ack.checked; });
      }
      const onk = (e) => {
        if (e.key === 'Escape') close(false);
        // 체크박스에 포커스가 있을 때 Enter 는 체크가 아니라 제출로 읽히기 쉽다 — 체크된 뒤에만 받는다
        else if (e.key === 'Enter' && ready()) { e.preventDefault(); close(true); }
      };
      okBtn.addEventListener('click', () => { if (ready()) close(true); });
      ov.querySelector('[data-x]').addEventListener('click', () => close(false));
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(false); });
      document.addEventListener('keydown', onk, true);
      (ack || okBtn).focus();
    });
  }

  /* 한 줄 입력 모달 — 브라우저 prompt() 를 대신한다.
     prompt() 는 창 모양이 OS 마다 다르고 우리 화면과 따로 논다.
     취소하면 null, 확인하면 다듬은 문자열을 준다. */
  function promptDialog(opts) {
    opts = opts || {};
    return new Promise((resolve) => {
      const ov = h('div', 'modal-overlay show');
      const iconHtml = opts.icon ? `<div class="modal-ic">${opts.icon}</div>` : '';
      ov.innerHTML =
        `<div class="modal" role="dialog" aria-modal="true">
           ${iconHtml}
           <h3>${opts.title || '입력'}</h3>
           ${opts.message ? `<p>${opts.message}</p>` : ''}
           <label class="modal-field">
             ${opts.label ? `<span>${opts.label}</span>` : ''}
             <input type="text" data-in
                    value="${String(opts.value == null ? '' : opts.value).replace(/"/g, '&quot;')}"
                    placeholder="${String(opts.placeholder || '').replace(/"/g, '&quot;')}"
                    maxlength="${Number(opts.maxLength) || 100}" />
           </label>
           <div class="row-btns">
             <button class="btn ghost" data-x>${opts.cancelText || '취소'}</button>
             <button class="btn primary" data-ok>${opts.confirmText || '저장'}</button>
           </div>
         </div>`;
      document.body.appendChild(ov);
      const input = ov.querySelector('[data-in]');
      const close = (v) => { ov.remove(); document.removeEventListener('keydown', onk, true); resolve(v); };
      const ok = () => {
        const v = input.value.trim();
        // 빈 값으로 이름을 지우는 건 실수일 때가 많다 — 칸을 흔들어 알리고 되돌아간다
        if (!v && opts.required !== false) { input.focus(); input.classList.add('shake'); setTimeout(() => input.classList.remove('shake'), 400); return; }
        close(v);
      };
      const onk = (e) => {
        if (e.key === 'Escape') close(null);
        else if (e.key === 'Enter') { e.preventDefault(); ok(); }
      };
      ov.querySelector('[data-ok]').addEventListener('click', ok);
      ov.querySelector('[data-x]').addEventListener('click', () => close(null));
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(null); });
      document.addEventListener('keydown', onk, true);
      input.focus();
      input.select();
    });
  }

  /* 여러 줄 사유 입력 모달 — 팀의 [변경 권한 요청] 사유, 관리자의 반려 사유처럼
     한 줄로는 부족한 설명을 받을 때 쓴다. 취소하면 null.
     UI.reason({ title, message, label, placeholder, confirmText, minLength, maxLength, danger }) */
  function reasonDialog(opts) {
    opts = opts || {};
    const min = opts.minLength == null ? 5 : Number(opts.minLength);
    const max = Number(opts.maxLength) || 1000;
    return new Promise((resolve) => {
      const ov = h('div', 'modal-overlay show');
      const iconHtml = opts.icon
        ? `<div class="modal-ic${opts.danger ? ' danger' : ''}">${opts.icon}</div>` : '';
      ov.innerHTML =
        `<div class="modal" role="dialog" aria-modal="true">
           ${iconHtml}
           <h3>${opts.title || '사유 입력'}</h3>
           ${opts.message ? `<p>${opts.message}</p>` : ''}
           <label class="modal-field">
             ${opts.label ? `<span>${opts.label}</span>` : ''}
             <textarea data-in rows="4" maxlength="${max}"
               placeholder="${String(opts.placeholder || '').replace(/"/g, '&quot;')}"></textarea>
           </label>
           <div class="modal-note" data-note>${min ? `${min}자 이상 적어주세요.` : ''}</div>
           <div class="row-btns">
             <button class="btn ghost" data-x>${opts.cancelText || '취소'}</button>
             <button class="btn ${opts.danger ? 'danger-solid' : 'primary'}" data-ok>${opts.confirmText || '보내기'}</button>
           </div>
         </div>`;
      document.body.appendChild(ov);
      const input = ov.querySelector('[data-in]');
      const note = ov.querySelector('[data-note]');
      const close = (v) => { ov.remove(); document.removeEventListener('keydown', onk, true); resolve(v); };
      const ok = () => {
        const v = input.value.trim();
        if (v.length < min) {
          input.focus();
          input.classList.add('shake');
          note.classList.add('warn');
          setTimeout(() => input.classList.remove('shake'), 400);
          return;
        }
        close(v);
      };
      // 여러 줄 입력이라 Enter 는 줄바꿈으로 둔다. 보내기는 Ctrl/⌘+Enter.
      const onk = (e) => {
        if (e.key === 'Escape') close(null);
        else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); ok(); }
      };
      input.addEventListener('input', () => note.classList.remove('warn'));
      ov.querySelector('[data-ok]').addEventListener('click', ok);
      ov.querySelector('[data-x]').addEventListener('click', () => close(null));
      ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(null); });
      document.addEventListener('keydown', onk, true);
      input.focus();
    });
  }

  // 값을 프로그램적으로 바꾼 뒤(예: 필터 초기화, 드릴다운) 커스텀 라벨을 강제 동기화
  // 값이 여러 달인지 — team.js 가 이벤트 종류를 고를 때 쓴다
  function isMonthControl(el) {
    return el && (el.type === 'month' || el.dataset.multi === '1');
  }

  function refreshControl(el) {
    if (!el || !el.dataset.enh) return;
    if (el.tagName === 'SELECT') updateLabel(el);
    else updateMonthLabel(el);
  }

  /* 검색칸은 목록과 함께 다시 그려진다. 그리는 사이에도 사용자는 계속 타이핑하므로
     값·커서·포커스를 그대로 돌려놓지 않으면 방금 친 글자가 사라지고 포커스가 빠진다.
     (검색이 "렉 걸린 것처럼 안 먹는" 증상의 원인이었다) */
  function keepTyping(sel, render) {
    const a = document.activeElement;
    const on = !!(a && a.matches && a.matches(sel));
    const snap = on ? { v: a.value, s: a.selectionStart, e: a.selectionEnd } : null;
    render();
    if (!snap) return;
    const n = document.querySelector(sel);
    if (!n) return;
    n.value = snap.v;
    n.focus();
    try { n.setSelectionRange(snap.s, snap.e); } catch {}
  }

  /* 큰 사진을 올리기 전에 줄인다. 폰 사진은 한 장에 5~10MB인데 화면에서 보기에는
     긴 변 1600px 이면 충분하다. 팀 화면과 관리자 화면이 같은 규칙을 쓴다.
     GIF 는 움직임이 깨지므로 손대지 않는다. */
  async function shrinkImage(file, edge, quality) {
    const EDGE = edge || 1600;
    const Q = quality || 0.82;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, EDGE / Math.max(bmp.width, bmp.height));
      if (scale === 1 && file.size <= 1.2 * 1024 * 1024) return file; // 이미 충분히 작다
      const w = Math.round(bmp.width * scale);
      const h = Math.round(bmp.height * scale);
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      cv.getContext('2d').drawImage(bmp, 0, 0, w, h);
      const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', Q));
      if (!blob || blob.size >= file.size) return file; // 줄여도 안 작아지면 원본
      const name = file.name.replace(/\.(png|webp|jpeg|jpg)$/i, '') + '.jpg';
      return new File([blob], name, { type: 'image/jpeg' });
    } catch {
      return file;
    }
  }

  /* ============ 페이지네이션 ============ */
  // ‹ 1 2 3 … 10 › — 쪽 번호는 10개씩 묶어 보여주고, 화살표는 한 쪽씩 넘긴다.
  // 11쪽으로 넘어가면 번호 줄이 11~20 으로 바뀐다. 한 쪽뿐이면 그리지 않는다.
  // 관리자 아카이브·보안 로그·질의응답과 팀 '내 제출 현황'이 같이 쓴다.
  const PAGE_GROUP = 10;
  function pager(el, { page, pageSize, total, go }) {
    if (!el) return;
    const pages = Math.max(1, Math.ceil((total || 0) / pageSize));
    if (pages <= 1) { el.innerHTML = ''; return; }
    const cur = Math.min(Math.max(1, page), pages);
    const first = Math.floor((cur - 1) / PAGE_GROUP) * PAGE_GROUP + 1;
    const last = Math.min(pages, first + PAGE_GROUP - 1);
    const I = window.ICONS || {};
    let html = `<button type="button" class="pg-btn pg-arrow" data-pg="${cur - 1}" aria-label="이전 쪽"${cur <= 1 ? ' disabled' : ''}>${I.back || '‹'}</button>`;
    for (let n = first; n <= last; n++) {
      html += `<button type="button" class="pg-btn${n === cur ? ' on' : ''}" data-pg="${n}"` +
        `${n === cur ? ' aria-current="page"' : ''}>${n}</button>`;
    }
    html += `<button type="button" class="pg-btn pg-arrow" data-pg="${cur + 1}" aria-label="다음 쪽"${cur >= pages ? ' disabled' : ''}>${I.forward || '›'}</button>`;
    el.innerHTML = html;
    el.querySelectorAll('[data-pg]').forEach((b) => b.addEventListener('click', () => {
      const n = Number(b.dataset.pg);
      if (n !== cur && n >= 1 && n <= pages) go(n);
    }));
  }

  window.UI = {
    pager,
    enhanceSelect,
    enhanceMonth,
    scan,
    confirm: confirmDialog,
    prompt: promptDialog,
    reason: reasonDialog,
    refresh: refreshControl,
    isMonthControl,
    keepTyping,
    shrinkImage,
  };

  /* 안내문구 서식 렌더러 — 팀 제출 페이지와 관리자 미리보기가 공유한다.
     esc 후 처리하며, 링크는 사설영역 문자(U+E000)로 감싼 자리표시자로 보관해
     **강조**·__밑줄__·*기울임* 변환이 URL 내부 문자를 건드리지 않게 한다. */
  const NOTE_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  // 안내 문구 서식.
  //   **강조**  *기울임*  __밑줄__  [이름](주소)  맨 URL 자동 링크
  //   "- " 로 시작하는 줄은 목록. 앞의 공백(또는 탭)이 깊을수록 한 단계 안으로 들어간다.
  //     들여쓰기 폭은 정해두지 않는다 — 2칸이든 4칸이든, 바로 위 줄보다 깊으면 하위 항목이다.
  //     (항공비 지급 절차처럼 "절차 > 단계 > 예외" 로 계층이 나뉘는 안내가 많다)
  function noteInline(text, stash) {
    return String(text)
      .replace(/[&<>"']/g, (m) => NOTE_ESC[m])
      // [라벨](url)
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s<>"']+)\)/g, (_, label, url) => stash(url, label))
      // 맨 URL 자동 링크 (이미 처리된 링크 href 제외)
      .replace(/(^|[\s(])(https?:\/\/[^\s<>"']+)/g, (_, pre, url) => {
        const trail = (url.match(/[.,!?)\]]+$/) || [''])[0];
        const clean = url.slice(0, url.length - trail.length);
        return pre + stash(clean, clean) + trail;
      })
      .replace(/\*\*(.+?)\*\*/g, '<b class="hl">$1</b>')
      .replace(/__(.+?)__/g, '<u>$1</u>')
      .replace(/\*(.+?)\*/g, '<i>$1</i>');
  }

  // 모아둔 목록 줄들을 겹쳐진 <ul> 로 편다.
  // 바로 위 줄보다 들여쓰기가 깊으면 그 줄의 하위로, 얕으면 그만큼 닫고 나온다.
  function noteList(items) {
    let out = '';
    const open = []; // 지금 열려 있는 단계들의 들여쓰기 폭
    for (const it of items) {
      while (open.length && it.indent < open[open.length - 1]) {
        out += '</li></ul>';
        open.pop();
      }
      if (!open.length || it.indent > open[open.length - 1]) {
        out += '<ul class="note-list">';
        open.push(it.indent);
      } else {
        out += '</li>';
      }
      out += '<li>' + it.html;
    }
    while (open.length) { out += '</li></ul>'; open.pop(); }
    return out;
  }

  function renderNote(raw) {
    const S = String.fromCodePoint(0xE000);
    const links = [];
    const stash = (href, label) =>
      S + 'L' + (links.push(
        '<a href="' + href + '" target="_blank" rel="noopener noreferrer" class="note-link">' + label + '</a>'
      ) - 1) + S;

    const out = [];
    let bullets = [];   // 이어지는 목록 줄 모음
    let plain = [];     // 이어지는 보통 줄 모음
    const flushList = () => {
      if (bullets.length) { out.push(noteList(bullets)); bullets = []; }
    };
    const flushPlain = () => {
      if (plain.length) { out.push(plain.join('<br>')); plain = []; }
    };

    for (const line of String(raw == null ? '' : raw).split(/\r?\n/)) {
      // 탭은 두 칸으로 세어 스페이스와 섞여 있어도 깊이가 뒤집히지 않게 한다
      const m = /^([ \t]*)[-•]\s+(.*)$/.exec(line);
      if (m) {
        flushPlain();
        bullets.push({
          indent: m[1].replace(/\t/g, '  ').length,
          html: noteInline(m[2], stash),
        });
        continue;
      }
      flushList();
      plain.push(noteInline(line, stash));
    }
    flushList();
    flushPlain();

    return out.join('').replace(new RegExp(S + 'L(\\d+)' + S, 'g'), (_, i) => links[+i]);
  }
  window.renderNote = renderNote;

  function boot() {
    scan(document);
    new MutationObserver((muts) => {
      muts.forEach((m) => m.addedNodes.forEach((n) => {
        if (n.nodeType !== 1) return;
        if (n.matches && n.matches('select')) return enhanceSelect(n);
        if (n.matches && n.matches('input[type="month"]')) return enhanceMonth(n);
        scan(n);
      }));
    }).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
