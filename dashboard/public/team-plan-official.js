/* 사업(협약)변경신청서 — 공식 양식.
   공문과 같은 구성이다: 신청사항 체크(승인사항 · 통보사항 함께) → 고른 것마다 [변경 전 · 변경 후 · 사유] 한 줄.
   신청 구분은 고른 것으로 정해진다 — 둘 다 고르면 승인 블록 · 통보 블록으로 나뉜다 (공문 종이와 같게).
   승인되면 공문(team-letter.js)이 이 줄들을 그대로 옮겨 오고, 팀은 직인만 찍으면 된다 (고치는 것도 된다).

   같은 변경신청 행(team_plan_changes)을 쓴다 — 공식 양식 내용은 items._official 에 함께 저장된다.
   기존 양식(team.js 의 [변경신청서 (기존 양식)])으로 적던 팀은 여기로 옮겨 적는다.
     작성 중 · 보완 요청 : 기관 정보 · 협약 현황 · 신청인까지 여기서 고친다
     승인된 건          : 공문을 아직 사무국에 내지 않았으면 신청 내용만 옮겨 적을 수 있다
   team.js 가 먼저 로드되어 $ / esc / toast / UI / TEAM / PLAN / planApi / applyPlan /
   planStatusHtml / pkgGuideHtml / showLimitBlock / goMeTab 을 제공한다. */
(function () {
  "use strict";

  const LT = () => window.Letter;
  const P = () => window.PlanChange;
  const ic = (k) => (window.ICONS ? ICONS[k] || "" : "");

  let F = null; // 화면에서 고치는 중인 값 { org, pact, applicant, appliedOn, official }
  let dirty = false;
  let MOVE = { open: false }; // 승인된 건을 옮겨 적을 수 있는지 (서버가 알려준다)

  // edit: 작성 중(또는 첫 신청) · move: 승인된 건 옮겨 적기 · view: 읽기만
  function mode() {
    if (!PLAN || P().editable(PLAN.status)) return "edit";
    if (PLAN.status === "approved" && MOVE.open) return "move";
    return "view";
  }

  function fromPlan() {
    const d = P().normalize(PLAN || {});
    // 첫 신청이면 팀 이름을 법인명 자리에 미리 둔다 — 고칠 수 있다
    if (!PLAN && TEAM && TEAM.name && !d.org.corp) d.org.corp = "";
    return { org: d.org, pact: d.pact, applicant: d.applicant, appliedOn: d.appliedOn || todayKST(), official: d.official };
  }

  function setDirty(on) {
    dirty = !!on;
    document.querySelectorAll("[data-offsave]").forEach((b) => (b.disabled = !dirty));
    const st = $("#offState");
    if (st) {
      st.textContent = dirty ? "저장하지 않은 변경이 있습니다" : "";
      st.className = dirty ? "mc-state warn" : "mc-state";
    }
  }

  // ==================== 그리기 ====================
  function field(path, label, v, opts) {
    const o = opts || {};
    const dis = o.disabled ? " disabled" : "";
    const input = o.area
      ? `<textarea data-off="${path}" rows="${o.rows || 2}" placeholder="${esc(o.ph || "")}"${dis}>${esc(v)}</textarea>`
      : `<input type="${o.type || "text"}" data-off="${path}" value="${esc(v)}" placeholder="${esc(o.ph || "")}"
           ${o.mode ? `inputmode="${o.mode}"` : ""}${o.min ? ` min="${o.min}"` : ""}${o.max ? ` max="${o.max}"` : ""}${dis} />`;
    return `<label class="ol-f${o.wide ? " wide" : ""}"><span>${label}${o.req ? ' <i class="ol-req">*</i>' : ""}</span>${input}
      ${o.after || ""}</label>`;
  }

  function orgHtml(lock) {
    const f = F;
    const amt = f.pact.amount ? Number(f.pact.amount).toLocaleString("ko-KR") : "";
    return `<div class="ol-info">
      <label class="ol-f"><span>팀 명</span><input type="text" value="${esc((TEAM && TEAM.name) || "")}" disabled /></label>
      ${field("org.corp", "법인명", f.org.corp, { req: true, ph: "주식회사 ○○○", disabled: lock })}
      ${field("org.bizNo", "사업자등록번호", f.org.bizNo, { req: true, ph: "000-00-00000", disabled: lock })}
      ${field("org.ceo", "대표자명", f.org.ceo, { req: true, ph: "홍길동", disabled: lock })}
      ${field("org.parentLoc", "모회사 소재지 (해당 시)", f.org.parentLoc, { ph: "미국 / 샌프란시스코", disabled: lock, wide: true })}
      ${field("org.subLoc", "자회사 · 지사 소재지 (해당 시)", f.org.subLoc, { area: true, ph: "신규 설립 법인 외 자회사 · 지사를 모두 적어주세요", disabled: lock, wide: true })}
      ${field("pact.amount", "협약금액 (원)", amt, {
        req: true, ph: "270,000,000", mode: "numeric", disabled: lock,
        after: `<small class="off-amt" id="offAmtKo">${esc(f.pact.amount ? P().amountText(f.pact.amount) : "정부지원금 총액이 아닌 협약금액 총액을 적어주세요")}</small>`,
      })}
      <label class="ol-f"><span>협약기간</span>
        <input type="text" value="${esc(`${f.pact.from} ～ ${f.pact.to}`)}" disabled /></label>
    </div>`;
  }

  // 승인사항 · 통보사항을 한 화면에 함께 펼친다 — 탭을 오가며 지워질 일 없이 둘 다 골라
  // 한 신청서(→ 공문 한 건)에 담는다 (2026-11-19 사무국 요청). 신청 구분은 고른 것으로 정해진다.
  function kindHtml(lock) {
    const L = LT();
    const group = (kind, items) => {
      const n = F.official.picks.filter((k) => L.byKey(k).kind === kind).length;
      const list = items.map((it) => {
        const on = F.official.picks.includes(it.key);
        return `<label class="ol-pick${on ? " on" : ""}">
          <input type="checkbox" data-offpick="${it.key}"${on ? " checked" : ""}${lock ? " disabled" : ""} />
          <span>${esc(it.label)}</span></label>`;
      }).join("");
      return `<div class="ol-group ${kind}">
        <div class="ol-group-head">
          <span class="ol-kind ${kind}">${kind === "approval" ? ic("check") : ic("send")}</span>
          <b>${L.GUIDE[kind].name}</b>${n ? `<span class="ol-group-n">${n}개 고름</span>` : ""}
        </div>
        <p class="off-rule">${ic("clock")}<span>${L.GUIDE[kind].rules.map(esc).join(" · ")}</span></p>
        <div class="ol-picks">${list}</div>
      </div>`;
    };
    return `<div class="ol-groups">${group("approval", L.APPROVAL)}${group("notice", L.NOTICE)}</div>
      <p class="ol-help">승인사항과 통보사항을 함께 고르면 한 신청서 · 한 공문 안에 승인 · 통보로 나뉘어 차례로 들어가요.</p>`;
  }

  function rowsHtml(lock) {
    const L = LT();
    if (!F.official.rows.length)
      return '<div class="ol-empty">위에서 신청사항을 고르면 한 줄씩 생겨요.</div>';
    // 공문 종이처럼 구분마다 묶고 번호를 1 부터 — 승인 · 통보를 함께 고르면 소제목을 단다
    const gs = L.groups(F.official).filter((g) => g.rows.length);
    return gs.map((g) => `${gs.length > 1 ? `<p class="ol-rows-head">${esc(L.GUIDE[g.kind].name)}</p>` : ""}${g.rows.map((r, i) => {
      const ex = L.exampleOf(r.key);
      const area = (f, label) => `<label class="ol-f off-cell"><span>${label}
          <button type="button" class="off-tip" data-tip="작성 예시&#10;${esc(ex[f])}" aria-label="${label} 작성 예시">${ic("help")}</button></span>
        <textarea data-offrow="${r.key}" data-offf="${f}" rows="4" placeholder="${esc(ex[f])}"${lock ? " disabled" : ""}>${esc(r[f])}</textarea></label>`;
      return `<div class="ol-row off-row">
        <div class="ol-row-head">
          <span class="ol-row-no">${i + 1}</span>
          <input class="ol-row-title" data-offrow="${r.key}" data-offf="title" value="${esc(r.title)}" aria-label="줄 이름"${lock ? " disabled" : ""} />
          <small>${esc(L.byKey(r.key).label)}</small>
          ${lock ? "" : `<button type="button" class="link-btn" data-offex="${r.key}">예시 그대로 넣기</button>`}
        </div>
        <div class="ol-row-grid">${area("before", "변경 전")}${area("after", "변경 후")}${area("reason", "사유")}</div>
      </div>`;
    }).join("")}`).join("");
  }

  // 기존 양식으로 적어 둔 내용 — 옮겨 적을 때 옆에서 볼 수 있게 접어 둔다
  function legacyHtml() {
    if (!PLAN) return "";
    const items = P().ITEMS.filter((i) => PLAN.items && PLAN.items[i.key] && PLAN.items[i.key].on);
    if (!items.length) return "";
    return `<details class="off-legacy"${P().isOfficial(F) ? "" : " open"}>
      <summary>${ic("file")}기존 양식에 적은 내용 ${items.length}건 보기</summary>
      ${items.map((i) => {
        const v = PLAN.items[i.key];
        const name = i.free && v.label ? v.label : i.label;
        return `<div class="off-legacy-item"><b>${esc(name)}</b>
          <dl><dt>변경 전</dt><dd>${esc(v.before) || "—"}</dd><dt>변경 후</dt><dd>${esc(v.after) || "—"}</dd><dt>사유</dt><dd>${esc(v.reason) || "—"}</dd></dl></div>`;
      }).join("")}
    </details>`;
  }

  function sec(n, title, hint, body) {
    return `<section class="ol-sec"><h3><span class="ol-sec-no">${n}</span>${title}</h3>
      ${hint ? `<p class="hint">${hint}</p>` : ""}${body}</section>`;
  }

  function cardHtml() {
    const m = mode();
    const st = PLAN ? PLAN.status : "draft";
    const lockOrg = m !== "edit";
    const lockBody = m === "view";
    const btns = m === "edit"
      ? `<button class="btn ghost sm" type="button" data-offsave disabled>저장</button>
         <button class="btn primary sm" type="button" data-offsubmit>${st === "needs_fix" ? "다시 최종 제출" : "최종 제출"}</button>`
      : m === "move" ? '<button class="btn primary sm" type="button" data-offsave disabled>저장</button>' : "";
    const moveNote = m === "move"
      ? `<div class="pc-legacy">${ic("edit")}<div><b>승인된 변경신청을 공식 양식으로 옮겨 주세요</b>
          <span>신청 구분, 신청사항, 변경 전·후와 사유만 적으면 돼요. 공문을 만들 때 이 내용을 그대로 써요.</span></div></div>`
      : PLAN && PLAN.status === "approved" && !P().isOfficial(F) && MOVE.reason
        ? `<div class="pc-legacy">${ic("alert")}<div><b>${esc(MOVE.reason)}</b><span>새로 변경할 일이 생기면 위에서 새 변경신청을 시작해주세요.</span></div></div>`
        : "";
    return `
      <div class="card-head split pc-bar">
        <div class="ch-left"><h2>사업(협약)변경신청서 <span class="me-tab-tag">공식 양식</span></h2>
          <p class="hint">승인되면 여기 적은 내용이 공문에 그대로 들어가요.</p></div>
        <div class="ch-right">
          ${PLAN ? `<span class="pc-badge ${st}">${esc(P().STATUS_KO[st] || st)}</span>` : ""}
          <button class="btn ghost sm" type="button" data-olexample>작성 예시 보기</button>
          ${btns}
        </div>
      </div>
      ${PLAN ? `<div class="pc-state">${planStatusHtml(PLAN)}</div>` : ""}
      ${moveNote}
      ${legacyHtml()}
      ${sec(1, "신청기관 정보 · 협약 현황", lockOrg && m === "move" ? "승인된 신청서의 정보예요. 여기서는 고칠 수 없어요." : "", orgHtml(lockOrg))}
      ${sec(2, "신청 구분 · 신청사항", "해당하는 변경을 모두 골라주세요. 고른 것마다 아래 표에 한 줄이 생겨요.", `<div id="offKind">${kindHtml(lockBody)}</div>`)}
      ${sec(3, "세부 신청 내용", "공문 표에 그대로 들어가요. 회색 글씨와 ? 표시는 작성 예시예요.", `<div id="offRows">${rowsHtml(lockBody)}</div>`)}
      ${sec(4, "신청인", "", `<div class="ol-info">
          ${field("applicant", "신청인 (참가팀 대표자)", F.applicant, { req: true, ph: "대표자 성명", disabled: lockOrg })}
          ${field("appliedOn", "신청일", F.appliedOn, { req: true, type: "date", min: "2025-01-01", max: todayKST(), disabled: lockOrg })}
        </div><p class="ol-help">신청일은 처음에 오늘 날짜로 들어가 있어요. 이메일 등으로 먼저 신청해 승인받았으면 그 날짜로 바꿔 주세요.</p>`)}
      <div class="bd-foot"><span class="mc-state" id="offState"></span>${btns}</div>`;
  }

  function railHtml() {
    return `${pkgGuideHtml()}<div class="rail-card">
      <h3>${ic("list")}<span>어떻게 적나요</span></h3>
      <ol class="how-list">
        <li><b>승인사항 · 통보사항</b>에서 해당하는 <b>신청사항</b>을 모두 체크합니다. 체크한 것마다 한 줄이 생겨요.</li>
        <li><b>신청 구분</b>은 고른 것으로 자동으로 정해져요. 둘 다 고르면 한 번에 신청하고, 공문에는 <b>승인</b> · <b>통보</b>로 나뉘어 적혀요.</li>
        <li>줄마다 <b>변경 전 · 변경 후 · 사유</b>를 “- 인건비 98,000,000원”처럼 한 줄에 하나씩 적습니다.</li>
        <li>사업비를 바꾸면 <b>사업계획서 · 사업비 편성내역</b>도 고친 뒤 <b>최종 제출</b>을 누릅니다.</li>
        <li>승인되면 <b>공문</b> 탭에서 이 내용이 채워진 공문에 직인을 찍어 제출합니다.</li>
      </ol>
      <p class="rail-note">회색 글씨와 <b>?</b> 표시는 작성 예시예요. 공문에 그대로 들어가니 간결하게 적어주세요.</p>
    </div>`;
  }

  function paint() {
    const card = $("#planOffCard");
    if (!card) return;
    card.innerHTML = cardHtml();
    const rail = $("#railPlanOff");
    if (rail) rail.innerHTML = railHtml();
    if (window.foldMeRails) foldMeRails();
    setDirty(dirty);
  }

  // ==================== 고치기 ====================
  function setPath(path, v) {
    const ks = path.split(".");
    let ref = F;
    for (let i = 0; i < ks.length - 1; i++) ref = ref[ks[i]];
    ref[ks[ks.length - 1]] = v;
  }

  function onInput(e) {
    const t = e.target;
    if (t.matches("[data-off]")) {
      if (t.dataset.off === "pact.amount") {
        const digits = t.value.replace(/[^\d]/g, "").slice(0, 15);
        t.value = digits ? Number(digits).toLocaleString("ko-KR") : "";
        F.pact.amount = Number(digits) || 0;
        const ko = $("#offAmtKo");
        if (ko) ko.textContent = F.pact.amount ? P().amountText(F.pact.amount) : "";
      } else setPath(t.dataset.off, t.value);
    } else if (t.matches("[data-offrow]")) {
      const r = F.official.rows.find((x) => x.key === t.dataset.offrow);
      if (r) r[t.dataset.offf] = t.value;
    } else return;
    setDirty(true);
  }

  function setPicks(keys) {
    const L = LT();
    const keep = new Map(F.official.rows.map((r) => [r.key, r]));
    F.official.picks = L.KEYS.filter((k) => keys.includes(k));
    F.official.rows = F.official.picks.map((k) => keep.get(k) || { key: k, title: L.byKey(k).title, before: "", after: "", reason: "" });
  }

  async function onChange(e) {
    const t = e.target;
    if (!t.matches("[data-offpick]")) return;
    const keys = [...document.querySelectorAll("#planOffCard [data-offpick]")].filter((x) => x.checked).map((x) => x.dataset.offpick);
    const gone = F.official.rows.find((r) => !keys.includes(r.key) && (r.before || r.after || r.reason));
    if (gone && !(await UI.confirm({
      title: "이 줄을 지울까요?",
      message: `<b>${esc(gone.title)}</b> 줄에 적은 내용이 함께 지워져요.`,
      confirmText: "지우기", danger: true,
    }))) { t.checked = true; return; }
    setPicks(keys);
    // 구분은 고른 것으로 정해진다 — 저장 · 제출 확인창이 같은 값을 보도록 바로 맞춘다
    F.official.kind = LT().normalize({ picks: F.official.picks }).kind;
    // 묶음 머리의 'N개 고름' 도 맞추려고 다시 그린다 — 누른 칸에 초점을 돌려준다
    const key = t.dataset.offpick;
    $("#offKind").innerHTML = kindHtml(false);
    const again = document.querySelector(`#planOffCard [data-offpick="${key}"]`);
    if (again) again.focus();
    $("#offRows").innerHTML = rowsHtml(mode() === "view");
    setDirty(true);
  }

  function onClick(e) {
    const t = e.target;
    const ex = t.closest("[data-offex]");
    if (ex) {
      const r = F.official.rows.find((x) => x.key === ex.dataset.offex);
      if (!r) return;
      const filled = r.before || r.after || r.reason;
      const go = () => {
        Object.assign(r, LT().exampleOf(r.key));
        $("#offRows").innerHTML = rowsHtml(false);
        setDirty(true);
      };
      if (!filled) return go();
      return UI.confirm({ title: "예시로 덮어쓸까요?", message: "이 줄에 적은 내용이 예시 문구로 바뀌어요.", confirmText: "덮어쓰기" })
        .then((ok) => ok && go());
    }
    if (t.closest("[data-offsave]")) return save();
    if (t.closest("[data-offsubmit]")) return submit();
  }

  // ==================== 서버 ====================
  async function api(method, body, path) {
    const r = await fetch(`/api/t/${encodeURIComponent(TOKEN)}/plan-change${path || ""}`, {
      method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const err = new Error(d.error || "처리하지 못했습니다.");
      err.limit = !!d.limit;
      err.exempt = !!d.exempt;
      err.sameAsOfficial = !!d.sameAsOfficial; // #89 확인 팝업용
      err.sameDocs = d.sameDocs || [];
      throw err;
    }
    return d;
  }

  function take(d) {
    applyPlan(d);
    // 기존 양식 탭은 다음에 열 때 새로 그린다 (같은 신청서를 본다)
    planLoaded = false;
    MOVE = d.officialMove || { open: false };
    F = fromPlan();
  }

  async function open() {
    const card = $("#planOffCard");
    if (!card || !P() || !LT()) return;
    if (dirty && F) return paint(); // 다른 탭에 다녀와도 고치던 내용은 그대로
    try {
      const d = await api("GET");
      if (!d.ready) {
        card.innerHTML = '<div class="empty">사업(협약)변경신청 테이블이 아직 없습니다. KTP운영사무국에 알려주세요.</div>';
        return;
      }
      take(d);
      dirty = false;
      paint();
      if (PLAN && PLAN.unseen && window.markPlanSeen) markPlanSeen();
    } catch (e) {
      card.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
    }
  }

  // 신청일이 비었거나 범위(2025-01-01 ~ 오늘)를 벗어나면 저장하지 않는다 — 연도를 6자리로 잘못 친 경우 등
  function dateBad() {
    const el = document.querySelector('#planOffCard [data-off="appliedOn"]');
    return !!(el && !el.disabled && (!el.value || !el.checkValidity()));
  }

  async function save(quiet) {
    const m = mode();
    if (m === "view") return true;
    if (m !== "move" && dateBad()) { toast("신청일는 2025년 1월 1일부터 오늘까지 고를 수 있어요.", "bad"); return false; }
    const st = $("#offState");
    if (st) { st.textContent = "저장 중…"; st.className = "mc-state"; }
    try {
      const body = m === "move" ? { official: F.official } : { ...F };
      const d = await api("PUT", body, "/official");
      take(d);
      setPkg(d);
      dirty = false;
      paint();
      const s2 = $("#offState");
      if (s2) { s2.textContent = "저장됨"; s2.className = "mc-state ok"; }
      if (!quiet) toast("사업(협약)변경신청서를 저장했습니다", "good");
      return true;
    } catch (e) {
      if (st) { st.textContent = e.message; st.className = "mc-state warn"; }
      toast(e.message || "저장하지 못했습니다", "bad");
      return false;
    }
  }

  async function submit() {
    if (mode() !== "edit") return;
    // 세 문서를 모두 고쳐야 낸다 — 안 고친 문서가 있으면 team.js 가 그 탭으로 데려간다
    if (typeof window.pkgDraftsReady === "function" && !window.pkgDraftsReady()) return;
    const bad = P().submitError({ ...F, items: {} });
    if (bad) {
      const st = $("#offState");
      if (st) { st.textContent = bad; st.className = "mc-state warn"; }
      return toast(bad, "bad");
    }
    const ok = await UI.confirm({
      title: "최종 제출할까요?",
      message: `<b>신청 구분:</b> ${esc(LT().kindText(LT().kinds(F.official)))}<br />` +
        `<b>신청 내용:</b> ${esc(F.official.rows.map((r) => r.title).join(" · "))}<br /><br />` +
        "저장해 둔 <b>사업계획서 · 사업비 편성내역</b> 변경도 이 신청서와 함께 사무국에 갑니다.<br />" +
        "검토가 끝날 때까지는 세 문서 모두 고칠 수 없습니다.",
      confirmText: "제출",
      icon: ic("send"),
    });
    if (!ok) return;
    if (!(await save(true))) return;
    const send = async (acks) => {
      acks = acks || {};
      try {
        const d = await api("POST", { useSaved: true, ...acks }, "/submit");
        take(d);
        setPkg(d);
        if (typeof planLoaded !== "undefined") planLoaded = false;
        paint();
        toast("신청서를 제출했습니다. 사무국 검토를 기다려주세요.", "good");
      } catch (e) {
        if (e.limit && !acks.limitAck) return showLimitBlock(e, () => send({ ...acks, limitAck: true }));
        if (e.sameAsOfficial && !acks.sameAck && typeof window.showSameBlock === "function")
          return window.showSameBlock(e, () => send({ ...acks, sameAck: true }));
        toast(e.message || "제출하지 못했습니다", "bad");
      }
    };
    return send();
  }

  function boot() {
    const card = $("#planOffCard");
    if (!card) return;
    card.addEventListener("input", onInput);
    card.addEventListener("change", onChange);
    card.addEventListener("click", onClick);
    // 작성 예시 창은 공문 화면의 것을 같이 쓴다
    card.addEventListener("click", (e) => {
      const b = e.target.closest("[data-olexample]");
      if (b && window.TeamLetter && TeamLetter.example) TeamLetter.example(b);
    });
    window.addEventListener("beforeunload", (e) => {
      if (dirty) { e.preventDefault(); e.returnValue = ""; }
    });
  }
  boot();

  window.TeamPlanOfficial = { open, save, submit, dirty: () => dirty };
})();
