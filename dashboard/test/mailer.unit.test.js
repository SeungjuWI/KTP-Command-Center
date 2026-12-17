'use strict';
// 메일러 — 받는 사람 정리와 발송 스위치.
// 여기서 걸러내는 이유: 팀 명단에서 긁어온 주소를 그대로 넘기기 때문이다.
// 명단에는 아직 안 적은 빈 칸도, 전화번호를 잘못 넣은 칸도 섞여 있다.
//
//   node --test "test/**/*.test.js"

const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

const MAILER = require.resolve('../lib/mailer.js');
const mailer = require(MAILER);

test('받는 사람: 빈 값과 이메일이 아닌 것을 걸러낸다', () => {
  const got = mailer.recipients(['a@b.com', '', null, undefined, '010-1234-5678', '이름만', 'c@d.co.kr']);
  assert.deepStrictEqual(got, ['a@b.com', 'c@d.co.kr']);
});

test('받는 사람: 같은 주소는 한 번만 (대소문자 무시)', () => {
  assert.deepStrictEqual(
    mailer.recipients(['Kim@Team.com', 'kim@team.com', ' kim@team.com ']),
    ['Kim@Team.com'],
  );
});

test('받는 사람: 문자열 하나만 넘겨도 받는다', () => {
  assert.deepStrictEqual(mailer.recipients('one@team.com'), ['one@team.com']);
  assert.deepStrictEqual(mailer.recipients(''), []);
});

test('받는 사람: 한 통에 50명까지만 (Resend 상한)', () => {
  const many = Array.from({ length: 80 }, (_, i) => `m${i}@team.com`);
  assert.strictEqual(mailer.recipients(many).length, 50);
});

test('보낼 주소가 하나도 없으면 발송하지 않는다', async () => {
  const key = process.env.RESEND_API_KEY;
  process.env.RESEND_API_KEY = 'test-key';           // 스위치는 켜두고
  try {
    const r = await mailer.send('제목', '본문', { to: ['', '전화번호'] });
    assert.strictEqual(r.skipped, true, '주소가 없으면 건너뛴다');
  } finally {
    if (key === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = key;
  }
});

test('키가 없으면 조용히 건너뛴다 — 메일이 기능을 막지 않는다', async () => {
  const key = process.env.RESEND_API_KEY;
  delete process.env.RESEND_API_KEY;
  try {
    assert.strictEqual(mailer.enabled(), false);
    const r = await mailer.send('제목', '본문');
    assert.strictEqual(r.skipped, true);
  } finally {
    if (key !== undefined) process.env.RESEND_API_KEY = key;
  }
});

// ---- 맺음말의 발생 시각 ----
// 보안 메일은 본문에 시각이 없어 맺음말이 유일한 단서다. 반대로 알림 메일은
// 첫머리에 이미 신청일시·처리일시를 적으므로, 맺음말까지 붙으면 같은 시각이
// 한 통에 두 번 나온다. 받는 사람이 "둘 중 뭐가 진짜지" 하고 멈추게 된다.
test.describe('맺음말 시각', () => {
  let sink, sent = [], sending;

  test.before(async () => {
    sink = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        try { sent.push(JSON.parse(raw)); } catch { /* 본문이 아닌 요청은 버린다 */ }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end('{"id":"test"}');
      });
    });
    // 포트 번호를 직접 고르지 않는다 — 0 을 주면 OS 가 비어 있는 것을 잡아준다.
    // 미리 정해두면 그 포트가 이미 쓰이고 있을 때 이 파일 전체가 실패한다.
    await new Promise((r) => sink.listen(0, '127.0.0.1', r));

    // lib/mailer.js 는 읽는 순간 보낼 곳을 정한다. 주소를 세운 뒤 다시 읽어들인다.
    process.env.RESEND_API_URL = `http://127.0.0.1:${sink.address().port}/emails`;
    delete require.cache[MAILER];
    sending = require(MAILER);
  });

  test.after(() => { if (sink) sink.close(); });

  // 키를 켜고 한 통 보낸 뒤 가짜 서버가 받아 적은 본문을 돌려준다.
  //
  // 보내기를 두 번까지 시도한다. mailer.send 는 4초가 넘으면 스스로 끊는데
  // (로그인이 메일 때문에 늦어지지 않게 한 운영 코드의 상한이다), 테스트 파일들이
  // 병렬로 각자 서버를 띄우는 동안에는 이 localhost 왕복도 4초를 넘길 수 있다.
  // 끊긴 것과 내용이 틀린 것은 다른 문제이므로, 끊긴 경우만 한 번 더 해본다.
  async function grab(subject, text, opts) {
    const key = process.env.RESEND_API_KEY;
    process.env.RESEND_API_KEY = 'test-key';
    try {
      let last;
      for (let i = 0; i < 2; i++) {
        sent = [];
        last = await sending.send(subject, text, opts);
        if (last.ok) return sent[0];
      }
      assert.fail(`발송이 두 번 다 끊겼습니다: ${JSON.stringify(last)}`);
      return undefined;
    } finally {
      if (key === undefined) delete process.env.RESEND_API_KEY;
      else process.env.RESEND_API_KEY = key;
    }
  }

  test('보안 메일은 맺음말에 발생 시각을 적는다 (기본)', async () => {
    const m = await grab('로그인 실패', '본문', { to: 'a@b.com' });
    assert.match(m.text, /— 발생 시각: \d{4}년/);
  });

  test('본문이 시각을 이미 적었으면 맺음말에는 적지 않는다', async () => {
    const m = await grab('변경신청 승인', '처리일시: 2026년 9월 7일 오전 10:52',
      { tag: '알림', to: 'a@b.com', stamp: false });
    assert.doesNotMatch(m.text, /발생 시각/, '같은 시각이 두 번 나오면 안 된다');
    assert.match(m.text, /처리일시: 2026년 9월 7일 오전 10:52/, '본문의 시각은 그대로 둔다');
    assert.match(m.text, /자동 알림입니다/, '맺음말 자체는 남는다');
  });
});

// ---- 한국시간 표기 ----
// CLDR 42 부터 ko-KR 의 오전/오후가 AM·PM 으로 바뀌었다. 한국어 메일에 영어가
// 섞여 나가지 않도록 직접 짜므로, 경계 시각을 못 박아 둔다.
test('한국시간: 오전·오후를 한국어로 적는다', () => {
  const at = (iso) => mailer.kst(new Date(iso));
  assert.strictEqual(at('2026-09-04T17:05:00+09:00'), '2026년 9월 4일 오후 5:05');
  assert.strictEqual(at('2026-09-04T09:05:00+09:00'), '2026년 9월 4일 오전 9:05');
  assert.doesNotMatch(at('2026-09-04T17:05:00+09:00'), /AM|PM/);
});

test('한국시간: 자정과 정오를 12시로 적는다', () => {
  const at = (iso) => mailer.kst(new Date(iso));
  assert.strictEqual(at('2026-09-04T00:30:00+09:00'), '2026년 9월 4일 오전 12:30');
  assert.strictEqual(at('2026-09-04T12:00:00+09:00'), '2026년 9월 4일 오후 12:00');
});

test('한국시간: 보는 곳이 어디든 한국시간으로 적는다', () => {
  // UTC 로 9월 3일 밤이어도 한국은 이미 9월 4일 아침이다
  assert.strictEqual(mailer.kst(new Date('2026-09-03T22:10:00Z')), '2026년 9월 4일 오전 7:10');
});
