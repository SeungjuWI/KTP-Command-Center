'use strict';

// 자료실 라우트 — 팀용(읽기·내려받기) / 관리자용(올리기·정리).
//   팀   : 링크 토큰으로만 신원을 확인한다. 보이기가 켜진 파일만, 내려받기만 된다.
//   관리자: 묶음·파일을 만들고 이름·순서·공개를 고치고 지운다.
// server.js 가 requireDb / guard / audit 를 주입한다.

const crypto = require('crypto');
const multer = require('multer');
const { sb } = require('./supabase');
const store = require('./libraryStore');
const zip = require('./zip');

// 한 번에 올릴 수 있는 크기·개수.
// Vercel 함수는 본문이 크면 함수에 닿기도 전에 끊기므로, 서식 문서 크기에 맞춰 넉넉히만 잡는다.
const FILE_MAX_MB = Number(process.env.LIBRARY_MAX_MB) || 15;
const FILE_MAX_N = 30;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: FILE_MAX_MB * 1024 * 1024, files: FILE_MAX_N },
});

const trim = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

// multer 는 multipart 의 파일명을 latin1 로 읽어 넘긴다 — "정산내역서" 가 "ì •ì‚°..." 이 된다.
// UTF-8 로 되돌리되, 되돌린 결과가 깨지면(  ) 원래 이름을 그대로 둔다.
// (server.js 의 fixName 과 같은 일을 한다 — 증빙 업로드도 같은 문제를 겪었다)
function fixName(name) {
  try {
    const back = Buffer.from(String(name), 'latin1').toString('utf8');
    return back.includes('�') ? String(name) : back;
  } catch {
    return String(name);
  }
}

// 확장자를 뗀 파일명 — 올릴 때 제목을 따로 안 적으면 이걸 그대로 쓴다.
function titleFromName(name) {
  const s = String(name || '').replace(/\.[^.]+$/, '');
  return trim(s, 120) || '이름 없는 자료';
}

// 내려받기 이름. 한글이 깨지지 않게 RFC 5987 로도 함께 적는다.
function dispositionHeader(fileName) {
  const safe = String(fileName || 'file').replace(/["\\\r\n]/g, '_');
  const ascii = safe.replace(/[^\x20-\x7e]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(safe)}`;
}

async function sendFile(res, rec) {
  const buf = await store.read(rec);
  res.setHeader('Content-Type', rec.mime || 'application/octet-stream');
  res.setHeader('Content-Disposition', dispositionHeader(rec.file_name));
  res.setHeader('Content-Length', buf.length);
  res.setHeader('Cache-Control', 'private, no-store');
  res.end(buf);
}

// 내려받은 횟수 — 어떤 서식을 실제로 쓰는지 보려고 센다. 실패해도 내려받기는 막지 않는다.
async function bumpCount(rec) {
  try {
    await sb().from('library_files')
      .update({ download_count: (Number(rec.download_count) || 0) + 1 })
      .eq('id', rec.id);
  } catch {}
}

// 테이블 미생성(스키마 적용 전)을 알아보기 쉬운 문구로 바꾼다.
function dbError(res, error) {
  const msg = String((error && error.message) || '');
  if (/library_(groups|files)/.test(msg) && /does not exist|찾을 수 없|relation/i.test(msg))
    return res.status(500).json({ error: 'supabase/schema-library.sql 을 먼저 실행하세요.' });
  return res.status(500).json({ error: msg || '요청을 처리하지 못했습니다.' });
}

// ---- 자료실 공지 ----
// 사무국이 자료실 오른쪽에 쓰는 공지 (서식이 바뀌었다 · 이 양식으로 내달라 같은 안내).
// 팀 자료실 오른쪽 레일에 그대로 뜬다. 상단 고정이 먼저, 그다음 최신순.
const NOTICE_TITLE_MAX = 80;
const NOTICE_BODY_MAX = 2000;

function noticeOut(n) {
  return {
    id: n.id, title: n.title, body: n.body || '',
    pinned: !!n.pinned, active: n.active !== false,
    createdAt: n.created_at || null, updatedAt: n.updated_at || null,
  };
}

function sortNotices(list) {
  return list.slice().sort((a, b) =>
    (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
    || String(b.created_at || '').localeCompare(String(a.created_at || '')));
}

// 공지 테이블이 아직 없어도(SQL 적용 전) 자료실 자체는 열려야 한다 — 그때는 빈 목록
async function loadNotices({ onlyActive }) {
  let q = sb().from('library_notices').select('*');
  if (onlyActive) q = q.eq('active', true);
  const { data, error } = await q;
  if (error) {
    if (onlyActive) return [];
    throw error;
  }
  return sortNotices(data || []).map(noticeOut);
}

function noticeDbError(res, error) {
  const msg = String((error && error.message) || '');
  if (/library_notices/.test(msg) && /does not exist|찾을 수 없|relation/i.test(msg))
    return res.status(500).json({ error: 'supabase/schema-library-notice.sql 을 먼저 실행하세요.' });
  return res.status(500).json({ error: msg || '요청을 처리하지 못했습니다.' });
}

// 묶음 + 파일을 한 번에 읽어 화면이 그리기 좋은 모양으로 묶는다.
async function loadTree({ onlyVisible }) {
  const g = await sb().from('library_groups').select('*').order('sort_order');
  if (g.error) throw g.error;
  let q = sb().from('library_files').select('*').order('sort_order');
  if (onlyVisible) q = q.eq('visible', true);
  const f = await q;
  if (f.error) throw f.error;

  const groups = (g.data || []).filter((x) => (onlyVisible ? x.active !== false : true));
  const files = f.data || [];
  return { groups, files };
}

// 화면에 내보낼 파일 한 줄 — 저장 경로는 절대 내보내지 않는다.
function fileOut(f, { admin }) {
  const base = {
    id: f.id,
    groupId: f.group_id || null,
    title: f.title,
    fileName: f.file_name,
    ext: store.extOf(f.file_name),
    size: Number(f.size_bytes) || 0,
    updatedAt: f.updated_at || f.created_at || null,
  };
  if (!admin) return base;
  return {
    ...base,
    visible: f.visible !== false,
    sortOrder: Number(f.sort_order) || 0,
    downloadCount: Number(f.download_count) || 0,
    uploadedBy: f.uploaded_by || null,
    storageKind: f.storage_kind || 'supabase',
  };
}

function groupOut(g, files, opts) {
  return {
    id: g.id,
    label: g.label,
    description: g.description || '',
    sortOrder: Number(g.sort_order) || 0,
    ...(opts.admin ? { active: g.active !== false } : {}),
    files: files.filter((f) => String(f.group_id) === String(g.id)).map((f) => fileOut(f, opts)),
  };
}

// 묶음에 안 들어간 파일도 잃어버리지 않게 "기타"로 모아 보여준다.
function looseFiles(groups, files, opts) {
  const known = new Set(groups.map((g) => String(g.id)));
  const rest = files.filter((f) => !f.group_id || !known.has(String(f.group_id)));
  if (!rest.length) return null;
  return { id: '', label: '기타 자료', description: '', sortOrder: 9999, ...(opts.admin ? { active: true } : {}), files: rest.map((f) => fileOut(f, opts)) };
}

function buildTree({ groups, files }, opts) {
  const out = groups.map((g) => groupOut(g, files, opts));
  const loose = looseFiles(groups, files, opts);
  if (loose) out.push(loose);
  return out;
}

// ==================== 팀용 ====================
function mountTeam(app, { requireDb }) {
  async function teamOf(req, res) {
    const { data: team } = await sb().from('teams')
      .select('id, name').eq('link_token', req.params.token).single();
    if (!team) {
      res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' });
      return null;
    }
    return team;
  }

  // 목록 — 보이기가 켜진 파일만
  app.get('/api/t/:token/library', async (req, res) => {
    if (!requireDb(res)) return;
    if (!(await teamOf(req, res))) return;
    try {
      const [rows, notices] = await Promise.all([
        loadTree({ onlyVisible: true }),
        loadNotices({ onlyActive: true }),
      ]);
      const tree = buildTree(rows, { admin: false })
        .filter((g) => g.files.length); // 빈 묶음은 팀에게 보여줄 것이 없다
      res.json({ groups: tree, notices });
    } catch (e) { dbError(res, e); }
  });

  // 알림 피드 — 팀 사이드바 [알림] 에 "KTP운영사무국이 자료실에 공지를 올렸어요" 로 뜬다.
  // 읽음은 팀 브라우저가 key 로 기억한다(팀 로그인이 없다). 제목·본문을 고치면 key 가 바뀌어
  // 다시 새 소식이 된다. 질의응답이 꺼져 있어도 이 피드는 열려 있다.
  app.get('/api/t/:token/library/notices', async (req, res) => {
    if (!requireDb(res)) return;
    if (!(await teamOf(req, res))) return;
    const list = await loadNotices({ onlyActive: true });
    const items = list.map((n) => {
      const at = n.updatedAt || n.createdAt;
      return { key: `n:${n.id}:${at}`, kind: 'notice', id: n.id, title: n.title, edited: !!n.updatedAt, at };
    });
    items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
    res.json({ items: items.slice(0, 10) });
  });

  // 파일 하나 내려받기
  app.get('/api/t/:token/library/files/:id/download', async (req, res) => {
    if (!requireDb(res)) return;
    if (!(await teamOf(req, res))) return;
    const { data: rec } = await sb().from('library_files').select('*').eq('id', req.params.id).single();
    if (!rec || rec.visible === false) return res.status(404).json({ error: '자료를 찾을 수 없습니다.' });
    try {
      await sendFile(res, rec);
      await bumpCount(rec);
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });

  // 묶음 전체를 zip 하나로 — 25개를 하나씩 누르지 않아도 되게
  app.get('/api/t/:token/library/groups/:gid/zip', async (req, res) => {
    if (!requireDb(res)) return;
    if (!(await teamOf(req, res))) return;
    const gid = req.params.gid;
    const { data: group } = await sb().from('library_groups').select('*').eq('id', gid).single();
    if (!group || group.active === false) return res.status(404).json({ error: '자료 묶음을 찾을 수 없습니다.' });
    const { data: rows } = await sb().from('library_files').select('*')
      .eq('group_id', gid).eq('visible', true).order('sort_order');
    const files = rows || [];
    if (!files.length) return res.status(404).json({ error: '내려받을 자료가 없습니다.' });

    try {
      const entries = [];
      const used = new Set();
      for (const f of files) {
        // 같은 이름이 두 번 들어가면 압축을 풀 때 하나가 사라진다
        let name = f.file_name;
        let n = 2;
        while (used.has(name)) {
          name = f.file_name.replace(/(\.[^.]+)?$/, (ext) => ` (${n})${ext || ''}`);
          n += 1;
        }
        used.add(name);
        entries.push({ name, data: await store.read(f) });
      }
      const buf = zip.write(entries);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', dispositionHeader(`${group.label}.zip`));
      res.setHeader('Content-Length', buf.length);
      res.end(buf);
      for (const f of files) await bumpCount(f);
    } catch (e) {
      res.status(502).json({ error: e.message });
    }
  });
}

// ==================== 관리자용 ====================
function mountAdmin(app, { requireDb, guard, audit }) {
  // 목록 (안 보이게 해둔 것까지 전부)
  app.get('/api/admin/library', guard, async (req, res) => {
    if (!requireDb(res)) return;
    try {
      const tree = buildTree(await loadTree({ onlyVisible: false }), { admin: true });
      res.json({ groups: tree, maxMb: FILE_MAX_MB, allowedExt: store.ALLOWED_EXT });
    } catch (e) { dbError(res, e); }
  });

  // ----- 공지 -----
  app.get('/api/admin/library/notices', guard, async (req, res) => {
    if (!requireDb(res)) return;
    try { res.json({ notices: await loadNotices({ onlyActive: false }) }); }
    catch (e) { noticeDbError(res, e); }
  });

  app.post('/api/admin/library/notices', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const title = trim(req.body.title, NOTICE_TITLE_MAX);
    if (!title) return res.status(400).json({ error: '공지 제목을 입력해주세요.' });
    const { error } = await sb().from('library_notices').insert({
      title,
      body: trim(req.body.body, NOTICE_BODY_MAX),
      pinned: !!req.body.pinned,
      active: req.body.active !== false,
    });
    if (error) return noticeDbError(res, error);
    await audit.log(req, req.admin && req.admin.email, 'library_notice_add', title);
    res.json({ ok: true });
  });

  app.patch('/api/admin/library/notices/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: cur } = await sb().from('library_notices').select('*').eq('id', req.params.id).single();
    if (!cur) return res.status(404).json({ error: '공지를 찾을 수 없습니다. 새로고침 후 다시 시도해주세요.' });
    const patch = {};
    if (req.body.title != null) {
      patch.title = trim(req.body.title, NOTICE_TITLE_MAX);
      if (!patch.title) return res.status(400).json({ error: '공지 제목을 입력해주세요.' });
    }
    if (req.body.body != null) patch.body = trim(req.body.body, NOTICE_BODY_MAX);
    if (req.body.pinned != null) patch.pinned = !!req.body.pinned;
    if (req.body.active != null) patch.active = !!req.body.active;
    // 수정 시각은 제목·본문이 바뀔 때만 — 팀 알림이 이 시각으로 "고쳤어요" 를 다시 띄우므로
    // 고정·감추기 같은 정리만으로 팀 전체에 알림이 가면 안 된다
    if ((patch.title != null && patch.title !== cur.title) || (patch.body != null && patch.body !== (cur.body || '')))
      patch.updated_at = new Date().toISOString();
    if (!Object.keys(patch).length) return res.json({ ok: true });
    const { error } = await sb().from('library_notices').update(patch).eq('id', req.params.id);
    if (error) return noticeDbError(res, error);
    await audit.log(req, req.admin && req.admin.email, 'library_notice_edit', req.params.id);
    res.json({ ok: true });
  });

  app.delete('/api/admin/library/notices/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { error } = await sb().from('library_notices').delete().eq('id', req.params.id);
    if (error) return noticeDbError(res, error);
    await audit.log(req, req.admin && req.admin.email, 'library_notice_delete', req.params.id);
    res.json({ ok: true });
  });

  // ----- 묶음 -----
  app.post('/api/admin/library/groups', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const label = trim(req.body.label, 60);
    if (!label) return res.status(400).json({ error: '묶음 이름을 입력하세요.' });
    const { data: all } = await sb().from('library_groups').select('sort_order');
    const maxOrder = (all || []).reduce((m, g) => Math.max(m, Number(g.sort_order) || 0), 0);
    const row = {
      id: 'g' + crypto.randomBytes(5).toString('hex'),
      label,
      description: trim(req.body.description, 200),
      sort_order: maxOrder + 10,
      active: true,
    };
    const { error } = await sb().from('library_groups').insert(row);
    if (error) return dbError(res, error);
    await audit.log(req, req.admin && req.admin.email, 'library_group_add', label);
    res.json({ ok: true, group: { id: row.id, label: row.label, description: row.description, sortOrder: row.sort_order, active: true, files: [] } });
  });

  app.patch('/api/admin/library/groups/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const patch = { updated_at: new Date().toISOString() };
    if (req.body.label != null) {
      const label = trim(req.body.label, 60);
      if (!label) return res.status(400).json({ error: '묶음 이름을 입력하세요.' });
      patch.label = label;
    }
    if (req.body.description != null) patch.description = trim(req.body.description, 200);
    if (req.body.active != null) patch.active = !!req.body.active;
    if (req.body.sortOrder != null) patch.sort_order = Number(req.body.sortOrder) || 0;
    const { error } = await sb().from('library_groups').update(patch).eq('id', req.params.id);
    if (error) return dbError(res, error);
    res.json({ ok: true });
  });

  app.delete('/api/admin/library/groups/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: files } = await sb().from('library_files').select('id').eq('group_id', req.params.id);
    if ((files || []).length && req.query.force !== '1')
      return res.status(400).json({ error: `이 묶음에 자료 ${files.length}개가 있습니다.`, fileCount: files.length });
    // force=1 이면 안에 있는 파일까지 같이 지운다 (본체 → 기록 순서)
    if ((files || []).length) {
      const { data: full } = await sb().from('library_files').select('*').eq('group_id', req.params.id);
      for (const f of full || []) await store.remove(f);
      await sb().from('library_files').delete().eq('group_id', req.params.id);
    }
    const { error } = await sb().from('library_groups').delete().eq('id', req.params.id);
    if (error) return dbError(res, error);
    await audit.log(req, req.admin && req.admin.email, 'library_group_delete', req.params.id,
      { files: (files || []).length });
    res.json({ ok: true });
  });

  // ----- 파일 -----
  // 한 번에 여러 개. 하나가 형식에서 걸려도 나머지는 올라가고, 무엇이 왜 빠졌는지 돌려준다.
  app.post('/api/admin/library/files', guard, upload.array('files', FILE_MAX_N), async (req, res) => {
    if (!requireDb(res)) return;
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: '올릴 파일을 선택하세요.' });
    const groupId = trim(req.body.groupId, 40) || null;
    if (groupId) {
      const { data: g } = await sb().from('library_groups').select('id').eq('id', groupId).single();
      if (!g) return res.status(400).json({ error: '없는 묶음입니다.' });
    }
    const { data: sibs } = await sb().from('library_files').select('sort_order').eq('group_id', groupId);
    let order = (sibs || []).reduce((m, f) => Math.max(m, Number(f.sort_order) || 0), 0);

    const saved = [];
    const failed = [];
    const by = (req.admin && req.admin.email) || null;
    for (const f of files) {
      const name = fixName(f.originalname);
      try {
        const put = await store.save({ ...f, originalname: name });
        order += 10;
        const row = {
          id: crypto.randomUUID(),
          group_id: groupId,
          title: titleFromName(name),
          file_name: trim(name, 200),
          storage_kind: put.kind,
          storage_path: put.path,
          mime: put.mime,
          size_bytes: put.size,
          sort_order: order,
          visible: true,
          download_count: 0,
          uploaded_by: by,
          updated_at: new Date().toISOString(),
        };
        const { error } = await sb().from('library_files').insert(row);
        if (error) {
          await store.remove(row); // 기록에 못 넣었으면 본체도 남기지 않는다
          throw new Error(error.message);
        }
        saved.push(fileOut(row, { admin: true }));
      } catch (e) {
        failed.push({ name, error: e.message });
      }
    }
    if (saved.length)
      await audit.log(req, by, 'library_upload', `${saved.length}개`, { groupId, names: saved.map((s) => s.fileName) });
    if (!saved.length) return res.status(400).json({ error: failed[0] ? failed[0].error : '올리지 못했습니다.', failed });
    res.json({ ok: true, files: saved, failed });
  });

  app.patch('/api/admin/library/files/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const patch = { updated_at: new Date().toISOString() };
    if (req.body.title != null) {
      const title = trim(req.body.title, 120);
      if (!title) return res.status(400).json({ error: '자료 이름을 입력하세요.' });
      patch.title = title;
    }
    if (req.body.visible != null) patch.visible = !!req.body.visible;
    if (req.body.sortOrder != null) patch.sort_order = Number(req.body.sortOrder) || 0;
    if ('groupId' in req.body) {
      const gid = trim(req.body.groupId, 40) || null;
      if (gid) {
        const { data: g } = await sb().from('library_groups').select('id').eq('id', gid).single();
        if (!g) return res.status(400).json({ error: '없는 묶음입니다.' });
      }
      patch.group_id = gid;
    }
    const { error } = await sb().from('library_files').update(patch).eq('id', req.params.id);
    if (error) return dbError(res, error);
    res.json({ ok: true });
  });

  // 순서 바꾸기 — 한 묶음 안의 파일 id 를 화면에 보이는 순서대로 받는다
  app.put('/api/admin/library/order', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const ids = Array.isArray(req.body.ids) ? req.body.ids.slice(0, 500) : [];
    if (!ids.length) return res.status(400).json({ error: '순서를 보내주세요.' });
    for (let i = 0; i < ids.length; i += 1) {
      const { error } = await sb().from('library_files')
        .update({ sort_order: (i + 1) * 10 }).eq('id', ids[i]);
      if (error) return dbError(res, error);
    }
    res.json({ ok: true });
  });

  app.delete('/api/admin/library/files/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: rec } = await sb().from('library_files').select('*').eq('id', req.params.id).single();
    if (!rec) return res.status(404).json({ error: '자료를 찾을 수 없습니다.' });
    await store.remove(rec);
    const { error } = await sb().from('library_files').delete().eq('id', req.params.id);
    if (error) return dbError(res, error);
    await audit.log(req, req.admin && req.admin.email, 'library_delete', rec.file_name);
    res.json({ ok: true });
  });

  // 사무국도 올린 파일을 확인할 수 있어야 한다 (팀에 감춰둔 것 포함)
  app.get('/api/admin/library/files/:id/download', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: rec } = await sb().from('library_files').select('*').eq('id', req.params.id).single();
    if (!rec) return res.status(404).json({ error: '자료를 찾을 수 없습니다.' });
    try { await sendFile(res, rec); }
    catch (e) { res.status(502).json({ error: e.message }); }
  });
}

module.exports = { mountTeam, mountAdmin, FILE_MAX_MB, FILE_MAX_N, titleFromName, dispositionHeader, buildTree };
