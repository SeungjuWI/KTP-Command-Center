'use strict';
/* 마이페이지 → 공문 — 협약 변경 신청 공문을 만들어 사무국에 낸다.
   왼쪽은 작업 창(신청사항 고르기 · 세부 내용 · 발신 정보 · 직인), 오른쪽은 실제 종이 미리보기.
   왼쪽에서 고치면 오른쪽 종이가 바로 바뀌고, 직인은 종이 위에서 끌어 자리를 맞춘다.
   서식 · 자동 채우기의 정본은 /assets/letter.js (window.Letter) 다.
   team.js 가 먼저 로드되어 $ / esc / toast / UI / TOKEN / TEAM / safeJson / goMeTab 을 제공한다. */
(function () {
  const LT = () => window.Letter;
  const ic = (k) => (window.ICONS ? ICONS[k] || "" : "");

  let D = null; // 서버가 준 묶음 { current, history, source, canStart, changeStatus }
  let BODY = null; // 지금 화면의 공문 내용 (저장 전 포함)
  let SEAL_IMG = null; // 직인 이미지 data URL
  let sealChanged = false;
  let dirty = false;
  let focusKey = null; // 미리보기에서 강조할 줄
  let loaded = false;

  async function api(path, method, body) {
    const r = await fetch(`/api/t/${encodeURIComponent(TOKEN)}/letter${path || ""}`,
      method && method !== "GET"
        ? { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) }
        : undefined);
    const d = await safeJson(r);
    if (!r.ok) throw new Error(d.error || "처리하지 못했습니다.");
    return d;
  }

  const cur = () => (D && D.current) || null;
  const editable = () => !!cur() && LT().editable(cur().status);
  const year = () => (TEAM && TEAM.year) || new Date().getFullYear();

  let ver = 0; // 고칠 때마다 1씩 — 저장 응답이 오는 사이 또 고쳤는지 본다
  function setDirty(on) {
    if (on) ver++;
    dirty = on;
    const s = $("#olState");
    if (s) s.textContent = on ? "저장하지 않은 내용이 있어요" : "";
    document.querySelectorAll("[data-olsave]").forEach((b) => (b.disabled = !on));
  }

  function apply(d) {
    D = d;
    const c = cur();
    BODY = c ? LT().normalize(c.body) : null;
    SEAL_IMG = c ? c.sealImg || null : null;
    sealChanged = false;
    loaded = true;
    // 결정을 이 화면에서 봤다 — 빨간 점을 끈다
    if (c && c.unseen) {
      api("/seen", "POST", {}).catch(() => {});
      c.unseen = false;
      LETTER_ALERT = false;
      paintPlanDot();
    }
  }

  async function open(force) {
    const card = $("#letterCard");
    if (!card || !LT()) return;
    if (loaded && !force) return;
    try {
      const d = await api("", "GET");
      if (!d.ready) {
        card.innerHTML = '<div class="empty">공문 테이블이 아직 없습니다. KTP운영사무국에 알려주세요.</div>';
        return;
      }
      apply(d);
      paint();
    } catch (e) {
      card.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    }
  }

  // ==================== 그리기 ====================
  const FLOW = [
    ["변경신청 최종 제출", "변경신청서 · 사업계획서 · 편성내역"],
    ["사무국 승인", "변경신청 검토"],
    ["공문 작성 · 제출", "이 탭에서"],
    ["사무국 회신 공문", "승인사항에 대해 보내드려요"],
  ];
  function flowStep() {
    const c = cur();
    if (c && c.status === "approved") return 4;
    if (c) return 3;
    if (D.changeStatus === "approved") return 3;
    if (D.changeStatus === "submitted") return 2;
    return 1;
  }
  function flowHtml() {
    const at = flowStep();
    return `<ol class="ol-flow">${FLOW.map(([t, s], i) => {
      const n = i + 1;
      const cls = n < at ? "done" : n === at ? "cur" : "";
      return `<li class="${cls}"><span class="ol-flow-no">${n < at ? ic("check") : n}</span>
        <span class="ol-flow-txt"><b>${t}</b><small>${s}</small></span></li>`;
    }).join("")}</ol>`;
  }

  function startHtml() {
    const can = D.canStart || {};
    const why = D.changeStatus === "submitted"
      ? "변경신청을 사무국이 검토하고 있어요. 승인되면 여기서 바로 공문을 만들 수 있어요."
      : D.changeStatus === "draft" || D.changeStatus === "needs_fix"
        ? "변경신청서 · 사업계획서 · 편성내역을 고친 뒤 <b>최종 제출</b>을 눌러주세요. 사무국이 승인하면 공문을 만들 수 있어요."
        : "공문은 사무국이 변경신청을 승인한 뒤에 만들어요. 먼저 <b>사업(협약)변경신청서</b> 탭에서 변경신청을 시작해주세요.";
    return `
      <div class="card-head split"><div class="ch-left"><h2>협약 변경 공문</h2>
        <p class="hint">승인된 변경 내용으로 사무국에 보낼 협약 변경 신청 공문을 만들어요.</p></div>
        <div class="ch-right"><button class="btn ghost sm" type="button" data-olexample>작성 예시 보기</button></div></div>
      ${flowHtml()}
      <div class="ol-start">
        ${can.linked
          ? `<div class="ol-start-main">
               <span class="ol-start-ic ok">${ic("check")}</span>
               <div><b>변경신청이 승인됐어요.</b>
                 <p>승인된 변경신청서와 편성내역으로 신청사항과 변경 전 · 후 표를 미리 채워둘게요.</p></div>
               <button class="btn primary" type="button" data-olnew>공문 만들기</button>
             </div>`
          : `<div class="ol-start-main">
               <span class="ol-start-ic">${ic("clock")}</span>
               <div><b>아직 공문을 만들 단계가 아니에요.</b><p>${why}</p></div>
             </div>`}
        ${can.standalone && !can.linked
          ? `<p class="ol-start-alt">이미 예전에 사무국에 변경을 신청해 승인받은 팀은
               <button class="link-btn" type="button" data-olnew="alone">공문만 따로 작성하기</button></p>`
          : ""}
      </div>`;
  }

  function stateHtml(c) {
    if (c.status === "submitted")
      return `<p class="pkg-note ok">${ic("clock")}<span><b>사무국에 제출했어요.</b> 확인이 끝날 때까지는 고칠 수 없어요.</span></p>`;
    if (c.status === "needs_fix")
      return `<p class="pkg-note warn">${ic("alert")}<span><b>보완 요청을 받았어요.</b> ${esc(c.decisionNote)} 고친 뒤 다시 제출해주세요.</span></p>`;
    if (c.status === "approved")
      return `<p class="pkg-note ok">${ic("check")}<span>${LT().needsReply(c.body)
        ? "<b>사무국이 승인했어요.</b> 승인사항에 대한 회신 공문은 사무국이 직인을 찍어 보내드려요."
        : "<b>사무국이 확인했어요.</b> 통보사항은 회신 공문 없이 끝나요."}</span>
        ${D.canStart && (D.canStart.linked || D.canStart.standalone)
          ? `<button class="btn ghost sm" type="button" data-olnew="${D.canStart.linked ? "" : "alone"}">새 공문 작성</button>` : ""}</p>`;
    return "";
  }

  // ---- 1. 신청 구분 · 신청사항 ----
  // 승인사항 · 통보사항을 한 화면에 함께 펼친다 — 둘 다 골라 공문 한 건에 담는다 (2026-11-19 사무국 요청).
  // 신청 구분은 고른 것으로 정해진다 — 둘 다면 공문에 승인 블록 · 통보 블록으로 나뉜다 (letter.js letterHtml). 묶음마다 변경 방법 · 효력 발생 시기를 붙인다.
  function kindHtml() {
    const L = LT();
    const sugg = D.source ? L.suggestPicks(D.source) : [];
    const dis = editable() ? "" : " disabled";
    const group = (kind, list) => {
      const g = L.GUIDE[kind];
      const n = BODY.picks.filter((k) => L.byKey(k).kind === kind).length;
      return `<div class="ol-group ${kind}">
        <div class="ol-group-head">
          <span class="ol-kind ${kind}">${kind === "approval" ? ic("check") : ic("send")}</span>
          <b>${g.name}</b>${n ? `<span class="ol-group-n">${n}개 고름</span>` : ""}
        </div>
        <div class="ol-guide">
          <ul>${g.rules.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>
        </div>
        <ul class="ol-picks">${list.map((it, i) => `
          <li><label class="ol-pick${BODY.picks.includes(it.key) ? " on" : ""}">
            <input type="checkbox" data-olpick="${it.key}"${BODY.picks.includes(it.key) ? " checked" : ""}${dis} />
            <span class="ol-pick-no">${i + 1}</span>
            <span class="ol-pick-txt">${esc(it.label)}</span>
            ${sugg.includes(it.key) ? '<span class="ol-auto" data-tip="승인된 변경신청 내용을 보고 골라뒀어요">자동</span>' : ""}
          </label></li>`).join("")}</ul>
      </div>`;
    };
    return `<div class="ol-groups">${group("approval", L.APPROVAL)}${group("notice", L.NOTICE)}</div>
      <p class="ol-help">승인사항과 통보사항을 함께 고르면 공문 한 건 안에 승인 · 통보로 나뉘어 차례로 들어가요.
        사무국 회신 공문은 승인사항에 대해서만 나가요. 제출서류 : ${esc(L.GUIDE.approval.docs)}</p>`;
  }

  // ---- 2. 세부 신청 내용 ----
  function rowsHtml() {
    if (!BODY.rows.length)
      return '<p class="ol-none">위에서 신청사항을 고르면 한 줄씩 생겨요.</p>';
    const dis = editable() ? "" : " disabled";
    const area = (k, f, v, ph) =>
      `<label class="ol-f"><span>${ph}</span><textarea data-olrow="${k}" data-olf="${f}" rows="3"${dis}
        placeholder="${ph}">${esc(v)}</textarea></label>`;
    // 공문 종이처럼 구분마다 묶고 번호를 1 부터 — 승인 · 통보를 함께 고르면 소제목을 단다
    const gs = LT().groups(BODY).filter((g) => g.rows.length);
    return gs.map((g) => `${gs.length > 1 ? `<p class="ol-rows-head">${esc(LT().GUIDE[g.kind].name)}</p>` : ""}${g.rows.map((r, i) => `
      <div class="ol-row" data-olrowbox="${r.key}">
        <div class="ol-row-head">
          <span class="ol-row-no">${i + 1}</span>
          <input class="ol-row-title" data-olrow="${r.key}" data-olf="title" value="${esc(r.title)}"
            aria-label="줄 이름"${dis} />
          <span class="ol-kind-tag ${LT().byKey(r.key).kind}">${LT().byKey(r.key).kind === "approval" ? "승인" : "통보"}</span>
          ${D.source && editable()
            ? `<button type="button" class="btn ghost xs" data-olrefill="${r.key}"
                 data-tip="승인된 변경신청서 내용으로 이 줄을 다시 채워요">다시 채우기</button>` : ""}
        </div>
        <div class="ol-row-grid">
          ${area(r.key, "before", r.before, "변경 전")}
          ${area(r.key, "after", r.after, "변경 후")}
          ${area(r.key, "reason", r.reason, "사유")}
        </div>
      </div>`).join("")}`).join("");
  }

  // ---- 3. 신청 날짜 · 발신 정보 ----
  function infoHtml() {
    const dis = editable() ? "" : " disabled";
    const f = BODY.footer;
    const inp = (path, v, label, ph, extra) => `<label class="ol-f${extra && extra.wide ? " wide" : ""}">
      <span>${label}${extra && extra.req ? ' <i class="ol-req">*</i>' : ""}</span>
      <input type="${(extra && extra.type) || "text"}" data-olin="${path}" value="${esc(v)}" placeholder="${esc(ph || "")}"${extra && extra.min ? ` min="${extra.min}"` : ""}${extra && extra.max ? ` max="${extra.max}"` : ""}${dis} /></label>`;
    return `<div class="ol-info">
      ${inp("appliedOn", BODY.appliedOn, "신청 날짜", "", { type: "date", req: true, min: "2025-01-01", max: todayKST() })}
      ${inp("docNo", BODY.docNo, "문서번호 (해당 시)", "예) 그린셀-2026-012")}
      ${inp("corp", BODY.corp, "기업명", "주식회사 ○○○", { req: true, wide: true })}
      ${inp("footer.zip", f.zip, "우편번호", "00000")}
      ${inp("footer.address", f.address, "기업 주소", "서울특별시 ○○구 ○○길 00", { req: true, wide: true })}
      ${inp("footer.homepage", f.homepage, "홈페이지 (해당 시)", "https://")}
      ${inp("footer.phone", f.phone, "전화번호", "02-000-0000 · 070 · 010 모두 가능", { req: true })}
      ${inp("footer.fax", f.fax, "팩스 (해당 시)", "00-000-0000")}
      ${inp("footer.submitter", f.submitter, "제출자", "홍길동", { req: true })}
      ${inp("footer.email", f.email, "제출자 이메일", "name@company.com", { req: true, type: "email" })}
    </div>
    <p class="ol-help">신청 날짜는 처음에 오늘 날짜로 들어가 있어요. 이메일 등으로 먼저 신청해 승인받았으면 그 날짜로 바꿔 주세요.</p>`;
  }

  // ---- 4. 직인 ----
  function sealHtml() {
    const L = LT();
    const ed = editable();
    return `<div class="ol-seal-box">
      <div class="ol-seal-thumb">${SEAL_IMG ? `<img src="${esc(SEAL_IMG)}" alt="직인" />` : ic("upload")}</div>
      <div class="ol-seal-main">
        ${SEAL_IMG
          ? `<p><b>직인을 올렸어요.</b> 오른쪽 종이에서 직인을 끌어 기업명 위에 맞춰주세요.</p>
             <label class="ol-size"><span>크기</span>
               <input type="range" min="${L.SEAL_MIN}" max="${L.SEAL_MAX}" step="0.5" value="${BODY.seal.w}" data-olsealw${ed ? "" : " disabled"} /></label>`
          : `<p><b>기업 직인(인감) 이미지를 올려주세요.</b> 흰 배경은 자동으로 투명하게 지워요. PNG · JPG</p>`}
        ${ed ? `<div class="ol-seal-act">
            <label class="btn ghost sm">${SEAL_IMG ? "다른 이미지로" : "이미지 올리기"}
              <input type="file" accept="image/png,image/jpeg" data-olsealfile hidden /></label>
            ${SEAL_IMG ? '<button type="button" class="btn ghost sm" data-olsealreset>처음 자리로</button><button type="button" class="btn ghost sm danger" data-olsealdel>지우기</button>' : ""}
          </div>` : ""}
      </div>
    </div>`;
  }

  const sec = (n, title, sub, body) => `<section class="ol-sec">
      <div class="ol-sec-head"><span class="ol-sec-no">${n}</span><div><h3>${title}</h3>${sub ? `<p>${sub}</p>` : ""}</div></div>
      ${body}</section>`;

  // 화면용 — 좁은 화면에서도 글자가 읽히게 종이 폭을 지키고 가로로 넘긴다
  function paperHtml() {
    return `<div class="ol-paperin">${LT().letterHtml(BODY, { year: year(), sealUrl: SEAL_IMG, edit: editable(), focus: focusKey })}</div>`;
  }

  function paint() {
    const card = $("#letterCard");
    const c = cur();
    if (!c) {
      card.innerHTML = startHtml();
      return;
    }
    const st = c.status;
    const ed = editable();
    card.innerHTML = `
      <div class="card-head split ol-bar">
        <div class="ch-left"><h2>협약 변경 공문</h2>
          <p class="hint">왼쪽에서 고르고 적으면 오른쪽 공문에 그대로 찍혀요.</p></div>
        <div class="ch-right">
          <span class="pc-badge ${st}">${esc(LT().statusText(st, c.body))}</span>
          <button class="btn ghost sm" type="button" data-olexample>작성 예시 보기</button>
          <button class="btn ghost sm icon-btn" type="button" data-olprint>${ic("file")}<span>인쇄 · PDF</span></button>
          ${ed ? `<button class="btn ghost sm" type="button" data-olsave disabled>저장</button>
                  <button class="btn primary sm" type="button" data-olsubmit>${st === "needs_fix" ? "다시 제출" : "사무국에 제출"}</button>` : ""}
        </div>
      </div>
      ${flowHtml()}
      ${stateHtml(c)}
      <div class="ol-split">
        <div class="ol-edit">
          ${sec(1, "신청 구분 · 신청사항", D.source
            ? "승인된 변경신청을 보고 해당하는 것을 골라뒀어요. 맞는지 확인하고 더하거나 빼주세요."
            : "이번에 신청할 변경 내용을 모두 골라주세요.",
            `<div id="olKind">${kindHtml()}</div>`)}
          ${sec(2, "세부 신청 내용", "고른 신청사항마다 한 줄씩 공문 표에 들어가요.", `<div id="olRows">${rowsHtml()}</div>`)}
          ${sec(3, "신청 날짜 · 발신 정보", "", infoHtml())}
          ${sec(4, "직인", "", `<div id="olSeal">${sealHtml()}</div>`)}
          <div class="bd-foot">
            <span class="mc-state" id="olState"></span>
            ${ed ? `<button class="btn ghost" type="button" data-olsave disabled>저장</button>
                    <button class="btn primary" type="button" data-olsubmit>${st === "needs_fix" ? "다시 제출" : "사무국에 제출"}</button>` : ""}
          </div>
        </div>
        <div class="ol-view">
          <div class="ol-view-head"><b>미리보기</b><span>A4 · 실제 공문 모양</span></div>
          <div class="ol-paperbox" id="olPaper">${paperHtml()}</div>
        </div>
      </div>`;
    setDirty(dirty);
  }

  function paintPaper() {
    const box = $("#olPaper");
    if (box) box.innerHTML = paperHtml();
  }
  let paperTimer = null;
  const paintPaperSoon = () => {
    clearTimeout(paperTimer);
    paperTimer = setTimeout(paintPaper, 80);
  };

  // ==================== 입력 ====================
  function setPath(path, v) {
    const p = path.split(".");
    let ref = BODY;
    for (let i = 0; i < p.length - 1; i++) ref = ref[p[i]];
    ref[p[p.length - 1]] = v;
  }

  // 체크를 바꾸면 줄을 맞춘다 — 이미 적은 줄은 그대로, 새로 고른 것만 변경신청서에서 채운다
  function setPicks(keys) {
    const L = LT();
    const keep = new Map(BODY.rows.map((r) => [r.key, r]));
    BODY.picks = L.KEYS.filter((k) => keys.includes(k));
    BODY.rows = BODY.picks.map((k) => keep.get(k) || L.rowFor(k, D.source));
  }

  function onInput(e) {
    const t = e.target;
    if (!editable() || !BODY) return;
    if (t.matches("[data-olin]")) {
      setPath(t.dataset.olin, t.value);
    } else if (t.matches("[data-olrow]")) {
      const r = BODY.rows.find((x) => x.key === t.dataset.olrow);
      if (r) r[t.dataset.olf] = t.value;
    } else if (t.matches("[data-olsealw]")) {
      BODY.seal.w = Number(t.value);
    } else return;
    setDirty(true);
    paintPaperSoon();
  }

  async function onChange(e) {
    const t = e.target;
    if (t.matches("[data-olpick]")) {
      const keys = [...document.querySelectorAll("#letterCard [data-olpick]")].filter((x) => x.checked).map((x) => x.dataset.olpick);
      setPicks(keys);
      // 묶음 머리의 'N개 고름' 도 맞추려고 다시 그린다 — 누른 칸에 초점을 돌려준다
      const key = t.dataset.olpick;
      $("#olKind").innerHTML = kindHtml();
      const again = document.querySelector(`#letterCard [data-olpick="${key}"]`);
      if (again) again.focus();
      $("#olRows").innerHTML = rowsHtml();
      if (t.checked) focusKey = t.dataset.olpick;
      setDirty(true);
      paintPaper();
      return;
    }
    if (t.matches("[data-olsealfile]")) {
      const f = t.files && t.files[0];
      t.value = "";
      if (f) await takeSeal(f);
    }
  }

  // 직인 이미지 — 긴 변 360px 로 줄이고 흰 배경을 투명하게 (종이 위 글자를 가리지 않게)
  async function takeSeal(file) {
    if (!/^image\/(png|jpeg)$/.test(file.type)) return toast("PNG 나 JPG 이미지만 올릴 수 있어요.", "bad");
    try {
      const url = await new Promise((res, rej) => {
        const fr = new FileReader();
        fr.onload = () => res(fr.result);
        fr.onerror = rej;
        fr.readAsDataURL(file);
      });
      const img = await new Promise((res, rej) => {
        const im = new Image();
        im.onload = () => res(im);
        im.onerror = rej;
        im.src = url;
      });
      const k = Math.min(1, 360 / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * k));
      const h = Math.max(1, Math.round(img.height * k));
      const cv = document.createElement("canvas");
      cv.width = w;
      cv.height = h;
      const cx = cv.getContext("2d");
      cx.drawImage(img, 0, 0, w, h);
      const px = cx.getImageData(0, 0, w, h);
      const a = px.data;
      for (let i = 0; i < a.length; i += 4) {
        const lo = Math.min(a[i], a[i + 1], a[i + 2]);
        // 거의 흰색은 지우고, 그 경계는 부드럽게 옅게
        if (lo > 235) a[i + 3] = 0;
        else if (lo > 205) a[i + 3] = Math.round(a[i + 3] * (235 - lo) / 30);
      }
      cx.putImageData(px, 0, 0);
      const out = cv.toDataURL("image/png");
      if (out.length > LT().SEAL_MAX_BYTES) return toast("이미지가 너무 복잡해요. 직인만 잘라서 다시 올려주세요.", "bad");
      SEAL_IMG = out;
      sealChanged = true;
      setDirty(true);
      $("#olSeal").innerHTML = sealHtml();
      paintPaper();
      toast("직인을 올렸어요. 오른쪽 종이에서 끌어 자리를 맞춰주세요.", "good");
    } catch {
      toast("이미지를 읽지 못했어요.", "bad");
    }
  }

  // 직인 끌기 — 모두싸인처럼 종이 위에서 잡아 옮긴다. 자리는 종이 폭 기준 % 로 저장.
  let drag = null;
  function onPointerDown(e) {
    const seal = e.target.closest("[data-olseal]");
    if (!seal || !editable()) return;
    const paper = seal.closest("[data-olpaper]");
    e.preventDefault();
    seal.setPointerCapture(e.pointerId);
    drag = { seal, unit: paper.getBoundingClientRect().width / 100, x0: e.clientX, y0: e.clientY, sx: BODY.seal.x, sy: BODY.seal.y };
    seal.classList.add("dragging");
  }
  function onPointerMove(e) {
    if (!drag) return;
    const L = LT();
    const n = L.normalize({ seal: {
      x: drag.sx + (e.clientX - drag.x0) / drag.unit,
      y: drag.sy + (e.clientY - drag.y0) / drag.unit,
      w: BODY.seal.w,
    } }).seal;
    BODY.seal.x = Math.round(n.x * 10) / 10;
    BODY.seal.y = Math.round(n.y * 10) / 10;
    drag.seal.style.setProperty("--sx", BODY.seal.x);
    drag.seal.style.setProperty("--sy", BODY.seal.y);
  }
  function onPointerUp() {
    if (!drag) return;
    drag.seal.classList.remove("dragging");
    const moved = BODY.seal.x !== drag.sx || BODY.seal.y !== drag.sy;
    drag = null;
    if (moved) setDirty(true);
  }

  async function onClick(e) {
    const t = e.target;
    const nw = t.closest("[data-olnew]");
    if (nw) return startNew(nw.dataset.olnew === "alone");
    if (t.closest("[data-olsave]")) return save();
    if (t.closest("[data-olsubmit]")) return submit();
    if (t.closest("[data-olprint]")) return print();
    if (t.closest("[data-olexample]")) return openExample(t.closest("[data-olexample]"));
    const rf = t.closest("[data-olrefill]");
    if (rf) {
      const k = rf.dataset.olrefill;
      const i = BODY.rows.findIndex((x) => x.key === k);
      if (i >= 0) BODY.rows[i] = LT().rowFor(k, D.source);
      $("#olRows").innerHTML = rowsHtml();
      setDirty(true);
      paintPaper();
      return;
    }
    if (t.closest("[data-olsealreset]")) {
      BODY.seal = { ...LT().SEAL };
      $("#olSeal").innerHTML = sealHtml();
      setDirty(true);
      return paintPaper();
    }
    if (t.closest("[data-olsealdel]")) {
      SEAL_IMG = null;
      sealChanged = true;
      $("#olSeal").innerHTML = sealHtml();
      setDirty(true);
      return paintPaper();
    }
    // 미리보기 표의 줄을 누르면 왼쪽 그 줄로 데려간다
    const pr = t.closest("#olPaper tr[data-olrow]");
    if (pr && editable()) {
      const box = document.querySelector(`[data-olrowbox="${pr.dataset.olrow}"]`);
      if (box) {
        box.scrollIntoView({ behavior: "smooth", block: "center" });
        const ta = box.querySelector("textarea");
        if (ta) ta.focus({ preventScroll: true });
      }
    }
  }

  // ==================== 작성 예시 ====================
  // 사무국이 배포한 예시 공문을 같은 종이로 보여준다 — 표 한 칸에 무엇을 어떻게 적는지
  let exampleOpener = null;
  function openExample(btn) {
    exampleOpener = btn;
    let ov = $("#olExample");
    if (!ov) {
      ov = document.createElement("div");
      ov.id = "olExample";
      ov.className = "modal-overlay ol-modal";
      document.body.appendChild(ov);
      ov.addEventListener("mousedown", (e) => { if (e.target === ov) closeExample(); });
      ov.addEventListener("click", (e) => { if (e.target.closest("[data-olexclose]")) closeExample(); });
      ov.addEventListener("keydown", (e) => { if (e.key === "Escape") closeExample(); });
    }
    const L = LT();
    ov.innerHTML = `<div class="ol-modal-box ol-ex-box" role="dialog" aria-modal="true" aria-labelledby="olExTitle" tabindex="-1">
      <div class="ol-modal-head">
        <div><h3 id="olExTitle">협약 변경 신청 공문 작성 예시</h3>
          <p class="hint">승인사항(비목 간 · 인건비 세목 간 변경)과 통보사항(세목 간 · 참여인력 변경)을 함께 내는 경우의 예시예요.</p></div>
        <button type="button" class="qd-ico" data-olexclose aria-label="닫기">${ic("close")}</button>
      </div>
      <div class="ol-split">
        <div class="ol-edit ol-ex-tips">
          <ol>
            <li><b>신청사항</b> 승인사항 · 통보사항에서 해당하는 항목을 모두 고릅니다. 고른 항목마다 표에 한 줄이 생깁니다.</li>
            <li><b>신청 구분</b> 고른 항목으로 자동으로 적혀요. 둘 다 고르면 공문 한 건 안에 [승인] 다음 [통보]로 나눠 적힙니다.</li>
            <li><b>변경 전 · 변경 후</b> 바뀌는 비목 · 세목과 금액을 <code>- 인건비 98,000,000원</code>처럼 한 줄에 하나씩 적습니다. 변경 전과 변경 후는 같은 순서로 적습니다.</li>
            <li><b>사유</b> 왜 바꾸는지 한두 줄로 적습니다. 예) 참여인력 퇴사로 인한 인건비 감액</li>
            <li><b>신청 날짜</b> 오늘 날짜가 들어가 있어요. 먼저 신청해 승인받았으면 그 날짜로 바꿉니다.</li>
            <li><b>직인</b> 기업 직인(인감) 이미지를 올리고, 기업명 옆에 오도록 자리를 맞춥니다.</li>
          </ol>
        </div>
        <div class="ol-view"><div class="ol-view-head"><b>예시 공문</b><span>A4</span></div>
          <div class="ol-paperbox"><div class="ol-paperin">${L.letterHtml(L.EXAMPLE, { year: 2026 })}</div></div></div>
      </div>
      <div class="ol-modal-foot"><button class="btn primary sm" type="button" data-olexclose>닫기</button></div>
    </div>`;
    ov.classList.add("show");
    ov.querySelector(".ol-modal-box").focus();
  }
  function closeExample() {
    const ov = $("#olExample");
    if (ov) ov.classList.remove("show");
    if (exampleOpener && document.contains(exampleOpener)) exampleOpener.focus();
  }

  // 왼쪽 줄에 들어가면 오른쪽 종이의 그 줄에 색을 칠한다 — 지금 어디를 고치는지
  function onFocusIn(e) {
    const box = e.target.closest && e.target.closest("[data-olrowbox]");
    const k = box ? box.dataset.olrowbox : null;
    if (k === focusKey) return;
    focusKey = k;
    document.querySelectorAll("#olPaper tr[data-olrow]").forEach((tr) => tr.classList.toggle("on", tr.dataset.olrow === k));
  }

  // ==================== 서버 ====================
  const sendBody = () => {
    const b = { body: BODY };
    if (sealChanged) b.sealImg = SEAL_IMG;
    return b;
  };

  async function startNew(alone) {
    if (dirty && !(await UI.confirm({ title: "저장하지 않은 내용이 있어요", message: "새 공문을 시작하면 지금 고친 내용은 사라져요.", confirmText: "새로 시작" }))) return;
    try {
      const d = await api("/new", "POST", { standalone: !!alone });
      apply(d);
      setDirty(false);
      paint();
      toast(alone ? "새 공문을 열었어요. 신청사항부터 골라주세요." : "승인된 변경신청으로 공문을 채워뒀어요. 확인하고 고쳐주세요.", "good");
    } catch (e) {
      toast(e.message, "bad");
    }
  }

  // 날짜 칸이 비었거나 범위(2025-01-01 ~ 오늘)를 벗어나면 저장하지 않는다 — 연도를 6자리로 잘못 친 경우 등
  function dateBad() {
    const el = document.querySelector('[data-olin="appliedOn"]');
    return !!(el && !el.disabled && (!el.value || !el.checkValidity()));
  }

  async function save(quiet) {
    if (dateBad()) { if (!quiet) toast("신청 날짜는 2025년 1월 1일부터 오늘까지 고를 수 있어요.", "bad"); return false; }
    const v = ver;
    try {
      const d = await api("", "PUT", sendBody());
      // 응답을 기다리는 사이 또 고쳤으면 화면은 그대로 두고 '저장 안 됨'으로 남긴다
      if (v !== ver) {
        D = d;
        if (!quiet) toast("저장했어요. 그 사이 고친 내용은 한 번 더 저장해주세요.", "good");
        return true;
      }
      apply(d);
      setDirty(false);
      if (!quiet) toast("저장했어요.", "good");
      return true;
    } catch (e) {
      toast(e.message, "bad");
      return false;
    }
  }

  async function submit() {
    if (dateBad()) return toast("신청 날짜는 2025년 1월 1일부터 오늘까지 고를 수 있어요.", "bad");
    const why = LT().submitError(BODY, { hasSeal: !!SEAL_IMG });
    if (why) return toast(why, "bad");
    const ok = await UI.confirm({
      title: "사무국에 제출할까요?",
      message: `<b>신청 구분:</b> ${esc(LT().kindText(LT().kinds(BODY)))}<br />` +
        "오른쪽 공문 그대로 KTP운영사무국에 보냅니다.<br />확인이 끝날 때까지는 고칠 수 없어요.",
      confirmText: "제출",
      icon: ic("send"),
    });
    if (!ok) return;
    try {
      const d = await api("/submit", "POST", sendBody());
      apply(d);
      setDirty(false);
      paint();
      toast("공문을 제출했어요. 사무국 확인을 기다려주세요.", "good");
    } catch (e) {
      toast(e.message, "bad");
    }
  }

  // [인쇄 · PDF] — 미리보기 종이만 A4 에 찍는다 (저장 전 내용 그대로)
  function print() {
    let sheet = $("#olPrintSheet");
    if (!sheet) {
      sheet = document.createElement("div");
      sheet.id = "olPrintSheet";
      document.body.appendChild(sheet);
    }
    sheet.innerHTML = LT().letterHtml(BODY, { year: year(), sealUrl: SEAL_IMG });
    LT().fitPrint(sheet); // 꼬리(날짜 · 사명 · 꼬리말)를 마지막 장 맨 아래로
    document.body.classList.add("ol-printing");
    const done = () => {
      document.body.classList.remove("ol-printing");
      window.removeEventListener("afterprint", done);
    };
    window.addEventListener("afterprint", done);
    window.print();
  }

  const card = () => $("#letterCard");
  const c = card();
  if (c) {
    c.addEventListener("input", onInput);
    c.addEventListener("change", onChange);
    c.addEventListener("click", onClick);
    c.addEventListener("focusin", onFocusIn);
    c.addEventListener("pointerdown", onPointerDown);
    c.addEventListener("pointermove", onPointerMove);
    c.addEventListener("pointerup", onPointerUp);
    c.addEventListener("pointercancel", onPointerUp);
  }

  window.TeamLetter = { open: () => open(false), reload: () => open(true), dirty: () => dirty, example: (b) => openExample(b) };
})();
