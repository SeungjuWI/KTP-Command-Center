'use strict';

// 질의응답(Q&A) 게시판 라우트 — 팀용 / 관리자용.
//   팀   : 링크 토큰으로 신원 확인. 글에는 팀명 대신 고정 닉네임만 노출.
//   관리자: 어느 팀이 썼는지 실명으로 보고, 공식답변·고정·삭제·카테고리/공지 관리.
// server.js 가 requireDb / guard / audit 를 주입한다.

const multer = require('multer');
const { sb } = require('./supabase');
const nickname = require('./nickname');
const store = require('./qnaStore');

const PAGE_SIZE = 10;
const ADMIN_NAME = 'KTP운영사무국';
const MAX_TEAM_CATEGORIES = 40; // 팀이 직접 추가하는 카테고리 상한(난립 방지)

// 첨부 이미지 한도 — 에러 문구(server.js)도 이 값을 그대로 쓴다
const IMAGE_MAX_MB = 3;
const IMAGE_MAX_N = 5;

const upload = multer({
  storage: multer.memoryStorage(),
  // Vercel 함수는 요청 본문이 4.5MB 를 넘으면 함수에 닿기도 전에 끊는다(요금제 무관).
  // 브라우저에서 이미 긴 변 1600px 로 줄여 보내므로 보통 200~400KB 다.
  // 서버 한도를 그보다 낮게 잡아, 폼을 우회해 큰 파일을 보내도 여기서 먼저 걸리게 한다.
  limits: { fileSize: IMAGE_MAX_MB * 1024 * 1024, files: IMAGE_MAX_N },
});

// ---------- 공통 유틸 ----------

const trim = (v, max) => String(v == null ? '' : v).trim().slice(0, max);

// PostgREST 의 or(...) 는 콤마/괄호가 구분자라 검색어에서 걷어낸다.
function safeLike(q) {
  return trim(q, 60).replace(/[,()%*\\]/g, ' ').trim();
}

function parseImages(v) {
  if (Array.isArray(v)) return v;
  try {
    const a = JSON.parse(v || '[]');
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}

async function teamByToken(token) {
  const { data } = await sb().from('teams')
    .select('id, name, nickname').eq('link_token', token).single();
  return data || null;
}

async function categoryList() {
  const { data } = await sb().from('qna_categories')
    .select('*').order('sort_order').order('label');
  return data || [];
}

// ---------- 진행 상태 ----------
// 단계는 코드가 아니라 qna_statuses 표가 정한다 (운영사무국이 화면에서 고친다).
// 표가 아직 없거나 비어 있어도 화면이 깨지지 않게 기본 4단계를 들고 있는다.
const FALLBACK_STATUSES = [
  { id: 'received', label: '접수완료', description: '', kind: 'step', tone: 'blue', sort_order: 10, active: true, is_initial: true, is_done: false },
  { id: 'answered', label: '답변완료', description: '', kind: 'step', tone: 'blue', sort_order: 40, active: true, is_initial: false, is_done: true },
];

// 단계 표는 설정값이라 거의 안 바뀌는데, 목록·상세를 그릴 때마다 필요하다.
// 매번 물어보면 (DB 가 멀어서) 왕복 하나가 그대로 화면 지연이 된다 — 잠깐 들고 있는다.
let statusCache = null;
let statusCacheAt = 0;
const STATUS_TTL = 30000;
const dropStatusCache = () => { statusCache = null; };

async function statusList() {
  if (statusCache && Date.now() - statusCacheAt < STATUS_TTL) return statusCache;
  const { data, error } = await sb().from('qna_statuses')
    .select('*').order('sort_order').order('label');
  // schema-qna-status.sql 을 아직 안 돌린 환경에서도 게시판은 열려야 한다
  statusCache = (error || !data || !data.length) ? FALLBACK_STATUSES : data;
  statusCacheAt = Date.now();
  return statusCache;
}

const initialStatus = (list) =>
  (list.find((s) => s.is_initial && s.active) || list.find((s) => s.kind === 'step') || list[0] || null);
const doneStatus = (list) =>
  (list.find((s) => s.is_done) || null);
// 아직 안 끝난 단계들 — 운영 큐('답변 대기')와 미처리 배지가 쓴다.
// 단계 표를 아직 안 만든 환경(FALLBACK)에서는 빈 배열을 줘서 answered 플래그로 넘긴다.
const openStatusIds = (list) =>
  (list === FALLBACK_STATUSES ? [] : list.filter((s) => s.kind === 'step' && !s.is_done).map((s) => s.id));

/* 이 글이 실제로 거치는 단계만 추린다.
   step_ids 가 비어 있으면 '전체'(기본) — 단계를 새로 만들어도 자동으로 따라오게. */
function flowFor(row, list) {
  const active = list.filter((s) => s.active !== false);
  const picked = Array.isArray(row.step_ids) ? row.step_ids : [];
  if (!picked.length) return active;
  // 지금 서 있는 단계는 빼면 안 된다 — 빠지면 트래커가 엉뚱한 점을 가리킨다.
  // 종결 상태(보류·답변불가)는 트래커 밖이라 늘 남긴다.
  return active.filter((s) => s.kind !== 'step' || picked.includes(s.id) || s.id === row.status);
}

/* 체크한 단계를 저장 가능한 형태로 다듬는다.
   시작·완료 단계와 지금 서 있는 단계는 빼려 해도 남긴다 — 없으면 트래커가 성립하지 않는다.
   전부 고른 것과 같으면 빈 배열로 둔다(= '기본'). */
function normalizeSteps(ids, list, curId) {
  const stepIds = list.filter((s) => s.kind === 'step' && s.active !== false).map((s) => s.id);
  const keep = new Set((Array.isArray(ids) ? ids : []).filter((id) => stepIds.includes(id)));
  const init = initialStatus(list);
  const done = doneStatus(list);
  if (init && init.kind === 'step') keep.add(init.id);
  if (done && done.kind === 'step') keep.add(done.id);
  if (curId && stepIds.includes(curId)) keep.add(curId);
  const out = stepIds.filter((id) => keep.has(id));
  return out.length === stepIds.length ? [] : out;
}

function shapeStatus(s) {
  return {
    id: s.id,
    label: s.label,
    description: s.description || '',
    kind: s.kind || 'step',
    tone: s.tone || 'blue',
    sortOrder: s.sort_order || 0,
    active: s.active !== false,
    isInitial: !!s.is_initial,
    isDone: !!s.is_done,
  };
}

// 상태를 바꾸고 이력을 남긴다. answered 플래그도 함께 맞춰
// 기존 화면(미답변 배지·필터·알림)이 그대로 돌아가게 한다.
async function setStatus(postId, statusId, { note, actor, steps }) {
  const list = await statusList();
  const st = list.find((s) => s.id === statusId);
  if (!st) throw new Error('없는 상태 단계입니다.');
  const now = new Date().toISOString();
  const text = trim(note, 500);

  // 설명은 단계에 딸린 말이라 단계가 바뀌면 같이 비운다.
  // (안 그러면 '답변완료' 밑에 "NIPA 확인 중입니다" 가 남아 팀이 헷갈린다)
  const patch = { status: st.id, status_at: now, updated_at: now, status_note: text };
  // steps 를 안 보냈으면(자동 전환 등) 지금 설정을 그대로 둔다
  if (steps !== undefined) patch.step_ids = normalizeSteps(steps, list, st.id);
  if (st.is_done) {
    patch.answered = true;
    patch.answered_at = now;
  } else if (st.kind === 'step') {
    patch.answered = false;
    patch.answered_at = null;
  }

  const { error } = await sb().from('qna_posts').update(patch).eq('id', postId);
  if (error) throw new Error(error.message);
  await sb().from('qna_status_events').insert({
    post_id: postId, status_id: st.id, status_label: st.label,
    note: text, actor: actor || 'admin',
  });
  return st;
}

// 아직 손이 필요한 문의 수 — 관리자 탭 배지. 보류·답변불가는 세지 않는다.
async function countPending() {
  const open = openStatusIds(await statusList());
  let sel = sb().from('qna_posts').select('*', { count: 'exact', head: true }).is('deleted_at', null);
  sel = open.length ? sel.in('status', open) : sel.eq('answered', false);
  const { count } = await sel;
  return count || 0;
}

async function statusEvents(postId) {
  const { data } = await sb().from('qna_status_events')
    .select('*').eq('post_id', postId).order('created_at');
  return (data || []).map((e) => ({
    statusId: e.status_id,
    label: e.status_label || e.status_id,
    note: e.note || '',
    at: e.created_at,
  }));
}

// 집계값(comment_count / vote_count / answered) 재계산 — 삭제·복구 후 정합성 보정
// 진행 단계도 여기서 따라 움직인다: 공식답변이 달리면 '답변완료'로 올리고,
// 그 답변이 지워지면 직전 단계로 되돌린다. (보류·답변불가는 손대지 않는다 —
// 운영사무국이 이유를 적어 일부러 세워둔 상태라 답변 한 줄로 뒤집으면 안 된다.)
async function recount(postId) {
  const [{ data: cs }, { count: votes }, { data: post }, list] = await Promise.all([
    sb().from('qna_comments')
      .select('author_kind, created_at').eq('post_id', postId).is('deleted_at', null),
    sb().from('qna_votes')
      .select('*', { count: 'exact', head: true }).eq('post_id', postId),
    sb().from('qna_posts').select('status').eq('id', postId).single(),
    statusList(),
  ]);
  const adminCs = (cs || []).filter((c) => c.author_kind === 'admin');
  const hasAdmin = adminCs.length > 0;
  const done = doneStatus(list);
  const cur = list.find((s) => s.id === (post && post.status));
  const isStep = !cur || cur.kind === 'step';

  await sb().from('qna_posts').update({
    comment_count: (cs || []).length,
    vote_count: votes || 0,
    answered: hasAdmin || !!(cur && cur.is_done),
    answered_at: adminCs.length ? adminCs[0].created_at : null,
  }).eq('id', postId);

  if (!done || !isStep) return;
  if (hasAdmin && (!cur || !cur.is_done)) {
    await setStatus(postId, done.id, { actor: 'system' });
  } else if (!hasAdmin && cur && cur.is_done) {
    // 답변이 지워졌다 → 이력에서 '완료' 이전 단계를 찾아 그리로 돌린다
    const past = await statusEvents(postId);
    const back = [...past].reverse().find((e) => {
      const s = list.find((x) => x.id === e.statusId);
      return s && s.kind === 'step' && !s.is_done;
    });
    const to = back ? back.statusId : (initialStatus(list) || {}).id;
    if (to) await setStatus(postId, to, { actor: 'system' });
  }
}

// 글 목록 조회 — 팀/관리자 공용. 필터·정렬·페이지네이션을 DB에서 처리한다.
async function queryPosts(opts) {
  const { q, categoryId, status, sort, page, pageSize, pinnedOnly, teamId, includePinned } = opts;
  const statuses = await statusList();
  let sel = sb().from('qna_posts').select('*', { count: 'exact' }).is('deleted_at', null);

  if (pinnedOnly) sel = sel.eq('pinned', true);
  else if (includePinned === false) sel = sel.eq('pinned', false);

  // 글마다 태그가 여러 개다. 고른 카테고리 중 하나라도 달려 있으면 걸린다.
  const wantTags = Array.isArray(categoryId) ? categoryId : (categoryId ? [categoryId] : []);
  if (wantTags.length) sel = sel.overlaps('tags', wantTags);
  if (teamId) sel = sel.eq('team_id', teamId);
  // status 는 단계 id ('nipa' 등) 이거나 묶음 키('pending' = 아직 안 끝난 것 / 'answered' = 끝난 것).
  // 단계 표가 없는 환경도 있으므로 묶음 키는 answered 플래그로도 답이 나오게 둔다.
  if (status && status !== 'all') {
    const known = statuses.find((s) => s.id === status);
    const open = openStatusIds(statuses);
    if (known) sel = sel.eq('status', status);
    // '답변 대기' 는 보류·답변불가처럼 세워둔 건을 빼야 운영 큐로 쓸 수 있다
    else if (status === 'pending' && open.length) sel = sel.in('status', open);
    else if (status === 'answered') sel = sel.eq('answered', true);
    else if (status === 'pending') sel = sel.eq('answered', false);
  }

  const like = safeLike(q);
  if (like) sel = sel.or(`title.ilike.%${like}%,body.ilike.%${like}%`);

  if (pinnedOnly) sel = sel.order('pinned_at', { ascending: false, nullsFirst: false });
  else if (sort === 'hot') sel = sel.order('vote_count', { ascending: false }).order('comment_count', { ascending: false }).order('created_at', { ascending: false });
  else if (sort === 'oldest') sel = sel.order('created_at', { ascending: true });
  // 답변이 밀린 순 — 미답변을 먼저, 그 안에서 오래된 것부터 (운영 처리 순서)
  else if (sort === 'waiting')
    sel = sel.order('answered', { ascending: true }).order('created_at', { ascending: true });
  else sel = sel.order('created_at', { ascending: false });

  const size = pageSize || PAGE_SIZE;
  const from = ((page || 1) - 1) * size;
  sel = sel.range(from, from + size - 1);

  const { data, count, error } = await sel;
  if (error) throw new Error(error.message);
  return { rows: data || [], total: count || 0 };
}

// row → 응답 형태. admin=true 면 팀 실명을 함께 내려준다.
function shapePost(row, ctx) {
  const { nickMap, catMap, statMap, myVotes, viewerTeamId, admin } = ctx;
  const isAdminAuthor = row.author_kind === 'admin';
  // 단계가 지워졌거나 아직 안 정해진 글도 뭐라도 보여준다 — 빈 칸이 제일 나쁘다
  const st = (statMap && statMap[row.status]) || null;
  const out = {
    id: row.id,
    title: row.title,
    body: row.body,
    images: Array.isArray(row.images) ? row.images : [],
    categoryId: row.category_id,
    categoryLabel: catMap[row.category_id] || '기타',
    // 태그는 여러 개 — 이름까지 함께 내려 화면에서 바로 그린다
    tags: (Array.isArray(row.tags) && row.tags.length ? row.tags : [row.category_id])
      .filter(Boolean)
      .map((id) => ({ id, label: catMap[id] || id })),
    author: {
      nickname: isAdminAuthor ? ADMIN_NAME : (nickMap[row.team_id] || '알 수 없음'),
      isAdmin: isAdminAuthor,
      isMine: !isAdminAuthor && !!viewerTeamId && row.team_id === viewerTeamId,
    },
    pinned: !!row.pinned,
    answered: !!row.answered,
    answeredAt: row.answered_at || null,
    // 진행 상태 — 목록 뱃지와 상세 트래커가 함께 쓴다.
    // note 는 글마다 따로 적은 설명, 없으면 단계의 기본 문구로 떨어진다.
    status: {
      id: st ? st.id : (row.status || null),
      label: st ? st.label : (row.answered ? '답변완료' : '접수완료'),
      kind: st ? (st.kind || 'step') : 'step',
      tone: st ? (st.tone || 'blue') : (row.answered ? 'green' : 'blue'),
      isDone: st ? !!st.is_done : !!row.answered,
      note: trim(row.status_note, 500) || (st ? st.description || '' : ''),
      at: row.status_at || null,
    },
    viewCount: row.view_count || 0,
    commentCount: row.comment_count || 0,
    voteCount: row.vote_count || 0,
    myVote: myVotes ? myVotes.has(row.id) : false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
  if (admin) {
    out.teamId = row.team_id;
    out.teamName = ctx.teamNames ? ctx.teamNames[row.team_id] || null : null;
    // 이 글에 직접 적어둔 설명만 (단계 기본 문구는 빼고) — 상태 편집칸을 채우는 값
    out.statusNote = trim(row.status_note, 500);
  }
  return out;
}

// 목록/상세 렌더에 필요한 부가정보(닉네임·카테고리·내 투표)를 한 번에 모은다.
// 목록을 그리는 데 필요한 부속 정보(카테고리 라벨·닉네임·내 투표).
// 서로 의존하지 않으므로 한꺼번에 물어본다 — 차례로 기다리면 왕복 3번이
// 그대로 화면 지연이 된다 (DB 가 다른 리전에 있어 왕복 하나가 100ms 대다).
async function buildContext(rows, { viewerTeamId, admin }) {
  const teamIds = rows.map((r) => r.team_id).filter(Boolean);
  const uniqIds = [...new Set(teamIds)];

  const [cats, stats, nickMap, teamNames, myVotes] = await Promise.all([
    categoryList(),
    statusList(),
    nickname.mapFor(teamIds),
    admin && uniqIds.length
      ? sb().from('teams').select('id, name').in('id', uniqIds).then(({ data }) => {
          const m = {};
          (data || []).forEach((t) => { m[t.id] = t.name; });
          return m;
        })
      : null,
    viewerTeamId && rows.length
      ? sb().from('qna_votes')
          .select('post_id').eq('team_id', viewerTeamId).in('post_id', rows.map((r) => r.id))
          .then(({ data }) => new Set((data || []).map((v) => v.post_id)))
      : null,
  ]);

  const catMap = {};
  cats.forEach((c) => { catMap[c.id] = c.label; });
  const statMap = {};
  stats.forEach((s) => { statMap[s.id] = s; });
  return { nickMap, catMap, statMap, myVotes, viewerTeamId, admin, teamNames, categories: cats, statuses: stats };
}

/* "나도 궁금해요" 를 누른 팀 목록 — **관리자 전용**.
   팀 화면에는 숫자만 보여준다. 누가 눌렀는지는 팀끼리 보이면 안 된다.
   누른 순서(오래된 것부터)로 준다 — 언제부터 밀렸는지 읽힌다. */
async function votersOf(postId) {
  const { data } = await sb().from('qna_votes')
    .select('team_id, created_at').eq('post_id', postId).order('created_at');
  const rows = data || [];
  if (!rows.length) return [];
  const ids = [...new Set(rows.map((r) => r.team_id))];
  const [teams, nickMap] = await Promise.all([
    sb().from('teams').select('id, name').in('id', ids).then(({ data: t }) => {
      const m = {};
      (t || []).forEach((x) => { m[x.id] = x.name; });
      return m;
    }),
    nickname.mapFor(ids),
  ]);
  return rows.map((r) => ({
    teamId: r.team_id,
    teamName: teams[r.team_id] || '알 수 없는 팀',
    nickname: nickMap[r.team_id] || null,
    at: r.created_at,
  }));
}

async function shapeComments(postId, { viewerTeamId, admin }) {
  const { data } = await sb().from('qna_comments')
    .select('*').eq('post_id', postId).is('deleted_at', null).order('created_at');
  const rows = data || [];
  const ids = [...new Set(rows.map((r) => r.team_id).filter(Boolean))];
  // 닉네임과 팀명은 서로 무관하다 — 같이 물어본다
  const [nickMap, teamNames] = await Promise.all([
    nickname.mapFor(rows.map((r) => r.team_id).filter(Boolean)),
    admin && ids.length
      ? sb().from('teams').select('id, name').in('id', ids).then(({ data: ts }) => {
          const m = {};
          (ts || []).forEach((t) => { m[t.id] = t.name; });
          return m;
        })
      : null,
  ]);
  return rows.map((c) => {
    const isAdminAuthor = c.author_kind === 'admin';
    const o = {
      id: c.id,
      body: c.body,
      images: Array.isArray(c.images) ? c.images : [],
      author: {
        nickname: isAdminAuthor ? ADMIN_NAME : (nickMap[c.team_id] || '알 수 없음'),
        isAdmin: isAdminAuthor,
        isMine: !isAdminAuthor && !!viewerTeamId && c.team_id === viewerTeamId,
      },
      createdAt: c.created_at,
    };
    if (admin) o.teamName = teamNames ? teamNames[c.team_id] || null : null;
    return o;
  });
}

// 팀이 글쓰기에서 "+ 직접 추가" 한 카테고리 생성 (라벨 중복이면 기존 것 재사용)
// 'id 또는 이름' 목록을 카테고리 id 배열로. 없는 이름은 만들어 준다.
async function resolveTags({ ids, labels, by }) {
  const out = [];
  for (const id of String(ids || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    if (!out.includes(id)) out.push(id);
  }
  for (const label of String(labels || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    const id = await resolveCategory({ newLabel: label, by });
    if (id && !out.includes(id)) out.push(id);
  }
  return out.slice(0, 5); // 한 글에 태그 5개까지
}

async function resolveCategory({ categoryId, newLabel, by }) {
  const label = trim(newLabel, 20);
  if (label) {
    const cats = await categoryList();
    const dup = cats.find((c) => c.label.replace(/\s/g, '') === label.replace(/\s/g, ''));
    if (dup) return dup.id;
    if (by === 'team' && cats.filter((c) => c.created_by === 'team').length >= MAX_TEAM_CATEGORIES)
      throw new Error('카테고리를 더 추가할 수 없습니다. 기존 카테고리를 선택하거나 KTP운영사무국에 문의해주세요.');
    const id = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const { error } = await sb().from('qna_categories')
      .insert({ id, label, sort_order: 500, created_by: by });
    if (error) throw new Error(error.message);
    return id;
  }
  return trim(categoryId, 40) || null;
}

// ==================== 팀용 ====================

function mountTeam(app, { requireDb }) {
  // 토큰 → 팀 확인 + 닉네임 확보. 실패하면 응답까지 끝낸다.
  async function team(req, res) {
    if (!requireDb(res)) return null;
    const t = await teamByToken(req.params.token);
    if (!t) { res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' }); return null; }
    t.nickname = await nickname.ensureFor(t);
    return t;
  }

  // 목록 — 고정글 카드피드 + 일반 목록 + 사이드 공지/카테고리
  app.get('/api/t/:token/qna', async (req, res) => {
    const t = await team(req, res); if (!t) return;
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const filters = {
        q: req.query.q,
        categoryId: String(req.query.category || '').split(',').map((x) => x.trim()).filter(Boolean),
        status: req.query.status || 'all', sort: req.query.sort || 'new',
      };
      // 고정글은 검색·필터와 무관하게 항상 위에 노출(운영 공지 성격)
      const [pinned, list, notices] = await Promise.all([
        queryPosts({ ...filters, q: '', categoryId: null, status: 'all', pinnedOnly: true, page: 1, pageSize: 4 }),
        queryPosts({ ...filters, page, includePinned: false }),
        sb().from('qna_notices').select('*').eq('active', true)
          .order('sort_order').order('created_at', { ascending: false }),
      ]);

      const rows = [...pinned.rows, ...list.rows];
      const ctx = await buildContext(rows, { viewerTeamId: t.id, admin: false });
      res.json({
        me: { nickname: t.nickname, teamName: t.name },
        pinned: pinned.rows.map((r) => shapePost(r, ctx)),
        posts: list.rows.map((r) => shapePost(r, ctx)),
        total: list.total,
        page,
        pageSize: PAGE_SIZE,
        categories: ctx.categories.filter((c) => c.active).map((c) => ({ id: c.id, label: c.label })),
        statuses: ctx.statuses.filter((s) => s.active !== false).map(shapeStatus),
        notices: (notices.data || []).map((n) => ({
          id: n.id, title: n.title, body: n.body, linkUrl: n.link_url,
        })),
      });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // 내가 쓴 글 중 새 답변이 달린 것 — 사이드바 빨간 점 배지용.
  // 팀 로그인이 없어서 "읽음" 시점은 클라이언트(localStorage)가 관리하고,
  // 서버는 글별 최신 답변 시각만 알려준다.
  app.get('/api/t/:token/qna/answers', async (req, res) => {
    const t = await team(req, res); if (!t) return;
    const { data: mine } = await sb().from('qna_posts')
      .select('id, title').eq('team_id', t.id).is('deleted_at', null);
    const ids = (mine || []).map((p) => p.id);
    if (!ids.length) return res.json({ items: [] });
    const titles = {};
    (mine || []).forEach((p) => { titles[p.id] = p.title; });

    // 공식답변과 상태 변경을 한 줄에 세워 내려준다 — 팀에게는 둘 다 "새 소식" 이다
    const [{ data: cs }, { data: evs }] = await Promise.all([
      sb().from('qna_comments')
        .select('post_id, created_at').in('post_id', ids)
        .eq('author_kind', 'admin').is('deleted_at', null),
      sb().from('qna_status_events')
        .select('post_id, status_id, status_label, note, actor, created_at').in('post_id', ids)
        .order('created_at', { ascending: false }).limit(60),
    ]);

    const items = [];
    // 답변은 글당 최신 하나만 — 답변이 여러 개라고 알림이 쌓이면 목록이 답변으로 덮인다
    const latest = {};
    (cs || []).forEach((c) => {
      if (!latest[c.post_id] || c.created_at > latest[c.post_id]) latest[c.post_id] = c.created_at;
    });
    Object.keys(latest).forEach((pid) => {
      items.push({ key: `a:${pid}:${latest[pid]}`, kind: 'answer', postId: pid, title: titles[pid], at: latest[pid] });
    });

    // 첫 '접수완료' 는 알리지 않는다 — 방금 자기가 쓴 글이라 새 소식이 아니다.
    // 답변완료도 빼둔다 — 바로 위 '답변이 달렸어요' 와 같은 말이 두 번 뜬다.
    const list = await statusList();
    const initId = (initialStatus(list) || {}).id;
    const doneId = (doneStatus(list) || {}).id;
    (evs || []).forEach((e) => {
      if (e.status_id === initId || e.status_id === doneId) return;
      items.push({
        key: `s:${e.post_id}:${e.created_at}`, kind: 'status',
        postId: e.post_id, title: titles[e.post_id],
        label: e.status_label || e.status_id, note: e.note || '', at: e.created_at,
      });
    });

    items.sort((a, b) => (a.at < b.at ? 1 : -1));
    res.json({ items: items.slice(0, 30) });
  });

  // 중복 질문 미리보기 — 글쓰기에서 제목을 치는 동안 비슷한 기존 질문을 보여준다.
  app.get('/api/t/:token/qna/similar', async (req, res) => {
    const t = await team(req, res); if (!t) return;
    const words = safeLike(req.query.q).split(/\s+/).filter((w) => w.length >= 2).slice(0, 5);
    if (!words.length) return res.json({ items: [] });
    const { data } = await sb().from('qna_posts')
      .select('id, title, answered, comment_count, category_id, created_at')
      .is('deleted_at', null)
      .or(words.map((w) => `title.ilike.%${w}%`).join(','))
      .limit(30);
    const rows = data || [];
    // 제목에 포함된 검색어 수 → 답변완료 여부 → 최신순
    const score = (p) => words.reduce((a, w) => a + (p.title.includes(w) ? 1 : 0), 0);
    rows.sort((a, b) => score(b) - score(a) || (b.answered - a.answered) || (a.created_at < b.created_at ? 1 : -1));
    const cats = await categoryList();
    const catMap = {}; cats.forEach((c) => { catMap[c.id] = c.label; });
    res.json({
      items: rows.slice(0, 4).map((p) => ({
        id: p.id, title: p.title, answered: !!p.answered,
        commentCount: p.comment_count || 0, categoryLabel: catMap[p.category_id] || '기타',
      })),
    });
  });

  // 상세 (+조회수)
  app.get('/api/t/:token/qna/:id', async (req, res) => {
    const t = await team(req, res); if (!t) return;
    const { data: row } = await sb().from('qna_posts')
      .select('*').eq('id', req.params.id).is('deleted_at', null).single();
    if (!row) return res.status(404).json({ error: '삭제되었거나 없는 글입니다.' });
    sb().from('qna_posts').update({ view_count: (row.view_count || 0) + 1 }).eq('id', row.id).then(() => {}, () => {});
    const [ctx, comments, events] = await Promise.all([
      buildContext([row], { viewerTeamId: t.id, admin: false }),
      shapeComments(row.id, { viewerTeamId: t.id, admin: false }),
      statusEvents(row.id),
    ]);
    res.json({
      post: shapePost(row, ctx),
      comments,
      // 트래커 — 지나온 단계에 시각을 찍으려면 흐름과 이력이 둘 다 필요하다.
      // 이 글이 안 거치는 단계는 아예 빼고 준다 (팀에게 헛된 기대를 주지 않게).
      statusFlow: flowFor(row, ctx.statuses).map(shapeStatus),
      statusEvents: events,
    });
  });

  // 글쓰기
  app.post('/api/t/:token/qna', upload.array('images', 5), async (req, res) => {
    const t = await team(req, res); if (!t) return;
    const title = trim(req.body.title, 120);
    const body = trim(req.body.body, 5000);
    if (!title) return res.status(400).json({ error: '제목을 입력해주세요.' });
    if (!body) return res.status(400).json({ error: '내용을 입력해주세요.' });
    try {
      const tags = await resolveTags({
        ids: req.body.categoryId, labels: req.body.newCategory, by: 'team',
      });
      const images = await store.saveImages(req.files);
      const init = initialStatus(await statusList());
      const now = new Date().toISOString();
      const { data, error } = await sb().from('qna_posts').insert({
        team_id: t.id, author_kind: 'team',
        category_id: tags[0] || null, // 대표 태그 (기존 화면·통계 호환)
        tags,
        title, body, images,
        status: init ? init.id : null, status_at: now,
      }).select().single();
      if (error) throw new Error(error.message);
      // 트래커 첫 점 — 이력이 비어 있으면 상세에서 "접수 언제?" 를 못 보여준다
      if (init) {
        await sb().from('qna_status_events').insert({
          post_id: data.id, status_id: init.id, status_label: init.label, actor: 'system',
        });
      }
      res.json({ ok: true, id: data.id });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // 내 글 수정 (본문·제목·카테고리. 첨부는 유지되는 것만 keepImages 로 전달)
  app.patch('/api/t/:token/qna/:id', upload.array('images', 5), async (req, res) => {
    const t = await team(req, res); if (!t) return;
    const { data: row } = await sb().from('qna_posts')
      .select('*').eq('id', req.params.id).is('deleted_at', null).single();
    if (!row) return res.status(404).json({ error: '없는 글입니다.' });
    if (row.team_id !== t.id || row.author_kind !== 'team')
      return res.status(403).json({ error: '본인 팀이 작성한 글만 수정할 수 있습니다.' });
    try {
      const keep = parseImages(req.body.keepImages);
      const keepPaths = new Set(keep.map((i) => i.path));
      const dropped = (row.images || []).filter((i) => !keepPaths.has(i.path));
      const added = await store.saveImages(req.files);
      const patch = {
        title: trim(req.body.title, 120) || row.title,
        body: trim(req.body.body, 5000),
        images: [...keep, ...added],
        updated_at: new Date().toISOString(),
      };
      if (req.body.categoryId || req.body.newCategory) {
        const tags = await resolveTags({
          ids: req.body.categoryId, labels: req.body.newCategory, by: 'team',
        });
        patch.tags = tags;
        patch.category_id = tags[0] || null;
      }
      const { error } = await sb().from('qna_posts').update(patch).eq('id', row.id);
      if (error) throw new Error(error.message);
      if (dropped.length) await store.removeImages(dropped);
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // 내 글 삭제 (소프트 삭제 — 달린 답변 기록은 남긴다)
  app.delete('/api/t/:token/qna/:id', async (req, res) => {
    const t = await team(req, res); if (!t) return;
    const { data: row } = await sb().from('qna_posts')
      .select('team_id, author_kind').eq('id', req.params.id).is('deleted_at', null).single();
    if (!row) return res.status(404).json({ error: '없는 글입니다.' });
    if (row.team_id !== t.id || row.author_kind !== 'team')
      return res.status(403).json({ error: '본인 팀이 작성한 글만 삭제할 수 있습니다.' });
    await sb().from('qna_posts').update({ deleted_at: new Date().toISOString() }).eq('id', req.params.id);
    res.json({ ok: true });
  });

  // 댓글 달기
  // 팀이 남기는 글은 **자기 질문에 대한 후속 질문**만 허용한다.
  // 다른 팀 글에는 '나도 궁금해요' 만 누를 수 있다 —
  // 정산 규정을 팀끼리 잘못 답하면 그대로 증빙이 반려되기 때문에,
  // 답은 운영사무국만 하도록 구조로 막는다.
  app.post('/api/t/:token/qna/:id/comments', upload.array('images', 5), async (req, res) => {
    const t = await team(req, res); if (!t) return;
    const body = trim(req.body.body, 3000);
    if (!body) return res.status(400).json({ error: '내용을 입력해주세요.' });
    const { data: post } = await sb().from('qna_posts')
      .select('id, team_id, author_kind').eq('id', req.params.id).is('deleted_at', null).single();
    if (!post) return res.status(404).json({ error: '없는 글입니다.' });
    if (post.author_kind !== 'team' || post.team_id !== t.id)
      return res.status(403).json({
        error: '다른 팀 질문에는 답을 남길 수 없습니다. 같은 점이 궁금하면 "나도 궁금해요"를 눌러주세요.',
      });
    try {
      const images = await store.saveImages(req.files);
      const { error } = await sb().from('qna_comments').insert({
        post_id: post.id, team_id: t.id, author_kind: 'team', body, images,
      });
      if (error) throw new Error(error.message);
      await recount(post.id);
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // 내 댓글 삭제
  app.delete('/api/t/:token/qna/comments/:cid', async (req, res) => {
    const t = await team(req, res); if (!t) return;
    const { data: c } = await sb().from('qna_comments')
      .select('id, post_id, team_id, author_kind').eq('id', req.params.cid).is('deleted_at', null).single();
    if (!c) return res.status(404).json({ error: '없는 댓글입니다.' });
    if (c.team_id !== t.id || c.author_kind !== 'team')
      return res.status(403).json({ error: '본인 팀이 작성한 댓글만 삭제할 수 있습니다.' });
    await sb().from('qna_comments').update({ deleted_at: new Date().toISOString() }).eq('id', c.id);
    await recount(c.post_id);
    res.json({ ok: true });
  });

  // 나도 궁금해요 (토글)
  app.post('/api/t/:token/qna/:id/vote', async (req, res) => {
    const t = await team(req, res); if (!t) return;
    const postId = req.params.id;
    const { data: post } = await sb().from('qna_posts')
      .select('id').eq('id', postId).is('deleted_at', null).single();
    if (!post) return res.status(404).json({ error: '없는 글입니다.' });
    const { data: mine } = await sb().from('qna_votes')
      .select('post_id').eq('post_id', postId).eq('team_id', t.id).maybeSingle();
    if (mine) await sb().from('qna_votes').delete().eq('post_id', postId).eq('team_id', t.id);
    else await sb().from('qna_votes').insert({ post_id: postId, team_id: t.id });
    await recount(postId);
    const { data: after } = await sb().from('qna_posts').select('vote_count').eq('id', postId).single();
    res.json({ ok: true, voted: !mine, voteCount: after ? after.vote_count : 0 });
  });
}

// ==================== 관리자용 ====================

function mountAdmin(app, { requireDb, guard, audit }) {
  const who = (req) => (req.admin && req.admin.email) || 'admin';

  // 목록 — 팀 실명 포함, 미답변 필터/카운트
  app.get('/api/admin/qna', guard, async (req, res) => {
    if (!requireDb(res)) return;
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const list = await queryPosts({
        q: req.query.q,
        categoryId: String(req.query.category || '').split(',').map((x) => x.trim()).filter(Boolean),
        status: req.query.status || 'all', sort: req.query.sort || 'new',
        teamId: req.query.team || null, page, pageSize: 20,
      });
      const [ctx, pendingCount] = await Promise.all([
        buildContext(list.rows, { viewerTeamId: null, admin: true }),
        countPending(),
      ]);
      res.json({
        posts: list.rows.map((r) => shapePost(r, ctx)),
        total: list.total, page, pageSize: 20,
        pendingCount: pendingCount || 0,
        categories: ctx.categories.map((c) => ({
          id: c.id, label: c.label, active: c.active,
          sortOrder: c.sort_order, createdBy: c.created_by,
        })),
        statuses: ctx.statuses.map(shapeStatus),
      });
    } catch (e) { res.status(500).json({ error: e.message }); }
  });

  // 미답변 개수만 (탭 배지 폴링용)
  app.get('/api/admin/qna/pending-count', guard, async (req, res) => {
    if (!requireDb(res)) return;
    res.json({ pendingCount: await countPending() });
  });

  app.get('/api/admin/qna/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: row } = await sb().from('qna_posts')
      .select('*').eq('id', req.params.id).is('deleted_at', null).single();
    if (!row) return res.status(404).json({ error: '없는 글입니다.' });
    // 팀 글이면 그 팀의 실제 화면으로 바로 건너갈 수 있게 링크 토큰을 함께 준다.
    // (팀별 링크관리에 이미 노출되는 값이고, 관리자만 볼 수 있다)
    const [ctx, comments, teamRow, voters, events] = await Promise.all([
      buildContext([row], { viewerTeamId: null, admin: true }),
      shapeComments(row.id, { viewerTeamId: null, admin: true }),
      row.team_id
        ? sb().from('teams').select('link_token').eq('id', row.team_id).single()
            .then(({ data }) => data)
        : null,
      votersOf(row.id),
      statusEvents(row.id),
    ]);
    res.json({
      post: shapePost(row, ctx),
      comments,
      // 팀 화면과 같은 트래커를 관리자에게도 보여준다 — 단계를 바꾸기 전에
      // 팀에게 어떻게 보일지 확인하고 누르게.
      // 관리자에게는 전체 단계를 주고(체크박스로 고를 수 있어야 하니),
      // 이 글이 실제로 거치는 단계는 postSteps 로 따로 알려준다.
      statusFlow: ctx.statuses.filter((s) => s.active !== false).map(shapeStatus),
      postSteps: flowFor(row, ctx.statuses).filter((s) => s.kind === 'step').map((s) => s.id),
      statusEvents: events,
      teamLink: teamRow && teamRow.link_token ? `/t/${teamRow.link_token}` : null,
      // 어느 팀이 "나도 궁금해요" 를 눌렀는지 — 관리자에게만 준다.
      // 팀 화면 응답에는 절대 넣지 않는다(누가 눌렀는지는 팀끼리 안 보여야 한다).
      voters,
    });
  });

  // 운영사무국이 직접 올리는 글 (공식 FAQ — 보통 고정해서 카드피드로 노출)
  app.post('/api/admin/qna', guard, upload.array('images', 5), async (req, res) => {
    if (!requireDb(res)) return;
    const title = trim(req.body.title, 120);
    const body = trim(req.body.body, 5000);
    if (!title) return res.status(400).json({ error: '제목을 입력해주세요.' });
    try {
      const categoryId = await resolveCategory({
        categoryId: req.body.categoryId, newLabel: req.body.newCategory, by: 'admin',
      });
      const images = await store.saveImages(req.files);
      const pinned = req.body.pinned === '1' || req.body.pinned === 'true';
      const now = new Date().toISOString();
      // 운영사무국이 직접 올리는 공지형 글은 처음부터 완결 상태다
      const done = doneStatus(await statusList());
      const { data, error } = await sb().from('qna_posts').insert({
        team_id: null, author_kind: 'admin', category_id: categoryId, title, body, images,
        pinned, pinned_at: pinned ? now : null,
        answered: true, answered_at: now,
        status: done ? done.id : null, status_at: now,
      }).select().single();
      if (error) throw new Error(error.message);
      if (done) {
        await sb().from('qna_status_events').insert({
          post_id: data.id, status_id: done.id, status_label: done.label, actor: 'system',
        });
      }
      await audit.log(req, who(req), 'qna_admin_post', title);
      res.json({ ok: true, id: data.id });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // 고정/해제 · 카테고리 변경 · 관리자 글 수정(사진 포함)
  //
  // 고정 토글·카테고리 변경은 JSON 으로, 글 수정은 사진이 붙어 multipart 로 온다.
  // multer 는 multipart 가 아니면 그냥 통과시키므로 두 형태를 함께 받을 수 있다.
  app.patch('/api/admin/qna/:id', guard, upload.array('images', IMAGE_MAX_N), async (req, res) => {
    if (!requireDb(res)) return;
    const { data: row } = await sb().from('qna_posts')
      .select('*').eq('id', req.params.id).is('deleted_at', null).single();
    if (!row) return res.status(404).json({ error: '없는 글입니다.' });
    const patch = { updated_at: new Date().toISOString() };
    if (req.body.pinned != null) {
      const on = req.body.pinned === true || req.body.pinned === '1' || req.body.pinned === 'true';
      patch.pinned = on;
      patch.pinned_at = on ? new Date().toISOString() : null;
    }
    if (req.body.categoryId !== undefined) patch.category_id = trim(req.body.categoryId, 40) || null;
    // 제목·본문·사진 수정은 운영사무국이 쓴 글에 한정 (팀 글은 원문 보존)
    let dropped = [];
    if (row.author_kind === 'admin') {
      if (req.body.title != null) patch.title = trim(req.body.title, 120);
      if (req.body.body != null) patch.body = trim(req.body.body, 5000);
      // keepImages 가 온 경우에만 사진을 손댄다 (고정 토글 같은 요청이 사진을 지우면 안 된다)
      if (req.body.keepImages != null) {
        const keep = parseImages(req.body.keepImages);
        const keepPaths = new Set(keep.map((i) => i.path));
        dropped = (row.images || []).filter((i) => !keepPaths.has(i.path));
        const added = await store.saveImages(req.files);
        patch.images = [...keep, ...added];
      }
    }
    const { error } = await sb().from('qna_posts').update(patch).eq('id', row.id);
    if (error) return res.status(500).json({ error: error.message });
    // 지운 사진은 DB 반영이 끝난 뒤에 치운다 (먼저 지우면 실패 시 사진만 사라진다)
    if (dropped.length) await store.removeImages(dropped);
    if (req.body.pinned != null)
      await audit.log(req, who(req), patch.pinned ? 'qna_pin' : 'qna_unpin', row.title);
    res.json({ ok: true });
  });

  app.delete('/api/admin/qna/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: row } = await sb().from('qna_posts').select('title').eq('id', req.params.id).single();
    await sb().from('qna_posts').update({ deleted_at: new Date().toISOString() }).eq('id', req.params.id);
    await audit.log(req, who(req), 'qna_delete_post', row ? row.title : req.params.id);
    res.json({ ok: true });
  });

  // 공식답변
  app.post('/api/admin/qna/:id/comments', guard, upload.array('images', 5), async (req, res) => {
    if (!requireDb(res)) return;
    const body = trim(req.body.body, 5000);
    if (!body) return res.status(400).json({ error: '답변 내용을 입력해주세요.' });
    const { data: post } = await sb().from('qna_posts')
      .select('id, title').eq('id', req.params.id).is('deleted_at', null).single();
    if (!post) return res.status(404).json({ error: '없는 글입니다.' });
    try {
      const images = await store.saveImages(req.files);
      const { error } = await sb().from('qna_comments').insert({
        post_id: post.id, team_id: null, author_kind: 'admin', body, images,
      });
      if (error) throw new Error(error.message);
      await recount(post.id);
      await audit.log(req, who(req), 'qna_answer', post.title);
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // 댓글 삭제 (팀 댓글 포함 — 잘못된 정보/부적절한 글 정리)
  app.delete('/api/admin/qna/comments/:cid', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: c } = await sb().from('qna_comments').select('id, post_id').eq('id', req.params.cid).single();
    if (!c) return res.status(404).json({ error: '없는 댓글입니다.' });
    await sb().from('qna_comments').update({ deleted_at: new Date().toISOString() }).eq('id', c.id);
    await recount(c.post_id);
    await audit.log(req, who(req), 'qna_delete_comment', c.post_id);
    res.json({ ok: true });
  });

  // ---- 문의 진행 상태 바꾸기 ----
  //   note 는 이 글에만 붙는 설명이다 ("항공비 기준이 애매해 NIPA 회계팀까지 확인 중").
  //   비워 보내면 단계의 기본 문구가 대신 보인다.
  app.patch('/api/admin/qna/:id/status', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data: row } = await sb().from('qna_posts')
      .select('id, title, status').eq('id', req.params.id).is('deleted_at', null).single();
    if (!row) return res.status(404).json({ error: '없는 글입니다.' });
    const statusId = trim(req.body.status, 40);
    if (!statusId) return res.status(400).json({ error: '단계를 골라주세요.' });
    try {
      const st = await setStatus(row.id, statusId, {
        note: req.body.note, actor: who(req),
        // 안 보내면 기존 설정 유지. 보내면 그대로(단, 시작·완료·현재 단계는 강제로 남는다)
        steps: req.body.steps,
      });
      await audit.log(req, who(req), 'qna_status', `${row.title} → ${st.label}`);
      res.json({ ok: true });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // ---- 진행 단계 관리 (단계 자체를 운영사무국이 만들고 고친다) ----
  app.get('/api/admin/qna-statuses', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const list = await statusList();
    const { data: posts } = await sb().from('qna_posts')
      .select('status').is('deleted_at', null);
    const used = {};
    (posts || []).forEach((p) => { used[p.status] = (used[p.status] || 0) + 1; });
    res.json({
      // 단계 표를 아직 안 만들었으면 화면에서 안내한다
      ready: list !== FALLBACK_STATUSES,
      statuses: list.map((s) => ({ ...shapeStatus(s), postCount: used[s.id] || 0 })),
    });
  });

  app.post('/api/admin/qna-statuses', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const label = trim(req.body.label, 20);
    if (!label) return res.status(400).json({ error: '단계 이름을 입력해주세요.' });
    const id = 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const { error } = await sb().from('qna_statuses').insert({
      id, label,
      description: trim(req.body.description, 300),
      kind: req.body.kind === 'terminal' ? 'terminal' : 'step',
      tone: ['blue', 'grey', 'red'].includes(req.body.tone) ? req.body.tone : 'blue',
      sort_order: Number(req.body.sortOrder) || 500,
    });
    if (error) return res.status(500).json({ error: error.message });
    dropStatusCache();
    await audit.log(req, who(req), 'qna_add_status', label);
    res.json({ ok: true, id });
  });

  // 순서 바꾸기 — 화면에서 끌어다 놓은 순서 그대로 받는다.
  //   ':id' 라우트보다 먼저 걸어야 한다. 아니면 'reorder' 가 id 로 잡힌다.
  //   자리마다 10씩 띄워 둬서 나중에 사이에 하나 끼워 넣어도 다시 안 밀어도 된다.
  app.patch('/api/admin/qna-statuses/reorder', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map((v) => trim(v, 40)).filter(Boolean) : [];
    if (!ids.length) return res.status(400).json({ error: '순서를 읽지 못했습니다.' });
    for (let i = 0; i < ids.length; i++) {
      const { error } = await sb().from('qna_statuses')
        .update({ sort_order: (i + 1) * 10 }).eq('id', ids[i]);
      if (error) return res.status(500).json({ error: error.message });
    }
    dropStatusCache();
    await audit.log(req, who(req), 'qna_reorder_status', ids.join(','));
    res.json({ ok: true });
  });

  app.patch('/api/admin/qna-statuses/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const patch = {};
    if (req.body.label != null) patch.label = trim(req.body.label, 20);
    if (req.body.description != null) patch.description = trim(req.body.description, 300);
    if (req.body.kind != null) patch.kind = req.body.kind === 'terminal' ? 'terminal' : 'step';
    if (req.body.tone != null && ['blue', 'grey', 'red'].includes(req.body.tone)) patch.tone = req.body.tone;
    if (req.body.sortOrder != null) patch.sort_order = Number(req.body.sortOrder) || 0;
    if (req.body.active != null) patch.active = !!req.body.active;

    // 시작 단계와 완료 단계는 하나씩만 있어야 한다 — 새로 세우면 나머지를 내린다
    const exclusive = [];
    if (req.body.isInitial != null) { patch.is_initial = !!req.body.isInitial; if (patch.is_initial) exclusive.push('is_initial'); }
    if (req.body.isDone != null) { patch.is_done = !!req.body.isDone; if (patch.is_done) exclusive.push('is_done'); }
    if (!Object.keys(patch).length) return res.json({ ok: true });

    for (const col of exclusive) {
      await sb().from('qna_statuses').update({ [col]: false }).neq('id', req.params.id);
    }
    const { error } = await sb().from('qna_statuses').update(patch).eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    dropStatusCache();
    await audit.log(req, who(req), 'qna_edit_status', req.params.id);
    res.json({ ok: true });
  });

  app.delete('/api/admin/qna-statuses/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const list = await statusList();
    const st = list.find((s) => s.id === req.params.id);
    if (!st) return res.status(404).json({ error: '없는 단계입니다.' });
    if (st.is_initial || st.is_done)
      return res.status(400).json({ error: '시작 단계와 완료 단계는 지울 수 없습니다. 다른 단계를 먼저 지정해주세요.' });
    const { count } = await sb().from('qna_posts')
      .select('*', { count: 'exact', head: true })
      .eq('status', req.params.id).is('deleted_at', null);
    if (count > 0 && req.query.force !== '1')
      return res.status(400).json({ error: `이 단계에 있는 문의가 ${count}건 있습니다. 숨김으로 두거나 강제 삭제하세요.`, postCount: count });
    // 문의는 살리고 단계만 끊는다 (FK on delete set null) — 지난 이력은 라벨을 박아둬서 남는다
    const { error } = await sb().from('qna_statuses').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    dropStatusCache();
    await audit.log(req, who(req), 'qna_delete_status', req.params.id);
    res.json({ ok: true });
  });

  // ---- 카테고리 관리 ----
  app.get('/api/admin/qna-categories', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const cats = await categoryList();
    const { data: posts } = await sb().from('qna_posts')
      .select('category_id').is('deleted_at', null);
    const used = {};
    (posts || []).forEach((p) => { used[p.category_id] = (used[p.category_id] || 0) + 1; });
    res.json({
      categories: cats.map((c) => ({
        id: c.id, label: c.label, active: c.active, sortOrder: c.sort_order,
        createdBy: c.created_by, postCount: used[c.id] || 0,
      })),
    });
  });

  app.post('/api/admin/qna-categories', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const label = trim(req.body.label, 20);
    if (!label) return res.status(400).json({ error: '카테고리 이름을 입력해주세요.' });
    try {
      const id = await resolveCategory({ newLabel: label, by: 'admin' });
      await sb().from('qna_categories')
        .update({ sort_order: Number(req.body.sortOrder) || 500 }).eq('id', id);
      await audit.log(req, who(req), 'qna_add_category', label);
      res.json({ ok: true, id });
    } catch (e) { res.status(400).json({ error: e.message }); }
  });

  // 순서 바꾸기 — 화면에서 끌어다 놓은 순서 그대로. ':id' 보다 먼저 걸어야 한다.
  app.patch('/api/admin/qna-categories/reorder', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map((v) => trim(v, 40)).filter(Boolean) : [];
    if (!ids.length) return res.status(400).json({ error: '순서를 읽지 못했습니다.' });
    for (let i = 0; i < ids.length; i++) {
      const { error } = await sb().from('qna_categories')
        .update({ sort_order: (i + 1) * 10 }).eq('id', ids[i]);
      if (error) return res.status(500).json({ error: error.message });
    }
    await audit.log(req, who(req), 'qna_reorder_category', ids.join(','));
    res.json({ ok: true });
  });

  app.patch('/api/admin/qna-categories/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const patch = {};
    if (req.body.label != null) patch.label = trim(req.body.label, 20);
    if (req.body.active != null) patch.active = !!req.body.active;
    if (req.body.sortOrder != null) patch.sort_order = Number(req.body.sortOrder) || 0;
    if (!Object.keys(patch).length) return res.json({ ok: true });
    const { error } = await sb().from('qna_categories').update(patch).eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, who(req), 'qna_edit_category', req.params.id);
    res.json({ ok: true });
  });

  app.delete('/api/admin/qna-categories/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { count } = await sb().from('qna_posts')
      .select('*', { count: 'exact', head: true })
      .eq('category_id', req.params.id).is('deleted_at', null);
    if (count > 0 && req.query.force !== '1')
      return res.status(400).json({ error: `이 카테고리를 쓰는 글이 ${count}건 있습니다. 숨김으로 두거나 강제 삭제하세요.`, postCount: count });
    // 글은 살리고 카테고리만 끊는다 (FK on delete set null)
    const { error } = await sb().from('qna_categories').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, who(req), 'qna_delete_category', req.params.id);
    res.json({ ok: true });
  });

  // ---- 우측 공지 관리 ----
  app.get('/api/admin/qna-notices', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { data } = await sb().from('qna_notices')
      .select('*').order('sort_order').order('created_at', { ascending: false });
    res.json({
      notices: (data || []).map((n) => ({
        id: n.id, title: n.title, body: n.body, linkUrl: n.link_url,
        active: n.active, sortOrder: n.sort_order,
      })),
    });
  });

  app.post('/api/admin/qna-notices', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const title = trim(req.body.title, 80);
    if (!title) return res.status(400).json({ error: '공지 제목을 입력해주세요.' });
    const { error } = await sb().from('qna_notices').insert({
      title, body: trim(req.body.body, 1000),
      link_url: trim(req.body.linkUrl, 500) || null,
      active: req.body.active !== false,
      sort_order: Number(req.body.sortOrder) || 0,
    });
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, who(req), 'qna_add_notice', title);
    res.json({ ok: true });
  });

  app.patch('/api/admin/qna-notices/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const patch = { updated_at: new Date().toISOString() };
    if (req.body.title != null) patch.title = trim(req.body.title, 80);
    if (req.body.body != null) patch.body = trim(req.body.body, 1000);
    if (req.body.linkUrl != null) patch.link_url = trim(req.body.linkUrl, 500) || null;
    if (req.body.active != null) patch.active = !!req.body.active;
    if (req.body.sortOrder != null) patch.sort_order = Number(req.body.sortOrder) || 0;
    const { error } = await sb().from('qna_notices').update(patch).eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, who(req), 'qna_edit_notice', req.params.id);
    res.json({ ok: true });
  });

  app.delete('/api/admin/qna-notices/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const { error } = await sb().from('qna_notices').delete().eq('id', req.params.id);
    if (error) return res.status(500).json({ error: error.message });
    await audit.log(req, who(req), 'qna_delete_notice', req.params.id);
    res.json({ ok: true });
  });
}

module.exports = { mountTeam, mountAdmin, IMAGE_MAX_MB, IMAGE_MAX_N };
