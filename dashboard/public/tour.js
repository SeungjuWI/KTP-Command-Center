'use strict';

/* 화면 위에 스포트라이트를 씌우고 순서대로 짚어주는 안내 투어.
 *
 * 처음 들어온 팀은 무엇부터 눌러야 할지 모른다. 설명서를 따로 읽게 하는 대신
 * 실제 화면에서 "여기를 보세요" 하고 짚어준다.
 *
 * 쓰는 법:
 *   Tour.start('qna', steps)        // 바로 시작
 *   Tour.startOnce('qna', steps)    // 처음 한 번만 (다 봤거나 건너뛰면 다시 안 뜸)
 *   Tour.seen('qna')                // 이미 봤는지
 *
 * 한 단계는 이렇게 생겼다.
 *   {
 *     el:    '#선택자',        // 강조할 곳
 *     title, body,
 *     place: 'bottom'|'top'|'left'|'right',
 *     need:  '#선택자',        // 이게 화면에 있을 때만 단계를 넣는다 (없으면 el 로 판단)
 *     act:   () => {...},     // 단계를 보여주기 전에 화면을 직접 조작 (버튼 누르기 등)
 *     wait:  '#선택자',        // act 뒤에 이게 나타날 때까지 기다린다
 *   }
 *
 * el 이 없거나 화면에 없으면 그 단계는 조용히 건너뛴다 (화면 상태에 따라 없을 수 있으므로).
 * act 는 앞/뒤로 오갈 때마다 다시 불리므로 **여러 번 불려도 같은 결과**여야 한다.
 */
(function () {
  const KEY = (name) => `ktp_tour:${name}`;
  const PAD = 8; // 스포트라이트가 대상보다 살짝 넓게

  let box = null; // 강조 테두리 (그림자로 화면 전체를 덮는다)
  let tip = null;
  let steps = [];
  let at = 0;
  let name = '';
  let onDone = null;
  let token = 0; // 단계가 바뀌면 올린다 — 늦게 끝난 대기가 끼어들지 못하게

  const seen = (n) => {
    try { return localStorage.getItem(KEY(n)) === '1'; } catch { return false; }
  };
  const markSeen = (n) => {
    try { localStorage.setItem(KEY(n), '1'); } catch {}
  };

  function build() {
    if (box) return;
    box = document.createElement('div');
    box.className = 'tour-spot';
    tip = document.createElement('div');
    tip.className = 'tour-tip';
    document.body.append(box, tip);
    // 배경(어두운 부분)을 누르면 다음으로
    box.addEventListener('click', next);
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    document.addEventListener('keydown', onKey, true);
  }

  function onKey(e) {
    if (!steps.length) return;
    if (e.key === 'Escape') { e.preventDefault(); stop(true); }
    else if (e.key === 'Enter' || e.key === 'ArrowRight') { e.preventDefault(); next(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); prev(); }
  }

  // 화면에 실제로 보이는 엘리먼트만 돌려준다.
  // 아직 안 그려졌거나 hidden 인 칸을 짚으면 빈 자리를 강조하게 된다.
  function shown(sel) {
    if (!sel) return null;
    let n = null;
    // :has() 같은 문법을 모르는 브라우저에서 던지면 그 단계만 빠지게 한다
    try { n = document.querySelector(sel); } catch { return null; }
    if (!n) return null;
    const r = n.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    // 가로로 화면을 벗어난 것(좁은 화면에서 닫혀 있는 사이드바 등)은 데려올 방법이 없다.
    // 세로는 스크롤로 끌어오므로 따지지 않는다.
    if (r.right <= 0 || r.left >= innerWidth) return null;
    return n;
  }

  // 지금 단계의 대상 엘리먼트 (없으면 null)
  function target() {
    const s = steps[at];
    return s ? shown(s.el) : null;
  }

  function place() {
    if (!steps.length) return;
    const s = steps[at];
    const n = target();

    // 강조할 자리. 대상이 없으면 화면 가운데에 설명만 띄운다.
    let b;
    if (n) {
      const r = n.getBoundingClientRect();
      b = { left: r.left - PAD, top: r.top - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 };
    } else {
      b = { left: innerWidth / 2, top: innerHeight / 2, width: 0, height: 0 };
    }
    b.right = b.left + b.width;
    b.bottom = b.top + b.height;
    // 말풍선 위치는 이 값으로 계산한다. box 를 다시 재보면 transition 중의
    // 옛 위치가 잡혀 말풍선이 엉뚱한 쪽으로 붙는다.
    box.style.opacity = n ? '1' : '0';
    box.style.left = `${b.left}px`;
    box.style.top = `${b.top}px`;
    box.style.width = `${b.width}px`;
    box.style.height = `${b.height}px`;

    const tw = tip.offsetWidth || 320;
    const th = tip.offsetHeight || 140;
    const gap = 14;
    let want = s.place || 'bottom';
    // 화면 밖으로 나가면 반대편으로 넘긴다
    if (want === 'bottom' && b.bottom + gap + th > innerHeight - 8) want = 'top';
    if (want === 'top' && b.top - gap - th < 8) want = 'bottom';
    if (want === 'right' && b.right + gap + tw > innerWidth - 8) want = 'left';
    if (want === 'left' && b.left - gap - tw < 8) want = 'right';

    let x, y;
    if (want === 'bottom' || want === 'top') {
      x = b.left + b.width / 2 - tw / 2;
      y = want === 'bottom' ? b.bottom + gap : b.top - gap - th;
    } else {
      x = want === 'right' ? b.right + gap : b.left - gap - tw;
      y = b.top + b.height / 2 - th / 2;
    }
    tip.style.left = `${Math.max(8, Math.min(x, innerWidth - tw - 8))}px`;
    tip.style.top = `${Math.max(8, Math.min(y, innerHeight - th - 8))}px`;
    tip.dataset.place = n ? want : 'center';
  }

  // 대상이 화면 밖이면 가운데로 끌어온다.
  // 부드러운 스크롤은 창이 가려져 있을 때 멈춰버려서, 값을 직접 계산해 한 번에 옮긴다.
  function bring() {
    const n = target();
    if (n) {
      const r = n.getBoundingClientRect();
      const edge = 90; // 말풍선이 들어갈 여유
      if (r.top < edge || r.bottom > innerHeight - edge) {
        const y = scrollY + r.top + r.height / 2 - innerHeight / 2;
        window.scrollTo({ top: Math.max(0, y), behavior: 'auto' });
      }
    }
    place();
  }

  function draw() {
    const s = steps[at];
    const last = at === steps.length - 1;
    const mine = ++token;
    tip.innerHTML = `
      <div class="tt-head">
        <b>${s.title || ''}</b>
        <button type="button" class="tt-skip" data-tour="skip">건너뛰기</button>
      </div>
      <p class="tt-body">${s.body || ''}</p>
      <div class="tt-foot">
        <span class="tt-count">${at + 1} / ${steps.length}</span>
        ${at > 0 ? '<button type="button" class="tt-prev" data-tour="prev">이전</button>' : ''}
        <button type="button" class="tt-next" data-tour="next">${last ? '시작하기' : '다음'}</button>
      </div>`;
    tip.querySelectorAll('[data-tour]').forEach((b) =>
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        const k = b.dataset.tour;
        if (k === 'skip') stop(true);
        else if (k === 'prev') prev();
        else next();
      }));

    // 이 단계가 화면을 직접 열어 보여주는 경우 (질문하기 창, 상세 패널 등).
    // 앞뒤로 오갈 때마다 다시 불리므로 act 는 여러 번 불려도 같은 결과여야 한다.
    if (s.act) {
      try { s.act(); } catch {}
    }
    if (s.wait) {
      const till = Date.now() + 4000;
      const poll = () => {
        if (mine !== token) return; // 그 사이 단계가 바뀌었다
        if (shown(s.wait) || Date.now() > till) return bring();
        setTimeout(poll, 80);
      };
      bring(); // 기다리는 동안에도 말풍선은 보여준다
      return void poll();
    }
    bring();
  }

  function next() {
    if (at >= steps.length - 1) return stop(true);
    at += 1;
    draw();
  }
  function prev() {
    if (at <= 0) return;
    at -= 1;
    draw();
  }

  function stop(done) {
    if (!steps.length) return; // 이미 끝났다 — onDone 을 두 번 부르지 않는다
    if (done && name) markSeen(name);
    steps = [];
    at = 0;
    token += 1;
    document.body.classList.remove('tour-on');
    if (box) { box.style.display = 'none'; tip.style.display = 'none'; }
    if (onDone) { const f = onDone; onDone = null; f(); }
  }

  function start(n, list, opts) {
    // act 로 화면을 열어서 보여주는 단계는 대상이 아직 없다.
    // 그런 단계는 need 에 "지금 화면에 있어야 하는 것" 을 적어 판단한다.
    const use = (list || []).filter((s) => {
      const key = s.need || s.el;
      return !key || shown(key);
    });
    if (!use.length) return false;
    build();
    name = n;
    steps = use;
    at = 0;
    onDone = (opts && opts.onDone) || null;
    document.body.classList.add('tour-on');
    box.style.display = tip.style.display = '';
    draw();
    return true;
  }

  function startOnce(n, list, opts) {
    if (seen(n)) return false;
    return start(n, list, opts);
  }

  function reset(n) {
    try { localStorage.removeItem(KEY(n)); } catch {}
  }

  window.Tour = { start, startOnce, stop, seen, reset };
})();
