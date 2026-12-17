'use strict';

// Vercel Blob 임시 경유지.
//
// 왜 필요한가 —
//   Vercel Functions 는 요청 본문이 4.5MB 를 넘으면 함수에 닿기도 전에 413 으로 끊는다.
//   (요금제와 무관한 플랫폼 고정값) 그래서 큰 증빙 PDF 는 브라우저에서 함수로 보낼 수 없다.
//
// 어떻게 푸는가 —
//   ① 브라우저 → Vercel Blob 으로 직접 업로드 (함수를 안 지나므로 4.5MB 와 무관)
//   ② 함수가 Blob 에서 스트리밍으로 읽어 구글드라이브로 옮김 (아웃바운드라 제한 없음)
//   ③ 옮긴 뒤 Blob 임시 파일 삭제
//
// 최종 저장소는 여전히 구글드라이브다. Blob 은 경유지일 뿐이라 오래 남기지 않는다.

// @vercel/blob 도 require 에 0.6초쯤 든다. 파일을 실제로 옮길 때만 불러온다.
let _blob = null;
function blob() {
  if (!_blob) _blob = require('@vercel/blob');
  return _blob;
}

const PREFIX = 'stage/'; // 임시 업로드는 전부 이 아래에 둔다 (정리 스크립트가 이 접두사를 본다)

function enabled() {
  return !!process.env.BLOB_READ_WRITE_TOKEN;
}

// 팀별로 경로를 나눠 다른 팀 파일을 덮어쓰지 못하게 한다.
function pathFor(teamId, fileName) {
  const safe = String(fileName || 'file.pdf').replace(/[^\w.\-가-힣 ()]/g, '_').slice(-120);
  const rand = Math.random().toString(36).slice(2, 10);
  return `${PREFIX}${teamId}/${Date.now()}-${rand}-${safe}`;
}

// 우리가 발급한 경로인지 + 이 팀 것인지 확인 (남의 blob URL 을 넘겨 가로채는 것 방지)
function ownedBy(url, teamId) {
  try {
    const p = decodeURIComponent(new URL(url).pathname).replace(/^\//, '');
    return p.startsWith(`${PREFIX}${teamId}/`);
  } catch {
    return false;
  }
}

async function meta(url) {
  return blob().head(url, { token: process.env.BLOB_READ_WRITE_TOKEN });
}

// 스트림으로 읽는다 — 100MB 를 통째로 메모리에 올리지 않기 위함
async function openStream(url) {
  const r = await blob().get(url, {
    access: 'private',
    token: process.env.BLOB_READ_WRITE_TOKEN,
  });
  if (!r || r.statusCode !== 200 || !r.stream)
    throw new Error('임시 저장소에서 파일을 읽지 못했습니다.');
  return r.stream;
}

// 드라이브 이관이 끝났으면 지운다. 실패해도 제출은 막지 않는다(찌꺼기는 정리 스크립트가 처리).
async function remove(url) {
  try {
    await blob().del(url, { token: process.env.BLOB_READ_WRITE_TOKEN });
    return true;
  } catch (e) {
    console.warn('[blob] 임시 파일 삭제 실패:', e.message);
    return false;
  }
}

// 오래된 임시 파일 청소.
// 제출이 끝까지 성공했을 때만 remove() 가 도는 구조라, 업로드 중 탭을 닫거나
// 검증에서 막히면 찌꺼기가 남는다. 그걸 주기적으로 걷어낸다.
// stage/ 접두사만 보고, 기본 24시간이 지난 것만 지운다(진행 중인 제출 보호).
async function cleanupStale(opts) {
  const o = opts || {};
  const hours = Number(o.hours) > 0 ? Number(o.hours) : 24;
  const apply = !!o.apply;
  const token = process.env.BLOB_READ_WRITE_TOKEN;
  if (!token) throw new Error('BLOB_READ_WRITE_TOKEN 이 없습니다.');

  const cutoff = Date.now() - hours * 3600 * 1000;
  const targets = [];
  let cursor;
  let total = 0;
  let totalBytes = 0;
  do {
    const r = await blob().list({ token, prefix: PREFIX, cursor, limit: 1000 });
    for (const b of r.blobs) {
      total += 1;
      totalBytes += b.size || 0;
      if (o.all || new Date(b.uploadedAt).getTime() < cutoff) targets.push(b);
    }
    cursor = r.hasMore ? r.cursor : null;
  } while (cursor);

  const bytes = targets.reduce((a, b) => a + (b.size || 0), 0);
  if (!apply) return { total, totalBytes, targets, deleted: 0, bytes, failed: 0 };

  let deleted = 0;
  let failed = 0;
  for (const b of targets) {
    try { await blob().del(b.url, { token }); deleted += 1; }
    catch { failed += 1; }
  }
  return { total, totalBytes, targets, deleted, bytes, failed };
}

module.exports = { enabled, pathFor, ownedBy, meta, openStream, remove, cleanupStale, PREFIX };
