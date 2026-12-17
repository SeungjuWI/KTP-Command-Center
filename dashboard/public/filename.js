'use strict';
// 저장 파일명 조립 — 서버(제출 저장)와 팀 폼(미리보기)이 같은 규칙을 쓰도록 공유한다.
// public/ 에 두어 /assets/filename.js 로 바로 서빙되고, server.js 는 require 로 같은 파일을 쓴다.
//
// 규칙: 팀명_[텍스트·드롭다운 필드값]_항목.pdf
// 앞에 이미 들어간 조각(팀명·이름·항목명)이 뒤 값에 또 나오면 지운다.
//   예) aix / 이민기 / "(제출용) 항공권_aix_이민기" / 항공비
//       → aix_이민기_(제출용) 항공권_항공비.pdf

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FileName = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const FORBIDDEN = /[\/\\:*?"<>|]/g; // 파일시스템·드라이브 금지문자
  const WORD = 'A-Za-z0-9가-힣'; // 낱말 경계 판정용 (한글 포함)

  // 조각 하나 정리 — 금지문자 치환, 언더바·연속공백을 공백 하나로.
  // 언더바를 공백으로 바꾸는 이유: 조각 구분자가 '_' 라서, 값 안의 '_' 를 두면
  // 최종 파일명에서 조각 경계가 뭉개진다. ("항공권_aix" 가 두 조각처럼 보임)
  function sanitizeName(s) {
    return String(s == null ? '' : s)
      .replace(FORBIDDEN, '_')
      .replace(/[\s_]+/g, ' ')
      .trim();
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // 비교용 키 — 공백·괄호·대소문자 무시하고 같은 값인지 판정
  function keyOf(s) {
    return s.toLowerCase().replace(new RegExp('[^' + WORD + ']', 'g'), '');
  }

  // value 안에 이미 쓰인 조각이 낱말 단위로 들어있으면 제거.
  // 낱말 경계를 보므로 '이민기'가 '이민기획'을, 'aix'가 'aixplain'을 건드리지 않는다.
  function stripUsed(value, used) {
    let s = value;
    for (const t of used) {
      if (t.length < 2) continue; // 한 글자는 오탐 위험 — 건너뜀
      const re = new RegExp('(^|[^' + WORD + '])' + escapeRe(t) + '(?![' + WORD + '])', 'gi');
      s = s.replace(re, '$1 ');
    }
    return s
      .replace(/[(\[{]\s*[)\]}]/g, ' ') // 내용이 빠져 껍데기만 남은 괄호 제거
      .replace(/\s+/g, ' ')
      .replace(/^[\s_·\-]+|[\s_·\-]+$/g, '')
      .trim();
  }

  // { team, values[], category } → [{ text, label }]
  // 살아남은 조각마다 "어느 칸에서 온 값인지" 라벨을 달아 돌려준다.
  // 팀 폼이 파일명 미리보기에 자리 이름을 같이 보여주는 데 쓴다.
  // (labels 는 values 와 같은 순서. 없으면 라벨 없이 동작 — build 결과는 그대로다)
  function buildParts(opts) {
    const o = opts || {};
    const rawCat = sanitizeName(o.category);
    const category = rawCat.replace(/\s+/g, ''); // 항목명은 붙여 씀: 'AI 툴 비용' → 'AI툴비용'
    const out = [];
    const used = [];

    const add = (raw, label) => {
      const v = stripUsed(sanitizeName(raw), used);
      if (!v) return;
      const k = keyOf(v);
      if (!k || out.some((p) => keyOf(p.text) === k)) return; // 앞 조각과 같은 값이면 생략
      out.push({ text: v, label: label || '' });
      used.push(v);
    };

    add(o.team, '팀명');
    // 항목명은 맨 뒤에 딱 한 번만. 중간 값에 또 나오면 지우려고 미리 등록해 둔다.
    if (category) used.push(rawCat, category);
    const labels = o.labels || [];
    (o.values || []).forEach((v, i) => add(v, labels[i]));
    if (category) out.push({ text: category, label: '제출항목' });

    return out;
  }

  // { team, values[], category } → '팀명_값_값_항목.pdf'
  // values 는 텍스트·드롭다운 필드값 (빈 값은 자동 생략, 필드 정의 순서대로)
  function build(opts) {
    const o = opts || {};
    return (
      buildParts(o).map((p) => p.text).join('_') + (o.ext == null ? '.pdf' : o.ext)
    );
  }

  return { build, buildParts, sanitizeName };
});
