'use strict';
// 사무국 상단바 알림 — 처리할 일을 종류별로 한 줄씩 요약한다.
// 화면은 이미 있는 API(권한 요청 · 변경신청 · 명단 변경 · 미답변 질문 · 증빙 목록)를
// 그대로 모아 여기로 넘기고, 여기서는 "몇 건 · 가장 최근 것 · 얼마 전" 만 계산한다.
// public/ 에 두어 /assets/admin-noti.js 로 서빙되고, 테스트는 require 로 같은 파일을 쓴다.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AdminNoti = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const DAY = 864e5;
  const RECENT_DAYS = 7; // "새 증빙" 으로 보여줄 기간
  const KST = 9 * 3600e3;

  const REQ_KIND = {
    add: '팀원 추가', update: '팀원 정보 수정', delete: '팀원 삭제',
    budget: '사업비 계획서 수정',
  };
  const ROSTER_ACT = { add: '추가', update: '수정', delete: '삭제' };

  const ms = (v) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) ? t : 0; };
  const newest = (rows, at) => rows.slice().sort((a, b) => ms(at(b)) - ms(at(a)))[0];
  const more = (n) => (n > 1 ? ` 외 ${n - 1}건` : '');

  // "방금 · 12분 전 · 3시간 전 · 2일 전", 일주일이 넘으면 날짜
  function ago(v, now) {
    const t = ms(v);
    if (!t) return '';
    const d = Math.max(0, now - t);
    if (d < 60e3) return '방금';
    if (d < 3600e3) return `${Math.floor(d / 60e3)}분 전`;
    if (d < DAY) return `${Math.floor(d / 3600e3)}시간 전`;
    if (d < RECENT_DAYS * DAY) return `${Math.floor(d / DAY)}일 전`;
    const k = new Date(t + KST);
    return `${k.getUTCMonth() + 1}월 ${k.getUTCDate()}일`;
  }

  // 순서 = 사무국이 결정해야 하는 것 → 확인만 하면 되는 것
  function summarize(o) {
    const now = o.now || Date.now();
    const teamName = o.teamName || String;
    const catLabel = o.catLabel || String;
    const items = [];
    // 한 건씩 — 오른쪽 아래 팝업이 이전 목록과 비교해 새로 생긴 것만 띄운다
    const events = [];
    const ev = (o) => events.push(o);

    // 변경신청 검토는 [사업비 관리] › 검토 대기에서 한다 — 알림도 그리로 보낸다
    const plans = (o.plans || []).filter((p) => p.status === 'submitted');
    plans.forEach((p) => ev({
      id: `plan:${p.id}`, tab: 'budgetmgmt', icon: 'edit', title: '사업(협약)변경신청',
      text: `${p.teamName} 팀이 변경신청서를 제출했어요`, at: p.submittedAt,
    }));
    if (plans.length) {
      const p = newest(plans, (x) => x.submittedAt);
      items.push({
        key: 'plan', tab: 'budgetmgmt', icon: 'edit', title: '사업(협약)변경신청',
        state: '검토 대기', count: plans.length, act: true,
        detail: `${p.teamName} 팀 신청${more(plans.length)}`, ago: ago(p.submittedAt, now),
      });
    }

    const reqs = (o.requests || []).filter((r) => r.status === 'pending');
    reqs.forEach((r) => ev({
      id: `req:${r.id}`, tab: 'teams', icon: 'lock', title: '변경 권한 요청',
      text: `${r.teamName} 팀 · ${REQ_KIND[r.kind] || '변경'}${r.kind !== 'budget' && r.memberName ? ` (${r.memberName})` : ''}`,
      at: r.createdAt,
    }));
    if (reqs.length) {
      const r = newest(reqs, (x) => x.createdAt);
      items.push({
        key: 'request', tab: 'teams', icon: 'lock', title: '변경 권한 요청',
        state: '승인 대기', count: reqs.length, act: true,
        detail: `${r.teamName} 팀 · ${REQ_KIND[r.kind] || '변경'}${more(reqs.length)}`,
        ago: ago(r.createdAt, now),
      });
    }

    const qna = o.qna || {};
    // 미답변은 개수만 온다 — 개수 자리마다 id 를 주면 2→3 으로 늘 때 'qna:3' 하나만 새것이 된다
    if (qna.on) for (let k = 1; k <= (qna.pending || 0); k++) {
      ev({ id: `qna:${k}`, tab: 'qna', icon: 'chat', title: '새 질문', text: '팀이 질문을 올렸어요. 답변을 기다리고 있어요', at: null });
    }
    if (qna.on && qna.pending > 0) {
      items.push({
        key: 'qna', tab: 'qna', icon: 'chat', title: '미답변 질문',
        state: '답변 대기', count: qna.pending, act: true,
        detail: '팀이 답변을 기다리고 있어요', ago: '',
      });
    }

    const roster = o.roster || {};
    (roster.events || []).forEach((e) => ev({
      id: `roster:${e.id}`, tab: 'teams', icon: 'users', title: '팀 명단 변경',
      text: `${e.teamName} 팀 · ${e.memberName || '팀원'} ${ROSTER_ACT[e.action] || '변경'}`, at: e.at,
    }));
    if (roster.count > 0) {
      const e = newest(roster.events || [], (x) => x.at);
      items.push({
        key: 'roster', tab: 'teams', icon: 'users', title: '팀 명단 변경',
        state: '확인 전', count: roster.count, act: true,
        detail: e
          ? `${e.teamName} 팀 · ${e.memberName || '팀원'} ${ROSTER_ACT[e.action] || '변경'}${more(roster.count)}`
          : `${roster.count}건`,
        ago: e ? ago(e.at, now) : '',
      });
    }

    const recent = (o.submissions || []).filter((s) =>
      s.status === 'submitted' && now - ms(s.submitted_at) < RECENT_DAYS * DAY);
    const subText = (s) => [teamName(s.team_id), catLabel(s.category_id), s.person_name].filter(Boolean).join(' · ');
    recent.forEach((s) => ev({
      id: `sub:${s.id}`, tab: 'archive', icon: 'upload', title: '새 증빙', text: subText(s), at: s.submitted_at,
    }));
    if (recent.length) {
      const s = newest(recent, (x) => x.submitted_at);
      const fresh = recent.filter((x) => ms(x.submitted_at) > (o.seenAt || 0)).length;
      items.push({
        key: 'subs', tab: 'archive', icon: 'upload', title: '새 증빙',
        state: `최근 ${RECENT_DAYS}일`, count: recent.length, fresh, act: false,
        detail: subText(s) + more(recent.length),
        ago: ago(s.submitted_at, now),
      });
    }

    // 배지 = 처리할 일 전부 + 마지막으로 열어본 뒤 새로 온 증빙
    const badge = items.reduce((n, i) => n + (i.act ? i.count : i.fresh || 0), 0);
    return { items, badge, events };
  }

  // 이전에 본 id 묶음과 비교해 새로 생긴 것만. prev 가 없으면(첫 로드) 기준선만 잡고 아무것도 안 띄운다.
  function fresh(prev, events) {
    if (!prev) return [];
    return (events || []).filter((e) => !prev.has(e.id));
  }

  return { summarize, fresh, ago, RECENT_DAYS };
});
