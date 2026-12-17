'use strict';

const { createClient } = require('@supabase/supabase-js');

// 개발 전용 인메모리 가짜 DB 모드: 비운영 환경 + DEV_MOCK_DB=1 일 때만.
function mockMode() {
  return process.env.NODE_ENV !== 'production' && process.env.DEV_MOCK_DB === '1';
}

// 서버 전용: secret 키(구 service_role) — RLS 우회, 모든 DB 작업.
let _admin;
function sb() {
  if (mockMode()) return require('./mockDb').mockClient();
  if (!_admin) {
    _admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return _admin;
}

// 관리자 로그인 검증용: publishable 키로 signInWithPassword.
function sbAuth() {
  return createClient(process.env.SUPABASE_URL, process.env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

function configured() {
  if (mockMode()) return true; // 가짜 DB도 "설정됨"으로 간주 → requireDb 통과
  return !!(process.env.SUPABASE_URL && process.env.SUPABASE_SECRET_KEY);
}

module.exports = { sb, sbAuth, configured };
