'use strict';
// 통합 테스트용 앱 서버 띄우기 — 모든 *.integration.test.js 가 같이 쓴다.
//
// 예전에는 파일마다 포트를 무작위로 골랐는데, 범위가 겹쳐 가끔 두 파일이 같은 번호를 뽑았다.
// 뒤에 뜬 서버는 EADDRINUSE 로 조용히 죽고(stdio: ignore), 준비 확인 요청은 앞 파일의 서버가
// 받아 통과했다 → 두 파일이 서버 하나를 나눠 쓰며 같은 팀 데이터를 서로 바꿔 아무 테스트나 깨졌다.
// 이제 PORT=0 으로 운영체제가 빈 포트를 고르게 하고, 서버가 찍은 실제 번호를 읽는다.

const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

// env: 덧붙일 환경변수 · ready: 뜬 뒤 200 을 돌려줄 경로(예: '/api/admin/dashboard')
async function startServer({ env, ready } = {}) {
  const proc = spawn('node', ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, DEV_AUTH_BYPASS: '1', DEV_MOCK_DB: '1', ...env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let log = '';
  const base = await new Promise((resolve, reject) => {
    let done = false;
    // 전체 테스트는 서버 십여 개를 한꺼번에 띄운다 — 컴퓨터가 잠깐 바쁘면 15초를 넘기기도 해서 넉넉히
    const timer = setTimeout(() => fail('30초 안에 뜨지 않았습니다'), 30000);
    function fail(why) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      proc.kill();
      reject(new Error(`테스트용 서버가 뜨지 않았습니다 — ${why}\n${log.slice(-2000)}`));
    }
    proc.stdout.on('data', (c) => {
      log += c;
      const m = !done && log.match(/▶ http:\/\/localhost:(\d+)/);
      if (m) { done = true; clearTimeout(timer); resolve(`http://127.0.0.1:${m[1]}`); }
    });
    proc.stderr.on('data', (c) => { log += c; });
    proc.once('exit', (code) => fail(`종료 코드 ${code}`));
  });
  // 뜬 뒤에는 출력을 버린다 — 읽지 않으면 파이프가 차서 서버가 멈출 수 있다
  proc.stdout.resume();
  proc.stderr.resume();

  if (ready) {
    for (let i = 0; i < 40; i++) {
      try { if ((await fetch(base + ready)).ok) return { proc, base }; } catch { /* 아직 */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    proc.kill();
    throw new Error(`테스트용 서버가 ${ready} 에 답하지 않았습니다\n${log.slice(-2000)}`);
  }
  return { proc, base };
}

module.exports = { startServer };
