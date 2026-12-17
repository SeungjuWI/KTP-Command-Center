'use strict';
// 증빙 PDF 합치기 — 팀이 체크리스트 자료마다 따로 올린 PDF 를 제출 순간 한 파일로 묶는다.
// 합친 파일은 기존 증빙 한 건과 똑같이 올라가므로(Blob → 구글드라이브, 파일명 규칙 그대로)
// 서버는 자료별 쪽 수(layout)만 함께 받아 둔다 — 나중에 자료 하나만 바꿔 다시 합칠 때 쓴다.
//
// 라이브러리는 @cantoo/pdf-lib (pdf-lib 포크, MIT) — 원본 pdf-lib 는 암호화된 PDF 를
// 풀지 못해 합치면 쪽이 깨진다. 은행 거래내역·민원 증명서는 "열람 암호 없이 수정만 막은"
// PDF 가 흔해서, 빈 암호로 풀어 합칠 수 있는 포크를 쓴다.
// 600KB 라 페이지를 열 때가 아니라 처음 파일을 올릴 때 불러온다.
//
//   PdfMerge.inspect(bytes) → { pages, encrypted }   올릴 때 검사 (못 합칠 파일을 미리 거른다)
//   PdfMerge.merge([bytes]) → Uint8Array             제출할 때 합치기 (넘긴 순서대로)
//   PdfMerge.rebuild(합본, layout, 교체) → { bytes, layout }   자료 하나만 바꿔 다시 합치기
//   PdfMerge.extract(합본, layout, i) → Uint8Array    자료 하나의 쪽만 떼어 오기 (반복 서류)
//
// 오류는 e.code 로 구분한다: PDF_BROKEN · PDF_PASSWORD · PDF_EMPTY · PDF_LAYOUT · PDF_LIB

(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PdfMerge = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const SRC = '/assets/vendor/pdf-lib.min.js';
  const IN_NODE = typeof module === 'object' && module.exports && typeof require === 'function';
  let libP = null;

  function fail(code, message) {
    const e = new Error(message);
    e.code = code;
    return e;
  }

  function lib() {
    if (IN_NODE) return Promise.resolve(require('./vendor/pdf-lib.min.js'));
    if (root.PDFLib) return Promise.resolve(root.PDFLib);
    if (!libP) {
      libP = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = SRC;
        s.onload = () =>
          root.PDFLib ? resolve(root.PDFLib) : reject(fail('PDF_LIB', 'PDF 도구를 불러오지 못했습니다.'));
        s.onerror = () => {
          libP = null; // 다음에 다시 시도할 수 있게
          reject(fail('PDF_LIB', 'PDF 도구를 불러오지 못했습니다. 인터넷 연결을 확인하고 다시 시도해주세요.'));
        };
        document.head.appendChild(s);
      });
    }
    return libP;
  }

  // 암호화 여부를 먼저 보고, 잠겨 있으면 빈 암호로 푼다. 열람 암호가 걸려 있으면 못 연다.
  async function open(L, bytes) {
    let doc;
    try {
      doc = await L.PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
    } catch (e) {
      throw fail('PDF_BROKEN', 'PDF 파일을 읽지 못했습니다.');
    }
    const encrypted = !!doc.isEncrypted;
    if (encrypted) {
      try {
        doc = await L.PDFDocument.load(bytes, { password: '', updateMetadata: false });
      } catch (e) {
        throw fail('PDF_PASSWORD', '열 때 암호가 필요한 PDF 입니다.');
      }
    }
    if (!doc.getPageCount()) throw fail('PDF_EMPTY', '쪽이 없는 PDF 입니다.');
    return { doc, encrypted };
  }

  async function inspect(bytes) {
    const L = await lib();
    const { doc, encrypted } = await open(L, bytes);
    return { pages: doc.getPageCount(), encrypted };
  }

  async function merge(list) {
    if (!list || !list.length) throw fail('PDF_EMPTY', '합칠 PDF 가 없습니다.');
    const L = await lib();
    const out = await L.PDFDocument.create();
    for (const bytes of list) {
      const { doc } = await open(L, bytes);
      const pages = await out.copyPages(doc, doc.getPageIndices());
      pages.forEach((p) => out.addPage(p));
    }
    return out.save();
  }

  // 자료 하나만 바꿔 다시 합치기. 제출 기록에는 합본 한 개와 자료별 쪽 수(layout)만 남아 있다.
  // 합본에서 안 바꾸는 자료의 쪽은 그대로 떼어 오고, 바꾸는 자리(repl[i])에만 새 파일을 끼운다.
  //   layout: [{ id, label, pages }]  합친 순서대로
  //   repl:   layout 과 같은 길이. 바꿀 자리는 PDF 바이트, 그대로 둘 자리는 null
  // → { bytes, layout }  (바꾼 자리의 쪽 수가 고쳐진 layout — 다음 교체의 기준)
  async function rebuild(oldBytes, layout, repl) {
    if (!repl || !repl.some(Boolean)) throw fail('PDF_EMPTY', '바꿀 자료를 하나 이상 골라주세요.');
    const L = await lib();
    const { doc: old } = await open(L, oldBytes);
    const want = layout.reduce((a, d) => a + d.pages, 0);
    // 쪽 수가 안 맞으면 어느 쪽이 어느 자료인지 알 수 없다 — 엉뚱한 쪽을 떼느니 멈춘다
    if (old.getPageCount() !== want)
      throw fail('PDF_LAYOUT', '제출된 PDF 의 쪽 수가 기록과 달라 자료를 나눌 수 없습니다.');
    const out = await L.PDFDocument.create();
    const next = [];
    let at = 0;
    for (let i = 0; i < layout.length; i++) {
      const d = layout[i];
      let src, idx;
      if (repl[i]) {
        src = (await open(L, repl[i])).doc;
        idx = src.getPageIndices();
      } else {
        src = old;
        idx = Array.from({ length: d.pages }, (_, n) => at + n);
      }
      (await out.copyPages(src, idx)).forEach((p) => out.addPage(p));
      next.push({ ...d, pages: idx.length });
      at += d.pages;
    }
    return { bytes: await out.save(), layout: next };
  }

  // 합본에서 자료 하나(layout[index])의 쪽만 떼어 새 PDF 로 — 반복 서류 자동 불러오기에 쓴다.
  // 쪽 수가 기록과 다르면 엉뚱한 서류를 붙이게 되므로 rebuild 와 같은 이유로 멈춘다.
  async function extract(oldBytes, layout, index) {
    const L = await lib();
    const { doc: old } = await open(L, oldBytes);
    const want = layout.reduce((a, d) => a + d.pages, 0);
    if (old.getPageCount() !== want || !layout[index])
      throw fail('PDF_LAYOUT', '제출된 PDF 의 쪽 수가 기록과 달라 자료를 나눌 수 없습니다.');
    const at = layout.slice(0, index).reduce((a, d) => a + d.pages, 0);
    // 저장 시각을 박지 않는다 — 서버가 조각(?part=)마다 다시 떼는데, 초가 바뀌어 바이트가
    // 달라지면 서로 다른 PDF 의 조각이 이어 붙어 파일이 깨진다. 몇 번을 떼도 같은 바이트여야 한다.
    const out = await L.PDFDocument.create({ updateMetadata: false });
    const idx = Array.from({ length: layout[index].pages }, (_, n) => at + n);
    (await out.copyPages(old, idx)).forEach((p) => out.addPage(p));
    return out.save();
  }

  return { inspect, merge, rebuild, extract, preload: lib };
});
