'use strict';

// 무상태(stateless) 관리자 세션 — HMAC 서명 httpOnly 쿠키.
// Vercel 서버리스에서도 동작(서버 메모리 세션 스토어 불필요).

const crypto = require('crypto');
const { sbAuth } = require('./supabase');

const COOKIE = 'ktp_admin';
const MAX_AGE = 60 * 60 * 8; // 8시간

function secret() {
  return process.env.SESSION_SECRET || 'dev-insecure-secret';
}
function adminEmails() {
  return (process.env.ADMIN_EMAILS || '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const mac = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return `${body}.${mac}`;
}
function verify(token) {
  if (!token || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expect = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  if (mac.length !== expect.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect)))
    return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!p.exp || p.exp < Math.floor(Date.now() / 1000)) return null;
    return p;
  } catch {
    return null;
  }
}

function setCookie(res, email) {
  const now = Math.floor(Date.now() / 1000);
  const token = sign({ email, iat: now, exp: now + MAX_AGE });
  const secureFlag = process.env.NODE_ENV === 'production' ? ' Secure;' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE}=${token}; HttpOnly; Path=/; SameSite=Lax;${secureFlag} Max-Age=${MAX_AGE}`
  );
}
function clearCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0`);
}
function readCookie(req) {
  const raw = req.headers.cookie || '';
  const found = raw.split(';').map((s) => s.trim()).find((s) => s.startsWith(COOKIE + '='));
  return found ? decodeURIComponent(found.split('=').slice(1).join('=')) : null;
}

// 관리자 로그인: Supabase Auth로 검증 + ADMIN_EMAILS 화이트리스트
async function login(email, password) {
  const e = (email || '').trim().toLowerCase();
  if (!adminEmails().includes(e)) return { ok: false, error: '관리자로 등록되지 않은 이메일입니다.' };
  const { data, error } = await sbAuth().auth.signInWithPassword({ email: e, password });
  if (error || !data || !data.user) return { ok: false, error: '이메일 또는 비밀번호가 올바르지 않습니다.' };
  return { ok: true, email: e };
}

// 개발 전용 인증 우회: NODE_ENV가 production이 아니고 DEV_AUTH_BYPASS=1일 때만 동작.
// (운영 환경에는 절대 적용되지 않도록 이중 안전장치)
function devBypass() {
  return process.env.NODE_ENV !== 'production' && process.env.DEV_AUTH_BYPASS === '1';
}
const DEV_ADMIN = { email: 'dev@local' };

function requireAdmin(req, res, next) {
  if (devBypass()) { req.admin = DEV_ADMIN; return next(); }
  const p = verify(readCookie(req));
  if (!p) return res.status(401).json({ error: '관리자 로그인이 필요합니다.' });
  req.admin = p;
  next();
}
function currentAdmin(req) {
  if (devBypass()) return DEV_ADMIN;
  return verify(readCookie(req));
}

module.exports = { login, setCookie, clearCookie, requireAdmin, currentAdmin };
