'use strict';

// Q&A 첨부 이미지 저장 어댑터.
// 기본은 Supabase Storage 'qna' 공개 버킷 → 게시글에서 <img src>로 바로 렌더.
// 스토리지가 없거나(개발·mock DB) 실패하면 로컬 uploads/qna/ 로 폴백해
// 개발 중에도 전체 흐름을 테스트할 수 있게 한다. (drive.js와 같은 전략)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sb } = require('./supabase');

const BUCKET = process.env.QNA_BUCKET || 'qna';
const LOCAL_DIR = path.join(__dirname, '..', 'uploads', 'qna');

const MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
};
const ALLOWED = Object.keys(MIME_EXT);

// 확장자·MIME 만으로는 위장 파일을 거를 수 없어 매직 넘버까지 확인한다.
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  const head = buf.slice(0, 6).toString('latin1');
  if (head === 'GIF87a' || head === 'GIF89a') return 'image/gif';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP')
    return 'image/webp';
  return null;
}

function keyFor(mime) {
  const d = new Date();
  const ym = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  return `${ym}/${crypto.randomBytes(12).toString('hex')}.${MIME_EXT[mime]}`;
}

function saveLocal(buffer, key, originalName) {
  const full = path.join(LOCAL_DIR, key);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buffer);
  return { url: `/uploads/qna/${key}`, path: key, name: originalName, local: true };
}

// multer 파일 하나를 저장하고 { url, path, name } 반환. 이미지가 아니면 throw.
async function saveImage(file) {
  const mime = sniff(file.buffer);
  if (!mime || !ALLOWED.includes(mime))
    throw new Error('이미지 파일(JPG · PNG · GIF · WEBP)만 첨부할 수 있습니다.');

  const key = keyFor(mime);
  const name = file.originalname || 'image';

  try {
    const storage = sb().storage;
    if (!storage) return saveLocal(file.buffer, key, name);
    const { error } = await storage.from(BUCKET).upload(key, file.buffer, {
      contentType: mime,
      upsert: false,
    });
    if (error) throw error;
    const { data } = storage.from(BUCKET).getPublicUrl(key);
    if (!data || !data.publicUrl) throw new Error('public URL 없음');
    return { url: data.publicUrl, path: key, name };
  } catch (e) {
    // 버킷 미생성 등 설정 문제로 실패해도 글 작성 자체는 막지 않는다.
    console.warn('[qna] storage 업로드 실패 → 로컬 폴백:', e.message);
    return saveLocal(file.buffer, key, name);
  }
}

async function saveImages(files) {
  const out = [];
  for (const f of files || []) out.push(await saveImage(f));
  return out;
}

// 글·댓글 삭제 시 첨부 정리. 실패해도 삭제 흐름을 막지 않는다.
async function removeImages(images) {
  const remote = (images || []).filter((i) => i && i.path && !i.local).map((i) => i.path);
  const local = (images || []).filter((i) => i && i.path && i.local).map((i) => i.path);
  try {
    if (remote.length && sb().storage) await sb().storage.from(BUCKET).remove(remote);
  } catch (e) {
    console.warn('[qna] storage 삭제 실패:', e.message);
  }
  for (const k of local) {
    try { fs.unlinkSync(path.join(LOCAL_DIR, k)); } catch {}
  }
}

module.exports = { saveImage, saveImages, removeImages, ALLOWED, LOCAL_DIR };
