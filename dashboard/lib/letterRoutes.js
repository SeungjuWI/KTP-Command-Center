'use strict';

// 협약 변경 공문 라우트 — 기업이 쓰는 신청 공문과 사무국이 만드는 회신(승인) 공문.
//   팀   : 승인된 변경신청을 바탕으로 공문을 쓰고(자동 채우기) 직인을 얹어 사무국에 낸다.
//   사무국: 낸 공문을 보고 승인 · 보완 요청, 승인하면 회신 공문(직인 없이)을 만든다.
// 서식 · 검증 · 자동 채우기의 정본은 public/letter.js 다 (팀 · 사무국 화면과 같은 파일).
//
// 상태: draft → submitted → approved
//                         ↘ needs_fix → (팀이 고쳐서) submitted
// 한 팀이 여러 번 낼 수 있다 — 한 줄이 공문 한 건이고, 지금 건 = 가장 최근 줄.

const { sb } = require('./supabase');
const L = require('../public/letter');
const planSheet = require('../public/plan-change');
const budgetSheet = require('../public/budget');

const MISSING = 'team_letters 테이블을 먼저 생성하세요. (supabase/schema-letter.sql)';

async function listLetters(teamId) {
  const { data, error } = await sb().from('team_letters').select('*')
    .eq('team_id', teamId).order('created_at', { ascending: false });
  if (error) return { rows: [], missing: true };
  return { rows: data || [], missing: false };
}

function letterOut(row, opts) {
  if (!row) return null;
  const o = opts || {};
  return {
    id: row.id, teamId: row.team_id, teamName: row.team_name || '',
    changeId: row.change_id || null,
    status: row.status || 'draft',
    body: L.normalize(row.body),
    // 직인 이미지는 크다 — 목록에는 있는지만, 한 건을 열 때만 본체를 준다
    hasSeal: !!row.seal_img,
    sealImg: o.withSeal ? row.seal_img || null : undefined,
    reply: L.normalizeReply(row.reply),
    submittedAt: row.submitted_at || null,
    decidedBy: row.decided_by || '', decidedAt: row.decided_at || null,
    decisionNote: row.decision_note || '',
    unseen: !!(row.decided_at && !row.team_seen_at),
    createdAt: row.created_at, updatedAt: row.updated_at || row.created_at,
  };
}

// 승인된 변경신청 한 건 → 공문 자동 채우기 재료 (letter.js 의 source)
function letterSource(change) {
  if (!change) return null;
  const sheet = planSheet.normalize({ org: change.org, items: change.items, applicant: change.applicant });
  let budget = null;
  if (change.budget_draft && change.budget_before) {
    const before = budgetSheet.compute(budgetSheet.normalize(change.budget_before));
    const after = budgetSheet.compute(budgetSheet.normalize(change.budget_draft));
    budget = {
      rows: budgetSheet.ROWS.map((r) => ({
        key: r.key, item: r.item, group: r.group,
        before: before.rows[r.key].sum, after: after.rows[r.key].sum,
      })),
    };
  }
  return {
    changeId: change.id, approvedAt: change.decided_at || null,
    items: sheet.items, org: sheet.org, applicant: sheet.applicant, budget,
    // 공식 양식으로 쓴 변경신청서 — 공문이 그대로 옮긴다
    official: planSheet.isOfficial(sheet) ? sheet.official : null,
  };
}

const todayKST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(new Date());

function mountTeam(app, { requireDb, byToken, listPlanChanges, editMode, logMemberChange }) {
  // 팀 화면이 한 번에 그리도록 — 지금 공문 + 이력 + 새로 쓸 수 있는지 + 자동 채우기 재료
  async function payload(team) {
    const [{ rows, missing }, changes] = await Promise.all([listLetters(team.id), listPlanChanges(team.id)]);
    const latestChange = changes.rows[0] || null;
    const mode = editMode(team, latestChange);
    const cur = rows[0] || null;
    const busy = cur && cur.status !== 'approved';
    // 이 공문이 기대는 변경신청 — 지금 공문에 묶인 건, 없으면 마지막 승인 건
    const linked = cur && cur.change_id
      ? changes.rows.find((c) => String(c.id) === String(cur.change_id)) || null
      : null;
    const approved = latestChange && latestChange.status === 'approved' ? latestChange : null;
    const used = approved && rows.some((r) => String(r.change_id) === String(approved.id));
    // 신청 날짜는 팀이 적는다 — 비어 있는 초안만 오늘 날짜로 채워 보여 준다
    const current = letterOut(cur, { withSeal: true });
    if (current && L.editable(current.status) && !current.body.appliedOn) current.body.appliedOn = todayKST();
    return {
      ready: !missing,
      mode,
      current,
      history: rows.slice(1).map((r) => letterOut(r)),
      source: letterSource(linked || (busy ? null : approved)),
      // 새 공문: 승인된 변경신청이 있고 아직 그 건으로 공문을 안 냈으면 그걸로,
      //         변경신청을 거치지 않은 팀(예전에 따로 신청한 팀)은 공문만 따로 — 진행 중인 변경이 없을 때
      canStart: {
        linked: !busy && !!approved && !used,
        standalone: !busy && mode !== 'change' && mode !== 'review',
      },
      changeStatus: latestChange ? latestChange.status : null,
    };
  }

  async function team(req, res) {
    if (!requireDb(res)) return null;
    const { data } = await byToken(req.params.token);
    if (!data) { res.status(404).json({ error: '유효하지 않은 제출 링크입니다.' }); return null; }
    return data;
  }

  // 손댈 수 있는 지금 공문
  async function openRow(t) {
    const { rows, missing } = await listLetters(t.id);
    if (missing) return { error: MISSING };
    const cur = rows[0];
    if (!cur) return { error: '작성 중인 공문이 없습니다. [공문 만들기] 를 눌러 시작해주세요.' };
    if (cur.status === 'submitted') return { error: '제출한 공문은 사무국 검토 중이라 고칠 수 없습니다.' };
    if (cur.status === 'approved') return { error: '승인이 끝난 공문입니다.' };
    return { row: cur };
  }

  // 저장할 값 — 직인은 따로 온다 (null 이면 지운다, 안 오면 그대로)
  // 신청 날짜는 팀이 적는다(이메일 등으로 먼저 승인받은 팀은 실제 날짜) — 비어 있으면 오늘(한국 시간)
  function patchOf(body) {
    const p = { body: L.normalize(body && body.body), updated_at: new Date().toISOString() };
    if (!p.body.appliedOn) p.body.appliedOn = todayKST();
    if (body && 'sealImg' in body) {
      if (body.sealImg === null) p.seal_img = null;
      else if (L.sealOk(body.sealImg)) p.seal_img = body.sealImg;
      else return { error: '직인 이미지는 PNG · JPG 로, 400KB 이하여야 합니다.' };
    }
    return { patch: p };
  }

  app.get('/api/t/:token/letter', async (req, res) => {
    const t = await team(req, res);
    if (!t) return;
    res.json(await payload(t));
  });

  // 새 공문 — standalone 이 아니면 마지막 승인 변경신청으로 채워서 시작한다
  app.post('/api/t/:token/letter/new', async (req, res) => {
    const t = await team(req, res);
    if (!t) return;
    const p = await payload(t);
    if (!p.ready) return res.status(400).json({ error: MISSING });
    const alone = !!(req.body && req.body.standalone);
    if (alone ? !p.canStart.standalone : !p.canStart.linked)
      return res.status(400).json({
        error: alone ? '진행 중인 변경신청이나 공문이 있어 새로 시작할 수 없습니다.'
          : '공문을 만들 승인된 변경신청이 없습니다.',
      });
    const changes = await listPlanChanges(t.id);
    const change = alone ? null : changes.rows[0];
    const body = L.fromSource(letterSource(change));
    body.appliedOn = todayKST();
    // 직전 공문의 발신 정보 · 직인은 그대로 가져온다 — 매번 다시 적고 올리게 하지 않는다
    const { rows } = await listLetters(t.id);
    const prev = rows[0] || null;
    // 새 자료(변경신청서)에 없는 연락처만 채우고, 기업명이 같을 때만 직인을 이어받는다
    let seal = null;
    if (prev) {
      const pb = L.normalize(prev.body);
      for (const k of Object.keys(body.footer)) if (!body.footer[k]) body.footer[k] = pb.footer[k];
      if (!body.corp) body.corp = pb.corp;
      if (pb.corp && pb.corp === body.corp && prev.seal_img) {
        seal = prev.seal_img;
        body.seal = { ...pb.seal };
      }
    }
    // 아무 데서도 기업명을 못 얻었으면 팀 이름으로
    if (!body.corp) body.corp = t.name || '';
    const now = new Date().toISOString();
    const { error } = await sb().from('team_letters').insert({
      team_id: t.id, team_name: t.name || '', change_id: change ? change.id : null,
      status: 'draft', body, seal_img: seal,
      reply: {}, decision_note: '', created_at: now, updated_at: now,
    });
    if (error) return res.status(500).json({ error: error.message });
    res.json({ ok: true, ...(await payload(t)) });
  });

  app.put('/api/t/:token/letter', async (req, res) => {
    const t = await team(req, res);
    if (!t) return;
    const { row, error } = await openRow(t);
    if (error) return res.status(400).json({ error });
    const { patch, error: bad } = patchOf(req.body);
    if (bad) return res.status(400).json({ error: bad });
    // 읽은 뒤 사무국에 넘어갔으면(다른 창에서 제출) 덮지 않는다
    const { data: done, error: e2 } = await sb().from('team_letters').update(patch)
      .eq('id', row.id).in('status', ['draft', 'needs_fix']).select('id');
    if (e2) return res.status(500).json({ error: e2.message });
    if (!done || !done.length) return res.status(409).json({ error: '그 사이 공문 상태가 바뀌었습니다. 새로고침해주세요.' });
    res.json({ ok: true, ...(await payload(t)) });
  });

  // 제출 — 화면이 보낸 내용을 저장하고 같은 값으로 검사한다
  app.post('/api/t/:token/letter/submit', async (req, res) => {
    const t = await team(req, res);
    if (!t) return;
    const { row, error } = await openRow(t);
    if (error) return res.status(400).json({ error });
    const { patch, error: bad } = patchOf(req.body);
    if (bad) return res.status(400).json({ error: bad });
    const seal = 'seal_img' in patch ? patch.seal_img : row.seal_img;
    const why = L.submitError(patch.body, { hasSeal: !!seal });
    if (why) return res.status(400).json({ error: why });
    const now = new Date().toISOString();
    // 읽은 뒤 상태가 바뀌지 않았을 때만 낸다 (두 창에서 동시에 누르는 경우)
    // 다시 내는 공문이면 지난 회신 초안도 지운다 — 고친 공문과 어긋난 문구가 남지 않게
    const { data: done, error: e2 } = await sb().from('team_letters').update({
      ...patch, status: 'submitted', submitted_at: now, reply: {},
      decided_by: null, decided_at: null, decision_note: '', team_seen_at: null,
    }).eq('id', row.id).in('status', ['draft', 'needs_fix']).select('id');
    if (e2) return res.status(500).json({ error: e2.message });
    if (!done || !done.length) return res.status(409).json({ error: '그 사이 공문 상태가 바뀌었습니다. 새로고침해주세요.' });
    // 사무국 [팀 관리] 변경 알림에 한 줄 — 변경신청서와 같은 통로
    const what = patch.body.rows.map((r) => r.title).join(' · ');
    await logMemberChange(t, 'update', '협약 변경 공문', what || '공문 제출', 'plan');
    res.json({ ok: true, ...(await payload(t)) });
  });

  app.post('/api/t/:token/letter/seen', async (req, res) => {
    const t = await team(req, res);
    if (!t) return;
    const { rows } = await listLetters(t.id);
    const cur = rows[0];
    if (cur && cur.decided_at && !cur.team_seen_at)
      await sb().from('team_letters').update({ team_seen_at: new Date().toISOString() }).eq('id', cur.id);
    res.json({ ok: true });
  });
}

// 사무국이 검토한 제출본인지 — 화면이 연 공문의 제출 시각(seenAt)과 지금 것이 같을 때만 손댄다.
// (보완 요청 → 팀이 고쳐 다시 내면 상태는 다시 submitted 지만 제출 시각이 바뀐다)
function sameSubmission(q, body) {
  const seen = body && body.seenAt;
  return seen ? q.eq('submitted_at', seen) : q;
}

function mountAdmin(app, { requireDb, guard, audit }) {
  // 목록 — 기본은 검토 대기만, ?all=1 이면 지난 건까지
  app.get('/api/admin/letters', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const wanted = req.query.all ? ['submitted', 'approved', 'needs_fix'] : ['submitted'];
    const { data, error } = await sb().from('team_letters').select('*')
      .in('status', wanted).order('submitted_at', { ascending: false });
    if (error) return res.json({ letters: [], count: 0, ready: false });
    const letters = (data || []).slice(0, 200).map((r) => letterOut(r));
    res.json({ letters, count: letters.filter((x) => x.status === 'submitted').length, ready: true });
  });

  async function one(id) {
    const { data } = await sb().from('team_letters').select('*').eq('id', id).single();
    return data || null;
  }

  app.get('/api/admin/letters/:id', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const row = await one(req.params.id);
    if (!row) return res.status(404).json({ error: '공문을 찾을 수 없습니다.' });
    const { data: team } = await sb().from('teams').select('id, name, year').eq('id', row.team_id).single();
    res.json({ team: team || { id: row.team_id, name: row.team_name }, letter: letterOut(row, { withSeal: true }) });
  });

  // 회신 공문 칸 저장 — 승인 전 · 후 모두 고칠 수 있다 (시행 번호 · 날짜를 나중에 받는 일이 많다)
  app.put('/api/admin/letters/:id/reply', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const row = await one(req.params.id);
    if (!row) return res.status(404).json({ error: '공문을 찾을 수 없습니다.' });
    if (row.status === 'draft' || row.status === 'needs_fix')
      return res.status(400).json({ error: '팀이 아직 제출하지 않은 공문입니다.' });
    const reply = L.normalizeReply(req.body && req.body.reply);
    const { data: done, error } = await sameSubmission(sb().from('team_letters')
      .update({ reply, updated_at: new Date().toISOString() }).eq('id', row.id)
      .in('status', ['submitted', 'approved']), req.body).select('id');
    if (error) return res.status(500).json({ error: error.message });
    if (!done || !done.length) return res.status(409).json({ error: '팀이 공문을 다시 냈습니다. 새로고침해 새 공문으로 확인해주세요.' });
    res.json({ ok: true });
  });

  // 승인 / 보완 요청. 승인할 때 회신 공문 칸도 함께 저장한다.
  app.post('/api/admin/letters/:id/decide', guard, async (req, res) => {
    if (!requireDb(res)) return;
    const approve = !!(req.body && req.body.approve);
    const note = String((req.body && req.body.note) || '').slice(0, 1000).trim();
    if (!approve && note.length < 5)
      return res.status(400).json({ error: '보완을 요청할 때는 팀이 볼 수 있도록 사유를 5자 이상 적어주세요.' });
    const row = await one(req.params.id);
    if (!row) return res.status(404).json({ error: '공문을 찾을 수 없습니다.' });
    if (row.status !== 'submitted') return res.status(400).json({ error: '검토를 기다리는 공문만 처리할 수 있습니다.' });
    const now = new Date().toISOString();
    const patch = {
      status: approve ? 'approved' : 'needs_fix',
      decided_by: (req.admin && req.admin.email) || 'admin', decided_at: now,
      decision_note: note, team_seen_at: null, updated_at: now,
    };
    if (req.body && req.body.reply) patch.reply = L.normalizeReply(req.body.reply);
    const { data: done, error } = await sameSubmission(sb().from('team_letters').update(patch)
      .eq('id', row.id).eq('status', 'submitted'), req.body).select('id');
    if (error) return res.status(500).json({ error: error.message });
    // 다른 사무국 창이 먼저 결정했으면 덮지 않는다
    if (!done || !done.length) return res.status(409).json({ error: '이미 처리된 공문입니다. 새로고침해주세요.' });
    await audit.log(req, req.admin && req.admin.email,
      approve ? 'approve_letter' : 'fix_letter', row.team_id, { team: row.team_name });
    res.json({ ok: true });
  });
}

// 팀 워크스페이스 첫 화면용 한 줄 — 사무국 결정을 아직 안 봤는지 (공문 탭 빨간 점)
async function badge(teamId) {
  const { rows } = await listLetters(teamId);
  const cur = rows[0];
  return { status: cur ? cur.status : null, unseen: !!(cur && cur.decided_at && !cur.team_seen_at) };
}

module.exports = { mountTeam, mountAdmin, letterSource, letterOut, badge };
