'use strict';

// 개발용 인메모리 가짜 DB.
// Supabase 미설정 상태에서 UI/디자인 작업을 할 수 있도록, server.js가 쓰는
// Supabase 쿼리 패턴(select/order/eq/single/insert/update/delete)만 최소 지원한다.
// 프로세스 메모리에만 존재하므로 서버를 재시작하면 아래 시드 데이터로 초기화된다.

let seq = 5000; // insert 시 새 id 생성용

function seed() {
  // year 는 [팀 관리]가 연도 코호트로 걸러내므로 반드시 있어야 목록에 뜬다
  const teams = [
    { id: 1, name: '뉴런에이아이', country: '대한민국', year: 2026, link_token: 'dev-tok-neuron' },
    { id: 2, name: '그린셀',       country: '독일',      year: 2026, link_token: 'dev-tok-greencell' },
    { id: 3, name: '핀테크브릿지', country: '싱가포르',  year: 2026, link_token: 'dev-tok-fintech' },
    { id: 4, name: '메디로그',     country: '미국',      year: 2026, link_token: 'dev-tok-medilog' },
    { id: 5, name: '로보웍스',     country: '일본',      year: 2026, link_token: 'dev-tok-robo' },
    { id: 6, name: '소일랩',       country: '베트남',    year: 2026, link_token: 'dev-tok-soil' },
  ];

  // 헬퍼: 제출 1건
  const S = (o) => ({
    person_name: null, month: null, amount: null,
    drive_file_id: null, drive_link: null,
    stored_name: o.original_name, ...o,
  });

  let sid = 0;
  const mk = (o) => S({ id: ++sid, ...o });

  const submissions = [
    // 팀1 뉴런 — 거의 완료
    mk({ team_id: 1, category_id: 'airfare', person_name: '홍길동', amount: 1850000, status: 'approved',  submitted_at: '2026-05-12T09:20:00+09:00', original_name: '항공권_홍길동.pdf' }),
    mk({ team_id: 1, category_id: 'airfare', person_name: '김서연', amount: 1620000, status: 'approved',  submitted_at: '2026-05-12T09:22:00+09:00', original_name: '항공권_김서연.pdf' }),
    mk({ team_id: 1, category_id: 'stay',    person_name: '홍길동', month: '2026-06', status: 'submitted', submitted_at: '2026-06-03T14:05:00+09:00', original_name: '체류비_홍길동_6월.pdf' }),
    mk({ team_id: 1, category_id: 'stay',    person_name: '김서연', month: '2026-06', status: 'submitted', submitted_at: '2026-06-03T14:07:00+09:00', original_name: '체류비_김서연_6월.pdf' }),
    mk({ team_id: 1, category_id: 'office',  month: '2026-06', status: 'submitted', submitted_at: '2026-06-05T11:00:00+09:00', original_name: '오피스_임대료_6월.pdf' }),
    mk({ team_id: 1, category_id: 'aitool',  amount: 240000, status: 'approved', submitted_at: '2026-06-10T16:40:00+09:00', original_name: 'AI툴_영수증.pdf' }),

    // 팀2 그린셀 — 일부 + 보완필요
    mk({ team_id: 2, category_id: 'airfare', person_name: '박민준', amount: 2100000, status: 'needs_fix', submitted_at: '2026-05-15T10:00:00+09:00', original_name: '항공권_박민준.pdf' }),
    mk({ team_id: 2, category_id: 'stay',    person_name: '박민준', month: '2026-06', status: 'submitted', submitted_at: '2026-06-04T09:30:00+09:00', original_name: '체류비_박민준_6월.pdf' }),
    mk({ team_id: 2, category_id: 'aitool',  amount: 180000, status: 'submitted', submitted_at: '2026-06-12T13:15:00+09:00', original_name: 'AI툴_구독_영수증.pdf' }),

    // 팀3 핀테크브릿지 — 항목 다양
    mk({ team_id: 3, category_id: 'airfare', person_name: '이지은', amount: 1430000, status: 'approved',  submitted_at: '2026-05-20T08:45:00+09:00', original_name: '항공권_이지은.pdf' }),
    mk({ team_id: 3, category_id: 'office',  month: '2026-05', status: 'approved',  submitted_at: '2026-05-28T17:20:00+09:00', original_name: '오피스_임대료_5월.pdf' }),
    mk({ team_id: 3, category_id: 'office',  month: '2026-06', status: 'submitted', submitted_at: '2026-06-27T17:10:00+09:00', original_name: '오피스_임대료_6월.pdf' }),
    mk({ team_id: 3, category_id: 'aitool',  amount: 320000, status: 'approved',  submitted_at: '2026-06-08T12:00:00+09:00', original_name: 'AI툴_영수증.pdf' }),

    // 팀4 메디로그 — 낮은 진행률 + 보완필요
    mk({ team_id: 4, category_id: 'stay',    person_name: '최유나', month: '2026-07', status: 'submitted', submitted_at: '2026-07-02T10:30:00+09:00', original_name: '체류비_최유나_7월.pdf' }),
    mk({ team_id: 4, category_id: 'aitool',  amount: 150000, status: 'needs_fix', submitted_at: '2026-07-05T15:50:00+09:00', original_name: 'AI툴_영수증.pdf' }),

    // 팀5 로보웍스 — 거의 완료
    mk({ team_id: 5, category_id: 'airfare', person_name: '정우성', amount: 1990000, status: 'approved',  submitted_at: '2026-05-18T09:00:00+09:00', original_name: '항공권_정우성.pdf' }),
    mk({ team_id: 5, category_id: 'airfare', person_name: '한지민', amount: 1880000, status: 'submitted', submitted_at: '2026-05-18T09:05:00+09:00', original_name: '항공권_한지민.pdf' }),
    mk({ team_id: 5, category_id: 'stay',    person_name: '정우성', month: '2026-07', status: 'submitted', submitted_at: '2026-07-01T11:20:00+09:00', original_name: '체류비_정우성_7월.pdf' }),
    mk({ team_id: 5, category_id: 'office',  month: '2026-07', status: 'submitted', submitted_at: '2026-07-03T16:00:00+09:00', original_name: '오피스_임대료_7월.pdf' }),
    mk({ team_id: 5, category_id: 'aitool',  amount: 410000, status: 'approved',  submitted_at: '2026-06-15T14:30:00+09:00', original_name: 'AI툴_영수증.pdf' }),

    // 팀6 소일랩 — 미제출(0% 상태 확인용) → 데이터 없음
  ];

  // 팀 프로필(마이페이지) 팀원 명단 — 일부 팀만 채워 "아직 안 적은 팀" 화면도 같이 본다
  let mid = 0;
  const M = (o) => ({
    id: 'tm' + ++mid, name: '', contact: '', email: '',
    phone_cc: '+82', phone_country: 'KR', phone_area: '', phone_num: '',
    job_title: '', insured: 'unknown', insured_reason: '', benefits: [],
    work_scope: '', sort_order: mid, ...o,
  });
  const team_members = [
    M({ team_id: 1, name: '홍길동', email: 'hong@neuron.ai', phone_area: '010', phone_num: '1234-5678', job_title: '대표',       insured: 'yes', benefits: ['airfare', 'stay', 'payroll'], work_scope: '전체 총괄 · 대외 협력 · 투자 유치' }),
    M({ team_id: 1, name: '김서연', email: 'sykim@neuron.ai', phone_area: '010', phone_num: '2222-3333', job_title: 'CTO',        insured: 'yes', benefits: ['airfare', 'payroll'], work_scope: '백엔드 아키텍처 설계 및 모델 서빙' }),
    // 외국인 팀원 — 이름을 영문으로 적는 경우가 실제로 있어 안내 문구를 확인하는 데 쓴다.
    // 4대보험 미가입이라 인건비는 고를 수 없다(항공권·체류비만) — 그 규칙이 걸린 모습을 그대로 둔다.
    M({ team_id: 1, name: 'Emily Carter', email: 'emily@neuron.ai', phone_cc: '+1', phone_country: 'US', phone_area: '415', phone_num: '555-0142', job_title: '프론트엔드', insured: 'no', insured_reason: '해외 거주 원격 근무자로 국내 4대보험 가입 대상이 아닙니다.', benefits: ['airfare', 'stay'], work_scope: '웹 대시보드 UI 개발' }),
    M({ team_id: 2, name: '박민준', email: 'mj@greencell.de', phone_area: '010', phone_num: '7777-8888', job_title: '대표',       insured: 'yes', benefits: ['airfare'], work_scope: '사업 개발 · 현지 파트너십' }),
  ];
  // 팀1은 명단이 확정된 상태로 둬서 승인 절차(잠금 → 권한 요청)를 바로 볼 수 있게 한다.
  // 계획서는 일부러 열어둔다 — 잠금이 명단과 따로 논다는 걸 한 화면에서 같이 본다.
  const t1 = teams.find((t) => String(t.id) === '1');
  if (t1) { t1.roster_locked = true; t1.roster_locked_at = '2026-06-01T00:00:00+09:00'; }
  // 팀2는 계획서만 확정해 둔다 (계획서 잠금 → 수정 권한 요청 흐름 확인용)
  const t2 = teams.find((t) => String(t.id) === '2');
  if (t2) { t2.budget_locked = true; t2.budget_locked_at = '2026-07-10T00:00:00+09:00'; }

  // 질의응답 — 카테고리 시드(글/댓글은 빈 상태로 시작해 직접 써보며 확인)
  const qna_categories = [
    { id: 'airfare',  label: '항공비',        sort_order: 10,  active: true, created_by: 'admin' },
    { id: 'stay',     label: '체류비',        sort_order: 20,  active: true, created_by: 'admin' },
    { id: 'office',   label: '오피스',        sort_order: 30,  active: true, created_by: 'admin' },
    { id: 'aitool',   label: 'AI 툴',         sort_order: 40,  active: true, created_by: 'admin' },
    { id: 'schedule', label: '제출 일정·정산', sort_order: 50,  active: true, created_by: 'admin' },
    { id: 'howto',    label: '제출 방법',      sort_order: 60,  active: true, created_by: 'admin' },
    { id: 'etc',      label: '기타',          sort_order: 900, active: true, created_by: 'admin' },
  ];
  // 진행 단계 — supabase/schema-qna-status.sql 의 시드와 같게 둔다
  const qna_statuses = [
    { id: 'received',  label: '접수완료',         description: '문의가 접수되었습니다. 곧 운영사무국이 확인합니다.', kind: 'step',     tone: 'blue', sort_order: 10, active: true, is_initial: true,  is_done: false },
    { id: 'reviewing', label: '운영사무국 검토중', description: 'KTP운영사무국이 내용을 확인하고 있습니다.',          kind: 'step',     tone: 'blue', sort_order: 20, active: true, is_initial: false, is_done: false },
    { id: 'nipa',      label: 'NIPA 확인중',      description: 'NIPA 담당자 확인을 요청했습니다. 보통 2~3영업일이 걸립니다.', kind: 'step', tone: 'blue', sort_order: 30, active: true, is_initial: false, is_done: false },
    { id: 'answered',  label: '답변완료',         description: '', kind: 'step',     tone: 'blue', sort_order: 40, active: true, is_initial: false, is_done: true },
    { id: 'hold',      label: '보류',             description: '', kind: 'terminal', tone: 'grey', sort_order: 90, active: true, is_initial: false, is_done: false },
    { id: 'closed',    label: '답변불가',         description: '', kind: 'terminal', tone: 'red',  sort_order: 91, active: true, is_initial: false, is_done: false },
  ];
  const qna_notices = [
    {
      id: 'n1', title: '8월 정산 일정 안내',
      body: '**8월 15일(금)** 까지 제출된 건은 8월 4주차에 지급됩니다.',
      link_url: null, active: true, sort_order: 0, created_at: '2026-07-20T09:00:00+09:00',
    },
  ];

  // 제출 항목(폼 빌더) — 인당 한도/왕복 토글까지 실제 시드와 동일하게
  // 필수 제출 증빙자료 체크리스트 — 실제 운영 문구(supabase/schema-checklist.sql)와 같게 둔다.
  // 팀이 빠뜨린 채 올리고 사무국이 메일로 다시 요청하던 흐름을 여기서 끊는다.
  const 정산증빙 = {
    title: '신규 설립된 국내 법인이 위 지출 증빙에 의거해 비용을 정산해주었다는 증빙',
    items: [
      // 항목마다 또 내는 서류 — 전에 낸 쪽을 자동으로 불러온다 (supabase/schema-checklist-reuse.sql)
      { label: '법인계좌사본', hint: '기술사업화지원금 전용통장이 아닌 일반 법인계좌사본', reuse: '법인계좌사본' },
      { label: '이체내역서' },
    ],
  };
  const 결제증빙 = {
    label: '세금계산서 및 이체내역 (이체 시)', hint: '카드결제 시에는 영수증 및 카드전표',
  };

  const categories = [
    {
      id: 'airfare', label: '항공비', icon: 'airfare', sort_order: 1, active: true,
      team_visible: true, repeat_enabled: true, repeat_label: '탑승자', repeat_max: 2,
      // 계층 안내 문구 — '- ' 로 시작하는 줄이 목록, 앞의 공백이 깊을수록 안쪽 단계
      notice: [
        '- **항공비 지급 신청 및 지급 절차**',
        '    - 모회사 및 개인(본 사업 참여인력에 한함)이 항공비 선 지출 후 국내 신규 설립 법인에 관련 증빙을 제출합니다.',
        '    - 국내 신규 설립 법인에서 관련 증빙을 기반으로 모회사 혹은 개인에게 해당 비용을 지급합니다.',
        '        - 항공권 변경 수수료, 추가 수하물 비용 등은 지급하실 수 없습니다.',
        '    - 모회사 혹은 개인의 항공비 선지출 내역과 법인계좌에서 해당 비용을 정산한 증빙을 워크스페이스에 제출합니다.',
        '    - 운영사무국 검토 후 항공비를 팀의 법인계좌로 지급합니다.',
        '',
        '*국내유입지원금(항공권, 체류비, AI툴, 오피스 비용)은 기술사업화지원금 전용 계좌가 아닌 '
          + '**일반 법인 계좌**를 사용해 정산해주세요. 사용하신 금액 역시 일반 법인계좌로 지급됩니다.',
      ].join('\n'),
      checklist: [
        {
          title: '모회사 혹은 개인이 선 지출한 항공비에 대한 증빙',
          items: [
            { label: '항공권 (이티켓)' },
            { label: '항공권 구매 영수증' },
            { label: '보딩패스 또는 탑승확인서' },
            { label: '출입국사실증명서', hint: '출입국 날짜가 보딩패스 또는 탑승확인서의 출입국 날짜와 일치해야 합니다.' },
          ],
        },
        정산증빙,
      ],
      fields: [
        { key: 'person', label: '이름', type: 'text', required: true, scope: 'entry', role: 'person' },
        { key: 'roundTrip', label: '왕복', offLabel: '편도', type: 'checkbox', required: false, scope: 'entry' },
        {
          key: 'amount', label: '금액(원)', type: 'number', required: true, scope: 'entry', role: 'amount',
          config: {
            unit: '원', perPersonLimit: 4000000, perPersonToggleKey: 'roundTrip',
            perPersonLimitOff: 2000000, perPersonLimitOffLabel: '편도',
          },
        },
        { key: 'doc', label: '서류명(파일내용)', type: 'text', required: true, scope: 'entry' },
        { key: 'file', label: '증빙 PDF', type: 'file', required: true, scope: 'entry' },
      ],
    },
    // 체류비 — 달마다 파일이 따로 올라가는 항목. 여러 달 선택 + 대상자 반복이라
    // 파일명·폴더·한도가 달마다 갈리는지 확인하는 데 쓴다.
    {
      id: 'stay', label: '체류비', icon: 'stay', sort_order: 2, active: true,
      team_visible: true, repeat_enabled: true, repeat_label: '지원자', repeat_max: 3,
      checklist: [
        { items: [{ label: '출입국사실증명서', hint: '2025.04.02. ~ 매월 말일로 기간 설정' }] },
        {
          title: '해외 거주증명서류',
          items: [
            { label: '가장 최신의 utility bill', hint: '신청자 명의의 월세, 임대차계약서, 공과금, 통신료 등' },
            { label: '거주증명서', hint: '비자, 영주권, 체류증명서 등', reuse: '해외거주증명서', reusePer: 'person' },
          ],
        },
      ],
      fields: [
        { key: 'person', label: '이름', type: 'text', required: true, scope: 'entry', role: 'person' },
        {
          key: 'month', label: '대상 월', type: 'month', required: true, scope: 'shared', role: 'month',
          config: { multi: true, multiMax: 6, inName: true },
        },
        { key: 'file', label: '증빙 PDF', type: 'file', required: true, scope: 'entry' },
      ],
    },
    {
      id: 'aitool', label: 'AI 툴 비용', icon: 'aitool', sort_order: 4, active: true,
      team_visible: true, repeat_enabled: false, repeat_label: '대상자', repeat_max: 1,
      checklist: [
        {
          title: '모회사 혹은 개인이 선 지출한 AI툴에 대한 증빙',
          items: [{ label: '구독 내역 또는 계약서' }, 결제증빙],
        },
        정산증빙,
      ],
      fields: [
        { key: 'amount', label: '금액(원)', type: 'number', required: true, scope: 'entry', role: 'amount', config: { unit: '원' } },
        { key: 'doc', label: '서류명(파일내용)', type: 'text', required: true, scope: 'entry' },
        { key: 'file', label: '증빙 PDF', type: 'file', required: true, scope: 'entry' },
      ],
    },
  ];

  // 사업비 편성내역 관리 — 팀1·2만 채워 "작성한 팀 / 아직 안 적은 팀" 을 함께 본다.
  // 세목마다 항목을 한 줄씩 적고, 소계(단가 × 수량 × 산정단위)에서 현물·현금을 뺀 나머지가
  // 정부출연금이 된다. 총괄표(gov·inkind·cash)는 그 합이라 여기 적은 값과 같아야 한다.
  const pay = (name, role, price, months, rate, extra) =>
    ({ name, role, price, qty: months, qtyUnit: '개월', rate, rateUnit: '%', ...extra });
  const line = (name, price, qty, qtyUnit, rate, rateUnit, extra) =>
    ({ name, price, qty, qtyUnit, rate, rateUnit, ...extra });

  const team_budgets = [
    {
      team_id: 1, leader: '홍길동', written_at: '2026-07-01',
      gov: 145000000, inkind: 35000000, cash: 15000000,
      rows: {
        personnel: { note: '개발 인력 보수', items: [
          pay('홍길동', '대표', 8000000, 6, 100),
          pay('김서연', 'PM', 4000000, 6, 100),
        ] },
        personnelReg: { note: '상용직 QA', items: [pay('이준호', 'QA', 3000000, 4, 100)] },
        personnelDay: { note: '일용직 촬영 보조', items: [pay('박시우', '아르바이트', 2400000, 1, 100)] },
        supplies: { note: '사무용품·소모품', items: [
          line('사무용품비', 1000000, 12, '회', 1, '식', { cash: 5000000 }),
        ] },
        utilities: { note: '클라우드 이용료', items: [line('AWS 사용료', 500000, 12, '개월', 1, '식')] },
        rent: { note: '오피스 임차료 (현물: 본사 공간 제공)', items: [
          line('오피스 임차료', 1500000, 12, '개월', 1, '식'),
          line('본사 공간 제공', 35000000, 1, '개월', 1, '식', { inkind: 35000000 }),
        ] },
        materials: { note: '시제품 재료비', items: [line('필라멘트', 4600000, 1, '개', 1, '식')] },
        service: { note: '외주 개발 · 인증 용역', items: [
          line('외주 개발 용역', 5000000, 3, '건', 1, '식'),
          line('인증 시험 용역', 10000000, 1, '건', 1, '식', { cash: 10000000 }),
        ] },
        travel: { note: '국내 출장', items: [line('국내 출장 여비', 300000, 10, '회', 1, '인')] },
        promotion: { note: '사업 추진 회의', items: [line('회의비', 50000, 10, '회', 10, '인')] },
        asset: { note: '', items: [] },
      },
      updated_at: '2026-07-01T10:00:00+09:00',
    },
    // 팀2 — 확정(잠금)된 계획서. 인건비가 정부출연금의 정확히 60%라
    // 기준선에 걸친 값이 반올림 때문에 '초과'로 뒤집히지 않는지도 여기서 같이 본다.
    {
      team_id: 2, leader: '박민준', written_at: '2026-07-05',
      gov: 100000000, inkind: 20000000, cash: 15000000,
      rows: {
        personnel: { note: '대표 보수', items: [pay('박민준', '대표', 5000000, 12, 100)] },
        supplies: { note: '사무용품·소모품', items: [
          line('사무용품비', 1250000, 12, '회', 1, '식', { cash: 5000000 }),
        ] },
        utilities: { note: '통신·전기요금', items: [line('통신·전기요금', 500000, 10, '개월', 1, '식')] },
        rent: { note: '현물: 베를린 사무공간 제공', items: [
          line('사무공간 임차료', 1250000, 12, '개월', 1, '식'),
          line('베를린 사무공간 제공', 20000000, 1, '개월', 1, '식', { inkind: 20000000 }),
        ] },
        materials: { note: '배터리 셀 시료', items: [line('배터리 셀 시료', 4000000, 1, '개', 1, '식')] },
        service: { note: '인증 시험 용역', items: [
          line('인증 시험 용역', 6500000, 2, '건', 1, '식', { cash: 10000000 }),
        ] },
        travel: { note: '국내 출장', items: [line('국내 출장 여비', 250000, 8, '회', 1, '인')] },
        promotion: { note: '파트너 미팅', items: [line('회의비', 50000, 5, '회', 4, '인')] },
        asset: { note: '', items: [] },
      },
      updated_at: '2026-07-05T09:30:00+09:00',
    },
  ];

  // 자료실 묶음 — supabase/schema-library.sql 의 기본값과 같게 둔다.
  // 파일은 비워둔다: 개발 중 [자료실]에서 실제로 올려야 uploads/library/ 에 본체가 생기고
  // 내려받기까지 끝까지 확인할 수 있다.
  const library_groups = [
    { id: 'proof-forms', label: '증빙서류 양식', description: '지출결의서 · 인건비 산출내역서 · 회의비 · 자산관리대장 등', sort_order: 10, active: true },
    { id: 'inkind', label: '현물납부확약서', description: '현물 산정과 확약서 서식', sort_order: 20, active: true },
    { id: 'settlement', label: '정산내역서', description: '정산 요약과 상세내역 서식', sort_order: 30, active: true },
    { id: 'inspection', label: '물품검수조서', description: '물품 검수조서 서식과 작성예시', sort_order: 40, active: true },
    { id: 'guide', label: '안내 자료', description: '사업 안내 · 가이드 문서', sort_order: 50, active: true },
  ];

  // 자료실 공지 — 팀 자료실 오른쪽에 뜬다 (supabase/schema-library-notice.sql)
  const library_notices = [
    {
      id: 'ln1', title: '정산내역서 서식이 바뀌었습니다',
      body: '**10월 제출분부터** 새 정산내역서 서식으로 작성해주세요.\n- 예전 서식으로 낸 경우 보완 요청을 받을 수 있습니다.',
      pinned: true, active: true, created_at: '2026-10-01T09:00:00+09:00', updated_at: null,
    },
  ];

  const db = {
    teams, submissions, categories, qna_categories, qna_statuses, qna_notices,
    qna_posts: [], qna_comments: [], qna_votes: [], qna_status_events: [],
    team_members, team_member_events: [], team_member_requests: [], team_budgets,
    team_plan_docs: [], team_letters: [],
    library_groups, library_files: [], library_notices,
  };
  if (process.env.DEV_MOCK_NOTI === '1') addNotiDemo(db);
  if (process.env.DEV_MOCK_BUDGET === '1') addBudgetHistoryDemo(db);
  if (process.env.DEV_MOCK_PLANFIX === '1') addPlanFixDemo(db);
  if (process.env.DEV_MOCK_LETTER === '1') addLetterDemo(db);
  return db;
}

// 사업계획서 최초 등록 · [수정사업계획서로 채우기]를 화면에서 확인하기 위한 판 (DEV_MOCK_PLANFIX=1 일 때만).
//   그린셀 · 로보웍스 — 확정됐는데 사업계획서가 비어 있다 (채울 대상)
//   핀테크브릿지 — 확정 + 사업계획서 등록됨 (이미 이용한 팀이라 빠진다)
//   뉴런 — 확정 전인데 파일이 있다 (확정 전이어도 채울 대상)
//   메디로그 · 소일랩 — 파일이 없다
// 파일 본체는 uploads/archive/planfix/ 에 직접 넣어 둔다 (저장소에는 올리지 않는다).
function addPlanFixDemo(db) {
  db.categories.push({
    id: 'planfix', label: '수정사업계획서', icon: 'file', sort_order: 9, active: true,
    team_visible: true, repeat_enabled: false, notice: '', checklist: [], fields: [],
  });
  for (const id of ['3', '5']) {
    const t = db.teams.find((x) => String(x.id) === id);
    t.budget_locked = true;
    t.budget_locked_at = '2026-08-01T00:00:00+09:00';
  }
  db.team_plan_docs.push({
    ...DEFAULTS.team_plan_docs, team_id: 3, info: { teamName: '핀테크브릿지' },
    sections: { tech: '이미 등록한 사업계획서' }, registered_at: '2026-10-20T10:00:00+09:00', registered_by: 'team',
    updated_at: '2026-10-20T10:00:00+09:00', created_at: '2026-10-20T10:00:00+09:00',
  });
  const file = (team_id, name, at, extra) => ({
    id: `pf-${team_id}-${at.slice(5, 10)}`, team_id, category_id: 'planfix', person_name: null, month: null,
    amount: null, original_name: name, stored_name: name, drive_file_id: `local:planfix/${team_id}.pdf`,
    drive_link: null, status: 'approved', submitted_at: at, ...extra,
  });
  db.submissions.push(
    // 그린셀은 두 번 냈다 — 최신 것을 골라야 한다
    file(2, '그린셀_수정사업계획서(구).pdf', '2026-09-01T10:00:00+09:00', { superseded_at: '2026-10-10T10:00:00+09:00' }),
    file(2, '그린셀_수정사업계획서.pdf', '2026-10-10T10:00:00+09:00'),
    file(5, '로보웍스_수정사업계획서.pdf', '2026-10-12T10:00:00+09:00'),
    file(3, '핀테크브릿지_수정사업계획서.pdf', '2026-10-11T10:00:00+09:00'),
    file(1, '뉴런_수정사업계획서.pdf', '2026-10-11T10:00:00+09:00'),
  );
}

// 공문 탭을 화면에서 확인하기 위한 판 (DEV_MOCK_LETTER=1 일 때만).
//   그린셀 — 변경신청(편성내역 · 참여인력)이 승인됐다 → 공문을 만들 수 있다
//            인건비 보수를 줄이고 일용임금 신설 · 재료비 증액 (예시 공문과 같은 모양)
function addLetterDemo(db) {
  const base = db.team_budgets.find((b) => String(b.team_id) === '2');
  const before = { leader: base.leader, writtenAt: base.written_at, rows: JSON.parse(JSON.stringify(base.rows)) };
  const after = JSON.parse(JSON.stringify(before));
  after.rows.personnel.items[0].price = 4000000; // 보수 6,000만 → 4,800만
  after.rows.personnelDay = { note: '컨퍼런스 지원 인력', items: [{
    name: '지원인력', role: '아르바이트', price: 1500000, qty: 1, qtyUnit: '개월', rate: 100, rateUnit: '%',
  }] };
  after.rows.materials.items[0].price = 14500000; // 재료비 400만 → 1,450만
  const t = db.teams.find((x) => String(x.id) === '2');
  t.budget_locked = true;
  t.budget_locked_at = '2026-08-01T00:00:00+09:00';
  db.team_plan_changes = [
    ...(db.team_plan_changes || []),
    {
      ...DEFAULTS.team_plan_changes, id: 'pc-letter-1', team_id: 2, team_name: '그린셀', status: 'approved',
      org: { corp: '주식회사 그린셀', bizNo: '123-45-67890', ceo: '박민준', parentLoc: '서울특별시 성동구 왕십리로 83', subLoc: '' },
      pact: { title: 'K-테크 파이오니어즈', from: '2026-06-08', to: '2026-12-31', amount: 135000000 },
      items: {
        budget: { on: true, before: '- 인건비 60,000,000원', after: '- 인건비 49,500,000원',
          reason: '참여인력 퇴사로 인한 인건비 감액 및 재료비 증액을 위한 비목 간 예산 조정' },
        people: { on: true, before: '대표 박민준, 연구원 김하나 (2명)', after: '대표 박민준 (1명)',
          reason: '연구원 김하나 9월 퇴사' },
      },
      applicant: '박민준', applied_on: '2026-10-20',
      budget_before: before, budget_draft: after,
      submitted_at: '2026-10-20T10:00:00+09:00', decided_at: '2026-10-25T10:00:00+09:00', decided_by: 'dev@local',
      created_at: '2026-10-19T10:00:00+09:00', updated_at: '2026-10-25T10:00:00+09:00',
    },
  ];
}

// 사업비 관리의 기록 표를 화면에서 확인하기 위한 변경 묶음 이력 (DEV_MOCK_BUDGET=1 일 때만).
// 한 팀이 여러 번 고치면 줄이 쌓이는 모습을 보려고 팀마다 상태가 다른 건을 깐다.
function addBudgetHistoryDemo(db) {
  const now = Date.now();
  const ago = (day) => new Date(now - day * 864e5).toISOString();
  let n = 0;
  const row = (o) => ({
    ...DEFAULTS.team_plan_changes, id: `pc-hist-${++n}`, applied_on: o.submitted_at ? o.submitted_at.slice(0, 10) : null,
    created_at: o.submitted_at || ago(1), updated_at: o.decided_at || o.submitted_at || ago(1), ...o,
  });
  const biz = { biz: { on: true, before: '시제품 1종', after: '시제품 2종', reason: '적용 분야 확대' } };
  const cost = { budget: { on: true, before: '외주 용역 3천만 원', after: '외주 용역 5천만 원', reason: '개발 범위 확대' } };
  db.team_plan_changes = [
    ...(db.team_plan_changes || []),
    row({ team_id: 2, team_name: '그린셀', status: 'approved', applicant: '박민준', items: cost,
      doc_draft: { x: 1 }, budget_draft: { x: 1 }, submitted_at: ago(40), decided_at: ago(38), decided_by: 'dev@local' }),
    row({ team_id: 2, team_name: '그린셀', status: 'approved', applicant: '박민준', items: biz,
      doc_draft: { x: 1 }, submitted_at: ago(20), decided_at: ago(19), decided_by: 'dev@local' }),
    row({ team_id: 2, team_name: '그린셀', status: 'submitted', applicant: '박민준', items: cost,
      budget_draft: { x: 1 }, submitted_at: ago(1) }),
    row({ team_id: 1, team_name: '뉴런에이아이', status: 'needs_fix', applicant: '김하늘', items: biz,
      doc_draft: { x: 1 }, budget_draft: { x: 1 }, submitted_at: ago(6), decided_at: ago(5), decided_by: 'dev@local',
      decision_note: '편성내역 합계가 사업계획서와 달라요.' }),
    row({ team_id: 4, team_name: '메디로그', status: 'approved', applicant: '이수진', items: cost,
      budget_draft: { x: 1 }, submitted_at: ago(12), decided_at: ago(11), decided_by: 'dev@local' }),
  ];
}

// 사무국 상단바 알림을 화면에서 확인하기 위한 "처리할 일" 묶음 (DEV_MOCK_NOTI=1 일 때만).
// 기본 시드에 넣으면 명단·요청·변경신청 개수를 세는 통합 테스트가 흔들리므로 따로 켠다.
// 시각은 서버를 띄운 때 기준 상대값 — "3시간 전" 처럼 보이게.
function addNotiDemo(db) {
  const now = Date.now();
  const ago = (min) => new Date(now - min * 60e3).toISOString();
  let n = 0;
  const id = (p) => `${p}-demo-${++n}`;

  db.team_plan_changes = [{
    ...DEFAULTS.team_plan_changes, id: id('pc'), team_id: 3, team_name: '핀테크브릿지',
    status: 'submitted', applicant: '이지은', applied_on: ago(300).slice(0, 10),
    pact: { amount: 100000000 }, submitted_at: ago(300), created_at: ago(320), updated_at: ago(300),
  }];
  db.team_member_requests.push(
    { ...DEFAULTS.team_member_requests, id: id('rq'), team_id: 1, team_name: '뉴런에이아이',
      kind: 'budget', reason: '오피스 임차료가 올라 사업비 계획서를 고쳐야 합니다.', created_at: ago(42) },
    { ...DEFAULTS.team_member_requests, id: id('rq'), team_id: 2, team_name: '그린셀',
      kind: 'delete', member_name: '박민준', reason: '9월 말 퇴사 예정입니다.', created_at: ago(26 * 60) },
  );
  db.team_member_events.push(
    { ...DEFAULTS.team_member_events, id: id('ev'), team_id: 5, team_name: '로보웍스',
      action: 'add', member_name: '한지민', created_at: ago(95) },
    { ...DEFAULTS.team_member_events, id: id('ev'), team_id: 5, team_name: '로보웍스',
      action: 'update', member_name: '정우성', detail: '연락처', created_at: ago(90) },
    { ...DEFAULTS.team_member_events, id: id('ev'), team_id: 6, team_name: '소일랩',
      action: 'add', member_name: 'Nguyen Van An', created_at: ago(2 * 24 * 60) },
  );
  let sid = Math.max(0, ...db.submissions.map((s) => s.id));
  const sub = (o) => db.submissions.push({
    id: ++sid, person_name: null, month: null, amount: null, drive_file_id: null, drive_link: null,
    status: 'submitted', stored_name: o.original_name, ...o,
  });
  sub({ team_id: 6, category_id: 'airfare', person_name: 'Nguyen Van An', amount: 980000, submitted_at: ago(12), original_name: '항공권_Nguyen.pdf' });
  sub({ team_id: 3, category_id: 'stay', person_name: '이지은', month: '2026-09', submitted_at: ago(4 * 60), original_name: '체류비_이지은_9월.pdf' });
  sub({ team_id: 2, category_id: 'office', month: '2026-09', submitted_at: ago(3 * 24 * 60), original_name: '오피스_임대료_9월.pdf' });
  db.qna_posts.push(
    { ...DEFAULTS.qna_posts, id: id('qp'), team_id: 4, title: '체류비 영수증을 현지 통화로 올려도 되나요?',
      body: '미국 현지 숙소 영수증이 달러로만 나옵니다.', status: 'received', created_at: ago(70), updated_at: ago(70) },
    { ...DEFAULTS.qna_posts, id: id('qp'), team_id: 1, title: 'AI 툴 연간 구독은 월할로 나눠 제출하나요?',
      body: '', status: 'reviewing', created_at: ago(20 * 60), updated_at: ago(20 * 60) },
  );
}

// 실제 스키마의 컬럼 기본값 — mock 에는 DDL 이 없어 insert 시 직접 채운다.
const DEFAULTS = {
  qna_posts: {
    author_kind: 'team', images: [], pinned: false, pinned_at: null, answered: false,
    answered_at: null, view_count: 0, comment_count: 0, vote_count: 0,
    body: '', category_id: null, team_id: null, deleted_at: null,
    status: null, status_note: '', status_at: null, step_ids: [],
  },
  qna_comments: { author_kind: 'team', images: [], body: '', team_id: null, deleted_at: null },
  qna_categories: { sort_order: 0, active: true, created_by: 'admin' },
  qna_statuses: { description: '', kind: 'step', tone: 'blue', sort_order: 0, active: true, is_initial: false, is_done: false },
  qna_status_events: { note: '', actor: 'admin', status_label: '' },
  qna_notices: { body: '', link_url: null, active: true, sort_order: 0 },
  team_members: {
    name: '', contact: '', email: '', phone_cc: '', phone_country: '', phone_area: '', phone_num: '',
    job_title: '', insured: 'unknown', insured_reason: '', benefits: [],
    work_scope: '', sort_order: 0, updated_at: null,
  },
  team_member_events: { team_name: '', member_name: '', detail: '', seen_at: null, kind: 'member' },
  team_budgets: {
    leader: '', written_at: null, gov: 0, inkind: 0, cash: 0, rows: {}, updated_at: null,
  },
  team_plan_docs: {
    info: {}, sections: {}, source_name: '', imported_at: null, updated_at: null,
    needs_confirm: false, auto_filled_at: null, auto_source_id: null, auto_ocr: false,
    registered_at: null, registered_by: '',
  },
  team_member_requests: {
    team_name: '', member_id: null, member_name: '', reason: '', status: 'pending',
    decided_by: null, decided_at: null, decision_note: '', expires_at: null, used_at: null,
  },
  library_groups: { description: '', sort_order: 0, active: true, updated_at: null },
  library_notices: { body: '', pinned: false, active: true, updated_at: null },
  library_files: {
    group_id: null, title: '', file_name: '', storage_kind: 'local', storage_path: '',
    mime: null, size_bytes: 0, sort_order: 0, visible: true, download_count: 0,
    uploaded_by: null, updated_at: null,
  },
  team_letters: {
    team_name: '', change_id: null, status: 'draft', body: {}, seal_img: null, reply: {},
    submitted_at: null, decided_by: null, decided_at: null, decision_note: '', team_seen_at: null,
    updated_at: null,
  },
  team_plan_changes: {
    team_name: '', status: 'draft', org: {}, pact: {}, items: {},
    applicant: '', applied_on: null, submitted_at: null,
    decided_by: null, decided_at: null, decision_note: '', team_seen_at: null, updated_at: null,
  },
};

// or('title.ilike.%가%,body.ilike.%가%') 같은 PostgREST 필터 문자열 파싱 (쓰는 문법만)
function parseOr(expr) {
  return String(expr).split(',').map((part) => {
    const m = /^([a-z_]+)\.(ilike|eq|is)\.(.*)$/i.exec(part.trim());
    if (!m) return () => true;
    const [, col, op, raw] = m;
    if (op === 'ilike') {
      const needle = raw.replace(/^%|%$/g, '').toLowerCase();
      return (r) => String(r[col] == null ? '' : r[col]).toLowerCase().includes(needle);
    }
    if (op === 'is') return (r) => (raw === 'null' ? r[col] == null : r[col] != null);
    return (r) => String(r[col]) === raw;
  });
}

// ── 체이너블 쿼리 빌더 (Supabase PostgREST 흉내) ──────────────
class Query {
  constructor(store, table) {
    this.store = store;
    this.table = table;
    this.op = null;          // 'select' | 'insert' | 'update' | 'delete'
    this.preds = [];         // 행 판별 함수 목록 (AND 결합)
    this.orders = [];        // [{ col, asc }] — 먼저 지정한 것이 우선
    this._single = false;
    this._maybe = false;
    this._returnRows = false;
    this._payload = null;
    this._count = false;
    this._head = false;
    this._range = null;      // [from, to]
  }
  select(_cols, opts) {
    // insert(...).select() · update(...).select() — 바뀐 줄을 돌려받는다
    if (this.op === 'insert' || this.op === 'update') this._returnRows = true;
    else if (!this.op) this.op = 'select';
    if (opts && opts.count) this._count = true;
    if (opts && opts.head) this._head = true;
    return this;
  }
  insert(rows) { this.op = 'insert'; this._payload = rows; return this; }
  update(obj) { this.op = 'update'; this._payload = obj; return this; }
  delete() { this.op = 'delete'; return this; }

  eq(col, val) { this.preds.push((r) => String(r[col]) === String(val)); return this; }
  neq(col, val) { this.preds.push((r) => String(r[col]) !== String(val)); return this; }
  // 시각(ISO 문자열)·숫자 비교 — audit.count 의 "최근 N분" 에 쓴다
  gte(col, val) { this.preds.push((r) => r[col] != null && r[col] >= val); return this; }
  // 실제 DB의 null 과 mock 의 undefined(컬럼 미설정)를 같게 취급한다
  is(col, val) { this.preds.push((r) => (val === null ? r[col] == null : r[col] === val)); return this; }
  // 배열 컬럼이 주어진 값 중 하나라도 포함하는지 (postgres && 연산)
  overlaps(col, vals) {
    const want = (vals || []).map(String);
    this.preds.push((r) => (r[col] || []).some((v) => want.includes(String(v))));
    return this;
  }
  in(col, vals) {
    const set = new Set((vals || []).map(String));
    this.preds.push((r) => set.has(String(r[col])));
    return this;
  }
  or(expr) {
    const fns = parseOr(expr);
    this.preds.push((r) => fns.some((f) => f(r)));
    return this;
  }
  order(col, opts) { this.orders.push({ col, asc: !(opts && opts.ascending === false) }); return this; }
  range(from, to) { this._range = [from, to]; return this; }
  limit(n) { this._range = [0, n - 1]; return this; }
  single() { this._single = true; return this; }
  maybeSingle() { this._single = true; this._maybe = true; return this; }

  _rows() { return (this.store[this.table] = this.store[this.table] || []); }
  _match(rows) { return rows.filter((r) => this.preds.every((f) => f(r))); }
  _run() {
    try {
      const rows = this._rows();
      if (this.op === 'insert') {
        const arr = Array.isArray(this._payload) ? this._payload : [this._payload];
        const inserted = arr.map((r) => ({
          // uuid 컬럼을 쓰는 테이블이 많아 문자열 id 를 기본으로 만든다
          id: r.id != null ? r.id : 'm' + (++seq),
          created_at: new Date().toISOString(),
          // 실제 DB 는 submitted_at 기본값이 now() 다 — 없으면 제출 내역에 "Invalid Date" 가 뜬다
          ...(this.table === 'submissions' ? { submitted_at: new Date().toISOString() } : {}),
          // audit_log.at 도 실제 DB 기본값이 now() — 없으면 로그 시각이 비고 "최근 10분" 세기가 틀린다
          ...(this.table === 'audit_log' ? { at: new Date().toISOString() } : {}),
          ...(DEFAULTS[this.table] || {}),
          ...r,
        }));
        rows.push(...inserted);
        return { data: this._returnRows ? (Array.isArray(this._payload) ? inserted : inserted[0]) : null, error: null };
      }
      if (this.op === 'update') {
        const hit = this._match(rows);
        hit.forEach((r) => Object.assign(r, this._payload));
        return { data: this._returnRows ? hit.map((r) => ({ ...r })) : null, error: null };
      }
      if (this.op === 'delete') {
        const kill = new Set(this._match(rows));
        this.store[this.table] = rows.filter((r) => !kill.has(r));
        return { data: null, error: null };
      }
      // select
      let out = this._match(rows).map((r) => ({ ...r }));
      if (this.orders.length) {
        out.sort((a, b) => {
          for (const { col, asc } of this.orders) {
            const av = a[col], bv = b[col];
            if (av === bv) continue;
            if (av == null) return 1;
            if (bv == null) return -1;
            return (av > bv ? 1 : -1) * (asc ? 1 : -1);
          }
          return 0;
        });
      }
      const total = out.length;
      if (this._range) out = out.slice(this._range[0], this._range[1] + 1);
      if (this._head) return { data: null, count: total, error: null };
      if (this._single) {
        const one = out[0] || null;
        // .single() 은 결과가 없으면 에러, .maybeSingle() 은 null
        if (!one && !this._maybe) return { data: null, count: total, error: { message: 'Row not found' } };
        return { data: one, count: total, error: null };
      }
      return { data: out, count: this._count ? total : null, error: null };
    } catch (e) {
      return { data: null, error: { message: e.message } };
    }
  }
  // thenable: await / Promise.all 모두 지원
  then(resolve, reject) { return Promise.resolve(this._run()).then(resolve, reject); }
}

// 프로세스 전역 스토어 1개 (모든 sb() 호출이 공유)
const _store = seed();

function mockClient() {
  // storage 는 흉내내지 않는다 → qnaStore 가 로컬 디스크 폴백으로 저장한다.
  return { from: (table) => new Query(_store, table), storage: null };
}

module.exports = { mockClient };
