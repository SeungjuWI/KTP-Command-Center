'use strict';
// 통합 테스트 서버 도우미(test/helpers/server.js) — 여러 테스트 파일이 동시에 서버를 띄워도
// 서로의 서버에 붙지 않는지 확인한다.
//
// 예전에는 파일마다 포트를 무작위로 골라 가끔 겹쳤다. 뒤에 뜬 서버는 조용히 죽고 준비 확인은
// 앞 파일의 서버가 받아 통과해서, 두 파일이 같은 mock DB 를 나눠 쓰며 아무 테스트나 깨졌다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const { startServer } = require('./helpers/server');

const READY = '/api/t/dev-tok-soil/plan-change';
let servers = [];

test.after(() => { for (const s of servers) s.proc.kill(); });

test('동시에 띄운 서버는 각자 다른 포트를 받고, 데이터도 따로 갖는다', async () => {
  // 하나가 실패해도 뜬 쪽은 after 에서 끌 수 있게 allSettled 로 받는다
  const got = await Promise.allSettled([startServer({ ready: READY }), startServer({ ready: READY })]);
  servers = got.filter((x) => x.status === 'fulfilled').map((x) => x.value);
  for (const x of got) if (x.status === 'rejected') throw x.reason;
  const [a, b] = servers;
  assert.notStrictEqual(a.base, b.base, '두 서버가 같은 주소를 쓰면 안 된다');

  // a 에서만 새 변경신청서를 만들면 b 에는 보이지 않아야 한다 — 같은 서버였다면 둘 다 보인다
  const before = (await (await fetch(b.base + READY)).json()).current;
  const r = await fetch(a.base + READY + '/new', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.strictEqual(r.status, 200);
  const afterA = (await (await fetch(a.base + READY)).json()).current;
  const afterB = (await (await fetch(b.base + READY)).json()).current;
  assert.ok(afterA, 'a 에는 새 신청서가 있다');
  assert.deepStrictEqual(afterB, before, 'b 는 a 의 변경을 모른다');
});

test('서버가 뜨다가 죽으면 기다리지 않고 바로 알린다', async () => {
  const t0 = Date.now();
  // 없는 파일을 먼저 불러오게 해서 서버를 시작하자마자 죽게 만든다
  await assert.rejects(
    startServer({ env: { NODE_OPTIONS: '--require ./does-not-exist.js' } }),
    /테스트용 서버가 뜨지 않았습니다 — 종료 코드/,
  );
  assert.ok(Date.now() - t0 < 10000, '30초를 다 채워 기다리지 않는다');
});
