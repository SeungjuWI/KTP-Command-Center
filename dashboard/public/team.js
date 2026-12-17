"use strict";

const $ = (s, el = document) => el.querySelector(s);
const won = (n) => Number(n).toLocaleString("ko-KR") + "원";
// 숫자만 보면 0의 개수를 세게 되어 400만/4000만을 헷갈리기 쉬워 한글을 병기한다.
const wonFull = (n) => (window.WonText ? WonText.wonFull(n) : won(n));

// 응답이 JSON 이 아닐 수 있다. 특히 파일이 크면 서버리스 플랫폼이 함수 앞에서
// 413(Request Entity Too Large)을 평문으로 돌려주는데, 그대로 r.json() 하면
// "Unexpected token 'R'" 같은 알 수 없는 오류가 팀에게 그대로 보인다.
async function safeJson(r) {
  const text = await r.text();
  try {
    return JSON.parse(text);
  } catch {
    if (r.status === 413)
      return {
        error:
          "파일이 너무 커서 서버가 받지 못했습니다.\n" +
          "PDF를 압축하거나 페이지를 나눠서 올려주세요. 계속 안 되면 KTP운영사무국에 문의해주세요.",
        tooLarge: true,
      };
    if (r.status === 504 || r.status === 502)
      return {
        error:
          "서버 응답이 지연돼 업로드가 중단됐습니다. 잠시 후 다시 시도해주세요.",
      };
    return { error: `요청을 처리하지 못했습니다. (오류 ${r.status})` };
  }
}
const koWon = (n) => (window.WonText ? WonText.koWon(n) : "");
const TOKEN = decodeURIComponent(location.pathname.split("/t/")[1] || "");
// HTML 이스케이프 — 사용자 입력/파일명을 innerHTML에 넣기 전 통과 (XSS 방지)
const ESC_MAP = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const esc = (s) =>
  String(s == null ? "" : s).replace(/[&<>"']/g, (m) => ESC_MAP[m]);

// 안내문구 서식(링크/강조/밑줄/기울임)은 ui.js의 window.renderNote 를 공유한다.
let TEAM = null,
  CATS = [],
  ANNOUNCE = null,
  GUIDEBOOK = "", // 가이드북 링크 (GUIDEBOOK_URL 환경변수, 없으면 버튼을 숨김)
  QNA_ON = false, // 질의응답 게시판 오픈 여부 (꺼져 있으면 "준비중" 안내만)
  MAX_UPLOAD_MB = 4; // 서버가 알려주는 값으로 덮어씀
let sharedVals = {}; // 공통 필드 값 { fieldKey: value }  (scope=shared)
// 대상자별 [{ values:{fieldKey:value}, file:File|null, docs:{ 체크리스트줄id: File } }]
// 체크리스트가 있는 항목은 docs 에 자료별 PDF 를 모았다가, 제출할 때 합쳐 file 로 만든다.
let cards = [];
let docChecked = {}; // 필수 증빙 체크리스트에서 체크한 줄 { "0.1": true }

// ---- 필드 헬퍼 ----
const sharedFields = (c) =>
  (c.fields || []).filter((f) => f.scope === "shared");
const entryFields = (c) => (c.fields || []).filter((f) => f.scope !== "shared");
const fileFieldOf = (c) =>
  entryFields(c).find((f) => f.type === "file") || null;
// 여러 달 선택이 켜진 공통 월 필드 (체류비·오피스처럼 몰아서 낼 때)
const multiMonthField = (c) =>
  sharedFields(c).find(
    (f) => f.type === "month" && f.config && f.config.multi,
  ) || null;
// 고른 달 목록. 여러 달 모드가 아니면 [null] 하나 — 아래 로직을 한 갈래로 유지한다.
function pickedMonths(c) {
  const f = multiMonthField(c);
  if (!f) return [null];
  const raw = sharedVals[f.key];
  const list = String(raw || "")
    .split(",")
    .filter(Boolean);
  return list.length ? list : [];
}
const fmtMonthKo = (m) => {
  if (!m) return "";
  const [y, mm] = String(m).split("-");
  return `${y}년 ${Number(mm)}월`;
};
const amountFieldOf = (c) =>
  (c.fields || []).find((f) => f.role === "amount") ||
  (c.fields || []).find((f) => f.type === "number") ||
  null;
function totalAmount(c) {
  const f = amountFieldOf(c);
  if (!f) return 0;
  if (f.scope === "shared") return Number(sharedVals[f.key]) || 0;
  return cards.reduce((a, k) => a + (Number(k.values[f.key]) || 0), 0);
}

// ---- 인당 한도 (lib/categories.js 의 capForEntry / teamCap 과 같은 규칙) ----
const truthy = (v) =>
  v === true || v === 1 || v === "1" || v === "true" || v === "on";

// 조건 비교용 정규화 — 체크박스/드롭다운을 같은 잣대로
const norm = (v) =>
  v === true ? "1" : v === false || v == null ? "" : String(v);

// 조건 이름 (예: "왕복", "왕복 아님", "다구간")
function ruleLabel(c, r) {
  const f = (c.fields || []).find((x) => x.key === r.field);
  if (!f) return norm(r.value) || "조건";
  if (f.type === "checkbox")
    return norm(r.value) === "1" ? f.label : f.offLabel || `${f.label} 아니오`;
  return norm(r.value) || f.label;
}

// 입력 1건(1명)에 허용되는 금액 상한 + "왜 그 상한인지".
// perPersonRules 를 위에서부터 훑어 먼저 맞는 조건 하나가 적용된다.
// 여러 개 선택은 고른 것 중 하나라도 맞으면 걸린 것으로 본다 (lib/categories.js matches 와 동일)
function ruleMatches(c, values, r) {
  const f = (c.fields || []).find((x) => x.key === r.field);
  const v = values && values[r.field];
  if (f && f.type === "checkboxes")
    return splitMulti(v).includes(norm(r.value));
  return norm(v) === norm(r.value);
}

function capExplain(c, values) {
  const cfg = c.amountConfig || {};
  const rules = Array.isArray(cfg.perPersonRules) ? cfg.perPersonRules : [];
  for (const r of rules) {
    if (!r || !r.field || r.limit == null) continue;
    if (ruleMatches(c, values, r))
      return { cap: Number(r.limit), why: ruleLabel(c, r) };
  }
  // 구버전 설정 호환 (체크박스 토글 1개)
  if (
    cfg.perPersonLimit &&
    cfg.perPersonToggleKey &&
    cfg.perPersonLimitOff != null
  ) {
    const on = truthy(values && values[cfg.perPersonToggleKey]);
    const tf = (c.fields || []).find((x) => x.key === cfg.perPersonToggleKey);
    return {
      cap: on ? Number(cfg.perPersonLimit) : Number(cfg.perPersonLimitOff),
      why: on
        ? (tf && tf.label) || "체크됨"
        : cfg.perPersonLimitOffLabel || "미체크",
    };
  }
  return {
    cap: cfg.perPersonLimit ? Number(cfg.perPersonLimit) : null,
    why: rules.length ? "기본" : null,
  };
}
const capForEntry = (c, values) => capExplain(c, values).cap;
function hasPerPerson(c) {
  const cfg = c.amountConfig || {};
  const rules = Array.isArray(cfg.perPersonRules) ? cfg.perPersonRules : [];
  return (
    !!cfg.perPersonLimit || rules.some((r) => r && r.field && r.limit != null)
  );
}
// 팀 상한 = 인당 상한의 합 (절대 상한 limit 이 있으면 둘 중 낮은 쪽).
// 여러 달을 한 번에 낼 때는 달마다 따로 본다 — 6월+7월을 합쳐 한도를 넘겼다고
// 막으면 안 된다. group 을 주면 그 달의 카드만 계산한다.
function teamCap(c, group) {
  const hard = c.limit || null;
  const list = group == null ? cards : cards.filter((k) => k.month === group);
  if (!hasPerPerson(c)) return hard;
  const caps = list.map((k) => capForEntry(c, k.values));
  if (!caps.length || caps.some((x) => x == null)) return hard;
  const sum = caps.reduce((a, b) => a + b, 0);
  return hard != null ? Math.min(sum, hard) : sum;
}
// 팀 한도를 넘긴 달 목록 → [{ month, total, cap }]
// 여러 달 모드가 아니면 month 가 null 인 한 덩어리.
function teamOvers(c) {
  const out = [];
  for (const [m, total] of amountByMonth(c)) {
    const cap = teamCap(c, m);
    if (cap != null && total > cap) out.push({ month: m, total, cap });
  }
  return out;
}

// 달별 합계 (여러 달 모드가 아니면 전체 합계 하나)
function amountByMonth(c) {
  const f = amountFieldOf(c);
  const out = new Map();
  if (!f) return out;
  cards.forEach((k) => {
    const key = k.month || null;
    out.set(key, (out.get(key) || 0) + (Number(k.values[f.key]) || 0));
  });
  return out;
}

function toast(msg, kind = "") {
  const t = $("#toast");
  t.textContent = msg;
  t.className = "toast show " + kind;
  setTimeout(() => (t.className = "toast"), 2600);
}
const cat = () => CATS.find((c) => c.id === $("#fCategory").value);

let PROGRESS = []; // 제출 현황 status 배열
// 자동완성 후보 — { 필드키: [값, ...] }
// 대상자 이름은 서버가 준 제출 이력에서, 나머지 텍스트는 이 기기에 쌓인 입력에서 모은다.
// ("김" 만 쳐도 지난번 "김서연" 이 뜨게 하는 용도)
let SUGGEST = {};
const SUGGEST_KEY = `ktp_suggest:${TOKEN}`;
const SUGGEST_MAX = 20;

function loadSuggest() {
  try {
    SUGGEST = JSON.parse(localStorage.getItem(SUGGEST_KEY) || "{}") || {};
  } catch {
    SUGGEST = {};
  }
}
function rememberSuggest(c) {
  // 제출에 성공한 값만 기억한다 (오타가 후보로 굳지 않게)
  const keys = (c.fields || [])
    .filter((f) => f.type === "text")
    .map((f) => f.key);
  cards.forEach((k) => {
    keys.forEach((key) => {
      const v = String(k.values[key] || "").trim();
      if (!v) return;
      const list = (SUGGEST[key] || []).filter((x) => x !== v);
      list.unshift(v);
      SUGGEST[key] = list.slice(0, SUGGEST_MAX);
    });
  });
  try {
    localStorage.setItem(SUGGEST_KEY, JSON.stringify(SUGGEST));
  } catch {}
}
// 제출 이력의 대상자 이름을 후보에 합친다 (기기를 바꿔도 이름은 뜨도록)
function mergeServerNames(c, subs) {
  const pk = ((c.fields || []).find((f) => f.role === "person") || {}).key;
  if (!pk) return;
  const names = [
    ...new Set(
      (subs || []).map((s) => (s.person_name || "").trim()).filter(Boolean),
    ),
  ];
  if (!names.length) return;
  const list = [...names, ...(SUGGEST[pk] || [])];
  SUGGEST[pk] = [...new Set(list)].slice(0, SUGGEST_MAX);
}
// 인라인 자동완성 — "홍" 까지 치면 뒤에 "길동" 이 선택된 채로 붙는다.
// Tab/Enter 로 넘어가면 그대로 확정되고, 계속 치면 선택 부분이 대체된다.
// (datalist 만으로는 마우스 클릭·↓Enter 로만 채워지고 Tab 에서는 안 채워진다)
function bindInlineComplete(el, key) {
  const pool = () => SUGGEST[key] || [];
  let composing = false; // 한글 조합 중에는 값을 건드리면 IME 가 깨진다
  let erasing = false; // 지우는 중에 다시 채워 넣으면 지울 수가 없다

  const tryComplete = () => {
    if (composing || erasing || !pool().length) return;
    const v = el.value;
    // 커서가 끝에 있을 때만 (중간을 고치는 중이면 방해가 된다)
    if (!v || el.selectionStart !== v.length) return;
    const hit = pool().find((x) => x !== v && x.startsWith(v));
    if (!hit) return;
    el.value = hit;
    el.setSelectionRange(v.length, hit.length);
  };

  el.addEventListener("compositionstart", () => (composing = true));
  el.addEventListener("compositionend", () => {
    composing = false;
    tryComplete();
    // 조합이 끝난 뒤 채운 값도 폼에 반영되어야 한다
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
  el.addEventListener("keydown", (e) => {
    erasing = e.key === "Backspace" || e.key === "Delete";
  });
  el.addEventListener("input", () => {
    if (!composing) tryComplete();
  });
}

function datalistHtml(c) {
  return (c.fields || [])
    .filter((f) => f.type === "text" && (SUGGEST[f.key] || []).length)
    .map(
      (f) =>
        `<datalist id="dl-${esc(f.key)}">${SUGGEST[f.key]
          .map((v) => `<option value="${esc(v)}"></option>`)
          .join("")}</datalist>`,
    )
    .join("");
}
let restoring = false; // 임시저장 복구 중엔 저장 스킵(빈 값으로 덮어쓰기 방지)

// ===== 마감 D-day =====
const todayKST = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(
    new Date(),
  );
function daysUntil(until) {
  if (!until) return null;
  const a = new Date(todayKST() + "T00:00:00Z");
  const b = new Date(until + "T00:00:00Z");
  return Math.round((b - a) / 86400000);
}
function ddayBadge(c) {
  // 마감이 지났어도 이 팀에게 열린 항목 — 왜 열려 있는지 알려준다 (서버 categories.accessFor)
  if (c.access === "fix") return '<span class="dday fix">보완 제출</span>';
  if (c.access === "opened") return '<span class="dday">사무국이 열어 둠</span>';
  const d = daysUntil(c.openUntil);
  if (d == null || d < 0) return "";
  if (d === 0) return '<span class="dday urgent">오늘 마감</span>';
  return `<span class="dday${d <= 3 ? " urgent" : ""}">D-${d}</span>`;
}
function ddayPlain(c) {
  if (c.access === "fix") return " · 보완 제출";
  const d = daysUntil(c.openUntil);
  if (d == null || d < 0) return "";
  return d === 0 ? " · 오늘 마감" : ` · 마감 D-${d}`;
}

// ===== 임시저장 (localStorage · 텍스트 입력만, 파일 제외) =====
const draftKey = () => {
  const c = cat();
  return c ? `ktp_draft:${TOKEN}:${c.id}` : null;
};
function hasFormContent() {
  const anyShared = Object.values(sharedVals).some(
    (v) => v != null && v !== "",
  );
  const anyCard = cards.some((k) =>
    Object.values(k.values).some((v) => v != null && v !== ""),
  );
  // 체크리스트만 눌러둔 상태도 "적다 만 것" 이다 — 다시 와도 체크가 남아 있어야
  // 서류를 처음부터 다시 훑지 않는다
  const anyCheck = Object.values(docChecked).some(Boolean);
  return anyShared || anyCard || anyCheck;
}
function saveDraft() {
  if (restoring) return;
  const c = cat();
  const key = draftKey();
  if (!c || !key) return;
  if (!hasFormContent()) {
    localStorage.removeItem(key);
    updateDraftBar(null);
    return;
  }
  const data = {
    shared: sharedVals,
    docChecked,
    count: c.repeatEnabled ? Number($("#fCount").value) || 1 : 1,
    // 달 × 순번을 같이 저장해야 복구할 때 어느 카드의 값인지 맞출 수 있다
    entries: cards.map((k) => ({
      month: k.month,
      slot: k.slot,
      values: k.values,
    })),
    savedAt: Date.now(),
  };
  try {
    localStorage.setItem(key, JSON.stringify(data));
    updateDraftBar(data.savedAt);
  } catch {}
}
function loadDraft() {
  const key = draftKey();
  if (!key) return null;
  try {
    return JSON.parse(localStorage.getItem(key) || "null");
  } catch {
    return null;
  }
}
function updateDraftBar(savedAt) {
  const bar = $("#draftBar");
  if (!bar) return;
  if (!savedAt) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    bar.dataset.on = "";
    return;
  }
  const t = new Date(savedAt).toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (bar.dataset.on === "1") {
    const ts = bar.querySelector(".draft-time");
    if (ts) ts.textContent = t;
    return;
  }
  bar.dataset.on = "1";
  bar.innerHTML = `${window.ICONS ? ICONS.check : "✓"}<span>작성 내용이 이 기기에 임시저장돼요 · <span class="draft-time">${t}</span> <em>(첨부파일은 다시 선택해야 해요)</em></span><button type="button" class="draft-clear">지우기</button>`;
  bar.classList.remove("hidden");
  const btn = bar.querySelector(".draft-clear");
  if (btn)
    btn.addEventListener("click", () => {
      const k = draftKey();
      if (k) localStorage.removeItem(k);
      syncCategory();
    });
}

// ===== 제출 진행률 → 우측 레일 =====
// pending 이 있으면 이미 보낸 요청을 쓴다 (init 이 첫 화면용으로 미리 띄워둔 것)
async function loadProgress(pending) {
  try {
    const r = pending
      ? await pending
      : await fetch(`/api/t/${encodeURIComponent(TOKEN)}/submissions`);
    if (!r || !r.ok) throw new Error("이력을 불러오지 못했습니다.");
    const d = await safeJson(r);
    PROGRESS = (d.status || []).filter((s) => s.submitted || s.open);
    CATS.forEach((c) => mergeServerNames(c, d.submissions));
    setMySubs(d.submissions); // 반복 서류 자동 불러오기의 원본
    if (cards.length) refreshAll();
  } catch {
    /* 레일은 공지·일정만이라도 그린다 */
  }
  renderRails();
}

// 우측 레일 — 운영 공지 · 비용 정산 일정 · 우리 팀 제출 현황
// 증빙 제출 / 내 제출 현황 두 화면이 같은 내용을 쓴다.
function railHtml() {
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  const parts = [];

  const lines = (ANNOUNCE || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (lines.length)
    parts.push(`<div class="rail-card">
      <h3>${ic("megaphone")}<span>운영 공지</span></h3>
      <div class="rail-notice"><b>${esc(lines[0])}</b>${
        lines.length > 1 ? `<p>${lines.slice(1).map(esc).join("<br>")}</p>` : ""
      }</div>
    </div>`);

  parts.push(`<div class="rail-card rail-blue">
    <h3>${ic("calendar")}<span>비용 정산 일정</span></h3>
    <div class="sched-cols">
      <div><span>제출 일정</span><b>매월 1·3주차</b></div>
      <div><span>지급 일시</span><b>매월 2·4주차</b></div>
    </div>
    <div class="sched-notes">
      <p>제출 마감은 KTP운영사무국 검토·승인 완료 기준이며, 보완 필요 시 다음 일정으로 이월됩니다.</p>
      <p>지급 요일은 KTP운영사무국 정산 일정상 변동될 수 있습니다.</p>
    </div>
  </div>`);

  if (PROGRESS.length) {
    const done = PROGRESS.filter((s) => s.submitted).length;
    const pct = Math.round((done / PROGRESS.length) * 100);
    parts.push(`<div class="rail-card">
      <h3>${ic("checkCircle")}<span>우리 팀 제출 현황</span></h3>
      <ul class="tp-list">${PROGRESS.map(
        (s) =>
          `<li class="${s.submitted ? "on" : ""}"><span>${esc(s.label)}</span><i>${s.submitted ? ic("checkFill") : ""}</i></li>`,
      ).join("")}</ul>
      <div class="tp-foot"><span>전체 진행률</span><b>${done}/${PROGRESS.length}</b></div>
      <div class="pg-track"><div class="pg-fill" style="width:${pct}%"></div></div>
      ${GUIDEBOOK ? `<a class="btn ghost block tp-guide" href="${esc(GUIDEBOOK)}" target="_blank" rel="noopener noreferrer">가이드북 보러 가기</a>` : ""}
    </div>`);
  }

  // 제출 절차와 "버튼이 회색인 이유" — 눈에 띄지 않게 회색으로 깔아둔다.
  // 제출 전 확인 상자가 그때그때 알려주긴 하지만, 시작하기 전에 흐름을 알 수 있게.
  parts.push(`<div class="rail-card rail-quiet">
    <h3>${ic("list")}<span>제출은 이렇게 진행돼요</span></h3>
    <ol class="how-list">
      <li>제출항목을 고릅니다.</li>
      <li>대상자 수를 정하고 <b>*</b> 표시된 칸을 모두 채웁니다.</li>
      <li>필수 증빙자료를 <b>자료마다 PDF로</b> 올립니다. 제출하면 하나의 PDF로 합쳐져요.</li>
      <li><b>제출 확인</b>으로 내용을 다시 보고 제출합니다.</li>
    </ol>
    <div class="how-why">
      <b>제출 확인 버튼이 회색이라면</b>
      <p>· <b>*</b> 표시된 칸이 아직 비어 있어요<br>
         · 금액이 한도를 넘었어요<br>
         · 아직 안 올린 증빙자료가 있어요</p>
      <p class="how-why-foot">무엇이 남았는지는 <b>버튼 바로 위 상자</b>에 나옵니다.</p>
    </div>
  </div>`);
  return parts.join("");
}

function renderRails() {
  const html = railHtml();
  ["#railSubmit", "#railStatus"].forEach((sel) => {
    const el = $(sel);
    if (el) el.innerHTML = html;
  });
  // 마이페이지는 제출과 관계없는 화면이라 레일 내용도 따로 간다.
  // 안쪽 탭(명단 / 사업비 계획서)마다 볼 것이 달라 레일도 각각 둔다.
  const me = $("#railMe");
  if (me) me.innerHTML = meRailHtml();
  const bd = $("#railBudget");
  if (bd && window.BudgetSheet) bd.innerHTML = budgetRailHtml();
  const pc = $("#railPlan");
  if (pc && window.PlanChange) pc.innerHTML = planRailHtml();
  const dc = $("#railDoc");
  if (dc && window.PlanDoc) dc.innerHTML = docRailHtml();
  foldMeRails();
}

// ---- 마이페이지 오른쪽 안내 접기 ----
// 표 · 서식을 적는 칸이 넓어야 할 때 안내를 오른쪽 끝 좁은 띠로 접는다. 고른 상태는 이 브라우저에 남긴다.
const RAIL_FOLD_KEY = "ktp.meRailFold";
let railFoldMem = false; // 저장소를 못 쓰는 브라우저(사생활 보호 창 등)에서도 접히게
function railFolded() {
  try {
    const v = localStorage.getItem(RAIL_FOLD_KEY);
    return v == null ? railFoldMem : v === "1";
  } catch { return railFoldMem; }
}
function foldMeRails() {
  const on = railFolded();
  document.body.classList.toggle("me-rail-fold", on);
  document.querySelectorAll("#panel-me .ws-rail").forEach((rail) => {
    let b = rail.querySelector(":scope > .rail-fold");
    if (!b) {
      b = document.createElement("button");
      b.type = "button";
      b.className = "rail-fold";
      b.dataset.railfold = "";
      rail.prepend(b);
    }
    b.setAttribute("aria-expanded", on ? "false" : "true");
    // 접힌 띠에는 글자를 세로로 세우지 않고 ? 아이콘만 둔다 (이름은 말풍선 · 스크린리더로)
    if (on) { b.setAttribute("aria-label", "안내 펼치기"); b.dataset.tip = "안내 펼치기"; }
    else { b.removeAttribute("aria-label"); delete b.dataset.tip; }
    b.innerHTML = on
      ? `${window.ICONS ? ICONS.help || "" : ""}<span class="rail-fold-text">안내 펼치기</span>`
      : `<span>안내 접기</span><span aria-hidden="true">›</span>`;
  });
}
window.foldMeRails = foldMeRails;
document.addEventListener("click", (e) => {
  if (!e.target.closest("[data-railfold]")) return;
  railFoldMem = !railFolded();
  try { localStorage.setItem(RAIL_FOLD_KEY, railFoldMem ? "1" : "0"); } catch {}
  foldMeRails();
});

async function init() {
  // 두 요청은 서로를 기다릴 이유가 없다. 차례로 보내면 왕복 두 번이
  // 그대로 첫 화면 지연이 된다. 같이 띄우고 각각 도착한 순서로 쓴다.
  const subsReq = fetch(
    `/api/t/${encodeURIComponent(TOKEN)}/submissions`,
  ).catch(() => null);
  try {
    const r = await fetch("/api/t/" + encodeURIComponent(TOKEN));
    if (!r.ok) throw new Error();
    const d = await safeJson(r);
    TEAM = d.team;
    CATS = d.categories;
    ANNOUNCE = d.announcement;
    GUIDEBOOK = d.guidebookUrl || "";
    QNA_ON = !!d.qnaEnabled;
    // 사업계획 변경신청에 사무국 결정이 와 있으면 마이페이지 입구에 빨간 점을 켠다
    PLAN_ALERT = !!(d.planChange && d.planChange.unseen);
    // 공문도 같은 방식 — 사무국이 승인·보완요청을 했는데 아직 안 봤으면 공문 탭과 입구에 점
    LETTER_ALERT = !!(d.letter && d.letter.unseen);
    if (d.maxUploadMB) MAX_UPLOAD_MB = Number(d.maxUploadMB);
  } catch {
    return $("#invalid").classList.remove("hidden");
  }
  loadSuggest();
  $("#ws").classList.remove("hidden");
  paintIcons();
  if (window.ICONS) $("#doneIco").innerHTML = ICONS.check;
  $("#sideTeamName").textContent = TEAM.name;
  // 메뉴바를 접으면 팀 이름 대신 첫 글자만 남는다
  $("#sideTeamIni").textContent = (TEAM.name || "—").trim().charAt(0) || "—";
  document.title = `${TEAM.name} · K-TECH PIONEERS`;
  paintPlanDot();
  // 준비중이면 게시판을 감추고 안내 카드만 — 서버 라우트도 함께 꺼져 있다
  $("#qnaSoon").hidden = QNA_ON;
  $("#qnaBoard").hidden = !QNA_ON;
  if (!QNA_ON) {
    PAGE_META.qna = ["질의응답", "곧 열립니다. 준비가 끝나면 공지해드릴게요."];
    const nav = document.querySelector('.ws-navitem[data-t="qna"]');
    if (nav)
      nav.insertAdjacentHTML(
        "beforeend",
        '<span class="ws-soon">준비중</span>',
      );
  }
  // qna.js 가 쓰는 컨텍스트 (스크립트 로드 순서와 무관하게 읽을 수 있게 전역에 둔다).
  // 게시판이 꺼져 있어도 알림(자료실 공지)은 받아야 해서 늘 둔다 — qnaOn 으로 가른다.
  window.QNA_CTX = { token: TOKEN, team: TEAM, qnaOn: QNA_ON };
  if (!CATS.length) {
    // 현재 열린 제출 항목이 없음
    $("#submitPanel").innerHTML =
      '<div class="empty">현재 제출 가능한 항목이 없습니다. 제출 기간에 다시 확인해주세요.</div>';
    if (window.QNA) QNA.boot();
    return;
  }
  $("#fCategory").innerHTML = CATS.map(
    (c) => `<option value="${c.id}">${esc(c.label)}${ddayPlain(c)}</option>`,
  ).join("");
  // 제출 이력을 먼저 반영해 자동완성 후보를 채운 뒤 폼을 그린다.
  // (순서가 뒤바뀌면 첫 화면에는 추천이 안 붙는다)
  await loadProgress(subsReq);
  prevCatId = $("#fCategory").value;
  syncCategory();
  // 폼이 다 그려진 뒤에 짚어야 대상 칸이 제자리에 있다
  startTour("submit", true);
  // 알림 배지는 첫 화면에 필요하지 않다 — 폼이 뜬 뒤에 받아온다
  if (window.QNA) QNA.boot();
  openHashTab();
}

// #qna 처럼 주소에 화면을 적어 바로 열 수 있게 한다.
// 관리자의 "팀 화면 보기" 가 질의응답을 바로 띄우는 데 쓴다.
function openHashTab() {
  const want = (location.hash || "").replace("#", "");
  if (want && PAGE_META[want]) goTab(want);
}

// ===== 작성 중 항목 전환 경고 =====
// 텍스트는 항목별로 임시저장돼 돌아오면 복구되지만 첨부파일은 사라진다.
// 그래서 "무엇을 잃는지"를 구분해서 알려준다.
const MUTE_KEY = `ktp_catswitch_mute:${TOKEN}`;
const MUTE_DAYS = 7;
function switchWarnMuted() {
  const until = Number(localStorage.getItem(MUTE_KEY) || 0);
  return until > Date.now();
}
function muteSwitchWarn() {
  try {
    localStorage.setItem(MUTE_KEY, String(Date.now() + MUTE_DAYS * 86400000));
  } catch {}
}
const attachedFiles = () =>
  cards.reduce(
    // 자동으로 불러온 이전 제출본은 항목을 바꿔도 다시 불러오므로 잃는 게 아니다
    (a, k) =>
      a + (allDocFiles(k).filter((f) => !f._reused).length || (k.file ? 1 : 0)),
    0,
  );

let prevCatId = null; // 취소하면 되돌릴 항목
let pendingSwitch = null;

$("#fCategory").addEventListener("change", () => {
  const nFiles = attachedFiles();
  const hasText = hasFormContent();
  // 잃을 게 없거나, 1주일 보지 않기를 골랐으면 바로 전환
  if ((!nFiles && !hasText) || switchWarnMuted() || !prevCatId) {
    prevCatId = $("#fCategory").value;
    return syncCategory();
  }
  pendingSwitch = $("#fCategory").value;
  const from = CATS.find((x) => x.id === prevCatId);
  $("#switchMsg").innerHTML =
    `<b>${esc(from ? from.label : "지금 항목")}</b>을(를) 작성하는 중이에요.<br>` +
    (nFiles
      ? `항목을 바꾸면 <b>첨부한 PDF ${nFiles}개는 사라집니다.</b> (다시 선택해야 해요)<br>` +
        `입력한 글자는 임시저장돼 돌아오면 그대로 남아 있어요.`
      : `입력한 내용은 임시저장돼 돌아오면 그대로 남아 있어요.`);
  $("#switchMute").checked = false;
  $("#switchModal").classList.add("show");
});

$("#switchCancel").addEventListener("click", () => {
  $("#switchModal").classList.remove("show");
  pendingSwitch = null;
  $("#fCategory").value = prevCatId; // 고르기 전으로 되돌린다
  if (window.UI) UI.refresh($("#fCategory"));
});
$("#switchOk").addEventListener("click", () => {
  if ($("#switchMute").checked) muteSwitchWarn();
  $("#switchModal").classList.remove("show");
  if (pendingSwitch) $("#fCategory").value = pendingSwitch;
  prevCatId = $("#fCategory").value;
  pendingSwitch = null;
  syncCategory();
});

function syncCategory() {
  const c = cat();
  restoring = true;
  const noteHtml = renderNote(c.limitLabel);
  const badge = ddayBadge(c);
  $("#limitNote").innerHTML =
    `${window.catIcon ? catIcon(c.id) : ""}<b>${esc(c.label)}</b> — ${noteHtml}${badge ? " " + badge : ""}`;
  $("#limitNote").classList.add("show");

  const draft = loadDraft();

  // 필수 증빙 체크리스트 — 항목이 바뀌면 목록도 바뀌므로 체크 상태도 그 항목의 것으로 갈아끼운다
  docChecked = draft && draft.docChecked ? { ...draft.docChecked } : {};
  docErr.clear();
  renderChecklist();

  // 공통 필드 (scope=shared, 예: 대상 월)
  sharedVals = draft && draft.shared ? { ...draft.shared } : {};
  $("#sharedFields").innerHTML = sharedFields(c)
    .map((f) => fieldLabelHtml(f, "shared"))
    .join("");
  bindShared(c);
  restoreShared(c);

  // 대상자별 반복 카운트
  $("#wrapCount").classList.toggle("hidden", !c.repeatEnabled);
  if (c.repeatEnabled) {
    $("#countLabel").textContent = (c.repeatLabel || "인원") + " 수";
    const opts = [];
    for (let i = 1; i <= (c.repeatMax || 1); i++)
      opts.push(`<option value="${i}">${i}명</option>`);
    $("#fCount").innerHTML = opts.join("");
    $("#fCount").value = String(
      draft && draft.count ? Math.min(draft.count, c.repeatMax || 1) : 1,
    );
    if (window.UI) UI.refresh($("#fCount"));
  }
  buildCards();

  // 임시저장 복구 — 카드 텍스트 값 채우기 (파일은 복구 불가)
  if (draft && Array.isArray(draft.entries)) {
    draft.entries.forEach((row, i) => {
      if (!row) return;
      // 구버전 임시저장은 값 객체만 들어 있다
      const vals = row.values || row;
      const at =
        row.values && row.month !== undefined
          ? cards.findIndex((k) => k.month === row.month && k.slot === row.slot)
          : i;
      if (at >= 0 && cards[at]) cards[at].values = { ...vals };
    });
    cards.forEach((k, i) => restoreCard(c, i, k));
  }
  restoring = false;
  refreshAll(); // 복구된 값 기준으로 상태·저장 갱신
}
// 라디오/여러 개 선택의 현재 값 — 체크된 것들을 모아 문자열로
function readOptGroup(root, key, many) {
  const on = [...root.querySelectorAll(`[data-key="${key}"][data-opt]`)].filter(
    (x) => x.checked,
  );
  return many
    ? on.map((x) => x.dataset.opt).join(",")
    : on[0]
      ? on[0].dataset.opt
      : "";
}
// 저장된 값으로 라디오/여러 개 선택을 다시 체크
function writeOptGroup(root, key, value) {
  const want = splitMulti(value);
  root.querySelectorAll(`[data-key="${key}"][data-opt]`).forEach((x) => {
    x.checked = want.includes(x.dataset.opt);
  });
}

// 공통 필드 입력값 복구 (임시저장)
function restoreShared(c) {
  $("#sharedFields")
    .querySelectorAll("[data-key]")
    .forEach((el) => {
      const v = sharedVals[el.dataset.key];
      if (el.dataset.opt != null) {
        writeOptGroup($("#sharedFields"), el.dataset.key, v);
        return;
      }
      if (el.dataset.bool != null) {
        el.checked = truthy(v);
        return;
      }
      if (v == null || v === "") return;
      el.value = el.dataset.num != null ? Number(v).toLocaleString("ko-KR") : v;
      if (window.UI && (el.tagName === "SELECT" || UI.isMonthControl(el)))
        UI.refresh(el);
    });
}
$("#fCount").addEventListener("change", () => buildCards(true));

// ---- 필드 렌더링 (type: text / number / select / month / file) ----
function inputHtml(f, ref) {
  const where = ref === "shared" ? 'data-shared="1"' : `data-i="${ref}"`;
  const key = `data-key="${f.key}"`;
  if (f.type === "number")
    return `<input type="text" inputmode="numeric" ${where} ${key} data-num="1" placeholder="예: 8,500,000" />
      <span class="num-ko" data-ko="${ref}:${f.key}"></span>`;
  if (f.type === "select")
    return `<select ${where} ${key}><option value="">선택</option>${(f.options || []).map((o) => `<option value="${o}">${o}</option>`).join("")}</select>`;
  if (f.type === "month") {
    const cfg = f.config || {};
    const multi = cfg.multi
      ? ` data-multi="1"${cfg.multiMax ? ` data-multi-max="${Number(cfg.multiMax)}"` : ""}`
      : "";
    return `<input type="month" ${where} ${key}${multi}
      placeholder="${cfg.multi ? "월 선택 (여러 달 가능)" : "월 선택"}" />`;
  }
  // 지난 입력이 있으면 브라우저 자동완성 목록을 붙인다 ("김" → "김서연")
  const dl = (SUGGEST[f.key] || []).length ? ` list="dl-${f.key}"` : "";
  return `<input type="text" ${where} ${key}${dl} autocomplete="off"
    placeholder="${f.placeholder || f.label}" />`;
}
// 여러 개 선택 값은 '수하물,좌석' 처럼 콤마로 잇는다
const splitMulti = (v) =>
  String(v == null ? "" : v)
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);

function fieldLabelHtml(f, ref) {
  // 라디오 / 여러 개 선택 — 옵션을 버튼처럼 나열해 한눈에 보이게
  if (f.type === "radio" || f.type === "checkboxes") {
    const where = ref === "shared" ? 'data-shared="1"' : `data-i="${ref}"`;
    const many = f.type === "checkboxes";
    const name = `opt-${ref}-${f.key}`;
    const tag = f.required
      ? '<span class="req-mark" title="필수 항목" aria-label="필수">*</span>'
      : '<span class="opt">(선택)</span>';
    const opts = (f.options || [])
      .map(
        (o, n) => `<label class="optbtn">
          <input type="${many ? "checkbox" : "radio"}" name="${name}"
                 ${where} data-key="${f.key}" data-opt="${esc(o)}"
                 ${many ? 'data-multi-opt="1"' : 'data-radio="1"'}
                 id="${name}-${n}" />
          <span>${esc(o)}</span></label>`,
      )
      .join("");
    return `<div class="fld-optgroup" role="${many ? "group" : "radiogroup"}"
      aria-label="${esc(f.label)}">
      <span class="fld-head">${esc(f.label)}${tag}${
        many ? '<em class="opt-hint">여러 개 고를 수 있어요</em>' : ""
      }</span>
      <div class="optbtns">${opts || '<span class="hint">고를 수 있는 값이 없습니다.</span>'}</div>
    </div>`;
  }
  if (f.type === "checkbox") {
    const where = ref === "shared" ? 'data-shared="1"' : `data-i="${ref}"`;
    // 체크박스는 라벨을 위에 따로 두지 않고 한 줄로 — 그리드 전체 폭을 쓴다
    return `<label class="chk pc-chk"><input type="checkbox" ${where} data-key="${f.key}" data-bool="1" />
      <span>${f.label}${f.required ? '<span class="req-mark" title="필수 항목" aria-label="필수">*</span>' : ""}</span></label>`;
  }
  if (f.type === "file") {
    // 파일 입력은 감춰 두고 라벨을 눌러 여는 구조라, 그대로 두면 키보드로는
    // 첨부할 수 없다. role/tabindex 를 줘서 Tab → Enter 로도 열리게 한다.
    return `<label class="pc-file-label"><span class="fld-head">${f.label}${f.required ? '<span class="req-mark" title="필수 항목" aria-label="필수">*</span>' : ""}</span>
      <span class="file-btn" id="fb-${ref}" role="button" tabindex="0"
            aria-label="${esc(f.label)} 파일 선택">파일 선택</span>
      <input type="file" accept="application/pdf" class="pc-file" data-i="${ref}" hidden />
      <span class="file-err" id="fe-${ref}" role="alert"></span>
    </label>`;
  }
  const tag = f.required
    ? '<span class="req-mark" title="필수 항목" aria-label="필수">*</span>'
    : '<span class="opt">(선택)</span>';
  return `<label><span class="fld-head">${f.label}${tag}</span>${inputHtml(f, ref)}</label>`;
}

// ---- 필수 제출 증빙자료 체크리스트 ----
// 한 항목에 여러 장을 한 번에 내야 하는데 빠뜨린 채 올리고, 사무국이 메일로 다시
// 요청하는 일이 반복됐다. 그래서 무엇이 들어가야 하는지를 제출 버튼 바로 위에 세우고
// 전부 확인하기 전에는 버튼이 켜지지 않게 한다. (목록은 항목 설정에서 사무국이 고친다)
const checklistOf = (c) => (c && Array.isArray(c.checklist) ? c.checklist : []);
const checklistItems = (c) => checklistOf(c).flatMap((g) => g.items);
// 선택 자료(매출전표·카드전표처럼 둘 중 하나만 있을 수도 있는 자료)는 빠져도 제출된다
const isRequired = (it) => it.required !== false;
const requiredItems = (c) => checklistItems(c).filter(isRequired);
const checkedCount = (c) =>
  requiredItems(c).filter((it) => docChecked[it.id]).length;
// 파일을 받는 항목에 체크리스트가 있으면 자료마다 PDF 를 따로 올린다 (docMode).
// 체크는 사람이 누르는 게 아니라 그 자료의 PDF 가 올라가면 켜진다. 제출할 때 한 파일로 합친다.
const docMode = (c) => !!fileFieldOf(c) && checklistItems(c).length > 0;
// 한 자료에 PDF 여러 개를 올릴 수 있어 자료마다 배열로 든다 (예전 임시값이 File 하나여도 읽는다)
const docFiles = (k, id) => {
  const v = k && k.docs && k.docs[id];
  return !v ? [] : Array.isArray(v) ? v : [v];
};
const allDocFiles = (k) =>
  Object.keys((k && k.docs) || {}).flatMap((id) => docFiles(k, id));
const docsLeft = (c, k) =>
  requiredItems(c).filter((it) => !docFiles(k, it.id).length);
// 카드에서 아직 필요한 자료 — 필수 자료가 남았거나, 전부 선택 자료인데 아무것도 안 올렸거나
const docMissing = (c, k) => {
  const left = docsLeft(c, k).map((it) => it.label);
  if (!left.length && !allDocFiles(k).length) left.push("증빙 PDF (1개 이상)");
  return left;
};
const checklistDone = (c) => {
  if (docMode(c)) return true; // 대상자 카드마다 따로 본다 (cardComplete)
  const all = requiredItems(c);
  return !all.length || all.every((it) => docChecked[it.id]);
};
// 자료 이름 옆 꼬리표 — 선택 · 여러 개 가능
const docTagsHtml = (it) =>
  (isRequired(it) ? "" : `<span class="dc-tag opt">선택</span>`) +
  (it.multiple ? `<span class="dc-tag">여러 개 가능</span>` : "");
const CIRCLED = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩"];

function renderChecklist() {
  const box = $("#docCheck");
  const c = cat();
  if (!box) return;
  const groups = checklistOf(c);
  // 자료별 업로드 방식이면 체크리스트는 대상자 카드 안에 들어간다
  if (!groups.length || docMode(c)) return (box.innerHTML = "");
  const ic = (k) => (window.ICONS ? ICONS[k] : "");

  // 제목이 붙은 묶음이 둘 이상일 때만 ①② 번호를 매긴다 (하나뿐이면 번호가 군더더기)
  const numbered = groups.filter((g) => g.title).length > 1;
  let tno = 0;

  const groupHtml = (g) => {
    const head = g.title
      ? `<p class="dc-gtitle">${numbered ? `<span class="dc-no">${CIRCLED[tno++] || "•"}</span>` : ""}${esc(g.title)}</p>`
      : "";
    const rows = g.items
      .map(
        (it) => `<label class="dc-item${docChecked[it.id] ? " on" : ""}">
          <input type="checkbox" data-dc="${esc(it.id)}"${docChecked[it.id] ? " checked" : ""} />
          <span class="dc-box">${ic("check")}</span>
          <span class="dc-txt"><b>${esc(it.label)}${docTagsHtml(it)}</b>${
            it.hint ? `<span class="dc-hint">${esc(it.hint)}</span>` : ""
          }</span>
        </label>`,
      )
      .join("");
    return `<div class="dc-group">${head}${rows}</div>`;
  };

  box.innerHTML = `<section class="doccheck" id="docCheckCard">
    <div class="dc-head">
      <div class="dc-title">
        <b>필수 제출 증빙자료</b>
        <span>아래 자료를 <b>모두 하나의 PDF</b>로 묶어 제출해주세요.</span>
      </div>
      <span class="dc-count" id="dcCount"></span>
    </div>
    <div class="dc-bar"><i id="dcBar"></i></div>
    <div class="dc-body">${groups.map(groupHtml).join("")}</div>
    <p class="dc-foot" id="dcFoot"></p>
  </section>`;
  paintChecklist();
}

// 체크할 때마다 표를 통째로 다시 그리면 커서도 스크롤도 튄다 —
// 바뀌는 자리(개수 · 막대 · 맺음말)만 고쳐 쓴다.
function paintChecklist() {
  const c = cat();
  const card = $("#docCheckCard");
  if (!card) return;
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  const total = requiredItems(c).length;
  const done = checkedCount(c);
  card.classList.toggle("done", done === total);
  $("#dcCount").innerHTML = `<b>${done}</b>/${total}`;
  $("#dcBar").style.width = (total ? (done / total) * 100 : 0) + "%";
  $("#dcFoot").innerHTML =
    done === total
      ? `${ic("check")}모두 확인했습니다. 아래에서 제출을 진행해주세요.`
      : `${ic("alert")}빠진 자료가 있으면 보완 요청을 받게 됩니다. 확인한 항목만 체크해주세요.`;
}

// 체크박스는 카테고리를 바꿀 때마다 새로 그려지므로 상자 하나에 위임해 둔다
$("#docCheck").addEventListener("change", (e) => {
  const el = e.target.closest("[data-dc]");
  if (!el) return;
  docChecked[el.dataset.dc] = el.checked;
  const row = el.closest(".dc-item");
  if (row) row.classList.toggle("on", el.checked);
  paintChecklist();
  updateSubmitState();
});

// ---- 제출 버튼 활성화 ----
function formReady() {
  const c = cat();
  if (!c) return false;
  if (!cards.length) return false; // 여러 달 모드에서 달을 아직 안 고름
  if (!sharedComplete(c)) return false;
  if (!cards.every((k) => cardComplete(c, k))) return false;
  if (teamOvers(c).length) return false;
  if (!checklistDone(c)) return false; // 필수 증빙을 다 확인해야 낼 수 있다
  return true;
}
function updateSubmitState() {
  const ready = formReady();
  $("#submitBtn").disabled = !ready;
  renderPrecheck(ready);
  saveDraft();
}

// 이름+크기가 같은 파일을 여러 사람에게 붙이는 실수가 잦다.
// 막지는 않고 제출 전 확인 상자와 확인 모달 두 곳에서 짚어준다.
// 같은 파일인지 — 이름이 달라도 크기와 쪽 수가 같으면 같은 PDF 로 본다 (이름만 바꿔 다시 올린 경우)
const fileSig = (f) => (f && f.size ? `${f.size}|${f._pages || ""}` : "");

// 자료별 업로드 — 한 대상자 카드 안에서 같은 PDF 가 두 칸 이상에 들어간 것.
// (예: 「세금계산서 및 이체내역」 칸과 「이체내역서」 칸에 같은 통장 내역 → 합본에 같은 쪽이 두 번 들어간다)
// 사람마다 같은 법인계좌사본을 내는 건 맞는 일이라 카드끼리는 비교하지 않는다.
function duplicateDocSlots(c, k) {
  const bySig = new Map(); // sig → { name, labels:[] }
  for (const it of checklistItems(c)) {
    for (const f of docFiles(k, it.id)) {
      const sig = fileSig(f);
      if (!sig) continue;
      const hit = bySig.get(sig) || { name: f.name, labels: [] };
      if (!hit.labels.includes(it.label)) hit.labels.push(it.label);
      bySig.set(sig, hit);
    }
  }
  return [...bySig.values()].filter((x) => x.labels.length > 1);
}

function duplicateFiles() {
  const seen = new Map();
  const dupes = new Map(); // 파일명 → [대상자 표기]
  if (docMode(cat())) {
    const c = cat();
    cards.forEach((k, i) => {
      for (const d of duplicateDocSlots(c, k)) {
        const head = c.repeatEnabled || k.month ? `${who(c, i)} — ` : "";
        dupes.set(`${head}${d.name}`, [`${head}「${d.labels.join("」 · 「")}」 칸`]);
      }
    });
    return dupes;
  }
  cards.forEach((k, i) => {
    if (!k.file) return;
    const sig = `${k.file.name}|${k.file.size}`;
    if (seen.has(sig)) {
      const list = dupes.get(k.file.name) || [seen.get(sig)];
      list.push(who(cat(), i));
      dupes.set(k.file.name, list);
    } else seen.set(sig, who(cat(), i));
  });
  return dupes;
}

// 제출 전 확인 상자.
// 버튼이 잠겨 있으면 "무엇이 남았는지"를, 다 채웠으면 "무엇이 일어나는지"를 보여준다.
// (버튼만 회색이면 팀은 이유를 알 수 없어 문의로 이어진다)
function renderPrecheck(ready) {
  const box = $("#precheck");
  const c = cat();
  if (!box || !c) return;
  const ic = (k) => (window.ICONS ? ICONS[k] : "");

  if (!ready) {
    // "탑승자 1 — 이름, 금액(원), 증빙 PDF" 처럼 한 줄에 뭉치면 읽기 어렵다.
    // 대상자별로 묶고 빠진 칸을 한 줄씩 세운다.
    const groups = [];
    const sharedMiss = sharedFields(c)
      .filter(
        (f) =>
          f.required &&
          !(sharedVals[f.key] && String(sharedVals[f.key]).trim()),
      )
      .map((f) => f.label);
    if (sharedMiss.length) groups.push({ title: "", items: sharedMiss });

    cards.forEach((k, i) => {
      const miss = missingOf(c, k);
      if (!miss.length) return;
      // 대상자가 한 명이고 달도 안 나뉘면 제목이 "증빙" 하나뿐이라 오히려 군더더기
      const title = c.repeatEnabled || k.month ? who(c, i) : "";
      groups.push({ title, items: miss });
    });

    // 남은 칸이 없는데도 잠겼다면 한도 초과 때문이다 — 성격이 달라 따로 묶는다
    const overs = [];
    const af = amountFieldOf(c);
    cards.forEach((k, i) => {
      const { cap, why } = capExplain(c, k.values);
      const amt =
        af && af.scope !== "shared" ? Number(k.values[af.key]) || 0 : 0;
      if (cap != null && amt > cap)
        overs.push(
          `${who(c, i)} — ${why && why !== "기본" ? why + " 기준 " : ""}1인 한도 ${wonFull(cap)} 초과`,
        );
    });
    if (!overs.length)
      teamOvers(c).forEach((o) =>
        overs.push(
          `${o.month ? fmtMonthKo(o.month) + " " : ""}팀 합계 한도 ${wonFull(o.cap)} 초과 (현재 ${wonFull(o.total)})`,
        ),
      );

    const groupHtml = (g) =>
      `<div class="pk-group">${g.title ? `<b>${esc(g.title)}</b>` : ""}
        <ul>${g.items.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>`;

    // 체크리스트가 남았으면 버튼이 왜 잠겼는지 여기서도 짚어준다 —
    // 칸은 다 채웠는데 버튼이 회색이면 위 체크리스트를 놓친 것이다
    // (자료별 업로드 방식은 남은 자료가 대상자별 목록에 이미 들어 있다)
    const left = docMode(c)
      ? []
      : requiredItems(c).filter((it) => !docChecked[it.id]);
    const checkHtml = left.length
      ? `<div class="pk-group pk-doc"><b>${ic("alert")}필수 제출 증빙자료 확인 ${left.length}건 남음</b>
           <ul>${left.map((it) => `<li>${esc(it.label)}</li>`).join("")}</ul></div>`
      : "";

    box.className = "precheck todo";
    box.innerHTML =
      `<div class="pk-head">${ic("alert")}<b>아직 제출할 수 없어요</b></div>` +
      (groups.length || overs.length || checkHtml
        ? groups.map(groupHtml).join("") +
          checkHtml +
          (overs.length
            ? `<div class="pk-group pk-over"><b>${ic("alert")}한도 초과</b>
                 <ul>${overs.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>`
            : "")
        : "<p>입력 내용을 다시 확인해주세요.</p>") +
      `<p class="pk-foot">모두 채우면 <b>제출 확인</b> 버튼이 켜집니다.</p>`;
    return;
  }

  // 20MB 넘으면 "최대 2분" 을 덧붙인다 (작은 파일에 겁줄 필요는 없다)
  const bytes = cards.reduce((a, k) => a + (k.file ? k.file.size : 0), 0);
  const heavy = bytes > 20 * 1024 * 1024;
  const dupes = duplicateFiles();
  box.className = "precheck ready";
  box.innerHTML = `<div class="pk-head">${ic("checkFill")}<b>제출 전 확인하세요</b></div>
     <ul>
       ${
         docMode(c)
           ? `<li>자료별로 올린 PDF는 제출하는 순간 <b>하나의 PDF로 합쳐져</b> 저장됩니다.
               ${c.repeatEnabled ? `${esc(c.repeatLabel || "대상자")}마다 한 파일씩 만들어져요.` : ""}</li>`
           : `<li>증빙자료는 <b>PDF 파일만</b> 업로드 할 수 있습니다.
               모든 증빙자료를 PDF 파일로 압축해서 제출해주세요.</li>`
       }
       <li>업로드 가능 용량은 <b>최대 ${MAX_UPLOAD_MB}MB</b>입니다.
           용량 초과시 나눠서 제출해주세요.</li>
       <li>업로드에 시간이 소요될 수 있습니다.
           진행률이 올라가는 동안 창을 닫지 말아주세요.${heavy ? " (최대 2분)" : ""}</li>
       <li>저장될 파일명과 첨부한 PDF가 맞는지 확인해주세요.</li>
       ${
         dupes.size
           ? docMode(c)
             ? `<li class="pk-warn">같은 PDF가 두 칸 이상에 들어가 있어요 (<b>${esc([...dupes.values()].flat().join(", "))}</b>).
                합본에 같은 쪽이 두 번 들어가니, 칸마다 맞는 서류인지 확인해주세요.</li>`
             : `<li class="pk-warn">올리신 PDF가 서로 같은 파일이에요 (<b>${esc([...dupes.keys()].join(", "))}</b>).
              ${esc(c.repeatLabel || "대상자")}마다 증빙이 다르다면 다시 골라주세요.</li>`
           : ""
       }
     </ul>`;
}

// ---- 공통 필드 ----
function bindShared(c) {
  $("#sharedFields")
    .querySelectorAll("[data-key]")
    .forEach((el) => {
      const key = el.dataset.key,
        isNum = el.dataset.num != null,
        isBool = el.dataset.bool != null;
      // month 는 커스텀 달력이 값을 코드로 넣기 때문에 change 로도 받아야 한다
      const isMonth = window.UI ? UI.isMonthControl(el) : el.type === "month";
      const ev =
        el.tagName === "SELECT" || isBool || isMonth ? "change" : "input";
      if (el.tagName === "INPUT" && el.type === "text" && !isNum)
        bindInlineComplete(el, key);
      if (el.dataset.radio != null || el.dataset.multiOpt != null) {
        el.addEventListener("change", () => {
          sharedVals[key] = readOptGroup(
            $("#sharedFields"),
            key,
            el.dataset.multiOpt != null,
          );
          refreshAll();
        });
        return;
      }
      el.addEventListener(ev, () => {
        if (isBool) {
          sharedVals[key] = el.checked ? "1" : "";
        } else if (isNum) {
          const d = el.value.replace(/[^\d]/g, "");
          sharedVals[key] = d;
          el.value = d ? Number(d).toLocaleString("ko-KR") : "";
          paintKo($("#sharedFields"), "shared", key, d);
        } else sharedVals[key] = el.value;
        // 여러 달 선택은 카드 구성 자체를 바꾼다 (달 × 대상자)
        const mf = multiMonthField(c);
        if (mf && key === mf.key) buildCards(true);
        else refreshAll();
      });
    });
}
function sharedComplete(c) {
  return sharedFields(c).every(
    (f) =>
      !f.required || (sharedVals[f.key] && String(sharedVals[f.key]).trim()),
  );
}

// ---- 대상자 카드 ----
function buildCards(preserve = false) {
  const c = cat();
  const n = c.repeatEnabled ? Number($("#fCount").value) : 1;
  const prev = preserve ? cards : [];
  // 여러 달을 고르면 달마다 입력 한 벌씩 생긴다 (달 × 대상자).
  // 달을 안 골랐으면 카드가 없고, 아래 안내가 대신 뜬다.
  const months = pickedMonths(c);
  const next = [];
  months.forEach((m) => {
    for (let i = 0; i < n; i++) {
      // 같은 (달, 순번) 카드가 이미 있으면 입력값·파일을 그대로 옮긴다
      const keep = prev.find((k) => k.month === m && k.slot === i) || {
        values: {},
        file: null,
        docs: {},
      };
      next.push({ ...keep, docs: keep.docs || {}, month: m, slot: i });
    }
  });
  cards = next;
  const mf = multiMonthField(c);
  if (mf && !cards.length) {
    // 달을 골라야 입력칸이 생긴다 — 빈 화면만 두면 고장난 것처럼 보인다
    $("#persons").innerHTML =
      `<div class="empty pick-month">위에서 <b>${esc(mf.label)}</b>을(를) 먼저 고르면
        고른 달마다 입력칸이 생겨요. 여러 달을 한 번에 고를 수 있습니다.</div>`;
    $("#formErr").textContent = "";
    return updateSubmitState();
  }
  $("#persons").innerHTML =
    datalistHtml(c) + cards.map((_, i) => cardHtml(c, i)).join("");
  cards.forEach((k, i) => {
    bindCard(c, i);
    restoreCard(c, i, k);
    refresh(i);
  });
  $("#formErr").textContent = "";
  updateSubmitState();
}

// 파일 크기 — 100MB 제한이 MB 기준이라 1024 가 아니라 1000 으로 나눠 보여주면 헷갈린다.
// 브라우저·OS 와 같은 기준(1024)으로 맞춘다.
function fileSize(bytes) {
  if (bytes == null) return "";
  const mb = bytes / 1024 / 1024;
  if (mb < 0.1) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${mb.toFixed(1)}MB`;
}
// 파일 선택 버튼 내용 — 고른 뒤에는 이름과 함께 용량을 보여준다
function fileBtnHtml(f) {
  if (!f) return "파일 선택";
  return (
    (window.ICONS ? ICONS.file : "") +
    `<span>${esc(f.name)}</span><em class="fb-size">${fileSize(f.size)}</em>`
  );
}

function cardHtml(c, i) {
  const k = cards[i];
  const who = c.repeatEnabled ? `${c.repeatLabel} ${k.slot + 1}` : "증빙";
  const title = k.month
    ? `<span class="pc-month">${esc(fmtMonthKo(k.month))}</span>${c.repeatEnabled ? ` · ${esc(who)}` : ""}`
    : esc(who);
  const dm = docMode(c);
  const body = entryFields(c)
    .filter((f) => !(dm && f.type === "file")) // 파일칸 대신 아래 자료별 업로드
    .map((f) => fieldLabelHtml(f, i))
    .join("");
  // 파일이 붙는 항목에만 저장될 파일명을 미리 보여준다 (내용은 refresh에서 채움)
  const fname = fileFieldOf(c)
    ? `<div class="pc-fname" id="pcf-${i}"></div>`
    : "";
  return `
    <div class="person-card" id="pc-${i}">
      <div class="pc-head"><b class="pc-title">${title}</b><span class="pc-status" id="pcs-${i}">미완료</span></div>
      <div class="pc-grid">${body}</div>
      ${dm ? docListHtml(c, i) : ""}
      ${fname}
      <div class="pc-over hidden" id="pco-${i}"></div>
    </div>`;
}

// ---- 필수 제출 증빙자료 — 자료별 PDF 업로드 (docMode) ----
// 예전에는 체크리스트를 보고 팀이 직접 한 PDF 로 묶어 올렸다. 이제는 자료마다 PDF 를
// 하나씩 올리고(올라가면 체크가 켜진다), 제출하는 순간 체크리스트 순서대로 한 파일로 합친다.
// 합친 파일은 예전 증빙 한 건과 똑같이 저장된다 — 파일명 규칙·드라이브 폴더 그대로.
const docErr = new Map(); // `${카드}|${줄id}` → 거절 사유 (다시 그려도 남도록)
const docBusy = new Set(); // 검사 중인 줄

function docListHtml(c, i) {
  const groups = checklistOf(c);
  const numbered = groups.filter((g) => g.title).length > 1;
  let tno = 0;
  const body = groups
    .map((g) => {
      const head = g.title
        ? `<p class="dc-gtitle">${numbered ? `<span class="dc-no">${CIRCLED[tno++] || "•"}</span>` : ""}${esc(g.title)}</p>`
        : "";
      const rows = g.items
        .map((it) => `<div class="dc-item dc-up" data-doc="${esc(it.id)}"></div>`)
        .join("");
      return `<div class="dc-group">${head}${rows}</div>`;
    })
    .join("");
  return `<section class="doccheck dc-card" id="dcc-${i}">
    <div class="dc-head">
      <div class="dc-title">
        <b>필수 제출 증빙자료</b>
        <span>자료마다 <b>PDF</b>를 하나씩 올려주세요. 제출하면 <b>하나의 PDF로 합쳐져</b> 저장됩니다.</span>
      </div>
      <span class="dc-count" id="dcc-count-${i}"></span>
    </div>
    <div class="dc-bar"><i id="dcc-bar-${i}"></i></div>
    <div class="dc-body">${body}</div>
  </section>`;
}

function docRowHtml(c, i, it) {
  const k = cards[i];
  const files = docFiles(k, it.id);
  const busy = docBusy.has(`${i}|${it.id}`);
  const err = docErr.get(`${i}|${it.id}`) || "";
  const ic = (n) => (window.ICONS ? ICONS[n] : "");
  // 파일마다 한 줄 — 여러 개를 올릴 수 있는 자료는 줄마다 빼기 버튼이 붙는다
  const fileLines = files
    .map(
      (f, n) =>
        `<span class="dc-file">${ic("file")}<span class="dc-fname">${esc(f.name)}</span>` +
        `<em>${fileSize(f.size)}${f._pages ? ` · ${f._pages}쪽` : ""}</em>` +
        (it.multiple
          ? `<button type="button" class="dc-del sm" data-docdel data-n="${n}" aria-label="${esc(f.name)} 빼기" title="빼기">${ic("close")}</button>`
          : "") +
        `</span>` +
        (f._reused ? `<span class="dc-reused">${ic("check")}${esc(reusedNote(f._reused))}</span>` : ""),
    )
    .join("");
  // 비어 있는 재사용 자료인데 전에 낸 같은 서류가 있으면 불러오기 버튼을 세운다.
  // 자동으로 붙인 걸 팀이 뺐거나(다시 쓰고 싶을 때), 불러오기에 실패했을 때의 길이다.
  const src = !files.length && !busy ? reuseSourceOf(c, i, it) : null;
  const reuseBtn = src
    ? `<button type="button" class="btn ghost sm dc-reuse" data-docreuse
         data-tip="${esc(reusedNote({ at: src.sub.submitted_at, cat: catLabelOf(src.sub.category_id) }).replace("이전 제출본 자동 첨부", "전에 낸 서류"))}">${ic("file")}전에 낸 서류 불러오기</button>`
    : "";
  const act = busy
    ? `<span class="dc-busy"><span class="spinner"></span>${files.length || !it.reuse ? "확인 중" : "이전 제출본 불러오는 중"}</span>`
    : it.multiple
      ? `<button type="button" class="btn ${files.length ? "ghost " : ""}sm dc-pick" data-docpick>${ic("upload")}${files.length ? "PDF 더 올리기" : "PDF 올리기"}</button>`
      : files.length
        ? `<button type="button" class="btn ghost sm" data-docpick>바꾸기</button>` +
          `<button type="button" class="dc-del" data-docdel data-n="0" aria-label="${esc(it.label)} 파일 빼기" title="빼기">${ic("close")}</button>`
        : `<button type="button" class="btn sm dc-pick" data-docpick>${ic("upload")}PDF 올리기</button>`;
  // 자동으로 불러올 서류인데 불러올 게 없다 — 9/28 이전 제출본은 자료별 쪽 기록이 없어서
  // 떼어 올 수 없다. "왜 안 붙지?" 대신 한 번만 올리면 된다는 걸 알려준다.
  const firstTime =
    it.reuse && MY_SUBS && !files.length && !busy && !src && !err
      ? `<span class="dc-hint dc-reuse-first">한 번 올려 두면 다음 제출부터 자동으로 불러와요.</span>`
      : "";
  return `<span class="dc-box">${ic("check")}</span>
    <span class="dc-txt"><b>${esc(it.label)}${docTagsHtml(it)}</b>${
      it.hint ? `<span class="dc-hint">${esc(it.hint)}</span>` : ""
    }${firstTime}${fileLines}<span class="dc-err${err ? " on" : ""}" role="alert">${esc(err)}</span></span>
    <span class="dc-act">${busy ? "" : reuseBtn}${act}</span>
    <input type="file" accept="application/pdf,.pdf" hidden data-docinput${it.multiple ? " multiple" : ""}
           aria-label="${esc(it.label)} PDF 선택" />`;
}

function paintDocCard(c, i) {
  const card = $("#dcc-" + i);
  if (!card) return;
  const items = checklistItems(c);
  const k = cards[i];
  items.forEach((it) => {
    const row = card.querySelector(`[data-doc="${CSS.escape(it.id)}"]`);
    if (!row) return;
    row.classList.toggle("on", docFiles(k, it.id).length > 0);
    row.classList.toggle("opt", !isRequired(it));
    row.innerHTML = docRowHtml(c, i, it);
  });
  // 진행 막대는 필수 자료만 센다 — 선택 자료는 없어도 제출된다
  const need = requiredItems(c).length;
  const done = need - docsLeft(c, k).length;
  const ok = !docMissing(c, k).length;
  card.classList.toggle("done", ok);
  $("#dcc-count-" + i).innerHTML = need ? `<b>${done}</b>/${need}` : `<b>${allDocFiles(k).length}</b>개`;
  $("#dcc-bar-" + i).style.width = (need ? (done / need) * 100 : ok ? 100 : 0) + "%";
}

// 올리는 순간 검사한다 — PDF 인지, 너무 크지 않은지, 합칠 수 있는지(열람 암호).
// 제출 버튼을 누른 뒤에야 "이 파일은 안 된다" 를 알게 되면 처음부터 다시 해야 한다.
// 여러 개를 받는 자료는 고른 파일을 뒤에 붙이고, 아니면 바꾼다.
async function takeDoc(c, i, id, list) {
  const k = cards[i];
  const it = checklistItems(c).find((x) => x.id === id);
  if (!it) return;
  const key = `${i}|${id}`;
  const reject = (msg) => {
    docErr.set(key, msg);
    toast(msg, "bad");
  };
  const picked = it.multiple ? list : list.slice(0, 1);
  docBusy.add(key);
  paintDocCard(c, i);
  const ok = [];
  try {
    for (const f of picked) {
      if (f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf")) {
        reject(`"${f.name}" 은(는) PDF가 아니에요. PDF로 변환한 뒤 올려주세요.`);
        continue;
      }
      if (f.size > MAX_UPLOAD_MB * 1024 * 1024) {
        reject(
          `"${f.name}" 은(는) ${fileSize(f.size)}로 최대 ${MAX_UPLOAD_MB}MB를 넘어요. PDF를 압축해서 올려주세요.`,
        );
        continue;
      }
      try {
        const info = await PdfMerge.inspect(new Uint8Array(await f.arrayBuffer()));
        f._pages = info.pages;
        ok.push(f);
      } catch (e) {
        reject(
          e.code === "PDF_PASSWORD"
            ? `"${f.name}" 은(는) 열 때 암호가 필요한 PDF라 합칠 수 없어요. 암호를 해제한 PDF로 다시 올려주세요.`
            : e.code === "PDF_EMPTY"
              ? `"${f.name}" 에 쪽이 없어요. 다른 PDF를 올려주세요.`
              : e.code === "PDF_LIB"
                ? e.message
                : `"${f.name}" 을(를) PDF로 읽지 못했어요. 파일이 손상됐을 수 있어요. 다시 저장해서 올려주세요.`,
        );
      }
    }
    if (cards[i] !== k || !ok.length) return; // 그 사이 항목을 바꿨거나 받을 파일이 없다
    // 직접 올리면 자동으로 불러온 이전 제출본은 내린다 (팀이 새 서류를 고른 것)
    const keep = it.multiple ? docFiles(k, id).filter((f) => !f._reused) : [];
    // 이 카드의 다른 칸에 이미 올린 파일이면 바로 알려준다 (막지는 않는다)
    for (const f of ok) {
      const other = checklistItems(c).find((x) => x.id !== id && docFiles(k, x.id).some((g) => fileSig(g) === fileSig(f)));
      if (other)
        toast(`"${f.name}" 은(는) 이미 「${other.label}」 칸에 올린 파일이에요. 칸마다 맞는 서류인지 확인해주세요.`, "bad");
    }
    k.docs[id] = keep.concat(ok);
    k.file = null; // 합친 결과는 제출할 때 다시 만든다
    if (ok.length === picked.length) docErr.delete(key);
  } finally {
    docBusy.delete(key);
    if (cards[i] === k) {
      paintDocCard(c, i);
      refresh(i);
    }
  }
}

// 카드는 항목·인원이 바뀔 때마다 새로 그려지므로 #persons 한 곳에 위임한다
$("#persons").addEventListener("click", (e) => {
  const row = e.target.closest(".dc-up");
  if (!row) return;
  const i = Number(row.closest(".person-card").id.slice(3));
  const id = row.dataset.doc;
  if (e.target.closest("[data-docpick]")) {
    if (window.PdfMerge) PdfMerge.preload().catch(() => {}); // 고르는 동안 미리 받아둔다
    row.querySelector("[data-docinput]").click();
  } else if (e.target.closest("[data-docreuse]")) {
    // 팀이 직접 고른 것이니 "빼서 다시 안 채움" 표시를 푼다
    const c = cat();
    const it = checklistItems(c).find((x) => x.id === id);
    const src = it && reuseSourceOf(c, i, it);
    if (!src) return;
    if (cards[i].reuseSkip) delete cards[i].reuseSkip[id];
    docErr.delete(`${i}|${id}`);
    pullReuse(c, i, it, src, personOf(c, cards[i]));
  } else if (e.target.closest("[data-docdel]")) {
    const k = cards[i];
    const n = Number(e.target.closest("[data-docdel]").dataset.n) || 0;
    const files = docFiles(k, id);
    const [gone] = files.splice(n, 1);
    if (files.length) k.docs[id] = files;
    else delete k.docs[id];
    // 불러온 이전 제출본을 뺐으면 다시 채워 넣지 않는다 (그 사람 그대로 둘 때까지)
    if (gone && gone._reused) {
      k.reuseSkip = k.reuseSkip || {};
      k.reuseSkip[id] = gone._reused.person || "*";
    }
    k.file = null;
    docErr.delete(`${i}|${id}`);
    paintDocCard(cat(), i);
    refresh(i);
  }
});
$("#persons").addEventListener("change", (e) => {
  const input = e.target.closest("[data-docinput]");
  if (!input) return;
  const row = input.closest(".dc-up");
  const i = Number(row.closest(".person-card").id.slice(3));
  const list = [...input.files];
  input.value = ""; // 같은 파일을 다시 골라도 change 가 오게
  if (list.length) takeDoc(cat(), i, row.dataset.doc, list);
});

// ---- 반복 서류 자동 불러오기 ----
// 법인계좌사본·사업자등록증·해외 거주증명서는 항목마다 또 내야 해서 팀이 같은 파일을 다시
// 찾아 올리는 게 번거롭다고 했다. 항목 설정에서 자료에 "재사용 키" 를 달아 두면, 이 팀이
// 전에 낸 합본에서 같은 키의 쪽만 떼어(PdfMerge.extract) 자동으로 붙인다. 팀은 확인만 하고,
// 바뀐 서류면 [바꾸기] 로 새로 올린다. 대상자별 서류는 같은 이름으로 낸 것만 가져온다.
let MY_SUBS = null; // 이 팀의 제출 기록 (loadProgress 가 채운다)
let mySubsP = null;
const reusePdfP = new Map(); // 제출 id → 합본 바이트 (같은 합본을 여러 자료가 쓰면 한 번만 받는다)

function setMySubs(list) {
  MY_SUBS = Array.isArray(list) ? list : [];
  reusePdfP.clear();
}
function ensureMySubs() {
  if (MY_SUBS || mySubsP) return;
  mySubsP = fetch(`/api/t/${encodeURIComponent(TOKEN)}/submissions`)
    .then((r) => (r.ok ? safeJson(r) : {}))
    .then((d) => setMySubs(d.submissions))
    .catch(() => setMySubs([]))
    .finally(() => {
      mySubsP = null;
      refreshAll();
    });
}

function personOf(c, k) {
  const pk = (entryFields(c).find((f) => f.role === "person") || {}).key;
  return pk ? String((k.values && k.values[pk]) || "").trim() : "";
}

const catLabelOf = (id) => (CATS.find((x) => x.id === id) || {}).label || "";

// 이 카드의 이 자료에 쓸 수 있는 이전 제출본 (없으면 null)
function reuseSourceOf(c, i, it) {
  if (!it.reuse || !MY_SUBS || !window.DocReuse) return null;
  return DocReuse.findSource(MY_SUBS, it, { person: personOf(c, cards[i]) });
}

function reusedNote(r) {
  const when = r.at
    ? new Date(r.at).toLocaleDateString("ko-KR", { month: "long", day: "numeric" })
    : "";
  return `이전 제출본 자동 첨부 · ${[when, r.cat].filter(Boolean).join(" ")}${r.person ? ` (${r.person})` : ""}`;
}

function autoReuse(c, i) {
  if (!docMode(c) || !window.DocReuse) return;
  const k = cards[i];
  if (!k) return;
  const items = checklistItems(c).filter((it) => it.reuse);
  if (!items.length) return;
  if (!MY_SUBS) return ensureMySubs();
  const person = personOf(c, k);
  // 이름이 바뀌면 불러올 수 있는 서류도 달라진다 — [전에 낸 서류 불러오기] 버튼을 다시 그린다
  const sig = items.map((it) => (reuseSourceOf(c, i, it) || { sub: {} }).sub.id || "").join("|");
  if (k._reuseSig !== sig) {
    k._reuseSig = sig;
    paintDocCard(c, i);
  }
  items.forEach((it) => {
    const key = `${i}|${it.id}`;
    if (docBusy.has(key)) return;
    const perPerson = it.reusePer === "person";
    // 이름을 고쳤으면 다른 사람 서류가 붙어 있는 것이다 — 떼고 다시 찾는다
    if (perPerson) {
      const files = docFiles(k, it.id);
      const stale = files.filter((f) => f._reused && f._reused.person !== person);
      if (stale.length) {
        const rest = files.filter((f) => !stale.includes(f));
        if (rest.length) k.docs[it.id] = rest;
        else delete k.docs[it.id];
        k.file = null;
        paintDocCard(c, i);
      }
    }
    if (docFiles(k, it.id).length) return;
    const skip = k.reuseSkip && k.reuseSkip[it.id];
    if (skip && (skip === "*" || skip === person)) return;
    const src = DocReuse.findSource(MY_SUBS, it, { person });
    if (src) pullReuse(c, i, it, src, person);
  });
}

// 떼어 낸 쪽이 커서(고해상도 스캔) 서버가 조각으로 나눠 보내면 차례로 받아 이어 붙인다
async function fetchReusePiece(src) {
  const url = `/api/t/${encodeURIComponent(TOKEN)}/file/${encodeURIComponent(src.sub.id)}/doc/${src.index}`;
  const get = async (part) => {
    const r = await fetch(`${url}?part=${part}`);
    if (!r.ok) throw new Error(((await safeJson(r)) || {}).error || `HTTP ${r.status}`);
    return { parts: Number(r.headers.get("X-Parts")) || 1, bytes: new Uint8Array(await r.arrayBuffer()) };
  };
  const first = await get(0);
  if (first.parts <= 1) return first.bytes;
  const rest = await Promise.all(Array.from({ length: first.parts - 1 }, (_, n) => get(n + 1)));
  const chunks = [first.bytes, ...rest.map((x) => x.bytes)];
  const out = new Uint8Array(chunks.reduce((a, b) => a + b.length, 0));
  let at = 0;
  for (const ch of chunks) {
    out.set(ch, at);
    at += ch.length;
  }
  return out;
}

async function pullReuse(c, i, it, src, person) {
  const k = cards[i];
  const key = `${i}|${it.id}`;
  docBusy.add(key);
  paintDocCard(c, i);
  try {
    // 서버가 합본에서 그 자료의 쪽만 떼어 보낸다. 합본을 통째로 받으면 4.5MB 를 넘는 제출본은
    // Vercel 응답 한도에 걸려 못 받았다 (같은 자료를 여러 카드가 쓰면 한 번만 받는다).
    const rk = `${src.sub.id}#${src.index}`;
    if (!reusePdfP.has(rk)) reusePdfP.set(rk, fetchReusePiece(src));
    const bytes = (await reusePdfP.get(rk)).slice();
    if (cards[i] !== k || docFiles(k, it.id).length) return; // 그 사이 직접 올렸다
    if (it.reusePer === "person" && personOf(c, k) !== person) return; // 그 사이 이름을 고쳤다
    const catLabel = catLabelOf(src.sub.category_id);
    const f = new File([bytes], `${it.label}_이전제출본.pdf`, { type: "application/pdf" });
    f._pages = src.pages;
    f._reused = {
      subId: src.sub.id,
      at: src.sub.submitted_at,
      cat: catLabel,
      person: it.reusePer === "person" ? person : "",
    };
    k.docs[it.id] = [f];
    k.file = null;
  } catch (e) {
    // 못 가져오면 팀이 직접 올리면 된다 — 같은 자리를 계속 다시 받지 않게 막아 둔다
    console.warn("[reuse] 이전 제출본을 불러오지 못했습니다:", e.message);
    reusePdfP.delete(`${src.sub.id}#${src.index}`);
    // 조용히 비워 두면 팀은 "자동으로 안 붙는다"고만 느낀다 — 이유와 다음 할 일을 그 자리에 적는다
    docErr.set(key, "전에 낸 서류를 불러오지 못했어요. [전에 낸 서류 불러오기]로 다시 시도하거나 PDF를 직접 올려주세요.");
    k.reuseSkip = k.reuseSkip || {};
    k.reuseSkip[it.id] = person || "*";
  } finally {
    docBusy.delete(key);
    if (cards[i] === k) {
      paintDocCard(c, i);
      refresh(i);
    }
  }
}

// 제출 직전 — 대상자마다 자료별 PDF 를 체크리스트 순서대로 한 파일로 합친다.
// 여러 개 올린 자료는 그 자리에 올린 순서대로 이어 붙이고, 비어 있는 선택 자료는 건너뛴다.
async function mergeDocs(c) {
  if (!docMode(c)) return;
  const items = checklistItems(c);
  for (let i = 0; i < cards.length; i++) {
    const k = cards[i];
    const many = cards.length > 1 ? ` (${i + 1}/${cards.length})` : "";
    setUploadProgress(`PDF 합치는 중${many}`);
    const used = items.filter((it) => docFiles(k, it.id).length);
    const list = await Promise.all(
      used
        .flatMap((it) => docFiles(k, it.id))
        .map((f) => f.arrayBuffer().then((b) => new Uint8Array(b))),
    );
    let bytes;
    try {
      bytes = await PdfMerge.merge(list);
    } catch (e) {
      throw new Error(
        `${who(c, i)}의 PDF를 합치지 못했어요. ${e.code === "PDF_LIB" ? e.message : "올린 파일을 다시 확인해주세요."}`,
      );
    }
    if (bytes.length > MAX_UPLOAD_MB * 1024 * 1024)
      throw new Error(
        `${who(c, i)}의 PDF를 합치니 ${fileSize(bytes.length)}로 최대 ${MAX_UPLOAD_MB}MB를 넘어요. ` +
          `큰 파일을 압축해서 다시 올려주세요.`,
      );
    k.file = new File([bytes], `${storedNameOf(c, i)}.pdf`, { type: "application/pdf" });
    // 자료마다 몇 쪽이었는지 — 나중에 [자료 교체] 로 하나만 바꿔 다시 합칠 때,
    // 그리고 다음 제출 때 같은 서류를 자동으로 불러올 때(reuse) 쓴다
    k.layout = used.map((it) => {
      const row = {
        id: it.id,
        label: it.label,
        pages: docFiles(k, it.id).reduce((a, f) => a + (f._pages || 0), 0),
      };
      if (it.reuse) row.reuse = it.reuse;
      return row;
    });
  }
}

// ---- 저장될 파일명 미리보기 ----
// server.js 의 제출 저장과 같은 규칙(/assets/filename.js)을 써서, 실제 저장명과 어긋나지 않게 한다.
// 저장 파일명에 들어가는 필드 (lib/categories.js inFileName 과 같은 규칙)
const NAME_DEFAULT = {
  text: true,
  select: true,
  radio: false,
  checkboxes: false,
  month: false,
};
function inFileName(f) {
  if (!f || !(f.type in NAME_DEFAULT)) return false;
  const cfg = f.config || {};
  return cfg.inName != null ? !!cfg.inName : NAME_DEFAULT[f.type];
}

function fileNameArgs(c, i) {
  const nameFields = (c.fields || []).filter(inFileName);
  // 서버가 실제로 받는 값을 그대로 본다 (entryValues — 카드마다 자기 달이 들어 있다).
  // cards[i].values 만 보면 달이 비어 공통값으로 떨어지는데, 여러 달을 고른 경우
  // 그 공통값은 "2026-05,2026-09,2026-12" 라서 파일명에 고른 달이 전부 들어갔다.
  const vals = entryValues(c, i);
  // 항목별 값이 비어 있으면 공통 필드 값으로 대체 — 서버의 valOf 와 동일
  const valOf = (f) => {
    const v = vals[f.key];
    return v != null && v !== "" ? v : sharedVals[f.key];
  };
  return {
    team: TEAM.name,
    values: nameFields.map(valOf),
    labels: nameFields.map((f) => f.label || f.key),
    category: c.label,
  };
}
// 서버는 카드마다 자기 달을 값으로 받는다 (server.js 의 valOf 가 항목값을 먼저 본다).
// 이렇게 해야 드라이브 폴더와 장부의 month 가 달별로 갈린다.
function entryValues(c, i) {
  const k = cards[i];
  const mf = multiMonthField(c);
  return mf && k.month ? { ...k.values, [mf.key]: k.month } : { ...k.values };
}
function storedNameOf(c, i) {
  return FileName.build(fileNameArgs(c, i));
}

// 파일명이 "팀명_대상자_파일내용_제출항목" 으로 조립되는데, 어느 입력칸이
// 어느 자리로 가는지 알기 어렵다는 문의가 있었다. 조각마다 칸 이름을 붙여 보여준다.
function fileNamePreviewHtml(c, i) {
  const parts = FileName.buildParts
    ? FileName.buildParts(fileNameArgs(c, i))
    : null;
  if (!parts || !parts.length)
    return `저장될 파일명 <b>${esc(storedNameOf(c, i))}</b>`;
  const segs = parts
    .map(
      (p) =>
        `<span class="fn-seg"><b>${esc(p.text)}</b><i>${esc(p.label || "")}</i></span>`,
    )
    .join('<span class="fn-sep">_</span>');
  return `<span class="fn-cap">저장될 파일명</span>
    <span class="fn-parts">${segs}<span class="fn-ext">.pdf</span></span>`;
}

function bindCard(c, i) {
  const card = $("#pc-" + i);
  card.querySelectorAll("[data-key]").forEach((el) => {
    const key = el.dataset.key,
      isNum = el.dataset.num != null,
      isBool = el.dataset.bool != null;
    // month 는 커스텀 달력이 값을 코드로 넣기 때문에 change 로도 받아야 한다
    const isMonth = window.UI ? UI.isMonthControl(el) : el.type === "month";
    const ev =
      el.tagName === "SELECT" || isBool || isMonth ? "change" : "input";
    if (el.tagName === "INPUT" && el.type === "text" && !isNum)
      bindInlineComplete(el, key);
    // 라디오 / 여러 개 선택 — 같은 key 를 가진 입력들이 한 값을 만든다
    if (el.dataset.radio != null || el.dataset.multiOpt != null) {
      el.addEventListener("change", () => {
        cards[i].values[key] = readOptGroup(
          card,
          key,
          el.dataset.multiOpt != null,
        );
        refreshAll(); // 조건이 바뀌면 한도가 달라진다
      });
      return;
    }
    el.addEventListener(ev, () => {
      if (isBool) {
        cards[i].values[key] = el.checked ? "1" : "";
      } else if (isNum) {
        const d = el.value.replace(/[^\d]/g, "");
        cards[i].values[key] = d;
        el.value = d ? Number(d).toLocaleString("ko-KR") : "";
        paintKo(card, i, key, d);
      } else cards[i].values[key] = el.value;
      // 토글이 바뀌면 그 카드의 한도가 달라지므로 전체를 다시 계산한다
      if (isBool) refreshAll();
      else refresh(i);
    });
  });
  if (fileFieldOf(c) && !docMode(c)) {
    const fileEl = $(".pc-file", card);
    const fbtn = $("#fb-" + i, card);
    fbtn.addEventListener("click", () => fileEl.click());
    fbtn.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileEl.click();
      }
    });
    // 거부 사유는 토스트로만 두면 2~3초 뒤 사라져 "왜 안 붙었지?" 가 된다.
    // 파일칸 아래에 남겨 둔다.
    const setFileErr = (msg) => {
      const box = $("#fe-" + i);
      if (!box) return;
      box.textContent = msg || "";
      box.classList.toggle("on", !!msg);
    };
    fileEl.addEventListener("change", () => {
      const f = fileEl.files[0];
      if (
        f &&
        f.type !== "application/pdf" &&
        !f.name.toLowerCase().endsWith(".pdf")
      ) {
        const msg = `"${f.name}" 은(는) PDF가 아니에요. PDF로 변환한 뒤 올려주세요.`;
        setFileErr(msg);
        toast(msg, "bad");
        fileEl.value = "";
        return;
      }
      if (f && f.size > MAX_UPLOAD_MB * 1024 * 1024) {
        const msg =
          `"${f.name}" 은(는) ${fileSize(f.size)}로 최대 ${MAX_UPLOAD_MB}MB를 넘어요. ` +
          `PDF를 압축하거나 페이지를 나눠서 올려주세요.`;
        setFileErr(msg);
        toast(msg, "bad");
        fileEl.value = "";
        return;
      }
      setFileErr("");
      cards[i].file = f || null;
      $("#fb-" + i).innerHTML = fileBtnHtml(f);
      $("#fb-" + i).classList.toggle("has", !!f);
      refresh(i);
    });
  }
}

function restoreCard(c, i, k) {
  const card = $("#pc-" + i);
  card.querySelectorAll("[data-key]").forEach((el) => {
    const v = k.values[el.dataset.key];
    if (el.dataset.opt != null) {
      writeOptGroup(card, el.dataset.key, v);
      return;
    }
    if (el.dataset.bool != null) {
      el.checked = truthy(v);
      return;
    }
    if (v == null || v === "") return;
    el.value = el.dataset.num != null ? Number(v).toLocaleString("ko-KR") : v;
    if (el.dataset.num != null) paintKo(card, i, el.dataset.key, v);
    if (window.UI && (el.tagName === "SELECT" || UI.isMonthControl(el)))
      UI.refresh(el);
  });
  if (docMode(c)) paintDocCard(c, i);
  else if (k.file) {
    const fb = $("#fb-" + i);
    if (fb) {
      fb.innerHTML = fileBtnHtml(k.file);
      fb.classList.add("has");
    }
  }
}

// "탑승자 1(홍길동)" 처럼 사람을 특정해 부른다 — "1번째" 보다 알아보기 쉽다
function who(c, i) {
  const k = cards[i] || {};
  const mon = k.month ? `${fmtMonthKo(k.month)} ` : "";
  if (!c.repeatEnabled) return mon ? mon.trim() : "증빙";
  const pk = (entryFields(c).find((f) => f.role === "person") || {}).key;
  const nm = pk ? k.values && k.values[pk] : null;
  return `${mon}${c.repeatLabel || "대상자"} ${(k.slot || 0) + 1}${nm ? `(${nm})` : ""}`;
}

// 아직 안 채운 칸의 이름들 — "무엇을 더 해야 하는지" 알려주기 위한 것
function missingOf(c, k) {
  const out = [];
  entryFields(c).forEach((f) => {
    if (f.type === "file") {
      if (docMode(c)) docMissing(c, k).forEach((t) => out.push(t));
      else if (f.required && !k.file) out.push(f.label);
      return;
    }
    if (f.type === "checkbox") {
      if (f.required && !truthy(k.values[f.key])) out.push(f.label);
      return;
    }
    if (f.type === "radio" || f.type === "checkboxes") {
      if (f.required && !splitMulti(k.values[f.key]).length) out.push(f.label);
      return;
    }
    const v = k.values[f.key];
    if (f.required && !(v && String(v).trim())) out.push(f.label);
    else if (f.type === "number" && v && !(Number(v) > 0))
      out.push(`${f.label}(0보다 커야 해요)`);
  });
  return out;
}

function cardComplete(c, k) {
  const ok = entryFields(c).every((f) => {
    if (f.type === "file")
      return docMode(c) ? !docMissing(c, k).length : !f.required || !!k.file;
    const v = k.values[f.key];
    if (f.type === "checkbox") return !f.required || truthy(v);
    if (f.type === "radio" || f.type === "checkboxes")
      return !f.required || splitMulti(v).length > 0;
    if (f.required && !(v && String(v).trim())) return false;
    if (f.type === "number" && v && !(Number(v) > 0)) return false;
    return true;
  });
  if (!ok) return false;
  // 인당 한도를 넘긴 카드는 미완료로 본다
  const cap = capForEntry(c, k.values);
  const af = amountFieldOf(c);
  if (cap != null && af && af.scope !== "shared") {
    if ((Number(k.values[af.key]) || 0) > cap) return false;
  }
  return true;
}

// 숫자 입력칸 아래 한글 금액 갱신
function paintKo(root, ref, key, raw) {
  const el = (root || document).querySelector(`[data-ko="${ref}:${key}"]`);
  if (!el) return;
  const n = Number(raw);
  el.textContent = Number.isFinite(n) && n > 0 ? koWon(n) : "";
}

function refreshAll() {
  cards.forEach((_, i) => refresh(i));
  updateSubmitState();
}

function refresh(i) {
  const c = cat();
  // 한도 안내 — 카드별 인당 한도 초과가 우선, 없으면 팀 합계 초과를 모든 카드에 표시
  const af = amountFieldOf(c);
  const perPerson = af && af.scope !== "shared" ? hasPerPerson(c) : false;
  const byMonth = amountByMonth(c);
  cards.forEach((k, j) => {
    const o = $("#pco-" + j);
    if (!o) return;
    // 팀 합계는 그 카드가 속한 달 기준으로 본다
    const tCap = teamCap(c, k.month);
    const total = byMonth.get(k.month || null) || 0;
    const teamOver = tCap != null && total > tCap;
    const { cap, why } = perPerson
      ? capExplain(c, k.values)
      : { cap: null, why: null };
    const amt = af ? Number(k.values[af.key]) || 0 : 0;
    if (cap != null && amt > cap) {
      const basis = why && why !== "기본" ? `${why} 기준 ` : "";
      o.textContent =
        `${basis}1인 한도는 ${wonFull(cap)}인데 ${wonFull(amt)}을 입력하셨어요. ` +
        `${wonFull(amt - cap)} 초과입니다.`;
      o.classList.remove("hidden");
    } else if (teamOver) {
      // 절대 상한이 더 낮아 그쪽이 걸린 경우와, 인당 한도 합으로 정해진 경우를 구분
      const sumCaps = cards
        .filter((kk) => kk.month === k.month)
        .reduce((a2, kk) => a2 + (capForEntry(c, kk.values) || 0), 0);
      const byHard = c.limit && c.limit < sumCaps;
      o.textContent = byHard
        ? `팀 전체 한도 ${won(c.limit)}을 넘었어요. 입력 합계 ${won(total)} · ${won(total - tCap)} 초과입니다.`
        : `${c.repeatLabel || "대상자"}별 한도를 더한 팀 한도 ${won(tCap)}을 넘었어요. ` +
          `입력 합계 ${won(total)} · ${won(total - tCap)} 초과입니다.`;
      o.classList.remove("hidden");
    } else o.classList.add("hidden");
  });
  const s = $("#pcs-" + i);
  if (s) {
    const ok = cardComplete(c, cards[i]);
    const miss = ok ? [] : missingOf(c, cards[i]);
    // 다 채웠는데도 미완료면 한도 초과 때문이다 — "미완료" 로만 두면 이유를 알 수 없다
    const overOnly = !ok && !miss.length;
    s.textContent = ok
      ? "완료"
      : miss.length
        ? `${miss.length}개 남음`
        : "한도 초과";
    s.title = miss.length
      ? `아직 필요해요 — ${miss.join(", ")}`
      : overOnly
        ? "1인 한도를 넘었어요. 아래 안내를 확인해주세요."
        : "";
    s.className = "pc-status " + (ok ? "done" : overOnly ? "over" : "");
  }
  const fn = $("#pcf-" + i);
  if (fn) fn.innerHTML = fileNamePreviewHtml(c, i);
  autoReuse(c, i); // 이름이 정해지면 대상자별 서류도 불러온다
  updateSubmitState();
}

$("#submitBtn").addEventListener("click", () => {
  $("#formErr").textContent = "";
  const c = cat();
  if (!sharedComplete(c)) {
    const miss = sharedFields(c)
      .filter(
        (f) =>
          f.required &&
          !(sharedVals[f.key] && String(sharedVals[f.key]).trim()),
      )
      .map((f) => f.label);
    return ($("#formErr").textContent = miss.length
      ? `${miss.join(", ")}을(를) 입력해주세요.`
      : "공통 항목을 입력해주세요.");
  }
  const af0 = amountFieldOf(c);
  for (let i = 0; i < cards.length; i++) {
    const { cap, why } = capExplain(c, cards[i].values);
    const amt =
      af0 && af0.scope !== "shared" ? Number(cards[i].values[af0.key]) || 0 : 0;
    if (cap != null && amt > cap) {
      const basis = why && why !== "기본" ? `${why} 기준 ` : "";
      return ($("#formErr").textContent =
        `${who(c, i)}의 금액이 1인 한도를 넘었습니다.\n` +
        `${basis}1인 한도는 ${wonFull(cap)}인데 ${wonFull(amt)}을 입력하셨어요. (${wonFull(amt - cap)} 초과)`);
    }
    if (!cardComplete(c, cards[i])) {
      const miss = missingOf(c, cards[i]);
      return ($("#formErr").textContent = miss.length
        ? `${who(c, i)}: ${miss.join(", ")}을(를) 입력해주세요.`
        : `${who(c, i)} 입력을 완료해주세요.`);
    }
  }
  const overs0 = teamOvers(c);
  if (overs0.length) {
    const o = overs0[0];
    return ($("#formErr").textContent =
      `${o.month ? fmtMonthKo(o.month) + " " : ""}한도 초과: 합계 ${won(o.total)} (최대 ${won(o.cap)})`);
  }

  // 확인 모달
  const rows = [
    ["선정팀", esc(TEAM.name)],
    ["제출항목", `${window.catIcon ? catIcon(c.id) : ""}${esc(c.label)}`],
  ];
  sharedFields(c).forEach((f) =>
    rows.push([esc(f.label), esc(fmtVal(f, sharedVals[f.key]))]),
  );
  // (아래 대상자 블록은 HTML 조각을 만들므로 위와 달리 esc 를 개별 적용한다)
  cards.forEach((k, i) => {
    // 값만 점으로 이어 붙이면 "홍길동 · 왕복 아님 · 450,000원 · 보딩패스" 처럼
    // 무엇이 무엇인지 알 수 없다. 항목 이름을 함께 보여준다.
    const bits = entryFields(c)
      .filter((f) => f.type !== "file")
      .map((f) => {
        const v = fmtVal(f, k.values[f.key]);
        if (!v || v === "—") return "";
        return `<span class="kv-item"><em>${esc(f.label)}</em>${esc(v)}</span>`;
      })
      .filter(Boolean);
    if (docMode(c)) {
      const n = allDocFiles(k).length;
      const pages = allDocFiles(k).reduce((a, f) => a + (f._pages || 0), 0);
      bits.push(
        `<span class="kv-item"><em>첨부</em>PDF ${n}개${pages ? `(${pages}쪽)` : ""} → 하나로 합쳐 제출</span>`,
      );
    } else if (k.file)
      bits.push(
        `<span class="kv-item"><em>첨부</em>${esc(k.file.name)}</span>`,
      );
    rows.push([
      c.repeatEnabled ? `${esc(c.repeatLabel)} ${i + 1}` : "제출 내용",
      bits.join(""),
    ]);
    if (fileFieldOf(c))
      rows.push([
        "저장될 파일명",
        `<span class="kv-file">${esc(storedNameOf(c, i))}</span>`,
      ]);
  });
  $("#confirmKv").innerHTML = rows
    .map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`)
    .join("");
  const un = $("#uploadNote");
  if (un) {
    un.classList.add("hidden");
    un.innerHTML = "";
  } // 재시도 시 이전 안내 제거

  // 같은 파일이 여러 명에게 붙어 있으면 마지막으로 한 번 더 묻는다
  const dw = $("#dupWarn");
  const dupes = duplicateFiles();
  if (dw) {
    if (dupes.size) {
      dw.innerHTML =
        `<div class="dw-head">${window.ICONS ? ICONS.alert : ""}<b>올리신 PDF가 서로 같은 파일이에요</b></div>` +
        `<ul>${[...dupes]
          .map(
            ([name, whoList]) =>
              `<li>${esc(whoList.join(", "))}에 <b>${esc(name.replace(/^.* — /, ""))}</b> 이(가) 똑같이 올라갔어요.</li>`,
          )
          .join("")}</ul>` +
        (docMode(cat())
          ? `<p>같은 파일이 두 칸에 들어가면 합본 PDF에 같은 쪽이 두 번 들어가요.
               칸마다 다른 서류를 올려야 한다면 취소하고 그 칸의 파일을 다시 골라주세요.</p>`
          : `<p>맞게 올리신 거라면 그대로 제출하셔도 됩니다.
               사람마다 증빙이 다르다면 취소하고 파일을 다시 골라주세요.</p>`);
      dw.classList.remove("hidden");
    } else {
      dw.classList.add("hidden");
      dw.innerHTML = "";
    }
  }
  $("#confirmModal").classList.add("show");
});
function fmtVal(f, v) {
  // 체크박스는 빈 값도 "아니오"라는 뜻이라 "—" 로 뭉개지 않는다
  // 체크 안 한 상태의 이름을 필드에 지정해두면 그대로 쓴다 (예: 왕복 ↔ 편도)
  if (f.type === "checkbox")
    return truthy(v) ? f.label : f.offLabel || `${f.label} 아니오`;
  if (f.type === "checkboxes") return splitMulti(v).join(", ") || "—";
  if (v == null || v === "") return "—";
  if (f.type === "number") return wonFull(v);
  return v;
}
$("#cancelBtn").addEventListener("click", () =>
  $("#confirmModal").classList.remove("show"),
);

// ---- 큰 파일 업로드 ----
// Vercel Functions 는 요청 본문이 4.5MB 를 넘으면 함수에 닿기 전에 끊는다(요금제 무관).
// 그래서 파일은 브라우저에서 Vercel Blob 으로 직접 올리고, 서버에는 그 주소만 보낸다.
// 서버가 Blob → 구글드라이브로 옮기므로 최종 저장 위치는 지금과 같다.
function setUploadProgress(msg, pct) {
  const btn = $("#confirmBtn");
  btn.innerHTML =
    `<span class="spinner"></span>${msg}` +
    (pct != null ? ` <b>${Math.round(pct)}%</b>` : "");
  // 진행률만 돌면 "사이트가 멈춘 건가?" 싶어진다. 무슨 일이 일어나는지 같이 알려준다.
  const note = $("#uploadNote");
  if (!note) return;
  const n = cards.filter((k) => k.file).length;
  const bytes = cards.reduce((a, k) => a + (k.file ? k.file.size : 0), 0);
  note.innerHTML =
    `<b>업로드 중입니다. 창을 닫지 말아주세요.</b>` +
    (n
      ? `<span>파일 ${n}개(${fileSize(bytes)})를 하나씩 차례로 올리는 중이라 시간이 걸려요.
         진행률이 멈춘 것처럼 보여도 정상입니다.</span>`
      : "");
  note.classList.remove("hidden");
}

// 브라우저 → Vercel Blob 직접 업로드 한 건
function blobUpload(file, onPct) {
  // 경로는 팀 폴더 안으로 고정 — 서버가 이 접두사를 확인해 다른 팀 파일 가로채기를 막는다
  const rand = Math.random().toString(36).slice(2, 10);
  const safe = file.name.replace(/[^\w.\-가-힣 ()]/g, "_").slice(-120);
  const pathname = `stage/${TEAM.id}/${Date.now()}-${rand}-${safe}`;
  return window.VercelBlob.upload(pathname, file, {
    access: "private",
    handleUploadUrl: `/api/t/${encodeURIComponent(TOKEN)}/upload-token`,
    onUploadProgress: (p) => onPct(p.percentage),
  });
}

async function stageFiles(c) {
  if (!window.VercelBlob || !window.VercelBlob.upload) return null; // SDK 미로딩 → 기존 방식
  const withFiles = cards.map((k, i) => ({ k, i })).filter((x) => x.k.file);
  if (!withFiles.length) return [];
  const staged = [];
  for (let n = 0; n < withFiles.length; n++) {
    const { k, i } = withFiles[n];
    const who = c.repeatEnabled ? `${c.repeatLabel} ${i + 1}` : "증빙";
    const many = withFiles.length > 1 ? ` (${n + 1}/${withFiles.length})` : "";
    setUploadProgress(`${who} 업로드 중${many}`, 0);
    const res = await blobUpload(k.file, (pct) =>
      setUploadProgress(`${who} 업로드 중${many}`, pct),
    );
    staged.push({
      url: res.url,
      index: i,
      name: k.file.name,
      size: k.file.size,
    });
  }
  return staged;
}

// 업로드 도중 새로고침/닫기를 막는다.
// "창을 닫지 마세요" 라고 써 두기만 하면 실수로 닫았을 때 100MB 를 다시 올려야 한다.
let uploading = false;
window.addEventListener("beforeunload", (e) => {
  if (!uploading) return;
  e.preventDefault();
  e.returnValue = "";
});

$("#confirmBtn").addEventListener("click", async () => {
  const c = cat();
  const btn = $("#confirmBtn");
  btn.disabled = true;
  $("#cancelBtn").disabled = true;
  uploading = true;
  setUploadProgress("준비 중...");
  try {
    // ⓪ 자료별로 올린 PDF 를 대상자마다 한 파일로 합친다 (체크리스트 항목만)
    await mergeDocs(c);
    // ① 파일을 Blob 으로 직접 올린다 (실패하면 기존 방식으로 되돌아감)
    let staged = null;
    try {
      staged = await stageFiles(c);
    } catch (e) {
      console.warn("[upload] 직접 업로드 실패, 기존 방식으로 시도:", e.message);
      staged = null;
    }

    // ② 폼 데이터 전송 — staged 가 있으면 파일 대신 주소만 보낸다
    const fd = new FormData();
    fd.append("categoryId", c.id);
    fd.append("shared", JSON.stringify(sharedVals));
    fd.append(
      "entries",
      JSON.stringify(cards.map((_, i) => entryValues(c, i))),
    );
    if (docMode(c)) fd.append("docs", JSON.stringify(cards.map((k) => k.layout || null)));
    if (staged && staged.length) {
      fd.append("staged", JSON.stringify(staged));
      setUploadProgress("드라이브로 옮기는 중...");
    } else {
      cards.forEach((k) => {
        if (k.file) fd.append("files", k.file);
      });
      setUploadProgress("업로드 중...");
    }

    const r = await fetch(`/api/t/${encodeURIComponent(TOKEN)}/submit`, {
      method: "POST",
      body: fd,
    });
    const d = await safeJson(r);
    if (!r.ok) throw new Error(d.error || "제출 실패");
    $("#confirmModal").classList.remove("show");
    $("#ws").classList.add("hidden");
    $("#done").classList.remove("hidden");
    $("#doneMsg").textContent =
      `${TEAM.name} · ${c.label} · ${d.count}건 저장 완료`;
    rememberSuggest(c); // 다음 제출 때 자동완성 후보로
    const k = draftKey();
    if (k) localStorage.removeItem(k); // 제출 완료 → 임시저장 비움
    loadProgress(); // 진행률 갱신
  } catch (e) {
    $("#confirmModal").classList.remove("show");
    $("#formErr").textContent = e.message;
    // 모달이 닫히면 에러가 화면 밖일 수 있다 — 보이는 곳까지 데려간다
    $("#formErr").scrollIntoView({ block: "center", behavior: "smooth" });
    toast(e.message, "bad");
  } finally {
    uploading = false;
    btn.disabled = false;
    $("#cancelBtn").disabled = false;
    btn.textContent = "제출";
  }
});

$("#againBtn").addEventListener("click", () => {
  $("#done").classList.add("hidden");
  $("#ws").classList.remove("hidden");
  goTab("submit");
  syncCategory();
});

// ===== 마이페이지 — 팀 프로필 · 팀원 명단 =====
// 팀이 직접 적고 고치는 곳. 저장하면 관리자 [팀 관리]에 변경 알림이 뜬다.
let MEMBERS = [];
let REQUESTS = []; // 살아 있는 변경 권한 요청 (대기 중 + 승인됨)
let LOCKED = false; // 명단 확정 — 사무국 승인 없이는 못 고친다
let membersLoaded = false;
const INSURED_KO = { yes: "가입", no: "미가입", unknown: "미선택" };
const KIND_KO = {
  add: "추가",
  update: "정보 수정",
  delete: "삭제",
  budget: "사업비 계획서 수정",
};

// 이 팀원이 본 사업에서 받는 금전 수혜. 여러 개를 함께 받을 수 있다.
// 열쇠는 server.js 의 BENEFITS 와 같아야 한다.
const BENEFITS = [
  { key: "airfare", label: "항공권" },
  { key: "stay", label: "체류비" },
  { key: "payroll", label: "인건비", sub: "기술사업화지원금" },
];

// 인건비를 받으면 4대보험 가입이 필수다 — 미가입자일 수 없다.
// 두 칸이 어긋난 상태면 무엇이 문제인지 한 문장으로 돌려주고, 아니면 null.
// (서버 payrollInsuredError 와 같은 규칙이다. 서버는 저장을 거부하고, 여기서는 그 전에 짚어준다.)
function payrollConflict(insured, benefits) {
  if (!benefits.includes("payroll")) return null;
  if (insured === "yes") return null;
  return insured === "no"
    ? {
        title: "인건비는 4대보험 가입자만 받을 수 있습니다",
        message:
          "<b>인건비(기술사업화지원금)</b>를 받는 팀원은 <b>4대보험 가입이 필수</b>입니다.<br />" +
          "지금 이 팀원은 <b>4대보험 미가입</b>으로 되어 있어 이대로는 저장할 수 없습니다.",
        // 막다른 길로 두지 않는다 — 빠져나갈 두 길을 그대로 버튼으로 준다
        confirmText: "4대보험을 [가입]으로 변경",
        cancelText: "인건비 체크 해제",
      }
    : {
        title: "4대보험 가입여부를 먼저 골라주세요",
        message:
          "<b>인건비(기술사업화지원금)</b>를 고르셨습니다. 이 항목은 <b>4대보험 가입자</b>만 받을 수 있어,<br />" +
          "가입여부를 고르지 않은 채로는 저장할 수 없습니다.",
        confirmText: "4대보험을 [가입]으로 변경",
        cancelText: "인건비 체크 해제",
      };
}

// 서버가 내려준 한 덩어리를 화면 상태에 그대로 옮긴다 (세 곳이 어긋나지 않게 한 함수로)
function applyMemberPayload(d) {
  if (d.members) MEMBERS = d.members;
  if (d.requests) REQUESTS = d.requests;
  if (d.locked != null) LOCKED = !!d.locked;
}

// 이 팀원(또는 팀 전체)에 걸린 요청 찾기. memberId 가 없으면 '추가' 요청 자리.
// 반려된 건은 따로 찾는다 — 진행 중인 요청과 섞이면 "요청 중" 표시가 어긋난다.
const sameSlot = (r, kind, memberId) =>
  r.kind === kind && String(r.memberId || "") === String(memberId || "");
function reqFor(kind, memberId) {
  return REQUESTS.find(
    (r) => r.status !== "rejected" && sameSlot(r, kind, memberId),
  );
}
function rejectedFor(kind, memberId) {
  return REQUESTS.find(
    (r) => r.status === "rejected" && sameSlot(r, kind, memberId),
  );
}
// 이 카드를 지금 고칠 수 있나 — 잠기지 않았거나, 이 카드에 쓸 수 있는 승인이 있을 때
function canEdit(m) {
  if (!LOCKED) return true;
  const up = reqFor("update", m.id);
  const add = reqFor("add", m.id); // 승인받아 방금 만든 빈 카드
  return !!(
    (up && up.status === "approved") ||
    (add && add.status === "approved")
  );
}
function canDelete(m) {
  if (!LOCKED) return true;
  const del = reqFor("delete", m.id);
  const add = reqFor("add", m.id);
  return !!(
    (del && del.status === "approved") ||
    (add && add.status === "approved")
  );
}

// 이름은 국문이 원칙이고 외국인만 예외다. 막지는 않고 옆에 조용히 짚어준다.
const HANGUL = /[가-힣ㄱ-ㅎㅏ-ㅣ]/;
const NON_KO_NAME = /[A-Za-z]/;
function nameHintText(v) {
  const s = (v || "").trim();
  if (!s || HANGUL.test(s)) return "";
  // 안내(국문으로 적어주세요)와 같은 말을 두 줄로 반복하지 않는다 —
  // 이미 국문이 아닌 상태이므로, 그게 의도한 것인지만 되묻는다.
  return NON_KO_NAME.test(s)
    ? "국문이 아닙니다. 외국인 팀원이 맞다면 그대로 두세요."
    : "";
}

function renderTeamProfile() {
  const box = $("#teamProfile");
  if (!box || !TEAM) return;
  const rows = [
    ["팀명", esc(TEAM.name)],
    [
      "거주국가",
      TEAM.country ? esc(TEAM.country) : '<span class="muted">미입력</span>',
    ],
    [
      "선정 연도",
      TEAM.year ? `${TEAM.year}년` : '<span class="muted">미입력</span>',
    ],
    ["팀 인원", `<b>${MEMBERS.length}명</b>`],
  ];
  box.innerHTML = rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("");
}

// 요청 상태를 카드 위에 한 줄로 알린다 — 지금 무엇을 기다리는지 바로 보이게
function reqBannerHtml(r) {
  if (!r) return "";
  const what = KIND_KO[r.kind] || "변경";
  if (r.status === "pending")
    // 문장은 통째로 한 조각이어야 한다 — <b> 와 뒷말을 나눠 두면
    // 각각이 flex 항목이 되어 '요청' 과 '을' 사이가 벌어진다
    return `<div class="mc-req wait" data-reqid="${esc(r.id)}">
        <span class="mc-req-msg"><b>${what} 권한 요청</b>을 KTP운영사무국이 확인하고 있습니다.</span>
        <button class="btn ghost sm" type="button" data-reqcancel>요청 취소</button>
      </div>`;
  if (r.status === "approved")
    return `<div class="mc-req ok">
        <b>${what} 권한이 승인되었습니다.</b>
        ${r.decisionNote ? `<span class="mc-req-note">${esc(r.decisionNote)}</span>` : ""}
        <span class="mc-req-hint">한 번 ${what}하면 다시 잠깁니다.</span>
      </div>`;
  // 반려는 사유가 본문이다 — 이걸 못 보면 팀은 같은 요청을 그대로 다시 보낸다
  if (r.status === "rejected")
    return `<div class="mc-req no" data-reqid="${esc(r.id)}">
        <b>${what} 권한 요청이 반려되었습니다.</b>
        <button class="btn ghost sm" type="button" data-reqcancel>확인</button>
        <span class="mc-req-note">${esc(r.decisionNote || "사유가 적혀 있지 않습니다.")}</span>
      </div>`;
  return "";
}

// 국가코드는 직접 적는 대신 국기·국가명과 함께 고른다. (+1 처럼 나라가 겹치는 번호가 있어
// 저장은 ISO 2글자로 하고, 국제전화번호는 고른 나라에서 따라온다.)
function countrySelectHtml(m, ro) {
  const CO = window.COUNTRIES;
  if (!CO)
    return `<input type="text" data-f="phoneCc" value="${esc(m.phoneCc)}" placeholder="+82" maxlength="8"${ro} />`;
  const picked = CO.resolve(m.phoneCountry, m.phoneCc);
  const opts = CO.list
    .map(
      (c) =>
        `<option value="${c.code}" data-short="${c.flag} ${c.dial}" data-find="${c.code.toLowerCase()}"${
          picked && picked.code === c.code ? " selected" : ""
        }>${c.label}</option>`,
    )
    .join("");
  return `<select data-f="phoneCountry" data-search="1" data-search-placeholder="국가명 검색"${ro}>
      <option value="" data-short="국가 선택">국가를 고르세요</option>${opts}</select>`;
}

function memberCardHtml(m, i) {
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  const name = `ins-${m.id}`;
  const editable = canEdit(m);
  const deletable = canDelete(m);
  const ro = editable ? "" : " disabled";
  const title = m.name
    ? esc(m.name)
    : '<span class="muted">이름을 적어주세요</span>';
  const badge =
    m.insured === "unknown"
      ? '<span class="mc-badge none">4대보험 미선택</span>'
      : `<span class="mc-badge ${m.insured === "yes" ? "on" : "off"}">4대보험 ${INSURED_KO[m.insured]}</span>`;
  const opt = (v) => `<label class="optbtn">
        <input type="radio" name="${name}" data-f="insured" value="${v}" ${m.insured === v ? "checked" : ""}${ro} />
        <span>${INSURED_KO[v]}</span></label>`;
  // 금전 수혜 항목 — 여러 개를 함께 고를 수 있어 체크박스다
  const have = Array.isArray(m.benefits) ? m.benefits : [];
  const ben = (b) => `<label class="optbtn">
        <input type="checkbox" data-ben="${b.key}" value="${b.key}" ${have.includes(b.key) ? "checked" : ""}${ro} />
        <span>${esc(b.label)}${b.sub ? `<em class="opt-sub">${esc(b.sub)}</em>` : ""}</span></label>`;

  // 잠긴 카드의 머리 버튼은 "요청" 이 된다. 대기 중이면 다시 못 누른다.
  const upReq = reqFor("update", m.id);
  const delReq = reqFor("delete", m.id);
  const headBtns = !LOCKED
    ? `<button class="btn ghost sm icon-btn danger mc-del" type="button" data-del data-tip="이 팀원 삭제">${ic("trash")}</button>`
    : `${
        editable
          ? ""
          : `<button class="btn ghost sm mc-ask" type="button" data-ask="update"${upReq ? " disabled" : ""}>
               ${ic("edit")}<span>${upReq ? "수정 요청 중" : "수정 요청"}</span></button>`
      }
       ${
         deletable
           ? `<button class="btn ghost sm icon-btn danger mc-del" type="button" data-del data-tip="이 팀원 삭제">${ic("trash")}</button>`
           : `<button class="btn ghost sm mc-ask danger" type="button" data-ask="delete"${delReq ? " disabled" : ""}>
               ${ic("trash")}<span>${delReq ? "삭제 요청 중" : "삭제 요청"}</span></button>`
       }`;

  const banners = [
    reqBannerHtml(reqFor("add", m.id)),
    reqBannerHtml(upReq),
    reqBannerHtml(delReq),
    reqBannerHtml(rejectedFor("update", m.id)),
    reqBannerHtml(rejectedFor("delete", m.id)),
  ].join("");

  const hint = nameHintText(m.name);
  return `<div class="member-card${editable ? "" : " locked"}" data-id="${esc(m.id)}">
    <div class="mc-head">
      <span class="mc-no">${i + 1}</span>
      <b class="mc-title">${title}</b>
      ${badge}
      ${LOCKED && !editable ? `<span class="mc-lock" data-tip="사무국 승인 후 고칠 수 있습니다">${ic("lock") || ""}잠김</span>` : ""}
      ${headBtns}
    </div>
    ${banners}
    <div class="mc-grid">
      <label><span class="fld-head">이름</span>
        <input type="text" data-f="name" value="${esc(m.name)}" placeholder="예: 홍길동" maxlength="60"${ro} />
        <small class="fld-note${hint ? " hidden" : ""}" data-namenote>외국인 팀원이 아니라면 <b>국문(한글)</b>으로 적어주세요.</small>
        <small class="fld-warn${hint ? "" : " hidden"}" data-namewarn>${esc(hint)}</small></label>
      <label><span class="fld-head">직책</span>
        <input type="text" data-f="jobTitle" value="${esc(m.jobTitle)}" placeholder="예: 대표 · CTO · 디자이너" maxlength="60"${ro} /></label>
      <label class="mc-wide"><span class="fld-head">이메일</span>
        <input type="email" data-f="email" value="${esc(m.email)}" placeholder="예: hong@example.com" maxlength="120"${ro} />
        ${m.contact && !m.email && !m.phone ? `<small class="fld-note">이전에 적으신 연락처: <b>${esc(m.contact)}</b> — 이메일과 전화번호로 나눠 다시 적어주세요.</small>` : ""}</label>
      <div class="fld-phone mc-wide">
        <span class="fld-head">전화번호</span>
        <div class="phone-row">
          <label class="ph-cc"><span class="ph-cap">국가</span>
            ${countrySelectHtml(m, ro)}</label>
          <label class="ph-area"><span class="ph-cap">지역번호</span>
            <input type="text" data-f="phoneArea" value="${esc(m.phoneArea)}" placeholder="010" maxlength="8"${ro} /></label>
          <label class="ph-num"><span class="ph-cap">전화번호</span>
            <input type="text" data-f="phoneNum" value="${esc(m.phoneNum)}" placeholder="1234-5678" maxlength="20"${ro} /></label>
        </div>
        <small class="fld-note">나라를 고르면 국가코드가 따라옵니다. 한국 휴대폰이면 지역번호 <b>010</b>, 번호 <b>1234-5678</b>.</small>
      </div>
      <div class="fld-optgroup" role="radiogroup" aria-label="4대보험 가입여부">
        <span class="fld-head">4대보험 가입여부</span>
        <div class="optbtns">${opt("yes")}${opt("no")}</div>
      </div>
      <label class="mc-wide mc-noins${m.insured === "no" ? "" : " hidden"}" data-noins>
        <span class="fld-head">4대보험 미가입 사유 <em class="req">필수</em></span>
        <textarea data-f="insuredReason" rows="2" maxlength="500"
          placeholder="예: 프리랜서 계약직이라 가입 대상이 아닙니다 / 해외 거주 원격 근무자입니다"${ro}>${esc(m.insuredReason)}</textarea></label>
      <div class="fld-optgroup mc-wide mc-ben" role="group" aria-label="본 사업에서 받는 금전 수혜">
        <span class="fld-head">본 사업에서 받는 금전 수혜
          <em class="opt-hint">해당되는 것을 모두 고르세요</em></span>
        <div class="optbtns">${BENEFITS.map(ben).join("")}</div>
        <small class="fld-note">인건비(기술사업화지원금)는 <b>4대보험 가입자</b>만 받을 수 있습니다.</small>
        <small class="fld-warn hidden" data-benwarn></small>
      </div>
      <label class="mc-wide"><span class="fld-head">담당 업무 · 직무 범위</span>
        <textarea data-f="workScope" rows="3" maxlength="1000"
          placeholder="어떤 역할을 맡고 있는지 적어주세요. 예: 백엔드 서버 개발 및 데이터 파이프라인 운영"${ro}>${esc(m.workScope)}</textarea></label>
    </div>
    <div class="mc-foot">
      <span class="mc-state"></span>
      ${editable ? '<button class="btn primary sm" type="button" data-save disabled>저장</button>' : ""}
    </div>
  </div>`;
}

// 명단 전체의 잠금 상태 + '추가' 요청 상태를 명단 위에 알린다
function renderRosterBanner() {
  const box = $("#rosterState");
  if (!box) return;
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  // 반려된 '추가' 요청은 어느 카드에도 속하지 않으므로 여기서 사유를 보여준다
  const rejected = reqBannerHtml(rejectedFor("add", null));

  if (!LOCKED) {
    // 아직 잠기지 않았다 = 최초 등록 중. 지금은 자유롭게 적을 수 있다는 걸 알려준다.
    box.innerHTML = `<div class="roster-state free">${ic("users")}
      <div><b>지금은 명단을 자유롭게 등록·수정할 수 있습니다.</b>
      <span>KTP운영사무국이 명단을 확정하면, 이후 변경은 승인을 받아야 합니다.</span></div></div>${rejected}`;
  } else {
    const add = reqFor("add", null);
    box.innerHTML = `<div class="roster-state locked">${ic("lock")}
      <div><b>명단이 확정되어 잠겨 있습니다.</b>
      <span>팀원 추가·삭제·정보 수정은 KTP운영사무국에 사유와 함께 요청하고, 승인을 받은 뒤에 할 수 있습니다.
      ${add && add.status === "pending" ? "지금 <b>추가 권한 요청</b>이 승인 대기 중입니다." : ""}
      ${add && add.status === "approved" ? "<b>추가 권한이 승인되었습니다.</b> 팀원 1명을 등록할 수 있습니다." : ""}
      </span></div></div>${rejected}`;
  }
  bindRequestCancels(box);
}

// [요청 취소] · 반려 [확인] — 카드 안에도, 명단 위 배너에도 같은 버튼이 있다
function bindRequestCancels(root) {
  root
    .querySelectorAll("[data-reqcancel]")
    .forEach((b) =>
      b.addEventListener("click", () =>
        cancelRequest(b.closest("[data-reqid]").dataset.reqid),
      ),
    );
}

// 명단 위 버튼은 잠금 상태에 따라 [팀원 추가] ↔ [추가 권한 요청] 으로 바뀐다
function renderAddButton() {
  const btn = $("#addMemberBtn");
  if (!btn) return;
  const add = reqFor("add", null);
  btn.disabled = false;
  btn.dataset.mode = "add";
  if (!LOCKED || (add && add.status === "approved")) {
    btn.textContent = "＋ 팀원 추가";
    btn.className = "btn primary sm";
    return;
  }
  if (add && add.status === "pending") {
    btn.textContent = "추가 권한 요청 중";
    btn.className = "btn ghost sm";
    btn.disabled = true;
    return;
  }
  btn.textContent = "＋ 팀원 추가 권한 요청";
  btn.className = "btn primary sm";
  btn.dataset.mode = "ask";
}

function renderMembers() {
  const box = $("#memberList");
  if (!box) return;
  $("#memberCount").textContent = `${MEMBERS.length}명`;
  renderTeamProfile();
  renderRosterBanner();
  renderAddButton();
  box.innerHTML = MEMBERS.length
    ? MEMBERS.map(memberCardHtml).join("")
    : `<div class="empty">아직 등록된 팀원이 없습니다. <b>＋ 팀원 추가</b>로 명단을 적어주세요.</div>`;
  box.querySelectorAll(".member-card").forEach(bindMemberCard);
}

// 카드 하나에 필요한 동작만 붙인다. 저장할 때 목록 전체를 다시 그리면
// 옆 카드에 적던 내용과 커서를 잃으므로, 그 카드만 손본다.
function bindMemberCard(card) {
  const id = card.dataset.id;
  const saveBtn = card.querySelector("[data-save]");
  const state = card.querySelector(".mc-state");
  const noIns = card.querySelector("[data-noins]");
  const nameInp = card.querySelector('input[data-f="name"]');
  const nameWarn = card.querySelector("[data-namewarn]");
  const nameNote = card.querySelector("[data-namenote]");

  const dirty = () => {
    if (!saveBtn) return;
    saveBtn.disabled = false;
    state.textContent = "저장하지 않은 변경";
    state.className = "mc-state warn";
  };
  card.querySelectorAll("[data-f], [data-ben]").forEach((el) => {
    el.addEventListener("input", dirty);
    el.addEventListener("change", dirty);
  });

  // 이름을 치는 동안 국문 안내를 켜고 끈다 (막지는 않는다 — 외국인 팀원이 있다)
  if (nameInp && nameWarn)
    nameInp.addEventListener("input", () => {
      const t = nameHintText(nameInp.value);
      nameWarn.textContent = t;
      nameWarn.classList.toggle("hidden", !t);
      // 둘은 같은 이야기라 한 번에 하나만 보인다
      if (nameNote) nameNote.classList.toggle("hidden", !!t);
    });

  // ---- 4대보험 ↔ 금전 수혜 항목 ----
  // 인건비는 4대보험 가입자만 받는다. 어느 칸을 먼저 건드리든 같은 곳에서 걸리도록
  // 지금 화면에 찍혀 있는 두 값을 읽어 한 함수로 판단한다.
  const insuredNow = () => {
    const on = card.querySelector('input[data-f="insured"]:checked');
    return on ? on.value : "unknown";
  };
  const benefitsNow = () =>
    [...card.querySelectorAll("input[data-ben]")]
      .filter((c) => c.checked)
      .map((c) => c.value);
  const payrollBox = card.querySelector('input[data-ben="payroll"]');
  const insuredYes = card.querySelector('input[data-f="insured"][value="yes"]');
  const benWarn = card.querySelector("[data-benwarn]");

  // 어긋난 채로 두면 저장할 때 막힌다 — 지금 그 자리에서 골라 풀게 한다.
  // 확인 = 4대보험을 [가입]으로 / 취소 = 인건비 체크 해제. 어느 쪽을 골라도 화면은 맞는 상태가 된다.
  async function resolvePayrollConflict() {
    const c = payrollConflict(insuredNow(), benefitsNow());
    if (benWarn) benWarn.classList.add("hidden");
    if (!c) return;
    const toInsured = await UI.confirm({
      title: c.title,
      message: c.message,
      confirmText: c.confirmText,
      cancelText: c.cancelText,
      icon: window.ICONS ? ICONS.alert : "",
    });
    if (toInsured) {
      if (insuredYes) insuredYes.checked = true;
      if (noIns) noIns.classList.add("hidden");
    } else if (payrollBox) {
      payrollBox.checked = false;
    }
    dirty();
  }

  // 4대보험 '미가입' 을 고르는 순간 사유 칸을 연다
  card.querySelectorAll('input[data-f="insured"]').forEach((r) =>
    r.addEventListener("change", () => {
      if (noIns) {
        const off = r.checked && r.value === "no";
        noIns.classList.toggle("hidden", !off);
        if (off) noIns.querySelector("textarea").focus();
      }
      // 인건비를 이미 체크해둔 팀원을 '미가입' 으로 바꾸는 경우도 여기서 걸린다
      resolvePayrollConflict();
    }),
  );
  // 반대 방향 — 미가입/미선택인 채로 인건비를 체크하는 경우
  if (payrollBox)
    payrollBox.addEventListener("change", () => {
      if (payrollBox.checked) resolvePayrollConflict();
    });

  if (saveBtn)
    saveBtn.addEventListener("click", async () => {
      const body = {};
      card
        .querySelectorAll("input[data-f], textarea[data-f], select[data-f]")
        .forEach((el) => {
          if (el.type === "radio") {
            if (el.checked) body.insured = el.value;
          } else body[el.dataset.f] = el.value;
        });
      // 수혜 항목은 체크박스 여러 개라 위 반복(칸 하나 = 값 하나)에 들어가지 않는다
      body.benefits = benefitsNow();
      // 국제전화번호는 고른 나라에서 따라온다 — 두 값이 어긋날 수 없게 여기서 채운다
      if (window.COUNTRIES && body.phoneCountry != null) {
        const c = COUNTRIES.byCode(body.phoneCountry);
        body.phoneCc = c ? c.dial : "";
      }
      // 인건비 ↔ 4대보험이 어긋나면 서버가 저장을 거부한다. 보내기 전에 여기서 풀게 한다.
      const conflict = payrollConflict(
        body.insured || "unknown",
        body.benefits,
      );
      if (conflict) {
        await resolvePayrollConflict();
        // 방금 고른 대로 화면이 바뀌었다 — 그 값으로 다시 눌러 저장하게 둔다
        state.textContent =
          "인건비와 4대보험을 맞췄습니다. [저장]을 다시 눌러주세요";
        state.className = "mc-state warn";
        return;
      }
      // 미가입 사유는 보내기 전에 여기서 먼저 잡는다 — 왕복 없이 그 칸을 짚어준다
      if (body.insured === "no" && !(body.insuredReason || "").trim()) {
        const ta = noIns && noIns.querySelector("textarea");
        if (ta) {
          ta.focus();
          ta.classList.add("shake");
          setTimeout(() => ta.classList.remove("shake"), 400);
        }
        state.textContent = "4대보험 미가입 사유를 적어주세요";
        state.className = "mc-state warn";
        return;
      }
      saveBtn.disabled = true;
      state.textContent = "저장 중…";
      state.className = "mc-state";
      try {
        const d = await memberApi(`/${encodeURIComponent(id)}`, "PATCH", body);
        applyMemberPayload(d);
        toast("저장되었습니다", "good");
        // 잠긴 팀은 저장과 동시에 권한이 소멸해 카드가 다시 잠긴다 — 통째로 다시 그린다
        if (LOCKED) return renderMembers();
        // 머리글(이름·보험 배지)과 인원수만 새로 칠한다
        const m = MEMBERS.find((x) => String(x.id) === String(id));
        if (m) {
          card.querySelector(".mc-title").innerHTML = m.name
            ? esc(m.name)
            : '<span class="muted">이름을 적어주세요</span>';
          const b = card.querySelector(".mc-badge");
          b.className =
            "mc-badge " +
            (m.insured === "unknown"
              ? "none"
              : m.insured === "yes"
                ? "on"
                : "off");
          b.textContent =
            m.insured === "unknown"
              ? "4대보험 미선택"
              : `4대보험 ${INSURED_KO[m.insured]}`;
        }
        $("#memberCount").textContent = `${MEMBERS.length}명`;
        renderTeamProfile();
        state.textContent = "저장됨";
        state.className = "mc-state ok";
      } catch (e) {
        saveBtn.disabled = false;
        state.textContent = e.message || "저장하지 못했습니다";
        state.className = "mc-state warn";
      }
    });

  const delBtn = card.querySelector("[data-del]");
  if (delBtn)
    delBtn.addEventListener("click", async () => {
      const m = MEMBERS.find((x) => String(x.id) === String(id));
      const who = m && m.name ? m.name : "이 팀원";
      const ok = await UI.confirm({
        title: "팀원 삭제",
        message: `${esc(who)} 님을 명단에서 지울까요? 되돌릴 수 없습니다.`,
        confirmText: "삭제",
        danger: true,
        icon: window.ICONS ? ICONS.trash : "",
      });
      if (!ok) return;
      try {
        const d = await memberApi(`/${encodeURIComponent(id)}`, "DELETE");
        applyMemberPayload(d);
        renderMembers();
        toast("팀원이 삭제되었습니다", "good");
      } catch (e) {
        toast(e.message || "삭제하지 못했습니다", "bad");
      }
    });

  // 잠긴 카드의 [수정 요청] · [삭제 요청]
  card
    .querySelectorAll("[data-ask]")
    .forEach((b) =>
      b.addEventListener("click", () => askPermission(b.dataset.ask, id)),
    );
  bindRequestCancels(card);
}

// ---- 변경 권한 요청 ----
// 팀이 사유를 적어 보내면 사무국이 승인·반려한다. 승인은 1회용이다.
async function askPermission(kind, memberId) {
  const m = MEMBERS.find((x) => String(x.id) === String(memberId));
  const who = m ? m.name || "이름 미입력" : "";
  const what = KIND_KO[kind] || "변경";
  const reason = await UI.reason({
    title: `팀원 ${what} 권한 요청`,
    message: memberId
      ? `<b>${esc(who)}</b> 님의 정보를 ${what}하려는 이유를 적어주세요. KTP운영사무국이 확인 후 승인합니다.`
      : `팀원을 추가하려는 이유를 적어주세요. KTP운영사무국이 확인 후 승인합니다.`,
    label: "요청 사유",
    placeholder:
      kind === "add"
        ? "예: 6월 1일자로 백엔드 개발자 1명이 합류했습니다."
        : kind === "delete"
          ? "예: 5월 31일자로 퇴사하여 명단에서 제외합니다."
          : "예: 직책이 변경되어 수정이 필요합니다.",
    confirmText: "요청 보내기",
    minLength: 5,
    danger: kind === "delete",
    icon: window.ICONS ? ICONS[kind === "delete" ? "trash" : "edit"] : "",
  });
  if (reason == null) return;
  try {
    const d = await memberApi(
      "",
      "POST",
      { kind, memberId, reason },
      "requests",
    );
    applyMemberPayload(d);
    renderMembers();
    toast("요청을 보냈습니다. 사무국 승인을 기다려주세요.", "good");
  } catch (e) {
    toast(e.message || "요청을 보내지 못했습니다", "bad");
  }
}

async function cancelRequest(reqId) {
  const r = REQUESTS.find((x) => String(x.id) === String(reqId));
  // 반려 안내의 [확인]은 그냥 치우는 동작이라 되묻지 않는다
  if (!r || r.status !== "rejected") {
    const ok = await UI.confirm({
      title: "요청 취소",
      message: "사무국에 보낸 요청을 거둬들일까요?",
      confirmText: "요청 취소",
    });
    if (!ok) return;
  }
  try {
    const d = await memberApi(
      `/${encodeURIComponent(reqId)}`,
      "DELETE",
      null,
      "requests",
    );
    applyMemberPayload(d);
    renderMembers();
    if (!r || r.status !== "rejected") toast("요청을 취소했습니다", "good");
  } catch (e) {
    toast(e.message || "취소하지 못했습니다", "bad");
  }
}

// what: 'members'(기본) | 'requests' — 명단과 권한 요청이 같은 응답을 돌려주므로 창구를 하나로 둔다
async function memberApi(path, method, body, what) {
  const base = what === "requests" ? "member-requests" : "members";
  const r = await fetch(
    `/api/t/${encodeURIComponent(TOKEN)}/${base}${path || ""}`,
    {
      method: method || "GET",
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    },
  );
  const d = await safeJson(r);
  if (!r.ok) throw new Error(d.error || "요청을 처리하지 못했습니다.");
  return d;
}

async function loadMembers(force) {
  if (membersLoaded && !force) return;
  const box = $("#memberList");
  if (box && !membersLoaded)
    box.innerHTML = '<div class="empty">불러오는 중…</div>';
  try {
    const d = await memberApi("");
    applyMemberPayload(d);
    membersLoaded = true;
    renderMembers();
  } catch (e) {
    if (box) box.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

function meRailHtml() {
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  return `<div class="rail-card">
    <h3>${ic("users")}<span>무엇을 적나요</span></h3>
    <ul class="tp-list plain">
      <li><span>이름 · 직책</span></li>
      <li><span>이메일 · 전화번호</span></li>
      <li><span>4대보험 가입여부 (미가입이면 사유)</span></li>
      <li><span>본 사업에서 받는 금전 수혜 (항공권 · 체류비 · 인건비)</span></li>
      <li><span>담당 업무 · 직무 범위</span></li>
    </ul>
    <p class="rail-note">
      팀 인원과 각자의 역할을 KTP운영사무국이 확인하는 자료입니다.
      <b>이름은 외국인 팀원이 아닌 한 국문(한글)</b>으로 적어주세요.
    </p>
    <p class="how-why-foot">
      <b>인건비(기술사업화지원금)</b>는 4대보험 가입자만 받을 수 있습니다.
      4대보험 <b>미가입</b>인 팀원에게는 인건비를 체크할 수 없습니다.
    </p>
  </div>
  <div class="rail-card rail-quiet">
    <h3>${ic("lock")}<span>명단을 바꾸려면</span></h3>
    <ol class="how-list">
      <li>바꿀 자리에서 <b>추가 · 수정 · 삭제 권한 요청</b>을 누릅니다.</li>
      <li><b>사유</b>를 적어 KTP운영사무국에 보냅니다.</li>
      <li>승인되면 그 칸이 열리고, <b>한 번 반영하면 다시 잠깁니다.</b></li>
    </ol>
    <p class="how-why-foot">
      명단이 확정되기 전(최초 등록)에는 승인 없이 자유롭게 적을 수 있습니다.
      승인된 권한을 7일 안에 쓰지 않으면 만료됩니다.
    </p>
  </div>`;
}

// ===== 사업비 편성내역 관리 =====
// 엑셀 서식(사업비 편성내역 및 사용계획서.xlsx)을 그대로 옮긴 표.
// 금액 칸만 적으면 구성비·소계·합계·한도점검이 엑셀 함수처럼 그 자리에서 다시 계산된다.
// 계산식은 /assets/budget.js 에 한 번만 적혀 있고, 저장할 때 서버가 같은 식으로 다시 센다.
let BUDGET = null; // 서버가 준 입력값 (마지막 저장본)
let BUDGET_LOCKED = false; // 계획서 확정 — 사무국 승인 없이는 못 고친다
let BUDGET_REQS = []; // 이 계획서에 걸린 수정 권한 요청 (대기 · 승인 · 반려)
let budgetLoaded = false;
let budgetDirty = false;

// 지금 이 계획서를 고칠 수 있나 — 잠기지 않았거나, 쓸 수 있는 승인이 있을 때
const budgetReq = (status) =>
  BUDGET_REQS.find((r) => r.kind === "budget" && r.status === status);
const canEditBudget = () => !BUDGET_LOCKED || !!budgetReq("approved");

const bs = () => window.BudgetSheet;
const bwon = (n) => (bs() ? bs().won(n) : String(n || 0));
const bpct = (v) => (bs() ? bs().pct(v) : "0.00%");

// 금액 칸은 제출 폼과 같은 방식으로 다룬다(숫자만 남기고 세 자리마다 쉼표).
// 단가 아래에는 한글 금액을 함께 띄운다 — 0을 하나 더 붙인 실수는 숫자만 봐서는 안 보인다.
// (제출 폼의 .num-ko 와 같은 자리·같은 모양)

// ---- 1. 사업비 총괄표 ----
// 적는 칸이 하나도 없다. 2번 세부 편성내역에 적은 항목들이 그대로 합산되어 채워진다
// (엑셀 C6=K28 · C7=L28 · C8=M28). 같은 금액을 두 번 적다 어긋나는 일을 아예 없앴다.
function budgetSummaryHtml() {
  return `<table class="bd-table bd-sum">
    <colgroup><col style="width:16%" /><col style="width:16%" /><col /><col style="width:22%" /></colgroup>
    <thead><tr>
      <th colspan="2">구분</th><th>금액(원)</th><th>구성비(%)</th>
    </tr></thead>
    <tbody>
      <tr>
        <th colspan="2" class="bd-rowhead">정부출연금</th>
        <td class="bd-calc num" data-out="amt.gov">0</td>
        <td class="bd-calc" data-out="share.gov">0.00%</td>
      </tr>
      <tr>
        <th rowspan="3" class="bd-rowhead">기업부담금</th>
        <th class="bd-subhead">현물</th>
        <td class="bd-calc num" data-out="amt.inkind">0</td>
        <td class="bd-calc" data-out="share.inkind">0.00%</td>
      </tr>
      <tr>
        <th class="bd-subhead">현금</th>
        <td class="bd-calc num" data-out="amt.cash">0</td>
        <td class="bd-calc" data-out="share.cash">0.00%</td>
      </tr>
      <tr class="bd-sub">
        <th class="bd-subhead">소계</th>
        <td class="bd-calc num" data-out="amt.burden">0</td>
        <td class="bd-calc" data-out="share.burden">0.00%</td>
      </tr>
      <tr class="bd-total">
        <th colspan="2" class="bd-rowhead">합 계</th>
        <td class="bd-calc num" data-out="amt.total">0</td>
        <td class="bd-calc" data-out="share.total">0.00%</td>
      </tr>
    </tbody>
  </table>
  <p class="bd-note">
    ※ 위 표는 <b>2번 세부 편성내역에서 자동으로 합산</b>됩니다. 직접 적지 않으셔도 됩니다.<br />
    ※ 정부출연금 : 총사업비의 <b>75% 이내(최대 2억원)</b> / 기업부담금 : 총사업비의 <b>25% 이상</b>,
    이 중 현금은 기업부담금의 <b>10% 이상</b>
  </p>`;
}

// ---- 2. 사업비 세부 편성내역 ----
// 세목마다 "어떤 항목으로 얼마를 편성하는지" 를 한 줄씩 적는다 (산출근거 = 항목별 내역).
//   인건비  성명(미정이면 비우고 직책만) · 직책 · 월 급여 × 참여 개월 수 × 참여율(%)
//   그 외    항목명 · 단가 × 수량 × 산정단위
// 소계(= 단가 × 수량 × 산정단위)에서 기업부담금(현물·현금)을 뺀 나머지가 정부출연금이다.
// 그래서 기업이 대는 몫을 적으면 그만큼 정부출연금이 자동으로 깎인다.

// 칸 폭은 여기서 못박는다 (table-layout: fixed).
// 열이 열셋이라 브라우저가 알아서 나누게 두면 직책·수량 같은 좁은 칸이 0으로 눌린다.
const BD_COLS = [
  70,
  104, // 목 · 세목
  148,
  80,
  122,
  170,
  170, // 산출근거 — 항목명 · 직책 · 단가 · 수량 · 산정단위
  // 수량 · 산정단위는 소수점 열째 자리까지 받는다 — 단위 칸(50px)을 빼고도 62.1234567891 이 다 보이게
  122,
  106,
  106, // 정부출연금 · 현물 · 현금
  122,
  76,
  148, // 소계 · 정부출연금 비율 · 비고
];
const BD_COLGROUP = `<colgroup>${BD_COLS.map((w) => `<col style="width:${w}px" />`).join("")}</colgroup>`;

// 수량·참여율 칸 — 숫자와 단위를 한 칸에 담는다 (엑셀 E·F / G·H / I·J 두 칸을 합친 자리).
// 인건비의 단위는 고정(개월 · %)이고, 나머지는 골라 쓸 수 있다.
function unitCellHtml(r, i, field, v, ph) {
  const key = `${r.key}.${i}.${field}`;
  const fixed = r.personnel ? (field === "qty" ? "개월" : "%") : "";
  // 단위는 앱 공용 커스텀 셀렉트(data-noenh 로 끈다) 대신 네이티브를 쓴다 —
  // 이 표는 가로로 밀리는 상자 안이라 겹쳐 뜨는 목록이 상자에 잘린다.
  const box = fixed
    ? `<span class="bd-unit fixed">${esc(fixed)}</span>`
    : `<select class="bd-unit" data-noenh data-i="${key}" data-f="${field}Unit"
        aria-label="${field === "qty" ? "수량" : "산정"} 단위">
        ${bs()
          .UNITS.map(
            (u) =>
              `<option value="${esc(u)}"${u === v.unit ? " selected" : ""}>${esc(u)}</option>`,
          )
          .join("")}</select>`;
  return `<td class="bd-in bd-qtycell"><div class="bd-qtybox">
    <input type="text" inputmode="decimal" class="bd-qty" data-i="${key}" data-f="${field}"
      value="${v.n ? bs().qtyText(v.n) : ""}" placeholder="${esc(ph)}" maxlength="17" />${box}
    </div></td>`;
}

// 항목 한 줄 = 표의 한 행. 줄 사이 경계에 마우스를 대면 [＋]가 나와 그 자리에 끼워 넣고,
// [×]로 그 줄을 지운다 — 엑셀에서 행을 다루는 것과 같게.
function itemRowHtml(r, it, i, opts) {
  const key = `${r.key}.${i}`;
  const money = (f, ph) =>
    `<td class="bd-in">
      <input type="text" inputmode="numeric" class="bd-money" data-i="${key}" data-f="${f}"
        value="${it[f] ? bwon(it[f]) : ""}" placeholder="${esc(ph)}" maxlength="20" /></td>`;
  // 단가만 소수점 열째 자리까지 받는다 (엑셀 7,899,188.29원과 소계를 맞추려고 — 2026-11 사무국 요청)
  const price = (ph) =>
    `<td class="bd-in">
      <input type="text" inputmode="decimal" class="bd-money bd-price" data-i="${key}" data-f="price"
        value="${it.price ? bs().priceText(it.price) : ""}" placeholder="${esc(ph)}" maxlength="31"
        /><span class="num-ko"></span></td>`;
  // 이름만으로는 무엇을 넣는 자리인지 모르는 세목은 이름 위에 설명을 붙인다
  const label = r.tip
    ? `<span class="bd-tip" data-tip="${esc(r.tip)}">${esc(r.item)}</span>`
    : esc(r.item);
  return `<tr data-row="${r.key}" data-idx="${i}">
    ${
      opts.groupHead
        ? `<th class="bd-rowhead" rowspan="${opts.groupSpan}">${esc(r.group)}</th>`
        : ""
    }
    ${
      opts.first
        ? `<th class="bd-subhead bd-itemhead" rowspan="${opts.span}">${label}
          <button class="bd-padd" type="button" data-iadd="${r.key}">＋ ${
            // 인건비는 사람을 한 명씩 늘려 적는 자리라 '행'이 더 와닿는다
            r.personnel ? "행 추가" : "항목 추가"
          }</button></th>`
        : ""
    }
    <td class="bd-in bd-namecell">
      <button class="bd-ins up" type="button" data-iins="before" tabindex="-1"
        title="이 줄 위에 한 줄 추가">＋</button>
      <input type="text" data-i="${key}" data-f="name" value="${esc(it.name || "")}"
        placeholder="${esc(r.nameHint || "항목명")}" maxlength="60" />
      <button class="bd-pdel" type="button" data-idel tabindex="-1" title="이 줄 삭제">×</button>
      <button class="bd-ins down" type="button" data-iins="after" tabindex="-1"
        title="이 줄 아래에 한 줄 추가">＋</button></td>
    ${
      r.personnel
        ? `<td class="bd-in"><input type="text" data-i="${key}" data-f="role"
          value="${esc(it.role || "")}" placeholder="${esc(r.roleHint || "직책")}"
          maxlength="40" /></td>`
        : '<td class="bd-na">—</td>'
    }
    ${price(r.personnel ? "8,000,000" : "500,000")}
    ${unitCellHtml(r, i, "qty", { n: it.qty, unit: it.qtyUnit }, r.personnel ? "6" : "1")}
    ${unitCellHtml(r, i, "rate", { n: it.rate, unit: it.rateUnit }, r.personnel ? "100" : "1")}
    <td class="bd-calc num" data-out="item.${key}.gov"
      data-tip="소계에서 현물·현금을 뺀 나머지입니다">0</td>
    ${money("inkind", "0")}${money("cash", "0")}
    <td class="bd-calc num" data-out="item.${key}.sum">0</td>
    ${shareCellHtml(r, opts)}
    ${
      opts.first
        ? `<td class="bd-in bd-memo" rowspan="${opts.span}">
           <textarea data-note="${r.key}" rows="2" maxlength="300"
             placeholder="사용목적 · 집행시기">${esc(opts.note || "")}</textarea></td>`
        : ""
    }
  </tr>`;
}

// 정부출연금 비율 칸.
// 인건비는 보수 · 상용임금 · 일용임금 셋을 합쳐 한 칸으로 본다 — 셋으로 나눠 놓으면
// 각각 20%씩으로 보여 '인건비 60% 이내' 한도에 걸리는지 한눈에 들어오지 않는다.
// (원본 엑셀도 O17:O19 를 병합해 이렇게 쓴다.) 나머지 목은 세목마다 따로 본다.
function shareCellHtml(r, opts) {
  if (bs().isGroupShare(r.group)) {
    return opts.groupHead
      ? `<td class="bd-calc bd-groupshare" rowspan="${opts.groupSpan}"
          data-out="group.${r.group}.share"
          data-tip="${esc(r.group)} 세목(${esc(bs()
            .ROWS.filter((x) => x.group === r.group)
            .map((x) => x.item)
            .join(" · "))})을 모두 합친 정부출연금 비율입니다">0.00%</td>`
      : "";
  }
  return opts.first
    ? `<td class="bd-calc" rowspan="${opts.span}" data-out="row.${r.key}.govShare">0.00%</td>`
    : "";
}

// 표 몸통 — 항목을 넣고 빼면 '목'·'세목' 칸의 세로 병합이 달라지므로 통째로 다시 그린다.
// rows: { key: { items:[…], note } } — 화면에 적힌 그대로(빈 줄 포함)를 받는다.
function budgetDetailBodyHtml(rows) {
  const ROWS = bs().ROWS;
  // 한 세목이 차지하는 줄 수 (적은 게 없으면 빈 줄 하나로 시작한다)
  const count = {};
  for (const r of ROWS) {
    const n = ((rows[r.key] && rows[r.key].items) || []).length;
    count[r.key] = Math.max(n, bs().ITEM_MIN);
  }
  // '목' 칸은 같은 비목의 세목이 가진 줄을 전부 합친다 (엑셀의 운영비 병합과 같게)
  const groupSpan = {};
  for (const r of ROWS)
    groupSpan[r.group] = (groupSpan[r.group] || 0) + count[r.key];

  return ROWS.map((r, ri) => {
    const v = rows[r.key] || {};
    const items = (v.items || []).slice();
    while (items.length < bs().ITEM_MIN) items.push(bs().blankItem(r));
    const prev = ROWS[ri - 1];
    const firstOfGroup = !prev || prev.group !== r.group;
    return items
      .map((it, i) =>
        itemRowHtml(r, it, i, {
          first: i === 0,
          span: items.length,
          groupHead: firstOfGroup && i === 0,
          groupSpan: groupSpan[r.group],
          note: v.note,
        }),
      )
      .join("");
  }).join("");
}

function budgetDetailHtml(b) {
  return `<p class="bd-note top">
    ※ 세목마다 <b>어떤 항목으로 얼마를 편성하는지</b> 한 줄씩 적습니다.
    소계는 <b>단가 × 수량 × 산정단위</b>로 자동 계산됩니다. (예: 800만원 × 6개월 × 100%)<br />
    ※ <b>인건비</b>는 성명(미정이면 비우고 직책만) · 직책 · 월 급여 · 참여 개월 수 · 참여율을 적습니다.<br />
    ※ <b>정부출연금은 적지 않습니다.</b> 소계에서 기업부담금(현물 · 현금)을 뺀 나머지가 자동으로 들어갑니다.
    기업이 부담하는 현물과 현금을 적으면 그만큼 정부출연금이 자동 감액됩니다. <br />
    ※ 줄 사이에 마우스를 대면 <b>＋</b>로 끼워 넣고 <b>×</b>로 지울 수 있습니다. (Enter로도 한 줄 추가 가능)
  </p>
  <div class="bd-scroll">
  <table class="bd-table bd-detail">
    ${BD_COLGROUP}
    <thead>
      <tr>
        <th rowspan="2">목</th><th rowspan="2">세목</th>
        <th colspan="5">산출근거(항목별 내역)</th>
        <th rowspan="2">정부출연금</th>
        <th colspan="2">기업부담금</th>
        <th rowspan="2">소계</th>
        <th rowspan="2">정부출연금<br /><small>비율(%)</small></th>
        <th rowspan="2">비고<br /><small>(사용목적, 집행시기 등)</small></th>
      </tr>
      <tr>
        <th class="bd-sub2 bd-icol-name">항목명 <small>· 성명</small></th>
        <th class="bd-sub2 bd-icol-role">직책</th>
        <th class="bd-sub2 bd-icol-price">단가 <small>· 월 급여(원)</small></th>
        <th class="bd-sub2 bd-icol-qty">수량 <small>· 참여 개월</small></th>
        <th class="bd-sub2 bd-icol-qty">산정단위 <small>· 참여율</small></th>
        <th class="bd-sub2">현물</th><th class="bd-sub2">현금</th>
      </tr>
    </thead>
    <tbody id="bdBody">${budgetDetailBodyHtml(b.rows || {})}</tbody>
    <tfoot><tr class="bd-total">
      <th colspan="7" class="bd-rowhead">합 계</th>
      <td class="bd-calc num" data-out="tot.gov">0</td>
      <td class="bd-calc num" data-out="tot.inkind">0</td>
      <td class="bd-calc num" data-out="tot.cash">0</td>
      <td class="bd-calc num" data-out="tot.sum">0</td>
      <td class="bd-calc" data-out="tot.share">0.00%</td>
      <td></td>
    </tr></tfoot>
  </table>
  </div>`;
}

// ---- 3. 비목별 편성 한도 자동점검 ----
function budgetCheckHtml() {
  const rows = bs()
    .CHECKS.map(
      (c) => `<tr>
      <th class="bd-rowhead left">${esc(c.label)}</th>
      <td class="bd-calc${c.unit === "won" ? " num" : ""}"
        data-out="chk.${c.key}.value">${c.unit === "won" ? "0" : "0.00%"}</td>
      <td class="bd-basis-cell">${esc(c.basis)}</td>
      <td class="bd-calc"><span class="bd-verdict" data-out="chk.${c.key}.verdict">입력 전</span></td>
    </tr>`,
    )
    .join("");
  return `<table class="bd-table bd-check">
    <colgroup><col /><col style="width:16%" /><col style="width:16%" /><col style="width:16%" /></colgroup>
    <thead><tr><th>점검 항목</th><th>계산값</th><th>기준</th><th>결과</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <p class="bd-note">
    ※ 비목별 한도는 모두 <b>정부출연금</b> 기준으로 계산합니다. (인건비는 정부출연금의 60%를 넘지 않으면 적합)<br />
    ※ 위 10줄 중 하나라도 <b>초과 · 미달</b>이면 저장은 되지만 <b>최종 제출할 수 없습니다.</b> 실제 인정 여부는 KTP운영사무국의 최종 검토에 따릅니다.
    인건비 1인당 월 800만원 한도, 사업추진비 1인당 5만원 한도, 자산취득비 3천만원 이상 사전승인 등
    인원·건별 기준은 별도로 확인이 필요합니다.
  </p>`;
}

// 계획서 잠금 상태 + 수정 권한 요청을 표 위에 알린다 (명단의 renderRosterBanner 와 같은 자리)
function budgetLockHtml() {
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  const pending = budgetReq("pending");
  const approved = budgetReq("approved");
  const rejected = budgetReq("rejected");

  // 반려 사유는 못 보면 팀이 같은 요청을 그대로 다시 보낸다 — 잠금 여부와 상관없이 보여준다
  const rejectedBox = rejected
    ? `<div class="mc-req no" data-reqid="${esc(rejected.id)}">
        <b>사업비 계획서 수정 권한 요청이 반려되었습니다.</b>
        <button class="btn ghost sm" type="button" data-reqcancel>확인</button>
        <span class="mc-req-note">${esc(rejected.decisionNote || "사유가 적혀 있지 않습니다.")}</span>
      </div>`
    : "";

  // 변경신청 묶음 상태가 먼저다 (예전 '수정 권한 요청' 대신 변경신청으로 고친다)
  if (PKG.mode === "change")
    return `<div class="roster-state locked">${ic("edit")}
      <div><b>변경신청 중이에요 — 여기서 고친 편성내역은 승인 전까지 초안으로만 남아요.</b>
      <span>저장한 뒤 <b>최종 제출</b>을 눌러야 사무국이 확인해요. 승인되면 이 표가 공식 편성내역이 됩니다.</span></div>
    </div>${rejectedBox}`;
  if (PKG.mode === "review")
    return `<div class="roster-state free">${ic("clock")}
      <div><b>최종 제출한 편성내역이에요. 사무국 검토 중이에요.</b>
      <span>검토가 끝날 때까지는 고칠 수 없어요.</span></div>
    </div>${rejectedBox}`;
  if (PKG.mode === "locked" && !approved)
    return `<div class="roster-state free">${ic("lock")}
      <div><b>사무국이 확정한 사업비 편성내역이에요.</b>
      <span>바꾸려면 위의 <b>[변경신청 시작]</b>을 눌러 변경신청서부터 써주세요. 엑셀 내려받기는 언제든 할 수 있어요.</span></div>
    </div>${rejectedBox}`;

  if (!BUDGET_LOCKED)
    return `<div class="roster-state free">${ic("list")}
      <div><b>지금은 계획서를 자유롭게 작성 · 수정할 수 있습니다.</b>
      <span>KTP운영사무국이 계획서를 확정하면, 이후 수정은 승인을 받아야 합니다.</span></div>
    </div>${rejectedBox}`;

  if (approved)
    return `<div class="roster-state free">${ic("checkCircle")}
      <div><b>수정 권한이 승인되었습니다.</b>
      <span>지금 계획서를 고칠 수 있습니다. <b>한 번 저장하면 다시 잠깁니다.</b>
      ${approved.decisionNote ? `사무국 메모: ${esc(approved.decisionNote)}` : ""}</span></div>
    </div>${rejectedBox}`;

  return `<div class="roster-state locked">${ic("lock")}
      <div><b>사업비 계획서가 확정되어 잠겨 있습니다.</b>
      <span>${
        pending
          ? "지금 <b>수정 권한 요청</b>이 승인 대기 중입니다."
          : "고칠 내용이 있으면 사유와 함께 KTP운영사무국에 수정 권한을 요청해주세요."
      }</span></div>
      ${
        pending
          ? `<span class="rs-act" data-reqid="${esc(pending.id)}">
               <button class="btn ghost sm" type="button" data-reqcancel>요청 취소</button></span>`
          : `<span class="rs-act">
               <button class="btn primary sm" type="button" id="bdAsk">수정 권한 요청</button></span>`
      }
    </div>${rejectedBox}`;
}

function budgetCardHtml(b, updatedAt) {
  const year = (TEAM && TEAM.year) || new Date().getFullYear();
  const when = updatedAt
    ? `마지막 저장 ${new Date(updatedAt).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" })}`
    : "아직 저장하지 않았습니다";
  // 잠긴 계획서는 칸을 아예 못 만지게 한다. 고칠 수 없는 칸에 적게 두면
  // 저장을 눌러야 비로소 안 된다는 걸 알게 된다.
  const ro = canEditBudget() ? "" : " disabled";
  return `
  <div class="card-head split">
    <div class="ch-left">
      <h2>${year}년도 K-테크 파이오니어즈 사업비 편성내역 관리</h2>
    </div>
    <div class="ch-right">
      <span class="bd-saved" id="bdSaved">${esc(when)}</span>
      <a class="btn ghost sm icon-btn" id="bdXlsx"
         href="/api/t/${encodeURIComponent(TOKEN)}/budget.xlsx"
         data-tip="저장된 내용을 원본 엑셀 서식에 채워 내려받습니다">
        ${window.ICONS ? ICONS.file : ""}<span>엑셀 내려받기</span></a>
      ${ro ? "" : '<button class="btn primary sm" id="bdSave" type="button" disabled>저장</button>'}
    </div>
  </div>

  <div class="bd-lock" id="bdLock">${budgetLockHtml()}</div>

  <div class="bd-meta">
    <label><span class="fld-head">팀명</span>
      <input type="text" value="${esc((TEAM && TEAM.name) || "")}" disabled /></label>
    <label><span class="fld-head">책임자(팀 리더)</span>
      <input type="text" data-bin="leader" value="${esc(b.leader || "")}"
        placeholder="예: 홍길동" maxlength="60" /></label>
    <label><span class="fld-head">작성일</span>
      <input type="date" data-bin="writtenAt" value="${esc(b.writtenAt || "")}" /></label>
  </div>

  <section class="bd-sec">
    <h3>1. 사업비 총괄표</h3>
    ${budgetSummaryHtml()}
  </section>

  <section class="bd-sec">
    <h3>2. 사업비 세부 편성내역 <small>(단위: 원)</small></h3>
    ${budgetDetailHtml(b)}
    <div class="bd-recon" id="bdRecon"></div>
  </section>

  <section class="bd-sec">
    <h3>3. 비목별 편성 한도 자동점검 <small>(가이드 기준)</small></h3>
    ${budgetCheckHtml()}
    <div class="bd-recon" id="bdLimit"></div>
  </section>

  <div class="bd-pledge">
    <p>
      ${year}년 K-테크 파이오니어즈 사업 수행을 위하여 상기와 같이 사업비를 편성하고,
      「사업비 편성 및 사용 가이드」에서 정한 편성기준, 집행방법 및 사용기한을 준수하여 사업비를 집행하며,
      기관부담금을 성실히 납부할 것을 확약합니다. 이를 이행하지 않을 경우 협약의 해약, 사업 참여제한 등의
      제재조치를 감수할 것을 확약합니다.
    </p>
    <p class="bd-sign">팀 리더 : <b id="bdSignName">—</b> (서명 또는 인) &nbsp;&nbsp; 정보통신산업진흥원장 귀하</p>
  </div>

  <div class="bd-foot">
    <span class="mc-state" id="bdState"></span>
    ${ro ? "" : '<button class="btn primary" id="bdSaveBottom" type="button" disabled>저장</button>'}
  </div>`;
}

// 화면에 적힌 값만 걷어 온다 (계산값은 읽지 않는다 — 늘 다시 센다)
// 빈 줄까지 그대로 걷어 온다 — 표를 다시 그릴 때 방금 만든 빈 줄이 사라지면 안 된다.
// (저장·계산은 이 값을 BudgetSheet 가 걸러 쓴다)
function readBudgetInput() {
  const card = $("#budgetCard");
  const d = bs().blank();
  const val = (sel) => {
    const el = card.querySelector(sel);
    return el ? el.value : "";
  };
  d.leader = val('[data-bin="leader"]');
  d.writtenAt = val('[data-bin="writtenAt"]');
  bs().ROWS.forEach((r) => {
    const row = d.rows[r.key];
    row.note = val(`[data-note="${r.key}"]`);
    row.items = Array.from(
      card.querySelectorAll(`tr[data-row="${r.key}"]`),
    ).map((tr) => {
      const f = (name) => {
        const el = tr.querySelector(`[data-f="${name}"]`);
        return el ? el.value : "";
      };
      return {
        name: f("name"),
        role: f("role"),
        price: f("price"),
        qty: f("qty"),
        qtyUnit: f("qtyUnit") || (r.personnel ? "개월" : r.qtyUnit),
        rate: f("rate"),
        rateUnit: f("rateUnit") || (r.personnel ? "%" : r.rateUnit),
        inkind: f("inkind"),
        cash: f("cash"),
      };
    });
  });
  return d;
}

// 계산 결과를 data-out 자리에만 써 넣는다. 표를 다시 그리지 않으므로 커서가 살아 있다.
function paintBudget(calc) {
  const card = $("#budgetCard");
  if (!card) return;
  const put = (key, txt, cls) => {
    const el = card.querySelector(`[data-out="${key}"]`);
    if (!el) return;
    el.textContent = txt;
    if (cls != null) el.className = cls;
  };
  // 1번 총괄표는 전부 계산값이다 (2번에서 합산되어 들어온다)
  ["gov", "inkind", "cash", "burden", "total"].forEach((k) => {
    put("amt." + k, bwon(calc[k]));
    put("share." + k, bpct(calc.share[k]));
  });
  // 정부출연금 비율 — 합쳐 보는 목(인건비)은 목 단위로, 나머지는 세목 단위로 찍는다.
  // 없는 칸은 put 이 그냥 지나가므로 두 자리를 다 채워도 안전하다.
  Object.keys(calc.groupShare).forEach((g) => {
    put(`group.${g}.share`, bpct(calc.groupShare[g]));
  });
  bs().ROWS.forEach((r) => {
    put(`row.${r.key}.govShare`, bpct(calc.rows[r.key].govShare));
    calc.rows[r.key].items.forEach((it, i) => {
      // 정부출연금은 적는 값이 아니다 — 소계에서 현물·현금을 뺀 나머지가 여기 찍힌다.
      // 넘치면(음수) 그 자리에서 빨갛게 보여준다.
      put(
        `item.${r.key}.${i}.gov`,
        bwon(it.gov),
        "bd-calc num" + (it.gov < 0 ? " bad" : ""),
      );
      put(`item.${r.key}.${i}.sum`, bwon(it.sum));
    });
  });
  put("tot.gov", bwon(calc.totals.gov));
  put("tot.inkind", bwon(calc.totals.inkind));
  put("tot.cash", bwon(calc.totals.cash));
  put("tot.sum", bwon(calc.totals.sum));
  put("tot.share", bpct(calc.share.total));
  calc.checks.forEach((c) => {
    put(
      `chk.${c.key}.value`,
      c.unit === "won" ? bwon(c.value) + "원" : bpct(c.value),
    );
    put(`chk.${c.key}.verdict`, c.verdictKo, "bd-verdict " + c.verdict);
  });

  // 적은 금액 아래에 한글 금액을 붙인다 (400만/4000만을 눈으로 가릴 수 있게)
  card.querySelectorAll("input.bd-money").forEach((el) => {
    const ko = el.parentElement.querySelector(":scope > .num-ko");
    if (!ko) return;
    const n = bs().money(el.value);
    ko.textContent = n > 0 ? koWon(n) : "";
  });

  // 서명줄은 위에 적은 책임자 이름을 그대로 따라간다
  const sign = card.querySelector("#bdSignName");
  if (sign) sign.textContent = calc.input.leader || "—";

  renderBudgetRecon(calc);
  renderBudgetLimit(calc);
}

// 기업부담금이 그 항목의 소계보다 크면 정부출연금이 음수가 된다 — 어디가 얼마나 넘쳤는지 짚어준다.
// (총괄표는 이제 세부내역에서 자동으로 합산되므로 두 표가 어긋날 일은 없다.
//  남은 어긋남은 항목 안에서 소계보다 부담금이 큰 경우뿐이다)
// 편성 기준(한도 점검 10줄)을 벗어나면 최종 제출이 막힌다 — 표 아래에서 미리 알려준다 (저장은 된다)
let LIMIT_EXEMPT = false; // 사무국이 이 팀의 편성 한도 초과를 승인했는가 (teams.limit_exempt)
function renderBudgetLimit(calc) {
  const box = $("#bdLimit");
  if (!box) return;
  const over = bs().limitBlocks(calc);
  if (!over.length) return (box.innerHTML = "");
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  box.innerHTML = `<div class="bd-recon-box no">${ic("alert")}
    <div>
      <b>사업비 편성 기준을 벗어난 항목이 있어요.</b>
      <ul>${over
        .map((c) => `<li>${esc(c.label)} : <b>${c.unit === "won" ? bwon(c.value) + "원" : bpct(c.value)}</b>
          <span class="bd-diff">(기준 ${esc(c.basis)} · ${esc(c.verdictKo)})</span></li>`)
        .join("")}</ul>
      <span class="bd-recon-why">${LIMIT_EXEMPT
        ? "사무국이 이 팀의 한도 초과를 승인해 두었어요. 최종 제출할 때 <b>확인 체크</b>를 하면 그대로 낼 수 있습니다."
        : "저장은 되지만, 기준 안으로 고치기 전에는 <b>최종 제출할 수 없습니다.</b>"}</span>
    </div></div>`;
}

function renderBudgetRecon(calc) {
  const box = $("#bdRecon");
  if (!box) return;
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  if (calc.empty) return (box.innerHTML = "");
  if (calc.valid) {
    box.innerHTML = `<div class="bd-recon-box ok">${ic("check")}
      <span><b>합산 금액이 맞습니다.</b> 위 1번 총괄표는 이 표에서 자동 입력되었습니다.</span></div>`;
    return;
  }
  box.innerHTML = `<div class="bd-recon-box no">${ic("alert")}
    <div>
      <b>기업부담금(현물 · 현금)이 그 항목의 소계보다 큽니다.</b>
      <ul>${calc.over
        .map(
          (x) =>
            `<li>${esc(x.label)}${x.name ? ` — ${esc(x.name)}` : ""} : 소계 <b>${bwon(x.sum)}원</b>
             · 기업부담금 <b>${bwon(x.burden)}원</b>
             <span class="bd-diff">(${bwon(x.diff)}원 초과)</span></li>`,
        )
        .join("")}</ul>
      <span class="bd-recon-why">합산 금액이 일치하지 않으면 <b>저장되지 않습니다.</b>
        단가 · 수량을 늘리거나 부담금을 줄여주세요.</span>
    </div></div>`;
}

// ---- 항목 줄 늘리기 · 줄이기 (엑셀에서 행을 끼워 넣고 지우는 것과 같게) ----
// '목'·'세목' 칸의 세로 병합이 함께 달라지므로 표 몸통을 통째로 다시 그리고,
// 방금 만든(또는 그 옆의) 칸으로 커서를 옮겨준다.
function redrawBudgetBody(key, mutate) {
  const body = $("#bdBody");
  if (!body) return;
  // 화면에서 걷어온 값은 "8,000,000" 같은 글자 그대로다 — 다시 그리기 전에 숫자로 바꾼다
  // (normalize 는 빈 줄을 남겨두므로 방금 만든 줄이 사라지지 않는다)
  const d = bs().normalize(readBudgetInput());
  const idx = mutate(d.rows[key].items);
  body.innerHTML = budgetDetailBodyHtml(d.rows);
  const el = body.querySelector(
    `tr[data-row="${key}"][data-idx="${Math.max(0, idx)}"] [data-f="name"]`,
  );
  if (el) el.focus();
  recalcBudget();
}

function addItemRow(key, at) {
  const r = bs().ROW_BY_KEY[key];
  if (!r) return;
  redrawBudgetBody(key, (items) => {
    if (items.length >= bs().ITEM_MAX) {
      toast(`한 세목에 항목은 ${bs().ITEM_MAX}줄까지 적을 수 있습니다`, "bad");
      return items.length - 1;
    }
    const at2 = at == null ? items.length : at;
    items.splice(at2, 0, bs().blankItem(r));
    return at2;
  });
}

function removeItemRow(key, idx) {
  redrawBudgetBody(key, (items) => {
    // 마지막 한 줄은 없애지 않고 비운다 — 줄이 다 사라지면 다시 적을 자리가 없다
    if (items.length <= 1) items.splice(0, items.length);
    else items.splice(idx, 1);
    return Math.max(0, idx - 1);
  });
}

function markBudgetDirty(on) {
  budgetDirty = on;
  const state = $("#bdState");
  ["#bdSave", "#bdSaveBottom"].forEach((sel) => {
    const b = $(sel);
    if (b) b.disabled = !on;
  });
  if (state && on) {
    state.textContent = "저장하지 않은 변경";
    state.className = "mc-state warn";
  }
}

function bindBudgetCard() {
  const card = $("#budgetCard");
  if (!card) return;

  // ---- 잠긴 계획서 ----
  // 표는 그대로 보여주되(사무국에 무엇을 냈는지 팀도 봐야 한다) 칸은 만지지 못하게 한다.
  const lock = $("#bdLock");
  if (lock) {
    const ask = lock.querySelector("#bdAsk");
    if (ask) ask.addEventListener("click", askBudgetPermission);
    // [요청 취소] · 반려 [확인] — 명단과 같은 버튼, 같은 동작
    lock
      .querySelectorAll("[data-reqcancel]")
      .forEach((b) =>
        b.addEventListener("click", () =>
          cancelBudgetRequest(b.closest("[data-reqid]").dataset.reqid),
        ),
      );
  }
  if (!canEditBudget()) {
    // 표 안의 입력칸만 잠근다 — 머리글의 [엑셀 내려받기]·요청 버튼은 살아 있어야 한다
    card
      .querySelectorAll(
        ".bd-meta input, .bd-sec input, .bd-sec textarea, .bd-sec select," +
          " .bd-sec .bd-ins, .bd-sec .bd-pdel, .bd-sec .bd-padd",
      )
      .forEach((el) => {
        el.disabled = true;
      });
    return;
  }

  // 값이 바뀌면 그 자리에서 다시 센다. 항목 줄은 도중에 생기고 없어지므로
  // 칸마다 붙이지 않고 카드 하나에 붙여 위임한다 — 새로 생긴 줄도 그대로 움직인다.
  const onEdit = (e) => {
    const el = e.target;
    if (!el || !el.matches) return;
    if (el.classList.contains("bd-price")) {
      // 단가는 정수 부분에만 쉼표를 넣고, 소수점 아래는 친 그대로 둔다.
      // 열한째 자리를 여기서 자르면 서버의 반올림(budget.js unitPrice)과 값이 달라지므로
      // 자르지 않고 계산 · 저장 쪽 반올림에 맡긴다 (수량 칸과 같게, 길이는 maxlength 가 막는다).
      const t = el.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
      const dot = t.indexOf(".");
      const int = (dot < 0 ? t : t.slice(0, dot)).slice(0, 15);
      const head = int ? Number(int).toLocaleString("ko-KR") : dot < 0 ? "" : "0";
      el.value = dot < 0 ? head : `${head}.${t.slice(dot + 1)}`;
    } else if (el.classList.contains("bd-money")) {
      // 금액 칸은 치는 동안 세 자리마다 쉼표를 넣는다 (0의 개수를 세지 않아도 되게)
      const digits = el.value.replace(/[^\d]/g, "").slice(0, 15);
      el.value = digits ? Number(digits).toLocaleString("ko-KR") : "";
    } else if (el.classList.contains("bd-qty")) {
      // 수량·참여율은 소수점까지 (2.7인 · 참여율 62.5%)
      el.value = el.value.replace(/[^\d.]/g, "").replace(/(\..*)\./g, "$1");
    } else if (!el.matches("[data-i], [data-bin], [data-note]")) return;
    recalcBudget();
  };
  card.addEventListener("input", onEdit);
  card.addEventListener("change", onEdit);

  // 항목 줄 조작 — [＋] 끼워 넣기 · [×] 지우기 · [＋ 항목 추가] 맨 아래에 붙이기
  const rowAt = (el) => {
    const tr = el.closest("tr[data-row]");
    return tr ? { key: tr.dataset.row, idx: Number(tr.dataset.idx) } : null;
  };
  card.addEventListener("click", (e) => {
    const ins = e.target.closest("[data-iins]");
    if (ins) {
      const at = rowAt(ins);
      return (
        at &&
        addItemRow(at.key, at.idx + (ins.dataset.iins === "after" ? 1 : 0))
      );
    }
    const del = e.target.closest("[data-idel]");
    if (del) {
      const at = rowAt(del);
      return at && removeItemRow(at.key, at.idx);
    }
    const add = e.target.closest("[data-iadd]");
    if (add) return addItemRow(add.dataset.iadd, null);
  });

  // 항목 칸에서 Enter — 엑셀처럼 아래에 새 줄이 생기고 커서가 그리로 간다
  card.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !e.target.closest) return;
    if (!e.target.matches("tr[data-row] input")) return;
    const at = rowAt(e.target);
    if (!at) return;
    e.preventDefault();
    addItemRow(at.key, at.idx + 1);
  });

  ["#bdSave", "#bdSaveBottom"].forEach((sel) => {
    const b = $(sel);
    if (b) b.addEventListener("click", saveBudget);
  });

  // 엑셀은 서버에 저장된 내용으로 만들어진다 — 아직 저장 안 한 변경이 있으면
  // 방금 적은 것이 빠진 파일을 받게 되므로, 먼저 저장하고 내려받는다.
  const xl = $("#bdXlsx");
  if (xl)
    xl.addEventListener("click", async (e) => {
      if (!budgetDirty) return;
      e.preventDefault();
      const ok = await UI.confirm({
        title: "저장하지 않은 변경이 있습니다",
        message:
          "엑셀 파일은 <b>저장된 내용</b>으로 만들어집니다.<br />먼저 저장한 뒤 내려받을까요?",
        confirmText: "저장하고 내려받기",
        icon: window.ICONS ? ICONS.file : "",
      });
      if (!ok) return;
      await saveBudget();
      if (!budgetDirty) window.location.href = xl.href;
    });
}

function recalcBudget() {
  paintBudget(bs().compute(readBudgetInput()));
  markBudgetDirty(true);
}

async function saveBudget() {
  const state = $("#bdState");
  const input = readBudgetInput();
  const calc = bs().compute(input);
  // 합산 금액이 맞지 않으면 저장하지 않는다. 고치기 전까지는 저장할 길이 없다 —
  // 정부출연금이 음수인 계획서가 남으면 사무국도, 내려받은 엑셀도 금액을 믿을 수 없다.
  // (서버도 같은 검사로 거부한다. 여기서 막는 건 왕복을 아끼고 어디가 다른지 짚어주기 위해서다.)
  if (bs().saveError(calc)) {
    const go = await UI.confirm({
      title: "합산 금액이 맞지 않아 저장할 수 없습니다",
      message:
        "기업부담금(현물 · 현금)이 그 항목의 소계보다 큽니다. 고친 뒤 저장해주세요.<br /><br />" +
        calc.over
          .map(
            (x) =>
              `<b>${esc(x.label)}</b>${x.name ? ` — ${esc(x.name)}` : ""} : 소계 ${bwon(x.sum)}원 /` +
              ` 기업부담금 ${bwon(x.burden)}원 (${bwon(x.diff)}원 초과)`,
          )
          .join("<br />"),
      confirmText: "다른 곳 보기",
      cancelText: "닫기",
      icon: window.ICONS ? ICONS.alert : "",
    });
    if (state) {
      state.textContent = "합산 금액이 맞지 않습니다";
      state.className = "mc-state warn";
    }
    // 어디를 고쳐야 하는지 표 아래 정합성 안내로 데려간다
    if (go) {
      const box = $("#bdRecon");
      if (box) box.scrollIntoView({ behavior: "smooth", block: "center" });
    }
    return;
  }
  ["#bdSave", "#bdSaveBottom"].forEach((s) => {
    const b = $(s);
    if (b) b.disabled = true;
  });
  if (state) {
    state.textContent = "저장 중…";
    state.className = "mc-state";
  }
  try {
    const r = await fetch(`/api/t/${encodeURIComponent(TOKEN)}/budget`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const d = await safeJson(r);
    if (!r.ok) throw new Error(d.error || "저장하지 못했습니다.");
    BUDGET = d.budget;
    budgetDirty = false;
    applyBudgetLock(d);
    // 잠긴 계획서는 저장과 동시에 승인이 소멸해 다시 잠긴다 — 카드를 통째로 다시 그린다
    if (BUDGET_LOCKED) {
      toast("사업비 계획서를 저장했습니다. 계획서가 다시 잠겼습니다.", "good");
      return loadBudget(true);
    }
    // 서버가 다시 계산한 값으로 덮어쓴다 (화면 계산과 어긋날 일이 없게)
    paintBudget(d.calc);
    $("#bdSaved").textContent = d.updatedAt
      ? `마지막 저장 ${new Date(d.updatedAt).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" })}`
      : "저장됨";
    if (state) {
      state.textContent = "저장됨";
      state.className = "mc-state ok";
    }
    toast("사업비 계획서를 저장했습니다", "good");
  } catch (e) {
    markBudgetDirty(true);
    if (state) {
      state.textContent = e.message || "저장하지 못했습니다";
      state.className = "mc-state warn";
    }
    toast(e.message || "저장하지 못했습니다", "bad");
  }
}

// 서버가 내려준 잠금 상태·요청 현황을 화면 상태에 옮긴다 (두 곳이 어긋나지 않게 한 함수로)
function applyBudgetLock(d) {
  setPkg(d);
  // 변경신청 묶음이 있으면 그 상태가 기준이다 — 검토 중·확정이면 못 고치고, 변경 중·확정 전이면 고친다
  if (d.mode) BUDGET_LOCKED = d.mode === "locked" || d.mode === "review";
  else if (d.locked != null) BUDGET_LOCKED = !!d.locked;
  if (d.requests) BUDGET_REQS = d.requests;
}

async function loadBudget(force) {
  if (budgetLoaded && !force) return;
  const card = $("#budgetCard");
  if (!card || !bs()) return;
  try {
    const r = await fetch(`/api/t/${encodeURIComponent(TOKEN)}/budget`);
    const d = await safeJson(r);
    if (!r.ok) throw new Error(d.error || "불러오지 못했습니다.");
    BUDGET = d.budget;
    LIMIT_EXEMPT = !!(d.team && d.team.limit_exempt);
    budgetLoaded = true;
    applyBudgetLock(d);
    card.innerHTML = budgetCardHtml(d.budget, d.updatedAt);
    bindBudgetCard();
    paintBudget(d.calc);
    markBudgetDirty(false);
    const state = $("#bdState");
    if (state) state.textContent = "";
  } catch (e) {
    card.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

// ---- 계획서 수정 권한 요청 ----
// 팀원 명단과 같은 창구(member-requests)를 쓴다 — 사무국이 승인 대기 목록을 한 곳에서 본다.
async function askBudgetPermission() {
  const reason = await UI.reason({
    title: "사업비 계획서 수정 권한 요청",
    message:
      "확정된 계획서를 고치려는 이유를 적어주세요. KTP운영사무국이 확인 후 승인합니다.",
    label: "요청 사유",
    placeholder:
      "예: 자산취득비 편성을 빠뜨려 운영비에서 1,200만원을 옮겨야 합니다.",
    confirmText: "요청 보내기",
    minLength: 5,
    icon: window.ICONS ? ICONS.edit : "",
  });
  if (reason == null) return;
  try {
    const r = await fetch(
      `/api/t/${encodeURIComponent(TOKEN)}/member-requests`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "budget", reason }),
      },
    );
    const d = await safeJson(r);
    if (!r.ok) throw new Error(d.error || "요청을 보내지 못했습니다.");
    applyBudgetLock(d);
    await loadBudget(true);
    toast("요청을 보냈습니다. 사무국 승인을 기다려주세요.", "good");
  } catch (e) {
    toast(e.message || "요청을 보내지 못했습니다", "bad");
  }
}

async function cancelBudgetRequest(reqId) {
  const r = BUDGET_REQS.find((x) => String(x.id) === String(reqId));
  // 반려 안내의 [확인]은 그냥 치우는 동작이라 되묻지 않는다 (명단과 같다)
  if (!r || r.status !== "rejected") {
    const ok = await UI.confirm({
      title: "요청 취소",
      message: "사무국에 보낸 요청을 거둬들일까요?",
      confirmText: "요청 취소",
    });
    if (!ok) return;
  }
  try {
    const res = await fetch(
      `/api/t/${encodeURIComponent(TOKEN)}/member-requests/${encodeURIComponent(reqId)}`,
      { method: "DELETE" },
    );
    const d = await safeJson(res);
    if (!res.ok) throw new Error(d.error || "취소하지 못했습니다.");
    applyBudgetLock(d);
    await loadBudget(true);
    if (!r || r.status !== "rejected") toast("요청을 취소했습니다", "good");
  } catch (e) {
    toast(e.message || "취소하지 못했습니다", "bad");
  }
}

function budgetRailHtml() {
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  return `${pkgGuideHtml()}<div class="rail-card">
    <h3>${ic("list")}<span>어떻게 적나요</span></h3>
    <ol class="how-list">
      <li><b>2번 세부내역</b>부터 적습니다. 세목마다 <b>산출근거(항목별 내역)</b>에
        어떤 항목으로 얼마를 편성할지 한 줄씩 적습니다.</li>
      <li><b>인건비</b>는 성명(미정이면 직책만) · 직책 · <b>월 급여 × 참여 개월 수 × 참여율</b>을 적습니다.</li>
      <li>기업이 대는 몫이 있으면 <b>현물 · 현금</b>에 적습니다.
        그만큼 <b>정부출연금이 자동 감액</b>됩니다.</li>
      <li><b>1번 총괄표</b> · 구성비 · 소계 · 합계 · <b>3번 한도점검</b>은 자동 입력됩니다.</li>
      <li>다 적었으면 <b>저장</b>을 누릅니다.</li>
    </ol>
    <p class="rail-note">
      항목의 <b>현물 + 현금</b>은 그 항목의 <b>소계</b>를 넘을 수 없습니다.
      합산 금액이 일치하지 않으면 저장되지 않습니다.
    </p>
  </div>
  
  <div class="rail-card rail-quiet">
    <h3>${ic("alert")}<span>편성 한도</span></h3>
    <ul class="tp-list plain">
      <li><span>정부출연금 — 총사업비의 75% 이내(최대 2억원)</span></li>
      <li><span>기업부담금 — 총사업비의 25% 이상</span></li>
      <li><span>현금부담금 — 기업부담금의 10% 이상</span></li>
      <li><span>정부출연금 대비 — 인건비 60% · 임차료 60% · 재료비 60% ·
        일반(연구)용역비 25% · 사업추진비 5% · 자산취득비 20% 이내</span></li>
    </ul>
    <p class="how-why-foot">
      기준을 벗어나면 최종 제출할 수 없어요. 인건비 1인당 월 800만원, 사업추진비 1인당 5만원,
      자산취득비 3천만원 이상 사전승인 등은 별도로 확인해주세요.
    </p>
  </div>`;
}

// ===== 사업계획 변경신청 =====
// 협약서 제7조에 따른 사전 승인 문서다. 사업비 계획서처럼 적어두기만 하는 게 아니라
// 팀이 제출하면 사무국이 승인하거나 보완을 요청한다 — 그래서 화면에 상태가 있다.
//   작성 중 → [신청서 제출] → 검토 중 → 승인 / 보완 요청
// 서식(구분 6가지·예시 문구)의 정본은 /assets/plan-change.js 다.

let PLAN = null; // 지금 작성·검토 중인 신청서 (없으면 아직 한 건도 없다)
let PLAN_HISTORY = []; // 지난 신청 이력 (읽기 전용)
let planLoaded = false;
let planDirty = false;
// 사무국이 승인·보완요청을 했는데 팀이 아직 그 화면을 열어보지 않았다.
// 질의응답의 빨간 점과 같은 방식으로, 마이페이지 입구와 탭에 표시한다 —
// 팀이 워크스페이스에 들어왔을 때 "볼 게 생겼다" 를 알아차리게 하려는 것이다.
let PLAN_ALERT = false;

let LETTER_ALERT = false;
function paintPlanDot() {
  const show = { "#meDot": PLAN_ALERT || LETTER_ALERT, "#planTabDot": PLAN_ALERT, "#letterTabDot": LETTER_ALERT };
  Object.keys(show).forEach((sel) => {
    const el = $(sel);
    if (el) el.classList.toggle("hidden", !show[sel]);
  });
}

const ps = () => window.PlanChange;
// 팀이 지금 고칠 수 있나 — 아직 만들지 않았거나(첫 신청) 작성 중·보완 요청일 때
const planEditable = () => !PLAN || ps().editable(PLAN.status);
const planIc = (k) => (window.ICONS ? ICONS[k] || "" : "");

function markPlanDirty(on) {
  planDirty = !!on;
  ["#pcSave", "#pcSaveBottom"].forEach((s) => {
    const b = $(s);
    if (b) b.disabled = !planDirty;
  });
  const st = $("#pcState");
  if (st && planDirty) {
    st.textContent = "저장하지 않은 변경이 있습니다";
    st.className = "mc-state warn";
  }
}

// 협약금액 — 숫자를 적으면 괄호 안 한글이 그 자리에서 따라 바뀐다.
// 서식 원문처럼 "일금 270,000,000원(금이억칠천만원)" 한 줄이 된다.
const planAmountText = (n) => (ps() ? ps().amountText(n) : "");
function paintPlanAmount() {
  const ko = $("#pcAmtKo");
  const wrap = $("#pcAmtWrap");
  if (!ko || !wrap) return;
  const digits = (($("#pcAmount") && $("#pcAmount").value) || "").replace(/[^\d]/g, "");
  ko.textContent = digits ? koWon(digits) : "";
  wrap.hidden = !digits; // 금액이 없으면 빈 괄호만 남지 않게 통째로 감춘다
}

function planStatusHtml(cur) {
  const st = cur ? cur.status : "draft";
  const when = (v) =>
    v ? new Date(v).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }) : "";

  if (st === "submitted")
    return `<div class="roster-state locked">${planIc("clock")}
      <div><b>사무국이 검토하고 있습니다.</b>
      <span>${esc(when(cur.submittedAt))} 제출 · 결과가 나올 때까지 내용을 고칠 수 없습니다.
      승인 또는 보완 요청이 오면 이 화면에서 알려드립니다.</span></div>
    </div>`;

  if (st === "approved")
    return `<div class="roster-state free">${planIc("checkCircle")}
      <div><b>사업(협약) 변경이 승인되었습니다.</b>
      <span>${esc(when(cur.decidedAt))} 승인${cur.decisionNote ? ` · 사무국 메모: ${esc(cur.decisionNote)}` : ""}<br />
      또 변경할 일이 생기면 <b>[새 변경신청 작성]</b>으로 새 신청서를 시작해주세요.</span></div>
    </div>`;

  if (st === "needs_fix")
    return `<div class="roster-state locked pc-fix">${planIc("alert")}
      <div><b>보완이 필요합니다.</b>
      <span>${esc(cur.decisionNote || "사유가 적혀 있지 않습니다.")}<br />
      내용을 고친 뒤 <b>[다시 제출]</b>을 눌러주세요.</span></div>
    </div>`;

  return `<div class="roster-state free">${planIc("edit")}
      <div><b>작성 중입니다. 아직 사무국에 접수되지 않았습니다.</b>
      <span>적는 동안에는 <b>저장</b>으로 보관해두었다가, 다 적으면 <b>[최종 제출]</b>을 눌러
      사무국에 접수해주세요.</span></div>
    </div>`;
}

// 지난 신청 이력 — 승인이 끝난 건은 여기 접혀서 남는다
function planHistoryHtml() {
  if (!PLAN_HISTORY.length) return "";
  const rows = PLAN_HISTORY.map((h) => {
    const names = ps()
      .chosen(h)
      .map((p) => p.name)
      .join(" · ");
    const when = h.submittedAt || h.updatedAt;
    return `<details class="pc-hist-item">
      <summary>
        <span class="pc-hs ${h.status}">${esc(ps().STATUS_KO[h.status] || h.status)}</span>
        <span class="pc-hw">${esc(names || "내용 없음")}</span>
        <span class="pc-hd">${esc(
          when ? new Date(when).toLocaleDateString("ko-KR", { dateStyle: "medium" }) : "",
        )}</span>
      </summary>
      ${h.decisionNote ? `<p class="pc-hn">사무국 메모: ${esc(h.decisionNote)}</p>` : ""}
      ${ps().docHtml(h, {
        readonly: true,
        status: h.status,
        teamName: (TEAM && TEAM.name) || "",
        year: (TEAM && TEAM.year) || new Date().getFullYear(),
      })}
    </details>`;
  }).join("");
  return `<section class="pc-hist">
    <h3>지난 신청 이력 <small>(${PLAN_HISTORY.length}건)</small></h3>
    ${rows}
  </section>`;
}

// 카드 = 위쪽 툴바(상태·버튼) + 원본 워드 서식 그대로의 문서.
// 문서 안은 손대지 않는다 — 서식은 /assets/plan-change.js 의 docHtml 하나로 그린다.
function planCardHtml(cur) {
  const P = ps();
  const year = (TEAM && TEAM.year) || new Date().getFullYear();
  const st = cur ? cur.status : "draft";
  const locked = !planEditable();

  const act = () => {
    if (st === "submitted") return "";
    if (st === "approved")
      return '<button class="btn primary sm" id="pcNew" type="button">새 변경신청 작성</button>';
    return `<button class="btn ghost sm" id="pcSave" type="button" disabled>저장</button>
      <button class="btn primary sm" id="pcSubmit" type="button">${
        st === "needs_fix" ? "다시 최종 제출" : "최종 제출"
      }</button>`;
  };

  return `
  <div class="card-head split pc-bar">
    <div class="ch-left">
      <h2>변경신청서 (기존 양식)</h2>
      <p class="hint">협약서 제7조(협약의 변경)에 따른 사전 승인 신청서입니다.</p>
    </div>
    <div class="ch-right">
      <span class="pc-badge ${st}">${esc(P.STATUS_KO[st] || st)}</span>
      <button class="btn ghost sm icon-btn" id="pcPrint" type="button"
        data-tip="이 서식 그대로 인쇄하거나 PDF 로 저장합니다">
        ${window.ICONS ? ICONS.file : ""}<span>인쇄 · PDF</span></button>
      ${act()}
    </div>
  </div>

  <div class="pc-legacy">${planIc("alert")}
    <div><b>지금 보는 화면은 기존 양식이에요</b>
      <span>변경신청서는 이제 공식 양식으로 받아요. 여기 적은 내용을 공식 양식으로 옮겨 주세요. 모든 팀이 옮기면 기존 양식은 닫을 예정이에요.</span></div>
    <button class="btn primary sm" type="button" data-pkggo="planv2">공식 양식으로 가기</button>
  </div>

  <div class="pc-state">${planStatusHtml(cur)}</div>

  <div class="pc-paper" id="pcPaper">
    ${P.docHtml(cur, {
      locked,
      status: st,
      teamName: (TEAM && TEAM.name) || "",
      year,
      today: todayKST(),
    })}
  </div>

  ${planHistoryHtml()}

  <div class="bd-foot">
    <span class="mc-state" id="pcState"></span>
    ${
      planEditable()
        ? `<button class="btn ghost" id="pcSaveBottom" type="button" disabled>저장</button>
           <button class="btn primary" id="pcSubmitBottom" type="button">${
             st === "needs_fix" ? "다시 최종 제출" : "최종 제출"
           }</button>`
        : ""
    }
  </div>`;
}

// 화면에 적힌 값만 걷어 온다 (서버가 다시 걸러 저장한다)
function readPlanInput() {
  const card = $("#planCard");
  const d = ps().blank();
  if (!card) return d;
  card.querySelectorAll("[data-pin]").forEach((el) => {
    const path = el.dataset.pin.split(".");
    let ref = d;
    for (let i = 0; i < path.length - 1; i++) ref = ref[path[i]];
    const key = path[path.length - 1];
    ref[key] = key === "amount" ? Number(el.value.replace(/[^\d]/g, "")) || 0 : el.value;
  });
  card.querySelectorAll("[data-pcheck]").forEach((el) => {
    d.items[el.dataset.pcheck].on = el.checked;
  });
  return d;
}

function bindPlanCard() {
  const card = $("#planCard");
  if (!card) return;

  const nw = $("#pcNew");
  if (nw) nw.addEventListener("click", newPlanChange);
  ["#pcSave", "#pcSaveBottom"].forEach((s) => {
    const b = $(s);
    if (b) b.addEventListener("click", () => savePlan());
  });
  ["#pcSubmit", "#pcSubmitBottom"].forEach((s) => {
    const b = $(s);
    if (b) b.addEventListener("click", submitPlan);
  });
  // 서식 그대로 인쇄 · PDF 저장 (문서만 남기는 인쇄 규칙은 styles.css 의 @media print)
  const pr = $("#pcPrint");
  if (pr) pr.addEventListener("click", () => window.print());
  if (!planEditable()) return;

  // 체크를 켜면 그 구분의 [변경 전 · 변경 후 · 변경 사유] 가 펼쳐진다.
  // 체크를 풀면 다시 접고 칸을 잠근다 — 저장되지 않는 자리에 적고 있지 않도록.
  card.addEventListener("change", (e) => {
    const chk = e.target.closest("[data-pcheck]");
    if (!chk) return;
    const row = chk.closest(".pcd-item");
    const body = row.querySelector(".pcd-item-body");
    row.classList.toggle("on", chk.checked);
    if (body) body.hidden = !chk.checked;
    row.querySelectorAll("textarea, .pcd-free").forEach((el) => {
      el.disabled = !chk.checked;
    });
    if (chk.checked) {
      const first = row.querySelector(".pcd-free, textarea");
      if (first) first.focus();
    }
    markPlanDirty(true);
  });

  const onEdit = (e) => {
    const el = e.target;
    if (!el || !el.matches || !el.matches("[data-pin]")) return;
    if (el.id === "pcAmount") {
      // 금액 칸은 치는 동안 세 자리마다 쉼표를 넣고 한글 표기를 함께 고쳐 쓴다
      const digits = el.value.replace(/[^\d]/g, "").slice(0, 15);
      el.value = digits ? Number(digits).toLocaleString("ko-KR") : "";
      paintPlanAmount();
    }
    markPlanDirty(true);
  };
  card.addEventListener("input", onEdit);
  card.addEventListener("change", onEdit);
}

// 인쇄할 때는 입력칸을 적힌 만큼만 높인다.
// 화면에서는 네 줄짜리 칸이 좋지만, 종이에 그대로 찍으면 빈 칸이 문서를 늘려
// 두 장이면 될 서류가 넉 장이 된다. 인쇄가 끝나면 원래 높이로 되돌린다.
// 예시 문구(placeholder)도 함께 걷어낸다 — 안 적은 칸에 예시가 찍혀 나가면
// 그걸 우리 팀이 적은 내용으로 읽는 사람이 생긴다.
function fitPlanAreas(on) {
  document.querySelectorAll("#planCard [data-pin], #planCard .pcd-free").forEach((el) => {
    if (on) {
      if (el.placeholder) {
        el.dataset.ph = el.placeholder;
        el.placeholder = "";
      }
    } else if (el.dataset.ph != null) {
      el.placeholder = el.dataset.ph;
      delete el.dataset.ph;
    }
    if (el.tagName !== "TEXTAREA") return;
    if (!on) return (el.style.height = "");
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  });
}
window.addEventListener("beforeprint", () => fitPlanAreas(true));
window.addEventListener("afterprint", () => fitPlanAreas(false));

async function planApi(path, method, body) {
  const r = await fetch(
    `/api/t/${encodeURIComponent(TOKEN)}/plan-change${path || ""}`,
    body || method !== "GET"
      ? {
          method: method || "GET",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body || {}),
        }
      : undefined,
  );
  const d = await safeJson(r);
  if (!r.ok) {
    const err = new Error(d.error || "처리하지 못했습니다.");
    err.limit = !!d.limit;
    err.exempt = !!d.exempt;
    // 저장본이 확정본과 같아 확인이 필요한 경우 (#89) — 화면이 체크박스 팝업을 띄울 수 있게 함께 넘긴다
    err.sameAsOfficial = !!d.sameAsOfficial;
    err.sameDocs = d.sameDocs || [];
    throw err;
  }
  return d;
}

// 편성내역이 편성 기준을 벗어나 제출이 막혔다 — 어떤 항목인지 보여주고 편성내역 탭으로 데려간다
// retry : 한도 초과 승인 팀(e.exempt)이 확인 체크 후 다시 낼 때 부르는 함수 (limitAck 를 붙여 제출)
const LIMIT_ACK =
  "일부 비/세목의 총계가 규정을 초과한다는 사실을 인지하고 있으며, 이는 KTP운영사무국의 최종 승인을 받았습니다.";
async function showLimitBlock(e, retry) {
  const [head, , ...lines] = String(e.message || "").split("\n");
  // 사무국이 한도 초과를 승인한 팀 — 확인 체크박스에 체크하면 그대로 낸다
  if (e.exempt && retry) {
    const ok = await UI.confirm({
      title: "편성 기준을 벗어난 항목이 있어요",
      message: `${lines.map(esc).join("<br />")}<br /><br />` +
        "사무국이 이 팀의 한도 초과를 승인해 두었어요. 아래에 체크하면 그대로 최종 제출합니다.",
      ack: LIMIT_ACK,
      confirmText: "확인하고 최종 제출",
      cancelText: "닫기",
      icon: window.ICONS ? ICONS.alert : "",
    });
    if (ok) await retry();
    return;
  }
  const go = await UI.confirm({
    title: "최종 제출할 수 없습니다",
    message: `${esc(head)}<br /><br />${lines.map(esc).join("<br />")}`,
    confirmText: "편성내역 고치기",
    cancelText: "닫기",
    icon: window.ICONS ? ICONS.alert : "",
  });
  if (!go) return;
  // 변경신청서 탭에서 막혔다면 방금 고친 신청서는 서버에 저장되지 않았다 — 옮기기 전에 저장한다.
  // (편성내역을 고친 뒤 [최종 제출]은 저장본을 내므로, 여기서 안 남기면 옛 신청서가 나간다)
  if (meView === "plan" && planDirty && !(await savePlan(true))) return;
  if (meView === "planv2" && window.TeamPlanOfficial && !(await TeamPlanOfficial.save(true))) return;
  goMeTab("budget");
}

// 저장한 사업계획서·편성내역이 확정본과 똑같을 때 — 그대로 내도 되지만, 이번 자료가 최종 회계검토 기준이 됨을
// 체크박스로 한 번 더 확인받는다. 체크하면 retry 가 sameAck 를 붙여 다시 낸다. (서버가 sameAsOfficial 로 알려준다)
async function showSameBlock(e, retry) {
  const docs = e.sameDocs && e.sameDocs.length ? e.sameDocs.join(" · ") : "사업계획서 또는 사업비 편성내역";
  const ok = await UI.confirm({
    title: "기존 내용과 동일해요",
    message:
      `저장한 <b>${esc(docs)}</b>이(가) 기존 내용과 동일합니다.<br />` +
      "최종 회계검토는 이번에 제출하는 자료를 기준으로 진행됩니다.",
    ack: "기존 내용과 동일함을 확인했으며, 이 자료를 최종 회계검토용 최종본으로 제출합니다.",
    confirmText: "확인하고 최종 제출",
    cancelText: "닫기",
    icon: window.ICONS ? ICONS.alert : "",
  });
  if (ok) await retry();
}
window.showSameBlock = showSameBlock;

function applyPlan(d) {
  setPkg(d);
  PLAN = d.current || null;
  PLAN_HISTORY = d.history || [];
  planLoaded = true;
}

async function loadPlan(force) {
  if (planLoaded && !force) return;
  const card = $("#planCard");
  if (!card || !ps()) return;
  try {
    const d = await planApi("", "GET");
    if (!d.ready) {
      card.innerHTML =
        '<div class="empty">사업(협약)변경신청 테이블이 아직 없습니다. KTP운영사무국에 알려주세요.</div>';
      return;
    }
    applyPlan(d);
    card.innerHTML = planCardHtml(PLAN);
    bindPlanCard();
    markPlanDirty(false);
    const st = $("#pcState");
    if (st) st.textContent = "";
    // 승인·보완 결과를 이 화면에서 봤다 — 빨간 점을 끈다
    if (PLAN && PLAN.unseen) markPlanSeen();
  } catch (e) {
    card.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

async function markPlanSeen() {
  try {
    await planApi("/seen", "POST", {});
    if (PLAN) PLAN.unseen = false;
    PLAN_ALERT = false;
    paintPlanDot();
  } catch {}
}

async function savePlan(quiet) {
  const state = $("#pcState");
  if (state) {
    state.textContent = "저장 중…";
    state.className = "mc-state";
  }
  try {
    const d = await planApi("", "PUT", readPlanInput());
    applyPlan(d);
    planDirty = false;
    markPlanDirty(false);
    if (state) {
      state.textContent = "저장됨";
      state.className = "mc-state ok";
    }
    if (!quiet) toast("사업(협약)변경신청서를 저장했습니다", "good");
    return true;
  } catch (e) {
    markPlanDirty(true);
    if (state) {
      state.textContent = e.message || "저장하지 못했습니다";
      state.className = "mc-state warn";
    }
    toast(e.message || "저장하지 못했습니다", "bad");
    return false;
  }
}

async function submitPlan() {
  // 세 문서를 모두 고쳐야 낸다 — 안 고친 문서가 있으면 그 탭으로 데려간다
  if (typeof pkgDraftsReady === "function" && !pkgDraftsReady()) return;
  const input = readPlanInput();
  // 못 내는 이유가 있으면 서버에 보내기 전에 그 자리에서 짚어준다
  const bad = ps().submitError(input);
  if (bad) {
    const state = $("#pcState");
    if (state) {
      state.textContent = bad;
      state.className = "mc-state warn";
    }
    return toast(bad, "bad");
  }
  const picked = ps()
    .chosen(input)
    .map((p) => p.name)
    .join(" · ");
  const ok = await UI.confirm({
    title: "최종 제출할까요?",
    message:
      `<b>변경 구분:</b> ${esc(picked)}<br /><b>협약금액:</b> ${esc(planAmountText(input.pact.amount))}<br /><br />` +
      "저장해 둔 <b>사업계획서 · 사업비 편성내역</b> 변경도 이 신청서와 함께 사무국에 갑니다.<br />" +
      "검토가 끝날 때까지는 세 문서 모두 고칠 수 없습니다.",
    confirmText: "제출",
    icon: window.ICONS ? ICONS.send : "",
  });
  if (!ok) return;
  const send = async (acks) => {
    acks = acks || {};
    try {
      const d = await planApi("/submit", "POST", { ...input, ...acks });
      applyPlan(d);
      planDirty = false;
      await loadPlan(true);
      toast("신청서를 제출했습니다. 사무국 검토를 기다려주세요.", "good");
    } catch (e) {
      if (e.limit && !acks.limitAck) return showLimitBlock(e, () => send({ ...acks, limitAck: true }));
      if (e.sameAsOfficial && !acks.sameAck) return showSameBlock(e, () => send({ ...acks, sameAck: true }));
      toast(e.message || "제출하지 못했습니다", "bad");
    }
  };
  return send();
}

async function newPlanChange() {
  const ok = await UI.confirm({
    title: "새 변경신청을 시작할까요?",
    message:
      "승인된 신청서는 <b>지난 신청 이력</b>으로 남고, 새 신청서가 열립니다.<br />" +
      "신청기관 정보와 협약 현황은 그대로 옮겨옵니다.",
    confirmText: "새로 작성",
    icon: window.ICONS ? ICONS.edit : "",
  });
  if (!ok) return;
  try {
    const d = await planApi("/new", "POST", {});
    applyPlan(d);
    await loadPlan(true);
    toast("새 변경신청서를 만들었습니다", "good");
  } catch (e) {
    toast(e.message || "만들지 못했습니다", "bad");
  }
}

// 세 탭(변경신청 · 사업계획서 · 편성내역) 오른쪽 맨 위에 같은 안내를 둔다
function pkgGuideHtml() {
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  return `<div class="rail-card rail-guide">
    <h3>${ic("help")}<span>사업비를 바꾸고 싶다면?</span></h3>
    <ol class="pkg-guide">
      <li><b>사업(협약)변경신청</b><span>무엇을 왜 바꾸는지 적어요</span></li>
      <li><b>사업계획서</b><span>바뀐 내용에 맞게 고쳐요</span></li>
      <li><b>사업비 편성내역 관리</b><span>금액을 세부 항목까지 맞춰요</span></li>
      <li><b>최종 제출</b><span>사무국이 확인하고 한 번에 승인해요</span></li>
    </ol>
    <p class="rail-note">중간중간 <b>저장</b>은 언제든 할 수 있어요. 저장만으로는 접수되지 않으니 마지막에 꼭 <b>최종 제출</b>을 눌러주세요.
      승인 전까지는 지금 확정된 사업계획이 그대로 쓰여요.</p>
  </div>`;
}

function planRailHtml() {
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  return `${pkgGuideHtml()}<div class="rail-card">
    <h3>${ic("list")}<span>어떻게 신청하나요</span></h3>
    <ol class="how-list">
      <li><b>신청기관 정보</b>와 <b>협약 현황</b>을 적습니다. 협약금액은 숫자만 적으면
        <b>일금 ○○○원(금○○○원)</b>으로 자동 표기됩니다.</li>
      <li><b>변경 구분</b>을 체크하면 그 항목의 입력칸이 열립니다.
        <b>변경 전 · 변경 후 · 변경 사유</b>를 구체적으로 적습니다.</li>
      <li>적는 도중에는 <b>저장</b>으로 보관합니다. 저장만으로는 접수되지 않습니다.</li>
      <li>다 적었으면 <b>[신청서 제출]</b> — 이때 사무국에 접수되고 알림이 갑니다.</li>
      <li>사무국이 <b>승인</b>하거나 <b>보완</b>을 요청하면 이 화면에 표시됩니다.</li>
    </ol>
    <p class="rail-note">
      회색 이탤릭 글씨는 <b>작성 예시</b>입니다. 그대로 저장되지 않으니 우리 팀 내용으로 적어주세요.
    </p>
  </div>
  <div class="rail-card rail-quiet">
    <h3>${ic("alert")}<span>꼭 알아두세요</span></h3>
    <ul class="tp-list plain">
      <li><span>변경사항이 <b>생기기 전에</b> 신청해 사전 승인을 받아야 합니다.</span></li>
      <li><span>승인 전에 임의로 집행하면 <b>협약 위반</b>이 될 수 있습니다.</span></li>
      <li><span>사업비·참여인력을 바꾸는 신청은 <b>사업비 편성내역 관리</b> ·
        <b>참여 인력</b> 탭에도 상세 내용을 반영해주세요.</span></li>
    </ul>
  </div>`;
}

// ===== 사업계획서 =====
// 『글로벌 인재·팀 사업계획서』 서식을 시스템 안의 문서로 옮겼다.
// 팀이 서식대로 쓴 PDF 를 올리면 브라우저가 글을 읽어 칸을 채운다(/assets/plan-doc.js).
// 읽어낸 내용은 바로 저장하지 않는다 — 팀이 확인하고 [저장]을 눌러야 남는다.
// PDF 파일은 서버로 보내지 않는다. 읽어낸 글만 저장된다.
let DOC = null; // 서버가 준 마지막 저장본 { doc, sourceName, importedAt, updatedAt }
let docLoaded = false;
let docDirty = false;
// 방금 PDF 에서 불러와 아직 저장하지 않은 것
//   { name, missing, teamName, budget: PDF 에서 읽은 [별첨] { pdf, check, unknown } | null }
let docImport = null;
// [초기화] 후 아직 저장하지 않았다 — 저장할 때 "어느 PDF 에서 불러왔다" 는 기록도 지운다
let docReset = false;
// 사업계획서의 [별첨] 사업비 편성 기준 (budget.js 모양, 없으면 null).
// [사업비 편성내역 관리] 탭과는 연동하지 않는다 — 두 탭을 같은 값으로 맞출지는 아직 정하지 않았다.
let docBudget = null;

const pd = () => window.PlanDoc;

function markDocDirty(on) {
  docDirty = !!on;
  ["#pdSave", "#pdSaveBottom"].forEach((s) => {
    const b = $(s);
    if (b) b.disabled = !docDirty;
  });
  const st = $("#pdMsg");
  if (st && docDirty) {
    st.textContent = "저장하지 않은 변경이 있습니다";
    st.className = "mc-state warn";
  }
}

function docStateHtml() {
  const ic = (k) => (window.ICONS ? ICONS[k] || "" : "");
  const when = (v) =>
    v ? new Date(v).toLocaleString("ko-KR", { dateStyle: "medium", timeStyle: "short" }) : "";

  if (docImport) {
    const miss = docImport.missing
      .map((k) => (pd().SECTIONS.find((s) => s.key === k) || {}).label)
      .filter(Boolean);
    // 다른 팀 파일을 잘못 올린 건 아닌지 — 팀명이 다르면 짚어준다
    const other =
      docImport.teamName && TEAM && TEAM.name && squashName(docImport.teamName) !== squashName(TEAM.name);
    // 확인할 것을 중요한 순서대로 한 줄씩 — 경고(다른 팀 파일 · 못 찾은 칸 · 합계 불일치)가 먼저,
    // 잘 들어간 것은 뒤에. 한 문단으로 이어 쓰면 어디를 고쳐야 하는지 눈에 안 들어온다.
    const rows = [];
    if (other)
      rows.push(["warn", `<b>다른 팀 파일 같아요.</b> PDF 팀명은 <b>${esc(docImport.teamName)}</b>, 우리 팀은 <b>${esc(TEAM.name)}</b>입니다.`]);
    rows.push(
      miss.length
        ? ["warn", `<b>못 찾은 칸:</b> ${esc(miss.join(", "))} — 직접 적어주세요.`]
        : ["ok", "사업계획서 여섯 칸을 모두 채웠어요."],
    );
    rows.push(...docBudgetRows(docImport.budget));
    const mark = (k) => (k === "ok" ? ic("check") : k === "warn" ? ic("alert") : ic("dash"));
    return `<div class="roster-state locked pd-import">${ic("upload")}
      <div><b>${esc(docImport.name)} 내용을 채웠어요. 아직 저장 전이에요.</b>
      <ul class="pd-checks">${rows.map(([k, t]) => `<li class="${k}">${mark(k)}<span>${t}</span></li>`).join("")}</ul>
      <span>아래 칸을 누르면 <b>바로 고칠 수 있어요.</b> 줄이 어색하게 끊기거나 원본과 다른 곳은 고친 뒤 <b>[저장]</b>을 눌러주세요.</span></div>
    </div>`;
  }
  if (DOC && DOC.mode === "change" && !docImport && !docReset)
    return `<div class="roster-state locked">${ic("edit")}
      <div><b>변경신청 중이에요 — 여기서 고친 내용은 승인 전까지 초안으로만 남아요.</b>
      <span>저장한 뒤 <b>최종 제출</b>을 눌러야 사무국이 확인해요. 승인되면 이 내용이 공식 사업계획서가 됩니다.</span></div>
    </div>`;
  if (DOC && DOC.mode === "review")
    return `<div class="roster-state free">${ic("clock")}
      <div><b>최종 제출한 내용이에요. 사무국 검토 중이에요.</b>
      <span>검토가 끝날 때까지는 고칠 수 없어요.</span></div>
    </div>`;
  if (DOC && DOC.register && !docReset)
    return DOC.register.autoFilledAt
      ? `<div class="roster-state locked pd-register">${ic("file")}
      <div><b>제출하신 수정사업계획서로 칸을 채워 두었어요. 확인하고 등록해주세요.</b>
      <span>${DOC.register.sourceName ? `<b>${esc(DOC.register.sourceName)}</b>에서 읽었어요. ` : ""}${
        DOC.register.ocr
          ? "이 파일은 글자 정보가 없어 <b>화면의 글자를 인식(OCR)해 채웠어요.</b> 숫자 · 영문 · 이름이 틀릴 수 있으니 원본과 한 줄씩 비교해주세요."
          : "PDF 를 옮겨 담은 거라 줄이 어색하게 끊긴 곳이 있을 수 있어요."
      }
      칸을 눌러 고친 뒤 <b>[저장]</b>, 원본과 다 맞으면 <b>[등록 완료]</b>를 눌러주세요. 변경신청은 하지 않아도 돼요.</span></div>
    </div>`
      : `<div class="roster-state locked pd-register">${ic("upload")}
      <div><b>사업계획서만 아직 등록 전이에요.</b>
      <span>사무국에 마지막으로 낸 <b>수정사업계획서</b> 파일(PDF·Word)을 <b>[파일 불러오기]</b>로 올리고, 확인한 뒤 <b>[등록 완료]</b>를 눌러주세요.
      변경신청은 하지 않아도 돼요.</span></div>
    </div>`;
  if (DOC && DOC.mode === "locked")
    return `<div class="roster-state free">${ic("lock")}
      <div><b>사무국이 확정한 사업계획서예요.</b>
      <span>바꾸려면 위의 <b>[변경신청 시작]</b>을 눌러 변경신청서부터 써주세요. 인쇄 · PDF 는 언제든 할 수 있어요.</span></div>
    </div>`;
  if (docReset)
    return `<div class="roster-state locked">${ic("alert")}
      <div><b>칸을 모두 비웠습니다. 아직 저장되지 않았습니다.</b>
      <span><b>[저장]</b>을 누르면 비운 상태로 저장됩니다. 되돌리려면 저장하지 말고 새로고침하세요.</span></div>
    </div>`;
  if (!DOC || !DOC.updatedAt)
    return `<div class="roster-state free">${ic("upload")}
      <div><b>아직 작성 전입니다.</b>
      <span>작성해 둔 사업계획서 파일(PDF·Word)이 있는 경우 <b>[파일 불러오기]</b>를 눌러 선택해주세요.
      사업계획서 내용과 [별첨] 사업비 편성 기준이 자동으로 채워집니다. 직접 적어도 됩니다.</span></div>
    </div>`;
  return `<div class="roster-state free">${ic("checkCircle")}
    <div><b>${esc(when(DOC.updatedAt))} 저장됨</b>
    <span>${
      DOC.sourceName
        ? `${esc(DOC.sourceName)} 에서 불러온 내용입니다 (${esc(when(DOC.importedAt))}). `
        : ""
    }이 화면에서 바로 고쳐 저장할 수 있습니다.</span></div>
  </div>`;
}
const squashName = (s) => String(s || "").replace(/\s/g, "").toLowerCase();

// PDF 를 막 불러왔을 때 [별첨] 이 어떻게 들어갔는지 — 안내 목록의 줄들 ([종류, 문장])
function docBudgetRows(bud) {
  if (!bud) return [["warn", "<b>[별첨] 사업비 편성 기준</b> 표는 찾지 못했어요."]];
  const calc = bs().compute(docBudget);
  const label = (k) => {
    const r = bs().ROW_BY_KEY[k];
    return r ? `${r.group} · ${r.item}` : k;
  };
  const pdf = bud.pdf;
  const same = pdf && pdf.sum === calc.total && pdf.gov === calc.gov;
  const rows = [
    pdf && !same
      ? ["warn", `<b>[별첨] 합계가 PDF와 달라요.</b> 여기서는 ${esc(bwon(calc.total))}원, PDF에는 ${esc(bwon(pdf.sum))}원입니다. 맨 아래 표를 확인해주세요.`]
      : ["ok", `[별첨] 사업비 편성 기준을 맨 아래에 채웠어요 (총사업비 ${esc(bwon(calc.total))}원${pdf ? ", PDF 합계와 같음" : ""}).`],
  ];
  if (bud.unknown && bud.unknown.length)
    rows.push(["warn", `<b>편성내역에 없는 세목이라 넣지 못한 줄:</b> ${bud.unknown
      .map((u) => `${esc(u.item)} ${esc(bwon(u.sum))}원`).join(", ")} — 맞는 세목에 직접 넣어주세요.`]);
  if (bud.check.length)
    rows.push(["info", `산출내역을 항목별로 나누지 못해 한 줄로 넣은 세목: <b>${esc(bud.check.map(label).join(", "))}</b> (금액은 맞아요).`]);
  rows.push(["info", "[사업비 편성내역 관리] 탭에는 반영되지 않아요."]);
  return rows;
}

// 확정됐거나 검토 중이면 칸을 잠근다 (서버도 같은 이유로 저장을 거부한다).
// 확정 팀이라도 최초 등록 전이면(register) 이 탭만은 열려 있다.
const docLockedNow = () =>
  !!(DOC && (DOC.mode === "review" || (DOC.mode === "locked" && !DOC.register)));
function docCardHtml(doc) {
  const ic = (k) => (window.ICONS ? ICONS[k] || "" : "");
  const lock = docLockedNow();
  const reg = !!(DOC && DOC.register);
  const regBtn = (id) => (reg ? `<button class="btn primary${id === "pdRegister" ? " sm" : ""}" id="${id}" type="button">등록 완료</button>` : "");
  return `
  <div class="card-head split pc-bar">
    <div class="ch-left">
      <h2>사업계획서</h2>
      <p class="hint">협약 때 제출한 글로벌 인재·팀 사업계획서입니다.</p>
    </div>
    <div class="ch-right">
      ${lock ? "" : `<button class="btn ghost sm icon-btn" id="pdReset" type="button"
        data-tip="모든 칸을 비우고 처음부터 다시 씁니다">
        ${ic("refresh")}<span>초기화</span></button>`}
      <button class="btn ghost sm icon-btn" id="pdPrint" type="button"
        data-tip="이 서식 그대로 인쇄하거나 PDF 로 저장합니다">
        ${ic("file")}<span>인쇄 · PDF</span></button>
      ${lock ? "" : `<button class="btn ghost sm icon-btn" id="pdImport" type="button"
        data-tip="서식대로 쓴 사업계획서 파일(PDF·Word)을 올리면 칸이 자동으로 채워집니다">
        ${ic("upload")}<span>파일 불러오기</span></button>
      <input type="file" id="pdFile" accept="application/pdf,.pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx" hidden />
      <button class="btn ${reg ? "ghost" : "primary"} sm" id="pdSave" type="button" disabled>저장</button>${regBtn("pdRegister")}`}
    </div>
  </div>

  <div class="pc-state" id="pdState">${docStateHtml()}</div>
  ${lock ? "" : `<div class="pd-checks-box" id="pdChecks" hidden></div>`}

  <div class="pc-paper" id="pdPaper">${pd().docHtml(doc, { locked: docLockedNow() })}
    <div class="pdd-bud" id="pdBudget"></div>
  </div>

  <div class="bd-foot">
    <span class="mc-state" id="pdMsg"></span>
    ${lock ? "" : `<button class="btn ${reg ? "ghost" : "primary"}" id="pdSaveBottom" type="button" disabled>저장</button>${regBtn("pdRegisterBottom")}`}
  </div>`;
}

// 본문 칸은 적힌 만큼 늘어난다 — 몇 문단짜리 글을 작은 칸 안에서 스크롤하며 읽지 않게
function fitDocArea(el) {
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight + 2}px`;
}
const fitDocAreas = () => document.querySelectorAll("#docCard .pdd-area").forEach(fitDocArea);

function readDocInput() {
  const d = { info: {}, sections: {} };
  document.querySelectorAll("#docCard [data-dpin]").forEach((el) => {
    const [grp, key] = el.dataset.dpin.split(".");
    d[grp][key] = el.value;
  });
  d.budget = docBudget;
  return d;
}

function renderDoc(doc) {
  const card = $("#docCard");
  if (!card) return;
  docBudget = (doc && doc.budget) || null;
  card.innerHTML = docCardHtml(doc);
  bindDocCard();
  fitDocAreas();
  paintDocBudget();
  paintDocChecks();
}

// ---- 다시 볼 곳 ----
// PDF 를 옮겨 담은 내용은 비었거나 모양이 이상한 칸이 남을 수 있다 — 그 칸에 표시를 하고 위에 모아 보여준다.
// 다 잘 들어갔다고 넘기지 않게, 고칠 때마다 다시 센다. (판정 규칙은 plan-doc.js 의 checks)
const docIssues = () => pd().checks(readDocInput(), { teamName: (TEAM && TEAM.name) || "" });
function paintDocChecks() {
  const box = $("#pdChecks");
  if (!box) return; // 확정·검토 중이면 고칠 수 없으니 표시하지 않는다
  document.querySelectorAll("#docCard .pd-flag").forEach((el) => {
    el.classList.remove("pd-flag");
    el.removeAttribute("aria-invalid");
    el.removeAttribute("title");
  });
  const list = docIssues();
  for (const c of list) {
    const el = document.querySelector(`#docCard [data-dpin="${c.at}"]`);
    if (!el) continue;
    el.classList.add("pd-flag");
    el.setAttribute("aria-invalid", "true");
    el.title = c.text;
  }
  // 아직 아무것도 안 쓴 문서에는 "비어 있어요" 를 늘어놓지 않는다
  box.hidden = !list.length || pd().isEmpty(readDocInput());
  if (box.hidden) return;
  const ic = (k) => (window.ICONS ? ICONS[k] || "" : "");
  box.innerHTML = `${ic("alert")}<div><b>확인할 곳 ${list.length}곳</b>
    <span>빨갛게 표시한 칸이에요. 원본 PDF 와 비교해 고쳐주세요. 원본이 맞다면 그대로 두어도 돼요.</span>
    <ul>${list.map((c) => `<li><button type="button" data-pdgo="${esc(c.at)}"><b>${esc(c.label)}</b> ${esc(c.text)}</button></li>`).join("")}</ul></div>`;
  box.querySelectorAll("[data-pdgo]").forEach((b) =>
    b.addEventListener("click", () => {
      const el = document.querySelector(`#docCard [data-dpin="${b.dataset.pdgo}"]`);
      if (!el) return;
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.focus({ preventScroll: true });
    }),
  );
}
let docCheckTimer = null;

// ---- 사업계획서 아래 [별첨] 사업비 편성 기준 ----
// PDF 에서 읽은 [별첨] 을 원본 모양으로 보여준다 (읽기 전용).
// [사업비 편성내역 관리] 탭과는 연동하지 않고, 소계·합계 계산식(budget.js)만 같이 쓴다.
// 세목 구성비는 원본 [별첨] 처럼 총사업비 대비다 (편성내역 탭은 정부출연금 대비라 다르다).
function docBudgetHtml(calc, pending) {
  // 표는 사무국 화면과 같은 것을 쓴다 (plan-doc.js 의 annexHtml)
  return pd().annexHtml(calc, { pending });
}

// PDF 에서 [별첨] 을 불러오기 전에는 자리만 비워 둔다
function paintDocBudget() {
  const box = $("#pdBudget");
  if (!box || !bs()) return;
  box.innerHTML = docBudget
    ? docBudgetHtml(bs().compute(docBudget), !!docImport)
    : `<div class="pdd-bud-head"><h2 class="pcd-h">[별첨] 사업비 편성 기준</h2></div>
      <div class="pdd-bud-empty">사업계획서 PDF 를 불러오면 [별첨] 사업비 편성 기준이 여기에 채워집니다.</div>`;
}

// [인쇄 · PDF] — 화면 서식 대신 Word 원본과 같은 모양의 종이 서식을 따로 그려서 찍는다.
// 저장 전에 고친 내용도 그대로 나가도록 지금 칸에 적힌 값을 읽는다.
function printDoc() {
  let sheet = $("#pdPrintSheet");
  if (!sheet) {
    sheet = document.createElement("div");
    sheet.id = "pdPrintSheet";
    document.body.appendChild(sheet);
  }
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul" }).format(new Date());
  sheet.innerHTML = pd().printHtml(readDocInput(), docBudget ? bs().compute(docBudget) : null, {
    year: (TEAM && TEAM.year) || Number(today.slice(0, 4)),
    date: today,
  });
  document.body.classList.add("pd-printing");
  const done = () => {
    document.body.classList.remove("pd-printing");
    window.removeEventListener("afterprint", done);
  };
  window.addEventListener("afterprint", done);
  window.print();
}

function bindDocCard() {
  const card = $("#docCard");
  ["#pdSave", "#pdSaveBottom"].forEach((s) => {
    const b = $(s);
    if (b) b.addEventListener("click", () => saveDoc());
  });
  const pr = $("#pdPrint");
  if (pr) pr.addEventListener("click", printDoc);
  ["#pdRegister", "#pdRegisterBottom"].forEach((s) => {
    const b = $(s);
    if (b) b.addEventListener("click", () => registerDoc());
  });
  if (!$("#pdReset")) return; // 확정·검토 중이면 고치는 버튼이 없다 (인쇄만 남는다)
  $("#pdReset").addEventListener("click", resetDoc);
  const file = $("#pdFile");
  $("#pdImport").addEventListener("click", () => file.click());
  file.addEventListener("change", () => {
    const f = file.files && file.files[0];
    file.value = ""; // 같은 파일을 다시 골라도 change 가 오게
    if (f) importDoc(f);
  });
  card.addEventListener("input", (e) => {
    if (!e.target.matches || !e.target.matches("[data-dpin]")) return;
    if (e.target.classList.contains("pdd-area")) fitDocArea(e.target);
    markDocDirty(true);
    clearTimeout(docCheckTimer);
    docCheckTimer = setTimeout(paintDocChecks, 300);
  });
}

async function importDoc(file) {
  const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
  if (!/\.(pdf|docx)$/i.test(file.name) && file.type !== "application/pdf" && file.type !== DOCX)
    return toast("PDF 또는 Word(docx) 파일만 불러올 수 있습니다", "bad");
  const btn = $("#pdImport");
  if (btn) btn.disabled = true;
  const msg = $("#pdMsg");
  if (msg) {
    msg.textContent = "파일을 읽는 중…";
    msg.className = "mc-state";
  }
  const done = () => {
    if (btn) btn.disabled = false;
    if (msg && msg.textContent === "파일을 읽는 중…") msg.textContent = "";
  };
  try {
    let r;
    try {
      r = await pd().read(await file.arrayBuffer());
    } catch (e) {
      sendReadLog(() => pd().readSummary(null, file, e), file);
      throw e;
    }
    sendReadLog(() => pd().readSummary(r, file), file);
    // [별첨] 표 — 사업계획서 안에만 넣는다 ([사업비 편성내역 관리] 탭은 건드리지 않는다)
    const bud = r.budget && !r.budget.error && r.budget.input ? r.budget : null;
    const input = bud ? bs().normalize(bud.input) : null;

    // 적어 둔 내용이 있으면 덮어쓰기 전에 묻는다 (저장 전까지는 되돌릴 수 있다는 것도 함께)
    if (!pd().isEmpty(readDocInput()) || docBudget) {
      const ok = await UI.confirm({
        title: "불러온 내용으로 바꿀까요?",
        message:
          `지금 적혀 있는 <b>사업계획서</b> 내용이 <b>${esc(file.name)}</b> 의 내용으로 바뀝니다.<br />` +
          "[저장]을 누르기 전까지는 저장되지 않으니, 마음에 들지 않으면 새로고침하면 됩니다.",
        confirmText: "불러오기",
        icon: window.ICONS ? ICONS.upload : "",
      });
      if (!ok) return done();
    }

    const hasBudget = input && !bs().compute(input).empty;
    docImport = {
      name: file.name,
      missing: r.missing,
      teamName: r.info.teamName || "",
      budget: hasBudget ? bud : null,
    };
    docReset = false;
    renderDoc({ info: r.info, sections: r.sections, budget: hasBudget ? input : null });
    markDocDirty(true);
    toast("불러온 내용을 채웠습니다. 확인 후 저장해주세요.", "good");
  } catch (e) {
    if (btn) btn.disabled = false;
    if (msg) {
      msg.textContent = e.message || "파일을 읽지 못했습니다";
      msg.className = "mc-state warn";
    }
    // 토스트는 금방 사라진다 — 무엇이 안 됐는지 맨 위 안내 칸에 남겨둔다 (적혀 있던 내용은 그대로)
    const st = $("#pdState");
    if (st)
      st.innerHTML = `<div class="roster-state pc-fix">${window.ICONS ? ICONS.alert : ""}
        <div><b>${esc(file.name)} 을(를) 읽지 못했습니다.</b>
        <span>${esc(e.message || "")}<br />
        『글로벌 인재·팀 사업계획서』 서식 그대로의 PDF 또는 Word(docx) 파일인지 확인해주세요.
        지금 적혀 있던 내용은 바뀌지 않았습니다.</span></div>
      </div>`;
    toast(e.message || "파일을 읽지 못했습니다", "bad");
  }
}

// 개발 로그 — 불러오기 결과 요약을 사무국에 남긴다 (본문 글은 보내지 않는다).
// 빠진 곳이 있었으면(서버가 wantOriginal 로 알려준다) 원본 PDF 도 이어서 보낸다 — 사무국이 원본을 보며 고치게.
// 원본은 사무국 드라이브에 두었다가 확인이 끝나거나 30일이 지나면 지운다.
// 기다리지 않고, 요약 만들기나 보내기가 실패해도 불러오기는 그대로 간다.
function sendReadLog(make, file) {
  const base = `/api/t/${encodeURIComponent(TOKEN)}/pdf-read-log`;
  try {
    const summary = make();
    fetch(base, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(summary),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d || !d.wantOriginal || !d.id || !file || file.size > 4 * 1024 * 1024) return;
        return fetch(`${base}/${encodeURIComponent(d.id)}/file`, {
          method: "POST",
          headers: { "Content-Type": "application/pdf" },
          body: file,
        });
      })
      .catch(() => {});
  } catch (e) {
    /* 기록 실패는 무시 */
  }
}

async function docApi(method, body, sub) {
  const r = await fetch(
    `/api/t/${encodeURIComponent(TOKEN)}/plan-doc${sub || ""}`,
    method === "GET"
      ? undefined
      : { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body || {}) },
  );
  const d = await safeJson(r);
  if (!r.ok) throw new Error(d.error || "처리하지 못했습니다.");
  return d;
}

async function loadDoc(force) {
  if (docLoaded && !force) return;
  const card = $("#docCard");
  if (!card || !pd()) return;
  try {
    const d = await docApi("GET");
    if (!d.ready) {
      card.innerHTML =
        '<div class="empty">사업계획서 테이블이 아직 없습니다. KTP운영사무국에 알려주세요.</div>';
      return;
    }
    DOC = d;
    setPkg(d);
    docLoaded = true;
    docImport = null;
    renderDoc(d.doc);
    markDocDirty(false);
  } catch (e) {
    card.innerHTML = `<div class="empty">${esc(e.message)}</div>`;
  }
}

async function saveDoc() {
  const msg = $("#pdMsg");
  if (msg) {
    msg.textContent = "저장 중…";
    msg.className = "mc-state";
  }
  try {
    const body = readDocInput();
    if (docImport) body.source = docImport.name;
    else if (docReset) body.clearSource = true;
    DOC = await docApi("PUT", body);
    setPkg(DOC);
    docImport = null;
    docReset = false;
    markDocDirty(false);
    const st = $("#pdState");
    if (st) st.innerHTML = docStateHtml();
    const btn = $("#pdImport");
    if (btn) btn.disabled = false;
    if (msg) {
      msg.textContent = "저장됨";
      msg.className = "mc-state ok";
    }
    paintDocBudget(); // "아직 저장 전" 표시를 걷는다
    toast("사업계획서를 저장했습니다", "good");
  } catch (e) {
    markDocDirty(true);
    if (msg) {
      msg.textContent = e.message || "저장하지 못했습니다";
      msg.className = "mc-state warn";
    }
    toast(e.message || "저장하지 못했습니다", "bad");
  }
}

// [등록 완료] — 최초 등록을 마친다. 저장 안 한 고침이 있으면 먼저 저장하고 등록한다.
async function registerDoc() {
  if (pd().isEmpty(readDocInput())) return toast("사업계획서 칸을 먼저 채워주세요", "bad");
  // 다 잘 들어갔다고 믿고 누르지 않게 — 남은 확인할 곳을 한 번 더 보여주고, 원본과 비교했는지 묻는다
  const left = docIssues();
  const ok = await UI.confirm({
    title: left.length ? `확인할 곳이 ${left.length}곳 남았어요` : "원본과 비교해 확인하셨나요?",
    message:
      (left.length
        ? `<ul class="pd-confirm-list">${left
            .slice(0, 6)
            .map((c) => `<li><b>${esc(c.label)}</b> ${esc(c.text)}</li>`)
            .join("")}${left.length > 6 ? `<li>외 ${left.length - 6}곳</li>` : ""}</ul>` +
          "원본과 같은 내용이면 그대로 등록해도 돼요.<br />"
        : "기본정보 · 여섯 칸 · [별첨]이 제출하신 원본과 같은지 한 번 더 확인해주세요.<br />") +
      (DOC.mode === "free"
        ? "등록한 뒤에도 사무국이 사업비를 확정하기 전까지는 이 화면에서 바로 고칠 수 있어요."
        : "등록하면 지금 내용이 <b>공식 사업계획서</b>가 되고, 그 뒤로는 <b>사업(협약)변경신청</b>으로만 바꿀 수 있어요."),
    confirmText: left.length ? "그대로 등록" : "확인했어요, 등록",
    cancelText: left.length ? "더 고칠게요" : "취소",
    icon: window.ICONS ? (left.length ? ICONS.alert : ICONS.checkCircle) : "",
  });
  if (!ok) return;
  if (docDirty) {
    await saveDoc();
    if (docDirty) return; // 저장이 안 됐다 — 안내는 saveDoc 이 이미 띄웠다
  }
  try {
    DOC = await docApi("POST", {}, "/register");
    setPkg(DOC);
    renderDoc(DOC.doc);
    markDocDirty(false);
    toast("사업계획서를 등록했어요", "good");
  } catch (e) {
    toast(e.message || "등록하지 못했습니다", "bad");
  }
}

// [초기화] — 칸을 모두 비운다. 저장해야 실제로 지워지고, 그 전에는 새로고침으로 되돌릴 수 있다.
async function resetDoc() {
  const ok = await UI.confirm({
    title: "사업계획서를 초기화할까요?",
    message:
      "사업계획서의 모든 칸을 비웁니다.<br />" +
      "<b>[저장]</b>을 눌러야 실제로 지워지고, 저장하기 전에는 새로고침하면 되돌릴 수 있습니다.",
    confirmText: "초기화",
    icon: window.ICONS ? ICONS.refresh : "",
  });
  if (!ok) return;
  docImport = null;
  docReset = true;
  renderDoc({});
  markDocDirty(true);
  toast("칸을 모두 비웠습니다. 저장하면 반영됩니다.", "good");
}

function docRailHtml() {
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  return `<div class="rail-card rail-new">
    <h3>${ic("upload")}<span>새 기능 · 사업계획서를 여기서 관리해요</span></h3>
    <p class="rail-note">예전에는 증빙 제출에 사업계획서 파일을 올렸죠. 이제는 이 탭에서 <b>[파일 불러오기]</b>로 한 번만 올리면
      내용과 [별첨] 사업비 편성 기준이 자동으로 채워져요. 그 뒤로는 여기서 바로 고치면 돼요.</p>
  </div>
  ${pkgGuideHtml()}
  <div class="rail-card">
    <h3>${ic("list")}<span>이렇게 쓰세요</span></h3>
    <ol class="how-list">
      <li>작성해 둔 사업계획서 파일(PDF·Word)이 있는 경우 <b>[파일 불러오기]</b>를 눌러 파일을 고르세요.
        사업계획서 내용과 맨 아래 [별첨] 사업비 편성 기준이 자동으로 채워집니다.</li>
      <li>채워진 내용이 원본과 같은지 확인하고, 다른 곳은 바로 고쳐주세요.</li>
      <li><b>[저장]</b>을 누르면 저장됩니다.
        다음부터는 PDF 없이 여기서 바로 고치면 됩니다.</li>
    </ol>
  </div>
  <div class="rail-card rail-quiet">
    <h3>${ic("alert")}<span>꼭 알아두세요</span></h3>
    <ul class="tp-list plain">
      <li><span>한글·워드에서 <b>'PDF로 저장'</b>한 파일을 올려주세요.
        종이를 스캔하거나 사진으로 찍은 PDF 는 글자를 읽을 수 없습니다.</span></li>
      <li><span>올린 PDF 는 칸을 채우는 데 씁니다. 다만 읽다가 빠진 곳이 생기면 KTP운영사무국이 원본을 보고
        고칠 수 있도록 사무국 드라이브에 잠시 보관하고, 확인이 끝나거나 30일이 지나면 지웁니다.
        내용은 <b>[인쇄 · PDF]</b>로 언제든 다시 만들 수 있습니다.</span></li>
      <li><span>처음부터 다시 쓰고 싶다면 <b>[초기화]</b>를 누르세요.</span></li>
    </ul>
  </div>`;
}

// ---- 사업비 변경 묶음: 변경신청서 → 사업계획서 → 편성내역 → [최종 제출] ----
// 세 문서는 한 번에 고치고 한 번에 승인받는다 (서버 editMode).
//   free   : 확정 전 — 사업계획서·편성내역을 바로 고친다
//   change : 변경신청 작성 중 — 고친 내용은 승인 전까지 초안으로만 남는다
//   review : 최종 제출, 사무국 검토 중 — 못 고친다
//   locked : 확정됨 — 바꾸려면 변경신청부터
let PKG = { mode: "free" };
function setPkg(d) {
  if (!d || !d.mode) return;
  PKG = { ...(d.pkg || {}), mode: d.mode };
  paintPkgBar();
}
const PKG_STEPS = [
  { view: "planv2", label: "사업(협약)변경신청서", saved: (p) => p.planSaved },
  { view: "doc", label: "사업계획서", saved: (p) => p.docSaved },
  { view: "budget", label: "사업비 편성내역", saved: (p) => p.budgetSaved },
];
function paintPkgBar() {
  const box = $("#mePkg");
  if (!box) return;
  const show = ["plan", "planv2", "doc", "budget"].includes(meView);
  box.hidden = !show;
  if (!show) return;
  const ic = (k) => (window.ICONS ? ICONS[k] || "" : "");
  const p = PKG;
  if (p.mode === "free") {
    box.className = "me-pkg quiet";
    box.innerHTML = `${ic("edit")}<div><b>아직 확정 전이에요.</b>
      <span>사업계획서와 사업비 편성내역을 바로 고치고 저장할 수 있어요. 사무국이 확정한 뒤에는 <b>사업(협약)변경신청</b>으로만 바꿀 수 있어요.</span></div>`;
    return;
  }
  // 사업계획서만 최초 등록 전 — 이 탭에서는 변경신청 대신 등록을 안내한다 (안내는 아래 칸에 있다)
  if (p.mode === "locked" && meView === "doc" && DOC && DOC.register) {
    box.hidden = true;
    return;
  }
  if (p.mode === "locked") {
    box.className = "me-pkg quiet";
    box.innerHTML = `${ic("lock")}<div><b>사무국이 확정한 사업계획이에요.</b>
      <span>사업비를 바꾸려면 변경신청서부터 쓰고, 이어서 사업계획서 · 편성내역을 고친 뒤 <b>최종 제출</b>을 눌러주세요.</span></div>
      <button class="btn primary sm" type="button" data-pkgstart>변경신청 시작</button>`;
    return;
  }
  const review = p.mode === "review";
  const steps = PKG_STEPS.map((st, i) => {
    const done = st.saved(p);
    const cur = st.view === meView;
    return `<button type="button" class="pkg-step${cur ? " cur" : ""}${done ? " done" : ""}" data-pkggo="${st.view}">
        <span class="pkg-no">${done ? ic("check") : i + 1}</span>
        <span class="pkg-txt"><b>${st.label}</b><small>${review ? "제출함" : done ? "저장됨" : "아직 안 고침"}</small></span>
      </button>`;
  }).join(`<span class="pkg-line"></span>`);
  // 세 문서를 모두 고쳐야 낼 수 있다 — 아직 안 고친 문서를 이름으로 짚어준다
  const allSaved = PKG_STEPS.every((st) => st.saved(p));
  const left = PKG_STEPS.filter((st) => !st.saved(p)).map((st) => st.label);
  const note = review
    ? `<p class="pkg-note ok">${ic("clock")}<span><b>최종 제출했어요.</b> 사무국이 확인하고 승인하면 공식 사업계획에 반영돼요. 검토가 끝날 때까지는 고칠 수 없어요.</span></p>`
    : p.status === "needs_fix"
      ? `<p class="pkg-note warn">${ic("alert")}<span><b>보완 요청을 받았어요.</b> ${esc(p.decisionNote || "")} 고친 뒤 다시 <b>최종 제출</b>을 눌러주세요.</span></p>`
      : allSaved
        ? `<p class="pkg-note ok">${ic("check")}<span><b>세 문서를 모두 고쳤어요.</b> <b>최종 제출</b>을 누르면 한 번에 사무국에 접수돼요.<br />승인 전까지는 지금 확정된 사업계획이 그대로 쓰여요.</span></p>`
        : `<p class="pkg-note warn">${ic("alert")}<span><b>세 문서를 모두 고쳐야 제출할 수 있어요.</b><br />아직 안 고친 문서: <b>${esc(left.join(" · "))}</b></span></p>`;
  const next = PKG_STEPS.findIndex((st) => st.view === meView);
  const nextStep = !review && next >= 0 && next < PKG_STEPS.length - 1 ? PKG_STEPS[next + 1] : null;
  box.className = "me-pkg flow";
  box.innerHTML = `<div class="pkg-row">
      <div class="pkg-steps">${steps}</div>
      <div class="pkg-act">
        ${nextStep ? `<button class="btn ghost sm" type="button" data-pkggo="${nextStep.view}">다음: ${nextStep.label} →</button>` : ""}
        ${review ? "" : `<button class="btn primary sm" type="button" data-pkgsubmit>최종 제출</button>`}
      </div>
    </div>${note}`;
}
document.addEventListener("click", (e) => {
  const go = e.target.closest("[data-pkggo]");
  if (go) return goMeTab(go.dataset.pkggo);
  if (e.target.closest("[data-pkgstart]")) return startPkg();
  if (e.target.closest("[data-pkgsubmit]")) return submitPkg();
});
// 확정된 계획을 바꾸기 시작 — 새 변경신청서를 열고 그 탭으로 간다
async function startPkg() {
  try {
    const d = await planApi("/new", "POST", {});
    applyPlan(d);
    planLoaded = false;
    docLoaded = false;
    budgetLoaded = false;
    goMeTab("planv2");
    toast("변경신청을 시작했어요. 변경신청서부터 적어주세요.", "good");
  } catch (e) {
    toast(e.message || "시작하지 못했습니다", "bad");
  }
}
// 변경신청은 세 문서를 모두 고쳐야 낸다 — 안 고친 문서가 있으면 그 탭으로 데려가 저장부터 하게 한다.
// (서버도 같은 기준으로 막는다. 여기서는 제출 버튼을 누르기 전에 미리 짚어 헛걸음을 줄인다.)
// true = 셋 다 저장됨 · false = 아직 — 이때 해당 탭으로 이동시킨다.
function pkgDraftsReady() {
  if (PKG.mode !== "change") return true; // 최초 등록(free) 등은 묶음 제출이 아니다
  if (!PKG.docSaved) {
    toast("사업계획서를 고치고 [저장]한 뒤 최종 제출해주세요.", "bad");
    if (meView !== "doc") goMeTab("doc");
    return false;
  }
  if (!PKG.budgetSaved) {
    toast("사업비 편성내역을 고치고 [저장]한 뒤 최종 제출해주세요.", "bad");
    if (meView !== "budget") goMeTab("budget");
    return false;
  }
  return true;
}
window.pkgDraftsReady = pkgDraftsReady;

// [최종 제출] — 지금 탭에 저장 안 한 내용이 있으면 먼저 저장하게 한다
async function submitPkg() {
  const dirty = (meView === "doc" && docDirty) || (meView === "budget" && budgetDirty);
  if (dirty) return toast("저장하지 않은 내용이 있어요. 먼저 [저장]을 눌러주세요.", "bad");
  // 다른 탭에서 저장본을 낼 때 — 변경신청서에 고치다 만 내용이 있으면 옛 저장본이 나간다
  if (meView !== "plan" && planDirty)
    return toast("변경신청서(기존 양식)에 저장하지 않은 내용이 있어요. 그 탭에서 먼저 [저장]을 눌러주세요.", "bad");
  if (meView !== "planv2" && (window.TeamPlanOfficial && TeamPlanOfficial.dirty()))
    return toast("변경신청서에 저장하지 않은 내용이 있어요. 그 탭에서 먼저 [저장]을 눌러주세요.", "bad");
  if (meView === "plan") return submitPlan();
  if (meView === "planv2") return TeamPlanOfficial.submit();
  // doc · budget 탭에서 바로 낼 때 — 세 문서를 모두 고쳤는지 먼저 본다
  if (!pkgDraftsReady()) return;
  const ok = await UI.confirm({
    title: "최종 제출할까요?",
    message: "저장해 둔 <b>변경신청서 · 사업계획서 · 사업비 편성내역</b>을 한 번에 사무국에 보냅니다.<br />" +
      "검토가 끝날 때까지는 고칠 수 없어요.",
    confirmText: "최종 제출",
    icon: window.ICONS ? ICONS.send : "",
  });
  if (!ok) return;
  const send = async (acks) => {
    acks = acks || {};
    try {
      const d = await planApi("/submit", "POST", { useSaved: true, ...acks });
      applyPlan(d);
      planLoaded = false;
      docLoaded = false;
      budgetLoaded = false;
      goMeTab(meView);
      toast("최종 제출했어요. 사무국 검토를 기다려주세요.", "good");
    } catch (e) {
      if (e.limit && !acks.limitAck) return showLimitBlock(e, () => send({ ...acks, limitAck: true }));
      if (e.sameAsOfficial && !acks.sameAck) return showSameBlock(e, () => send({ ...acks, sameAck: true }));
      // 변경신청서에 빠진 칸이 있으면 그 탭으로 데려간다
      toast(e.message || "제출하지 못했습니다", "bad");
      if (/신청|변경 구분|협약|법인|대표자|사업자|변경 전|변경 후|사유/.test(e.message || "")) goMeTab("planv2");
    }
  };
  return send();
}

// ---- 마이페이지 안쪽 탭: 사업계획서 / 사업비 편성내역 / 사업계획 변경신청 / 참여 인력 ----
let meView = "plan";
const ME_VIEWS = ["plan", "planv2", "doc", "budget", "roster", "letter"];
function goMeTab(name) {
  meView = ME_VIEWS.includes(name) ? name : "plan";
  document
    .querySelectorAll("#meTabs .me-tab")
    .forEach((b) => b.classList.toggle("active", b.dataset.me === meView));
  document
    .querySelectorAll("#panel-me .me-view")
    .forEach((v) => v.classList.toggle("active", v.id === "me-" + meView));
  // 계획서 표는 아홉 칸이라 본문 폭 상한(1280)에 가둬두면 표가 잘린다.
  // 탭마다 폭이 달라 보이면 어색하므로 마이페이지는 모든 탭이 화면 폭을 끝까지 쓴다.
  document.body.classList.add("me-wide");
  paintPkgBar();
  foldMeRails();
  if (meView === "budget") loadBudget();
  else if (meView === "plan") loadPlan();
  // 공식 양식은 team-plan-official.js 가 그린다
  else if (meView === "planv2") window.TeamPlanOfficial && TeamPlanOfficial.open();
  else if (meView === "doc") loadDoc();
  // 공문은 team-letter.js 가 그린다
  else if (meView === "letter") window.TeamLetter && TeamLetter.open();
  else loadMembers();
}
document.querySelectorAll("#meTabs .me-tab").forEach((b) =>
  b.addEventListener("click", () => {
    goMeTab(b.dataset.me);
    // 마이페이지 안쪽 화면도 처음 열 때 한 번 안내가 돈다
    // (바깥 메뉴로 들어온 경우는 goTab 이 이미 부른다)
    startTour("me", true);
  }),
);

// 저장하지 않은 계획서·신청서를 두고 창을 닫으면 알려준다
window.addEventListener("beforeunload", (e) => {
  const letterDirty = !!(window.TeamLetter && TeamLetter.dirty());
  if (!budgetDirty && !planDirty && !docDirty && !letterDirty) return;
  e.preventDefault();
  e.returnValue = "";
});

// ===== 사이드바 네비게이션: 증빙 제출 / 내 제출 현황 / 마이페이지 / 질의응답 =====
const STATUS_KO = {
  submitted: "제출됨",
  needs_fix: "보완 필요",
  approved: "승인",
};
const PAGE_META = {
  submit: [
    "증빙 제출",
    "항목을 고르고 서류를 올리면 KTP운영사무국 드라이브에 자동 정리됩니다.",
  ],
  status: ["내 제출 현황", "우리 팀이 지금까지 제출한 항목과 내역입니다."],
  library: [
    "자료실",
    "KTP운영사무국이 올린 서식과 안내 자료를 내려받는 곳입니다.",
  ],
  me: [
    "마이페이지",
    "우리 팀 정보와 참여 인력, 사업비 편성내역, 사업(협약)변경신청과 공문을 관리하는 곳입니다.",
  ],
  // 줄바꿈은 .ws-top-title .sub 의 white-space: pre-line 으로 살린다
  qna: [
    "질의응답",
    "궁금한 점을 남기면 KTP운영사무국이 답변합니다. 다른 팀의 질문도 볼 수 있어요.\n" +
      "KTP 파이오니어즈에 대한 전반적인 사업 안내는 플레이북에서 확인해보세요!",
  ],
};

// data-ic 로 표시된 자리에 인라인 SVG 채우기
function paintIcons() {
  if (!window.ICONS) return;
  document
    .querySelectorAll("[data-ic]")
    .forEach((el) => (el.innerHTML = ICONS[el.dataset.ic] || ""));
}

function goTab(name) {
  // 안내를 보던 중에 메뉴를 옮기면 그 안내는 여기서 끝난다.
  // (놔두면 이전 화면을 짚던 말풍선이 새 화면 위에 남는다)
  if (window.Tour) Tour.stop(false);
  document
    // 마이페이지는 사이드바 팀 이름 자리(.ws-team)가 입구라 함께 짚는다
    .querySelectorAll(".ws-navitem[data-t], .ws-team[data-t]")
    .forEach((x) => x.classList.toggle("active", x.dataset.t === name));
  document
    .querySelectorAll(".ws-panel")
    .forEach((p) => p.classList.toggle("active", p.id === "panel-" + name));
  const [title, sub] = PAGE_META[name] || PAGE_META.submit;
  $("#pageTitle").textContent = title;
  $("#pageSub").textContent = sub;
  // 질의응답은 규정을 확인할 일이 잦아 플레이북을 제목줄에 바로 둔다
  const bookIc = window.ICONS ? ICONS.book : "";
  const outIc = window.ICONS ? ICONS.external : "";
  $("#wsTopRight").innerHTML =
    name === "qna" && GUIDEBOOK
      ? `<a class="btn ghost sm icon-btn" href="${esc(GUIDEBOOK)}" target="_blank" rel="noopener noreferrer">
           ${bookIc}<span>플레이북 바로가기</span>${outIc}</a>`
      : "";
  $("#wsSide").classList.remove("open");
  $("#wsBurger").setAttribute("aria-expanded", "false");
  document.body.classList.toggle("qna-mode", name === "qna");
  if (name === "status") loadStatus();
  // 마이페이지는 안쪽에서 다시 갈린다 — 보고 있던 탭을 그대로 연다
  if (name === "me") goMeTab(meView);
  else document.body.classList.remove("me-wide"); // 넓게 쓰던 것은 여기서 되돌린다
  if (name === "library" && window.TLIB) TLIB.open();
  if (name === "library" && window.QNA) QNA.seeNotices();
  if (name === "qna" && QNA_ON && window.QNA) QNA.open();
  window.scrollTo({ top: 0 });
  startTour(name, true); // 그 화면을 처음 여는 경우에만
}
window.goTab = goTab;

// data-t 가 있는 것만 탭 — 알림 버튼처럼 같은 모양을 쓰는 항목은 제외
document
  .querySelectorAll(".ws-navitem[data-t], .ws-team[data-t]")
  .forEach((b) => b.addEventListener("click", () => goTab(b.dataset.t)));

// 마이페이지 — 빈 카드를 먼저 만들고 그 자리에서 채우게 한다.
// 명단이 잠긴 팀은 같은 버튼이 [추가 권한 요청] 이 된다.
$("#addMemberBtn").addEventListener("click", async () => {
  const btn = $("#addMemberBtn");
  if (btn.dataset.mode === "ask") return askPermission("add", null);
  btn.disabled = true;
  try {
    const d = await memberApi("", "POST", {});
    applyMemberPayload(d);
    membersLoaded = true;
    renderMembers();
    const last = $("#memberList").lastElementChild;
    if (last) {
      last.scrollIntoView({ behavior: "smooth", block: "center" });
      const first = last.querySelector('input[data-f="name"]');
      if (first) first.focus();
    }
  } catch (e) {
    toast(e.message || "팀원을 추가하지 못했습니다", "bad");
  } finally {
    renderAddButton();
  }
});

// ---- 처음 온 팀을 위한 안내 투어 ----
// 화면마다 따로 돌고, 그 화면을 처음 열 때 한 번 저절로 뜬다.
// 건너뛰거나 끝까지 보면 다시 안 뜨고, 왼쪽 "사용가이드" 로 언제든 다시 볼 수 있다.

// 질의응답은 말로 설명하기보다 **실제로 눌러서** 보여준다.
// act 는 앞뒤로 오갈 때마다 다시 불리므로, 이미 그 상태면 아무것도 하지 않아야 한다.
const tourTap = (sel) => {
  const n = document.querySelector(sel);
  if (n) n.click();
};
const tourCloseWriter = () => {
  if (document.querySelector(".qna-writer")) tourTap("#wCancel");
};
// 같은 카드를 다시 눌러도 같은 글이 다시 열리므로 그냥 누른다.
// 앞의 선택자부터 찾아 먼저 걸리는 것을 연다 (답변 달린 글을 우선).
const tourOpenPost =
  (...sels) =>
  () => {
    tourCloseWriter();
    for (const s of sels) {
      const n = document.querySelector(s);
      if (n) return void n.click();
    }
  };

const TOUR_POST = "#pinTrack .pin-card, .qna-row"; // 아무 글
const TOUR_ANSWERED = ".pin-card:has(.q-done), .qna-row:has(.q-done)"; // 답변 달린 글

const TOUR_STEPS = {
  submit: () => [
    {
      // 커스텀 컨트롤이 native select 를 감싸므로 라벨 전체를 짚는다
      el: "#wrapCategory",
      title: "먼저 제출할 항목을 고르세요",
      body: "항공비·체류비처럼 어떤 비용인지 고르면, 그 항목에 맞는 입력칸이 아래에 나타납니다.",
      place: "bottom",
    },
    {
      el: "#limitNote",
      title: "항목별 공지",
      body: "고른 항목에 대한 세부 공지가 나옵니다. 제출 전에 꼭 확인해보세요!",
      place: "bottom",
    },
    {
      el: "#wrapCount",
      title: "대상자가 여럿이면",
      body: "인원 수를 늘리면 사람 수만큼 입력칸이 생깁니다. 한 번에 같이 낼 수 있어요.",
      place: "bottom",
    },
    {
      el: "#persons",
      title: "이름 · 금액 · 증빙 PDF",
      body: `대상자마다 입력하고 증빙 파일을 올립니다.\nPDF 파일만, 한 개당 최대 ${MAX_UPLOAD_MB}MB까지 올릴 수 있어요.`,
      place: "top",
    },
    {
      el: "#persons .fn-parts",
      title: "저장될 파일명 미리보기",
      body: "입력한 값으로 파일명이 자동으로 만들어집니다. 직접 이름을 바꾸지 않으셔도 돼요.",
      place: "top",
    },
    {
      // 체크리스트가 없는 항목에서는 이 단계를 건너뛴다
      need: "#docCheckCard",
      el: "#docCheckCard",
      title: "필수 제출 증빙자료 확인",
      body: "이 항목에 무엇이 들어가야 하는지 적혀 있습니다.\n하나로 묶은 PDF에 다 담았는지 보고 체크해주세요. 전부 체크해야 제출 버튼이 켜집니다.",
      place: "top",
    },
    {
      el: "#precheck",
      title: "제출 버튼이 안 켜질 때",
      body: "무엇이 비었는지 여기에 그대로 나옵니다. 적힌 항목을 채우면 아래 버튼이 켜져요.",
      place: "top",
    },
    {
      el: "#submitBtn",
      title: "제출 전에 한 번 더 확인",
      body: "누르면 바로 제출되지 않고 확인 창이 뜹니다. 내용을 보고 최종 제출하세요.",
      place: "top",
    },
    {
      el: "#railSubmit",
      title: "공지와 우리 팀 현황",
      body: "운영 공지, 정산 일정, 우리 팀이 지금까지 낸 현황을 여기서 볼 수 있습니다.",
      place: "left",
    },
  ],
  status: () => [
    {
      el: "#statusGrid",
      title: "항목별 제출 현황",
      body: "제출한 것들을 체크하고, 미제출 항목은 「작성 +」 를 눌러 제출해보세요!",
      place: "bottom",
    },
    {
      el: "#historyList",
      title: "제출한 자료",
      body: "지금까지 낸 파일이 모두 남습니다. 보완 요청을 받으면 사유가 함께 표시되니, 고쳐서 다시 제출해주세요.",
      place: "top",
    },
  ],
  // 사업비 편성내역 — 칸이 많고 서로 물려 있어, 무엇부터 적는지와
  // "어디가 자동으로 채워지는지" 를 먼저 짚어준다.
  budget: () => [
    {
      el: "#budgetCard .bd-meta",
      title: "책임자와 작성일부터",
      body: "팀명은 자동 입력됩니다. 책임자(팀 리더)와 작성일만 적어주세요.",
      place: "bottom",
    },
    {
      el: "#budgetCard .bd-sum",
      title: "1번 총괄표 — 적는 칸이 없습니다",
      body: "정부출연금과 기업부담금(현물·현금)은 아래 2번 세부 편성내역에서 합산되어 자동 입력됩니다.\n소계·합계·구성비도 자동 계산됩니다.",
      place: "bottom",
    },
    {
      el: '#budgetCard tr[data-row="supplies"] .bd-namecell',
      title: "산출근거(항목별 내역)",
      body: "세목마다 어떤 항목으로 총 얼마를 편성할지 한 줄씩 적습니다.\n항목명 · 단가 × 수량 × 산정단위를 적으면 소계가 자동 계산됩니다.",
      place: "top",
    },
    {
      el: '#budgetCard tr[data-row="personnel"] .bd-namecell',
      title: "인건비는 사람마다 한 줄",
      body: "성명(미정이면 비우고 직책만) · 직책 · 월 급여 × 참여 개월 수 × 참여율을 적습니다.\n줄 사이에 마우스를 대면 ＋ 로 끼워 넣고, × 로 지울 수 있어요. (Enter로도 한 줄 추가 가능)",
      place: "top",
    },
    {
      el: '#budgetCard tr[data-row="personnel"] [data-out="item.personnel.0.gov"]',
      title: "정부출연금은 자동 입력됩니다",
      body: "소계에서 기업부담금(현물·현금)을 뺀 나머지가 정부출연금입니다.\n기업이 대는 몫을 적으면 그만큼 정부출연금이 자동 감액됩니다. 이 칸은 직접 적지 않습니다.",
      place: "top",
    },
    {
      el: "#budgetCard .bd-detail tfoot",
      title: "합산 금액이 일치해야 저장됩니다",
      body: "항목의 현물 + 현금은 그 항목의 소계를 넘을 수 없습니다.\n합산 금액이 일치하지 않으면 저장되지 않습니다.",
      place: "top",
    },
    {
      el: "#budgetCard .bd-check",
      title: "3번 한도 자동점검",
      body: "인건비·용역비 같은 편성 한도를 정부출연금 기준으로 그 자리에서 계산해 보여줍니다. 하나라도 초과 · 미달이면 최종 제출할 수 없어요.",
      place: "top",
    },
    {
      el: "#bdXlsx",
      title: "엑셀로 내려받기",
      body: "적은 내용을 원본 엑셀 서식에 그대로 채워 내려받을 수 있습니다. 저장한 내용으로 만들어지니 저장 후 받아주세요.",
      place: "left",
    },
  ],
  plan: () => [
    {
      el: "#planCard .pc-notice",
      title: "언제 쓰는 서식인가요",
      body: "협약서 제7조에 따라 사업계획·과제 내용·사업기간·사업비 편성 등을 바꿔야 할 때 씁니다.\n변경사항이 생기기 전에 신청해 사전 승인을 받아야 해요.",
      place: "bottom",
    },
    {
      el: "#planCard .pc-amt",
      title: "협약금액은 숫자만",
      body: "숫자만 적으면 「일금 270,000,000원(금이억칠천만원)」처럼 한글 표기가 자동으로 따라붙습니다.",
      place: "top",
    },
    {
      el: "#planCard .pc-items",
      title: "바꿀 항목만 체크하세요",
      body: "체크한 구분만 입력칸이 열립니다.\n회색 이탤릭 글씨는 작성 예시라 저장되지 않아요. 우리 팀 내용으로 적어주세요.",
      place: "top",
    },
    {
      el: "#pcSubmit",
      title: "저장과 제출은 다릅니다",
      body: "저장은 우리 팀만 보는 임시저장이고, [최종 제출]을 눌러야 KTP운영사무국에 접수됩니다.\n제출하면 검토가 끝날 때까지 고칠 수 없어요.",
      place: "left",
    },
  ],
  qna: () => [
    {
      el: "#sideNick",
      title: "팀 이름은 보이지 않아요",
      body: "질문에는 이 닉네임만 표시됩니다. 어느 팀인지는 KTP운영사무국만 확인할 수 있어요.",
      place: "right",
    },
    {
      el: "#qnaNotice",
      title: "운영사무국 공지",
      body: "꼭 봐야 할 안내가 맨 위에 뜹니다. 다 읽었으면 접어둘 수 있어요.",
      place: "bottom",
    },
    {
      el: "#pinTrack",
      title: "질문하기 전에 여기부터",
      body: "자주 나오는 질문을 고정해두었습니다. 먼저 보시면 기다리지 않고 바로 해결될 수 있어요.",
      place: "bottom",
    },
    {
      // 실제로 눌러서 오른쪽에 열리는 모습을 보여준다
      need: TOUR_POST,
      act: tourOpenPost(TOUR_POST),
      wait: ".qna-detail",
      el: ".qna-detail",
      title: "이렇게 열립니다",
      body: "카드를 누르면 오른쪽에 내용이 바로 열립니다. 지금 눌러본 화면이에요. 목록은 왼쪽에 그대로 있어서 계속 훑어볼 수 있습니다.",
      place: "left",
    },
    {
      el: "#qnaQ",
      title: "먼저 검색해보세요",
      body: "제목과 본문을 함께 찾습니다. 같은 질문이 이미 있는지 확인해보세요.",
      place: "bottom",
    },
    {
      el: ".qt-selects",
      title: "조건을 걸어 좁히기",
      body: "답변 상태와 카테고리를 골라 원하는 것만 볼 수 있습니다. 카테고리는 여러 개를 겹쳐 고를 수 있고, 고른 조건은 아래에 칩으로 쌓여서 하나씩 빼거나 한 번에 풀 수 있어요.",
      place: "bottom",
    },
    {
      el: "#qnaNew",
      title: "새로 물어보기",
      body: "눌러서 어떤 화면인지 같이 보겠습니다.",
      place: "bottom",
    },
    {
      // 질문하기 창을 실제로 열어 그 안에서 설명한다
      need: "#qnaNew",
      act: () => {
        if (!document.querySelector(".qna-writer")) tourTap("#qnaNew");
      },
      wait: "#wTitle",
      el: ".qna-writer",
      title: "제목 · 태그 · 내용",
      body: "제목은 검색에 걸리는 부분이라 구체적일수록 좋습니다.\n태그는 고르거나 없는 이름을 적고 Enter — 최대 5개.\n내용에는 상황과 이미 확인한 것을 함께 적어주시면 답변이 빨라져요.",
      place: "left",
    },
    {
      need: "#qnaNew",
      act: () => {
        if (!document.querySelector(".qna-writer")) tourTap("#qnaNew");
      },
      wait: "#wDrop",
      el: "#wDrop",
      title: "사진은 끌어다 놓아도 돼요",
      body: "버튼으로 고르는 것 말고 끌어다 놓기, Ctrl/⌘+V 붙여넣기도 됩니다. 큰 사진은 올릴 때 자동으로 줄여서 보냅니다.\n여권번호나 계좌번호가 찍힌 사진과 같이 개인정보에 민감한 사진은 가려서 올려주세요! 다른 팀도 볼 수 있습니다.",
      place: "left",
    },
    {
      // 답변이 달린 글을 열어 실제 답변 모습을 보여준다
      need: TOUR_ANSWERED,
      act: tourOpenPost(TOUR_ANSWERED),
      wait: ".qc-item",
      el: ".qc-list",
      title: "답변은 이렇게 옵니다",
      body: "왼쪽 파란 말풍선이 KTP운영사무국의 공식 답변입니다.\n내가 올린 질문이면 아래에 「추가로 궁금한 점」 칸이 있어, 답변을 보고 이어서 더 물어볼 수 있어요.",
      place: "left",
    },
    {
      need: TOUR_POST,
      act: tourOpenPost(TOUR_ANSWERED, TOUR_POST),
      wait: ".qna-detail .qd-tagr",
      el: ".qna-detail .qd-tagr",
      title: "글 위쪽 버튼들",
      body: "「⛶」 넓게 보기, 「✕」 닫고 목록으로.\n내가 올린 질문에는 「⋮」 가 하나 더 붙습니다 — 눌러서 수정하거나 지울 수 있어요.",
      place: "left",
    },
    {
      el: ".qna-row .qr-vote",
      title: "다른 팀 질문에는 「나도 궁금해요」",
      body: "답변은 KTP운영사무국만 답니다. 같은 점이 궁금하면 눌러주세요 — 많이 눌린 질문을 먼저 답변합니다.",
      place: "left",
    },
    {
      el: "#notiBtn",
      title: "답변이 오면 빨간 불이 켜져요",
      body: "새 답변이 달리면 여기에 빨간 숫자가 붙습니다. 눌러서 바로 그 질문으로 갈 수 있어요.\n불이 안 보인다면 화면을 새로고침해보세요 — 켜져 있던 화면에는 바로 뜨지 않을 수 있습니다.",
      place: "right",
    },
  ],
};

// 팀마다 따로 기억한다 (같은 브라우저로 여러 링크를 열어보는 경우가 있다)
const tourName = (tab) => `${tab}:${TOKEN}`;

// 내용을 서버에서 받아 그리는 화면은 다 채워지기 전에 짚으면 단계가 빠진다.
// 그래서 가장 늦게 그려지는 것이 나타날 때까지 잠깐 기다린다.
const TOUR_READY = {
  // loadStatus() 가 오른쪽 레일과 현황 카드를 한 번에 그린다
  status: () => $("#statusGrid").children.length,
  // 검색·질문하기 줄은 목록과 같이 그려진다 (글이 하나도 없어도 뜬다)
  qna: () => !QNA_ON || document.querySelector("#qnaNew"),
  // 계획서는 서버에서 받아 표를 통째로 다시 그린다 — 첫 줄이 생겼으면 다 그려진 것이다
  budget: () => document.querySelector("#budgetCard .bd-detail tbody tr"),
  // 변경신청서도 서버에서 받아 통째로 그린다 — 변경구분 체크리스트가 생겼으면 다 그려진 것이다
  plan: () => document.querySelector("#planCard .pc-items .pc-item"),
};

function whenReady(tab, done, tries = 0) {
  const ready = TOUR_READY[tab];
  if (ready && !ready() && tries < 40) {
    return setTimeout(() => whenReady(tab, done, tries + 1), 100);
  }
  done();
}

const activeTab = () => {
  const b = document.querySelector(
    ".ws-navitem[data-t].active, .ws-team[data-t].active",
  );
  return b ? b.dataset.t : "submit";
};

// 투어가 열어둔 패널을 정리한다. 안내가 끝났는데 작성칸이 열려 있으면
// 지금 뭔가 써야 하는 줄 알게 된다.
function tourCleanup(tab) {
  if (tab !== "qna") return;
  tourCloseWriter();
  // 작성칸을 닫으면 그 전에 보던 글이 서버에서 다시 받아져 열린다.
  // 그래서 나타나면 닫도록 잠깐 지켜본다.
  let tries = 0;
  const shut = () => {
    if (document.querySelector(".qna-detail")) return void tourTap("#qdClose");
    if (++tries < 12) setTimeout(shut, 100);
  };
  shut();
}

// 관리자가 "팀 화면" 으로 들여다보는 중이면 안내를 띄우지 않는다 (?peek=1).
// 확인하러 열어본 화면에서 온보딩이 뜨면 방해만 된다.
const PEEK = new URLSearchParams(location.search).get("peek") === "1";

// 마이페이지는 안쪽에서 화면이 또 갈린다(팀원 명단 / 사업비 편성내역).
// 안내도 지금 보고 있는 안쪽 화면 것으로 돈다.
const tourKey = (tab) => (tab === "me" ? meView : tab);

function startTour(tab, onlyFirstTime) {
  const key = tourKey(tab);
  const make = TOUR_STEPS[key];
  if (!make || !window.Tour || PEEK) return;
  if (key === "qna" && !QNA_ON) return; // 준비중 안내만 있는 화면에서는 짚을 게 없다
  Tour.stop(false); // 돌고 있던 다른 화면 투어를 먼저 닫는다
  whenReady(key, () => {
    // 기다리는 사이에 다른 메뉴로 넘어갔으면 시작하지 않는다.
    // (이걸 빼면 이전 화면의 안내가 새 화면 위에 뜬다)
    if (tourKey(activeTab()) !== key) return;
    const fn = onlyFirstTime ? Tour.startOnce : Tour.start;
    fn(tourName(key), make(), { onDone: () => tourCleanup(key) });
  });
}

$("#tourBtn").addEventListener("click", () => {
  $("#wsSide").classList.remove("open");
  startTour(activeTab(), false);
});

// 모바일: 사이드바 토글
$("#wsBurger").addEventListener("click", () => {
  const side = $("#wsSide");
  const on = side.classList.toggle("open");
  $("#wsBurger").setAttribute("aria-expanded", on ? "true" : "false");
});

// ---- 로고를 눌러 메뉴바 접기 ----
// 사업비 편성내역처럼 표가 가로로 긴 화면에서는 248px 짜리 메뉴바가 아깝다.
// 접으면 아이콘만 남고 본문이 화면 폭을 다 쓴다. 접은 상태는 다음에 와도 그대로다.
const FOLD_KEY = "ktp.ws.fold";
function applyWsFold(on) {
  document.getElementById("ws").classList.toggle("folded", on);
  const b = $("#wsFold");
  b.setAttribute("aria-expanded", on ? "false" : "true");
  b.setAttribute("aria-label", on ? "메뉴바 펼치기" : "메뉴바 접기");
  b.dataset.tip = on
    ? "메뉴바를 다시 펼칩니다"
    : "메뉴바를 접어 본문을 넓게 봅니다";
  // 접으면 글자가 사라지므로, 아이콘 위에 뜰 이름을 그때 넣어준다
  document.querySelectorAll("#wsSide .ws-navitem, #wsTeamBtn").forEach((el) => {
    const label =
      el.id === "wsTeamBtn"
        ? "마이페이지"
        : (
            el.querySelector(
              "span:not(.ws-navic):not(.ws-badge):not(.ws-dot)",
            ) || {}
          ).textContent;
    if (on && label) el.dataset.tip = label.trim();
    else delete el.dataset.tip;
  });
  // 표가 든 화면은 폭이 달라지면 캐러셀 화살표도 다시 재야 한다
  if (typeof syncCarousel === "function") syncCarousel();
}
$("#wsFold").addEventListener("click", () => {
  const on = !document.getElementById("ws").classList.contains("folded");
  try {
    localStorage.setItem(FOLD_KEY, on ? "1" : "");
  } catch (e) {
    /* 사파리 프라이빗 모드 등 — 접힘만 이번 방문에 적용한다 */
  }
  applyWsFold(on);
});
try {
  if (localStorage.getItem(FOLD_KEY)) applyWsFold(true);
} catch (e) {
  /* 저장소를 못 읽으면 펼친 상태 그대로 */
}

// ---- 항목별 제출 현황 가로 캐러셀 ----
// 카드가 넘칠 때만 좌우 화살표를 띄우고, 끝에 닿으면 그 쪽 화살표를 숨긴다.
function syncCarousel() {
  const track = $("#statusGrid"),
    prev = $("#scPrev"),
    next = $("#scNext");
  if (!track || !prev || !next) return;
  const over = track.scrollWidth - track.clientWidth;
  prev.hidden = over < 4 || track.scrollLeft < 4;
  next.hidden = over < 4 || track.scrollLeft > over - 4;
}
(function bindCarousel() {
  const track = $("#statusGrid");
  if (!track) return;
  const step = () => Math.max(track.clientWidth * 0.8, 200);
  $("#scPrev").addEventListener("click", () =>
    track.scrollBy({ left: -step(), behavior: "smooth" }),
  );
  $("#scNext").addEventListener("click", () =>
    track.scrollBy({ left: step(), behavior: "smooth" }),
  );
  track.addEventListener("scroll", syncCarousel, { passive: true });
  window.addEventListener("resize", syncCarousel);
})();

async function loadStatus() {
  const r = await fetch(`/api/t/${encodeURIComponent(TOKEN)}/submissions`);
  const d = await safeJson(r);
  const status = d.status || [],
    subs = d.submissions || [];
  PROGRESS = status.filter((s) => s.submitted || s.open);
  setMySubs(subs);
  renderRails();
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  const ci = (id) => (window.catIcon ? catIcon(id) : "");

  $("#statusGrid").innerHTML = status
    .map((s) => {
      // 카드가 좁아 날짜만 (시각은 아래 제출 내역에서 볼 수 있다)
      const when = s.lastAt
        ? new Date(s.lastAt).toLocaleDateString("ko-KR", {
            dateStyle: "medium",
          })
        : "";
      const selectable = CATS.some((c) => c.id === s.categoryId); // 지금 제출 가능한 항목만 이동
      return `<div class="status-cell ${s.submitted ? "done" : "none"}${selectable ? " clickable" : ""}" data-cat="${s.categoryId}">
      <div class="sc-head">
        <div class="sc-label">${esc(s.label)}</div>
        <div class="sc-meta">${s.submitted ? `${s.count}건 · ${when}` : "미제출"}</div>
      </div>
      <div class="sc-art" aria-hidden="true">${ci(s.categoryId)}</div>
      ${
        selectable
          ? `<span class="sc-go">${s.submitted ? "추가 제출" : "작성"} <b>+</b></span>`
          : `<span class="sc-go off">${
              s.access === "locked" ? "제출 잠김" : s.access === "closed" ? (s.submitted ? "마감 · 제출 완료" : "마감") : s.submitted ? "제출 완료" : "제출 기간 아님"
            }</span>`
      }</div>`;
    })
    .join("");
  syncCarousel();
  // 항목 클릭 → 제출하기 탭으로 이동 + 해당 항목 선택
  document
    .querySelectorAll("#statusGrid .status-cell.clickable")
    .forEach((cell) => {
      cell.addEventListener("click", () => {
        const id = cell.dataset.cat;
        goTab("submit");
        $("#fCategory").value = id;
        if (window.UI) UI.refresh($("#fCategory"));
        syncCategory();
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

  $("#histCount").textContent = `총 ${subs.length}건`;
  histSubs = subs;
  paintHistory();
}

// 제출 내역은 20건씩 쪽을 나눈다 (관리자 아카이브와 같은 ‹ 1 2 … › 모양)
const HIST_SIZE = 20;
let histPage = 1;
let histSubs = [];
function paintHistory() {
  const ic = (k) => (window.ICONS ? ICONS[k] : "");
  const ci = (id) => (window.catIcon ? catIcon(id) : "");
  const all = histSubs;
  const list = $("#historyList");
  const pages = Math.max(1, Math.ceil(all.length / HIST_SIZE));
  if (histPage > pages) histPage = pages;
  if (window.UI)
    UI.pager($("#historyPager"), {
      page: histPage,
      pageSize: HIST_SIZE,
      total: all.length,
      go: (n) => {
        histPage = n;
        paintHistory();
        list.scrollIntoView({ behavior: "smooth", block: "start" });
      },
    });
  if (!all.length) {
    list.innerHTML = '<div class="empty">아직 제출한 내역이 없습니다.</div>';
    return;
  }
  const subs = all.slice((histPage - 1) * HIST_SIZE, histPage * HIST_SIZE);
  list.innerHTML = subs
    .map((s) => {
      const date = new Date(s.submitted_at).toLocaleString("ko-KR", {
        dateStyle: "medium",
        timeStyle: "short",
      });
      const cl = CATS.find((c) => c.id === s.category_id);
      const bits = [];
      if (s.person_name)
        bits.push(
          `<span class="meta-person">${ic("user")}${esc(s.person_name)}</span>`,
        );
      if (s.month) bits.push(`<span class="mon-pill">${esc(s.month)}</span>`);
      if (s.amount) bits.push(won(s.amount));
      bits.push(date);
      return `<div class="arc-item">
      <span class="arc-badge cat-${s.category_id}">${ci(s.category_id)}<span>${esc(cl ? cl.label : s.category_id)}</span></span>
      <div class="arc-main">
        <div class="name">${esc(s.stored_name || s.original_name)} <span class="tag tag-${s.status}">${STATUS_KO[s.status]}</span></div>
        <div class="meta">${bits.join('<span class="meta-sep">·</span>')}</div>
        ${s.status === "needs_fix" ? `<div class="fix-note">${ic("alert")}<span>${s.fix_reason ? "보완 요청: " + esc(s.fix_reason) : "보완이 필요해요. 해당 항목을 다시 제출해주세요."}${canReplace(s) ? " <b>[자료 교체]</b>로 필요한 자료만 바꿔 낼 수 있어요." : ""}</span></div>` : ""}
      </div>
      <div class="arc-actions">
        ${
          canReplace(s)
            ? `<button type="button" class="btn ghost sm icon-btn doc-replace" data-id="${s.id}">${ic("refresh")}<span>자료 교체</span></button>`
            : ""
        }
        <button type="button" class="btn ghost sm icon-btn file-open"
          data-id="${s.id}" data-name="${esc(s.stored_name || s.original_name)}"
          data-meta="${esc((cl ? cl.label : s.category_id) + " · " + date)}">${ic("eye")}<span>파일</span></button>
      </div></div>`;
    })
    .join("");

  list.querySelectorAll(".file-open").forEach((b) => {
    b.addEventListener("click", () =>
      openFilePreview(b.dataset.id, b.dataset.name, b.dataset.meta),
    );
  });
  list.querySelectorAll(".doc-replace").forEach((b) => {
    b.addEventListener("click", () =>
      openReplace(subs.find((x) => String(x.id) === b.dataset.id)),
    );
  });
}

// ---- 자료 교체 ----
// 잘 냈는데 자료 하나만 틀렸을 때, 전부 다시 올리게 하면 팀은 PDF 를 다시 찾아 모아야 한다.
// 제출 때 자료별 쪽 수(data._docs)를 남겨 두었으니, 합본에서 바꾸지 않는 자료의 쪽을
// 그대로 떼어 오고 바꾼 자료만 새 파일로 끼워 다시 한 파일로 합친다 (PdfMerge.rebuild).
// 승인된 건은 못 바꾼다. 보완 요청 건은 기간이 지나도, 그 밖에는 제출 기간 안에서만.
let rpSub = null;
let rpRepl = []; // 자리마다 새 File 또는 null
const rpErrs = new Map(); // 자리 → 거절 사유
const rpBusyRows = new Set();

function canReplace(s) {
  const docs = s && s.data && s.data._docs;
  if (!Array.isArray(docs) || !docs.length) return false;
  if (s.status === "approved") return false;
  return s.status === "needs_fix" || CATS.some((c) => c.id === s.category_id);
}

function openReplace(s) {
  if (!s) return;
  rpSub = s;
  rpRepl = s.data._docs.map(() => null);
  rpErrs.clear();
  const cl = CATS.find((c) => c.id === s.category_id);
  const bits = [cl ? cl.label : s.category_id, s.person_name, s.month].filter(Boolean);
  $("#rpMeta").innerHTML =
    `<b>${esc(s.stored_name || s.original_name)}</b><br />${esc(bits.join(" · "))}` +
    `<br />바꿀 자료만 새 PDF를 올려주세요.`;
  $("#rpErr").textContent = "";
  $("#rpUploadNote").classList.add("hidden");
  paintReplace();
  $("#replaceModal").classList.add("show");
  if (window.PdfMerge) PdfMerge.preload().catch(() => {}); // 고르는 동안 미리 받아둔다
}

function paintReplace() {
  const ic = (n) => (window.ICONS ? ICONS[n] : "");
  let at = 1;
  $("#rpList").innerHTML = rpSub.data._docs
    .map((d, i) => {
      const from = at;
      at += d.pages;
      const f = rpRepl[i];
      const busy = rpBusyRows.has(i);
      const err = rpErrs.get(i) || "";
      const range = d.pages > 1 ? `${from}–${from + d.pages - 1}쪽` : `${from}쪽`;
      const line = f
        ? `<span class="dc-file">${ic("file")}<span class="dc-fname">${esc(f.name)}</span>` +
          `<em>${fileSize(f.size)} · ${f._pages}쪽 · 새 파일</em></span>`
        : `<span class="dc-file rp-old">${ic("file")}<span class="dc-fname">제출된 PDF의 ${range}</span></span>`;
      const act = busy
        ? `<span class="dc-busy"><span class="spinner"></span>확인 중</span>`
        : f
          ? `<button type="button" class="btn ghost sm" data-rppick>다시 고르기</button>` +
            `<button type="button" class="dc-del" data-rpundo aria-label="${esc(d.label)} 되돌리기" title="되돌리기">${ic("close")}</button>`
          : `<button type="button" class="btn sm dc-pick" data-rppick>${ic("upload")}바꾸기</button>`;
      return `<div class="dc-item dc-up${f ? " on" : ""}" data-rp="${i}">
        <span class="dc-box">${ic("check")}</span>
        <span class="dc-txt"><b>${esc(d.label)}</b>${line}<span class="dc-err${err ? " on" : ""}" role="alert">${esc(err)}</span></span>
        <span class="dc-act">${act}</span>
        <input type="file" accept="application/pdf,.pdf" hidden multiple data-rpinput aria-label="${esc(d.label)} 새 PDF 선택" />
      </div>`;
    })
    .join("");
  const n = rpRepl.filter(Boolean).length;
  const ok = $("#rpOk");
  ok.disabled = !n || rpBusyRows.size > 0;
  ok.textContent = n ? `자료 ${n}개 바꿔 다시 제출` : "바꾼 자료로 다시 제출";
}

// 올리는 순간 검사한다 — 제출할 때 "이 파일은 못 합친다" 를 알면 처음부터 다시 해야 한다.
// 매출전표처럼 한 자료가 여러 PDF 인 경우가 있어 여러 개를 고르면 그 자리에 하나로 합쳐 끼운다.
async function takeReplace(i, list) {
  const sub = rpSub;
  const reject = (msg) => {
    rpErrs.set(i, msg);
    toast(msg, "bad");
  };
  const bad = list.find((f) => f.type !== "application/pdf" && !f.name.toLowerCase().endsWith(".pdf"));
  if (bad)
    return reject(`"${bad.name}" 은(는) PDF가 아니에요. PDF로 변환한 뒤 올려주세요.`), paintReplace();
  rpBusyRows.add(i);
  paintReplace();
  let f = list[0];
  try {
    if (list.length > 1) {
      const parts = await Promise.all(list.map((x) => x.arrayBuffer().then((b) => new Uint8Array(b))));
      const bytes = await PdfMerge.merge(parts);
      f = new File([bytes], `${list[0].name.replace(/\.pdf$/i, "")} 외 ${list.length - 1}개.pdf`, {
        type: "application/pdf",
      });
    }
    const info = await PdfMerge.inspect(new Uint8Array(await f.arrayBuffer()));
    if (rpSub !== sub) return;
    f._pages = info.pages;
    rpRepl[i] = f;
    rpErrs.delete(i);
  } catch (e) {
    reject(
      e.code === "PDF_PASSWORD"
        ? `"${f.name}" 은(는) 열 때 암호가 필요한 PDF라 합칠 수 없어요. 암호를 해제한 PDF로 다시 올려주세요.`
        : e.code === "PDF_LIB"
          ? e.message
          : `"${f.name}" 을(를) PDF로 읽지 못했어요. 다시 저장해서 올려주세요.`,
    );
  } finally {
    rpBusyRows.delete(i);
    if (rpSub === sub) paintReplace();
  }
}

$("#rpList").addEventListener("click", (e) => {
  const row = e.target.closest("[data-rp]");
  if (!row || $("#rpOk").dataset.busy) return;
  const i = Number(row.dataset.rp);
  if (e.target.closest("[data-rppick]")) row.querySelector("[data-rpinput]").click();
  else if (e.target.closest("[data-rpundo]")) {
    rpRepl[i] = null;
    rpErrs.delete(i);
    paintReplace();
  }
});
$("#rpList").addEventListener("change", (e) => {
  const input = e.target.closest("[data-rpinput]");
  if (!input) return;
  const list = [...input.files];
  input.value = "";
  if (list.length) takeReplace(Number(input.closest("[data-rp]").dataset.rp), list);
});

function closeReplace() {
  if ($("#rpOk").dataset.busy) return; // 올리는 중에는 닫지 않는다
  $("#replaceModal").classList.remove("show");
  rpSub = null;
}
$("#rpCancel").addEventListener("click", closeReplace);
$("#replaceModal").addEventListener("click", (e) => {
  if (e.target === $("#replaceModal")) closeReplace();
});

$("#rpOk").addEventListener("click", async () => {
  const s = rpSub;
  const ok = $("#rpOk");
  const step = (msg, pct) => {
    ok.innerHTML =
      `<span class="spinner"></span>${msg}` + (pct != null ? ` <b>${Math.round(pct)}%</b>` : "");
  };
  ok.disabled = true;
  ok.dataset.busy = "1";
  $("#rpCancel").disabled = true;
  $("#rpErr").textContent = "";
  uploading = true;
  const note = $("#rpUploadNote");
  note.innerHTML = "<b>다시 합쳐 올리는 중입니다. 창을 닫지 말아주세요.</b>";
  note.classList.remove("hidden");
  try {
    step("제출된 PDF 불러오는 중");
    const r0 = await fetch(`/api/t/${encodeURIComponent(TOKEN)}/file/${s.id}`);
    if (!r0.ok) throw new Error("제출된 PDF를 불러오지 못했어요. 잠시 후 다시 시도해주세요.");
    const oldBytes = new Uint8Array(await r0.arrayBuffer());

    step("PDF 다시 합치는 중");
    const repl = await Promise.all(
      rpRepl.map((f) => (f ? f.arrayBuffer().then((b) => new Uint8Array(b)) : null)),
    );
    let out;
    try {
      out = await PdfMerge.rebuild(oldBytes, s.data._docs, repl);
    } catch (e) {
      throw new Error(
        e.code === "PDF_LAYOUT"
          ? "제출된 PDF가 기록과 달라 자료만 바꿀 수 없어요. 증빙 제출에서 전체를 다시 올려주세요."
          : e.code === "PDF_LIB"
            ? e.message
            : "PDF를 다시 합치지 못했어요. 올린 파일을 확인해주세요.",
      );
    }
    if (out.bytes.length > MAX_UPLOAD_MB * 1024 * 1024)
      throw new Error(
        `합친 PDF가 ${fileSize(out.bytes.length)}로 최대 ${MAX_UPLOAD_MB}MB를 넘어요. 큰 파일을 압축해서 다시 올려주세요.`,
      );
    const file = new File([out.bytes], s.stored_name || "증빙.pdf", { type: "application/pdf" });

    const fd = new FormData();
    fd.append("docs", JSON.stringify(out.layout));
    fd.append("changed", rpRepl.map((f, i) => (f ? i : -1)).filter((i) => i >= 0).join(","));
    let staged = null;
    if (window.VercelBlob && window.VercelBlob.upload) {
      try {
        step("업로드 중", 0);
        const res = await blobUpload(file, (pct) => step("업로드 중", pct));
        staged = [{ url: res.url, name: file.name, size: file.size }];
      } catch (e) {
        console.warn("[replace] 직접 업로드 실패, 기존 방식으로 시도:", e.message);
      }
    }
    if (staged) {
      fd.append("staged", JSON.stringify(staged));
      step("드라이브로 옮기는 중");
    } else {
      fd.append("files", file);
      step("업로드 중");
    }
    const r = await fetch(
      `/api/t/${encodeURIComponent(TOKEN)}/submissions/${encodeURIComponent(s.id)}/replace`,
      { method: "POST", body: fd },
    );
    const d = await safeJson(r);
    if (!r.ok) throw new Error(d.error || "다시 제출하지 못했어요.");
    delete ok.dataset.busy;
    closeReplace();
    toast("바꾼 자료로 다시 합쳐 제출했어요.", "good");
    loadStatus(); // 제출 내역·현황 카드·레일을 새 건으로 다시 그린다
  } catch (e) {
    $("#rpErr").textContent = e.message;
    toast(e.message, "bad");
  } finally {
    uploading = false;
    delete ok.dataset.busy;
    $("#rpCancel").disabled = false;
    note.classList.add("hidden");
    if (rpSub) paintReplace();
  }
});

// ---- 제출한 파일 미리보기 ----
// 파일은 /api/t/:token/file/:id 가 서버에서 직접 흘려보낸다(드라이브 권한 불필요).
function openFilePreview(id, name, meta) {
  const url = `/api/t/${encodeURIComponent(TOKEN)}/file/${id}`;
  $("#fmName").textContent = name || "제출 파일";
  $("#fmMeta").textContent = meta || "";
  $("#fmOpen").href = url;
  $("#fmFrame").src = url;
  $("#fileModal").classList.add("show");
}

function closeFilePreview() {
  $("#fileModal").classList.remove("show");
  $("#fmFrame").src = "about:blank"; // 닫으면 내려받기를 멈춘다
}

$("#fmClose").addEventListener("click", closeFilePreview);
// 바깥(어두운 배경)을 누르면 닫기 — 창 안을 누른 건 그대로 둔다
$("#fileModal").addEventListener("click", (e) => {
  if (e.target === $("#fileModal")) closeFilePreview();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("#fileModal").classList.contains("show"))
    closeFilePreview();
});

init();
