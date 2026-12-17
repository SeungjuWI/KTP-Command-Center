'use strict';
// 자료실 공지 — 사무국이 자료실 오른쪽에 공지를 쓰고, 팀 자료실 오른쪽에 그대로 뜬다.
// 실제 HTTP 왕복 (mock DB · 인증 우회).
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

const TOKEN = 'dev-tok-greencell'; // 팀2
let proc, base;

const json = (method, body) => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});
const adminList = async () => (await (await fetch(`${base}/api/admin/library/notices`)).json()).notices;
const teamList = async () => (await (await fetch(`${base}/api/t/${TOKEN}/library`)).json()).notices;

test.before(async () => {
  ({ proc, base } = await startServer({
    env: {
      GOOGLE_CLIENT_ID: '',
      GOOGLE_CLIENT_SECRET: '',
      GOOGLE_REFRESH_TOKEN: '',
      BLOB_READ_WRITE_TOKEN: '',
      RESEND_API_KEY: '',
    },
    ready: `/api/t/${TOKEN}`,
  }));
});

test.after(() => { if (proc) proc.kill(); });

test('사무국이 쓴 공지가 팀 자료실에 뜬다 (상단 고정이 먼저, 그다음 최신순)', async () => {
  let r = await fetch(`${base}/api/admin/library/notices`, json('POST', { title: '보통 공지', body: '본문 A' }));
  assert.strictEqual(r.status, 200, await r.text());
  r = await fetch(`${base}/api/admin/library/notices`, json('POST', { title: '고정 공지', body: '**중요**', pinned: true }));
  assert.strictEqual(r.status, 200);

  const list = await teamList();
  const mine = list.filter((n) => ['보통 공지', '고정 공지'].includes(n.title));
  assert.strictEqual(mine.length, 2);
  assert.strictEqual(list[0].title, '고정 공지', '상단 고정 공지가 맨 위');
  assert.strictEqual(list[0].pinned, true);
  assert.ok(list[0].createdAt, '작성일을 함께 내려준다');
  assert.ok(list.findIndex((n) => n.title === '보통 공지') > 0);
});

test('제목이 없으면 거절한다', async () => {
  const r = await fetch(`${base}/api/admin/library/notices`, json('POST', { title: '   ', body: 'x' }));
  assert.strictEqual(r.status, 400);
});

test('숨긴 공지는 팀에게 안 보이고, 사무국 목록에는 남는다 · 수정 · 삭제', async () => {
  const n = (await adminList()).find((x) => x.title === '보통 공지');
  let r = await fetch(`${base}/api/admin/library/notices/${n.id}`, json('PATCH', { active: false }));
  assert.strictEqual(r.status, 200);
  assert.ok(!(await teamList()).some((x) => x.id === n.id), '숨긴 공지는 팀에게 안 보인다');
  assert.ok((await adminList()).some((x) => x.id === n.id && x.active === false));

  r = await fetch(`${base}/api/admin/library/notices/${n.id}`, json('PATCH', { active: true, title: '고친 공지' }));
  assert.strictEqual(r.status, 200);
  assert.ok((await teamList()).some((x) => x.id === n.id && x.title === '고친 공지'));

  r = await fetch(`${base}/api/admin/library/notices/${n.id}`, { method: 'DELETE' });
  assert.strictEqual(r.status, 200);
  assert.ok(!(await adminList()).some((x) => x.id === n.id));
});

test('잘못된 팀 링크로는 공지를 볼 수 없다', async () => {
  assert.strictEqual((await fetch(`${base}/api/t/no-such-token/library`)).status, 404);
  assert.strictEqual((await fetch(`${base}/api/t/no-such-token/library/notices`)).status, 404);
});

// 알림 — 팀 사이드바 [알림] 에 "KTP운영사무국이 자료실에 공지를 올렸어요" 로 뜬다.
// 읽음은 팀 브라우저가 key 로 기억하므로, 공지를 고치면 key 가 바뀌어 다시 새 소식이 된다.
const feed = async () => (await (await fetch(`${base}/api/t/${TOKEN}/library/notices`)).json()).items;

test('알림 피드 — 보이는 공지만, 공지마다 key 와 시각이 붙는다', async () => {
  await fetch(`${base}/api/admin/library/notices`, json('POST', { title: '알림 확인용 공지' }));
  const items = await feed();
  const it = items.find((x) => x.title === '알림 확인용 공지');
  assert.ok(it, '새 공지가 알림 피드에 들어간다');
  assert.strictEqual(it.kind, 'notice');
  assert.strictEqual(it.edited, false);
  assert.ok(it.key && it.at);

  const id = (await adminList()).find((x) => x.title === '알림 확인용 공지').id;
  await new Promise((r) => setTimeout(r, 5));
  await fetch(`${base}/api/admin/library/notices/${id}`, json('PATCH', { body: '내용을 고쳤습니다' }));
  const after = (await feed()).find((x) => x.id === id);
  assert.notStrictEqual(after.key, it.key, '고치면 key 가 바뀌어 다시 알린다');
  assert.strictEqual(after.edited, true);

  await fetch(`${base}/api/admin/library/notices/${id}`, json('PATCH', { pinned: true }));
  assert.strictEqual((await feed()).find((x) => x.id === id).key, after.key, '고정만 바꾸면 다시 알리지 않는다');

  await fetch(`${base}/api/admin/library/notices/${id}`, json('PATCH', { active: false }));
  assert.ok(!(await feed()).some((x) => x.id === id), '감춘 공지는 알리지 않는다');
});
