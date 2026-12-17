'use strict';
// 반복 서류 자동 불러오기 — 법인계좌사본·사업자등록증·해외 거주증명서처럼 항목마다 또 내는 서류.
// 팀이 전에 낸 합본(제출 1건)에는 자료별 쪽 수(data._docs)가 남아 있다. 같은 재사용 키의
// 자료를 찾아 그 쪽 범위를 알려주면, 화면이 합본을 받아 그 쪽만 떼어(PdfMerge.extract) 붙인다.
// 따로 서류함을 두지 않으니 저장소·권한이 늘지 않는다.
//
//   DocReuse.findSource(subs, item, { person }) → { sub, index, from, pages } | null
//     subs  : 이 팀의 제출 기록 (/api/t/:token/submissions 그대로)
//     item  : 체크리스트 자료 { label, reuse, reusePer }
//     person: 대상자별 자료(reusePer='person')일 때 지금 카드의 이름
//
// 브라우저(team.js)와 테스트가 같은 코드를 쓴다.

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DocReuse = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // "법인 계좌사본" · "법인계좌사본" 을 같게 본다
  const norm = (s) => String(s == null ? '' : s).replace(/\s+/g, '').toLowerCase();

  // 반려된 건은 쓰지 않는다. 보완 요청 건은 정상 건이 하나도 없을 때만, 그리고 보완 사유에
  // 그 서류가 적혀 있지 않을 때만 쓴다 — 보완 사유는 대개 다른 서류(보딩패스·금액)인데,
  // 예전엔 보완 건을 통째로 빼서 보완 건밖에 없는 팀은 통장사본을 못 불러왔다(운영 문의 2026-11).
  const alive = (s) => s && !s.superseded_at && s.status !== 'rejected';
  const clean = (s) => s.status !== 'needs_fix';
  // 자료마다 보완 사유에서 찾아볼 말 — 계좌사본은 "통장"·"계좌" 로도 적는다
  const wordsOf = (item) => {
    const w = [norm(item.label), norm(item.reuse)];
    if (/계좌|통장/.test(item.label + item.reuse)) w.push('계좌', '통장');
    if (/거주/.test(item.label + item.reuse)) w.push('거주');
    return w.filter(Boolean);
  };
  const blamed = (s, item) => {
    const why = norm(s.fix_reason);
    return !!why && wordsOf(item).some((w) => why.includes(w));
  };

  // 합본 속 자료가 이 재사용 키의 자료인가.
  // 키를 남기기 전에 낸 기록은 자료명으로 맞춘다 (운영 중인 법인계좌사본이 바로 잡히게).
  function sameDoc(d, item) {
    const key = norm(item.reuse);
    if (d.reuse) return norm(d.reuse) === key;
    const label = norm(d.label);
    return label === key || label === norm(item.label);
  }

  function findSource(subs, item, opts) {
    if (!item || !item.reuse) return null;
    const perPerson = item.reusePer === 'person';
    const person = norm(opts && opts.person);
    if (perPerson && !person) return null;
    const newest = (a, b) => String(b.submitted_at || '').localeCompare(String(a.submitted_at || ''));
    const mine = (subs || [])
      .filter(alive)
      .filter((s) => !perPerson || norm(s.person_name) === person);
    // 정상 건(최신순) 다음에 보완 건(최신순) — 정상 건에서 찾으면 보완 건은 보지 않는다
    const list = mine.filter(clean).sort(newest)
      .concat(mine.filter((s) => !clean(s) && !blamed(s, item)).sort(newest));
    for (const s of list) {
      const docs = s.data && Array.isArray(s.data._docs) ? s.data._docs : null;
      if (!docs) continue;
      let from = 0;
      for (let i = 0; i < docs.length; i++) {
        const d = docs[i];
        if (sameDoc(d, item) && d.pages > 0) return { sub: s, index: i, from, pages: d.pages };
        from += Number(d.pages) || 0;
      }
    }
    return null;
  }

  return { findSource, norm };
});
