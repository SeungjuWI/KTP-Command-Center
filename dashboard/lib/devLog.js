'use strict';

// 개발 로그 — 팀의 PDF 불러오기 결과 (audit_log 의 pdf_read_ok / _warn / _fail 줄).
//
// 문제가 있던 불러오기(warn · fail)만 원본 PDF 를 드라이브에 따로 둔다 — 사무국이 원본을 보며 고치게.
//   드라이브: 루트 > 개발로그 > 팀 > PDF 불러오기 원본 > YYYY-MM
//   [확인 완료] 를 누르거나 KEEP_DAYS 가 지나면 드라이브 휴지통으로 보낸다 (30일 안에 되살릴 수 있음).
//   줄(결과 요약)은 남기고 원본만 치운다 — meta.original.removedAt 에 언제 · 왜 치웠는지 적는다.

const { sb } = require('./supabase');
const drive = require('./drive');
const audit = require('./audit');

const KEEP_DAYS = 30;
const MAX_BYTES = 4 * 1024 * 1024; // Vercel 요청 본문 한도(4.5MB) 안
const FOLDER_ROOT = '개발로그';
const FOLDER_ITEM = 'PDF 불러오기 원본';

async function row(id) {
  const { data } = await sb().from('audit_log').select('*').eq('id', id).single();
  return data && audit.DEV_ACTIONS.includes(data.action) ? data : null;
}
async function saveMeta(id, meta) {
  await sb().from('audit_log').update({ meta }).eq('id', id);
}

// 팀이 보낸 원본을 그 줄에 붙인다. 붙일 수 없는 경우는 이유 문자열을 돌려준다.
async function attachOriginal({ id, team, buffer, now = new Date() }) {
  const r = await row(id);
  if (!r || r.actor !== `team:${team.id}`) return { error: 'not_found' };
  if (r.action === 'pdf_read_ok') return { error: 'not_needed' }; // 정상 불러오기는 원본을 두지 않는다
  if (r.meta && r.meta.original) return { error: 'already' };
  // 결과를 보낸 직후에만 받는다 — 예전 줄에 나중에 아무 파일이나 붙이지 못하게
  if (now - new Date(r.at || r.created_at) > 10 * 60 * 1000) return { error: 'too_late' };
  if (!buffer || !buffer.length) return { error: 'empty' };
  if (buffer.length > MAX_BYTES) return { error: 'too_big' };
  if (!drive.isPdfHead(buffer)) return { error: 'not_pdf' };

  const ymd = now.toISOString().slice(0, 10);
  const orig = String((r.meta && r.meta.file && r.meta.file.name) || '원본.pdf').replace(/[\/\\:*?"<>|]/g, '_');
  const kind = r.action === 'pdf_read_fail' ? '못읽음' : '확인필요';
  const saved = await drive.savePdf({
    buffer,
    storedName: `${ymd}_${kind}_${/\.pdf$/i.test(orig) ? orig : `${orig}.pdf`}`,
    year: FOLDER_ROOT,
    teamName: team.name || `팀${team.id}`,
    categoryLabel: FOLDER_ITEM,
    month: ymd.slice(0, 7),
  });
  const original = { fileId: saved.driveFileId, link: saved.driveLink || null, size: buffer.length, at: now.toISOString() };
  await saveMeta(id, { ...(r.meta || {}), original });
  return { ok: true, original };
}

async function removeOriginal(r, why, by, now) {
  const m = r.meta || {};
  if (!m.original || m.original.removedAt) return m;
  await drive.trash(m.original.fileId);
  return { ...m, original: { ...m.original, removedAt: now.toISOString(), removedBy: why, removedActor: by || null } };
}

// [확인 완료] — 원본을 휴지통으로 보내고 확인한 사람 · 시각을 남긴다
async function resolve({ id, by, now = new Date() }) {
  const r = await row(id);
  if (!r) return null;
  if (r.meta && r.meta.resolved) return r.meta;
  const meta = { ...(await removeOriginal(r, 'resolve', by, now)), resolved: { at: now.toISOString(), by: by || null } };
  await saveMeta(id, meta);
  return meta;
}

// KEEP_DAYS 가 지난 원본을 치운다 — 매일 정리 작업과 개발 로그를 열 때 부른다. 치운 개수를 돌려준다.
async function expireOriginals({ now = new Date(), days = KEEP_DAYS } = {}) {
  const cutoff = now.getTime() - days * 24 * 60 * 60 * 1000;
  const { data } = await sb().from('audit_log').select('*').in('action', audit.DEV_PROBLEM)
    .order('at', { ascending: true }).range(0, 999);
  let n = 0;
  for (const r of data || []) {
    const o = r.meta && r.meta.original;
    if (!o || o.removedAt || new Date(o.at).getTime() > cutoff) continue;
    await saveMeta(r.id, await removeOriginal(r, 'expire', null, now));
    n++;
  }
  return n;
}

module.exports = { attachOriginal, resolve, expireOriginals, row, KEEP_DAYS, MAX_BYTES };
