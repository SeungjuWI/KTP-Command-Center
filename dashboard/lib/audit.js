'use strict';

// 감사 로그 + 로그인 실패 추적(브루트포스 방어).
// 서버(secret 키)로만 audit_log 테이블에 기록/조회한다.
// 감사 로그 기록 실패가 본 기능을 막지 않도록 모든 쓰기는 try/catch로 감싼다.

const { sb } = require('./supabase');

// 요청 IP (Vercel/프록시 뒤에서는 x-forwarded-for 첫 값)
function ipOf(req) {
  const xff = String((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim();
  return xff || (req.socket && req.socket.remoteAddress) || null;
}

// 행위 1건 기록 — 남긴 줄의 id 를 돌려준다 (실패하면 null). 개발 로그는 이 id 에 원본 PDF 를 붙인다.
async function log(req, actor, action, target = null, meta = null) {
  try {
    const { data } = await sb().from('audit_log').insert({
      actor: actor || 'anonymous',
      action,
      target: target || null,
      ip: ipOf(req),
      meta: meta || {},
    }).select('id').single();
    return (data && data.id) || null;
  } catch (e) {
    // 감사 로그 실패는 무시(본 요청은 계속 진행)
    return null;
  }
}

// 최근 windowMin 분 내 login_fail 건수 (email 또는 ip 기준)
async function recentFails({ email, ip, windowMin }) {
  try {
    const since = new Date(Date.now() - windowMin * 60000).toISOString();
    let q = sb().from('audit_log')
      .select('id', { count: 'exact', head: true })
      .eq('action', 'login_fail')
      .gte('at', since);
    if (email) q = q.eq('actor', email);
    if (ip) q = q.eq('ip', ip);
    const { count } = await q;
    return count || 0;
  } catch (e) {
    return 0; // 조회 실패 시 차단하지 않음(가용성 우선)
  }
}

// 임의 action 건수 (알림 트리거/스로틀용). windowMin 생략 시 전체 기간.
async function count({ action, actor, ip, windowMin }) {
  try {
    let q = sb().from('audit_log').select('id', { count: 'exact', head: true }).eq('action', action);
    if (windowMin) q = q.gte('at', new Date(Date.now() - windowMin * 60000).toISOString());
    if (actor) q = q.eq('actor', actor);
    if (ip) q = q.eq('ip', ip);
    const { count: n } = await q;
    return n || 0;
  } catch (e) { return 0; }
}

// 최근 로그 조회(관리자 뷰용) — 페이지네이션 + 총건수
// only — 이 행위만 · except — 이 행위는 빼고 (보안 로그와 개발 로그를 가른다)
async function recent({ limit = 50, offset = 0, only = null, except = null } = {}) {
  let q = sb().from('audit_log').select('*', { count: 'exact' });
  if (only) q = q.in('action', only);
  for (const a of except || []) q = q.neq('action', a);
  const { data, error, count } = await q.order('at', { ascending: false })
    .range(offset, offset + limit - 1);
  if (error) throw new Error(error.message);
  return { entries: data || [], total: count || 0 };
}

// 개발 로그 — 팀의 PDF 불러오기 결과 (같은 audit_log 테이블에 남기고 화면에서만 나눠 본다)
const DEV_ACTIONS = ['pdf_read_ok', 'pdf_read_warn', 'pdf_read_fail'];
const DEV_PROBLEM = ['pdf_read_warn', 'pdf_read_fail'];

module.exports = { log, recentFails, count, recent, ipOf, DEV_ACTIONS, DEV_PROBLEM };
