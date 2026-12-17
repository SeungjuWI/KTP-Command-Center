'use strict';

/**
 * restore-amounts.csv 의 "금액(직접입력)" 열을 읽어 submissions.amount 를 채운다.
 * (드라이브 파일명에는 금액이 없어 복구되지 않는 값)
 *
 * 사용법:
 *   node scripts/fill-amounts.js            # 미리보기
 *   node scripts/fill-amounts.js --apply    # 실제 반영
 */

try { process.loadEnvFile(); } catch {}
const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');

const APPLY = process.argv.includes('--apply');
const CSV = path.join(__dirname, '..', 'uploads', 'restore-amounts.csv');
const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SECRET_KEY, {
  auth: { persistSession: false },
});

// 따옴표 안의 쉼표를 지키는 최소 CSV 파서
function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (c === '"') q = false;
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

(async () => {
  if (!fs.existsSync(CSV)) {
    console.error(`❌ ${CSV} 가 없습니다. 먼저 restore-from-drive.js 를 실행하세요.`);
    process.exit(1);
  }
  const rows = parseCsv(fs.readFileSync(CSV, 'utf8').replace(/^﻿/, ''));
  const head = rows.shift() || [];
  const idIdx = head.indexOf('drive_file_id');
  const amtIdx = head.findIndex((h) => h.startsWith('금액'));
  if (idIdx < 0 || amtIdx < 0) { console.error('❌ CSV 머리글이 예상과 다릅니다.'); process.exit(1); }

  const updates = [];
  for (const r of rows) {
    if (!r[idIdx]) continue;
    const raw = String(r[amtIdx] || '').replace(/[^\d]/g, '');
    if (!raw) continue;
    updates.push({ driveFileId: r[idIdx], amount: Number(raw) });
  }

  console.log(`금액이 채워진 행: ${updates.length}건 / 전체 ${rows.filter((r) => r[idIdx]).length}건`);
  updates.slice(0, 10).forEach((u) => console.log(`  ${u.driveFileId} → ${u.amount.toLocaleString('ko-KR')}원`));
  if (updates.length > 10) console.log(`  ... 외 ${updates.length - 10}건`);

  if (!APPLY) { console.log('\n미리보기만 했습니다. 반영하려면 --apply 를 붙이세요.'); return; }

  let ok = 0;
  for (const u of updates) {
    const { error } = await sb.from('submissions')
      .update({ amount: u.amount }).eq('drive_file_id', u.driveFileId);
    if (error) { console.error('\n❌', u.driveFileId, error.message); continue; }
    process.stdout.write(`\r  반영 ${++ok}/${updates.length}`);
  }
  console.log(`\n✅ ${ok}건 반영 완료`);
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
