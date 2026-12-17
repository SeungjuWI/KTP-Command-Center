/* 맨 위로 버튼 — 오른쪽 아래에 떠 있다가, 600px 넘게 내려가면 나타난다 (사무국 · 팀 화면 공통).
   스크롤 이벤트 대신 페이지 위쪽 600px 지점에 둔 표시점이 화면에서 벗어났는지(IntersectionObserver)로 판단한다.
   누르면 맨 위로 부드럽게 이동 — "동작 줄이기" 설정이면 바로 이동한다. */
(function () {
  const SHOW_AFTER = 600;
  function init() {
    if (document.querySelector(".to-top")) return;
    const mark = document.createElement("div");
    mark.className = "to-top-mark";
    mark.style.top = SHOW_AFTER + "px";
    mark.setAttribute("aria-hidden", "true");

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "to-top";
    btn.setAttribute("aria-label", "맨 위로");
    btn.title = "맨 위로";
    btn.innerHTML =
      '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>';
    btn.addEventListener("click", () => {
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.scrollTo({ top: 0, behavior: reduce ? "auto" : "smooth" });
    });

    document.body.append(mark, btn);
    // 표시점이 화면 위로 사라지면(= 600px 넘게 내려감) 버튼을 보인다
    new IntersectionObserver(([e]) => {
      const show = !e.isIntersecting && e.boundingClientRect.top < 0;
      btn.classList.toggle("show", show);
      btn.tabIndex = show ? 0 : -1;
    }).observe(mark);
    btn.tabIndex = -1;
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
