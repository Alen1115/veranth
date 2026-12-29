// VERANTH Discord-join example — mock adapter, local only
// (written by Muse).
// No discord.js dependency, no bot token, no network. The handler shape
// mirrors a guildMemberAdd event so it can be wired to a real client later.
// Run: node examples/discord-join/index.js
//
// Note on batch vs single (AUDIT L6): onGuildMemberAdd sees one join at
// a time, so it cannot see coordination across accounts. The raid demo
// below uses assessBatch, which can. A real deployment should do both:
// single-join handling for immediate friction, plus periodic batch
// re-assessment of recent joins for cluster detection.
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createVeranthClient, explain } from '../../src/index.js';
import {
  localeFromEnv, L, actionLabel, explainLocalized, runDemo
} from '../locale.js';

// Join handling grants access, so failures go to the mod queue
// (failMode 'closed'), never straight to a member role (AUDIT M16).
const client = createVeranthClient({
  policy: 'balanced',
  mode: process.env.VERANTH_MODE === 'enforce' ? 'enforce' : 'shadow',
  failMode: 'closed'
});

// Member ids/usernames are attacker-controlled: strip control
// characters (incl. newlines) and cap length before they reach logs,
// so a crafted name cannot forge log lines.
export function sanitizeForLog(value, maxLength = 128) {
  return String(value ?? '').slice(0, maxLength).replace(/[\u0000-\u001f\u007f]/g, ' ');
}

// Mock guild actions. In shadow mode nothing is enforced; in enforce mode
// these are where roles / timeouts / mod-queue posts would happen.
// Display-only plain labels; engine codes stay in parentheses so
// developers can still match output to API fields.
const guild = {
  log: [],
  grantRole(memberId, role) {
    this.log.push(L(localeFromEnv(),
      `[mock action] grant role ${role} to ${sanitizeForLog(memberId)}`,
      `[假動作] 給 ${sanitizeForLog(memberId)} 身分組 ${role}`));
  },
  holdForVerification(memberId) {
    this.log.push(L(localeFromEnv(),
      `[mock action] ${sanitizeForLog(memberId)}: extra verification before full permissions`,
      `[假動作] ${sanitizeForLog(memberId)} 先多驗證再給完整權限`));
  },
  queueForMods(memberId, priority) {
    this.log.push(L(localeFromEnv(),
      `[mock action] ${sanitizeForLog(memberId)} queued for admin review (priority ${priority}, higher first)`,
      `[假動作] ${sanitizeForLog(memberId)} 進管理員審核佇列（優先序 ${priority}，越高越先看）`));
  },
  timeout(memberId) {
    this.log.push(L(localeFromEnv(),
      `[mock action] ${sanitizeForLog(memberId)} temporarily restricted (appeal link sent; mistakes can be reversed)`,
      `[假動作] ${sanitizeForLog(memberId)} 暫時限制（同時寄申訴連結，誤判可申訴改判）`));
  }
};

function memberToAccount(member) {
  return {
    id: member.id,
    displayName: member.username,
    platform: 'discord',
    declaredType: member.bot ? 'agent' : 'human',
    agent: member.agent ?? null,
    hashGroup: member.hashedNetworkId ?? null,
    contentGroup: member.templateId ? `template:${member.templateId}` : null,
    syncGroup: member.joinWindow ?? null,
    goalGroup: member.campaignId ?? null,
    longWindowGroup: member.campaignId ? `campaign:${member.campaignId}` : null,
    signals: member.signals
  };
}

/** guildMemberAdd-like handler. Returns the assessment. */
export function onGuildMemberAdd(member, veranth = client, actions = guild) {
  const assessment = veranth.assessAccountSafe(memberToAccount(member));
  if (assessment.shadow) {
    const locale = localeFromEnv();
    actions.log.push(L(locale,
      `[shadow: suggestion only] ${sanitizeForLog(member.id)}: suggested ${actionLabel(locale, assessment.recommendedAction)}; nothing was actually done`,
      `[只建議不執行 shadow] ${sanitizeForLog(member.id)}：建議${actionLabel(locale, assessment.recommendedAction)}，實際上什麼都沒做`));
    return assessment;
  }
  // Assessment failure (bad input/internal) never grants a role.
  if (assessment.error || assessment.effectiveAction === 'review') {
    actions.queueForMods(member.id, assessment.reviewPriority);
  } else if (assessment.effectiveAction === 'allow') actions.grantRole(member.id, 'member');
  else if (assessment.effectiveAction === 'challenge') actions.holdForVerification(member.id);
  else actions.timeout(member.id);
  return assessment;
}

const realSignals = {
  accountAgeDays: 1400, activeDays: 500, cadenceRegularity: 0.2, contentSimilarity: 0.1,
  sharedHashClusterSize: 1, networkClustering: 0.15, verificationLevel: 'oauth',
  behaviorEntropy: 0.88, syncScore: 0.05, reportsUpheld: 0,
  dataCompleteness: 0.9, dataFreshness: 0.95
};
const farmSignals = {
  accountAgeDays: 2, activeDays: 2, cadenceRegularity: 0.88, contentSimilarity: 0.9,
  sharedHashClusterSize: 18, networkClustering: 0.85, verificationLevel: 'none',
  behaviorEntropy: 0.16, syncScore: 0.92, reportsUpheld: 0,
  dataCompleteness: 0.9, dataFreshness: 0.95, goalCoordinationScore: 0.88,
  longWindowCoordination: 0.86, beneficiaryConcentration: 0.85,
  templateFamilyScore: 0.88, lifecycleSyncScore: 0.9
};

function demo() {
  const locale = localeFromEnv();
  console.log(L(locale,
    'VERANTH Discord-join example (mock data; shadow mode = suggestion only, the default)\n',
    'VERANTH Discord 加入範例（mock＝假資料示範；shadow mode＝只建議、不執行，預設就是這樣）\n'));

  const normal = onGuildMemberAdd({ id: 'member-normal', username: 'normal-user', signals: realSignals });
  console.log(L(locale, '--- Normal member joins ---', '--- 正常成員加入 ---'));
  // explain lines go to server-side logs / admin UI via textContent,
  // never innerHTML.
  for (const line of explainLocalized(locale, normal, explain)) {
    console.log('  ' + line);
  }

  console.log(L(locale,
    '\n--- Raid batch (12 coordinated accounts + 2 shared-network humans) ---',
    '\n--- Raid 批次（12 個協同帳號 + 2 名共用網路真人）---'));
  console.log(L(locale,
    '(only the batch sees the cluster; one-by-one join handling cannot see coordination — real deployments do both)',
    '（批次才看得到群集；逐一加入處理看不到協同，實務上兩者都要做）'));
  const raid = Array.from({ length: 12 }, (_, i) => ({
    id: `raid-${i + 1}`, username: `raid-user-${i + 1}`,
    hashedNetworkId: 'h_raid-exit', templateId: 'promo-a',
    joinWindow: 'window:raid-1', campaignId: 'giveaway-x', signals: farmSignals
  }));
  const dormReal = [1, 2].map(i => ({
    id: `dorm-real-${i}`, username: `dorm-user-${i}`,
    hashedNetworkId: 'h_raid-exit', // same exit node as the raid — must not condemn them
    signals: { ...realSignals, sharedHashClusterSize: 14 }
  }));
  const batch = client.assessBatch([...raid, ...dormReal].map(memberToAccount));
  const sum = batch.summary;
  console.log(L(locale,
    `Batch summary: ${sum.total} accounts → allow ${sum.allow}, extra verification ${sum.challenge}, ` +
      `admin review ${sum.review}, block suggestion ${sum.block}; ${sum.clusterCount} cluster(s), ` +
      `admins review ${sum.batchReviewUnits} unit(s) (not ${sum.total} people one by one)`,
    `批次摘要：共 ${sum.total} 個帳號 → 放行 ${sum.allow}、先多驗證 ${sum.challenge}、` +
      `管理員親自看 ${sum.review}、阻擋建議 ${sum.block}；群集 ${sum.clusterCount} 個，` +
      `管理員只要看 ${sum.batchReviewUnits} 個單位（不用逐個看 ${sum.total} 人）`));
  // Cluster evidence labels come from the core; translate the known
  // ones for display, keep unknown labels as-is.
  const EVIDENCE = {
    '內容相似': 'content similarity', '共同目標/任務窗口': 'shared goal/task window',
    '共用裝置/IP 雜湊': 'shared device/IP hash', '同步活動': 'synchronized activity',
    '長時間一起行動': 'long-window coordination', '名字同模板': 'same name template',
    '加入節奏規律': 'regular join cadence'
  };
  const EVIDENCE_ZH = Object.fromEntries(
    Object.entries(EVIDENCE).map(([zh, en]) => [en, zh]));
  EVIDENCE_ZH['long-window coordinated activity'] = '長時間一起行動';
  EVIDENCE_ZH['similar content'] = '內容相似';
  const evidenceLabel = e => sanitizeForLog(locale === 'zh-TW'
    ? (EVIDENCE_ZH[e] ?? e)
    : (EVIDENCE[e] ?? e));
  for (const cluster of batch.clusters) {
    const c = cluster.actionCounts;
    console.log(L(locale,
      `Cluster ${sanitizeForLog(cluster.id)}: ${cluster.size} accounts, cluster risk ${cluster.clusterRisk} (0-100, higher is riskier), ` +
        `evidence: ${cluster.evidence.map(evidenceLabel).join(', ')}; ` +
        `in-cluster actions: allow ${c.allow}, extra verification ${c.challenge}, admin review ${c.review}, block suggestion ${c.block} (per account, no group punishment)`,
      `群集 ${sanitizeForLog(cluster.id)}：${cluster.size} 人，群集風險 ${cluster.clusterRisk}（0–100，越高越危險）` +
        `，證據：${cluster.evidence.map(evidenceLabel).join('、')}` +
        `；群內處置：放行 ${c.allow}、先多驗證 ${c.challenge}、管理員親自看 ${c.review}、阻擋建議 ${c.block}（逐帳號算，不整群連坐）`));
  }
  console.log(L(locale,
    'Batch review queue (admins review units, not accounts):',
    '批次審核佇列（管理員看單位，不逐帳號看）：'));
  for (const unit of batch.reviewQueue) {
    console.log(L(locale,
      `  ${unit.unitType === 'cluster' ? 'cluster unit' : 'single account'} ${sanitizeForLog(unit.clusterId ?? unit.accountIds[0])}` +
        ` (${unit.accountIds.length} accounts, review priority ${unit.reviewPriority}, higher first)`,
      `  ${unit.unitType === 'cluster' ? '群集單位' : '單一帳號'} ${sanitizeForLog(unit.clusterId ?? unit.accountIds[0])}` +
        `（${unit.accountIds.length} 人，審核優先序 ${unit.reviewPriority}，越高越先看）`));
  }
  const dorm = batch.assessments.filter(a => a.accountId.startsWith('dorm-real'));
  console.log(L(locale,
    'Shared-network humans (not punished by association): ' +
      dorm.map(a => `${sanitizeForLog(a.accountId)}=${actionLabel(locale, a.recommendedAction)}`).join(', '),
    '共用網路真人處置（不連坐）：' +
      dorm.map(a => `${sanitizeForLog(a.accountId)}＝${actionLabel(locale, a.recommendedAction)}`).join('、')));

  console.log(L(locale,
    '\n--- Mock server action log (nothing was actually enforced) ---',
    '\n--- 假伺服器動作紀錄（mock，真的什麼都沒執行）---'));
  for (const line of guild.log) console.log('  ' + line);
  console.log(L(locale,
    '\n✅ Done: normal member allowed, raid cluster caught, shared-network humans not punished by association.',
    '\n✅ 跑完了：正常成員放行、raid 群集被抓出來、共用網路真人沒被連坐。'));
  console.log(L(locale,
    'Next: stay in shadow mode first and compare suggestions with admin decisions for a while before enforcing anything.',
    '下一步：先維持只建議模式，把建議跟管理員的實際決定比對一陣子，再談要不要執行。'));
  console.log(L(locale,
    '(developers: VERANTH_MODE=enforce node examples/discord-join/index.js shows mock enforce actions, still mock data)',
    '（開發者想看執行模式的假動作：VERANTH_MODE=enforce node examples/discord-join/index.js，仍是假資料）'));
}

// Windows-safe main check (drive letters/backslashes/spaces).
const isMain = process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) runDemo(demo);
