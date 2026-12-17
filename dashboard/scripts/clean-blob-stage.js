'use strict';

/**
 * Vercel Blob 임시 파일 정리 (수동)
 *
 * 증빙 PDF 는 브라우저 → Blob → 구글드라이브 순으로 옮겨지고, 옮긴 뒤 서버가 Blob 파일을 지운다.
 * 다만 업로드 도중 팀이 탭을 닫거나 제출이 실패하면 임시 파일이 남는다.
 *
 * 평소에는 매일 도는 크론(/api/cron/clean-blob)이 알아서 치운다.
 * 이 스크립트는 지금 당장 확인하거나 한 번에 몰아서 지울 때 쓴다.
 * 실제 증빙은 구글드라이브에 있고 Blob 주소는 DB 에 저장되지 않으므로, 지워도 기록은 멀쩡하다.
 *
 * 사용법:
 *   node scripts/clean-blob-stage.js                  # 미리보기 (24시간 지난 것)
 *   node scripts/clean-blob-stage.js --apply
 *   node scripts/clean-blob-stage.js --apply --hours=1
 *   node scripts/clean-blob-stage.js --apply --all    # 전부 (진행 중 제출까지 — 주의)
 */

try { process.loadEnvFile(); } catch {}
try { process.loadEnvFile('.env.local'); } catch {}

const blobStage = require('../lib/blobStage');

const APPLY = process.argv.includes('--apply');
const ALL = process.argv.includes('--all');
const HOURS = Number((process.argv.find((a) => a.startsWith('--hours=')) || '').split('=')[1]) || 24;

const mb = (n) => (Number(n || 0) / 1024 / 1024).toFixed(1) + 'MB';

(async () => {
  if (!blobStage.enabled()) {
    console.error('❌ BLOB_READ_WRITE_TOKEN 이 없습니다. `npx vercel env pull .env.local` 로 받아오세요.');
    process.exit(1);
  }

  // 먼저 미리보기로 대상만 뽑는다 (apply:false 는 아무것도 지우지 않는다)
  const look = await blobStage.cleanupStale({ hours: HOURS, all: ALL, apply: false });
  console.log(`임시 파일 총 ${look.total}개 (${mb(look.totalBytes)})`);
  console.log(ALL
    ? `→ 전부 삭제 대상: ${look.targets.length}개 (${mb(look.bytes)})`
    : `→ ${HOURS}시간 지난 삭제 대상: ${look.targets.length}개 (${mb(look.bytes)})`);

  look.targets.slice(0, 20).forEach((b) =>
    console.log(`  · ${b.pathname}  ${mb(b.size)}  ${new Date(b.uploadedAt).toLocaleString('ko-KR')}`));
  if (look.targets.length > 20) console.log(`  ... 외 ${look.targets.length - 20}개`);

  if (!look.targets.length) return console.log('\n정리할 것이 없습니다.');
  if (!APPLY) return console.log('\n미리보기만 했습니다. 실제로 지우려면 --apply 를 붙이세요.');

  const r = await blobStage.cleanupStale({ hours: HOURS, all: ALL, apply: true });
  console.log(`\n✅ ${r.deleted}개 정리 완료 (${mb(r.bytes)} 확보)${r.failed ? ` · 실패 ${r.failed}개` : ''}`);
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
