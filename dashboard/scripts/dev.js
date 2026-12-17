'use strict';
// npm run dev — 설정 없이도 바로 뜨게 한다.
// .env 에 Supabase 주소가 없으면 가짜 DB + 로그인 우회로 띄우고, 있으면 실제 DB 로 띄운다.
// (실제 DB 로 강제하려면 npm run dev:db, 가짜로 강제하려면 npm run dev:mock)
const { spawn } = require('child_process');
const path = require('path');

const root = path.join(__dirname, '..');
for (const f of ['.env', '.env.local']) {
  try { process.loadEnvFile(path.join(root, f)); } catch {}
}
const env = { ...process.env };
if (!env.SUPABASE_URL) {
  env.DEV_MOCK_DB = '1';
  env.DEV_AUTH_BYPASS = '1';
  console.log('\n  .env 에 DB 설정이 없어 견본 데이터로 띄웁니다 (저장한 내용은 서버를 끄면 사라집니다).');
  console.log('  관리자 화면: /admin   ·   팀 화면 예시: /t/dev-tok-neuron\n');
}
const child = spawn(process.execPath, ['--watch', 'server.js'], { cwd: root, env, stdio: 'inherit' });
child.on('exit', (code) => process.exit(code == null ? 0 : code));
['SIGINT', 'SIGTERM'].forEach((sig) => process.on(sig, () => child.kill(sig)));
