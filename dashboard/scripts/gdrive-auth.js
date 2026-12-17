'use strict';

// 구글드라이브 OAuth 리프레시 토큰 발급 — 일회용 스크립트
//
// 사용법:
//   1) SETUP-drive.md STEP 1~3 (GCP 프로젝트 · Drive API · OAuth 클라이언트) 완료
//   2) 발급받은 클라이언트 ID/시크릿을 .env에 넣기:
//        GOOGLE_CLIENT_ID=...
//        GOOGLE_CLIENT_SECRET=...
//   3) 터미널: npm run gdrive-auth
//   4) 출력된 URL을 브라우저에서 열고(운영사무국 계정으로) 권한 허용
//   5) 리다이렉트되면 스크립트가 refresh token을 출력 → .env의 GOOGLE_REFRESH_TOKEN 에 붙여넣기

try { process.loadEnvFile(); } catch {}

const http = require('http');
const { google } = require('googleapis');

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const PORT = 53682;
const REDIRECT = `http://localhost:${PORT}/oauth2callback`;

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error('\n  ✗ .env에 GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET 를 먼저 넣어주세요.\n');
  process.exit(1);
}

const oauth2 = new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, REDIRECT);
const url = oauth2.generateAuthUrl({
  access_type: 'offline', // refresh token 발급
  prompt: 'consent',
  scope: ['https://www.googleapis.com/auth/drive.file'], // 앱이 만든 파일/폴더만 접근(최소 권한)
});

const server = http.createServer(async (req, res) => {
  if (!req.url.startsWith('/oauth2callback')) {
    res.writeHead(404).end();
    return;
  }
  const code = new URL(req.url, REDIRECT).searchParams.get('code');
  try {
    const { tokens } = await oauth2.getToken(code);
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end('<h2>인증 완료 ✅ 터미널로 돌아가 refresh token을 .env에 넣으세요.</h2>');
    console.log('\n  ✅ 발급 성공! 아래 값을 .env의 GOOGLE_REFRESH_TOKEN 에 붙여넣으세요:\n');
    console.log('  GOOGLE_REFRESH_TOKEN=' + tokens.refresh_token + '\n');
    if (!tokens.refresh_token)
      console.log('  ⚠ refresh_token이 안 나왔으면, https://myaccount.google.com/permissions 에서 앱 접근 제거 후 다시 실행하세요.\n');
  } catch (e) {
    res.writeHead(500).end('오류: ' + e.message);
    console.error(e);
  } finally {
    setTimeout(() => server.close(() => process.exit(0)), 500);
  }
});

server.listen(PORT, () => {
  console.log('\n  아래 URL을 브라우저에서 열고 운영사무국 계정으로 권한을 허용하세요:\n');
  console.log('  ' + url + '\n');
});
