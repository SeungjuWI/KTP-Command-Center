'use strict';

// 팀 익명 닉네임 — "활기찬 독수리" 처럼 형용사 + 동물.
// 팀은 다른 팀의 글을 볼 수 있지만 어느 팀인지는 모른다. 대신 닉네임은 팀마다
// 고정·고유해서 "같은 사람이 이어 쓴 글"이라는 맥락은 유지된다.
// (관리자만 nickname ↔ 팀 실명 매핑을 본다.)

const { sb } = require('./supabase');

const ADJ = [
  '활기찬', '든든한', '다정한', '씩씩한', '슬기로운', '유쾌한', '차분한', '따뜻한',
  '반짝이는', '부지런한', '용감한', '상냥한', '명랑한', '늠름한', '산뜻한', '정직한',
  '재빠른', '온화한', '야무진', '우아한', '다부진', '싱그러운', '훈훈한', '담대한',
];
const ANIMAL = [
  '독수리', '곰', '여우', '사슴', '고래', '수달', '판다', '펭귄',
  '호랑이', '늑대', '부엉이', '다람쥐', '코끼리', '기린', '돌고래', '치타',
  '물개', '너구리', '고슴도치', '알파카', '백조', '하마', '재규어', '미어캣',
];

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const combos = ADJ.length * ANIMAL.length; // 576

// 이미 쓰이는 닉네임을 피해 하나 뽑는다. 조합이 동날 일은 없지만(576개)
// 만약을 대비해 마지막엔 숫자 접미사를 붙인다.
function generate(taken) {
  for (let i = 0; i < 40; i++) {
    const n = `${pick(ADJ)} ${pick(ANIMAL)}`;
    if (!taken.has(n)) return n;
  }
  for (let i = 2; i < combos; i++) {
    const n = `${pick(ADJ)} ${pick(ANIMAL)} ${i}`;
    if (!taken.has(n)) return n;
  }
  return `이름없는 팀 ${Date.now()}`;
}

// 팀에 닉네임이 없으면 발급해서 저장하고 반환. 있으면 그대로 반환.
async function ensureFor(team) {
  if (team && team.nickname) return team.nickname;
  if (!team || !team.id) return null;

  const { data: rows } = await sb().from('teams').select('nickname');
  const taken = new Set((rows || []).map((r) => r.nickname).filter(Boolean));

  // unique 인덱스와 경합하면(동시 접속) 다시 뽑는다.
  for (let attempt = 0; attempt < 5; attempt++) {
    const nickname = generate(taken);
    const { error } = await sb().from('teams').update({ nickname }).eq('id', team.id);
    if (!error) return nickname;
    taken.add(nickname);
  }
  return null;
}

// 여러 팀의 닉네임을 한 번에 확보(목록 렌더용). id → nickname 맵 반환.
async function mapFor(teamIds) {
  const ids = [...new Set((teamIds || []).filter(Boolean))];
  if (!ids.length) return {};
  const { data: rows } = await sb().from('teams').select('id, nickname').in('id', ids);
  const map = {};
  for (const t of rows || []) {
    map[t.id] = t.nickname || (await ensureFor(t));
  }
  return map;
}

module.exports = { ensureFor, mapFor };
