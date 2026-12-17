'use strict';
// 금액 표기 유틸 — 서버(제출 검증 메시지)와 팀 폼(실시간 표시)이 같은 규칙을 쓰도록 공유한다.
// public/ 에 두어 /assets/won.js 로 서빙되고, server.js 는 require 로 같은 파일을 쓴다.
//
//   won(4000000)   → "4,000,000원"
//   koWon(4000000) → "사백만원"
//   wonFull(4000000) → "4,000,000원(사백만원)"
//
// 숫자만 보면 0의 개수를 세게 되어 400만/4000만을 헷갈리기 쉬워, 한글 표기를 함께 보여준다.

(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.WonText = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const D = ['', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
  const SMALL = ['', '십', '백', '천'];
  const BIG = ['', '만', '억', '조', '경'];

  const won = (n) => Number(n || 0).toLocaleString('ko-KR') + '원';

  // 4자리씩 끊어 만·억·조 단위를 붙인다. 금액 표기 관례대로 '일'을 생략하지 않는다.
  // (일백만원 · 일만오천원 — 수표·영수증에서 쓰는 방식)
  function koWon(n) {
    let v = Math.floor(Math.abs(Number(n) || 0));
    if (v === 0) return '영원';
    let out = '';
    let group = 0;
    while (v > 0) {
      const chunk = v % 10000;
      if (chunk) {
        let g = '';
        let x = chunk;
        let i = 0;
        while (x > 0) {
          const d = x % 10;
          if (d) g = D[d] + SMALL[i] + g;
          x = Math.floor(x / 10);
          i++;
        }
        out = g + BIG[group] + out;
      }
      v = Math.floor(v / 10000);
      group++;
    }
    return (Number(n) < 0 ? '마이너스 ' : '') + out + '원';
  }

  // 숫자 + 한글을 함께. 0이거나 값이 없으면 숫자만.
  function wonFull(n) {
    const num = Number(n);
    if (!Number.isFinite(num) || num === 0) return won(num || 0);
    return `${won(num)}(${koWon(num)})`;
  }

  return { won, koWon, wonFull };
});
