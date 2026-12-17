'use strict';

// 자료실 파일 저장 어댑터.
// 기본은 Supabase Storage 'library' 버킷(비공개) — 내려받기는 늘 서버가 대신 읽어서 준다.
// 스토리지가 없거나(개발·mock DB) 실패하면 uploads/library/ 로 폴백해
// 로컬에서도 올리기→내려받기 전체 흐름을 그대로 확인할 수 있게 한다. (qnaStore.js 와 같은 전략)

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { sb } = require('./supabase');

const BUCKET = process.env.LIBRARY_BUCKET || 'library';
const LOCAL_DIR = path.join(__dirname, '..', 'uploads', 'library');

// 사무국이 올릴 법한 서식·안내 문서만. 실행파일이 섞이지 않게 확장자를 먼저 좁힌다.
const EXT_MIME = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  doc: 'application/msword',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  ppt: 'application/vnd.ms-powerpoint',
  pdf: 'application/pdf',
  hwp: 'application/x-hwp',
  hwpx: 'application/hwp+zip',
  zip: 'application/zip',
  csv: 'text/csv',
  txt: 'text/plain',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
};
const ALLOWED_EXT = Object.keys(EXT_MIME);

// 확장자만 믿지 않는다 — 앞머리 몇 바이트로 실제 형식을 한 번 더 확인한다.
// (xlsx·docx·pptx·hwpx·zip 은 모두 zip 이라 'PK', 옛 오피스/한글은 OLE 헤더)
function sniff(buf) {
  if (!buf || buf.length < 8) return null;
  const head4 = buf.slice(0, 4);
  if (head4.toString('latin1') === '%PDF') return 'pdf';
  if (head4[0] === 0x50 && head4[1] === 0x4b) return 'zip'; // PK\x03\x04
  if (buf.slice(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]))) return 'ole';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (head4[0] === 0xff && head4[1] === 0xd8 && head4[2] === 0xff) return 'jpg';
  return null;
}

const FAMILY = {
  xlsx: 'zip', docx: 'zip', pptx: 'zip', hwpx: 'zip', zip: 'zip',
  xls: 'ole', doc: 'ole', ppt: 'ole', hwp: 'ole',
  pdf: 'pdf', png: 'png', jpg: 'jpg', jpeg: 'jpg',
  csv: null, txt: null, // 텍스트는 매직 넘버가 없다
};

function extOf(name) {
  return path.extname(String(name || '')).replace('.', '').toLowerCase();
}

// 저장 경로. 원본 파일명은 DB 에만 두고, 저장 키는 무작위로 — 이름만 알고 찔러보는 접근을 막는다.
function keyFor(ext) {
  const d = new Date();
  const ym = `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}`;
  return `${ym}/${crypto.randomBytes(12).toString('hex')}.${ext}`;
}

// 배포판(Vercel)의 디스크는 요청이 끝나면 사라진다 — 거기에 폴백 저장하면
// 팀이 내려받을 때 파일이 없다. 그래서 배포판에서는 폴백하지 않고 분명히 실패시킨다.
function ephemeralDisk() {
  return !!process.env.VERCEL;
}

function saveLocal(buffer, key) {
  const full = path.join(LOCAL_DIR, key);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, buffer);
  return { kind: 'local', path: key };
}

// multer 파일 하나를 저장하고 { kind, path, mime, size, ext } 반환. 형식이 아니면 throw.
async function save(file) {
  const ext = extOf(file.originalname);
  if (!ALLOWED_EXT.includes(ext))
    throw new Error(`올릴 수 없는 형식입니다(.${ext || '?'}). 엑셀·한글·워드·PDF·이미지·ZIP 만 올릴 수 있어요.`);
  const want = FAMILY[ext];
  if (want && sniff(file.buffer) !== want)
    throw new Error(`파일 내용이 확장자(.${ext})와 맞지 않습니다. 원본 파일이 맞는지 확인해주세요.`);

  const mime = EXT_MIME[ext];
  const key = keyFor(ext);
  const size = file.buffer.length;

  try {
    const storage = sb().storage;
    if (!storage) throw new Error('storage 없음');
    const { error } = await storage.from(BUCKET).upload(key, file.buffer, {
      contentType: mime,
      upsert: false,
    });
    if (error) throw error;
    return { kind: 'supabase', path: key, mime, size, ext };
  } catch (e) {
    if (ephemeralDisk())
      throw new Error(
        `자료실 저장소가 준비되지 않았습니다. Supabase Storage 에 '${BUCKET}' 버킷을 만든 뒤 다시 올려주세요. (${e.message})`,
      );
    // 개발·로컬에서는 버킷이 없어도 전체 흐름을 볼 수 있게 디스크에 둔다.
    console.warn('[library] storage 업로드 실패 → 로컬 폴백:', e.message);
    return { ...saveLocal(file.buffer, key), mime, size, ext };
  }
}

// 파일 본체를 Buffer 로 읽는다. 자료실 파일은 서식 문서라 크지 않아 통째로 읽어도 된다.
async function read(rec) {
  if (!rec || !rec.storage_path) throw new Error('파일 정보가 없습니다.');
  if (rec.storage_kind === 'local') {
    const full = path.join(LOCAL_DIR, rec.storage_path);
    if (!full.startsWith(LOCAL_DIR)) throw new Error('잘못된 경로입니다.');
    return fs.readFileSync(full);
  }
  const storage = sb().storage;
  if (!storage) throw new Error('파일 저장소가 설정되지 않았습니다.');
  const { data, error } = await storage.from(BUCKET).download(rec.storage_path);
  if (error || !data) throw new Error((error && error.message) || '파일을 읽지 못했습니다.');
  return Buffer.from(await data.arrayBuffer());
}

// 파일 삭제. 본체가 안 지워져도 목록에서는 사라지게 한다(찌꺼기보다 화면이 먼저).
async function remove(rec) {
  try {
    if (!rec || !rec.storage_path) return;
    if (rec.storage_kind === 'local') {
      fs.unlinkSync(path.join(LOCAL_DIR, rec.storage_path));
      return;
    }
    const storage = sb().storage;
    if (storage) await storage.from(BUCKET).remove([rec.storage_path]);
  } catch (e) {
    console.warn('[library] 파일 삭제 실패:', e.message);
  }
}

module.exports = { save, read, remove, ALLOWED_EXT, EXT_MIME, extOf, sniff, LOCAL_DIR, BUCKET };
