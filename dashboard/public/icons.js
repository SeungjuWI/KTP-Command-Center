'use strict';

/* 공용 모노라인 아이콘 세트.
   이모지 대신 currentColor 기반 인라인 SVG를 써서 색·크기를 CSS로 제어한다.
   admin.js / team.js 보다 먼저 로드되어 window.ICONS / window.catIcon 을 노출한다. */
(function () {
  const svg = (inner, sw) =>
    `<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" ` +
    `stroke-width="${sw || 2.2}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
  // 채움(fill) 스타일 아이콘
  const fsvg = (inner) => `<svg class="ic" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">${inner}</svg>`;

  const ICONS = {
    // 카테고리 (채움 스타일)
    airfare: fsvg('<path fill-rule="evenodd" d="M16.48 14h4.02a2.5 2.5 0 1 0 0-5H6.618a1 1 0 0 1-.894-.553l-.448-.894A1 1 0 0 0 4.382 7H2.517a1 1 0 0 0-.92 1.394l2.143 5a1 1 0 0 0 .92.606h3.863a1 1 0 0 1 .928 1.371L8.55 17.63A1 1 0 0 0 9.477 19h2.042a1 1 0 0 0 .781-.375l3.4-4.25a1 1 0 0 1 .78-.375M9.5 8h4.75L12.3 5.4a1 1 0 0 0-.8-.4H9.618a1 1 0 0 0-.894 1.447z" clip-rule="evenodd"/>'),
    stay: fsvg('<path d="M10 19v-5h4v5c0 .55.45 1 1 1h3c.55 0 1-.45 1-1v-7h1.7c.46 0 .68-.57.33-.87L12.67 3.6c-.38-.34-.96-.34-1.34 0l-8.36 7.53c-.34.3-.13.87.33.87H5v7c0 .55.45 1 1 1h3c.55 0 1-.45 1-1"/>'),
    office: fsvg('<path fill-rule="evenodd" d="M0 2a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v22h-6v-3a2 2 0 1 0-4 0v3H0zm17.5 8H22a2 2 0 0 1 2 2v12h-6.5zM4 3a1 1 0 0 0-1 1v2.5a1 1 0 0 0 1 1h1.5a1 1 0 0 0 1-1V4a1 1 0 0 0-1-1zm5.5 1a1 1 0 0 1 1-1H12a1 1 0 0 1 1 1v2.5a1 1 0 0 1-1 1h-1.5a1 1 0 0 1-1-1zM4 11.5a1 1 0 0 0-1 1V15a1 1 0 0 0 1 1h1.5a1 1 0 0 0 1-1v-2.5a1 1 0 0 0-1-1zm5.5 1a1 1 0 0 1 1-1H12a1 1 0 0 1 1 1V15a1 1 0 0 1-1 1h-1.5a1 1 0 0 1-1-1z" clip-rule="evenodd"/>'),
    aitool: fsvg('<path d="M13.343 2A6 6 0 0 0 21 9.657V21a1 1 0 0 1-1 1H6.5A3.5 3.5 0 0 1 3 18.5V5a3 3 0 0 1 3-3zM6.5 17a1.5 1.5 0 0 0 0 3H19v-3zM18.53.33a.507.507 0 0 1 .94 0l.254.61a4.37 4.37 0 0 0 2.25 2.327l.718.32a.53.53 0 0 1 0 .962l-.76.338a4.36 4.36 0 0 0-2.218 2.25l-.247.566a.506.506 0 0 1-.934 0l-.246-.565a4.36 4.36 0 0 0-2.22-2.251l-.76-.338a.53.53 0 0 1 0-.963l.718-.32A4.37 4.37 0 0 0 18.276.942z"/>'),

    // 상태
    check: svg('<polyline points="20 6.5 9.5 17 4 11.5"/>', 2.8),
    checkFill: fsvg('<path d="m9.55 15.15l8.475-8.475q.3-.3.7-.3t.7.3t.3.713t-.3.712l-9.175 9.2q-.3.3-.7.3t-.7-.3L4.55 13q-.3-.3-.288-.712t.313-.713t.713-.3t.712.3z"/>'),
    alert: svg('<path d="M12 4 2.7 20h18.6L12 4Z"/><line x1="12" y1="10.5" x2="12" y2="14.5"/><circle cx="12" cy="17.2" r=".9" fill="currentColor" stroke="none"/>', 2.2),
    dash: svg('<line x1="7" y1="12" x2="17" y2="12"/>', 2.8),

    // UI
    copy: svg('<rect x="9" y="9" width="11.5" height="11.5" rx="2"/><path d="M5.5 15H5a1.7 1.7 0 0 1-1.7-1.7V5a1.7 1.7 0 0 1 1.7-1.7h8.3A1.7 1.7 0 0 1 15 5v.5"/>'),
    refresh: svg('<path d="M20 11a8 8 0 1 0-.9 4.7"/><polyline points="20 4.5 20 11 13.5 11"/>'),
    external: svg('<path d="M14 4.5h5.5V10"/><path d="M19.5 4.5 11 13"/><path d="M18 13.5v5A1.5 1.5 0 0 1 16.5 20h-9A1.5 1.5 0 0 1 6 18.5v-9A1.5 1.5 0 0 1 7.5 8h5"/>'),
    trash: svg('<path d="M4.5 6.5h15"/><path d="M9 6.5V4.8a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v1.7"/><path d="M6.5 6.5 7.4 19a1.3 1.3 0 0 0 1.3 1.2h6.6a1.3 1.3 0 0 0 1.3-1.2l.9-12.5"/>'),
    logout: svg('<path d="M9.5 20.5H6A1.7 1.7 0 0 1 4.3 18.8V5.2A1.7 1.7 0 0 1 6 3.5h3.5"/><polyline points="15.5 16.5 20 12 15.5 7.5"/><line x1="20" y1="12" x2="9.5" y2="12"/>'),
    file: `<svg class="ic" viewBox="0 0 512 512" fill="currentColor" aria-hidden="true"><path d="M428 224H288a48 48 0 0 1-48-48V36a4 4 0 0 0-4-4h-92a64 64 0 0 0-64 64v320a64 64 0 0 0 64 64h224a64 64 0 0 0 64-64V228a4 4 0 0 0-4-4"/><path d="M419.22 188.59L275.41 44.78a2 2 0 0 0-3.41 1.41V176a16 16 0 0 0 16 16h129.81a2 2 0 0 0 1.41-3.41"/></svg>`,
    link: svg('<path d="M10 13.5a3.5 3.5 0 0 0 5 0l2.5-2.5a3.5 3.5 0 0 0-5-5L11 7.5"/><path d="M14 10.5a3.5 3.5 0 0 0-5 0L6.5 13a3.5 3.5 0 0 0 5 5l1.5-1.5"/>'),
    user: svg('<circle cx="12" cy="8" r="3.4"/><path d="M5.7 20a6.3 6.3 0 0 1 12.6 0"/>'),
    mail: svg('<rect x="3.5" y="5.5" width="17" height="13" rx="2.5"/><path d="M4.5 7.5 12 12.5l7.5-5"/>'),
    lock: svg('<rect x="4.8" y="10.5" width="14.4" height="9.5" rx="2.2"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>'),
    eye: svg('<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>'),
    eyeoff: svg('<path d="M9.9 5.8A9.6 9.6 0 0 1 12 5.5c6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-3 3.6M6.4 7.4A17 17 0 0 0 2.5 12S6 18.5 12 18.5a9.3 9.3 0 0 0 3.7-.7"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/><line x1="3.5" y1="3.5" x2="20.5" y2="20.5"/>'),

    // 워크스페이스 · 질의응답
    upload: svg('<path d="M4.5 15.5v3A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-3"/><polyline points="8 8.5 12 4.5 16 8.5"/><line x1="12" y1="4.5" x2="12" y2="15"/>'),
    download: svg('<path d="M4.5 15.5v3A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-3"/><polyline points="8 11 12 15 16 11"/><line x1="12" y1="4.5" x2="12" y2="15"/>'),
    list: svg('<line x1="9" y1="6.5" x2="20" y2="6.5"/><line x1="9" y1="12" x2="20" y2="12"/><line x1="9" y1="17.5" x2="20" y2="17.5"/><circle cx="4.6" cy="6.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.6" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="4.6" cy="17.5" r="1.2" fill="currentColor" stroke="none"/>'),
    chat: svg('<path d="M20.5 12.5a7.5 7.5 0 0 1-10.9 6.7L4.5 20.5l1.4-4.9A7.5 7.5 0 1 1 20.5 12.5Z"/>'),
    search: svg('<circle cx="11" cy="11" r="6.5"/><line x1="15.8" y1="15.8" x2="20.5" y2="20.5"/>'),
    pin: svg('<path d="M14.5 3.5 20.5 9.5"/><path d="M16.2 5.2 9.9 7.6a2 2 0 0 0-.8.5l-3 3a1 1 0 0 0 0 1.4l5.4 5.4a1 1 0 0 0 1.4 0l3-3a2 2 0 0 0 .5-.8l2.4-6.3"/><line x1="8.5" y1="15.5" x2="4" y2="20"/>'),
    image: svg('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="10" r="1.7"/><path d="m4.5 17.5 4.3-4.3a1.5 1.5 0 0 1 2.1 0l3 3"/><path d="m14.2 14.7 1.6-1.6a1.5 1.5 0 0 1 2.1 0l1.6 1.6"/>'),
    send: svg('<path d="M20.5 3.5 3.5 10.2l6.6 2.7 2.7 6.6Z"/><line x1="10.1" y1="12.9" x2="20.5" y2="3.5"/>'),
    plus: svg('<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>', 2.6),
    back: svg('<polyline points="14 5.5 7.5 12 14 18.5"/>', 2.6),
    forward: svg('<polyline points="10 5.5 16.5 12 10 18.5"/>', 2.6),
    // 사업비 관리 — 끈으로 묶은 돈주머니
    pouch: svg('<path d="M9.2 3.5h5.6l-1.6 3.2h-2.4Z"/><path d="M10.6 6.7C6.4 8.6 4.5 12.4 4.5 15.4c0 2.8 2.1 5.1 5.2 5.1h4.6c3.1 0 5.2-2.3 5.2-5.1 0-3-1.9-6.8-6.1-8.7"/><path d="M13.6 11.6c-.3-.7-1-1.1-1.8-1.1-1 0-1.8.6-1.8 1.4 0 1.9 3.8 1 3.8 2.9 0 .8-.8 1.5-1.9 1.5-.9 0-1.6-.4-1.9-1.1M11.9 9.6v1M11.9 16.3v1"/>'),
    close: svg('<line x1="6" y1="6" x2="18" y2="18"/><line x1="18" y1="6" x2="6" y2="18"/>', 2.6),
    edit: svg('<path d="M13.5 5.5 4 15v4.5h4.5L18 10"/><path d="m15.5 3.5 1.6-1.6a1.6 1.6 0 0 1 2.3 0l1.7 1.7a1.6 1.6 0 0 1 0 2.3L19.5 7.5"/>'),
    // "나도 궁금해요" — 손 든 모양 대신 물음표 말풍선
    curious: svg('<path d="M20.5 12a7.5 7.5 0 0 1-10.9 6.7L4.5 20l1.3-4.7A7.5 7.5 0 1 1 20.5 12Z"/><path d="M10.3 9.8a1.8 1.8 0 1 1 2.4 1.7c-.5.2-.8.6-.8 1.1v.4"/><circle cx="11.9" cy="15.6" r=".85" fill="currentColor" stroke="none"/>'),
    filter: svg('<path d="M4 6h16"/><path d="M7 12h10"/><path d="M10 18h4"/>'),
    megaphone: svg('<path d="M4 10.5v3a1.5 1.5 0 0 0 1.5 1.5H8l7 4.5V6L8 10.5H5.5A1.5 1.5 0 0 0 4 12Z"/><path d="M18.5 9.2a4 4 0 0 1 0 5.6"/>'),
    calendar: svg('<rect x="3.5" y="5" width="17" height="15.5" rx="2.2"/><line x1="16" y1="2.8" x2="16" y2="7"/><line x1="8" y1="2.8" x2="8" y2="7"/><line x1="3.5" y1="10" x2="20.5" y2="10"/>'),
    clock: svg('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.2V12l3.2 2"/>'),
    // 끌어서 옮기는 손잡이 — 점 여섯 개(⠿)
    drag: fsvg('<circle cx="9" cy="6" r="1.5"/><circle cx="15" cy="6" r="1.5"/><circle cx="9" cy="12" r="1.5"/><circle cx="15" cy="12" r="1.5"/><circle cx="9" cy="18" r="1.5"/><circle cx="15" cy="18" r="1.5"/>'),
    // KTP운영사무국 인증 배지 — 스캘럽(물결) 원 + 흰 체크.
    // 좌표를 계산해서 뽑은 path 라 어느 크기에서도 구겨지지 않는다.
    verified: `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M14.78 3.44Q18.52 3.02 19.28 6.71Q22.56 8.57 21.00 12.00Q22.56 15.43 19.28 17.29Q18.52 20.98 14.78 20.56Q12.00 23.10 9.22 20.56Q5.48 20.98 4.72 17.29Q1.44 15.43 3.00 12.00Q1.44 8.57 4.72 6.71Q5.48 3.02 9.22 3.44Q12.00 0.90 14.78 3.44Z"/>
      <path d="M8.2 12.2l2.6 2.6 5-5.4" fill="none" stroke="#fff" stroke-width="2.2"
        stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`,
    board: svg('<rect x="3.5" y="4.5" width="5.5" height="15" rx="1.5"/><rect x="11.5" y="4.5" width="5.5" height="9.5" rx="1.5"/>'),
    checkCircle: svg('<circle cx="12" cy="12" r="8.3"/><polyline points="8.6 12.2 11 14.6 15.5 9.8"/>'),
    // 질의응답 카드/상세용
    bell: svg('<path d="M18 9a6 6 0 1 0-12 0c0 5-2.2 6.5-2.2 6.5h16.4S18 14 18 9Z"/><path d="M13.7 19.5a2 2 0 0 1-3.4 0"/>'),
    dotsV: fsvg('<circle cx="12" cy="5.5" r="1.9"/><circle cx="12" cy="12" r="1.9"/><circle cx="12" cy="18.5" r="1.9"/>'),
    expand: svg('<path d="M9.5 4.5H4.5V9.5"/><path d="M14.5 19.5h5v-5"/><path d="M4.5 4.5l6 6"/><path d="M19.5 19.5l-6-6"/>', 2.2),
    help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.6 9.3a2.5 2.5 0 1 1 3.3 2.4c-.6.2-.9.8-.9 1.4v.4"/><path d="M12 17h.01"/>'),
    book: svg('<path d="M4 5.5A1.5 1.5 0 0 1 5.5 4H10a2 2 0 0 1 2 2v13a1.6 1.6 0 0 0-1.6-1.6H4Z"/><path d="M20 5.5A1.5 1.5 0 0 0 18.5 4H14a2 2 0 0 0-2 2v13a1.6 1.6 0 0 1 1.6-1.6H20Z"/>'),
    users: svg('<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0"/><path d="M16 5.4a3.2 3.2 0 0 1 0 6.2"/><path d="M17.5 14.6a5.5 5.5 0 0 1 3 4.9"/>'),
    // 관리자 사이드바
    grid: svg('<rect x="4" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.6"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.6"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.6"/>', 2),
    folder: svg('<path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4.2l2 2.2H19A1.5 1.5 0 0 1 20.5 9.2v8.3A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5Z"/>', 2),
  };

  const CAT = { airfare: 'airfare', stay: 'stay', office: 'office', aitool: 'aitool' };
  window.ICONS = ICONS;
  window.catIcon = (id) => ICONS[CAT[id]] || ICONS.file;
})();
