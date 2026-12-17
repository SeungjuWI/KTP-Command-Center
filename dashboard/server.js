'use strict';

// 가짜 DB 모드(dev:mock·테스트)에서는 .env 의 실제 키를 쓰지 않는다 — 메일·드라이브까지 전부 끈다.
// loadEnvFile 은 이미 있는 값을 덮지 않으므로 먼저 빈 값을 채운다. 직접 넘긴 값은 그대로 쓴다.
if (process.env.NODE_ENV !== 'production' && process.env.DEV_MOCK_DB === '1') {
  for (const k of [
    'SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY',
    'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN',
    'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN',
  ]) {
    if (process.env[k] === undefined) process.env[k] = '';
  }
}
try { process.loadEnvFile(); } catch {}
try { process.loadEnvFile('.env.local'); } catch {}

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');

const { sb, sbAuth, configured } = require('./lib/supabase');
const categories = require('./lib/categories');
const dashboard = require('./lib/dashboard');

// CSV 파일명에 붙이는 다운로드 시각 — "YYMMDD HH:MM" (한국시간)
function kstStamp(d = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: '2-digit', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d);
  const gp = (t) => (parts.find((x) => x.type === t) || {}).value || '';
  return `${gp('year')}${gp('month')}${gp('day')} ${gp('hour')}:${gp('minute')}`;
}
const drive = require('./lib/drive');
const adminAuth = require('./lib/adminAuth');
const audit = require('./lib/audit');
const devLog = require('./lib/devLog');
const mailer = require('./lib/mailer');
const teamContact = require('./lib/teamContact');
const qnaRoutes = require('./lib/qnaRoutes');
const qnaStore = require('./lib/qnaStore');
// 자료실 — 사무국이 올린 서식을 팀이 내려받는 곳
const libraryRoutes = require('./lib/libraryRoutes');
// 협약 변경 공문 — 기업 신청 공문 · 사무국 회신 공문 (서식은 public/letter.js)
const letterRoutes = require('./lib/letterRoutes');
const blobStage = require('./lib/blobStage');
// 저장 파일명 규칙 — 팀 폼 미리보기(/assets/filename.js)와 같은 파일을 공유한다.
const fileName = require('./public/filename');
// 사업비 계획서의 엑셀 계산식 — 팀 화면(/assets/budget.js)과 같은 파일을 공유한다.
const budgetSheet = require('./public/budget');
// 적은 내용을 원본 엑셀 서식에 채워 내려주기
const budgetXlsx = require('./lib/budgetXlsx');
const usageXlsx = require('./lib/usageXlsx');
const PdfMerge = require('./public/pdf-merge');
// 사업계획 변경신청서의 서식·검증 — 팀 화면(/assets/plan-change.js)과 같은 파일을 공유한다.
const planSheet = require('./public/plan-change');
// 사업계획서의 칸 목록·저장 전 정리 — 팀 화면(/assets/plan-doc.js)과 같은 파일을 공유한다.
const planDoc = require('./public/plan-doc');
const wonText = require('./public/won');

const app = express();
app.set('trust proxy', true); // Vercel/프록시 뒤에서 올바른 클라이언트 IP 인식
const PORT = process.env.PORT || 4000;
const MODE = process.env.APP_MODE || 'both'; // team | admin | both(dev)
const wantTeam = MODE === 'team' || MODE === 'both';
const wantAdmin = MODE === 'admin' || MODE === 'both';

// 공문에 직인 이미지(최대 400KB)가 함께 오므로 기본 100KB 보다 넉넉히 받는다
app.use(express.json({ limit: '1mb' }));

/* ── 정적 파일 캐싱 ────────────────────────────────────────────────
   빌드 단계가 없어 스크립트를 그대로 내려주는데, 캐시 헤더가 없으면 브라우저가
   페이지를 열 때마다 파일 9개를 하나하나 되물어본다(304). 서버리스에서는 그
   304 하나하나가 함수 호출이라 화면이 뜨는 데 눈에 띄게 느려진다.

   그래서 HTML 안의 /assets/... 주소에 배포마다 바뀌는 ?v= 를 붙이고,
   ?v= 가 붙은 요청만 오래 캐시한다. 배포하면 주소가 바뀌어 새로 받는다. */
const DEPLOYED = !!process.env.VERCEL;
const ASSET_VER =
  (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 8) ||
  (process.env.VERCEL_DEPLOYMENT_ID || '').slice(-8) ||
  String(Date.now());

// 배포판은 배포마다 한 번 바뀌는 값, 개발 중에는 파일 수정 시각.
// (개발에서 배포판처럼 굳혀두면 파일을 고쳐도 브라우저가 옛 파일을 계속 쓴다)
function assetVer(rel) {
  if (DEPLOYED) return ASSET_VER;
  try {
    return String(Math.floor(fs.statSync(path.join(__dirname, 'public', rel)).mtimeMs));
  } catch {
    return ASSET_VER;
  }
}

app.use(
  '/assets',
  express.static(path.join(__dirname, 'public'), {
    setHeaders(res) {
      const versioned = res.req && res.req.query && res.req.query.v;
      res.setHeader(
        'Cache-Control',
        versioned ? 'public, max-age=31536000, immutable' : 'public, max-age=60',
      );
    },
  }),
);

// HTML 은 캐시하지 않고, 안에 적힌 자산 주소에 버전을 붙여 내려준다.
const pageCache = new Map();
function sendPage(res, file) {
  let html = DEPLOYED ? pageCache.get(file) : null;
  if (!html) {
    html = fs
      .readFileSync(path.join(__dirname, 'public', file), 'utf8')
      .replace(/\/assets\/([\w./-]+\.(?:js|css))/g, (_, rel) => `/assets/${rel}?v=${assetVer(rel)}`);
    if (DEPLOYED) pageCache.set(file, html);
  }
  res.set('Cache-Control', 'no-cache');
  res.type('html').send(html);
}

// 증빙 PDF 최대 크기. 브라우저 → Blob 직접 업로드 경로에서만 이 크기가 실제로 통한다.
// (서버 경유 multipart 는 Vercel 의 4.5MB 본문 제한에 먼저 걸린다)
const MAX_UPLOAD_MB = Number(process.env.MAX_UPLOAD_MB) || 100;
// 반복 서류 쪽 떼기 응답 조각 크기 — Vercel 함수 응답 한도(4.5MB)보다 넉넉히 작게
const REUSE_PART_BYTES = Number(process.env.REUSE_PART_BYTES) || 3.5 * 1024 * 1024;
// 질의응답 게시판 — 기본 꺼짐("준비중"으로 표시).
// supabase/schema-qna.sql 을 적용하고 스토리지 버킷을 만든 뒤 QNA_ENABLED=1 로 켠다.
const QNA_ENABLED = process.env.QNA_ENABLED === '1';
// 팀 화면 우측 레일의 "가이드북 보러 가기" 기본 링크 (K-TECH PIONEERS PLAYBOOK)
const GUIDEBOOK_URL =
  'https://ktechpioneers.notion.site/K-TECH-PIONEERS-PLAYBOOK-39044860a4f480beac9bc0488abe1550';
const LEGACY_MAX_MB = 4; // 구식 경로(파일을 서버로 직접 보냄) — 플랫폼 한도 안쪽으로만

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: LEGACY_MAX_MB * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const okExt = path.extname(file.originalname).toLowerCase() === '.pdf';
    const okMime = file.mimetype === 'application/pdf';
    if (!okExt || !okMime) {
      const name = fixName(file.originalname || '선택한 파일');
      return cb(new Error(`"${name}" 은(는) PDF가 아닙니다. 증빙은 PDF 파일로만 올릴 수 있어요. 사진이라면 PDF로 변환한 뒤 올려주세요.`));
    }
    cb(null, true);
  },
});

// ---------- 유틸 ----------
function fixName(name) {
  try { return Buffer.from(name, 'latin1').toString('utf8'); } catch { return name; }
}
// staged 항목에서 원본 파일명 얻기 — 클라이언트가 준 이름을 쓰되,
// 없으면 Blob 경로 끝부분(…/<타임스탬프>-<랜덤>-<원본명>)에서 복구한다.
function stagedName(item) {
  if (!item) return null;
  // 클라이언트가 JSON 으로 보낸 이름은 이미 UTF-8 이라 fixName 을 쓰면 오히려 깨진다.
  // (fixName 은 multer 가 latin1 로 넘기는 이름을 되돌리는 용도)
  if (item.name && String(item.name).trim()) return String(item.name).trim().slice(0, 200);
  try {
    const last = decodeURIComponent(new URL(item.url).pathname).split('/').pop() || '';
    return last.replace(/^\d{10,}-[a-z0-9]+-/i, '') || null;
  } catch {
    return null;
  }
}

function isPdfBuffer(buf) {
  return buf && buf.slice(0, 5).toString('latin1').startsWith('%PDF-');
}
function newToken() {
  return crypto.randomBytes(9).toString('base64url'); // 12자
}
function stamp(d = new Date()) {
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}
// 제출이 막혔을 때 팀에게 보여줄 말 — 왜 닫혔는지에 따라 다르게
function closedMessage(cat, reason) {
  if (reason === 'locked')
    return `${cat.label}은(는) KTP운영사무국이 제출을 잠가 두었습니다. 필요하면 사무국에 문의해주세요.`;
  if (reason === 'before') return `${cat.label}은(는) 아직 제출 기간이 시작되지 않았습니다.`;
  if (reason === 'closed')
    return `${cat.label}은(는) 제출 기한(${cat.openUntil})이 지났습니다. 꼭 내야 한다면 KTP운영사무국에 문의해주세요.`;
  return `${cat.label}은(는) 현재 제출 기간이 아닙니다.`;
}

function pubCategory(c) {
  return {
    id: c.id, label: c.label, icon: c.icon, code: c.code,
    // 폼 빌더 원본(동적 폼 렌더용)
    fields: c.fields || [], repeatEnabled: !!c.repeatEnabled,
    repeatLabel: c.repeatLabel || '대상자', repeatMax: c.repeatMax || 1,
    // 구 코드 호환 파생값
    perPerson: !!c.perPerson, personName: !!c.personName, personAmount: !!c.personAmount,
    maxPersons: c.maxPersons || 1, personCap: !!c.personCap, month: !!c.month, amount: !!c.amount,
    limit: c.limit || null, limitLabel: c.limitLabel, personLabel: c.personLabel || '인원',
    // 인당 한도(팀 폼이 서버와 같은 규칙으로 실시간 검증하도록 그대로 내려준다)
    amountConfig: c.amountConfig || {},
    // 필수 제출 증빙자료 체크리스트 — 전부 확인해야 제출 버튼이 켜진다
    checklist: c.checklist || [],
    // 마감 D-day 표시용
    openFrom: c.openFrom || null, openUntil: c.openUntil || null,
  };
}
function teamBaseUrl(req) {
  return process.env.SUBMIT_BASE_URL || `${req.protocol}://${req.get('host')}`;
}
// 파일 미리보기가 실패했을 때 창 안에 띄울 안내 (iframe 안에서 그대로 보인다)
function fileErrorPage(title, detail) {
  return `<!doctype html><meta charset="utf-8">
<div style="font:15px/1.6 -apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;
  color:#4e5968;display:grid;place-content:center;gap:6px;text-align:center;height:100vh;margin:0">
  <div style="font-weight:700;font-size:16px;color:#191f28">${title}</div>
  <div>${detail}</div>
</div>`;
}

function requireDb(res) {
  if (!configured()) {
    res.status(503).json({ error: 'Supabase가 설정되지 않았습니다(.env 확인).' });
    return false;
  }
  return true;
}

// 전역 공지(흐르는 배너) — 켜져 있고 내용이 있을 때만 문구 반환, 아니면 null.
// app_settings 테이블 미생성(마이그레이션 전)이면 조용히 null.
async function getAnnouncement() {
  try {
    const { data } = await sb().from('app_settings')
      .select('announcement, announcement_on').eq('id', 1).single();
    if (data && data.announcement_on && data.announcement && data.announcement.trim())
      return data.announcement.trim();
  } catch {}
  return null;
}

// 팀 토큰 백필(없는 팀만 발급)
async function ensureTeamTokens() {
  const { data: teams } = await sb().from('teams').select('id, link_token');
  if (!teams) return;
  for (const t of teams) {
    if (!t.link_token) {
      await sb().from('teams').update({ link_token: newToken() }).eq('id', t.id);
    }
  }
}

// ==================== 팀 프로필(마이페이지) 공통 ====================
// 팀원 명단은 팀이 직접 적고, 관리자는 [팀 관리]에서 그대로 본다.
// 두 쪽이 같은 모양을 쓰도록 정리·조회를 여기서 한 번만 정의한다.
const INSURED = ['yes', 'no', 'unknown'];
// 이 팀원이 본 사업에서 받는 금전 수혜. 여러 개를 함께 받을 수 있어 배열이다.
// 라벨은 화면(public/team.js 의 BENEFITS)에 있고, 여기서는 열쇠만 지킨다.
const BENEFITS = ['airfare', 'stay', 'payroll'];
// 전화번호는 국가코드 / 지역번호 / 번호 세 칸으로 나눠 받는다.
// 보여줄 때는 다시 한 줄로 합쳐야 하는 곳(관리자 목록·알림)이 많아 여기서 한 번만 만든다.
const phoneText = (m) =>
  [m.phone_cc, m.phone_area, m.phone_num].map((x) => (x || '').trim()).filter(Boolean).join(' ');
const memberOut = (m) => ({
  id: m.id, name: m.name || '', jobTitle: m.job_title || '',
  email: m.email || '',
  phoneCc: m.phone_cc || '', phoneArea: m.phone_area || '', phoneNum: m.phone_num || '',
  phoneCountry: m.phone_country || '', phone: phoneText(m),
  // 분리 전에 적어둔 한 칸짜리 연락처 — 마이그레이션이 아직이면 이것만 있다
  contact: m.contact || '',
  insured: INSURED.includes(m.insured) ? m.insured : 'unknown',
  insuredReason: m.insured_reason || '',
  // 컬럼이 아직 없는(마이그레이션 전) 팀은 빈 배열로 둔다 — 화면을 깨뜨리지 않는다
  benefits: cleanBenefits(m.benefits),
  workScope: m.work_scope || '', sortOrder: m.sort_order || 0, updatedAt: m.updated_at || null,
});
// 어디서 온 값이든(옛 저장본·화면 입력) 아는 열쇠만, 중복 없이, 정해진 순서로 남긴다.
// 순서를 고정해야 "바뀌었나" 를 문자열 비교로 판단하는 변경 기록이 헛돌지 않는다.
function cleanBenefits(v) {
  const arr = Array.isArray(v) ? v : [];
  return BENEFITS.filter((k) => arr.includes(k));
}
// 요청 본문 → 저장 컬럼. 보내지 않은 칸은 건드리지 않는다(부분 수정 허용).
function memberPatch(body) {
  const p = {};
  const s = (v, n) => String(v).slice(0, n).trim();
  if (body.name != null) p.name = s(body.name, 60);
  if (body.jobTitle != null) p.job_title = s(body.jobTitle, 60);
  if (body.email != null) p.email = s(body.email, 120);
  // 국가코드는 +, 지역번호·번호는 숫자와 하이픈만 남긴다 (붙여넣기 쓰레기 방지)
  if (body.phoneCc != null) p.phone_cc = s(body.phoneCc, 8).replace(/[^\d+]/g, '');
  // 나라는 ISO 2글자로만 받는다 (국기·국가명을 되짚는 열쇠)
  if (body.phoneCountry != null) p.phone_country = s(body.phoneCountry, 2).toUpperCase().replace(/[^A-Z]/g, '');
  if (body.phoneArea != null) p.phone_area = s(body.phoneArea, 8).replace(/[^\d]/g, '');
  if (body.phoneNum != null) p.phone_num = s(body.phoneNum, 20).replace(/[^\d-]/g, '');
  if (body.workScope != null) p.work_scope = s(body.workScope, 1000);
  if (body.insured != null) p.insured = INSURED.includes(body.insured) ? body.insured : 'unknown';
  if (body.insuredReason != null) p.insured_reason = s(body.insuredReason, 500);
  if (body.benefits != null) p.benefits = cleanBenefits(body.benefits);
  // 가입/미선택으로 바꾸면 사유는 남길 이유가 없다 — 옛 사유가 화면에 남지 않게 지운다
  if (p.insured && p.insured !== 'no') p.insured_reason = '';
  return p;
}
// 4대보험 '미가입' 이면 사유가 반드시 있어야 한다. 저장 시점에 최종 확인한다.
function insuredReasonError(patch, cur) {
  const insured = patch.insured != null ? patch.insured : (cur && cur.insured) || 'unknown';
  if (insured !== 'no') return null;
  const reason = patch.insured_reason != null ? patch.insured_reason : (cur && cur.insured_reason) || '';
  return reason.trim() ? null : '4대보험 미가입을 고르셨습니다. 미가입 사유를 적어주세요.';
}
// 인건비(기술사업화지원금)를 받으면 4대보험 가입이 필수다 — 미가입자일 수 없다.
// 화면에서도 모달로 막지만 그건 화면뿐이다. 저장 직전에 서버가 다시 본다.
//
// 두 칸 중 하나만 보내는 부분 수정(예: 4대보험만 '미가입' 으로 바꾸기)도 있어
// 보내온 값과 저장돼 있던 값을 합쳐 최종 상태로 판단한다.
function payrollInsuredError(patch, cur) {
  const insured = patch.insured != null ? patch.insured : (cur && cur.insured) || 'unknown';
  const benefits = patch.benefits != null ? patch.benefits : cleanBenefits(cur && cur.benefits);
  if (!benefits.includes('payroll')) return null;
  if (insured === 'yes') return null;
  return insured === 'no'
    ? '인건비(기술사업화지원금)를 받는 팀원은 4대보험 가입이 필수입니다. '
      + '4대보험을 [가입]으로 바꾸거나, 인건비 항목을 해제해주세요.'
    : '인건비(기술사업화지원금)를 고르셨습니다. 4대보험 가입여부를 먼저 [가입]으로 골라주세요.';
}
async function listMembers(teamId) {
  const { data, error } = await sb().from('team_members').select('*')
    .eq('team_id', teamId).order('sort_order').order('created_at');
  // 마이그레이션 전이면 테이블이 없다 — 화면을 깨뜨리지 않고 빈 명단으로 둔다
  if (error) return { members: [], missing: true };
  return { members: (data || []).map(memberOut), missing: false };
}
// 팀이 명단을 바꾸면 한 줄 남긴다. 이 기록이 관리자 [팀 관리] 의 빨간불이 된다.
// kind 로 명단(member)과 사업비 계획서(budget)를 갈라 적는다 — 알림은 한 통로로 모은다.
async function logMemberChange(team, action, memberName, detail, kind) {
  try {
    await sb().from('team_member_events').insert({
      team_id: team.id, team_name: team.name || '', action,
      member_name: memberName || '이름 미입력', detail: detail || '',
      kind: kind || 'member',
      seen_at: null, created_at: new Date().toISOString(),
    });
  } catch {}
}

// ==================== 사업비 편성내역 관리 ====================
// 팀이 마이페이지에서 적고, 사무국은 [팀 관리 → 팀 정보 보기]에서 그대로 본다.
// 구성비·소계·합계·한도점검은 저장하지 않는다. 화면이 보낸 합계도 쓰지 않는다 —
// 입력칸만 받아 public/budget.js 의 같은 식으로 여기서 다시 계산한다.
async function loadBudget(teamId) {
  const { data, error } = await sb().from('team_budgets').select('*').eq('team_id', teamId).maybeSingle();
  // 마이그레이션 전이면 테이블이 없다 — 화면을 깨뜨리지 않고 빈 계획서로 둔다
  if (error) return { row: null, missing: true };
  return { row: data || null, missing: false };
}

// 지금 제출하면 걸릴 편성 한도 줄 — 변경 중이면 초안, 아니면 공식본으로 본다.
// 사무국 [편성 한도 초과 승인] 카드가 어느 팀을 켜야 하는지 보여주는 데 쓴다.
function limitOverOf(budgetRow, change) {
  const inChange = change && change.status !== 'approved' && change.budget_draft;
  const input = inChange ? change.budget_draft : budgetInput(budgetRow);
  if (!input || !input.rows) return [];
  return budgetSheet.limitBlocks(budgetSheet.compute(budgetSheet.normalize(input))).map((c) => ({
    label: c.label, value: c.unit === 'won' ? `${budgetSheet.won(c.value)}원` : budgetSheet.pct(c.value),
    basis: c.basis, verdict: c.verdictKo,
  }));
}

// 저장된 행 → 화면이 그대로 그리는 한 덩어리 (입력값 + 계산값)
// 저장된 행 → 계산에 넣는 입력값. gov·inkind·cash 는 이제 세부내역에서 나오는
// 계산값이라 읽지 않는다 (표에 남겨두는 건 목록·통계에서 합계만 훑어보기 위해서다).
const budgetInput = (row) => (row ? {
  leader: row.leader, writtenAt: row.written_at, rows: row.rows,
} : {});

// 변경신청 초안이 확정본과 '내용상 같은지' — 같으면 팀이 바꿀 게 없다고 본 것이다 (#89).
// 제출 때 이걸로 판정해, 같으면 "이 자료가 최종 회계검토 기준"임을 한 번 더 확인받는다.
// 비교는 저장되는 내용 기준이다: 사업계획서는 info·sections, 편성내역은 세부 rows.
// (normalize·clean 이 칸 순서를 고정해 다시 만들므로 JSON 문자열 비교가 안정적이다.)
const sameDocAsOfficial = (draft, offRow) =>
  !!(draft && offRow) && JSON.stringify(planDoc.clean(draft))
    === JSON.stringify(planDoc.clean({ info: offRow.info, sections: offRow.sections }));
const sameBudgetAsOfficial = (draft, offRow) =>
  !!(draft && offRow) && JSON.stringify(budgetSheet.normalize(draft).rows)
    === JSON.stringify(budgetSheet.normalize(budgetInput(offRow)).rows);

function budgetOut(row) {
  const input = budgetSheet.normalize(budgetInput(row));
  return {
    budget: input,
    calc: budgetSheet.compute(input),
    // 한 번도 저장하지 않은 팀은 여기가 비어 있다 (화면에서 "아직 작성 전" 으로 쓴다)
    updatedAt: (row && row.updated_at) || null,
  };
}

// ==================== 사업계획서 ====================
// 팀당 한 장. 칸 목록과 정리 규칙은 public/plan-doc.js 가 정본이다.
async function loadPlanDoc(teamId) {
  const { data, error } = await sb().from('team_plan_docs').select('*').eq('team_id', teamId).maybeSingle();
  // 마이그레이션 전이면 테이블이 없다 — 화면에서 사무국에 알리라고 안내한다
  if (error) return { row: null, missing: true };
  return { row: data || null, missing: false };
}
const planDocOut = ({ row, missing }) => ({
  ready: !missing,
  doc: planDoc.clean(row || {}),
  sourceName: (row && row.source_name) || '',
  importedAt: (row && row.imported_at) || null,
  updatedAt: (row && row.updated_at) || null,
});
// 팀 화면용 — 변경 중이면 초안(없으면 공식본에서 시작)을 doc 으로 주고 공식본은 official 로 둔다
async function planDocPayload(team) {
  const [loaded, pkg] = await Promise.all([loadPlanDoc(team.id), packageState(team)]);
  const out = planDocOut(loaded);
  const inChange = pkg.mode === 'change' || pkg.mode === 'review';
  const row = loaded.row;
  return {
    ...out,
    doc: inChange && pkg.cur.doc_draft ? planDoc.clean(pkg.cur.doc_draft) : out.doc,
    official: inChange ? out.doc : null,
    mode: pkg.mode, pkg: packageOut(pkg.cur, pkg.mode),
    // 최초 등록 전이면 확정 팀이라도 이 탭만은 고칠 수 있다
    register: needsRegister(pkg.mode, row)
      ? {
        autoFilledAt: (row && row.auto_filled_at) || null, sourceName: (row && row.source_name) || '',
        ocr: !!(row && row.auto_ocr),
      }
      : null,
  };
}

// ==================== 사업계획서 최초 등록 ====================
// 사업계획서 기능이 생기기 전에 변경신청 · 편성내역을 승인받아 확정된 팀은 공식본 사업계획서가 비어 있다.
// 바꿀 원본이 없으니 변경신청 없이 한 번 '최초 등록' 을 한다.
//   사무국이 제출된 수정사업계획서로 칸을 채워 두거나(needs_confirm) 팀이 직접 PDF 를 올리고,
//   팀이 [등록 완료]를 누르면 공식본으로 잠긴다. 공식본이 이미 있는 팀은 지금처럼 변경신청으로만 고친다.
// 확정 전 팀도 사무국이 채워 둔 문서는 팀이 확인하고 [등록 완료]를 누른다 (등록 뒤에도 확정 전까지는 바로 고친다).
const docFilled = (row) => !!row && !planDoc.isEmpty(row);
const needsRegister = (mode, row) => mode === 'locked'
  ? !docFilled(row) || !!row.needs_confirm
  : mode === 'free' && !!(row && row.needs_confirm);
const REGISTER_SQL = ' (supabase/schema-plan-register.sql 을 먼저 실행하세요)';

async function registerPlanDoc(teamId, by) {
  const now = new Date().toISOString();
  const { error } = await sb().from('team_plan_docs')
    .update({ needs_confirm: false, registered_at: now, registered_by: by, updated_at: now })
    .eq('team_id', teamId);
  return error ? error.message + REGISTER_SQL : null;
}

// 사무국 화면에서 팀 하나 — 확정 여부를 같이 읽는다 (budget_locked 칸이 없던 DB 도 읽히게)
async function teamWithLock(id) {
  const q = (cols) => sb().from('teams').select(cols).eq('id', id).single();
  const r = await q('id, name, year, budget_locked, limit_exempt');
  if (!r.error) return r.data || null;
  const r2 = await q('id, name, year, budget_locked');
  return (r2.error ? await q('id, name, year') : r2).data || null;
}

// 수정사업계획서가 들어 있는 제출 항목 — 이름에 '사업계획서' 가 든 항목 중 '수정' 이 붙은 것을 먼저
async function planFileCategory() {
  const { data } = await sb().from('categories').select('id, label');
  const cats = (data || []).filter((c) => /사업\s*계획서/.test(c.label || ''));
  return cats.find((c) => /수정/.test(c.label)) || cats[0] || null;
}

// 자동 채우기 대상 판정 — 사무국 창의 한 줄. state: ready(채울 수 있음) · waiting · done · skip
function autofillState(team, latestChange, row, file) {
  const mode = editMode(team, latestChange);
  if (mode === 'change' || mode === 'review') return { state: 'skip', reason: '변경신청이 진행 중이에요' };
  // 확정 전 팀도 채운다 — 팀이 이미 직접 써 둔 문서만 덮지 않는다
  if (docFilled(row) && !row.needs_confirm)
    return { state: 'done', reason: mode === 'free' && !row.registered_at ? '팀이 직접 작성했어요' : '이미 등록했어요' };
  if (docFilled(row))
    return { state: 'waiting', reason: row.auto_filled_at ? '채워 두었어요 · 팀 확인 대기' : '팀이 직접 작성 중이에요' };
  if (!file) return { state: 'skip', reason: '제출된 수정사업계획서가 없어요' };
  return { state: 'ready', reason: '' };
}

// 팀 하나의 판정에 필요한 것 — 마지막 변경 묶음, 사업계획서 공식본, 최신 수정사업계획서 파일
async function autofillTeamState(team, cat) {
  const [{ rows }, doc, subs] = await Promise.all([
    listPlanChanges(team.id), loadPlanDoc(team.id),
    cat ? sb().from('submissions').select('*').eq('team_id', team.id).eq('category_id', cat.id)
      .order('submitted_at', { ascending: false }) : { data: [] },
  ]);
  const file = latestPlanFile(subs.data || []);
  return { ...autofillState(team, rows[0] || null, doc.row, file), row: doc.row, file };
}
// 교체됐거나 보완 요청을 받은 파일은 빼고 가장 최근 것
const latestPlanFile = (subs) =>
  subs.filter((s) => !s.superseded_at && s.status !== 'needs_fix')
    .sort((a, b) => String(b.submitted_at || '').localeCompare(String(a.submitted_at || '')))[0] || null;

// 화면이 한 번에 다 그리도록 계획서 + 잠금 상태 + 이 팀의 수정 요청을 한 덩어리로 준다.
// (팀원 명단의 memberPayload 와 같은 모양 — 두 화면이 같은 방식으로 읽는다)
async function budgetPayload(team) {
  const [{ row, missing }, { requests }, pkg] = await Promise.all([
    loadBudget(team.id), listRequests(team.id), packageState(team),
  ]);
  const inChange = pkg.mode === 'change' || pkg.mode === 'review';
  // 변경 중이면 초안(없으면 공식본에서 시작)을 화면에 준다. 공식본은 따로 둔다.
  const shown = inChange && pkg.cur.budget_draft ? draftBudgetRow(pkg.cur.budget_draft) : row;
  return {
    team, ...budgetOut(shown), ready: !missing,
    official: inChange ? budgetOut(row) : null,
    mode: pkg.mode, pkg: packageOut(pkg.cur, pkg.mode),
    locked: budgetLocked(team),
    // 명단 요청과 한 표를 쓰므로 계획서 몫만 골라 보낸다
    requests: requests.filter((r) => r.kind === 'budget'),
  };
}

// 엑셀 내려받기 — 팀 화면과 관리자 화면이 같은 파일을 받는다
async function sendBudgetXlsx(res, team, row) {
  const buf = budgetXlsx.build(team, budgetInput(row));
  const name = budgetXlsx.fileName(team);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  // 한글 파일명은 filename* (RFC 5987) 로 보내야 브라우저가 제대로 받는다
  res.set('Content-Disposition',
    `attachment; filename="budget.xlsx"; filename*=UTF-8''${encodeURIComponent(name)}`);
  res.send(buf);
}

// ==================== 사업계획 변경신청 ====================
// 협약서 제7조에 따른 사전 승인 문서다. 사업비 계획서처럼 "적어두는 문서" 가 아니라
// 팀이 제출하고 사무국이 결재하는 문서라, 신청서 한 건이 표의 한 줄이고 상태를 갖는다.
//   draft → submitted → approved (끝, 다음 변경은 새 신청서)
//                     ↘ needs_fix → (팀이 고쳐서) submitted
// 지금 작성·검토 중인 건 = 그 팀의 가장 최근 줄.

// 신청일은 팀이 고르지 않는다 — 저장·제출한 그 날(한국시간)을 서버가 적는다.
// en-CA 로짜면 YYYY-MM-DD 가 그대로 나온다 (date 컬럼에 그대로 들어가는 모양).
const todayKST = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

function planOut(row) {
  if (!row) return null;
  const sheet = planSheet.normalize({
    org: row.org, pact: row.pact, items: row.items,
    applicant: row.applicant, appliedOn: row.applied_on,
  });
  return {
    id: row.id, teamId: row.team_id, teamName: row.team_name || row.team_id,
    status: row.status || 'draft', ...sheet,
    submittedAt: row.submitted_at || null,
    decidedBy: row.decided_by || '', decidedAt: row.decided_at || null,
    decisionNote: row.decision_note || '',
    // 사무국이 결정했는데 팀이 아직 안 본 건 — 팀 화면의 빨간 점이 된다
    unseen: !!(row.decided_at && !row.team_seen_at),
    // 편성 한도를 넘긴 채 '사무국 승인 받음'을 체크하고 낸 신청 — 사무국 검토 화면에 표시한다
    limitOverride: !!row.limit_override,
    createdAt: row.created_at, updatedAt: row.updated_at || row.created_at,
  };
}

async function listPlanChanges(teamId) {
  const { data, error } = await sb().from('team_plan_changes').select('*')
    .eq('team_id', teamId).order('created_at', { ascending: false });
  // 마이그레이션 전이면 테이블이 없다 — 화면을 깨뜨리지 않고 빈 목록으로 둔다
  if (error) return { rows: [], missing: true };
  return { rows: data || [], missing: false };
}

// 화면이 한 번에 다 그리도록 지금 건 + 지난 이력을 한 덩어리로 준다
async function planPayload(team) {
  const { rows, missing } = await listPlanChanges(team.id);
  const mode = editMode(team, rows[0] || null);
  return {
    team, ready: !missing, mode, pkg: packageOut(rows[0] || null, mode),
    current: planOut(rows[0] || null),
    history: rows.slice(1).map(planOut),
    officialMove: await officialMoveState(rows[0] || null),
  };
}

// 승인이 끝난 신청서를 공식 양식으로 옮겨 적을 수 있는가 —
// 그 건으로 낸 공문이 아직 없거나 작성 중일 때만 (사무국에 간 공문과 어긋나지 않게)
async function officialMoveState(cur) {
  if (!cur || cur.status !== 'approved') return { open: false };
  const { data, error } = await sb().from('team_letters').select('status').eq('change_id', cur.id);
  if (error) return { open: true };
  const sent = (data || []).some((l) => l.status === 'submitted' || l.status === 'approved');
  return { open: !sent, reason: sent ? '이 변경신청으로 낸 공문이 이미 사무국에 갔어요.' : '' };
}

// 기존 양식 화면이 보낸 저장 — 공식 양식 내용은 화면에 없으니 저장본 것을 그대로 둔다
function keepOfficial(input, row, body) {
  if (!body || !('official' in body)) input.official = planSheet.normalize({ items: row.items }).official;
  return input;
}

// 팀 워크스페이스가 처음 열릴 때 쓰는 한 줄 요약 — 마이페이지 입구의 빨간 점.
// 신청서 전체를 받아오지 않고도 "볼 게 생겼는지" 만 알 수 있게 한다.
async function planBadge(teamId) {
  const { rows, missing } = await listPlanChanges(teamId);
  if (missing || !rows.length) return { status: null, unseen: false };
  const cur = planOut(rows[0]);
  return { status: cur.status, unseen: cur.unseen };
}

// ==================== 사업비 변경 묶음 ====================
// 변경신청서 · 사업계획서 · 사업비 편성내역은 한 번에 고치고 한 번에 승인받는다.
// 공식본(team_plan_docs · team_budgets)은 사무국이 마지막으로 승인한 것이고,
// 변경 중인 내용은 그 신청서 행의 초안(doc_draft · budget_draft)에 쌓인다.
//   free   : 아직 확정 전 — 공식본을 바로 고친다 (처음 PDF 를 불러와 다듬는 때)
//   change : 변경신청 작성 중(작성 · 보완요청) — 고친 내용은 초안에 저장
//   review : 최종 제출해 사무국 검토 중 — 아무것도 못 고친다
//   locked : 확정됨 · 진행 중인 변경 없음 — 바꾸려면 변경신청부터
function editMode(team, cur) {
  if (cur && planSheet.editable(cur.status)) return 'change';
  if (cur && cur.status === 'submitted') return 'review';
  return budgetLocked(team) ? 'locked' : 'free';
}
async function packageState(team) {
  const { rows, missing } = await listPlanChanges(team.id);
  const cur = rows[0] || null;
  return { cur, missing, mode: editMode(team, cur) };
}
// 묶음 진행 상황 — 팀 화면 맨 위 단계 표시가 그대로 그린다
function packageOut(cur, mode) {
  if (!cur || (mode !== 'change' && mode !== 'review')) return { mode, id: null };
  return {
    mode, id: cur.id, status: cur.status,
    // 새로 연 신청서에도 날짜는 찍힌다 — 변경 구분을 하나라도 골라 저장했는지로 본다
    planSaved: planSheet.chosen(planSheet.normalize({ items: cur.items })).length > 0,
    docSaved: !!cur.doc_draft, budgetSaved: !!cur.budget_draft,
    updatedAt: cur.updated_at || cur.created_at,
    decisionNote: cur.decision_note || '',
  };
}
const draftBudgetRow = (d) => (d ? { leader: d.leader, written_at: d.writtenAt, rows: d.rows } : null);

// 최종 승인 때 초안 → 공식본. 손대지 않은 문서(초안 없음)는 그대로 둔다.
// 승인이 끝나면 그 팀의 사업비는 확정 상태가 된다 — 다음 변경도 변경신청으로만.
async function applyPackage(cur, now) {
  const before = {};
  if (cur.doc_draft) {
    const { row } = await loadPlanDoc(cur.team_id);
    before.doc_before = row ? { info: row.info, sections: row.sections } : null;
    const d = { info: cur.doc_draft.info || {}, sections: cur.doc_draft.sections || {}, updated_at: now };
    // 최초 등록을 마치지 않고 변경신청으로 넘어온 팀 — 승인되면 그게 등록이다
    // (칸이 있을 때만 건드린다. 마이그레이션 전 DB 에서 승인이 깨지지 않게)
    if (row && row.needs_confirm) Object.assign(d, { needs_confirm: false, registered_at: now, registered_by: 'change' });
    const { error } = row
      ? await sb().from('team_plan_docs').update(d).eq('team_id', cur.team_id)
      : await sb().from('team_plan_docs').insert({ team_id: cur.team_id, ...d });
    if (error) throw new Error(error.message);
  }
  if (cur.budget_draft) {
    const { row } = await loadBudget(cur.team_id);
    before.budget_before = row ? { leader: row.leader, writtenAt: row.written_at, rows: row.rows } : null;
    const input = budgetSheet.normalize(cur.budget_draft);
    const calc = budgetSheet.compute(input);
    const b = {
      leader: input.leader, written_at: input.writtenAt || null,
      gov: calc.gov, inkind: calc.inkind, cash: calc.cash, rows: input.rows, updated_at: now,
    };
    const { error } = row
      ? await sb().from('team_budgets').update(b).eq('team_id', cur.team_id)
      : await sb().from('team_budgets').insert({ team_id: cur.team_id, ...b });
    if (error) throw new Error(error.message);
  }
  await sb().from('teams').update({ budget_locked: true, budget_locked_at: now }).eq('id', cur.team_id);
  return before;
}

// 협약금액을 사람이 읽는 문장으로 — "일금 270,000,000원(금이억칠천만원)".
// 서식 원문의 표기를 그대로 따른다(화면·메일·관리자 화면이 같은 문장을 쓴다).
const pactAmountText = (n) =>
  Number(n) > 0 ? `일금 ${wonText.won(n)}(금${wonText.koWon(n)})` : '미입력';

// 팀이 신청서를 내면 사무국에 메일로 알린다.
// (RESEND_API_KEY 가 없으면 조용히 건너뛴다 — 메일 실패가 제출을 막지 않는다.
//  메일이 꺼져 있어도 [팀 관리] 탭 빨간불로는 늘 보인다.)
//
// 본문 맨 위 세 줄은 팀명 · 신청일시 · 변경항목이다. 사무국이 메일을 열자마자
// "누가 · 언제 · 무엇을" 을 읽고 넘어갈 수 있게 하고, 자세한 변경 전·후는 그 아래 둔다.
function notifyPlanSubmitted(team, input, picked) {
  const lines = planSheet.chosen(input).map((p) =>
    `\n[${p.name}]\n · 변경 전: ${p.before}\n · 변경 후: ${p.after}\n · 사유: ${p.reason}`);
  mailer.send(
    `사업(협약)변경신청 · ${team.name}`,
    `팀명: ${team.name}\n`
    + `신청일시: ${mailer.kst()}\n`
    + `변경항목: ${picked || '-'}\n`
    + `\n───────────────\n`
    + `신청인: ${input.applicant || '-'}\n`
    + `협약금액: ${pactAmountText(input.pact.amount)}\n`
    + lines.join('\n')
    + `\n\n관리자 [사업비 관리] → 검토 대기 에서 승인하거나 보완을 요청하세요.`,
    // 첫머리에 신청일시를 적었으니 맺음말의 발생 시각은 끈다 (같은 시각 두 번)
    { tag: '알림', stamp: false },
  ).catch(() => {});
}

// 팀에게 결과를 알릴 주소 — 명단에서 **대표와 신청인**만 고른다.
// (팀 계정에는 이메일 칸이 따로 없다. 명단이 곧 그 팀의 연락처다.)
// 전원에게 보내지 않는 이유와 고르는 규칙은 lib/teamContact.js 에 적어 두었다.
async function teamEmails(teamId, applicant) {
  try {
    const { data } = await sb().from('team_members')
      .select('name, email, job_title, sort_order').eq('team_id', teamId);
    return mailer.recipients(teamContact.pickRecipients(data || [], applicant));
  } catch { return []; }
}

// 사무국이 승인·보완요청을 하면 팀에게도 메일로 알린다.
// 팀 화면의 빨간 점은 팀이 들어와야 보이니, 결과가 났다는 사실만이라도 밀어준다.
// (주소가 없거나 메일이 꺼져 있으면 조용히 건너뛴다 — 결정 자체는 이미 저장됐다.)
async function notifyPlanDecided(row, approve, note) {
  // 신청서에 적힌 신청인도 함께 받는다 — 그 사람이 고쳐서 다시 낼 사람이다
  const to = await teamEmails(row.team_id, row.applicant);
  if (!to.length) return;
  const name = row.team_name || row.team_id;
  const picked = planSheet.chosen({ items: row.items }).map((p) => p.name).join(' · ');
  // 받는 사람이 곧 그 팀이다 — "○○ 팀이 신청한" 처럼 3인칭으로 부르지 않는다.
  // 어느 팀 얘기인지는 바로 아래 '팀명:' 줄과 제목이 이미 말해준다.
  const head = approve
    ? '신청하신 사업(협약) 변경이 승인되었습니다.'
    : '신청하신 사업(협약) 변경에 보완이 필요합니다.';
  const tail = approve
    ? '마이페이지 [사업(협약)변경신청서] 탭에서 승인된 신청서를 확인하실 수 있습니다.\n'
      + '또 변경할 일이 생기면 [새 변경신청 작성]으로 새 신청서를 시작해주세요.'
    : '마이페이지 [사업(협약)변경신청서] 탭에서 내용을 고친 뒤 [다시 제출]을 눌러주세요.';
  await mailer.send(
    `사업(협약)변경신청 ${approve ? '승인' : '보완 요청'} · ${name}`,
    `${head}\n\n`
    + `팀명: ${name}\n`
    + `처리일시: ${mailer.kst()}\n`
    + `변경항목: ${picked || '-'}\n`
    + (note ? `\n사무국 메모:\n${note}\n` : '')
    + `\n${tail}`,
    { tag: '알림', to, stamp: false },   // 처리일시를 첫머리에 적었다
  ).catch(() => {});
}

// ==================== 팀원 변경 승인 절차 ====================
// 명단이 확정(roster_locked)된 팀은 추가·수정·삭제를 바로 못 한다.
// 팀이 사유를 적어 권한을 요청하고, 사무국이 승인한 뒤에야 그 작업 1건이 열린다.
// 승인은 1회용이다 — 쓰는 순간 소멸(used)하므로 한 번 받은 권한으로 계속 고칠 수 없다.
// 사업비 계획서도 같은 절차를 쓴다(kind: 'budget'). 문서가 하나라 대상(member_id)은 없다.
const REQ_TTL_DAYS = 7;              // 승인해두고 안 쓰면 이만큼 뒤 만료
const REQ_KINDS = ['add', 'update', 'delete', 'budget'];
// 팀원에 걸리는 요청(add·update·delete)은 대상 팀원이 있어야 한다. 계획서는 없다.
const MEMBER_KINDS = ['update', 'delete'];
const KIND_KO = { add: '추가', update: '정보 수정', delete: '삭제', budget: '사업비 계획서 수정' };
// 받침에 따라 은/는 을 골라 붙인다 — "추가은(는)" 같은 문장이 팀에게 그대로 보이지 않게
function withEun(word) {
  const last = String(word).trim().slice(-1).charCodeAt(0);
  const hangul = last >= 0xac00 && last <= 0xd7a3;
  return word + (hangul && (last - 0xac00) % 28 ? '은' : '는');
}

const reqOut = (r) => ({
  id: r.id, teamId: r.team_id, teamName: r.team_name || r.team_id,
  kind: r.kind, memberId: r.member_id || null, memberName: r.member_name || '',
  reason: r.reason || '', status: r.status,
  decidedBy: r.decided_by || '', decidedAt: r.decided_at || null,
  decisionNote: r.decision_note || '',
  expiresAt: r.expires_at || null, usedAt: r.used_at || null, createdAt: r.created_at,
});

// 승인은 받았지만 기한이 지난 것 — 목록에서도, 검사에서도 죽은 것으로 본다
const reqExpired = (r) =>
  r.status === 'approved' && r.expires_at && new Date(r.expires_at).getTime() < Date.now();

// 팀 화면이 알아야 하는 요청들:
//   pending/approved — 지금 무엇을 기다리고 무엇이 열려 있는지
//   rejected         — 왜 안 됐는지. 사유를 못 보면 팀은 같은 요청을 그대로 다시 보낸다.
// 반려는 팀이 [확인]을 눌러 치울 때까지(=canceled) 남는다.
async function listRequests(teamId) {
  const { data, error } = await sb().from('team_member_requests').select('*')
    .eq('team_id', teamId).in('status', ['pending', 'approved', 'rejected'])
    .order('created_at', { ascending: false });
  if (error) return { requests: [], missing: true };  // 마이그레이션 전
  return { requests: (data || []).filter((r) => !reqExpired(r)).map(reqOut), missing: false };
}

// 이 팀이 지금 잠겨 있나.
// 팀은 잠기지 않은 상태로 시작하므로 최초 명단 등록은 승인 없이 자유롭다.
// 사무국이 [명단 확정]을 누른 시점부터만 잠긴다 — "빈 명단은 예외" 같은 단서를 두면
// 승인 없이 만든 빈 카드를 승인 없이는 채울 수 없는 막다른 길이 생긴다.
const rosterLocked = (team) => !!(team && team.roster_locked);

// kind/대상에 맞는 살아 있는 승인 1건을 찾는다. 없으면 null.
// kinds 를 배열로 받는 이유: '추가' 승인은 빈 카드를 만드는 것만이 아니라
// 그 카드를 처음 채워 저장하는 것까지 덮어야 한다(안 그러면 만들자마자 또 승인을 받아야 한다).
async function findApproval(teamId, kinds, memberId) {
  const want = Array.isArray(kinds) ? kinds : [kinds];
  let q = sb().from('team_member_requests').select('*')
    .eq('team_id', teamId).in('kind', want).eq('status', 'approved');
  if (memberId) q = q.eq('member_id', memberId);
  const { data, error } = await q.order('decided_at', { ascending: true });
  if (error) return null;
  // 대상이 정해진 요청(수정·삭제)에 memberId 없이 걸리지 않게 한 번 더 거른다
  return (data || []).find((r) => !reqExpired(r) && (memberId || !r.member_id)) || null;
}

// 권한을 실제로 썼다 — 여기서 소멸시킨다
async function consumeApproval(id) {
  await sb().from('team_member_requests')
    .update({ status: 'used', used_at: new Date().toISOString() }).eq('id', id);
}

// 잠긴 팀이 승인 없이 작업하려 하면 여기서 막고, 화면에 그대로 띄울 문장을 돌려준다.
// 반환값: { blocked: true, error } 또는 { blocked: false, approval }
async function guardRoster(team, kind, memberId) {
  if (!rosterLocked(team)) return { blocked: false, approval: null };
  // 방금 '추가' 승인으로 만든 카드는 채워서 저장하고 지우는 것까지 그 승인 안에서 한다
  const kinds = kind === 'add' ? ['add'] : [kind, 'add'];
  const approval = await findApproval(team.id, kinds, memberId);
  if (approval) return { blocked: false, approval };
  return {
    blocked: true,
    error: `팀원 ${withEun(KIND_KO[kind])} KTP운영사무국 승인이 필요합니다. `
      + `먼저 마이페이지에서 [${KIND_KO[kind]} 권한 요청]을 보내주세요.`,
  };
}

// 사업비 계획서도 같은 방식으로 잠근다. 명단 잠금과는 따로 논다 —
// 명단은 확정됐지만 계획서는 아직 손보는 중인 팀이 있어 하나로 묶으면 한쪽이 갇힌다.
const budgetLocked = (team) => !!(team && team.budget_locked);

async function guardBudget(team) {
  if (!budgetLocked(team)) return { blocked: false, approval: null };
  const approval = await findApproval(team.id, ['budget'], null);
  if (approval) return { blocked: false, approval };
  return {
    blocked: true,
    error: '사업비 계획서가 확정되어 잠겨 있습니다. 고치려면 KTP운영사무국 승인이 필요합니다. '
      + '먼저 [수정 권한 요청]을 보내주세요.',
  };
}

// ==================== 팀 제출 앱 ====================
if (wantTeam) {
  // 팀 링크로 팀 정보 + 항목 조회
  app.get('/api/t/:token', async (req, res) => {
    if (!requireDb(res)) return;
    // 셋을 한꺼번에 물어본다. 차례로 기다리면 왕복 3번이 그대로 화면 지연이 된다.
    const [teamR, announcement] = await Promise.all([
      // country·year 는 마이페이지(팀 프로필) 상단에 그대로 보여준다
      sb().from('teams').select('id, name, country, year').eq('link_token', req.params.token).single(),
      getAnnouncement(),
    ]);
    const team = teamR.data;
    if (teamR.error || !team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    // 마감이 지나도 보완 요청을 받은 항목, 사무국이 열어 둔 항목은 이 팀에게만 보인다
    const cats = await categories.forTeam(team.id);
    res.json({
      team,
      categories: cats.map((c) => ({ ...pubCategory(c), access: c.access.reason })),
      announcement,
      // 사업계획 변경신청에 사무국 결정이 와 있는지 — 마이페이지 입구의 빨간 점
      planChange: await planBadge(team.id),
      // 공문에 사무국 결정이 와 있는지 — 공문 탭의 빨간 점
      letter: await letterRoutes.badge(team.id),
      // 우측 레일의 "가이드북 보러 가기" — GUIDEBOOK_URL 로 덮어쓸 수 있다
      guidebookUrl: process.env.GUIDEBOOK_URL || GUIDEBOOK_URL,
      qnaEnabled: QNA_ENABLED,
      // 업로드 한도는 서버가 정하고 폼이 그대로 쓴다 (두 곳이 어긋나지 않게)
      maxUploadMB: blobStage.enabled() ? MAX_UPLOAD_MB : LEGACY_MAX_MB,
    });
  });

  // 증빙 제출 — 사람 1명 = 1줄 (여러 파일)
  app.post('/api/t/:token/submit', upload.array('files', 12), async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await sb()
      .from('teams').select('id, name, year').eq('link_token', req.params.token).single();
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });

    const cat = await categories.byId(req.body.categoryId);
    if (!cat) return res.status(400).json({ error: '선택한 제출항목을 찾을 수 없습니다. 페이지를 새로고침한 뒤 다시 선택해주세요.' });
    // 팀 노출/기간 검증 (닫힌·숨긴 항목으로의 제출 차단) — 보완 대상·사무국 지정 예외 포함
    const access = categories.accessOf(cat, await categories.teamAccessState(team.id));
    if (!access.open) return res.status(403).json({ error: closedMessage(cat, access.reason) });

    // 동적 폼: shared(공통 필드값) + entries(항목별 필드값) + files(항목별 PDF, 1:1)
    let shared, entries;
    try { shared = JSON.parse(req.body.shared || '{}'); } catch { shared = {}; }
    try { entries = JSON.parse(req.body.entries || '[]'); } catch { entries = []; }
    const files = req.files || [];
    // 큰 파일은 브라우저가 Vercel Blob 에 먼저 올리고, 여기엔 그 주소만 온다.
    // (Vercel 의 4.5MB 본문 제한 우회 — lib/blobStage.js 참고)
    let staged;
    try { staged = JSON.parse(req.body.staged || '[]'); } catch { staged = []; }
    const useStaged = staged.length > 0;
    // 자료별로 올려 브라우저가 합친 경우, 항목마다 "몇 번째 자료가 몇 쪽인지" 가 같이 온다.
    // 나중에 [자료 교체] 로 하나만 바꿔 다시 합칠 때 쓴다. 이상하면 버리고 제출은 그대로 받는다.
    let docs;
    try { docs = JSON.parse(req.body.docs || '[]'); } catch { docs = []; }
    if (!Array.isArray(docs)) docs = [];

    const fields = cat.fields || [];
    const sharedDefs = fields.filter((f) => f.scope === 'shared');
    const entryDefs = fields.filter((f) => f.scope !== 'shared');
    const fileDef = entryDefs.find((f) => f.type === 'file') || null;
    const label = (f) => f.label || f.key;

    if (!entries.length)
      return res.status(400).json({ error: '제출할 내용이 없습니다. 입력칸을 채운 뒤 다시 시도해주세요.' });

    // 여러 달 선택(체류비·오피스처럼 몰아서 낼 때) — 고른 달마다 입력 한 벌씩 온다.
    // 그래서 건수는 "달 수 × 대상자 수" 가 되고, 대상자 상한은 달마다 따로 본다.
    const monthFieldDef = fields.find(
      (f) => f.type === 'month' && f.scope === 'shared' && f.config && f.config.multi,
    ) || null;
    const monthKeyMulti = monthFieldDef ? monthFieldDef.key : null;
    const monthGroups = new Map(); // 달 → 그 달의 입력들
    for (const e of entries) {
      const m = monthKeyMulti ? (e && e[monthKeyMulti]) || '' : '';
      if (!monthGroups.has(m)) monthGroups.set(m, []);
      monthGroups.get(m).push(e);
    }
    if (monthKeyMulti) {
      if ([...monthGroups.keys()].some((m) => !m))
        return res.status(400).json({ error: `${label(monthFieldDef)}을(를) 고른 뒤 다시 제출해주세요.` });
      const maxPick = Number(monthFieldDef.config.multiMax) || 0;
      if (maxPick && monthGroups.size > maxPick)
        return res.status(400).json({ error: `${label(monthFieldDef)}은(는) 한 번에 최대 ${maxPick}개까지 고를 수 있습니다.` });
    }
    for (const [, group] of monthGroups) {
      if (cat.repeatEnabled && group.length > (cat.repeatMax || 1))
        return res.status(400).json({ error: `${cat.label}은(는) 최대 ${cat.repeatMax}명까지 제출할 수 있습니다.` });
      if (!cat.repeatEnabled && group.length !== 1)
        return res.status(400).json({ error: '이 항목은 한 번에 1건만 제출할 수 있습니다. 새로고침 후 다시 시도해주세요.' });
    }
    const attachCount = useStaged ? staged.length : files.length;
    if (fileDef && attachCount !== entries.length)
      return res.status(400).json({ error: `${cat.repeatLabel || '대상자'} 수와 첨부한 파일 수가 다릅니다. ${cat.repeatLabel || '대상자'}마다 증빙 PDF를 1개씩 첨부해주세요.` });
    // 다른 팀이 올린 임시 파일 주소를 넘겨 가로채는 것 차단
    if (useStaged) {
      for (const b of staged) {
        if (!b || !b.url || !blobStage.ownedBy(b.url, team.id))
          return res.status(403).json({ error: '업로드된 파일을 확인할 수 없습니다. 새로고침 후 다시 시도해주세요.' });
      }
    }

    // 공통 필드 검증
    for (const f of sharedDefs) {
      if (monthKeyMulti && f.key === monthKeyMulti) continue; // 위에서 달별로 확인함
      const v = shared[f.key];
      if (f.required && !(v != null && String(v).trim()))
        return res.status(400).json({ error: `${label(f)}을(를) 입력하세요.` });
      if ((f.type === 'radio' || f.type === 'checkboxes') && v != null && String(v).trim()) {
        const allowed = f.options || [];
        const picked = f.type === 'checkboxes' ? categories.splitMulti(v) : [String(v).trim()];
        const bad = picked.find((x) => !allowed.includes(x));
        if (bad) return res.status(400).json({ error: `${label(f)}에 없는 값입니다: ${bad}` });
      }
      if (f.type === 'number' && v != null && String(v).trim() && !(Number(v) > 0))
        return res.status(400).json({ error: `${label(f)} 금액이 올바르지 않습니다.` });
    }

    // 항목별 검증 + 금액 합계
    const amountKey = cat.roleKeys.amount;
    const amountDef = fields.find((f) => f.key === amountKey) || null;
    let sumAmount = 0;
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i] || {};
      for (const f of entryDefs) {
        if (f.type === 'file') continue;
        const v = e[f.key];
        if (f.required && !(v != null && String(v).trim()))
          return res.status(400).json({ error: `${i + 1}번째 ${label(f)}을(를) 입력하세요.` });
        // 라디오·여러 개 선택은 정의된 옵션만 허용 (폼을 우회한 임의 값 차단)
        if ((f.type === 'radio' || f.type === 'checkboxes') && v != null && String(v).trim()) {
          const allowed = f.options || [];
          const picked = f.type === 'checkboxes' ? categories.splitMulti(v) : [String(v).trim()];
          const bad = picked.find((x) => !allowed.includes(x));
          if (bad) return res.status(400).json({ error: `${i + 1}번째 ${label(f)}에 없는 값입니다: ${bad}` });
          if (f.type === 'radio' && picked.length > 1)
            return res.status(400).json({ error: `${label(f)}은(는) 하나만 고를 수 있습니다.` });
        }
        if (f.type === 'number' && v != null && String(v).trim() && !(Number(v) > 0))
          return res.status(400).json({ error: `${i + 1}번째 ${label(f)} 금액이 올바르지 않습니다.` });
      }
      if (fileDef && !useStaged) {
        const file = files[i];
        if (!file || !isPdfBuffer(file.buffer))
          return res.status(400).json({ error: `${i + 1}번째: 유효한 PDF 파일을 첨부하세요.` });
      }
      if (amountDef && amountDef.scope !== 'shared') sumAmount += Number(e[amountKey]) || 0;
    }
    if (amountDef && amountDef.scope === 'shared') sumAmount = Number(shared[amountKey]) || 0;

    // 인당 한도 — 입력 1건(=1명)마다 개별 상한을 넘지 않아야 한다.
    // 상한은 토글 체크박스(예: 왕복 여부)에 따라 달라질 수 있다.
    const amtCfg = cat.amountConfig || {};
    if (amtCfg.perPersonLimit && amountKey && amountDef && amountDef.scope !== 'shared') {
      const repeatLabel = cat.repeatLabel || '대상자';
      const personKeyFor = cat.roleKeys.person;
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i] || {};
        const { cap, why } = categories.capExplain(amtCfg, e, fields);
        const amt = Number(e[amountKey]) || 0;
        if (cap != null && amt > cap) {
          const who = personKeyFor && e[personKeyFor]
            ? `${repeatLabel} ${i + 1}(${e[personKeyFor]})` : `${repeatLabel} ${i + 1}`;
          const basis = why && why !== '기본' ? `${why} 기준 ` : '';
          return res.status(400).json({
            error: `${who}의 금액이 1인 한도를 넘었습니다.\n`
              + `${basis}1인 한도는 ${categories.wonFull(cap)}인데 ${categories.wonFull(amt)}을 입력하셨어요. `
              + `(${categories.wonFull(amt - cap)} 초과)`,
            overLimit: true,
          });
        }
      }
    }

    // 팀 합계 한도 — 인당 상한의 합(및 절대 상한 config.limit).
    // 여러 달을 한 번에 낼 때는 달마다 따로 본다 (6월+7월을 합쳐 막으면 안 된다).
    const capGroups = monthKeyMulti ? [...monthGroups] : [['', entries]];
    for (const [gMonth, gEntries] of capGroups) {
      const gSum = amountDef && amountDef.scope === 'shared'
        ? sumAmount
        : gEntries.reduce((a, e) => a + (Number((e || {})[amountKey]) || 0), 0);
      const cap = categories.teamCap(cat, gEntries);
      if (cap == null || gSum <= cap) continue;

      // 한도가 어떻게 나온 숫자인지 계산 내역을 함께 보여준다.
      // 절대 상한(config.limit)이 더 낮아 그쪽이 걸린 경우를 구분해야
      // "400만 + 400만 = 500만" 같은 틀린 식이 나오지 않는다.
      let how = '';
      if (categories.hasPerPerson(amtCfg) && amountDef && amountDef.scope !== 'shared') {
        const caps = gEntries.map((e) => categories.capExplain(amtCfg, e || {}, fields));
        const sumCaps = caps.reduce((a2, x) => a2 + (Number(x.cap) || 0), 0);
        const bits = caps.map((x) => `${x.why && x.why !== '기본' ? x.why + ' ' : ''}${categories.won(x.cap)}`);
        const label = cat.repeatLabel || '대상자';
        how = cat.limit && cat.limit < sumCaps
          ? `\n${label}별 한도를 더하면 ${categories.wonFull(sumCaps)}이지만, 팀 전체 한도가 ${categories.wonFull(cat.limit)}으로 따로 정해져 있습니다.`
          : `\n팀 한도는 ${label}별 1인 한도를 더해서 정해집니다 — ${bits.join(' + ')} = ${categories.won(cap)}.`;
      } else if (cat.limit) {
        how = `\n이 항목은 팀 전체 한도가 ${categories.won(cat.limit)}으로 정해져 있습니다.`;
      }
      return res.status(400).json({
        error: `${gMonth ? gMonth + ' ' : ''}${cat.label} 팀 합계 한도를 넘었습니다.${how}\n`
          + `입력 합계 ${categories.wonFull(gSum)} · 한도 ${categories.wonFull(cap)} (${categories.wonFull(gSum - cap)} 초과)`,
        overLimit: true,
      });
    }

    // 값 조회(항목 우선, 없으면 공통) + 파일명용 텍스트 필드
    const valOf = (key, e) => (e && e[key] != null && e[key] !== '' ? e[key] : shared[key]);
    const personKey = cat.roleKeys.person, monthKey = cat.roleKeys.month;
    const nameFields = fields.filter((f) => categories.inFileName(f));

    // 업로드 + 기록
    const uploaded = [];
    const movedBlobs = [];   // 드라이브로 옮긴 뒤 지울 임시 파일
    const rows = [];
    try {
      for (let i = 0; i < entries.length; i++) {
        const e = entries[i] || {};
        const f = files[i];
        const monthVal = monthKey ? (valOf(monthKey, e) || null) : null;

        // 파일명 규칙: 팀명_[텍스트·드롭다운 필드값]_제출항목 (팀 폼 미리보기와 동일 로직)
        const storedName = fileName.build({
          team: team.name,
          values: nameFields.map((nf) => valOf(nf.key, e)),
          category: cat.label,
        });

        let saved = null;
        if (fileDef && useStaged) {
          // 브라우저가 Blob 에 올려둔 파일을 스트리밍으로 드라이브로 옮긴다.
          // 전체를 메모리에 올리지 않으며, 앞부분으로 실제 PDF 인지 확인한다.
          const stream = await blobStage.openStream(staged[i].url);
          saved = await drive.savePdfFromStream({
            stream, storedName, year: team.year,
            teamName: team.name, categoryLabel: cat.label, month: monthVal,
          });
          uploaded.push(saved.driveFileId);
          movedBlobs.push(staged[i].url);
        } else if (fileDef && f) {
          saved = await drive.savePdf({
            buffer: f.buffer, storedName, year: team.year,
            teamName: team.name, categoryLabel: cat.label,
            month: monthVal,
          });
          uploaded.push(saved.driveFileId);
        }

        const amtVal = amountKey ? Number(valOf(amountKey, e)) : NaN;
        const data = Object.assign({}, shared, e);
        delete data._docs; // 입력값으로 섞여 들어온 건 믿지 않는다
        const layout = saved ? categories.docLayoutOf(docs[i]) : null;
        if (layout) data._docs = layout;
        rows.push({
          team_id: team.id,
          category_id: cat.id,
          person_name: personKey ? (valOf(personKey, e) || null) : null,
          month: monthVal,
          amount: Number.isFinite(amtVal) && amtVal > 0 ? amtVal : null,
          // staged(브라우저 직접 업로드)에는 multer 파일이 없어 원본 파일명이 따로 온다.
          // DB 의 original_name 은 NOT NULL 이라 반드시 채워야 한다.
          original_name: useStaged
            ? (stagedName(staged[i]) || storedName)
            : (f ? fixName(f.originalname) : storedName),
          stored_name: saved ? saved.storedName : storedName,
          drive_file_id: saved ? saved.driveFileId : null,
          drive_link: saved ? saved.driveLink : null,
          data,
          status: 'submitted',
        });
      }
    } catch (e) {
      for (const id of uploaded) await drive.remove(id);
      return res.status(500).json({ error: '파일 저장 실패: ' + e.message });
    }

    const { data: inserted, error } = await sb().from('submissions').insert(rows).select();
    if (error) {
      for (const id of uploaded) await drive.remove(id);
      return res.status(500).json({ error: 'DB 기록 실패: ' + error.message });
    }

    // 드라이브로 옮겼고 DB 기록도 끝났으니 임시 파일을 지운다.
    // (실패해도 제출은 성공 — 남은 찌꺼기는 scripts/clean-blob-stage.js 가 정리)
    for (const url of movedBlobs) await blobStage.remove(url);

    // 재제출 소프트 숨김: 같은 팀·항목에서 이번에 낸 대상자·달과 같은 이전 "보완 필요" 건을 교체됨 처리.
    // 팀·항목만 보면 홍길동 것만 다시 냈는데 김서연의 보완 건까지 사라진다.
    // (insert 성공 후에만 실행 · superseded_at 컬럼 없으면 에러만 반환되고 무해)
    const now = new Date().toISOString();
    const slots = new Map(inserted.map((r) => [JSON.stringify([r.person_name, r.month]), r]));
    for (const { person_name: person, month } of slots.values()) {
      try {
        let q = sb().from('submissions')
          .update({ superseded_at: now })
          .eq('team_id', team.id).eq('category_id', cat.id)
          .eq('status', 'needs_fix').is('superseded_at', null);
        q = person ? q.eq('person_name', person) : q.is('person_name', null);
        q = month ? q.eq('month', month) : q.is('month', null);
        await q;
      } catch {}
    }

    // 새 제출 알림 메일 (RESEND_API_KEY 설정 시에만 · 실패해도 제출은 정상)
    const totalAmt = inserted.reduce((a, r) => a + (Number(r.amount) || 0), 0);
    mailer.send(
      `새 제출 · ${team.name} · ${cat.label}`,
      `${team.name} 팀이 "${cat.label}" 증빙 ${inserted.length}건을 제출했습니다.` +
      (totalAmt ? `\n금액 합계: ${totalAmt.toLocaleString('ko-KR')}원` : '') +
      `\n\n관리자 대시보드에서 확인하세요.`,
      // 보안 사건이 아니라 운영 알림이다 — 제목 말머리를 갈라 받는 사람이 구분하게 한다
      { tag: '알림' },
    ).catch(() => {});

    res.json({ ok: true, count: inserted.length, submissions: inserted });
  });

  // 자료 교체 — 체크리스트 자료 중 몇 개만 바꿔 다시 낸다.
  // 브라우저가 기존 합본에서 안 바꾼 자료의 쪽을 떼어 오고 새 파일을 끼워 합본을 다시 만든다
  // (public/pdf-merge.js rebuild). 여기서는 그 합본을 이전 건과 같은 이름·입력값으로 저장하고
  // 이전 건을 교체됨으로 숨긴다. 입력값(금액·대상자 등)은 바꾸지 않는다 — 그건 새로 제출한다.
  app.post('/api/t/:token/submissions/:id/replace', upload.array('files', 1), async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await sb()
      .from('teams').select('id, name, year').eq('link_token', req.params.token).single();
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { data: old } = await sb().from('submissions').select('*').eq('id', req.params.id).single();
    if (!old) return res.status(404).json({ error: '제출 기록을 찾을 수 없습니다. 새로고침 후 다시 시도해주세요.' });
    if (old.team_id !== team.id) return res.status(403).json({ error: '우리 팀이 낸 증빙만 바꿀 수 있습니다.' });
    if (old.superseded_at)
      return res.status(409).json({ error: '이미 다시 제출된 증빙입니다. 새로고침한 뒤 최신 건에서 바꿔주세요.' });
    if (old.status === 'approved')
      return res.status(409).json({ error: '승인된 증빙은 바꿀 수 없습니다. 바꿔야 한다면 KTP운영사무국에 문의해주세요.' });

    const prev = categories.docLayoutOf(old.data && old.data._docs);
    if (!prev)
      return res.status(409).json({ error: '이 증빙은 자료별 정보가 없어 하나만 바꿀 수 없습니다. 제출하기에서 전체를 다시 올려주세요.' });

    const cat = await categories.byId(old.category_id);
    if (!cat) return res.status(400).json({ error: '제출항목을 찾을 수 없습니다. KTP운영사무국에 문의해주세요.' });
    // 보완 요청을 받은 건은 기간이 지나도 고칠 수 있어야 한다. 그 밖에는 제출 기간 안에서만.
    if (old.status !== 'needs_fix') {
      const access = categories.accessOf(cat, await categories.teamAccessState(team.id));
      if (!access.open) return res.status(403).json({ error: closedMessage(cat, access.reason) });
    }

    const layout = categories.docLayoutOf(req.body.docs);
    if (!layout || layout.length !== prev.length)
      return res.status(400).json({ error: '바꿀 자료 정보가 올바르지 않습니다. 새로고침 후 다시 시도해주세요.' });

    let staged;
    try { staged = JSON.parse(req.body.staged || '[]'); } catch { staged = []; }
    const item = Array.isArray(staged) && staged.length ? staged[0] : null;
    const file = (req.files || [])[0];
    if (item && (!item.url || !blobStage.ownedBy(item.url, team.id)))
      return res.status(403).json({ error: '업로드된 파일을 확인할 수 없습니다. 새로고침 후 다시 시도해주세요.' });
    if (!item && !(file && isPdfBuffer(file.buffer)))
      return res.status(400).json({ error: '유효한 PDF 파일을 첨부하세요.' });

    // 파일명은 이전 건 그대로 — 드라이브에서 같은 이름으로 찾을 수 있게
    const storedName = old.stored_name || old.original_name;
    const where = { storedName, year: team.year, teamName: team.name, categoryLabel: cat.label, month: old.month };
    let saved;
    try {
      saved = item
        ? await drive.savePdfFromStream({ stream: await blobStage.openStream(item.url), ...where })
        : await drive.savePdf({ buffer: file.buffer, ...where });
    } catch (e) {
      return res.status(500).json({ error: '파일 저장 실패: ' + e.message });
    }

    const { data: inserted, error } = await sb().from('submissions').insert([{
      team_id: team.id,
      category_id: old.category_id,
      person_name: old.person_name,
      month: old.month,
      amount: old.amount,
      original_name: storedName,
      stored_name: saved.storedName,
      drive_file_id: saved.driveFileId,
      drive_link: saved.driveLink,
      data: { ...(old.data || {}), _docs: layout },
      status: 'submitted',
    }]).select();
    if (error) {
      await drive.remove(saved.driveFileId);
      return res.status(500).json({ error: 'DB 기록 실패: ' + error.message });
    }
    if (item) await blobStage.remove(item.url);
    try {
      await sb().from('submissions').update({ superseded_at: new Date().toISOString() }).eq('id', old.id);
    } catch {}

    // 어떤 자료를 바꿨는지 — 쪽 수로는 알 수 없으니 브라우저가 알려준 순번을 layout 범위 안에서만 믿는다
    const changed = String(req.body.changed || '').split(',').map(Number)
      .filter((n) => Number.isInteger(n) && n >= 0 && n < layout.length);
    const what = changed.length ? changed.map((n) => layout[n].label).join(', ') : '일부 자료';
    mailer.send(
      `자료 교체 · ${team.name} · ${cat.label}`,
      `${team.name} 팀이 "${cat.label}" 증빙에서 자료를 바꿔 다시 제출했습니다.` +
      `\n바꾼 자료: ${what}` +
      (old.person_name ? `\n대상자: ${old.person_name}` : '') +
      (old.month ? `\n대상 월: ${old.month}` : '') +
      `\n\n관리자 대시보드에서 확인하세요.`,
      { tag: '알림' },
    ).catch(() => {});

    res.json({ ok: true, submission: inserted[0] });
  });

  // 팀: 본인 제출 현황(항목별 제출/미제출 + 목록)
  app.get('/api/t/:token/submissions', async (req, res) => {
    if (!requireDb(res)) return;
    // 항목 목록은 팀과 무관하므로 팀 조회와 같이 시작한다
    const [teamR, cats] = await Promise.all([
      sb().from('teams').select('id, name').eq('link_token', req.params.token).single(),
      categories.all(),
    ]);
    const team = teamR.data;
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { data } = await sb().from('submissions').select('*')
      .eq('team_id', team.id).order('submitted_at', { ascending: false });
    // 재제출로 교체된(superseded) 건은 팀 화면에서 숨김
    const subs = (data || []).filter((s) => !s.superseded_at);
    // 현황 체크리스트는 팀에게 표시되는 항목만(관리자 전용 제외)
    const state = await categories.teamAccessState(team.id);
    const today = categories.todayKST();
    const status = cats.filter((c) => c.teamVisible).map((c) => {
      const rows = subs.filter((s) => s.category_id === c.id);
      const last = rows[0] ? rows[0].submitted_at : null;
      const access = categories.accessOf(c, state, today);
      return {
        categoryId: c.id, label: c.label, submitted: rows.length > 0,
        count: rows.length, lastAt: last, open: access.open, access: access.reason,
      };
    });
    res.json({ team, categories: cats.map(pubCategory), status, submissions: subs });
  });

  // ---- 팀: 마이페이지(팀 프로필) ----
  // 링크를 아는 사람만 그 팀의 명단을 보고 고칠 수 있다 — 제출과 같은 신뢰 모델.
  // budget_locked 는 나중에 생긴 칸이다. 코드를 먼저 올리고 SQL 을 나중에 돌리면
  // 그 칸을 달라는 것만으로 조회가 통째로 실패해 마이페이지가 열리지 않는다.
  // 없으면 빼고 한 번 더 물어본다 — 잠금은 꺼진 것으로 본다(기본값과 같다).
  const TEAM_COLS = 'id, name, country, year, roster_locked, roster_locked_at';
  async function byToken(token) {
    const q = (cols) => sb().from('teams').select(cols).eq('link_token', token).single();
    // limit_exempt(한도 초과 승인)도 나중에 생긴 칸이다 — 없으면 한 칸씩 빼고 다시 묻는다
    const r = await q(`${TEAM_COLS}, budget_locked, budget_locked_at, limit_exempt`);
    if (!r.error) return r;
    const r2 = await q(`${TEAM_COLS}, budget_locked, budget_locked_at`);
    if (!r2.error) return r2;
    return q(TEAM_COLS);
  }

  // 명단 + 잠금 상태 + 이 팀의 요청 현황을 한 덩어리로 — 화면이 한 번에 다 그린다
  async function memberPayload(team) {
    const [{ members, missing }, { requests }] = await Promise.all([
      listMembers(team.id), listRequests(team.id),
    ]);
    return {
      team, members, ready: !missing, locked: rosterLocked(team),
      // 계획서 요청은 같은 표에 있지만 명단 화면이 쓸 일이 없다 — 섞어 보내면
      // 화면이 "무엇을 기다리는지" 를 잘못 센다
      requests: requests.filter((r) => r.kind !== 'budget'),
    };
  }

  // 권한 요청은 명단과 계획서가 한 창구를 쓴다. 응답만 그 요청이 온 화면에 맞춰 돌려준다.
  const payloadFor = (team, kind) =>
    kind === 'budget' ? budgetPayload(team) : memberPayload(team);

  app.get('/api/t/:token/members', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    res.json(await memberPayload(team));
  });

  app.post('/api/t/:token/members', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { members } = await listMembers(team.id);
    if (members.length >= 50) return res.status(400).json({ error: '팀원은 최대 50명까지 등록할 수 있습니다.' });
    // 새 카드도 같은 규칙을 지켜야 한다 — 만들 때 통과시키면 규칙을 어긴 행이 그대로 남는다
    const made0 = memberPatch(req.body);
    const addErr = insuredReasonError(made0, null) || payrollInsuredError(made0, null);
    if (addErr) return res.status(400).json({ error: addErr });
    const gate = await guardRoster(team, 'add', null);
    if (gate.blocked) return res.status(403).json({ error: gate.error, needsApproval: 'add' });
    const row = {
      team_id: team.id, ...made0,
      sort_order: (members.reduce((m, x) => Math.max(m, x.sortOrder), 0) || 0) + 1,
      updated_at: new Date().toISOString(),
    };
    const { data: made, error } = await sb().from('team_members').insert(row).select().single();
    if (error) return res.status(500).json({ error: error.message + ' (team_members 테이블을 먼저 생성하세요)' });
    // 승인은 여기서 쓰지 않고 새 카드에 묶어둔다 — 내용을 채워 저장하는 순간 소멸한다
    if (gate.approval && made && made.id)
      await sb().from('team_member_requests')
        .update({ member_id: made.id }).eq('id', gate.approval.id);
    await logMemberChange(team, 'add', row.name, '팀원 추가');
    res.json({ ok: true, ...(await memberPayload(team)) });
  });

  app.patch('/api/t/:token/members/:id', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { data: cur } = await sb().from('team_members').select('*').eq('id', req.params.id).single();
    if (!cur || String(cur.team_id) !== String(team.id)) return res.status(404).json({ error: '팀원을 찾을 수 없습니다.' });
    const patch = memberPatch(req.body);
    if (!Object.keys(patch).length) return res.json({ ok: true });
    const reasonErr = insuredReasonError(patch, cur) || payrollInsuredError(patch, cur);
    if (reasonErr) return res.status(400).json({ error: reasonErr });
    const gate = await guardRoster(team, 'update', req.params.id);
    if (gate.blocked)
      return res.status(403).json({ error: gate.error, needsApproval: 'update', memberId: req.params.id });
    const { error } = await sb().from('team_members')
      .update({ ...patch, updated_at: new Date().toISOString() }).eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    // "무엇이" 바뀌었는지까지 남겨야 관리자가 목록만 보고 판단할 수 있다
    const LABEL = {
      name: '이름', email: '이메일',
      phone_cc: '전화번호', phone_area: '전화번호', phone_num: '전화번호', phone_country: '전화번호',
      job_title: '직책', insured: '4대보험', insured_reason: '4대보험 미가입 사유', work_scope: '업무 범위',
      benefits: '금전 수혜 항목',
    };
    // benefits 는 배열이다. cleanBenefits 가 순서를 고정해두므로 이어붙여 비교해도 안전하다.
    const same = (a, b) => String(Array.isArray(a) ? a.join(',') : a == null ? '' : a)
      === String(Array.isArray(b) ? b.join(',') : b);
    const changed = [...new Set(Object.keys(patch)
      .filter((k) => !same(cur[k], patch[k]))
      .map((k) => LABEL[k]).filter(Boolean))];
    if (changed.length) {
      if (gate.approval) await consumeApproval(gate.approval.id);
      await logMemberChange(team, 'update', patch.name != null ? patch.name : cur.name, changed.join(' · ') + ' 수정');
    }
    res.json({ ok: true, ...(await memberPayload(team)) });
  });

  app.delete('/api/t/:token/members/:id', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { data: cur } = await sb().from('team_members').select('*').eq('id', req.params.id).single();
    if (!cur || String(cur.team_id) !== String(team.id)) return res.status(404).json({ error: '팀원을 찾을 수 없습니다.' });
    const gate = await guardRoster(team, 'delete', req.params.id);
    if (gate.blocked)
      return res.status(403).json({ error: gate.error, needsApproval: 'delete', memberId: req.params.id });
    const { error } = await sb().from('team_members').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    if (gate.approval) await consumeApproval(gate.approval.id);
    await logMemberChange(team, 'delete', cur.name, '팀원 삭제');
    res.json({ ok: true, ...(await memberPayload(team)) });
  });

  // ---- 팀: 변경 권한 요청 ----
  app.post('/api/t/:token/member-requests', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const kind = REQ_KINDS.includes(req.body.kind) ? req.body.kind : null;
    if (!kind) return res.status(400).json({ error: '요청 종류가 올바르지 않습니다.' });
    const reason = String(req.body.reason || '').slice(0, 1000).trim();
    if (reason.length < 5)
      return res.status(400).json({ error: '사무국이 판단할 수 있도록 사유를 5자 이상 적어주세요.' });

    // 수정·삭제는 대상 팀원이 이 팀 사람인지 확인한다.
    // 추가는 아직 그 팀원이 없고, 계획서는 문서가 하나라 대상 자체가 없다.
    let memberId = null, memberName = String(req.body.memberName || '').slice(0, 60).trim();
    if (kind === 'budget') memberName = '사업비 계획서';
    if (MEMBER_KINDS.includes(kind)) {
      const { data: m } = await sb().from('team_members').select('*').eq('id', req.body.memberId || '').single();
      if (!m || String(m.team_id) !== String(team.id))
        return res.status(404).json({ error: '팀원을 찾을 수 없습니다.' });
      memberId = m.id;
      memberName = m.name || '이름 미입력';
    }

    // 같은 대상·같은 종류로 이미 살아 있는 요청이 있으면 또 만들지 않는다.
    // 반려된 건은 막지 않는다 — 사유를 보고 고쳐서 다시 보내는 게 정상 흐름이다.
    const { requests } = await listRequests(team.id);
    const dup = requests.find((r) =>
      r.status !== 'rejected' && r.kind === kind && String(r.memberId || '') === String(memberId || ''));
    if (dup)
      return res.status(400).json({
        error: dup.status === 'pending'
          ? '같은 내용의 요청이 이미 사무국 승인 대기 중입니다.'
          : '이미 승인된 권한이 있습니다. 그대로 진행해주세요.',
        request: dup,
      });

    const { error } = await sb().from('team_member_requests').insert({
      team_id: team.id, team_name: team.name || '', kind, member_id: memberId,
      member_name: memberName, reason, status: 'pending', created_at: new Date().toISOString(),
    });
    if (error)
      return res.status(500).json({ error: error.message + ' (team_member_requests 테이블을 먼저 생성하세요)' });
    // 요청을 보낸 화면이 그대로 다시 그릴 수 있게, 그 화면의 덩어리로 돌려준다
    res.json({ ok: true, ...(await payloadFor(team, kind)) });
  });

  // 팀이 스스로 요청을 거둬들인다 (대기 중인 것만)
  app.delete('/api/t/:token/member-requests/:id', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { data: r } = await sb().from('team_member_requests').select('*').eq('id', req.params.id).single();
    if (!r || String(r.team_id) !== String(team.id)) return res.status(404).json({ error: '요청을 찾을 수 없습니다.' });
    // 대기 중이면 "요청 취소", 반려된 건이면 "확인했음" — 둘 다 화면에서 치우는 동작이라 같이 받는다
    if (r.status !== 'pending' && r.status !== 'rejected')
      return res.status(400).json({ error: '이미 처리된 요청은 취소할 수 없습니다.' });
    await sb().from('team_member_requests').update({ status: 'canceled' }).eq('id', req.params.id);
    res.json({ ok: true, ...(await payloadFor(team, r.kind)) });
  });

  // ---- 팀: 사업비 편성내역 관리 ----
  app.get('/api/t/:token/budget', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    res.json(await budgetPayload(team));
  });

  // 적은 내용을 원본 엑셀 서식에 채워 내려받기
  app.get('/api/t/:token/budget.xlsx', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { row } = await loadBudget(team.id);
    try {
      await sendBudgetXlsx(res, team, row);
    } catch (e) {
      res.status(500).json({ error: '엑셀 파일을 만들지 못했습니다. ' + e.message });
    }
  });

  // 계획서는 표 하나가 통째로 한 장이라 칸 단위가 아니라 한 번에 저장한다.
  app.put('/api/t/:token/budget', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const pkg = await packageState(team);
    if (pkg.mode === 'review')
      return res.status(400).json({ error: '최종 제출한 변경 내용을 사무국이 검토 중이라 지금은 고칠 수 없습니다.' });
    // 확정된 계획서는 변경신청 안에서만 고친다 (예전 '수정 권한' 승인이 남아 있으면 그것도 인정)
    const gate = pkg.mode === 'locked' ? await guardBudget(team) : { blocked: false, approval: null };
    if (gate.blocked)
      return res.status(403).json({
        error: '사업비 편성내역이 확정되어 있습니다. 바꾸려면 [사업(협약)변경신청]을 먼저 시작해주세요.',
        needsChange: true,
      });

    // 보내온 값 중 입력칸만 골라 쓴다 — 총괄표·소계·구성비는 아래에서 다시 계산된다
    const input = budgetSheet.trim(req.body); // 화면에서 비워둔 줄은 저장하지 않는다
    // 항목의 기업부담금이 소계보다 크면(정부출연금이 음수) 저장하지 않는다.
    // 화면에서도 막지만 그건 화면뿐이다 — 어긋난 서류가 저장되는 길을 여기서 끊는다.
    const calc = budgetSheet.compute(input);
    const err = budgetSheet.saveError(calc);
    if (err) return res.status(400).json({ error: err, over: calc.over });

    // 변경신청 중이면 공식본은 그대로 두고 신청서의 초안에 저장한다
    if (pkg.mode === 'change') {
      const { error } = await sb().from('team_plan_changes').update({
        budget_draft: { leader: input.leader, writtenAt: input.writtenAt || null, rows: input.rows },
        updated_at: new Date().toISOString(),
      }).eq('id', pkg.cur.id);
      if (error)
        return res.status(500).json({ error: error.message + ' (supabase/schema-plan-package.sql 을 먼저 실행하세요)' });
      return res.json({ ok: true, ...(await budgetPayload(team)) });
    }

    const patch = {
      leader: input.leader, written_at: input.writtenAt || null,
      // 총괄표 세 칸은 세부내역의 합이다 — 목록·통계가 계획서를 다시 계산하지 않고도
      // 총액을 훑어볼 수 있게 계산 결과를 그대로 적어 둔다
      gov: calc.gov, inkind: calc.inkind, cash: calc.cash,
      rows: input.rows, updated_at: new Date().toISOString(),
    };
    // mock DB 와 Supabase 가 함께 쓰는 방식 — upsert 대신 있으면 update, 없으면 insert
    const { row, missing } = await loadBudget(team.id);
    if (missing)
      return res.status(500).json({ error: 'team_budgets 테이블을 먼저 생성하세요. (supabase/schema-budget.sql)' });
    const q = row
      ? sb().from('team_budgets').update(patch).eq('team_id', team.id)
      : sb().from('team_budgets').insert({ team_id: team.id, ...patch });
    const { error } = await q;
    if (error) return res.status(500).json({ error: error.message });
    // 승인은 1회용이다 — 저장에 성공한 지금 소멸시킨다. 다시 고치려면 또 요청해야 한다.
    if (gate.approval) await consumeApproval(gate.approval.id);
    await logMemberChange(team, 'update', '사업비 계획서',
      `총사업비 ${budgetSheet.won(calc.total)}원`, 'budget');
    res.json({ ok: true, ...(await budgetPayload(team)) });
  });

  // ---- 팀: PDF 불러오기 결과 → 개발 로그 ----
  // 팀이 [PDF 불러오기]를 누를 때마다 화면이 결과 요약을 보낸다 (본문 글 · PDF 원본은 오지 않는다).
  // 사무국 [보안 로그 › 개발 로그] 에서 "어느 팀 PDF 가 어디서 안 읽혔나" 를 문의 전에 본다.
  // 기록 실패는 팀 화면에 알리지 않는다 (불러오기 자체와 상관없다).
  app.post('/api/t/:token/pdf-read-log', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const actor = `team:${team.id}`;
    // 한 팀이 10분에 30번 넘게 보내면 그만 받는다 (같은 파일을 계속 다시 고르는 경우 · 장난)
    const recent = await audit.count({ action: 'pdf_read_ok', actor, windowMin: 10 })
      + await audit.count({ action: 'pdf_read_warn', actor, windowMin: 10 })
      + await audit.count({ action: 'pdf_read_fail', actor, windowMin: 10 });
    if (recent >= 30) return res.json({ ok: true, skipped: true });
    const s = planDoc.cleanSummary(req.body);
    // where — 지금은 [사업계획서] 탭 하나. 다른 곳에서 PDF 를 읽게 되면 여기에 이름을 늘린다
    const id = await audit.log(req, actor, `pdf_read_${s.status}`, String(team.id), { ...s, where: 'plan-doc', team: team.name || '' });
    // 문제가 있던 불러오기면 화면이 이어서 원본 PDF 를 보낸다 (아래 /file)
    res.json({ ok: true, id, wantOriginal: !!id && s.status !== 'ok' });
  });

  // 문제가 있던 불러오기의 원본 PDF — 사무국이 원본을 보며 고치게 드라이브 [개발로그] 폴더에 둔다.
  // 결과를 보낸 그 팀 · 10분 안 · PDF 파일 · 4MB 이하만 받는다 (lib/devLog.js)
  app.post('/api/t/:token/pdf-read-log/:id/file',
    express.raw({ type: () => true, limit: devLog.MAX_BYTES }),
    async (req, res) => {
      if (!requireDb(res)) return;
      const { data: team } = await byToken(req.params.token);
      if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
      try {
        const r = await devLog.attachOriginal({ id: req.params.id, team, buffer: Buffer.isBuffer(req.body) ? req.body : null });
        if (r.error) return res.status(r.error === 'not_found' ? 404 : 400).json({ error: r.error });
        res.json({ ok: true });
      } catch (e) {
        res.status(500).json({ error: e.message });
      }
    });

  // ---- 팀: 사업계획서 ----
  // PDF 는 화면에서 읽는다. 여기로는 읽어낸(또는 팀이 고친) 글만 온다.
  app.get('/api/t/:token/plan-doc', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    res.json(await planDocPayload(team));
  });

  app.put('/api/t/:token/plan-doc', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { info, sections, budget } = planDoc.clean(req.body);
    const now = new Date().toISOString();
    // [별첨] 사업비는 sections 안에 같이 둔다 — 표에 칸을 더하지 않아도 되게
    const patch = { info, sections: budget ? { ...sections, _budget: budget } : sections, updated_at: now };
    // PDF 에서 불러온 내용을 저장할 때만 파일 이름이 온다 — 직접 고친 저장은 출처를 그대로 둔다
    const source = typeof req.body.source === 'string' ? req.body.source.trim().slice(0, 200) : '';
    if (source) Object.assign(patch, { source_name: source, imported_at: now });
    // [초기화] 후 저장 — 비운 문서에 예전 PDF 이름이 남지 않게
    else if (req.body.clearSource === true) Object.assign(patch, { source_name: '', imported_at: null });

    const cur = await loadPlanDoc(team.id);
    if (cur.missing)
      return res.status(500).json({ error: 'team_plan_docs 테이블을 먼저 생성하세요. (supabase/schema-plan-doc.sql)' });
    const pkg = await packageState(team);
    if (pkg.mode === 'review')
      return res.status(400).json({ error: '최종 제출한 변경 내용을 사무국이 검토 중이라 지금은 고칠 수 없습니다.' });
    const registering = needsRegister(pkg.mode, cur.row);
    if (pkg.mode === 'locked' && !registering)
      return res.status(403).json({
        error: '사업계획서가 확정되어 있습니다. 바꾸려면 [사업(협약)변경신청]을 먼저 시작해주세요.',
        needsChange: true,
      });
    // 최초 등록 중 — 공식본에 바로 적되 [등록 완료] 전까지는 확인 대기로 둔다.
    // 팀이 직접 PDF 를 다시 불러왔다면 글자 인식(OCR)으로 채운 내용이 아니다.
    if (registering) {
      patch.needs_confirm = true;
      if (source && cur.row && cur.row.auto_ocr) patch.auto_ocr = false;
    }
    // 변경신청 중이면 공식본은 그대로 두고 신청서의 초안에 저장한다
    if (pkg.mode === 'change') {
      const { error } = await sb().from('team_plan_changes').update({
        doc_draft: { info: patch.info, sections: patch.sections },
        updated_at: now,
      }).eq('id', pkg.cur.id);
      if (error)
        return res.status(500).json({ error: error.message + ' (supabase/schema-plan-package.sql 을 먼저 실행하세요)' });
      return res.json({ ok: true, ...(await planDocPayload(team)) });
    }
    const q = cur.row
      ? sb().from('team_plan_docs').update(patch).eq('team_id', team.id)
      : sb().from('team_plan_docs').insert({ team_id: team.id, ...patch });
    const { error } = await q;
    if (error) return res.status(500).json({ error: error.message + (registering ? REGISTER_SQL : '') });
    res.json({ ok: true, ...(await planDocPayload(team)) });
  });

  // [등록 완료] — 최초 등록을 마치면 공식본이 되고, 그 뒤로는 변경신청으로만 고친다
  app.post('/api/t/:token/plan-doc/register', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const [loaded, pkg] = await Promise.all([loadPlanDoc(team.id), packageState(team)]);
    if (!needsRegister(pkg.mode, loaded.row))
      return res.status(400).json({ error: '지금은 등록할 사업계획서가 없습니다.' });
    if (!docFilled(loaded.row))
      return res.status(400).json({ error: '사업계획서를 채우고 [저장]한 뒤에 등록해주세요.' });
    const err = await registerPlanDoc(team.id, 'team');
    if (err) return res.status(500).json({ error: err });
    res.json({ ok: true, ...(await planDocPayload(team)) });
  });

  // ---- 팀: 사업계획 변경신청 ----
  app.get('/api/t/:token/plan-change', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    res.json(await planPayload(team));
  });

  // 지금 손댈 수 있는 신청서를 찾는다. 없으면(첫 신청·직전 건이 끝난 뒤) 새로 만든다.
  // 검토 중이거나 승인된 건은 손대지 않는다 — 그건 이미 사무국에 넘어간 문서다.
  async function openPlanRow(team, { create }) {
    const { rows, missing } = await listPlanChanges(team.id);
    if (missing) return { error: 'team_plan_changes 테이블을 먼저 생성하세요. (supabase/schema-plan-change.sql)' };
    const cur = rows[0] || null;
    if (cur && planSheet.editable(cur.status)) return { row: cur };
    if (cur && cur.status === 'submitted')
      return { error: '제출한 신청서는 사무국 검토 중이라 고칠 수 없습니다.' };
    // 승인이 끝난 건은 기록이다. 여기서 새 신청서를 슬쩍 만들면 팀은 앞 건을
    // 고치고 있다고 여기게 된다 — 새로 시작하는 것은 팀이 직접 눌러야 한다.
    if (cur && cur.status === 'approved')
      return { error: '승인이 끝난 신청서입니다. [새 변경신청 작성] 을 눌러 새 신청서를 시작해주세요.' };
    if (!cur && !create)
      return { error: '작성 중인 신청서가 없습니다. [새 변경신청 작성] 을 눌러 시작해주세요.' };
    const blank = planSheet.blank();
    const { data, error } = await sb().from('team_plan_changes').insert({
      team_id: team.id, team_name: team.name || '', status: 'draft',
      org: blank.org, pact: blank.pact, items: blank.items,
      applicant: '', applied_on: null,
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    }).select().single();
    if (error) return { error: error.message };
    return { row: data };
  }

  // 임시저장 — 아직 사무국에 가지 않는다. 검증은 [제출] 에서만 건다.
  app.put('/api/t/:token/plan-change', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { row, error } = await openPlanRow(team, { create: true });
    if (error) return res.status(400).json({ error });

    const input = keepOfficial(planSheet.trim(req.body), row, req.body);
    const { error: e2 } = await sb().from('team_plan_changes').update({
      org: input.org, pact: input.pact, items: planSheet.packItems(input),
      applicant: input.applicant,
      // 신청일은 팀이 적는다(이메일 등으로 먼저 승인받은 팀이 있어 실제 날짜를 쓴다) — 비어 있으면 오늘
      applied_on: input.appliedOn || todayKST(),
      updated_at: new Date().toISOString(),
    }).eq('id', row.id);
    if (e2) return res.status(500).json({ error: e2.message });
    res.json({ ok: true, ...(await planPayload(team)) });
  });

  // 제출 — 여기서부터 사무국 문서다. 팀은 결과가 나올 때까지 못 고친다.
  app.post('/api/t/:token/plan-change/submit', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { row, error } = await openPlanRow(team, { create: true });
    if (error) return res.status(400).json({ error });

    // 화면이 보낸 내용을 그대로 저장하고 같은 값으로 검사한다 —
    // 저장과 제출이 두 번 왕복하는 사이에 내용이 어긋나지 않게 한 번에 처리한다.
    // [최종 제출]을 사업계획서·편성내역 탭에서 누르면 신청서 칸이 화면에 없다 — 저장된 신청서로 낸다
    const input = req.body && req.body.useSaved
      ? planSheet.trim(planOut(row))
      : keepOfficial(planSheet.trim(req.body), row, req.body);
    const bad = planSheet.submitError(input);
    if (bad) return res.status(400).json({ error: bad });
    // 변경신청은 세 문서(변경신청서 · 사업계획서 · 편성내역)를 모두 고쳐야 낼 수 있다 (2026-12 사무국 요청).
    // 하나라도 손대지 않으면 그 문서가 최신 변경을 놓친 채 확정되므로 여기서 막는다 — 초안이 없으면 안 고친 것이다.
    // (사업계획서 · 편성내역 탭에서 [저장]을 눌러야 doc_draft · budget_draft 가 생긴다. 신청서 탭 제출도 같은 기준으로 본다.)
    if (!row.doc_draft)
      return res.status(400).json({ error: '사업계획서를 고치고 [저장]한 뒤 최종 제출해주세요.', need: 'doc' });
    if (!row.budget_draft)
      return res.status(400).json({ error: '사업비 편성내역을 고치고 [저장]한 뒤 최종 제출해주세요.', need: 'budget' });
    // 함께 내는 편성내역(초안)이 한도 점검 10줄 중 하나라도 벗어나면(초과 · 미달) 제출하지 않는다 — 승인되면 그게 공식본이 된다.
    // 단, 사업운영위원회 등에서 한도 초과를 승인받아 사무국이 '한도 초과 승인'을 켜 둔 팀(limit_exempt)은
    // 팀이 확인 체크(limitAck)를 하고 내면 통과시키고, 그 신청에 limit_override 표시를 남긴다.
    let override = false;
    if (row.budget_draft) {
      const limit = budgetSheet.submitError(budgetSheet.compute(budgetSheet.normalize(row.budget_draft)));
      const exempt = !!team.limit_exempt;
      if (limit && !(exempt && req.body && req.body.limitAck === true))
        return res.status(400).json({ error: limit, limit: true, exempt });
      override = !!limit;
    }

    // 저장한 사업계획서·편성내역이 확정본과 똑같으면 — 팀이 "바꿀 게 없다"고 판단한 경우일 수 있다 (#89, 2026-12 팀장 요청).
    // 그대로 내는 것도 허용하되, 이번에 내는 자료가 최종 회계검토 기준이 됨을 확인(sameAck)받은 뒤에만 통과시킨다.
    if (!(req.body && req.body.sameAck === true)) {
      const [docOff, budOff] = await Promise.all([loadPlanDoc(team.id), loadBudget(team.id)]);
      const same = [];
      if (sameDocAsOfficial(row.doc_draft, docOff.row)) same.push('사업계획서');
      if (sameBudgetAsOfficial(row.budget_draft, budOff.row)) same.push('사업비 편성내역');
      if (same.length)
        return res.status(400).json({
          error: `저장한 ${same.join(' · ')}이(가) 기존 내용과 동일합니다. 최종 회계검토는 이번에 제출하는 자료를 기준으로 진행됩니다.`,
          sameAsOfficial: true, sameDocs: same,
        });
    }

    const now = new Date().toISOString();
    const { error: e2 } = await sb().from('team_plan_changes').update({
      org: input.org, pact: input.pact, items: planSheet.packItems(input),
      applicant: input.applicant, applied_on: input.appliedOn || todayKST(),
      status: 'submitted', submitted_at: now, updated_at: now,
      // limit_override 칸은 한도 초과 승인 팀에게만 쓴다 — 그 SQL 을 안 돌린 DB 에서 제출이 깨지지 않게
      ...(team.limit_exempt ? { limit_override: override } : {}),
      // 다시 제출하는 건이면 지난 결정을 지운다 — 옛 보완 사유가 남아 있으면
      // 팀도 사무국도 어느 쪽이 지금 얘기인지 알 수 없다
      decided_by: null, decided_at: null, decision_note: '', team_seen_at: null,
    }).eq('id', row.id);
    if (e2) return res.status(500).json({ error: e2.message });

    // 사무국이 알아차릴 두 가지 — [팀 관리] 탭 빨간불 + 메일
    const picked = planSheet.chosen(input).map((p) => p.name).join(' · ');
    await logMemberChange(team, 'update', '사업(협약)변경신청',
      picked || '변경 신청', 'plan');
    notifyPlanSubmitted(team, input, picked);
    res.json({ ok: true, ...(await planPayload(team)) });
  });

  // 공식 양식 저장 — 공문과 같은 구성(신청 구분 · 신청사항 · 변경 전 · 후 · 사유)
  //   작성 중 · 보완 요청 : 기관 정보 · 협약 현황 · 신청인까지 함께 저장
  //   승인된 건          : 공식 양식 칸만 옮겨 적는다 (기존 양식으로 승인받은 팀이 공문을 만들기 전에)
  app.put('/api/t/:token/plan-change/official', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const body = req.body || {};
    const { rows, missing } = await listPlanChanges(team.id);
    if (missing) return res.status(400).json({ error: 'team_plan_changes 테이블을 먼저 생성하세요. (supabase/schema-plan-change.sql)' });
    const cur = rows[0] || null;
    const now = new Date().toISOString();
    if (cur && cur.status === 'approved') {
      const mv = await officialMoveState(cur);
      if (!mv.open) return res.status(400).json({ error: mv.reason });
      const prev = planOut(cur);
      const input = planSheet.normalize({ ...prev, official: body.official });
      const { error } = await sb().from('team_plan_changes')
        .update({ items: planSheet.packItems(input), updated_at: now })
        .eq('id', cur.id).eq('status', 'approved');
      if (error) return res.status(500).json({ error: error.message });
      return res.json({ ok: true, ...(await planPayload(team)) });
    }
    const { row, error } = await openPlanRow(team, { create: true });
    if (error) return res.status(400).json({ error });
    const input = planSheet.trim(body);
    // 기존 양식 칸은 그대로 둔다 (옮겨 적는 동안 참고할 수 있게)
    const legacy = planSheet.normalize({ items: row.items }).items;
    const { error: e2 } = await sb().from('team_plan_changes').update({
      org: input.org, pact: input.pact, items: { ...legacy, _official: input.official },
      applicant: input.applicant, applied_on: input.appliedOn || todayKST(), updated_at: now,
    }).eq('id', row.id).in('status', ['draft', 'needs_fix']);
    if (e2) return res.status(500).json({ error: e2.message });
    res.json({ ok: true, ...(await planPayload(team)) });
  });

  // 승인·보완요청 결과를 팀이 확인했다 → 빨간 점을 끈다
  app.post('/api/t/:token/plan-change/seen', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { rows } = await listPlanChanges(team.id);
    const cur = rows[0];
    if (cur && cur.decided_at && !cur.team_seen_at)
      await sb().from('team_plan_changes')
        .update({ team_seen_at: new Date().toISOString() }).eq('id', cur.id);
    res.json({ ok: true });
  });

  // 승인이 끝난 뒤 또 바꿀 일이 생겼을 때 — 새 신청서를 시작한다.
  // 앞 건은 이력으로 남는다(덮어쓰지 않는다 — 무엇을 언제 승인받았는지가 기록이다).
  app.post('/api/t/:token/plan-change/new', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await byToken(req.params.token);
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { rows, missing } = await listPlanChanges(team.id);
    if (missing)
      return res.status(400).json({ error: 'team_plan_changes 테이블을 먼저 생성하세요. (supabase/schema-plan-change.sql)' });
    const cur = rows[0];
    if (cur && cur.status !== 'approved')
      return res.status(400).json({ error: '진행 중인 신청서가 있습니다. 그 건을 끝낸 뒤에 새로 만들 수 있습니다.' });

    // 직전 승인건의 기관·협약 정보는 그대로 가져온다 — 매번 다시 적게 하지 않는다
    const prev = planSheet.normalize(cur ? {
      org: cur.org, pact: cur.pact, applicant: cur.applicant,
    } : {});
    const blank = planSheet.blank();
    const { error } = await sb().from('team_plan_changes').insert({
      team_id: team.id, team_name: team.name || '', status: 'draft',
      org: prev.org, pact: prev.pact, items: blank.items,
      applicant: prev.applicant, applied_on: todayKST(),
      created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
    });
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true, ...(await planPayload(team)) });
  });

  // 팀: 본인 파일 열람 (토큰 소유 검증)
  // 드라이브 링크로 보내지 않는다 — 팀은 운영사무국 드라이브 권한이 없어 "액세스 권한 필요" 만 본다.
  // 서버가 대신 읽어 바이트를 흘려보내면 팀은 자기가 낸 파일을 그대로 볼 수 있다.
  app.get('/api/t/:token/file/:id', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await sb()
      .from('teams').select('id').eq('link_token', req.params.token).single();
    if (!team) return res.status(404).end();
    const { data: rec } = await sb().from('submissions')
      .select('team_id, drive_file_id, drive_link, stored_name, original_name').eq('id', req.params.id).single();
    if (!rec || rec.team_id !== team.id) return res.status(403).end();
    const fileName = rec.stored_name || rec.original_name || null;
    if (rec.drive_file_id && rec.drive_file_id.startsWith('local:'))
      return drive.streamLocal(rec.drive_file_id, res, { fileName });
    if (await drive.streamDrive(rec.drive_file_id, res, { fileName })) return;
    // 이 응답은 미리보기 창(iframe) 안에 그대로 뜬다 — JSON 대신 읽을 수 있는 안내를 준다
    res.status(502).type('html').send(fileErrorPage(
      '파일을 불러오지 못했습니다.',
      '잠시 후 다시 시도해주세요. 계속 같은 화면이면 KTP운영사무국에 알려주세요.',
    ));
  });

  // 반복 서류 자동 불러오기 — 전에 낸 합본에서 자료 하나(법인계좌사본 등)의 쪽만 떼어 보낸다.
  // 예전에는 브라우저가 합본을 통째로 받아 직접 떼었는데, 합본이 4.5MB 를 넘으면 Vercel 함수
  // 응답 한도에 걸려 받지 못하고 조용히 실패했다(운영 제출본 29건 중 7건이 4.5MB 초과, 최대 40MB).
  // 여기서 떼어 보내면 응답은 그 자료의 몇 쪽뿐이다.
  app.get('/api/t/:token/file/:id/doc/:index', async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await sb()
      .from('teams').select('id').eq('link_token', req.params.token).single();
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
    const { data: rec } = await sb().from('submissions')
      .select('team_id, drive_file_id, data').eq('id', req.params.id).single();
    if (!rec || rec.team_id !== team.id) return res.status(403).json({ error: '권한이 없습니다.' });
    const layout = rec.data && Array.isArray(rec.data._docs) ? rec.data._docs : null;
    const index = Number(req.params.index);
    if (!layout || !Number.isInteger(index) || !layout[index])
      return res.status(404).json({ error: '이 제출본에는 자료별 쪽 기록이 없습니다.' });
    const buf = await drive.readBuffer(rec.drive_file_id);
    if (!buf) {
      console.warn(`[reuse] 제출본을 읽지 못했습니다 (submission ${req.params.id})`);
      return res.status(502).json({ error: '이전 제출본을 읽지 못했습니다.' });
    }
    try {
      const bytes = Buffer.from(await PdfMerge.extract(new Uint8Array(buf), layout, index));
      // 떼어 낸 쪽만으로도 4.5MB 를 넘는 경우가 있다(고해상도 스캔 한 쪽이 7MB — 운영 T07).
      // 한도 아래 조각으로 나눠 보내고, 브라우저가 ?part=0,1,… 로 받아 이어 붙인다.
      const parts = Math.max(1, Math.ceil(bytes.length / REUSE_PART_BYTES));
      const part = Number(req.query.part || 0);
      if (!Number.isInteger(part) || part < 0 || part >= parts)
        return res.status(416).json({ error: '조각 번호가 올바르지 않습니다.' });
      res.setHeader('Content-Type', parts > 1 ? 'application/octet-stream' : 'application/pdf');
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('X-Parts', String(parts));
      res.setHeader('X-Total-Size', String(bytes.length));
      res.end(bytes.subarray(part * REUSE_PART_BYTES, (part + 1) * REUSE_PART_BYTES));
    } catch (e) {
      console.warn(`[reuse] 자료를 떼지 못했습니다 (submission ${req.params.id} #${index}): ${e.message}`);
      res.status(422).json({ error: e.code === 'PDF_LAYOUT' ? e.message : '이전 제출본에서 자료를 떼지 못했습니다.' });
    }
  });

  // 큰 파일 업로드용 토큰 발급.
  // 브라우저가 Vercel Blob 으로 직접 올릴 수 있게 짧은 수명의 토큰을 준다.
  // (Vercel Functions 의 4.5MB 본문 제한을 우회하기 위한 경유 — lib/blobStage.js 참고)
  app.post('/api/t/:token/upload-token', async (req, res) => {
    if (!requireDb(res)) return;
    if (!blobStage.enabled())
      return res.status(503).json({ error: '파일 업로드가 설정되지 않았습니다(BLOB_READ_WRITE_TOKEN).' });
    const { data: team } = await sb()
      .from('teams').select('id').eq('link_token', req.params.token).single();
    if (!team) return res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });

    try {
      const { handleUpload } = require('@vercel/blob/client');
      const body = await handleUpload({
        body: req.body,
        request: req,
        token: process.env.BLOB_READ_WRITE_TOKEN,
        onBeforeGenerateToken: async (pathname) => {
          // 다른 팀 폴더에 쓰지 못하게 경로를 검증한다
          if (!String(pathname || '').startsWith(`${blobStage.PREFIX}${team.id}/`))
            throw new Error('허용되지 않은 업로드 경로입니다.');
          return {
            access: 'private',
            allowedContentTypes: ['application/pdf'],
            maximumSizeInBytes: MAX_UPLOAD_MB * 1024 * 1024,
            addRandomSuffix: false,
            tokenPayload: JSON.stringify({ teamId: team.id }),
          };
        },
        // 업로드 완료 웹훅(onUploadCompleted)은 일부러 넘기지 않는다.
        //  · 넘기면 SDK 가 공개 callbackUrl 을 요구하는데 로컬에서는 존재하지 않아 토큰 발급이 실패한다
        //  · 이관은 브라우저가 제출할 때 우리가 직접 하므로 웹훅이 필요 없다
      });
      res.json(body);
    } catch (e) {
      res.status(400).json({ error: e.message });
    }
  });

  // 자료실 — 사무국이 올린 서식 목록과 내려받기 (팀은 읽기 전용)
  libraryRoutes.mountTeam(app, { requireDb });
  letterRoutes.mountTeam(app, { requireDb, byToken, listPlanChanges, editMode, logMemberChange });

  // 질의응답(Q&A) — 목록/상세/글쓰기/댓글/투표
  // 꺼져 있으면 라우트를 아예 달지 않는다 (테이블이 없는 상태에서 DB 오류가 새어나가지 않게)
  if (QNA_ENABLED) qnaRoutes.mountTeam(app, { requireDb });
}

// ==================== 정기 정리 (Vercel Cron) ====================
// Blob 임시 파일은 제출이 끝까지 성공했을 때만 지워진다.
// 업로드 중 탭을 닫거나 검증에서 막히면 찌꺼기가 남고, 지금까지 손으로만 치웠다.
// 하루 한 번 스스로 걷어내게 한다.
//
// Vercel 이 호출할 때 Authorization: Bearer $CRON_SECRET 를 붙여 보낸다.
// CRON_SECRET 을 설정하지 않으면 아무나 부를 수 있으므로 그때는 거부한다.
app.get('/api/cron/clean-blob', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret) return res.status(503).json({ error: 'CRON_SECRET 미설정' });
  if (req.get('authorization') !== `Bearer ${secret}`) return res.status(401).end();
  // 같은 하루 한 번 정리에 — 개발 로그 원본 중 30일 지난 것도 드라이브 휴지통으로 (Vercel 크론 개수를 늘리지 않게 여기에 얹었다)
  try {
    const n = await devLog.expireOriginals();
    if (n) console.log(`[cron] 개발 로그 원본 ${n}개 휴지통으로`);
  } catch (e) {
    console.error('[cron] 개발 로그 원본 정리 실패:', e.message);
  }
  if (!blobStage.enabled()) return res.json({ ok: true, skipped: 'blob 미설정' });
  try {
    const hours = Number(req.query.hours) || 24;
    const r = await blobStage.cleanupStale({ hours, apply: true });
    console.log(`[cron] blob 정리 — 전체 ${r.total}개 중 ${r.deleted}개 삭제 (${Math.round(r.bytes / 1024 / 1024)}MB), 실패 ${r.failed}`);
    res.json({ ok: true, total: r.total, deleted: r.deleted, failedCount: r.failed, freedMB: Math.round(r.bytes / 1024 / 1024) });
  } catch (e) {
    console.error('[cron] blob 정리 실패:', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ==================== 관리자 앱 ====================
if (wantAdmin) {
  app.post('/api/admin/login', async (req, res) => {
    if (!requireDb(res)) return;
    const email = (req.body.email || '').trim().toLowerCase();
    // 브루트포스 방어: 최근 15분 내 실패가 이메일 5회 또는 같은 IP 15회 이상이면 차단
    const [byEmail, byIp] = await Promise.all([
      email ? audit.recentFails({ email, windowMin: 15 }) : 0,
      audit.recentFails({ ip: audit.ipOf(req), windowMin: 15 }),
    ]);
    const ip = audit.ipOf(req);
    if (byEmail >= 5 || byIp >= 15) {
      // 최근 10분 내 첫 차단일 때만 알림(스팸 방지)
      const priorBlocks = await audit.count({ action: 'login_blocked', ip, windowMin: 10 });
      await audit.log(req, email, 'login_blocked');
      if (priorBlocks === 0)
        await mailer.send('무차별 로그인 시도 차단', `로그인 시도가 반복 실패하여 차단했습니다.\n시도 이메일: ${email || '(빈값)'}\nIP: ${ip || '알 수 없음'}\n\n본인 활동이 아니라면 즉시 비밀번호를 변경하세요.`).catch(() => {});
      return res.status(429).json({ error: '로그인 시도가 너무 많습니다. 15분 후 다시 시도해주세요.' });
    }
    const r = await adminAuth.login(email, req.body.password);
    if (!r.ok) {
      await audit.log(req, email, 'login_fail');
      return res.status(401).json({ error: r.error });
    }
    // 처음 보는 IP에서의 로그인 성공이면 알림(계정 탈취 조기 감지)
    const priorFromIp = await audit.count({ action: 'login_success', ip });
    adminAuth.setCookie(res, r.email);
    await audit.log(req, r.email, 'login_success');
    if (priorFromIp === 0)
      await mailer.send('새 기기/위치에서 관리자 로그인', `처음 보는 IP에서 관리자 로그인이 성공했습니다.\n계정: ${r.email}\nIP: ${ip || '알 수 없음'}\n\n본인이 아니라면 '보안 로그 → 모든 기기에서 로그아웃' 후 비밀번호를 변경하세요.`).catch(() => {});
    res.json({ ok: true, email: r.email });
  });
  app.post('/api/admin/logout', (req, res) => { adminAuth.clearCookie(res); res.json({ ok: true }); });
  app.get('/api/admin/me', (req, res) => {
    const a = adminAuth.currentAdmin(req);
    res.json({ admin: a ? { email: a.email } : null, qnaEnabled: QNA_ENABLED });
  });

  // 세션 에폭(전체 강제 로그아웃 기준) — 20초 캐시
  let _epoch = { at: 0, val: 0 };
  async function securityEpoch() {
    const now = Date.now();
    if (now - _epoch.at < 20000) return _epoch.val;
    try {
      const { data } = await sb().from('security_settings').select('sessions_valid_after').eq('id', 1).single();
      _epoch = { at: now, val: data && data.sessions_valid_after ? new Date(data.sessions_valid_after).getTime() : 0 };
    } catch { _epoch = { at: now, val: 0 }; } // 테이블 없으면 검사 생략
    return _epoch.val;
  }
  function bumpEpoch(ts) { _epoch = { at: Date.now(), val: ts }; }

  // 이하 관리자 인증 필요 (쿠키 검증 + 세션 에폭 검증)
  function guard(req, res, next) {
    adminAuth.requireAdmin(req, res, async () => {
      const iatMs = req.admin && req.admin.iat ? req.admin.iat * 1000 : null;
      if (iatMs) {
        const epoch = await securityEpoch();
        if (epoch && iatMs < epoch)
          return res.status(401).json({ error: '보안 조치로 세션이 종료되었습니다. 다시 로그인해주세요.' });
      }
      next();
    });
  }

  function teamOut(t, base) {
    return {
      id: t.id, name: t.name, country: t.country, year: t.year || null,
      link_token: t.link_token, submitUrl: `${base}/t/${t.link_token}`,
      rosterLocked: !!t.roster_locked, rosterLockedAt: t.roster_locked_at || null,
      budgetLocked: !!t.budget_locked, budgetLockedAt: t.budget_locked_at || null,
      limitExempt: !!t.limit_exempt, limitExemptAt: t.limit_exempt_at || null,
    };
  }

  // 팀 목록 (연도 필터 + 연도 목록)
  app.get('/api/admin/teams', guard, async (req, res) => {
    if (!requireDb(res)) return;
    await ensureTeamTokens();
    const { data: all, error } = await sb().from('teams').select('*').order('id');
    if (error) return res.status(500).json({ error: error.message });
    const base = teamBaseUrl(req);
    const years = [...new Set((all || []).map((t) => t.year).filter(Boolean))].sort((a, b) => b - a);
    let teams = all || [];
    if (req.query.year) teams = teams.filter((t) => String(t.year) === String(req.query.year));
    // 팀별 인원수 — 한 번에 받아 세어야 팀 수만큼 왕복하지 않는다
    const { data: mems } = await sb().from('team_members').select('team_id');
    const count = {};
    for (const m of mems || []) count[m.team_id] = (count[m.team_id] || 0) + 1;
    res.json({
      teams: teams.map((t) => ({ ...teamOut(t, base), memberCount: count[t.id] || 0 })),
      years,
    });
  });

  // 팀 추가 (id 자동 생성)
  app.post('/api/admin/teams', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { name, country, year } = req.body;
    if (!name || !name.trim()) return res.status(400).json({ error: '팀명을 입력하세요.' });
    const { data: all } = await sb().from('teams').select('id');
    const maxNum = (all || []).reduce((m, t) => {
      const n = parseInt(String(t.id).replace(/\D/g, ''), 10);
      return Number.isFinite(n) && n > m ? n : m;
    }, 0);
    const id = 'T' + String(maxNum + 1).padStart(2, '0');
    const row = {
      id, name: name.trim(), country: country || '',
      year: year ? Number(year) : new Date().getFullYear(), link_token: newToken(),
    };
    const { error } = await sb().from('teams').insert(row);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true, team: teamOut(row, teamBaseUrl(req)) });
  });

  // 팀 수정
  app.patch('/api/admin/teams/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const patch = {};
    if (req.body.name != null) patch.name = String(req.body.name).trim();
    if (req.body.country != null) patch.country = req.body.country;
    if (req.body.year != null) patch.year = Number(req.body.year);
    const { error } = await sb().from('teams').update(patch).eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true });
  });

  // 팀 삭제 (제출/파일도 정리)
  app.delete('/api/admin/teams/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: subs } = await sb().from('submissions').select('drive_file_id').eq('team_id', req.params.id);
    for (const s of subs || []) await drive.remove(s.drive_file_id);
    const { error } = await sb().from('teams').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, req.admin && req.admin.email, 'delete_team', req.params.id, { files: (subs || []).length });
    res.json({ ok: true });
  });

  app.post('/api/admin/teams/:id/regenerate-link', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const token = newToken();
    const { error } = await sb().from('teams').update({ link_token: token }).eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, req.admin && req.admin.email, 'regenerate_link', req.params.id);
    res.json({ ok: true, link_token: token, submitUrl: `${teamBaseUrl(req)}/t/${token}` });
  });

  // 팀 정보 보기 — 팀이 마이페이지에서 적은 팀원 명단 (관리자는 읽기만)
  app.get('/api/admin/teams/:id/members', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await sb().from('teams').select('*').eq('id', req.params.id).single();
    if (!team) return res.status(404).json({ error: '팀을 찾을 수 없습니다.' });
    const { members, missing } = await listMembers(team.id);
    const { requests } = await listRequests(team.id);
    res.json({ team: teamOut(team, teamBaseUrl(req)), members, requests, ready: !missing });
  });

  // 사업비 계획서 보기 — 팀이 마이페이지에서 적은 표 (관리자는 읽기만)
  app.get('/api/admin/teams/:id/budget', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await sb().from('teams').select('*').eq('id', req.params.id).single();
    if (!team) return res.status(404).json({ error: '팀을 찾을 수 없습니다.' });
    const { row, missing } = await loadBudget(team.id);
    const { requests } = await listRequests(team.id);
    res.json({
      team: teamOut(team, teamBaseUrl(req)), ...budgetOut(row), ready: !missing,
      // 계획서 탭에서 바로 승인·반려할 수 있게 그 몫만 함께 보낸다
      requests: requests.filter((r) => r.kind === 'budget'),
    });
  });

  app.get('/api/admin/teams/:id/budget.xlsx', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await sb().from('teams').select('*').eq('id', req.params.id).single();
    if (!team) return res.status(404).json({ error: '팀을 찾을 수 없습니다.' });
    const { row } = await loadBudget(team.id);
    try {
      await sendBudgetXlsx(res, team, row);
    } catch (e) {
      res.status(500).json({ error: '엑셀 파일을 만들지 못했습니다. ' + e.message });
    }
  });

  // 사업비 사용내역서 — 팀 계획서(편성액) + 실 사용액을 적는 빈 양식. 사무국 전용이다.
  app.get('/api/admin/teams/:id/usage.xlsx', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await sb().from('teams').select('*').eq('id', req.params.id).single();
    if (!team) return res.status(404).json({ error: '팀을 찾을 수 없습니다.' });
    const { row } = await loadBudget(team.id);
    try {
      const buf = usageXlsx.build(team, budgetInput(row));
      res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.set('Content-Disposition',
        `attachment; filename="usage.xlsx"; filename*=UTF-8''${encodeURIComponent(usageXlsx.fileName(team))}`);
      res.send(buf);
    } catch (e) {
      res.status(500).json({ error: '엑셀 파일을 만들지 못했습니다. ' + e.message });
    }
  });

  // 명단 확정(잠금) 토글 — 잠근 뒤부터 팀은 승인을 받아야 명단을 고칠 수 있다
  app.patch('/api/admin/teams/:id/roster-lock', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const locked = !!req.body.locked;
    const { error } = await sb().from('teams')
      .update({ roster_locked: locked, roster_locked_at: locked ? new Date().toISOString() : null })
      .eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, req.admin && req.admin.email, locked ? 'lock_roster' : 'unlock_roster', req.params.id);
    res.json({ ok: true, rosterLocked: locked });
  });

  // 사업비 계획서 확정(잠금) 토글 — 명단 잠금과 따로 논다
  app.patch('/api/admin/teams/:id/budget-lock', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const locked = !!req.body.locked;
    const { error } = await sb().from('teams')
      .update({ budget_locked: locked, budget_locked_at: locked ? new Date().toISOString() : null })
      .eq('id', req.params.id);
    if (error)
      return res.status(500).json({
        error: error.message + ' (supabase/schema-budget-lock.sql 을 먼저 적용하세요)',
      });
    await audit.log(req, req.admin && req.admin.email, locked ? 'lock_budget' : 'unlock_budget', req.params.id);
    res.json({ ok: true, budgetLocked: locked });
  });

  // 편성 한도 초과 승인 토글 — 켜진 팀은 한도를 넘겨도 확인 체크 후 최종 제출할 수 있다
  app.patch('/api/admin/teams/:id/limit-exempt', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const on = !!req.body.exempt;
    const { error } = await sb().from('teams')
      .update({ limit_exempt: on, limit_exempt_at: on ? new Date().toISOString() : null })
      .eq('id', req.params.id);
    if (error)
      return res.status(500).json({
        error: error.message + ' (supabase/schema-limit-exempt.sql 을 먼저 적용하세요)',
      });
    await audit.log(req, req.admin && req.admin.email, on ? 'limit_exempt_on' : 'limit_exempt_off', req.params.id);
    res.json({ ok: true, limitExempt: on });
  });

  // ---- 팀원 변경 권한 요청: 승인 · 반려 ----
  app.get('/api/admin/member-requests', guard, async (req, res) => {
    if (!requireDb(res)) return;
    // 기본은 대기 중인 것만. ?all=1 이면 최근 처리 내역까지 함께 본다.
    const wanted = req.query.all ? ['pending', 'approved', 'rejected', 'used', 'canceled'] : ['pending'];
    const { data, error } = await sb().from('team_member_requests').select('*')
      .in('status', wanted).order('created_at', { ascending: false });
    if (error) return res.json({ requests: [], count: 0 });  // 마이그레이션 전이면 조용히 없음
    const rows = (data || []).slice(0, 200).map(reqOut);
    res.json({ requests: rows, count: rows.filter((r) => r.status === 'pending').length });
  });

  app.post('/api/admin/member-requests/:id/decide', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const approve = !!req.body.approve;
    const note = String(req.body.note || '').slice(0, 500).trim();
    if (!approve && !note)
      return res.status(400).json({ error: '반려할 때는 팀이 볼 수 있도록 사유를 적어주세요.' });
    const { data: cur } = await sb().from('team_member_requests').select('*').eq('id', req.params.id).single();
    if (!cur) return res.status(404).json({ error: '요청을 찾을 수 없습니다.' });
    if (cur.status !== 'pending') return res.status(400).json({ error: '이미 처리된 요청입니다.' });
    const now = new Date();
    const { error } = await sb().from('team_member_requests').update({
      status: approve ? 'approved' : 'rejected',
      decided_by: (req.admin && req.admin.email) || 'admin',
      decided_at: now.toISOString(), decision_note: note,
      // 승인해두고 안 쓰면 자동으로 만료된다 — 열어둔 권한이 무한정 남지 않게
      expires_at: approve ? new Date(now.getTime() + REQ_TTL_DAYS * 864e5).toISOString() : null,
    }).eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, req.admin && req.admin.email,
      approve ? 'approve_member_request' : 'reject_member_request', cur.team_id,
      { kind: cur.kind, member: cur.member_name });
    res.json({ ok: true });
  });

  // ---- 사무국: 사업계획 변경신청 검토 ----
  // 검토를 기다리는 건(제출됨) 목록. [팀 관리] 탭 빨간불과 상단 검토 카드가 이걸 쓴다.
  app.get('/api/admin/plan-changes', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const wanted = req.query.all ? ['submitted', 'approved', 'needs_fix'] : ['submitted'];
    const { data, error } = await sb().from('team_plan_changes').select('*')
      .in('status', wanted).order('submitted_at', { ascending: false });
    if (error) return res.json({ changes: [], count: 0 }); // 마이그레이션 전이면 조용히 없음
    // 어떤 문서를 고쳤는지도 함께 — 사업비 기록 표가 문서 칩을 그린다
    const rows = (data || []).slice(0, 100).map((c) => ({
      ...planOut(c), docChanged: !!c.doc_draft, budgetChanged: !!c.budget_draft,
    }));
    res.json({ changes: rows, count: rows.filter((r) => r.status === 'submitted').length });
  });

  // ---- 사무국: 사업비 관리 ----
  // 팀마다 한 줄 — 공식본(확정 여부 · 총사업비 · 계획서 저장일)과 지금 진행 중인 변경 묶음
  app.get('/api/admin/budget-overview', guard, async (req, res) => {
    if (!requireDb(res)) return;
    // limit_exempt(한도 초과 승인)는 나중에 생긴 칸 — 없으면 한 칸씩 빼고 다시 묻는다
    let teamsR = await sb().from('teams').select('id, name, year, budget_locked, budget_locked_at, limit_exempt').order('name');
    if (teamsR.error) teamsR = await sb().from('teams').select('id, name, year, budget_locked, budget_locked_at').order('name');
    if (teamsR.error) teamsR = await sb().from('teams').select('id, name, year').order('name');
    const [budgets, docsQ, changes] = await Promise.all([
      // rows 까지 읽는다 — 편성 한도 초과 승인 카드가 팀마다 지금 한도를 벗어났는지 보여준다
      sb().from('team_budgets').select('team_id, gov, inkind, cash, updated_at, leader, written_at, rows'),
      sb().from('team_plan_docs').select('team_id, updated_at, source_name, needs_confirm, auto_filled_at, registered_at, registered_by'),
      sb().from('team_plan_changes').select('*').order('created_at', { ascending: false }),
    ]);
    // 최초 등록 칸은 나중에 생겼다 — SQL 을 돌리기 전이면 예전 칸만 읽는다
    const docs = docsQ.error ? await sb().from('team_plan_docs').select('team_id, updated_at') : docsQ;
    const byTeam = (r) => new Map((r.error ? [] : r.data || []).map((x) => [String(x.team_id), x]));
    const B = byTeam(budgets), D = byTeam(docs);
    const latest = new Map();
    for (const c of (changes.error ? [] : changes.data || []))
      if (!latest.has(String(c.team_id))) latest.set(String(c.team_id), c);
    const teams = (teamsR.data || []).map((t) => {
      const b = B.get(String(t.id)), d = D.get(String(t.id)), c = latest.get(String(t.id)) || null;
      return {
        id: t.id, name: t.name, year: t.year, locked: !!t.budget_locked, lockedAt: t.budget_locked_at || null,
        limitExempt: !!t.limit_exempt,
        limitOver: limitOverOf(b, c),
        total: b ? (Number(b.gov) || 0) + (Number(b.inkind) || 0) + (Number(b.cash) || 0) : 0,
        budgetAt: b ? b.updated_at : null, docAt: d ? d.updated_at : null,
        // 최초 등록 — 사무국이 채웠거나 팀이 등록했을 때만 기록 표에 한 줄이 생긴다
        register: d && (d.auto_filled_at || d.registered_at || d.needs_confirm) ? {
          waiting: !!d.needs_confirm, autoFilledAt: d.auto_filled_at || null,
          registeredAt: d.registered_at || null, registeredBy: d.registered_by || '',
          sourceName: d.source_name || '',
        } : null,
        change: c ? {
          ...planOut(c), docChanged: !!c.doc_draft, budgetChanged: !!c.budget_draft,
        } : null,
      };
    });
    res.json({ teams });
  });

  // ---- 사무국: 제출된 수정사업계획서로 사업계획서 채우기 ----
  // 사업계획서가 비어 있는 팀마다(확정 전 팀 포함) 최신 수정사업계획서를 골라 준다.
  // PDF 는 사무국 브라우저가 팀 화면과 같은 plan-doc.js 로 읽고, 읽은 글만 아래 [채우기]로 보낸다.
  app.get('/api/admin/plan-doc/autofill', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const cat = await planFileCategory();
    const teamsQ = await sb().from('teams').select('id, name, year, budget_locked').order('name');
    const teamsR = teamsQ.error ? await sb().from('teams').select('id, name, year').order('name') : teamsQ;
    const [docs, changes, subs] = await Promise.all([
      sb().from('team_plan_docs').select('*'),
      sb().from('team_plan_changes').select('*').order('created_at', { ascending: false }),
      cat ? sb().from('submissions').select('*').eq('category_id', cat.id) : { data: [] },
    ]);
    const D = new Map((docs.error ? [] : docs.data || []).map((x) => [String(x.team_id), x]));
    const latest = new Map();
    for (const c of (changes.error ? [] : changes.data || []))
      if (!latest.has(String(c.team_id))) latest.set(String(c.team_id), c);
    const teams = (teamsR.data || []).map((t) => {
      const file = latestPlanFile((subs.data || []).filter((s) => String(s.team_id) === String(t.id)));
      const st = autofillState(t, latest.get(String(t.id)) || null, D.get(String(t.id)) || null, file);
      return {
        id: t.id, name: t.name, year: t.year, ...st,
        file: file ? { id: file.id, name: file.original_name || file.stored_name || '', at: file.submitted_at } : null,
      };
    });
    res.json({ category: cat ? { id: cat.id, label: cat.label } : null, teams });
  });

  // 자동 채우기용 PDF — 드라이브 링크로 보내면 브라우저가 못 읽으니(다른 사이트) 바이트를 그대로 흘려준다.
  // 수정사업계획서 항목의 파일만 연다. 누가 열었는지는 다른 파일 열람과 같이 감사 로그에 남긴다.
  app.get('/api/admin/plan-doc/autofill/file/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const cat = await planFileCategory();
    const { data: rec } = await sb().from('submissions')
      .select('category_id, drive_file_id, stored_name, original_name').eq('id', req.params.id).single();
    if (!rec) return res.status(404).json({ error: '파일을 찾을 수 없습니다.' });
    if (!cat || rec.category_id !== cat.id) return res.status(403).json({ error: '수정사업계획서 파일만 열 수 있습니다.' });
    await audit.log(req, req.admin && req.admin.email, 'view_file', req.params.id,
      { stored_name: rec.stored_name, purpose: 'plan_autofill' });
    const fileName = rec.stored_name || rec.original_name || null;
    if (rec.drive_file_id && rec.drive_file_id.startsWith('local:'))
      return drive.streamLocal(rec.drive_file_id, res, { fileName });
    if (await drive.streamDrive(rec.drive_file_id, res, { fileName })) return;
    res.status(502).json({ error: '드라이브에서 파일을 받지 못했습니다.' });
  });

  // 읽은 글로 채우기 — 팀이 [등록 완료]를 누를 때까지는 확인 대기로 둔다
  app.post('/api/admin/teams/:id/plan-doc/autofill', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const team = await teamWithLock(req.params.id);
    if (!team) return res.status(404).json({ error: '팀을 찾을 수 없습니다.' });
    const st = await autofillTeamState(team, await planFileCategory());
    // 창을 띄운 뒤 팀이 직접 저장했을 수도 있다 — 그 사이 생긴 내용은 덮지 않는다
    if (st.state !== 'ready') return res.status(409).json({ error: st.reason || '채울 수 없는 팀입니다.' });
    const { info, sections, budget } = planDoc.clean(req.body);
    if (planDoc.isEmpty({ info, sections }))
      return res.status(400).json({ error: 'PDF 에서 읽은 내용이 없습니다.' });
    const now = new Date().toISOString();
    const source = typeof req.body.source === 'string' ? req.body.source.trim().slice(0, 200) : '';
    const patch = {
      info, sections: budget ? { ...sections, _budget: budget } : sections,
      source_name: source || (st.file && st.file.original_name) || '', imported_at: now, updated_at: now,
      needs_confirm: true, auto_filled_at: now, auto_source_id: st.file ? String(st.file.id) : null,
    };
    // 글자 정보가 없는 파일을 글자 인식(OCR)으로 읽은 결과 — 팀 화면이 더 꼼꼼히 보라고 알린다
    // (칸이 없던 DB 에서 채우기가 깨지지 않게, OCR 일 때만 적는다)
    if (req.body.ocr === true) patch.auto_ocr = true;
    const { error } = st.row
      ? await sb().from('team_plan_docs').update(patch).eq('team_id', team.id)
      : await sb().from('team_plan_docs').insert({ team_id: team.id, ...patch });
    if (error) return res.status(500).json({ error: error.message + REGISTER_SQL });
    await audit.log(req, req.admin && req.admin.email, 'plan_autofill', String(team.id), { source: patch.source_name });
    res.json({ ok: true });
  });

  // 팀이 끝내 [등록 완료]를 누르지 않을 때 — 사무국이 대신 등록한다
  app.post('/api/admin/teams/:id/plan-doc/register', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const team = await teamWithLock(req.params.id);
    if (!team) return res.status(404).json({ error: '팀을 찾을 수 없습니다.' });
    const [loaded, pkg] = await Promise.all([loadPlanDoc(team.id), packageState(team)]);
    if (!needsRegister(pkg.mode, loaded.row) || !docFilled(loaded.row))
      return res.status(400).json({ error: '등록을 기다리는 사업계획서가 없습니다.' });
    const err = await registerPlanDoc(team.id, (req.admin && req.admin.email) || 'admin');
    if (err) return res.status(500).json({ error: err });
    await audit.log(req, req.admin && req.admin.email, 'plan_register', String(team.id));
    res.json({ ok: true });
  });

  // 변경 묶음 한 건 — 신청서 + 고친 사업계획서·편성내역(초안) + 비교용 공식본
  app.get('/api/admin/plan-changes/:id/package', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: cur } = await sb().from('team_plan_changes').select('*').eq('id', req.params.id).single();
    if (!cur) return res.status(404).json({ error: '신청서를 찾을 수 없습니다.' });
    const { data: team } = await sb().from('teams').select('id, name, country, year').eq('id', cur.team_id).single();
    const [doc, budget] = await Promise.all([loadPlanDoc(cur.team_id), loadBudget(cur.team_id)]);
    const done = cur.status === 'approved';
    res.json({
      team: team || { id: cur.team_id, name: cur.team_name },
      change: planOut(cur),
      // 승인 전이면 초안 vs 지금 공식본, 승인 뒤면 그때 반영된 것 vs 바꾸기 전
      doc: {
        changed: !!cur.doc_draft,
        draft: cur.doc_draft ? planDoc.clean(cur.doc_draft) : null,
        // 이번 변경에서 손대지 않은 문서는 언제나 지금 공식본을 보여준다
        official: done && cur.doc_draft ? (cur.doc_before ? planDoc.clean(cur.doc_before) : null) : planDoc.clean(doc.row || {}),
      },
      budget: {
        changed: !!cur.budget_draft,
        draft: cur.budget_draft ? budgetOut(draftBudgetRow(cur.budget_draft)) : null,
        official: done && cur.budget_draft ? (cur.budget_before ? budgetOut(draftBudgetRow(cur.budget_before)) : null) : budgetOut(budget.row),
      },
    });
  });

  // 한 팀의 공식본 — 사업비 기록 표에서 팀 이름 · 공식본 줄을 누르면 오른쪽 패널에 그린다.
  // 변경 중이어도 초안이 아니라 지금 공식본을 준다 (초안은 변경 줄의 묶음에서 본다).
  app.get('/api/admin/teams/:id/official', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const team = await teamWithLock(req.params.id);
    if (!team) return res.status(404).json({ error: '팀을 찾을 수 없습니다.' });
    const [doc, budget] = await Promise.all([loadPlanDoc(team.id), loadBudget(team.id)]);
    const row = doc.row;
    res.json({
      team: { id: team.id, name: team.name, year: team.year || null },
      locked: !!team.budget_locked,
      limitExempt: !!team.limit_exempt,
      doc: {
        ...planDocOut(doc),
        // 팀이 아직 [등록 완료]를 누르지 않았으면 공식본이 아니다 — 화면이 그렇게 알린다
        waiting: !!(row && row.needs_confirm),
      },
      // 조회가 안 됐으면(테이블 없음 · 조회 실패) 미작성으로 보이지 않게 ready 로 알린다
      budget: { ...budgetOut(budget.row), ready: !budget.missing },
    });
  });

  // 한 팀의 신청서 (팀 정보 보기 → 사업계획 변경신청 탭)
  app.get('/api/admin/teams/:id/plan-change', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: team } = await sb().from('teams')
      .select('id, name, country, year').eq('id', req.params.id).single();
    if (!team) return res.status(404).json({ error: '팀을 찾을 수 없습니다.' });
    res.json(await planPayload(team));
  });

  // 승인 / 보완요청. 보완요청은 사유가 있어야 한다 — 팀이 무엇을 고쳐야 할지 알아야 하니까.
  app.post('/api/admin/plan-changes/:id/decide', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const approve = !!req.body.approve;
    const note = String(req.body.note || '').slice(0, 1000).trim();
    if (!approve && note.length < 5)
      return res.status(400).json({ error: '보완을 요청할 때는 팀이 볼 수 있도록 사유를 5자 이상 적어주세요.' });
    const { data: cur } = await sb().from('team_plan_changes').select('*').eq('id', req.params.id).single();
    if (!cur) return res.status(404).json({ error: '신청서를 찾을 수 없습니다.' });
    if (cur.status !== 'submitted')
      return res.status(400).json({ error: '검토를 기다리는 신청서만 처리할 수 있습니다.' });
    const now = new Date().toISOString();
    // 최종 승인 — 묶음에 들어 있던 초안을 공식본으로 올리고, 바꾸기 전 공식본은 이력으로 남긴다
    let before = {};
    if (approve) {
      try { before = await applyPackage(cur, now); }
      catch (e) { return res.status(500).json({ error: '승인 내용을 반영하지 못했습니다. ' + e.message }); }
    }
    const { error } = await sb().from('team_plan_changes').update({
      ...before,
      status: approve ? 'approved' : 'needs_fix',
      decided_by: (req.admin && req.admin.email) || 'admin',
      decided_at: now, decision_note: note,
      // 팀이 아직 결과를 못 봤다 — 팀 화면에 빨간 점이 뜬다
      team_seen_at: null, updated_at: now,
    }).eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, req.admin && req.admin.email,
      approve ? 'approve_plan_change' : 'fix_plan_change', cur.team_id,
      { team: cur.team_name });
    // 팀에게도 결과를 메일로 알린다 (실패해도 결정은 이미 저장됐다)
    notifyPlanDecided(cur, approve, note).catch(() => {});
    res.json({ ok: true });
  });

  // 팀 명단 변경 알림 — 아직 확인하지 않은(seen_at 이 빈) 기록
  app.get('/api/admin/team-changes', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data, error } = await sb().from('team_member_events').select('*')
      .is('seen_at', null).order('created_at', { ascending: false });
    if (error) return res.json({ events: [], count: 0 }); // 마이그레이션 전이면 조용히 없음
    const events = (data || []).slice(0, 60).map((e) => ({
      id: e.id, teamId: e.team_id, teamName: e.team_name || e.team_id,
      action: e.action, kind: e.kind || 'member',
      memberName: e.member_name || '', detail: e.detail || '', at: e.created_at,
    }));
    res.json({ events, count: (data || []).length });
  });

  // 확인 처리 — [팀 관리] 를 열면 빨간불을 끈다
  app.post('/api/admin/team-changes/seen', guard, async (req, res) => {
    if (!requireDb(res)) return;
    await sb().from('team_member_events')
      .update({ seen_at: new Date().toISOString() }).is('seen_at', null);
    res.json({ ok: true });
  });

  app.get('/api/admin/submissions', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 20));
    // 연도(기수)로 거르기 — 증빙에는 연도가 없어 그 연도 팀의 id 로 거른다
    let yearTeamIds = null;
    if (req.query.year) {
      const { data: yt } = await sb().from('teams').select('id, year');
      yearTeamIds = (yt || []).filter((t) => String(t.year) === String(req.query.year)).map((t) => t.id);
      if (!yearTeamIds.length) return res.json({ submissions: [], total: 0, page, pageSize });
    }
    // 교체된(superseded) 건은 아카이브에서 제외. 페이지네이션+카운트라 쿼리 레벨 필터 필요.
    const buildQ = (hideSuperseded) => {
      let q = sb().from('submissions').select('*', { count: 'exact' }).order('submitted_at', { ascending: false });
      if (hideSuperseded) q = q.is('superseded_at', null);
      if (yearTeamIds) q = q.in('team_id', yearTeamIds);
      if (req.query.teamId) q = q.eq('team_id', req.query.teamId);
      if (req.query.categoryId) q = q.eq('category_id', req.query.categoryId);
      if (req.query.month) q = q.eq('month', req.query.month);
      if (req.query.status) q = q.eq('status', req.query.status);
      if (req.query.q) {
        const s = String(req.query.q).replace(/[*,()]/g, ' ').trim();
        if (s) q = q.or(`person_name.ilike.*${s}*,stored_name.ilike.*${s}*,original_name.ilike.*${s}*`);
      }
      return q.range((page - 1) * pageSize, page * pageSize - 1);
    };
    let { data, error, count } = await buildQ(true);
    // superseded_at 컬럼 미생성(마이그레이션 전)이면 필터 없이 재시도
    if (error && /superseded_at/.test(error.message || '')) ({ data, error, count } = await buildQ(false));
    if (error) return res.status(500).json({ error: error.message });

    // 드라이브에서 직접 지운 파일을 아카이브에 반영한다.
    // 기록(장부)은 지우지 않고 "파일 없음" 으로만 표시 — 실수로 폴더를 지웠을 때
    // 정산 이력까지 날아가지 않도록.
    let subs = data || [];
    try {
      const stat = await drive.statMany(subs.map((s2) => s2.drive_file_id));
      subs = subs.map((s2) => {
        const st = s2.drive_file_id ? stat.get(s2.drive_file_id) : null;
        return {
          ...s2,
          fileMissing: st ? st.ok === false : null,
          fileSize: st ? st.size : null,
        };
      });
    } catch (e) {
      console.warn('[archive] 파일 존재 확인 실패:', e.message);
    }
    res.json({ submissions: subs, total: count || 0, page, pageSize });
  });

  // 파일이 사라진 기록을 한 번에 정리 (관리자가 확인 후 실행)
  app.post('/api/admin/submissions/purge-missing', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const ids = Array.isArray(req.body.ids) ? req.body.ids.filter(Boolean) : [];
    if (!ids.length) return res.status(400).json({ error: '정리할 기록이 없습니다.' });

    const { data: rows } = await sb().from('submissions')
      .select('id, drive_file_id, stored_name').in('id', ids);
    // 실제로 드라이브에 없는 것만 지운다 (화면과 서버 판단이 어긋나 멀쩡한 기록이 지워지지 않도록)
    const stat = await drive.statMany((rows || []).map((r) => r.drive_file_id));
    const gone = (rows || []).filter((r) => {
      const st = r.drive_file_id && stat.get(r.drive_file_id);
      return st && st.ok === false;
    });
    if (!gone.length) return res.json({ ok: true, deleted: 0, note: '드라이브에 없는 기록이 없습니다.' });

    const { error } = await sb().from('submissions').delete().in('id', gone.map((r) => r.id));
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, req.admin && req.admin.email, 'purge_missing_submissions', `${gone.length}건`);
    res.json({ ok: true, deleted: gone.length, names: gone.map((r) => r.stored_name) });
  });

  // 정산용 CSV 내보내기 (연도·월·팀·항목·상태 필터)
  app.get('/api/admin/export.csv', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const [{ data: subsAll }, { data: teams }] = await Promise.all([
      sb().from('submissions').select('*').order('submitted_at', { ascending: false }),
      sb().from('teams').select('id, name, year'),
    ]);
    const tmap = Object.fromEntries((teams || []).map((t) => [t.id, t]));
    let rows = (subsAll || []).filter((s) => !s.superseded_at); // 교체된 건 제외
    if (req.query.year) rows = rows.filter((s) => tmap[s.team_id] && String(tmap[s.team_id].year) === String(req.query.year));
    if (req.query.teamId) rows = rows.filter((s) => s.team_id === req.query.teamId);
    if (req.query.categoryId) rows = rows.filter((s) => s.category_id === req.query.categoryId);
    if (req.query.month) rows = rows.filter((s) => s.month === req.query.month);
    if (req.query.status) rows = rows.filter((s) => s.status === req.query.status);

    const label = { airfare: '항공비', stay: '체류비', office: '오피스 비용', aitool: 'AI 툴 비용' };
    const st = { submitted: '제출됨', needs_fix: '보완필요', approved: '승인' };
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const head = ['연도', '팀', '항목', '대상자', '대상월', '금액', '상태', '파일명', '드라이브링크', '제출일시'];
    const lines = [head.map(esc).join(',')];
    rows.forEach((s) => {
      const t = tmap[s.team_id] || {};
      lines.push([
        t.year || '', t.name || s.team_id, label[s.category_id] || s.category_id,
        s.person_name || '', s.month || '', s.amount || '', st[s.status] || s.status,
        s.stored_name || s.original_name, s.drive_link || '',
        new Date(s.submitted_at).toLocaleString('ko-KR'),
      ].map(esc).join(','));
    });
    const csv = '﻿' + lines.join('\r\n'); // BOM (엑셀 한글)
    // 파일명: KTP 국내유입지원금 YYMMDD HH:MM.csv (다운로드 시점 · 한국시간)
    const fname = `KTP 국내유입지원금 ${kstStamp()}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`);
    await audit.log(req, req.admin && req.admin.email, 'export_csv', null, { rows: lines.length - 1 });
    res.send(csv);
  });

  app.patch('/api/admin/submissions/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    if (!['submitted', 'needs_fix', 'approved'].includes(req.body.status))
      return res.status(400).json({ error: '상태값 오류' });
    // 보완 필요일 때만 사유 저장, 그 외 상태로 바꾸면 사유 비움
    const patch = { status: req.body.status };
    patch.fix_reason = req.body.status === 'needs_fix'
      ? ((req.body.fix_reason && String(req.body.fix_reason).trim()) || null) : null;
    let { error } = await sb().from('submissions').update(patch).eq('id', req.params.id);
    // fix_reason 컬럼 미생성(마이그레이션 전)이면 상태만 갱신
    if (error && /fix_reason/.test(error.message || '')) {
      ({ error } = await sb().from('submissions').update({ status: req.body.status }).eq('id', req.params.id));
    }
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, req.admin && req.admin.email, 'update_status', req.params.id, { status: req.body.status });
    res.json({ ok: true });
  });

  app.delete('/api/admin/submissions/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: rec } = await sb().from('submissions').select('drive_file_id, stored_name').eq('id', req.params.id).single();
    await sb().from('submissions').delete().eq('id', req.params.id);
    if (rec) await drive.remove(rec.drive_file_id);
    await audit.log(req, req.admin && req.admin.email, 'delete_submission', req.params.id, rec ? { stored_name: rec.stored_name } : null);
    res.json({ ok: true });
  });

  // 파일 열람: 로컬 폴백은 스트리밍, 드라이브는 링크로 리다이렉트
  app.get('/api/admin/file/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: rec } = await sb().from('submissions').select('drive_file_id, drive_link, stored_name').eq('id', req.params.id).single();
    if (!rec) return res.status(404).end();
    // 파일 열람도 감사 로그에 기록 (누가 어떤 증빙을 열었는지)
    await audit.log(req, req.admin && req.admin.email, 'view_file', req.params.id, { stored_name: rec.stored_name });
    if (rec.drive_file_id && rec.drive_file_id.startsWith('local:')) return drive.streamLocal(rec.drive_file_id, res);
    // 가짜 DB 모드에는 실제 파일이 없다 — 검토 화면 모양을 볼 수 있게 견본 PDF 를 내려준다
    if (req.query.inline === '1' && !rec.drive_file_id &&
      process.env.NODE_ENV !== 'production' && process.env.DEV_MOCK_DB === '1') {
      res.setHeader('Content-Type', 'application/pdf');
      return res.send(samplePdf(rec.stored_name));
    }
    // 검토 화면 안에서 바로 보기(inline=1) — 드라이브 화면은 다른 사이트 안에 끼워 넣을 수 없어서
    // 서버가 대신 읽어 내려준다. 실패하면 아래 링크 이동으로 넘어간다.
    if (req.query.inline === '1' && rec.drive_file_id &&
      await drive.streamDrive(rec.drive_file_id, res, { fileName: rec.stored_name })) return;
    if (rec.drive_link) return res.redirect(rec.drive_link);
    res.status(404).end();
  });

  // 구글드라이브 루트 폴더 URL (아카이브 → 드라이브 바로가기 버튼)
  app.get('/api/admin/drive-folder', guard, async (req, res) => {
    try { res.json({ url: await drive.getRootUrl() }); }
    catch (e) { res.json({ url: null, error: e.message }); }
  });

  // ===== 전역 공지(흐르는 배너) =====
  app.get('/api/admin/announcement', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data, error } = await sb().from('app_settings')
      .select('announcement, announcement_on').eq('id', 1).single();
    if (error) return res.status(500).json({ error: error.message + ' (app_settings 테이블을 먼저 생성하세요)' });
    res.json({
      announcement: (data && data.announcement) || '',
      announcement_on: !!(data && data.announcement_on),
    });
  });

  app.put('/api/admin/announcement', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const announcement = (req.body.announcement && String(req.body.announcement).trim()) || null;
    const announcement_on = !!req.body.announcement_on;
    const { error } = await sb().from('app_settings')
      .update({ announcement, announcement_on, updated_at: new Date().toISOString() }).eq('id', 1);
    if (error) return res.status(500).json({ error: error.message + ' (app_settings 테이블을 먼저 생성하세요)' });
    await audit.log(req, req.admin && req.admin.email, 'update_announcement');
    res.json({ ok: true });
  });

  // ===== 폼 빌더: 항목(카테고리)·필드 CRUD =====
  app.get('/api/admin/categories', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data, error } = await sb().from('categories').select('*').order('sort_order');
    if (error) return res.status(500).json({ error: error.message });
    res.json({ categories: data || [] });
  });

  app.post('/api/admin/categories', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { label } = req.body;
    if (!label || !label.trim()) return res.status(400).json({ error: '항목명을 입력하세요.' });
    const { data: existing } = await sb().from('categories').select('sort_order');
    const maxOrder = (existing || []).reduce((m, c) => Math.max(m, c.sort_order || 0), 0);
    const row = {
      id: 'c' + crypto.randomBytes(5).toString('hex'),
      label: label.trim(),
      icon: req.body.icon || 'file',
      sort_order: maxOrder + 1,
      active: true,
      repeat_enabled: !!req.body.repeat_enabled,
      repeat_label: req.body.repeat_label || '대상자',
      repeat_max: Number(req.body.repeat_max) || 1,
      fields: Array.isArray(req.body.fields) ? req.body.fields : [],
      team_visible: req.body.team_visible !== false,
      open_from: req.body.open_from || null,
      open_until: req.body.open_until || null,
      notice: (req.body.notice && String(req.body.notice).trim()) || null,
      // 필수 제출 증빙자료 체크리스트 — 들어온 모양을 그대로 믿지 않고 걸러 넣는다
      checklist: categories.checklistOf(req.body.checklist),
    };
    let { error } = await sb().from('categories').insert(row);
    // 신규 컬럼 미생성(마이그레이션 전)이면 해당 필드 제외 후 재시도
    if (error && /team_visible|open_from|open_until|notice|checklist/.test(error.message || '')) {
      const { team_visible, open_from, open_until, notice, checklist, ...rest } = row;
      ({ error } = await sb().from('categories').insert(rest));
    }
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true, category: row });
  });

  app.patch('/api/admin/categories/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const patch = {};
    ['label', 'icon', 'repeat_label'].forEach((k) => { if (req.body[k] != null) patch[k] = req.body[k]; });
    if (req.body.repeat_enabled != null) patch.repeat_enabled = !!req.body.repeat_enabled;
    if (req.body.repeat_max != null) patch.repeat_max = Number(req.body.repeat_max) || 1;
    if (req.body.active != null) patch.active = !!req.body.active;
    if (req.body.team_visible != null) patch.team_visible = !!req.body.team_visible;
    if ('open_from' in req.body) patch.open_from = req.body.open_from || null;
    if ('open_until' in req.body) patch.open_until = req.body.open_until || null;
    if ('notice' in req.body) patch.notice = (req.body.notice && String(req.body.notice).trim()) || null;
    if ('checklist' in req.body) patch.checklist = categories.checklistOf(req.body.checklist);
    if (Array.isArray(req.body.fields)) patch.fields = req.body.fields;
    if (req.body.sort_order != null) patch.sort_order = Number(req.body.sort_order);
    let { error } = await sb().from('categories').update(patch).eq('id', req.params.id);
    // 신규 컬럼 미생성(마이그레이션 전)이면 해당 필드 제외 후 재시도
    if (error && /team_visible|open_from|open_until|notice|checklist/.test(error.message || '')) {
      const { team_visible, open_from, open_until, notice, checklist, ...rest } = patch;
      ({ error } = await sb().from('categories').update(rest).eq('id', req.params.id));
    }
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true });
  });

  app.delete('/api/admin/categories/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { count } = await sb().from('submissions').select('*', { count: 'exact', head: true })
      .eq('category_id', req.params.id);
    if (count > 0 && req.query.force !== '1')
      return res.status(400).json({ error: `이 항목에 제출 ${count}건이 있습니다.`, hasSubmissions: count });
    const { error } = await sb().from('categories').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, req.admin && req.admin.email, 'delete_category', req.params.id);
    res.json({ ok: true });
  });

  // ---- 팀별 제출 권한 (항목 하나 기준) ----
  // 마감 후에도 보완 대상 팀은 자동으로 열리고, 그 밖의 예외는 사무국이 팀마다 열거나 잠근다.
  app.get('/api/admin/submit-access', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const cat = await categories.byId(req.query.categoryId);
    if (!cat) return res.status(404).json({ error: '항목을 찾을 수 없습니다.' });
    const [teamsR, accR, subsR] = await Promise.all([
      sb().from('teams').select('id, name, year').order('name'),
      sb().from('team_submit_access').select('team_id, mode, updated_at').eq('category_id', cat.id),
      sb().from('submissions').select('team_id, status').eq('category_id', cat.id).is('superseded_at', null),
    ]);
    const acc = new Map((accR.error ? [] : accR.data || []).map((r) => [String(r.team_id), r]));
    const subs = subsR.data || [];
    const today = categories.todayKST();
    const teams = (teamsR.data || []).map((t) => {
      const mine = subs.filter((s) => String(s.team_id) === String(t.id));
      const needsFix = mine.some((s) => s.status === 'needs_fix');
      const row = acc.get(String(t.id));
      const access = categories.accessFor(cat, { override: row ? row.mode : null, needsFix }, today);
      return {
        id: t.id, name: t.name, year: t.year,
        mode: row ? row.mode : 'auto', count: mine.length, needsFix,
        open: access.open, reason: access.reason, reasonKo: categories.ACCESS_KO[access.reason],
      };
    });
    res.json({
      category: { id: cat.id, label: cat.label, openFrom: cat.openFrom, openUntil: cat.openUntil, teamVisible: cat.teamVisible },
      periodOpen: categories.openForTeams(cat, today),
      ready: !accR.error, // 표가 없으면 사무국 지정(열기·잠그기)은 저장할 수 없다
      teams,
    });
  });

  app.put('/api/admin/submit-access', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { teamId, categoryId, mode } = req.body || {};
    if (!['auto', 'open', 'locked'].includes(mode)) return res.status(400).json({ error: '잘못된 설정입니다.' });
    const cat = await categories.byId(categoryId);
    if (!cat || teamId == null) return res.status(404).json({ error: '팀 또는 항목을 찾을 수 없습니다.' });
    const del = await sb().from('team_submit_access').delete().eq('team_id', teamId).eq('category_id', cat.id);
    if (del.error)
      return res.status(500).json({ error: del.error.message + ' (supabase/schema-submit-access.sql 을 먼저 실행하세요)' });
    if (mode !== 'auto') {
      const by = (req.admin && req.admin.email) || null;
      const { error } = await sb().from('team_submit_access').insert({
        team_id: teamId, category_id: cat.id, mode, updated_by: by, updated_at: new Date().toISOString(),
      });
      if (error) return res.status(500).json({ error: error.message });
    }
    await audit.log(req, req.admin && req.admin.email, 'submit_access', `${teamId}:${cat.id}:${mode}`);
    res.json({ ok: true });
  });

  // 감사 로그 조회(페이지네이션)
  app.get('/api/admin/audit', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = 50;
    // kind=dev → 개발 로그(PDF 불러오기 결과) · 그 밖 → 보안 로그. problems=1 이면 개발 로그에서 문제만
    const kind = req.query.kind === 'dev' ? 'dev' : 'security';
    const problems = kind === 'dev' && req.query.problems === '1';
    try {
      // 개발 로그를 열 때 기한 지난 원본도 치운다 (매일 정리 작업이 놓친 것까지)
      if (kind === 'dev') await devLog.expireOriginals().catch(() => 0);
      const { entries, total } = await audit.recent({
        limit: pageSize, offset: (page - 1) * pageSize,
        only: kind === 'dev' ? (problems ? audit.DEV_PROBLEM : audit.DEV_ACTIONS) : null,
        except: kind === 'dev' ? null : audit.DEV_ACTIONS,
      });
      res.json({ entries, total, page, pageSize });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // 개발 로그 — 문제가 있던 불러오기의 원본 PDF 보기. 실서류라 보안 로그에도 남긴다.
  app.get('/api/admin/dev-log/:id/file', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const r = await devLog.row(req.params.id);
    const o = r && r.meta && r.meta.original;
    if (!o || o.removedAt) return res.status(404).json({ error: '원본이 없거나 이미 지웠어요.' });
    const name = (r.meta.file && r.meta.file.name) || '원본.pdf';
    await audit.log(req, req.admin && req.admin.email, 'view_devlog_file', req.params.id, { team: r.meta.team || '', file: name });
    if (String(o.fileId).startsWith('local:')) return drive.streamLocal(o.fileId, res, { fileName: name });
    if (await drive.streamDrive(o.fileId, res, { fileName: name })) return;
    if (o.link) return res.redirect(o.link);
    res.status(404).end();
  });

  // 개발 로그 — [확인 완료]: 원본 PDF 를 드라이브 휴지통으로 보내고(30일 안에 복구 가능) 줄에 확인 표시
  app.post('/api/admin/dev-log/:id/resolve', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const by = req.admin && req.admin.email;
    const meta = await devLog.resolve({ id: req.params.id, by });
    if (!meta) return res.status(404).json({ error: '기록을 찾지 못했어요.' });
    await audit.log(req, by, 'resolve_devlog', req.params.id, { team: meta.team || '', file: (meta.file && meta.file.name) || '' });
    res.json({ ok: true, meta });
  });

  // 사고 대응: 모든 기기에서 강제 로그아웃 (현재 이전 발급 세션 전부 무효화)
  app.post('/api/admin/force-logout', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const now = new Date();
    const { error } = await sb().from('security_settings')
      .update({ sessions_valid_after: now.toISOString(), updated_at: now.toISOString() }).eq('id', 1);
    if (error) return res.status(500).json({ error: '실패: ' + error.message + ' (security_settings 테이블을 먼저 생성하세요)' });
    bumpEpoch(now.getTime());
    await audit.log(req, req.admin && req.admin.email, 'force_logout_all');
    adminAuth.clearCookie(res);
    res.json({ ok: true });
  });

  // 사고 대응: 관리자 비밀번호 변경 (현재 비번 확인 → 변경 → 전체 세션 무효화)
  app.post('/api/admin/change-password', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const email = req.admin && req.admin.email;
    const { currentPassword, newPassword } = req.body || {};
    if (!newPassword || String(newPassword).length < 10)
      return res.status(400).json({ error: '새 비밀번호는 10자 이상이어야 합니다.' });
    // 1) 현재 비밀번호 검증
    const { data, error } = await sbAuth().auth.signInWithPassword({ email, password: currentPassword || '' });
    if (error || !data || !data.user)
      return res.status(400).json({ error: '현재 비밀번호가 올바르지 않습니다.' });
    // 2) 비밀번호 변경 (secret 키 admin API)
    const { error: upErr } = await sb().auth.admin.updateUserById(data.user.id, { password: newPassword });
    if (upErr) return res.status(500).json({ error: '변경 실패: ' + upErr.message });
    // 3) 전체 세션 무효화 + 기록 + 본인 쿠키 제거
    const now = new Date();
    await sb().from('security_settings')
      .update({ sessions_valid_after: now.toISOString(), updated_at: now.toISOString() }).eq('id', 1);
    bumpEpoch(now.getTime());
    await audit.log(req, email, 'change_password');
    await mailer.send('관리자 비밀번호 변경됨', `관리자 비밀번호가 변경되었습니다.\n계정: ${email}\nIP: ${audit.ipOf(req) || '알 수 없음'}\n\n본인이 변경한 것이 아니라면 즉시 KTP운영사무국에 알리고 계정을 점검하세요.`).catch(() => {});
    adminAuth.clearCookie(res);
    res.json({ ok: true });
  });

  // 대시보드: 팀×항목 매트릭스 — 윗줄 제출 현황 + 아랫줄 사무국이 적는 집행액(달별, 전체면 합)
  // 화면(JSON)과 CSV 가 같은 계산을 쓴다.
  // 개발용 견본 PDF — 글자 한 줄짜리 최소 PDF (가짜 DB 모드 전용)
  function samplePdf(name) {
    const text = `Sample evidence (dev mock) - ${String(name || '').replace(/[^\x20-\x7e]/g, '?').replace(/[()\\]/g, '')}`;
    const stream = `BT /F1 16 Tf 60 760 Td (${text}) Tj ET`;
    const objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ];
    let out = '%PDF-1.4\n';
    const offs = [];
    objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` +
      offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('') +
      `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(out, 'latin1');
  }

  async function dashboardData(query) {
    const [{ data: allTeams }, { data: subs }, { data: executed, error: exErr }] = await Promise.all([
      sb().from('teams').select('*').order('id'),
      sb().from('submissions').select('*'),
      // month·round 열을 콕 집어 읽는다 — schema-executed-month.sql · schema-executed-round.sql 전이면
      // 오류 → 화면이 입력칸을 막는다
      sb().from('team_executed_amounts').select('team_id, category_id, month, round, amount'),
    ]);
    const teamsAll = allTeams || [];
    const years = [...new Set(teamsAll.map((t) => t.year).filter(Boolean))].sort((a, b) => b - a);
    // 기본 연도: 지정값 → 현재연도(데이터 있으면) → 최신 연도
    const cur = new Date().getFullYear();
    const year = query.year ? Number(query.year)
      : (years.includes(cur) ? cur : (years[0] || cur));
    const T = teamsAll.filter((t) => !t.year || String(t.year) === String(year));
    const teamIds = new Set(T.map((t) => t.id));
    // 교체된(superseded) 건은 매트릭스·지표에서 제외.
    // 달을 고르면(month) 제출 현황·진행률·집행액 모두 그 달 기준. 전체면 집행액은 모든 달의 합
    const month = dashboard.parseMonth(query.month, year);
    // 차수(1차·2차)는 집행액만 나눈다 — 증빙에는 차수가 없어 제출 현황은 그 달 전체 기준 그대로
    const round = month ? dashboard.parseRound(query.round) : null;
    const yearSubs = (subs || []).filter((s) => teamIds.has(s.team_id) && !s.superseded_at);
    const S = dashboard.filterByMonth(yearSubs, month);

    const CATS = await categories.all();
    const { matrix, categoryTotals, grandTotal } = dashboard.buildDashboard({
      teams: T, subs: S, cats: CATS, executed: exErr ? [] : dashboard.filterExecuted(executed, month, round),
    });
    // 달을 골랐으면 그 달의 모든 차수 집행액 합도 함께 준다 — "승인액으로 채우기" 가
    // 이미 다른 차수에 적은 금액을 또 더하지 않도록 남은 금액만 제안하는 데 쓴다.
    if (month && !exErr) {
      const all = new Map();
      (executed || []).filter((e) => e.month === month).forEach((e) => {
        const k = `${e.team_id} ${e.category_id}`;
        all.set(k, (all.get(k) || 0) + (Number(e.amount) || 0));
      });
      matrix.forEach((r) => CATS.forEach((c) => {
        r.cells[c.id].executedMonth = all.get(`${r.teamId} ${c.id}`) || 0;
      }));
    }
    // 처리할 일은 달 필터와 무관하게 그 연도 전체 기준
    const work = dashboard.buildWork({ teams: T, subs: yearSubs, cats: CATS });
    return { T, S, CATS, years, year, month, round, matrix, categoryTotals, grandTotal, exErr, work };
  }

  app.get('/api/admin/dashboard', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { T, S, CATS, years, year, month, round, matrix, categoryTotals, grandTotal, exErr, work } =
      await dashboardData(req.query);
    res.json({
      work,
      summary: {
        totalAmount: grandTotal,
        needsFixCount: S.filter((s) => s.status === 'needs_fix').length,
        teamCount: T.length,
      },
      categoryTotals,
      grandTotal,
      categories: CATS.map(pubCategory),
      years,
      selectedYear: year,
      selectedMonth: month || '', // 비면 전체
      selectedRound: round || 0,  // 0 = 그 달 전체(1차 + 2차)
      matrix,
      // 테이블이 아직 없으면(마이그레이션 전) 화면이 입력칸을 막고 안내한다
      executedReady: !exErr,
    });
  });

  // 대시보드 CSV — 화면에 보이는 매트릭스(제출 현황 · 집행액 · 누적 집행액 · 진행률) 그대로.
  // (증빙 목록 CSV 는 아카이브의 /api/admin/export.csv 가 따로 맡는다)
  app.get('/api/admin/dashboard.csv', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const d = await dashboardData(req.query);
    const rows = dashboard.dashboardCsvRows({ year: d.year, cats: d.CATS, ...d });
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const csv = '﻿' + rows.map((r) => r.map(esc).join(',')).join('\r\n'); // BOM (엑셀 한글)
    const mLabel = d.month ? ` ${Number(d.month.slice(5))}월${d.round ? ` ${d.round}차` : ''}` : '';
    const fname = `KTP 국내유입지원금 집행현황 ${d.year}${mLabel} ${kstStamp()}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(fname)}`);
    await audit.log(req, req.admin && req.admin.email, 'export_csv', '대시보드 집행현황', { rows: rows.length - 2 });
    res.send(csv);
  });

  // 집행액 입력 — 팀×항목×달×차수 한 칸. 같은 칸은 덮어쓴다(0원으로 되돌리기 포함).
  // 전체 보기는 달별 합, N월 전체는 1차+2차 합이라 고칠 수 없다 — 달과 차수를 꼭 함께 보낸다.
  app.put('/api/admin/executed', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const teamId = String(req.body.teamId == null ? '' : req.body.teamId);
    const categoryId = String(req.body.categoryId || '');
    const month = dashboard.parseMonth(req.body.month);
    if (!month) return res.status(400).json({ error: '집행액은 달을 고른 뒤 적어주세요.' });
    const round = dashboard.parseRound(req.body.round);
    if (!round) return res.status(400).json({ error: '집행액은 1차·2차 중 하나를 고른 뒤 적어주세요.' });
    const amount = dashboard.parseAmount(req.body.amount);
    if (amount == null) return res.status(400).json({ error: '금액은 0원 이상 1조원 이하의 정수로 적어주세요.' });
    const [{ data: team }, CATS] = await Promise.all([
      sb().from('teams').select('id, name').eq('id', teamId).maybeSingle(),
      categories.all(),
    ]);
    if (!team) return res.status(404).json({ error: '팀을 찾을 수 없습니다.' });
    if (!CATS.some((c) => c.id === categoryId)) return res.status(404).json({ error: '항목을 찾을 수 없습니다.' });

    const { data: prev, error: selErr } = await sb().from('team_executed_amounts')
      .select('amount').eq('team_id', teamId).eq('category_id', categoryId).eq('month', month).eq('round', round)
      .maybeSingle();
    if (selErr) return res.status(500).json({ error: selErr.message + ' (supabase/schema-executed-round.sql 을 먼저 실행하세요)' });
    const by = (req.admin && req.admin.email) || null;
    const now = new Date().toISOString();
    const { error } = prev
      ? await sb().from('team_executed_amounts').update({ amount, updated_by: by, updated_at: now })
        .eq('team_id', teamId).eq('category_id', categoryId).eq('month', month).eq('round', round)
      : await sb().from('team_executed_amounts').insert({ team_id: teamId, category_id: categoryId, month, round, amount, updated_by: by, updated_at: now });
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, by, 'update_executed', `${team.name} · ${categoryId} · ${month} ${round}차`,
      { teamId, categoryId, month, round, from: prev ? Number(prev.amount) || 0 : 0, to: amount });
    res.json({ ok: true, amount });
  });

  // 자료실 운영 — 묶음·파일 올리기/이름·순서·공개 바꾸기/삭제
  libraryRoutes.mountAdmin(app, { requireDb, guard, audit });
  letterRoutes.mountAdmin(app, { requireDb, guard, audit });

  // 질의응답(Q&A) 운영 — 답변/고정/삭제 + 카테고리·공지 관리
  if (QNA_ENABLED) qnaRoutes.mountAdmin(app, { requireDb, guard, audit });
}

// ==================== HTML ====================
// Q&A 첨부 이미지 로컬 폴백(Supabase Storage 미설정 시). 운영에서는 스토리지 공개 URL을 쓴다.
app.use('/uploads/qna', express.static(qnaStore.LOCAL_DIR, { maxAge: '7d' }));
if (wantTeam) {
  app.get('/t/:token', (req, res) => sendPage(res, 'team.html'));
}
if (wantAdmin) {
  // 새 관리자 화면(admin2)이 기본. 아직 옮기지 않은 기능(항목 설정·사업비·질의응답·자료실·보안 로그)은
  // 예전 화면을 /admin/classic 으로 남겨 거기서 쓴다.
  app.get(['/admin/classic', '/admin/classic/*'], (req, res) => sendPage(res, 'admin.html'));
  app.get(['/admin', '/admin/*'], (req, res) => sendPage(res, 'admin2.html'));
}
app.get('/', (req, res) => {
  if (MODE === 'team') return sendPage(res, 'team-landing.html');
  if (MODE === 'admin') return res.redirect('/admin');
  // both: 한 도메인에서 관리자·팀을 함께 띄울 때의 입장 화면 (팀은 전용 링크로 바로 들어온다)
  sendPage(res, 'landing.html');
});

// 에러 핸들링
// multer 가 던지는 메시지는 'File too large' 같은 영어 코드라 그대로 노출하면
// 팀이 무엇을 얼마나 줄여야 하는지 알 수 없다. 한글 + 해결 방법으로 바꿔준다.
const MULTER_MSG = {
  LIMIT_FILE_SIZE: (mb, what) =>
    `${what} 하나가 너무 큽니다. 최대 ${mb}MB까지 올릴 수 있어요. 파일을 압축하거나 나눠서 올려주세요.`,
  LIMIT_FILE_COUNT: (mb, what, n) => `${what}를 너무 많이 선택했습니다. 한 번에 최대 ${n}개까지 올릴 수 있어요.`,
  LIMIT_UNEXPECTED_FILE: () => '예상하지 못한 파일이 함께 전송됐습니다. 새로고침 후 다시 시도해주세요.',
};
app.use((err, req, res, next) => {
  if (!err) return next();
  if (err.name === 'MulterError') {
    const isImage = String(req.path || '').includes('/qna');
    const mb = isImage ? qnaRoutes.IMAGE_MAX_MB : LEGACY_MAX_MB;
    const what = isImage ? '이미지' : '증빙 PDF';
    const max = isImage ? qnaRoutes.IMAGE_MAX_N : 12;
    const make = MULTER_MSG[err.code];
    return res.status(413).json({
      error: make ? make(mb, what, max) : `파일을 올리지 못했습니다. (${err.code})`,
      limitMB: mb,
    });
  }
  return res.status(400).json({ error: err.message || '요청을 처리하지 못했습니다.' });
});

// 로컬(node server.js)에서만 서버를 띄우고, Vercel 서버리스에서는 app만 export
if (require.main === module) {
  // PORT=0 이면 운영체제가 빈 포트를 고른다(테스트) — 실제로 받은 번호를 찍는다
  const server = app.listen(PORT, () => {
    console.log(`\n  K-TECH PIONEERS 국내유입지원금 (v0.3)`);
    console.log(`  ▶ http://localhost:${server.address().port}   [APP_MODE=${MODE}]`);
    console.log(`  DB: ${configured() ? 'Supabase' : '미설정'} · 파일: ${drive.enabled() ? 'Google Drive' : '로컬 폴백'}\n`);
  });
}

module.exports = app;
