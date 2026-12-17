'use strict';

// 경량 보안 알림 메일러.
// RESEND_API_KEY 가 설정돼 있으면 Resend API(https://resend.com)로 발송,
// 없으면 조용히 건너뛴다(메일 실패가 로그인/보안 기능을 절대 막지 않도록).
//   ALERT_EMAIL : 수신 주소 (기본 ktechpioneers.contact@gmail.com)
//   ALERT_FROM  : 발신 주소 (기본 Resend 테스트 도메인 onboarding@resend.dev)
//
// ⚠️ 발신 주소가 Resend 테스트 도메인(onboarding@resend.dev)인 동안에는
//    Resend 계정 주인의 메일함으로만 배달된다. 팀에게 보내는 알림(승인·보완요청)이
//    실제로 도착하게 하려면 Resend 에서 도메인을 인증하고 ALERT_FROM 을 그 도메인
//    주소로 바꿔야 한다. 그때까지 팀 메일은 조용히 실패한다(화면 알림은 정상).

const TO = process.env.ALERT_EMAIL || 'ktechpioneers.contact@gmail.com';
const FROM = process.env.ALERT_FROM || 'onboarding@resend.dev';
// 보내는 곳. 테스트에서만 바꿔 끼운다 — 실제 운영에서는 건드리지 않는다.
const API = process.env.RESEND_API_URL || 'https://api.resend.com/emails';

function enabled() {
  return !!process.env.RESEND_API_KEY;
}

// 한국시간 문자열 — "2026년 9월 4일 오후 5:05"
//
// dateStyle/timeStyle 에 맡기지 않고 직접 짠다. CLDR 42 부터 한국어 오전/오후가
// 'AM'·'PM' 으로 바뀌어, 서버(Node)에서 찍으면 "2026. 9. 4. PM 5:05" 가 나온다.
// 받는 사람은 한국어 메일에서 영어 AM/PM 을 볼 이유가 없다.
function kst(d = new Date()) {
  const p = {};
  new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Seoul', hour12: false,
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: '2-digit',
  }).formatToParts(d).forEach((x) => { p[x.type] = x.value; });
  const h24 = Number(p.hour) % 24;              // 자정은 24 가 아니라 0 이다
  const ampm = h24 < 12 ? '오전' : '오후';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${p.year}년 ${Number(p.month)}월 ${Number(p.day)}일 ${ampm} ${h12}:${p.minute}`;
}

// 받는 사람 목록 정리 — 문자열 하나든 배열이든 받아 중복·빈 값·모양이 아닌 것을 걸러낸다.
// (팀 명단에서 긁어온 주소를 그대로 넘기므로 여기서 한 번 거른다)
function recipients(to) {
  const list = Array.isArray(to) ? to : [to];
  const seen = new Set();
  return list
    .map((v) => String(v == null ? '' : v).trim())
    .filter((v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v))
    .filter((v) => {
      const k = v.toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .slice(0, 50); // Resend 한 통의 수신자 상한
}

// opts.tag  제목 앞에 붙는 말머리와 맺음말의 성격. 기본은 '보안'.
//           로그인·비밀번호 같은 보안 사건이 아닌 알림(예: 사업계획 변경신청)은
//           '알림' 으로 보내 받는 사람이 제목만 보고 갈라낼 수 있게 한다.
// opts.to   받는 사람. 생략하면 사무국(ALERT_EMAIL). 팀에게 보내는 알림만 채워 쓴다.
// opts.stamp 맺음말에 발생 시각을 붙일지. 기본은 붙인다 — 보안 메일은 본문에 시각이
//           없어 이 줄이 유일한 단서다. 첫머리에 신청일시·처리일시를 이미 적는
//           알림 메일만 false 로 꺼서 같은 시각이 두 번 나오지 않게 한다.
async function send(subject, text, opts) {
  const tag = (opts && opts.tag) || '보안';
  const stamp = !opts || opts.stamp !== false;
  const to = recipients((opts && opts.to) || TO);
  if (!to.length) return { ok: false, skipped: true }; // 보낼 주소가 없다
  // '보안알림' 과 '알림' — 말머리가 겹쳐 "알림알림" 이 되지 않게 한 번만 붙인다
  const sender = tag === '보안' ? 'KTP 보안알림' : `KTP ${tag}`;
  const kindKo = tag === '보안' ? '보안 알림' : tag;
  if (!enabled()) return { ok: false, skipped: true };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 4000); // 메일 지연이 로그인을 막지 않도록 4초 상한
  try {
    const r = await fetch(API, {
      method: 'POST',
      signal: ac.signal,
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: `${sender} <${FROM}>`,
        to,
        subject: `[KTP ${tag}] ${subject}`,
        text: `${text}\n${stamp ? `\n— 발생 시각: ${kst()}` : ''}\n`
          + `이 메일은 국내유입지원금 관리 시스템의 자동 ${kindKo}입니다.`,
      }),
    });
    if (!r.ok) return { ok: false, error: `HTTP ${r.status}` };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { send, enabled, kst, recipients, TO };