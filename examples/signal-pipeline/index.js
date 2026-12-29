// VERANTH minimal signal pipeline example (written by Muse).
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
import { localeFromEnv, L, actionLabel, reasonText, runDemo } from '../locale.js';

export function runSignalPipeline(events, { now } = {}) {
  // No hardcoded "today" (written by Muse): when `now` is omitted,
  // the export is judged as of its own latest event, so the bundled
  // export stays deterministic as calendar time moves on and
  // dataFreshness is still measured against the export's end.
  // Pass `now` explicitly to judge an export as of a later date.
  // Unparseable timestamps fall through as undefined so
  // eventsToAccounts raises its own validation error.
  let reference = now;
  if (reference === undefined && Array.isArray(events) && events.length) {
    const stamps = events.map(e => Date.parse(e?.timestamp));
    if (stamps.every(Number.isFinite)) {
      reference = new Date(stamps.reduce((a, b) => Math.max(a, b))).toISOString();
    }
  }
  const { accounts, report, notes } =
    eventsToAccounts(events, { now: reference });
  const client = createVeranthClient(); // shadow by default
  const result = client.assessBatchSafe(accounts);
  return { accounts, report, notes, result };
}

// Display-only plain labels; engine field names stay in parentheses.
const MISSING_ZH = {
  cadenceRegularity: '活動節奏規律程度', behaviorEntropy: '行為多樣性',
  contentSimilarity: '內容相似度', goalCoordinationScore: '共同目標協同',
  beneficiaryConcentration: '受益者集中', scopeViolationScore: '越界分數',
  networkClustering: '關係網絡聚集', syncScore: '同步活動',
  dataFreshness: '資料新鮮程度'
};
const MISSING_EN = {
  cadenceRegularity: 'cadence regularity', behaviorEntropy: 'behavior diversity',
  contentSimilarity: 'content similarity',
  goalCoordinationScore: 'goal coordination',
  beneficiaryConcentration: 'beneficiary concentration',
  scopeViolationScore: 'scope violation score',
  networkClustering: 'network clustering', syncScore: 'sync activity',
  dataFreshness: 'data freshness'
};
// Engine notes arrive in English from src/; translate the known ones
// for zh-TW display, fall back to the original text for anything new.
function noteText(locale, note) {
  if (locale !== 'zh-TW') return note;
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
  const locale = localeFromEnv();
  const path = process.argv[2]
    ?? fileURLToPath(new URL('./events.csv', import.meta.url));
  const text = readFileSync(path, 'utf8');
  const events = path.endsWith('.json') ? parseEventsJson(text) : parseEventsCsv(text);
  const { report, notes, result } = runSignalPipeline(events);

  console.log(L(locale,
    `VERANTH signal pipeline example: ${events.length} events → ` +
      `${report.length} accounts (shadow mode: recorded only, nothing enforced)`,
    `VERANTH signal pipeline（訊號管線範例）：${events.length} 筆事件 → ` +
      `${report.length} 個帳號（只建議模式 shadow：只記錄、不執行）`));
  console.log(L(locale,
    'What was measured per account, and what is missing (missing signals are never faked; they only lower confidence):',
    '每個帳號量到什麼、缺什麼（缺的訊號不假造，只降低把握）：'));
  const missingLabels = locale === 'zh-TW' ? MISSING_ZH : MISSING_EN;
  for (const row of report) {
    const missing = row.missingSignals
      .map(m => missingLabels[m] ?? m)
      .join(locale === 'zh-TW' ? '、' : ', ') ||
      L(locale, 'none', '無');
    console.log(L(locale,
      `  ${row.accountId}: ${row.eventCount} events, ` +
        `shared-hash cluster size ${row.sharedHashClusterSize ?? 'not measurable'} (accounts sharing one hashed network id), ` +
        `missing: ${missing}`,
      `  ${row.accountId}：${row.eventCount} 筆事件，` +
        `共用雜湊群集大小 ${row.sharedHashClusterSize ?? '量不到'}（同一個雜湊網路代號的帳號數），` +
        `缺：${missing}`));
  }
  console.log(L(locale,
    'Suggested actions (shadow mode: everyone is effectively allowed; compare with human decisions first):',
    '建議處置（只建議模式：實際一律放行，先跟人工決定比對）：'));
  for (const a of result.assessments) {
    console.log(L(locale,
      `  ${a.accountId}: ${actionLabel(locale, a.recommendedAction)} ` +
        `(trust ${a.trustScore} higher is better, confidence ${a.confidence}, data completeness ${a.dataCompleteness}) — ${reasonText(locale, a.reasons[0])}`,
      `  ${a.accountId}：${actionLabel(locale, a.recommendedAction)}` +
        `（信任 ${a.trustScore} 越高越好、判斷把握 ${a.confidence}、資料完整度 ${a.dataCompleteness}）— ${reasonText(locale, a.reasons[0])}`));
  }
  const sum = result.summary;
  console.log(L(locale,
    `Summary: ${sum.total} accounts → allow ${sum.allow}, extra verification ${sum.challenge}, ` +
      `admin review ${sum.review}, block suggestion ${sum.block}; ${sum.clusterCount} cluster(s).`,
    `摘要：共 ${sum.total} 個帳號 → 放行 ${sum.allow}、先多驗證 ${sum.challenge}、` +
      `管理員親自看 ${sum.review}、阻擋建議 ${sum.block}；群集 ${sum.clusterCount} 個。`));
  console.log(L(locale,
    `Batch review units: ${result.reviewQueue.length}` +
      (result.reviewQueue.length
        ? ` (${result.reviewQueue.map(u => `${u.unitType === 'cluster' ? 'cluster' : 'single account'}: ${u.accountIds.join('+')}`).join('; ')})`
        : ' (no group needs batch review in this export)'),
    `批次審核單位：${result.reviewQueue.length} 個` +
      (result.reviewQueue.length
        ? `（${result.reviewQueue.map(u => `${u.unitType === 'cluster' ? '群集' : '單一帳號'}：${u.accountIds.join('+')}`).join('；')}）`
        : '（這批沒有需要整群審的單位）')));
  for (const note of notes) {
    console.log(L(locale, 'Note:', '說明：'), noteText(locale, note));
  }
  console.log(L(locale,
    '✅ Done. Next: compare these suggestions with admin decisions (recordFeedback / summarizeFeedback) and check false positives before enforcing anything; do not block people directly.',
    '✅ 跑完了。下一步：把這些建議跟管理員的實際決定比對（recordFeedback／summarizeFeedback），確認誤判狀況後再談執行，不要直接封人。'));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) runDemo(main);
