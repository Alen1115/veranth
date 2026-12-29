// Shared language handling for the examples (written by Muse).
// VERANTH_LOCALE env: English by default, zh-TW for Traditional
// Chinese, anything else is a loud error (bot/i18n.js is the one
// locale rule for bot, CLI, mock test, and examples).
//
// explainLocalized passes the locale to the core explain() and
// falls back to rendering the same fields locally if a core build
// ignores it, so a demo never prints one language under the other
// language's heading.
import { localeFromEnv, t } from '../bot/i18n.js';

export { localeFromEnv };
export const L = (locale, en, zh) => t(locale, en, zh);

const ACTION_EN = {
  allow: 'allow', challenge: 'extra verification first (soft, no block)',
  review: 'admin review in person', block: 'block suggestion'
};
const ACTION_ZH = {
  allow: '放行', challenge: '先多驗證（軟性，不封鎖）',
  review: '管理員親自看', block: '阻擋建議'
};
export const actionLabel = (locale, action) =>
  `${(locale === 'zh-TW' ? ACTION_ZH : ACTION_EN)[action] ?? action} (${action})`;

// English reason text by engine code. Numbers are read back from
// the core reason text where it carries the measured value, so the
// English line shows the same number as the Chinese one.
const numIn = text => {
  const m = String(text ?? '').match(/\d+(?:\.\d+)?/);
  return m ? m[0] : null;
};
const REASON_EN = {
  'long-history': r => `Account age ${numIn(r.text) ?? '?'} days, with a long stable history.`,
  'new-account': r => `The account is very new (${numIn(r.text) ?? '?'} days) with little history; new does not mean guilty.`,
  'strong-verification': () => 'High verification level (OAuth).',
  'sparse-benign': () => 'Little data, but no evidence of coordinated action or abuse; leaning allow and keep watching.',
  'sparse-clean-allow': () => 'Little data, but no evidence of coordinated action, abuse, sudden change, or scope violation; allow and keep watching.',
  'low-data': r => `Few usable signals (completeness ${numIn(r.text) ?? '?'}%), so confidence is lower.`,
  'insufficient-data': r => `Far too few usable signals (completeness ${numIn(r.text) ?? '?'}%); cannot judge trust yet — extra verification first, no direct block.`,
  'cadence-regular': r => `Activity rhythm is overly regular (${numIn(r.text) ?? '?'}), unlike natural use.`,
  'low-entropy': () => 'Behavior diversity is low and the pattern is single-track, like following one template.',
  'content-similar': r => `Content is highly similar to other accounts (${numIn(r.text) ?? '?'}).`,
  'template-family': () => 'The name belongs to the same template family.',
  'shared-hash': r => `Shares the same device/network exit as ${numIn(r.text) ?? 'several'} other accounts (compared by hash).`,
  'sync-activity': r => `Synchronized activity with other accounts (sync score ${numIn(r.text) ?? '?'}).`,
  'network-cluster': r => `The relationship network is highly clustered (${numIn(r.text) ?? '?'}), suggesting coordinated action.`,
  'goal-coordination': () => 'This wave looks like it is acting toward the same goal.',
  'cumulative-weak-evidence': () => 'Several weak signals stack up and corroborate each other.',
  'cumulative-evidence-v03': () => 'Several weak signals stack up and corroborate each other.',
  'beneficiary-concentration': () => 'Many accounts flooded in during the same window (who benefits cannot be measured).',
  'cluster-member': () => 'Belongs to a group that joined together (real people may be mixed in).',
  'batch-coordination': () => 'The rate and traits of this batch look coordinated; look at them together first.',
  'ai-assisted-context': () => 'Automation signals are high, but identity is stable with no coordination evidence; may be a real person using AI assistance.',
  'signal-conflict': () => 'Signals conflict; a manual look first is safer.',
  'shared-network-protected': () => 'Looks like a normal shared-network pattern (dorm/company); not farm evidence.',
  'shared-network-resident': () => 'A long-standing account on a shared network; do not extra-verify just for sharing a network.',
  'sparse-large-cluster': () => 'Little data, but part of a large cluster/shared exit; extra-verify first.',
  'joint-coordination-evidence': () => 'Shared goal, long-window sync, and name-template signs together are coordination evidence; extra-verify first.',
  'join-only-evidence-cap': () => 'Warning: only public join-time traits are visible, with no measured harm evidence yet; this caps at admin review.',
  'official-name-unproven': () => 'The name looks official, but authorization is not proven.',
  'no-anomaly': () => 'No obvious anomaly found.',
  'reports-upheld': () => 'Has a record of upheld reports.',
  'behavior-change': () => 'Behavior pattern changed suddenly; rule out a stolen or handed-over account.',
  'takeover-recovery-review': () => 'An established account changed behavior suddenly; use account recovery/re-verification.',
  'scope-violation': () => 'Behavior is outside the authorized/expected scope.',
  'stale-signals': () => 'Signals are delayed or stale, so the judgment is more conservative.',
  'burst-aggregated': () => 'Joins are bursting; merged into the burst summary card.',
  'agent-verified': () => 'AI agent authorization is proven and the action is in scope.',
  'agent-verified-but-abused': () => 'Authorization is proven, but behavior looks out of scope.',
  'agent-out-of-scope': () => 'This action is outside the authorized scope; no authorization protection.',
  'agent-credential-shared': () => 'The same agent credential is shared by several accounts; treated as unproven here.',
  'agent-verification-stale': () => 'Warning: agent authorization verification is past the five-minute freshness limit; protection no longer applies.',
  'agent-scope-mismatch': () => 'The action scope does not match the verified scope; protection no longer applies.',
  'agent-claim-untrusted': () => 'A self-declared claim was not checked by credential verification and is not trusted.',
  'agent-declared-only': () => 'Only claims to be authorized, with no proof; no authorization protection.',
  'agent-expired': () => 'Warning: the AI agent authorization has expired and lost protection.',
  'agent-revoked': () => 'Warning: the AI agent authorization has been revoked and lost protection.',
  'agent-scope-anomaly': () => 'Authorization is proven, but out-of-scope signs are high; extra-verify first.',
  'agent-unverified-action': () => 'Unproven/expired agent authorization acting automatically; extra-verify first, no direct block.',
  'agent-none': () => 'No agent authorization credential presented.',
  'assessment-failed': () => 'Assessment failed; manual review first.'
};


// Chinese reason text by engine code (mirror of REASON_EN; used
// when the core reason text is not in the chosen locale).
const REASON_ZH = {
  'long-history': r => `帳號年齡 ${numIn(r.text) ?? '?'} 天，具長期穩定歷史。`,
  'new-account': r => `帳號很新（${numIn(r.text) ?? '?'} 天），歷史證據有限，但新不等於有罪。`,
  'strong-verification': () => '驗證等級高（OAuth）。',
  'sparse-benign': () => '資料不多，但沒有一起行動或濫用的證據，傾向放行並持續觀察。',
  'sparse-clean-allow': () => '資料不多，但沒有一起行動、濫用、突變或越界證據；放行並持續觀察。',
  'low-data': r => `可用線索不足（完整度 ${numIn(r.text) ?? '?'}%），判斷把握降低。`,
  'insufficient-data': r => `可用線索嚴重不足（完整度 ${numIn(r.text) ?? '?'}%），還不能判定可信；先多驗證，不直接封鎖。`,
  'cadence-regular': r => `活動節奏過度規律（${numIn(r.text) ?? '?'}），不像自然使用。`,
  'low-entropy': () => '行為多樣性低，動作模式單一，像照同一個模板做事。',
  'content-similar': r => `內容與其他帳號高度相似（${numIn(r.text) ?? '?'}）。`,
  'template-family': () => '名字屬於同一種模板。',
  'shared-hash': r => `與 ${numIn(r.text) ?? '多個'} 個帳號共用同一個裝置／網路出口（已用雜湊比對）。`,
  'sync-activity': r => `與其他帳號同步活動（同步分數 ${numIn(r.text) ?? '?'}）。`,
  'network-cluster': r => `關係網絡高度聚集（${numIn(r.text) ?? '?'}），疑似成群行動。`,
  'goal-coordination': () => '這波人像朝同一個目標一起行動。',
  'cumulative-weak-evidence': () => '好幾個弱訊號疊在一起互相印證。',
  'cumulative-evidence-v03': () => '好幾個弱訊號疊在一起互相印證。',
  'beneficiary-concentration': () => '多個帳號集中在同一個時間窗口湧入（誰受益量不到）。',
  'cluster-member': () => '屬於一群一起加入的帳號（群裡可能混著真人）。',
  'batch-coordination': () => '同批加入的速率與特徵像一起行動，先一起看。',
  'ai-assisted-context': () => '自動化訊號偏高，但身分穩定、沒有協同證據，可能是真人用 AI 輔助。',
  'signal-conflict': () => '訊號互相矛盾，先人工看比較安全。',
  'shared-network-protected': () => '像共用網路的正常型態（宿舍／公司），不當成農場證據。',
  'shared-network-resident': () => '共用網路上的長期帳號，不要只因共用網路就多驗證。',
  'sparse-large-cluster': () => '資料不多，但屬於大群集／共用出口，先多驗證。',
  'joint-coordination-evidence': () => '共同目標、長時間同步與名字模板同時出現，是協同證據；先多驗證。',
  'join-only-evidence-cap': () => '警告：只能看到加入時的公開特徵，尚無危害證據；最高到管理員審核。',
  'official-name-unproven': () => '名字像官方，但授權沒有被證明。',
  'no-anomaly': () => '沒發現明顯異常。',
  'reports-upheld': () => '有被核實的檢舉紀錄。',
  'behavior-change': () => '行為模式突然改變，先排除被盜或換人。',
  'takeover-recovery-review': () => '老帳號行為突然改變，走帳號復原／重新驗證。',
  'scope-violation': () => '行為超出授權／預期範圍。',
  'stale-signals': () => '訊號延遲或過時，判斷更保守。',
  'burst-aggregated': () => '加入爆量，合併進爆量摘要卡。',
  'agent-verified': () => 'AI 代理授權已證明，動作在授權範圍內。',
  'agent-verified-but-abused': () => '授權已證明，但行為看似越界。',
  'agent-out-of-scope': () => '此動作超出授權範圍，不享有授權保護。',
  'agent-credential-shared': () => '同一份代理憑證被多個帳號共用，這個帳號視為未證明。',
  'agent-verification-stale': () => '警告：AI 代理授權驗證已超過 5 分鐘新鮮度上限，保護失效。',
  'agent-scope-mismatch': () => '動作範圍與驗證時綁定的範圍不符，保護失效。',
  'agent-claim-untrusted': () => '自稱的宣稱未經憑證驗證，不採信。',
  'agent-declared-only': () => '僅宣稱經授權、未提出證明，不享有授權保護。',
  'agent-expired': () => '警告：AI 代理授權已過期，失去授權保護。',
  'agent-revoked': () => '警告：AI 代理授權已被撤銷，失去授權保護。',
  'agent-scope-anomaly': () => '授權已證明，但越界跡象偏高，先多驗證。',
  'agent-unverified-action': () => 'AI 代理授權未證明／已失效卻在自動做事，先多驗證，不直接阻擋。',
  'agent-none': () => '沒有提出代理授權憑證。',
  'assessment-failed': () => '評估失敗，先人工看。'
};

/** One reason in the chosen locale. Chinese keeps the core text
 *  byte for byte; English uses the code map above. */
export function reasonText(locale, reason) {
  if (locale === 'zh-TW') {
    if (typeof reason?.textZh === 'string' && reason.textZh) return reason.textZh;
    const make = REASON_ZH[reason?.code];
    if (make) return make(reason);
    return /[\u3400-\u9fff]/.test(reason?.text ?? '')
      ? reason.text
      : `已記錄訊號（${reason?.code ?? 'unknown'}），請看上面的分數。`;
  }
  if (typeof reason?.textEn === 'string' && reason.textEn) return reason.textEn;
  const make = REASON_EN[reason?.code];
  if (make) return make(reason);
  return /[\u3400-\u9fff]/.test(reason?.text ?? '')
    ? `Signal recorded (${reason?.code ?? 'unknown'}); see the scores above.`
    : (reason?.text ?? `Signal recorded (${reason?.code ?? 'unknown'}).`);
}

/** explain() lines in the chosen locale. The core explain takes
 *  a locale option; if a core build ignores it (wrong-language
 *  first line), render the same fields locally instead of mixing
 *  languages under one heading. */
export function explainLocalized(locale, assessment, explain) {
  try {
    const lines = explain(assessment, { locale });
    // Judge by the reason lines, not the heading: a core build may
    // localize headings while reason text stays in one language.
    const reasonLines = (lines ?? []).filter(l => /^\[[^\]]+\]/.test(l));
    const probe = reasonLines.length
      ? reasonLines.map(l => l.replace(/^\[[^\]]+\]\s*/, '')).join('\n')
      : (lines?.[0] ?? '');
    const looksZh = /[\u3400-\u9fff]/.test(probe);
    if (Array.isArray(lines) && lines.length &&
        (locale === 'zh-TW') === looksZh) return lines;
  } catch { /* fall through to local rendering */ }
  const zh = locale === 'zh-TW';
  const lines = [];
  lines.push(zh
    ? `建議結果：${actionLabel(locale, assessment.recommendedAction)}` +
      (assessment.shadow ? '（只建議模式：只記錄，不執行）' : '')
    : `Suggested result: ${actionLabel(locale, assessment.recommendedAction)}` +
      (assessment.shadow ? ' (shadow mode: recorded only, nothing enforced)' : ''));
  const parts = [];
  const part = (label, v) => {
    if (typeof v === 'number' && Number.isFinite(v)) parts.push(`${label} ${v}`);
  };
  part(zh ? '信任' : 'trust', assessment.trustScore);
  part(zh ? '像機器人程度（越高越危險）' : 'bot-like (higher is riskier)',
    assessment.automationRisk);
  part(zh ? '一起行動風險（越高越危險）' : 'coordination risk (higher is riskier)',
    assessment.coordinationRisk);
  part(zh ? '身分可信程度' : 'identity assurance', assessment.identityAssurance);
  part(zh ? '判斷把握' : 'confidence', assessment.confidence);
  if (parts.length) lines.push(parts.join(zh ? '｜' : ' | '));
  for (const reason of (assessment.reasons ?? []).slice(0, 50)) {
    if (!reason || typeof reason !== 'object') continue;
    const mark = zh
      ? (reason.direction === 'risk' ? '風險'
        : reason.direction === 'trust' ? '信任' : '中性')
      : (reason.direction === 'risk' ? 'risk'
        : reason.direction === 'trust' ? 'trust' : 'neutral');
    lines.push(`[${mark}] ${reasonText(locale, reason)} (${reason.code ?? 'unknown'})`);
  }
  return lines;
}

/** Run a demo main with locale errors as one plain line + exit 1,
 *  not a stack trace. */
export function runDemo(demo) {
  try {
    demo();
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exitCode = 1;
  }
}
