'use strict';
// 통합 테스트 — 팀이 계획서를 저장하면 사무국이 팀관리에서 사용내역서를 받을 수 있는지
// (mock DB 로 실제 서버를 띄워 HTTP 로 왕복한다)
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

const zip = require('../lib/zip.js');

let proc;
let base;

test.before(async () => {
  ({ proc, base } = await startServer({
    // 드라이브·Blob·메일 키는 비운다 — 테스트가 운영 저장소에 닿지 않게
    env: {
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_REFRESH_TOKEN: '',
      BLOB_READ_WRITE_TOKEN: '',
      RESEND_API_KEY: '',
    },
    ready: `/api/t/dev-tok-medilog/budget`,
  }));
});

test.after(() => { if (proc) proc.kill(); });

test('사무국: 팀 계획서를 저장하면 사용내역서에 그 항목이 실린다', async () => {
  const r0 = await fetch(`${base}/api/t/dev-tok-medilog/budget`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      leader: '홍길동',
      rows: {
        personnel: { items: [{ name: '민경준', role: '정직원', price: 3000000, qty: 5, rate: 100 }] },
        promotion: { items: [{ name: '회의및미팅', price: 50000, qty: 10, rate: 6 }] },
      },
    }),
  });
  assert.strictEqual(r0.status, 200);

  const r = await fetch(`${base}/api/admin/teams/4/usage.xlsx`);
  assert.strictEqual(r.status, 200);
  assert.match(decodeURIComponent(r.headers.get('content-disposition')), /사업비 사용내역서\.xlsx/);
  const files = zip.read(Buffer.from(await r.arrayBuffer()));
  const wb = files.find((f) => f.name === 'xl/workbook.xml').data.toString('utf8');
  assert.ok(wb.includes('name="사업비 사용내역"') && wb.includes('name="인건비"'));
  const all = files.map((f) => f.data.toString('utf8')).join('');
  assert.ok(all.includes('■ 보수 - 민경준   (정부출연금 편성액: 15,000,000원)'));
  assert.ok(all.includes('■ 사업추진비 - 회의및미팅'));
});

test('사무국: 없는 팀은 404', async () => {
  const r = await fetch(`${base}/api/admin/teams/9999/usage.xlsx`);
  assert.strictEqual(r.status, 404);
});
