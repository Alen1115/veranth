// VERANTH minimal signal pipeline example (IMPROVEMENTS #4).
//
//   node examples/signal-pipeline/index.js              bundled events.csv
//   node examples/signal-pipeline/index.js my.csv       your CSV export
//   node examples/signal-pipeline/index.js my.json      your JSON export
//
// Flow: export events -> parse -> aggregate per account -> cross-account
// shared-hash size -> assessBatch in SHADOW mode (records recommendations,
// enforces nothing) -> print the review queue. Identifiers in the export
// must already be hashed/minimized; never export raw IP/device/email.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  createVeranthClient, parseEventsCsv, parseEventsJson, eventsToAccounts
} from '../../src/index.js';

export function runSignalPipeline(events, { now = '2026-12-27T00:00:00Z' } = {}) {
  const { accounts, report, notes } = eventsToAccounts(events, { now });
  const client = createVeranthClient(); // shadow by default
  const result = client.assessBatchSafe(accounts);
  return { accounts, report, notes, result };
}

// Display-only plain labels; engine field names stay in parentheses.
const ACTION_ZH = { allow: '放行', challenge: '先多驗證（軟性，不封鎖）', review: '管理員親自看', block: '阻擋建議' };
const MISSING_ZH = {
  cadenceRegularity: '活動節奏規律程度', behaviorEntropy: '行為多樣性',
  contentSimilarity: '內容相似度', goalCoordinationScore: '共同目標協同',
  beneficiaryConcentration: '受益者集中', scopeViolationScore: '越界分數',
  networkClustering: '關係網絡聚集', syncScore: '同步活動'
};
// Engine notes arrive in English from src/; translate the known ones
// for display, fall back to the original text for anything new.
function noteZh(note) {
  if (note.includes('cannot measure are omitted')) {
    return '量不到的訊號直接省略（不假造）：省略只會降低完整度與判斷把握，不代表清白。';
  }
  if (note.includes('sharedHashClusterSize counts')) {
    return '「共用雜湊群集大小」只算這份匯出裡共用同一個雜湊網路代號的不同帳號數。';
  }
  if (note.includes('shadow mode first')) {
    return '先用只建議模式（shadow）跟管理員的實際決定比對，確認誤判狀況後再談執行。';
  }
  return note;
}

function main() {
  const path = process.argv[2]
    ?? fileURLToPath(new URL('./events.csv', import.meta.url));
  const text = readFileSync(path, 'utf8');
  const events = path.endsWith('.json') ? parseEventsJson(text) : parseEventsCsv(text);
  const { report, notes, result } = runSignalPipeline(events);

  console.log(`VERANTH signal pipeline（訊號管線範例）：${events.length} 筆事件 → ` +
    `${report.length} 個帳號（只建議模式 shadow：只記錄、不執行）`);
  console.log('每個帳號量到什麼、缺什麼（缺的訊號不假造，只降低把握）：');
  for (const row of report) {
    const missing = row.missingSignals.map(m => MISSING_ZH[m] ?? m).join('、') || '無';
    console.log(`  ${row.accountId}：${row.eventCount} 筆事件，` +
      `共用雜湊群集大小 ${row.sharedHashClusterSize ?? '量不到'}（同一個雜湊網路代號的帳號數），` +
      `缺：${missing}`);
  }
  console.log('建議處置（只建議模式：實際一律放行，先跟人工決定比對）：');
  for (const a of result.assessments) {
    console.log(`  ${a.accountId}：${ACTION_ZH[a.recommendedAction] ?? a.recommendedAction}（${a.recommendedAction}）` +
      `（信任 ${a.trustScore} 越高越好、判斷把握 ${a.confidence}、資料完整度 ${a.dataCompleteness}）— ${a.reasons[0]?.text ?? ''}`);
  }
  const sum = result.summary;
  console.log(`摘要：共 ${sum.total} 個帳號 → 放行 ${sum.allow}、先多驗證 ${sum.challenge}、` +
    `管理員親自看 ${sum.review}、阻擋建議 ${sum.block}；群集 ${sum.clusterCount} 個。`);
  console.log(`批次審核單位：${result.reviewQueue.length} 個` +
    (result.reviewQueue.length
      ? `（${result.reviewQueue.map(u => `${u.unitType === 'cluster' ? '群集' : '單一帳號'}：${u.accountIds.join('+')}`).join('；')}）`
      : '（這批沒有需要整群審的單位）'));
  for (const note of notes) console.log('說明：', noteZh(note));
  console.log('✅ 跑完了。下一步：把這些建議跟管理員的實際決定比對（recordFeedback／summarizeFeedback），確認誤判狀況後再談執行，不要直接封人。');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
