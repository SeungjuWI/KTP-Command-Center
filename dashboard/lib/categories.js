'use strict';

// 항목(카테고리)을 DB(categories 테이블)에서 읽는다.
// 폼 빌더 이전 코드가 쓰던 파생 플래그(perPerson·personName·month·amount 등)를
// fields 정의로부터 계산해 함께 붙여, 기존 제출/대시보드 흐름이 그대로 동작하게 한다.

const { sb } = require('./supabase');

function fieldByRole(fields, role) {
  return fields.find((f) => f.role === role) || null;
}

const { won, koWon, wonFull } = require('../public/won');

// 체크박스 값은 폼(문자열)·DB(불리언) 어느 쪽에서 와도 같게 읽어야 한다.
function truthy(v) {
  return v === true || v === 1 || v === '1' || v === 'true' || v === 'on';
}

// 조건 비교용 정규화 — 체크박스(불리언/문자열)와 드롭다운(문자열)을 같은 잣대로 본다.
//   체크됨 → '1' · 체크 안 됨/빈값 → '' · 그 외는 문자열 그대로
function norm(v) {
  if (v === true) return '1';
  if (v === false || v == null) return '';
  return String(v);
}

// 여러 개 선택(checkboxes)은 값이 '왕복,수하물' 처럼 여러 개다.
// 그 중 하나라도 조건 값과 같으면 걸린 것으로 본다.
function splitMulti(v) {
  return String(v == null ? '' : v).split(',').map((x) => x.trim()).filter(Boolean);
}

// 입력값이 조건에 걸리는지
function matches(value, rule, fields) {
  const f = (fields || []).find((x) => x.key === rule.field);
  if (f && f.type === 'checkboxes') return splitMulti(value).includes(norm(rule.value));
  return norm(value) === norm(rule.value);
}

// 한 사람(입력 1건)에게 허용되는 금액 상한.
//   perPersonLimit : 기본 인당 상한 (아래 어느 조건에도 안 걸릴 때)
//   perPersonRules : [{ field, value, limit }] — 위에서부터 먼저 맞는 것 하나가 적용
// 예) 항공비 — [항공권 종류=왕복 → 400만], [=다구간 → 500만], 기본 200만
// 상한과 함께 "왜 그 상한인지"(어느 조건이 걸렸는지)를 돌려준다.
// 초과 안내에서 근거를 보여주기 위한 것 — 사용자가 이유를 알 수 있어야 한다.
function capExplain(cfg, entry, fields) {
  if (!cfg) return { cap: null, why: null };
  const rules = Array.isArray(cfg.perPersonRules) ? cfg.perPersonRules : [];
  for (const r of rules) {
    if (!r || !r.field || r.limit == null) continue;
    if (matches(entry && entry[r.field], r, fields))
      return { cap: Number(r.limit), why: ruleLabel(r, fields) };
  }
  // 구버전 설정 호환 — 체크박스 토글 1개로 2분기하던 방식
  if (cfg.perPersonLimit && cfg.perPersonToggleKey && cfg.perPersonLimitOff != null) {
    const on = truthy(entry && entry[cfg.perPersonToggleKey]);
    const tf = (fields || []).find((x) => x.key === cfg.perPersonToggleKey);
    return {
      cap: on ? Number(cfg.perPersonLimit) : Number(cfg.perPersonLimitOff),
      why: on ? ((tf && tf.label) || '체크됨') : (cfg.perPersonLimitOffLabel || '미체크'),
    };
  }
  return {
    cap: cfg.perPersonLimit ? Number(cfg.perPersonLimit) : null,
    why: rules.length ? '기본' : null,
  };
}

function capForEntry(cfg, entry) {
  return capExplain(cfg, entry).cap;
}

// 인당 한도 설정이 하나라도 있는지
function hasPerPerson(cfg) {
  if (!cfg) return false;
  const rules = Array.isArray(cfg.perPersonRules) ? cfg.perPersonRules : [];
  return !!cfg.perPersonLimit || rules.some((r) => r && r.field && r.limit != null);
}

// 팀 전체 상한 — 인당 상한의 합. 별도 절대 상한(config.limit)이 있으면 둘 중 낮은 쪽.
function teamCap(cat, entries) {
  const cfg = cat.amountConfig || {};
  const hard = cat.limit || null;
  if (!hasPerPerson(cfg)) return hard;
  const caps = (entries || []).map((e) => capForEntry(cfg, e));
  if (!caps.length || caps.some((c) => c == null)) return hard;
  const sum = caps.reduce((a, b) => a + b, 0);
  return hard != null ? Math.min(sum, hard) : sum;
}

// 조건 한 줄을 사람이 읽는 말로 (예: "왕복", "왕복 아님", "다구간")
function ruleLabel(r, fields) {
  const f = (fields || []).find((x) => x.key === r.field);
  if (!f) return norm(r.value) || '조건';
  if (f.type === 'checkbox') return norm(r.value) === '1' ? f.label : (f.offLabel || `${f.label} 아니오`);
  return norm(r.value) || f.label;
}

// 값이 정해져 있어 조건으로 쓸 수 있는 타입
const CONDITION_TYPES = ['checkbox', 'select', 'radio', 'checkboxes'];

// 파일명에 값을 넣을 수 있는 타입과 그 기본값.
// text/select 는 원래부터 들어갔으므로 기존 파일명이 바뀌지 않도록 기본 켜짐.
// radio/checkboxes/month 는 나중에 생긴 타입이라 기본 꺼짐 — 필요하면 항목 설정에서 켠다.
//   month: 체류비·오피스처럼 달마다 파일이 따로 올라가는 항목에서 켠다.
//   드라이브는 이미 달 폴더로 갈리지만, 파일만 따로 받으면 어느 달 것인지 알 수 없다.
const NAME_DEFAULT = { text: true, select: true, radio: false, checkboxes: false, month: false };
const NAME_TYPES = Object.keys(NAME_DEFAULT);

// 이 필드 값을 저장 파일명에 넣을지 (config.inName 이 있으면 그 값이 우선)
function inFileName(f) {
  if (!f || !(f.type in NAME_DEFAULT)) return false;
  const cfg = f.config || {};
  if (cfg.inName != null) return !!cfg.inName;
  return NAME_DEFAULT[f.type];
}

function limitLabelOf(amountF, repeatMax, fields) {
  const cfg = (amountF && amountF.config) || {};
  const rules = (Array.isArray(cfg.perPersonRules) ? cfg.perPersonRules : [])
    .filter((r) => r && r.field && r.limit != null);
  const parts = [];

  if (rules.length) {
    const bits = rules.map((r) => `${ruleLabel(r, fields)} 1인당 최대 ${wonFull(r.limit)}`);
    if (cfg.perPersonLimit) bits.push(`그 외 ${wonFull(cfg.perPersonLimit)}`);
    parts.push(bits.join(' · '));
    // 팀 합계는 가장 높은 인당 한도 기준으로 안내 (실제 검증은 입력값별로 계산)
    const top = Math.max(...rules.map((r) => Number(r.limit)), Number(cfg.perPersonLimit) || 0);
    if (repeatMax > 1) parts.push(`최대 ${repeatMax}명 · 팀 합계 최대 ${wonFull(top * repeatMax)}`);
  } else if (cfg.perPersonLimit && cfg.perPersonToggleKey && cfg.perPersonLimitOff != null) {
    // 구버전 설정
    const toggle = (fields || []).find((f) => f.key === cfg.perPersonToggleKey);
    const onLabel = (toggle && toggle.label) || '체크 시';
    const offLabel = cfg.perPersonLimitOffLabel || '미체크';
    parts.push(`${onLabel} 1인당 최대 ${wonFull(cfg.perPersonLimit)} · ${offLabel} ${wonFull(cfg.perPersonLimitOff)}`);
    if (repeatMax > 1) parts.push(`최대 ${repeatMax}명 · 팀 합계 ${wonFull(cfg.perPersonLimit * repeatMax)}`);
  } else if (cfg.perPersonLimit) {
    parts.push(`1인당 최대 ${wonFull(cfg.perPersonLimit)}`);
    if (repeatMax > 1) parts.push(`최대 ${repeatMax}명 · 팀 합계 ${wonFull(cfg.perPersonLimit * repeatMax)}`);
  }

  if (cfg.limit) parts.push(`팀당 최대 ${wonFull(cfg.limit)}`);
  return parts.length ? parts.join(' · ') : '실비 정산';
}

// ---- 필수 제출 증빙자료 체크리스트 ----
// 증빙을 빠뜨린 채 올리고 사무국이 메일로 다시 요청하는 일이 반복돼서,
// "이 항목에 무엇이 들어가야 하는지" 를 제출 버튼 위에 세우고 전부 체크해야 제출되게 한다.
//
// DB(jsonb) 는 사람이 손으로 고치는 자리라 무엇이 들어올지 모른다.
// 화면·서버가 같은 모양만 보도록 여기서 한 번 걸러낸다:
//   [{ title, items: [{ id, label, hint }] }]
// items 는 문자열로 적어도 되고({ label } 로 풀어준다), 제목 없는 묶음도 된다.
const CHECK_MAX_GROUPS = 10;
const CHECK_MAX_ITEMS = 20;

// 자료 한 줄. 예전 자료(옵션 없음)는 필수 · PDF 1개 · 재사용 없음으로 읽힌다.
//   required : false 면 선택 자료 — 매출전표·카드전표처럼 둘 중 하나만 있을 수도 있는 자료
//   multiple : 한 자료에 PDF 여러 개 (제출할 때 그 자리에 차례로 합친다)
//   reuse    : 재사용 키 — 법인계좌사본처럼 항목마다 또 내는 서류. 같은 키로 전에 낸 쪽을
//              자동으로 불러온다. 항목이 달라도 키가 같으면 같은 서류로 본다.
//   reusePer : 'team'(팀에 하나) | 'person'(대상자마다 — 해외 거주증명서)
function checkItemOf(it) {
  const out = {
    label: String(it.label == null ? '' : it.label).trim().slice(0, 200),
    hint: String(it.hint == null ? '' : it.hint).trim().slice(0, 300),
    required: !(it.optional === true || it.required === false),
    multiple: it.multiple === true,
  };
  const reuse = String(it.reuse == null ? '' : it.reuse).trim().slice(0, 50);
  if (reuse) {
    out.reuse = reuse;
    out.reusePer = it.reusePer === 'person' ? 'person' : 'team';
  }
  return out;
}

function checklistOf(raw) {
  const groups = Array.isArray(raw) ? raw : [];
  const out = [];
  for (const g of groups.slice(0, CHECK_MAX_GROUPS)) {
    const src = g && typeof g === 'object' ? g : {};
    const items = (Array.isArray(src.items) ? src.items : [])
      .slice(0, CHECK_MAX_ITEMS)
      .map((it) => (typeof it === 'string' ? { label: it } : (it || {})))
      .map(checkItemOf)
      .filter((it) => it.label);
    if (!items.length) continue;
    out.push({ title: String(src.title == null ? '' : src.title).trim().slice(0, 200), items });
  }
  // 체크 상태를 저장·복원할 때 쓸 id — 묶음·줄 번호로 매긴다 (라벨이 바뀌어도 자리가 안 밀린다)
  out.forEach((g, gi) => g.items.forEach((it, ii) => { it.id = `${gi}.${ii}`; }));
  return out;
}

// 체크해야 하는 줄 수 (0이면 체크리스트 없음) — 선택 자료는 세지 않는다
const checklistCount = (list) =>
  (list || []).reduce((n, g) => n + g.items.filter((it) => it.required !== false).length, 0);

// 자료별로 올린 PDF 를 합칠 때 "몇 번째 자료가 몇 쪽이었는지" 를 제출 기록(data._docs)에 남긴다.
// 나중에 자료 하나만 바꿔 다시 합칠 때, 합본에서 그대로 둘 쪽을 이 값으로 떼어 낸다.
//   [{ id, label, pages }]  합친 순서대로
// 팀 브라우저가 보내는 값이라 한 줄이라도 이상하면 통째로 버린다 —
// 일부만 살리면 쪽 계산이 어긋나 엉뚱한 쪽을 떼어 내게 된다.
const LAYOUT_MAX_DOCS = 200;
const LAYOUT_MAX_PAGES = 100000;

function docLayoutOf(raw) {
  let list = raw;
  if (typeof list === 'string') {
    try { list = JSON.parse(list); } catch { return null; }
  }
  if (!Array.isArray(list) || !list.length || list.length > LAYOUT_MAX_DOCS) return null;
  const out = [];
  for (const d of list) {
    if (!d || typeof d !== 'object') return null;
    const label = String(d.label == null ? '' : d.label).trim().slice(0, 200);
    const pages = Number(d.pages);
    if (!label || !Number.isInteger(pages) || pages < 1 || pages > LAYOUT_MAX_PAGES) return null;
    const row = { id: String(d.id == null ? '' : d.id).slice(0, 20), label, pages };
    // 재사용 키 — 다음 제출 때 이 쪽을 다시 불러오는 열쇠 (없던 시절 기록은 자료명으로 맞춘다)
    const reuse = String(d.reuse == null ? '' : d.reuse).trim().slice(0, 50);
    if (reuse) row.reuse = reuse;
    out.push(row);
  }
  return out;
}

// DB row → 앱에서 쓰는 카테고리 객체 (fields + 파생 플래그)
function normalize(c) {
  const fields = Array.isArray(c.fields) ? c.fields : [];
  const personF = fieldByRole(fields, 'person');
  // 금액 필드: 역할(amount) 우선, 없으면 한도가 설정된 숫자 필드, 그것도 없으면 첫 숫자 필드.
  // → 폼 빌더에서 '한도'만 입력해도 역할 지정 없이 "팀당 최대 X원"이 적용됨.
  const amountF = fieldByRole(fields, 'amount')
    || fields.find((f) => f.type === 'number' && f.config && f.config.limit)
    || fields.find((f) => f.type === 'number')
    || null;
  const monthF = fieldByRole(fields, 'month');
  return {
    id: c.id,
    label: c.label,
    icon: c.icon || 'file',
    sortOrder: c.sort_order,
    active: c.active !== false,
    // 폼 빌더 원본
    repeatEnabled: !!c.repeat_enabled,
    repeatLabel: c.repeat_label || '대상자',
    repeatMax: c.repeat_max || 1,
    fields,
    // 필수 제출 증빙자료 체크리스트 — 전부 체크해야 제출 버튼이 켜진다
    checklist: checklistOf(c.checklist),
    // 노출/기간 제어
    teamVisible: c.team_visible !== false,
    openFrom: c.open_from || null,   // 'YYYY-MM-DD'
    openUntil: c.open_until || null, // 'YYYY-MM-DD'
    // ── 구 코드 호환 파생값 ──
    perPerson: !!c.repeat_enabled,
    personName: !!personF,
    personAmount: !!(amountF && amountF.scope === 'entry'),
    amount: !!amountF,
    month: !!monthF,
    maxPersons: c.repeat_max || 1,
    personCap: !!c.repeat_enabled,
    limit: amountF && amountF.config ? amountF.config.limit || null : null,
    // 인당 한도 설정 원본 (capForEntry / teamCap 이 그대로 읽는다)
    amountConfig: (amountF && amountF.config) || {},
    perPersonLimit: amountF && amountF.config ? amountF.config.perPersonLimit || null : null,
    perPersonRules: amountF && amountF.config && Array.isArray(amountF.config.perPersonRules)
      ? amountF.config.perPersonRules : [],
    // 안내 문구: 커스텀(notice) 우선, 없으면 자동("1인당 최대 X원 · 최대 N명" / "실비 정산")
    notice: (c.notice && String(c.notice).trim()) || null,
    limitLabel: (c.notice && String(c.notice).trim())
      || limitLabelOf(amountF, c.repeat_enabled ? (c.repeat_max || 1) : 1, fields),
    personLabel: c.repeat_label || '인원',
    code: String(c.id || '').toUpperCase().slice(0, 8),
    // 역할별 필드 키(제출 저장 시 컬럼 매핑)
    roleKeys: {
      person: personF ? personF.key : null,
      amount: amountF ? amountF.key : null,
      month: monthF ? monthF.key : null,
    },
  };
}

// 활성 항목 전체 (sort_order 순)
async function all() {
  const { data, error } = await sb()
    .from('categories').select('*').eq('active', true).order('sort_order');
  if (error) throw new Error('항목 로드 실패: ' + error.message);
  return (data || []).map(normalize);
}

// 단일 항목
async function byId(id) {
  const { data } = await sb().from('categories').select('*').eq('id', id).single();
  return data ? normalize(data) : null;
}

// 오늘(한국시간) 'YYYY-MM-DD'
function todayKST() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());
}

// 지금 팀에게 열려 있는가? (표시 ON + 기간 내)
function openForTeams(c, today = todayKST()) {
  if (!c.teamVisible) return false;
  if (c.openFrom && today < c.openFrom) return false;      // 아직 시작 전
  if (c.openUntil && today > c.openUntil) return false;    // 마감 지남
  return true;
}

// 팀 제출 폼에 노출할 항목만
async function forTeams() {
  const today = todayKST();
  return (await all()).filter((c) => openForTeams(c, today));
}

// ---- 팀별 제출 권한 ----
// 마감이 지나면 항목은 모두에게 닫힌다. 다만 기한 안에 냈다가 사무국에게 보완 요청을 받은
// 팀은 다시 고쳐 내야 하므로 그 항목만 계속 열어 둔다(자동). 그 밖의 사정은 사무국이
// 팀마다 직접 정한다 — 'open' 은 기간과 상관없이 열고, 'locked' 는 기간 안이어도 닫는다.
//   override : 'open' | 'locked' | null (사무국이 정하지 않음 = 자동)
//   needsFix : 이 팀이 이 항목에 아직 고치지 않은 보완 요청 건을 갖고 있는가
// → { open, reason }  reason: hidden | locked | opened | period | fix | before | closed
function accessFor(c, { override = null, needsFix = false } = {}, today = todayKST()) {
  if (!c.teamVisible) return { open: false, reason: 'hidden' };
  if (override === 'locked') return { open: false, reason: 'locked' };
  if (override === 'open') return { open: true, reason: 'opened' };
  if (openForTeams(c, today)) return { open: true, reason: 'period' };
  if (c.openFrom && today < c.openFrom) return { open: false, reason: 'before' };
  if (needsFix) return { open: true, reason: 'fix' };
  return { open: false, reason: 'closed' };
}
const ACCESS_KO = {
  hidden: '비활성화', locked: '사무국이 잠금', opened: '사무국이 열어 둠',
  period: '제출 기간', fix: '보완 제출', before: '시작 전', closed: '마감',
};

// 한 팀의 항목별 사정 — 사무국 지정값과 보완 요청 건이 있는 항목
//   → { overrides: Map(categoryId → mode), fixCats: Set(categoryId) }
// team_submit_access 표가 아직 없으면(마이그레이션 전) 지정값 없이 자동 규칙만 쓴다.
async function teamAccessState(teamId) {
  const [acc, fix] = await Promise.all([
    sb().from('team_submit_access').select('category_id, mode').eq('team_id', teamId),
    sb().from('submissions').select('category_id')
      .eq('team_id', teamId).eq('status', 'needs_fix').is('superseded_at', null),
  ]);
  const overrides = new Map((acc.error ? [] : acc.data || []).map((r) => [r.category_id, r.mode]));
  const fixCats = new Set((fix.data || []).map((r) => r.category_id));
  return { overrides, fixCats };
}
function accessOf(c, state, today) {
  return accessFor(c, {
    override: state.overrides.get(c.id) || null,
    needsFix: state.fixCats.has(c.id),
  }, today);
}

// 이 팀의 제출 폼에 노출할 항목 — 기간 + 보완 예외 + 사무국 지정
async function forTeam(teamId) {
  const today = todayKST();
  const [cats, state] = await Promise.all([all(), teamAccessState(teamId)]);
  return cats
    .map((c) => ({ ...c, access: accessOf(c, state, today) }))
    .filter((c) => c.access.open);
}

module.exports = {
  all, byId, normalize, forTeams, openForTeams, todayKST,
  accessFor, accessOf, teamAccessState, forTeam, ACCESS_KO,
  capForEntry, capExplain, teamCap, truthy, hasPerPerson, ruleLabel, won, koWon, wonFull,
  checklistOf, checklistCount, docLayoutOf,
  matches, splitMulti, CONDITION_TYPES, NAME_TYPES, NAME_DEFAULT, inFileName,
};
