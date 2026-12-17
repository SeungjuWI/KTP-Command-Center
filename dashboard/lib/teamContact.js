'use strict';

// 팀에게 무언가를 알릴 때 **누구에게** 보낼지 고른다.
//
// 팀 계정에는 이메일 칸이 따로 없다. 팀이 마이페이지에 적어둔 팀원 명단이 곧 연락처다.
// 받을 사람은 둘이다 — 협약 당사자인 **대표**와, 그 신청서를 실제로 쓴 **신청인**.
// (대표가 직접 쓴 경우가 대부분이라 실제로는 한 명인 때가 많다)
//
// 명단 전원에게 보내지 않는 이유는 두 가지다.
//
//   1. 사업계획 변경신청 승인·보완요청은 대표와 담당자가 처리할 내용이다.
//      명단에는 인턴·계약직도 들어 있어 사업비·인력 변경 내역이 그대로 퍼진다.
//   2. Resend 는 수신자 1명을 1건으로 센다("Multiple To, CC, or BCC recipients in
//      sent emails count as separate emails towards this quota"). 3명이면 3건이다.
//      무료 플랜은 하루 100건이라, 사무국이 마감일에 몰아서 승인하면 한도에 닿는다.
//      한도를 넘으면 메일은 조용히 실패한다 — 팀은 못 받았는데 아무도 모른다.
//
// 나머지 팀원은 팀 화면의 빨간 점으로 확인한다.

// 직책이 대표인가. 팀이 자유롭게 적는 칸이라 표기가 제각각이다.
// '부대표' 는 '대표' 를 품고 있으므로 따로 떼어낸다.
const LEAD = /(공동\s*)?대표(이사)?$|^CEO$/i;

function isLead(jobTitle) {
  const t = String(jobTitle == null ? '' : jobTitle).trim();
  if (!t) return false;
  if (/부\s*대표/.test(t)) return false;
  return LEAD.test(t);
}

const mail = (v) => String(v == null ? '' : v).trim();
const usable = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail(v));

// 팀원 명단에서 결과를 받을 사람의 이메일을 고른다.
//   1) 직책이 대표인 사람 (공동대표가 둘이면 둘 다 — 실제로 둘 다 당사자다)
//   2) 없거나 그 사람 이메일이 비었으면 명단 맨 위 한 사람
//      (관례상 대표 자리다. 아무에게도 안 보내면 승인 통지가 소리 없이 사라진다)
//   3) 쓸 수 있는 주소가 하나도 없으면 빈 배열 — 부르는 쪽이 조용히 건너뛴다
//
// 어느 쪽으로 가든 한 통에 한 명이다(공동대표만 예외).
function pickLead(members) {
  const list = (Array.isArray(members) ? members : [])
    .filter((m) => m && usable(m.email));
  if (!list.length) return [];

  const leads = list.filter((m) => isLead(m.job_title));
  if (leads.length) return leads.map((m) => mail(m.email));

  const first = list
    .slice()
    .sort((a, b) => Number(a.sort_order || 0) - Number(b.sort_order || 0))[0];
  return [mail(first.email)];
}

// 신청서의 '신청인' 칸은 이름만 적는 자리다(이메일을 받지 않는다).
// 그 이름으로 명단에서 같은 사람을 찾아 이메일을 꺼낸다.
// 띄어쓰기와 대소문자는 무시한다 — '홍 길동' 이라 적어도 '홍길동' 을 찾아야 한다.
const nameKey = (v) => String(v == null ? '' : v).replace(/\s+/g, '').toLowerCase();

function findByName(members, name) {
  const key = nameKey(name);
  if (!key) return null;
  return members.find((m) => nameKey(m.name) === key) || null;
}

// 결과를 알릴 사람들 — 대표 + 신청인, 중복은 한 번만.
// 신청인을 명단에서 못 찾으면(외부 대행사가 적었거나 오타) 대표에게만 간다.
// 많아야 두 명이다. 공동대표가 둘이고 신청인이 또 다른 사람이면 셋이 될 수 있지만,
// 그건 실제로 그 셋이 모두 당사자인 경우다.
function pickRecipients(members, applicant) {
  const list = (Array.isArray(members) ? members : [])
    .filter((m) => m && usable(m.email));
  if (!list.length) return [];

  const out = [];
  const seen = new Set();
  const add = (v) => {
    const e = mail(v);
    const k = e.toLowerCase();
    if (!e || seen.has(k)) return;
    seen.add(k);
    out.push(e);
  };

  pickLead(list).forEach(add);              // 대표 (없으면 명단 맨 위 대타)
  const writer = findByName(list, applicant);
  if (writer) add(writer.email);            // 신청인 — 이미 대표면 add 가 걸러낸다
  return out;
}

module.exports = { pickLead, pickRecipients, isLead };
