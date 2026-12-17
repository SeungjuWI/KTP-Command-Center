'use strict';
// 개발 로그 원본 정리 — 30일 지난 원본은 휴지통으로, 기록은 남긴다 (mock DB · 드라이브 없이 로컬 폴백)

process.env.DEV_MOCK_DB = '1';
for (const k of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN']) process.env[k] = '';

const test = require('node:test');
const assert = require('node:assert');
const { sb } = require('../lib/supabase');
const devLog = require('../lib/devLog');

const PDF = Buffer.from('%PDF-1.7\n%%EOF\n');
const team = { id: 999, name: '정리테스트팀' };

async function addRow(action, at) {
  const { data } = await sb().from('audit_log').insert({
    actor: `team:${team.id}`, action, target: String(team.id), at,
    meta: { file: { name: '정리.pdf' }, status: action.replace('pdf_read_', ''), team: team.name },
  }).select('id').single();
  return data.id;
}

test('attachOriginal → expireOriginals: 30일 지난 원본만 지우고, 기록 · 최근 원본은 그대로', async () => {
  const now = new Date();
  const oldId = await addRow('pdf_read_warn', now.toISOString());
  const newId = await addRow('pdf_read_fail', now.toISOString());
  const a = await devLog.attachOriginal({ id: oldId, team, buffer: PDF, now });
  const b = await devLog.attachOriginal({ id: newId, team, buffer: PDF, now });
  assert.ok(a.ok && b.ok);
  // 첫 원본을 31일 전에 받은 것처럼
  const row = await devLog.row(oldId);
  const past = new Date(now.getTime() - 31 * 864e5).toISOString();
  await sb().from('audit_log').update({ meta: { ...row.meta, original: { ...row.meta.original, at: past } } }).eq('id', oldId);

  const n = await devLog.expireOriginals({ now });
  assert.ok(n >= 1);
  const gone = await devLog.row(oldId);
  assert.strictEqual(gone.meta.original.removedBy, 'expire');
  assert.strictEqual(gone.meta.file.name, '정리.pdf', '기록은 남는다');
  assert.ok(!(await devLog.row(newId)).meta.original.removedAt, '최근 원본은 남는다');
  // 다시 돌려도 이미 지운 것은 세지 않는다
  assert.strictEqual(await devLog.expireOriginals({ now }), 0);
  await devLog.resolve({ id: newId, by: 'test' }); // 로컬 파일 정리
});

test('attachOriginal: 결과를 보낸 지 10분이 지났거나 4MB 넘으면 받지 않는다', async () => {
  const now = new Date();
  const id = await addRow('pdf_read_warn', new Date(now.getTime() - 11 * 60000).toISOString());
  assert.strictEqual((await devLog.attachOriginal({ id, team, buffer: PDF, now })).error, 'too_late');
  const id2 = await addRow('pdf_read_warn', now.toISOString());
  const big = Buffer.concat([PDF, Buffer.alloc(devLog.MAX_BYTES)]);
  assert.strictEqual((await devLog.attachOriginal({ id: id2, team, buffer: big, now })).error, 'too_big');
});
