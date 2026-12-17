'use strict';

// 구글드라이브 저장 어댑터.
// 드라이브 크레덴셜이 .env에 있으면 드라이브에 「팀명 > 항목」 폴더로 업로드,
// 없으면 로컬(uploads/archive/)로 폴백해 개발 중에도 전체 흐름을 테스트할 수 있게 함.

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

// googleapis 는 require 만으로 수 초가 걸린다(측정 3.8s). 화면을 여는 요청은
// 드라이브를 건드리지 않으므로, 실제로 업로드할 때 처음 불러온다.
// 미리 불러두면 콜드 스타트마다 그 시간을 전부 문다.
let _google = null;
function googleApi() {
  if (!_google) _google = require('googleapis').google;
  return _google;
}

const LOCAL_DIR = path.join(__dirname, '..', 'uploads', 'archive');

function enabled() {
  // drive.file 스코프는 앱이 만든 폴더만 접근 가능 → 루트 폴더도 앱이 직접 생성.
  // (수동 생성 폴더 ID는 접근 불가하므로 GDRIVE_ROOT_FOLDER_ID는 요구하지 않음)
  return !!(
    process.env.GOOGLE_CLIENT_ID &&
    process.env.GOOGLE_CLIENT_SECRET &&
    process.env.GOOGLE_REFRESH_TOKEN
  );
}

// 앱 소유 루트 폴더 find-or-create (My Drive 루트에 생성 → 운영사무국 드라이브에 표시됨)
async function getRoot(drive) {
  const name = process.env.GDRIVE_ROOT_FOLDER_NAME || 'KTP_정착지원비_증빙';
  return ensureFolder(drive, name, 'root');
}

function driveClient() {
  const google = googleApi();
  const o = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
  o.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
  return google.drive({ version: 'v3', auth: o });
}

// 부모 아래에 name 폴더가 있으면 그 id, 없으면 생성해서 id 반환
async function ensureFolder(drive, name, parentId) {
  const safe = name.replace(/'/g, "\\'");
  const q = `name='${safe}' and '${parentId}' in parents and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const list = await drive.files.list({ q, fields: 'files(id,name)', spaces: 'drive' });
  if (list.data.files && list.data.files.length) return list.data.files[0].id;
  const created = await drive.files.create({
    requestBody: { name, mimeType: 'application/vnd.google-apps.folder', parents: [parentId] },
    fields: 'id',
  });
  return created.data.id;
}

// buffer(PDF)를 저장. 폴더 구조: 루트 > 연도 > 팀 > 항목 > (월별)
async function savePdf({ buffer, storedName, year, teamName, categoryLabel, month }) {
  if (!enabled()) return saveLocal({ buffer, storedName, year, teamName, categoryLabel, month });

  const drive = driveClient();
  const rootId = await getRoot(drive);
  const yearFolder = await ensureFolder(drive, String(year || '기타'), rootId);
  const teamFolder = await ensureFolder(drive, teamName, yearFolder);
  let parent = await ensureFolder(drive, categoryLabel, teamFolder);
  if (month) parent = await ensureFolder(drive, month, parent); // 월별 (YYYY-MM)
  const res = await drive.files.create({
    requestBody: { name: storedName, parents: [parent] },
    media: { mimeType: 'application/pdf', body: Readable.from(buffer) },
    fields: 'id, webViewLink',
  });
  return {
    backend: 'drive',
    driveFileId: res.data.id,
    driveLink: res.data.webViewLink,
    storedName,
  };
}

// 웹 스트림(Vercel Blob 등)을 드라이브로 그대로 흘려보낸다.
// 100MB 파일을 통째로 메모리에 올리지 않기 위해 버퍼링하지 않는다.
// 다만 앞부분만 먼저 읽어 실제 PDF 인지 확인한다 — 브라우저가 직접 올린 파일이라
// 서버가 바이트를 검사할 기회가 여기밖에 없다.
async function savePdfFromStream({ stream, storedName, year, teamName, categoryLabel, month }) {
  const reader = stream.getReader();
  const first = await reader.read();
  const headBuf = Buffer.from(first.value || []);
  if (!isPdfHead(headBuf)) {
    try { await reader.cancel(); } catch {}
    throw new Error('PDF 파일이 아닙니다. 증빙은 PDF 로 변환해서 올려주세요.');
  }

  // 먼저 읽은 앞 조각을 되돌려 붙인 Node 스트림을 만든다
  const body = new Readable({ read() {} });
  body.push(headBuf);
  (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        body.push(Buffer.from(value));
      }
      body.push(null);
    } catch (e) {
      body.destroy(e);
    }
  })();

  if (!enabled()) return saveLocalFromStream({ body, storedName, year, teamName, categoryLabel, month });

  const drive = driveClient();
  const rootId = await getRoot(drive);
  const yearFolder = await ensureFolder(drive, String(year || '기타'), rootId);
  const teamFolder = await ensureFolder(drive, teamName, yearFolder);
  let parent = await ensureFolder(drive, categoryLabel, teamFolder);
  if (month) parent = await ensureFolder(drive, month, parent);
  const res = await drive.files.create({
    requestBody: { name: storedName, parents: [parent] },
    media: { mimeType: 'application/pdf', body },
    fields: 'id, webViewLink',
  });
  return {
    backend: 'drive',
    driveFileId: res.data.id,
    driveLink: res.data.webViewLink,
    storedName,
  };
}

function isPdfHead(buf) {
  return buf && buf.slice(0, 5).toString('latin1').startsWith('%PDF-');
}

// 드라이브 미설정(개발) 시 로컬로 흘려보내기
function saveLocalFromStream({ body, storedName, year, teamName, categoryLabel, month }) {
  const segs = [String(year || '기타'), sanitize(teamName), sanitize(categoryLabel)];
  if (month) segs.push(month);
  const dir = path.join(LOCAL_DIR, ...segs);
  fs.mkdirSync(dir, { recursive: true });
  let target = path.join(dir, storedName);
  let n = 1;
  while (fs.existsSync(target)) target = path.join(dir, storedName.replace(/\.pdf$/i, `_${++n}.pdf`));
  return new Promise((resolve, reject) => {
    const out = fs.createWriteStream(target);
    body.pipe(out);
    out.on('finish', () => resolve({
      backend: 'local',
      driveFileId: 'local:' + path.relative(LOCAL_DIR, target),
      driveLink: null,
      storedName: path.basename(target),
    }));
    out.on('error', reject);
  });
}

// 로컬 폴백: uploads/archive/<연도>/<팀>/<항목>/(월)/<파일>
function saveLocal({ buffer, storedName, year, teamName, categoryLabel, month }) {
  const segs = [String(year || '기타'), sanitize(teamName), sanitize(categoryLabel)];
  if (month) segs.push(month);
  const dir = path.join(LOCAL_DIR, ...segs);
  fs.mkdirSync(dir, { recursive: true });
  let target = path.join(dir, storedName);
  let n = 1;
  while (fs.existsSync(target)) {
    target = path.join(dir, storedName.replace(/\.pdf$/i, `_${++n}.pdf`));
  }
  fs.writeFileSync(target, buffer);
  const rel = path.relative(LOCAL_DIR, target);
  return {
    backend: 'local',
    driveFileId: 'local:' + rel,
    driveLink: null,
    storedName: path.basename(target),
  };
}

function sanitize(s) {
  return String(s).replace(/[\/\\:*?"<>|]/g, '_').trim();
}

// 로컬 폴백 파일 스트리밍(관리자 열람용)
function streamLocal(driveFileId, res, { fileName } = {}) {
  const rel = driveFileId.replace(/^local:/, '');
  const p = path.join(LOCAL_DIR, rel);
  if (!fs.existsSync(p)) return res.status(404).end();
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', contentDisposition(fileName));
  fs.createReadStream(p).pipe(res);
}

// 드라이브 파일을 우리 서버를 거쳐 그대로 내려보낸다(관리자 계정 자격으로 대신 읽어줌).
// 팀에게 webViewLink 를 그냥 열게 하면 드라이브 권한이 없어 "액세스 권한 필요" 가 뜬다.
// 파일을 공유 설정으로 열어주는 대신, 바이트만 흘려보내 원본 그대로 보여준다.
// 성공하면 true, 흘려보내지 못했으면 false(호출한 쪽에서 링크로 폴백).
async function streamDrive(driveFileId, res, { fileName } = {}) {
  if (!driveFileId || !enabled()) return false;
  try {
    const drive = driveClient();
    const r = await drive.files.get(
      { fileId: driveFileId, alt: 'media' },
      { responseType: 'stream' },
    );
    if (res.headersSent) return true;
    res.setHeader('Content-Type', 'application/pdf');
    // 미리보기이므로 브라우저 뷰어로 연다. 파일명은 저장할 때 쓰인다.
    res.setHeader('Content-Disposition', contentDisposition(fileName));
    // 증빙은 팀 본인 것만 열리므로 중간 캐시에 남지 않게 한다
    res.setHeader('Cache-Control', 'private, no-store');
    const len = r.headers && (r.headers['content-length'] || r.headers['Content-Length']);
    if (len) res.setHeader('Content-Length', len);
    return await new Promise((resolve) => {
      r.data.on('error', () => { res.destroy(); resolve(true); });
      r.data.on('end', () => resolve(true));
      r.data.pipe(res);
    });
  } catch {
    // 쿼터·네트워크·삭제된 파일 — 호출한 쪽이 폴백을 결정한다
    return false;
  }
}

// 제출본을 통째로 메모리에 읽는다 — 서버에서 쪽만 떼어 보낼 때(반복 서류 자동 불러오기) 쓴다.
// 없거나 못 읽으면 null.
async function readBuffer(driveFileId) {
  if (!driveFileId) return null;
  if (String(driveFileId).startsWith('local:')) {
    const p = path.join(LOCAL_DIR, String(driveFileId).replace(/^local:/, ''));
    try { return fs.readFileSync(p); } catch { return null; }
  }
  if (!enabled()) return null;
  try {
    const r = await driveClient().files.get(
      { fileId: driveFileId, alt: 'media' },
      { responseType: 'arraybuffer' },
    );
    return Buffer.from(r.data);
  } catch {
    return null;
  }
}

// 한글 파일명이 헤더에서 깨지지 않게 RFC 5987 형식을 함께 붙인다
function contentDisposition(fileName) {
  if (!fileName) return 'inline';
  const ascii = String(fileName).replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

async function remove(driveFileId) {
  if (!driveFileId) return;
  if (driveFileId.startsWith('local:')) {
    const p = path.join(LOCAL_DIR, driveFileId.replace(/^local:/, ''));
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return;
  }
  if (enabled()) {
    try { await driveClient().files.delete({ fileId: driveFileId }); } catch { /* 이미 없음 */ }
  }
}

// 휴지통으로 보내기 — remove(영구 삭제)와 달리 드라이브 휴지통에서 30일 안에 되살릴 수 있다.
// 개발 로그 원본처럼 "다 봤으면 치우되 실수는 되돌릴 수 있게" 할 때 쓴다. 로컬 폴백은 그냥 지운다.
async function trash(driveFileId) {
  if (!driveFileId) return;
  if (driveFileId.startsWith('local:')) {
    const p = path.join(LOCAL_DIR, driveFileId.replace(/^local:/, ''));
    if (fs.existsSync(p)) fs.unlinkSync(p);
    return;
  }
  if (enabled()) {
    try {
      await driveClient().files.update({ fileId: driveFileId, requestBody: { trashed: true } });
    } catch { /* 이미 없음 */ }
  }
  _existsCache.delete(driveFileId);
}

// 파일이 아직 드라이브에 있는지 확인 (여러 개를 한 번에).
// 아카이브에서 "파일 없음" 을 표시하기 위한 것 — 드라이브에서 직접 지운 경우를 잡아낸다.
// 결과는 잠깐 캐시한다. 목록을 열 때마다 수십 번씩 드라이브를 두드리지 않기 위함.
const _existsCache = new Map(); // id → { at, ok, size }
const EXISTS_TTL = 60 * 1000;

// 파일 존재 여부 + 크기를 한 번에.
// 반환: Map<fileId, { ok: boolean, size: number|null }>
// 어차피 존재 확인을 위해 files.get 을 부르므로 size 를 같이 받아온다
// (컬럼을 새로 만들지 않아도 되고, 예전에 올린 기록도 크기가 보인다).
async function statMany(fileIds) {
  const out = new Map();
  const now = Date.now();
  const toCheck = [];

  for (const id of new Set((fileIds || []).filter(Boolean))) {
    if (String(id).startsWith('local:')) {
      const f = path.join(LOCAL_DIR, String(id).replace(/^local:/, ''));
      let size = null;
      try { size = fs.statSync(f).size; } catch {}
      out.set(id, { ok: size != null, size });
      continue;
    }
    const c = _existsCache.get(id);
    if (c && now - c.at < EXISTS_TTL) out.set(id, { ok: c.ok, size: c.size });
    else toCheck.push(id);
  }
  if (!toCheck.length || !enabled()) {
    // 드라이브 미설정이면 판단하지 않는다 (있다고 보고 크기는 모름)
    toCheck.forEach((id) => out.set(id, { ok: true, size: null }));
    return out;
  }

  const drive = driveClient();
  // 동시 요청 수를 제한해 쿼터를 아낀다
  const LIMIT = 8;
  for (let i = 0; i < toCheck.length; i += LIMIT) {
    await Promise.all(toCheck.slice(i, i + LIMIT).map(async (id) => {
      let ok = true;
      let size = null;
      try {
        const r = await drive.files.get({ fileId: id, fields: 'id, trashed, size' });
        ok = !(r.data && r.data.trashed);
        // size 는 문자열로 온다. 구글 문서류는 아예 없다.
        if (r.data && r.data.size != null) size = Number(r.data.size) || null;
      } catch (e) {
        // 404/410 이면 삭제된 것. 그 밖의 오류(쿼터·네트워크)는 '있다'로 둔다 —
        // 일시적 장애 때문에 멀쩡한 기록이 "파일 없음" 으로 보이면 안 되므로.
        const code = e && (e.code || e.status);
        ok = !(code === 404 || code === 410);
      }
      _existsCache.set(id, { at: Date.now(), ok, size });
      out.set(id, { ok, size });
    }));
  }
  return out;
}

// 관리자용: 루트 폴더의 구글드라이브 열람 URL (없으면 null)
async function getRootUrl() {
  if (!enabled()) return null;
  const id = await getRoot(driveClient());
  return `https://drive.google.com/drive/folders/${id}`;
}

module.exports = {
  enabled, savePdf, savePdfFromStream, streamLocal, streamDrive, readBuffer,
  remove, trash, getRootUrl, isPdfHead, statMany,
};
