'use strict';

/**
 * 구글드라이브 → submissions 복구 스크립트
 *
 * schema.sql 의 `drop table if exists submissions cascade;` 를 잘못 실행해
 * 제출 장부가 비었을 때, 드라이브에 남아 있는 파일로 기록을 되살린다.
 *
 * 드라이브 구조 : 루트 > 연도 > 팀명 > 항목 > (월 YYYY-MM) > 파일.pdf
 * 파일명 규칙   : 팀명_값1_값2_..._항목.pdf   (public/filename.js 와 동일)
 *
 * 복구되는 것 : 팀 · 항목 · 대상자명 · 대상월 · 파일명 · 드라이브 링크 · 제출일시
 * 복구 불가   : 금액(amount) — 파일명에 없다. 아래 CSV 로 뽑아 손으로 채워야 한다.
 *
 * 사용법:
 *   node scripts/restore-from-drive.js              # 미리보기(아무것도 쓰지 않음)
 *   node scripts/restore-from-drive.js --apply      # 실제로 DB에 넣기
 *   node scripts/restore-from-drive.js --apply --year=2026
 */

try { process.loadEnvFile(); } catch {}
const fs = require('fs');
const path = require('path');
const { google } = require('googleapis');
const { createClient } = require('@supabase/supabase-js');

const APPLY = process.argv.includes('--apply');
const YEAR = (process.argv.find((a) => a.startsWith('--year=')) || '').split('=')[1] || null;

const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false },
});

function driveClient() {
  const o = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET);
  o.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
  return google.drive({ version: 'v3', auth: o });
}

// 한 폴더의 자식 전부 (페이지네이션 처리)
async function children(drive, parentId, onlyFolders) {
  const out = [];
  let pageToken;
  do {
    const q = `'${parentId}' in parents and trashed=false`
      + (onlyFolders ? " and mimeType='application/vnd.google-apps.folder'" : '');
    const r = await drive.files.list({
      q, pageSize: 1000, pageToken, spaces: 'drive',
      fields: 'nextPageToken, files(id,name,mimeType,createdTime,webViewLink)',
    });
    out.push(...(r.data.files || []));
    pageToken = r.data.nextPageToken;
  } while (pageToken);
  return out;
}

async function findRoot(drive) {
  const name = process.env.GDRIVE_ROOT_FOLDER_NAME || 'KTP_정착지원비_증빙';
  const safe = name.replace(/'/g, "\\'");
  const r = await drive.files.list({
    q: `name='${safe}' and mimeType='application/vnd.google-apps.folder' and trashed=false`,
    fields: 'files(id,name)', spaces: 'drive',
  });
  return (r.data.files || [])[0] || null;
}

const isFolder = (f) => f.mimeType === 'application/vnd.google-apps.folder';
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9가-힣]/g, '');

// 파일명 → 텍스트/드롭다운 필드 값들.
//   "팀명_홍길동_보딩패스_항공비.pdf" → ['홍길동','보딩패스']
// 앞(팀명)·뒤(항목)를 떼고 남은 조각이 필드 순서대로 들어간 값이다.
function parseValues(fileName, teamName, categoryLabel) {
  const base = fileName.replace(/\.pdf$/i, '');
  let segs = base.split('_').map((s) => s.trim()).filter(Boolean);
  if (segs.length && norm(segs[0]) === norm(teamName)) segs = segs.slice(1);
  if (segs.length && norm(segs[segs.length - 1]) === norm(categoryLabel)) segs = segs.slice(0, -1);
  return segs;
}

(async () => {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_SECRET_KEY) {
    console.error('❌ .env 에 SUPABASE_URL / SUPABASE_SECRET_KEY 가 없습니다.');
    process.exit(1);
  }
  if (!process.env.GOOGLE_REFRESH_TOKEN) {
    console.error('❌ .env 에 구글드라이브 크레덴셜이 없습니다.');
    process.exit(1);
  }

  const [{ data: teams }, { data: cats }, { data: existing }] = await Promise.all([
    sb.from('teams').select('id, name, year'),
    sb.from('categories').select('id, label, fields'),
    sb.from('submissions').select('drive_file_id'),
  ]);
  if (!teams || !cats) { console.error('❌ teams/categories 를 읽지 못했습니다.'); process.exit(1); }

  const haveFileIds = new Set((existing || []).map((s) => s.drive_file_id).filter(Boolean));
  console.log(`기존 제출 기록 ${(existing || []).length}건 · 팀 ${teams.length} · 항목 ${cats.length}\n`);

  const teamBy = (n) => teams.find((t) => norm(t.name) === norm(n));
  const catBy = (n) => cats.find((c) => norm(c.label) === norm(n));

  const drive = driveClient();
  const root = await findRoot(drive);
  if (!root) { console.error('❌ 드라이브에서 루트 폴더를 찾지 못했습니다.'); process.exit(1); }
  console.log(`드라이브 루트: ${root.name} (${root.id})\n`);

  const rows = [];
  const skipped = [];

  for (const yearF of (await children(drive, root.id, true))) {
    if (YEAR && yearF.name !== YEAR) continue;
    for (const teamF of (await children(drive, yearF.id, true))) {
      const team = teamBy(teamF.name);
      if (!team) { skipped.push(`팀 매칭 실패: ${yearF.name}/${teamF.name}`); continue; }

      for (const catF of (await children(drive, teamF.id, true))) {
        const cat = catBy(catF.name);
        if (!cat) { skipped.push(`항목 매칭 실패: ${teamF.name}/${catF.name}`); continue; }

        const fields = Array.isArray(cat.fields) ? cat.fields : [];
        const textFields = fields.filter((f) => f.type === 'text' || f.type === 'select');
        const personKey = (fields.find((f) => f.role === 'person') || {}).key || null;
        const monthKey = (fields.find((f) => f.role === 'month') || {}).key || null;

        // 항목 폴더 바로 아래 파일 + 월별 하위 폴더 파일
        const buckets = [{ month: null, id: catF.id }];
        for (const monthF of (await children(drive, catF.id, true))) {
          if (/^\d{4}-\d{2}$/.test(monthF.name)) buckets.push({ month: monthF.name, id: monthF.id });
        }

        for (const b of buckets) {
          for (const f of (await children(drive, b.id))) {
            if (isFolder(f)) continue;
            if (haveFileIds.has(f.id)) continue; // 이미 복구/보존된 건

            const vals = parseValues(f.name, teamF.name, catF.name);
            const data = {};
            textFields.forEach((tf, i) => { if (vals[i] != null) data[tf.key] = vals[i]; });
            const month = b.month || (monthKey ? data[monthKey] || null : null);
            if (month && monthKey) data[monthKey] = month;

            rows.push({
              team_id: team.id,
              category_id: cat.id,
              person_name: personKey ? data[personKey] || null : null,
              month,
              amount: null,               // 파일명에 없음 — 손으로 채워야 함
              original_name: f.name,
              stored_name: f.name,
              drive_file_id: f.id,
              drive_link: f.webViewLink || null,
              data,
              status: 'submitted',
              submitted_at: f.createdTime,
            });
          }
        }
      }
    }
  }

  rows.sort((a, b) => String(a.submitted_at).localeCompare(String(b.submitted_at)));

  console.log(`복구 대상 ${rows.length}건`);
  const byTeam = {};
  rows.forEach((r) => { byTeam[r.team_id] = (byTeam[r.team_id] || 0) + 1; });
  Object.entries(byTeam).forEach(([t, n]) => {
    const name = (teams.find((x) => x.id === t) || {}).name || t;
    console.log(`  ${name} : ${n}건`);
  });
  if (skipped.length) {
    console.log(`\n건너뜀 ${skipped.length}건 (이름이 안 맞아 매칭 실패):`);
    skipped.slice(0, 20).forEach((s) => console.log('  · ' + s));
  }

  // 금액을 손으로 채우기 위한 CSV
  const needAmount = rows.filter((r) => {
    const cat = cats.find((c) => c.id === r.category_id) || {};
    return (cat.fields || []).some((f) => f.role === 'amount');
  });
  if (needAmount.length) {
    const out = path.join(__dirname, '..', 'uploads', 'restore-amounts.csv');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    fs.writeFileSync(out,
      '﻿' + ['drive_file_id', '팀', '항목', '대상자', '대상월', '파일명', '제출일시', '금액(직접입력)'].join(',') + '\n'
      + needAmount.map((r) => [
        r.drive_file_id,
        (teams.find((t) => t.id === r.team_id) || {}).name || r.team_id,
        (cats.find((c) => c.id === r.category_id) || {}).label || r.category_id,
        r.person_name, r.month, r.stored_name, r.submitted_at, '',
      ].map(esc).join(',')).join('\n'), 'utf8');
    console.log(`\n⚠️  금액이 필요한 ${needAmount.length}건은 파일명에 금액이 없어 복구할 수 없습니다.`);
    console.log(`   → ${out} 에 목록을 저장했습니다. 금액 열을 채운 뒤 fill-amounts 로 반영하세요.`);
  }

  if (!APPLY) {
    console.log('\n미리보기만 했습니다. 실제로 넣으려면 --apply 를 붙이세요.');
    return;
  }
  if (!rows.length) { console.log('\n넣을 것이 없습니다.'); return; }

  let ok = 0;
  for (let i = 0; i < rows.length; i += 100) {
    const chunk = rows.slice(i, i + 100);
    const { error } = await sb.from('submissions').insert(chunk);
    if (error) { console.error('❌ 삽입 실패:', error.message); process.exit(1); }
    ok += chunk.length;
    process.stdout.write(`\r  삽입 ${ok}/${rows.length}`);
  }
  console.log(`\n✅ ${ok}건 복구 완료`);
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
