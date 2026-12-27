// VERANTH Discord bot — admin suggestion card (embed) builder.
// Shadow only: the card is advice for a human admin. It contains no
// buttons and triggers no action. Wording is plain-language zh-TW:
// every engine reason code is translated, cohort context is shown with
// real numbers, and what we cannot measure is stated, not hidden.
//
// Names on the card are attacker-controlled (anyone can join with a
// crafted display name), so sanitize() must neutralize mentions,
// markdown links, bare URLs, and bidi/zero-width spoofing — on top of
// allowed_mentions: { parse: [] }, which stops pings but not links.

export const ACTION_ZH = {
  allow: '✅ 建議放行',
  challenge: '🟡 建議先多驗證（不封鎖）',
  review: '🟠 建議管理員親自看一下',
  block: '🔴 阻擋建議（證據很強，仍由你決定）'
};
const ACTION_COLOR = { allow: 0x2ecc71, challenge: 0xf1c40f, review: 0xe67e22, block: 0xe74c3c };

// What the admin should actually do next, per suggestion. Every path
// keeps the person un-labelled in public and keeps an appeal route
// open: a card is a risk suggestion, not a verdict, and a cluster can
// contain real people who must not be punished by association.
const NEXT_STEP_ZH = {
  allow: '不用做事，正常歡迎他就好。不要因為這張卡標記他；之後行為真的異常，再回頭看。',
  challenge: '先不要封鎖。可以延遲給權限（例如暫不能貼連結／私訊陌生人）或多觀察幾天，並設期限自動解除。' +
    '若你真的限制了他，要告訴他限制什麼、多久、怎麼申訴。',
  review: '請你親自看上面的「這波加入」和理由再決定。群裡可能混著真人，逐個看、不要整群連坐；' +
    '決定前不要公開說他是假帳號。若你處置了他，記下理由並給他申訴的方法。',
  block: '證據很強，但這仍只是建議。先核對：是不是社群活動、共用網路（宿舍／公司）或老朋友一起來？' +
    '若你決定阻擋，記下理由類別並給他申訴的方法，誤判時可以改判；不要整群連坐。'
};
const NEXT_STEP_UNKNOWN = '資料不足、無法判斷。先人工看一下，不要憑這張卡處置他。';

/** Code-point-safe slice: never leaves a lone surrogate for Discord to reject. */
function sliceCodePoints(text, max) {
  const bounded = text.slice(0, max * 2 + 2);
  const points = [...bounded];
  return points.length > max ? points.slice(0, max).join('') : bounded;
}

const WARNING_LINE_RE = /注意|警告|過期|協同警示|降級|expired|warning/i;
/** Truncate joined lines to max code points WITHOUT dropping warning
 *  lines: warnings are kept whole (in order) and ordinary lines are
 *  cut first. A card whose warning was truncated away is a card that
 *  lies by omission. */
export function truncatePreservingWarnings(lines, max = 1000) {
  const clean = (Array.isArray(lines) ? lines : []).filter(Boolean);
  const joined = clean.join('\n');
  if ([...joined].length <= max) return joined;
  const warnings = clean.filter(l => WARNING_LINE_RE.test(l));
  const warningText = warnings.join('\n');
  if ([...warningText].length >= max) {
    return sliceCodePoints(warningText, max);
  }
  const rest = clean.filter(l => !WARNING_LINE_RE.test(l));
  const budget = max - [...warningText].length - (warningText ? 1 : 0);
  const head = sliceCodePoints(rest.join('\n'), Math.max(0, budget - 1));
  return [head ? `${head}…` : '', warningText].filter(Boolean).join('\n');
}

export function sanitize(value, max = 100) {
  const limit = Number.isFinite(max) ? Math.min(1000, Math.max(0, Math.floor(max))) : 100;
  const raw = typeof value === 'string' ? value
    : (typeof value === 'number' || typeof value === 'bigint' ? String(value) : '');
  return sliceCodePoints(raw, limit)
    // control chars, line separators, bidi overrides, zero-width spoofing
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g, ' ')
    .replace(/<(?=[@#])/g, '<\u200b') // break <@id> / <#id> mention syntax entirely
    .replace(/@/g, '@\u200b') // never ping anyone from a crafted name
    .replace(/(https?)(:)/gi, '$1\u200b$2') // bare URLs must not become links
    .replace(/\b(www)(\.)/gi, '$1\u200b$2')
    // Invite-link residue: Discord linkifies bare discord.gg/<code>
    // (and friends) even without a scheme, and a crafted name like
    // "discord . gg / code" must not survive as a usable invite.
    .replace(/(discord(?:app)?|dsc|invite)(\s*\.\s*)(gg|com|me)\b/gi,
      '$1\u200b$2$3')
    .replace(/(discord\.com)(\s*\/\s*)(invite)\b/gi, '$1\u200b$2$3')
    .replace(/([\\`*_~|[\]()<>])/g, '\\$1'); // escape markdown incl. [link](url) and <@id>
}

const clampNum = (value, min, max, fallback = null) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const pct = share => {
  const n = clampNum(share, 0, 1);
  return n == null ? null : `${Math.round(n * 100)}%`;
};
const count = value => clampNum(value, 0, 100000, null);

// Engine reason code -> plain words. Numbers come from _meta where we
// have the real measured value; otherwise we say it qualitatively
// instead of dressing a proxy score up as a fact.
function plainReason(reason, meta) {
  const cohort = meta.cohort ?? {};
  switch (reason?.code) {
    case 'cadence-regular': return '加入的時間太密集又太整齊，不像真人陸續加入';
    case 'low-entropy': return '個人檔案很空（沒頭像、沒顯示名稱之類），看起來像剛批量建的帳號';
    case 'content-similar': return '名字跟這波其他加入者太像，像同一個模板生的';
    case 'template-family': return '名字屬於同一種模板（例如 freegift 後面接數字）';
    case 'sync-activity': return `跟其他人幾乎同時加入（10 分鐘內共 ${count(meta.joins10m ?? meta.burst) ?? '?'} 人）`;
    case 'network-cluster': return '這波加入的人高度聚集，像約好一起來的';
    case 'goal-coordination': return '這波人像朝同一個目標一起行動（同時湧入這個伺服器）';
    case 'cumulative-weak-evidence':
    case 'cumulative-evidence-v03': return '好幾個弱訊號疊在一起互相印證（新帳號、同模板、同時加入…）';
    case 'beneficiary-concentration':
      // Honest: we do NOT measure who profits. The engine derives this
      // from the shared join target/window, so say exactly that.
      return '多個帳號集中在同一個時間窗口湧入本伺服器（誰受益我們量不到，這是從「同時湧入」推的）';
    case 'cluster-member': return '屬於一群一起加入的帳號（群裡可能混著真人，不要全員連坐）';
    case 'new-account': return `帳號很新（${count(meta.accountAgeDays) ?? '?'} 天），歷史很少；新不等於有罪`;
    case 'long-history': return `帳號年齡 ${count(meta.accountAgeDays) ?? '?'} 天，有長期歷史`;
    case 'strong-verification': return '有 Discord 帳號本身（這不代表身分已驗證）';
    case 'low-data':
    case 'insufficient-data': return '只能看到加入時的公開資料，把握有限，所以不直接下重手建議';
    case 'signal-conflict': return '訊號互相矛盾（例如老帳號卻跟可疑的一群一起加入），先人工看比較安全';
    case 'shared-network-protected':
    case 'shared-network-autoclear': return '像共用網路的正常型態（宿舍／公司），不當成農場證據';
    case 'sparse-benign': return '資料不多，但沒有一起行動或濫用的證據，傾向放行並持續觀察';
    case 'ai-assisted-context': return '自動化訊號偏高，但身分穩定、沒有協同證據，可能是真人用 AI 輔助';
    case 'no-anomaly': return '沒發現明顯異常';
    default: return sanitize(reason?.text ?? '', 160) || null;
  }
}

function cohortContext(meta) {
  const cohort = (meta.cohort && typeof meta.cohort === 'object') ? meta.cohort : {};
  const joins10m = count(meta.joins10m ?? meta.burst) ?? 1;
  const lines = [
    `1 分鐘 ${count(meta.joins1m) ?? 1} 人 · 10 分鐘 ${joins10m} 人 · 30 分鐘 ${count(meta.joins30m) ?? 1} 人`
  ];
  if (joins10m >= 3) {
    const parts = [];
    if (pct(cohort.new7dShare)) parts.push(`7 天內新帳號 ${pct(cohort.new7dShare)}`);
    if (pct(cohort.new1dShare)) parts.push(`1 天內新帳號 ${pct(cohort.new1dShare)}`);
    if (pct(cohort.noAvatarShare)) parts.push(`沒頭像 ${pct(cohort.noAvatarShare)}`);
    if (pct(cohort.templateShare)) parts.push(`名字同模板 ${pct(cohort.templateShare)}`);
    if (pct(cohort.sameDayCreatedShare)) parts.push(`同一天建帳號 ${pct(cohort.sameDayCreatedShare)}`);
    const pending = clampNum(cohort.pendingShare, 0, 1);
    if (pending != null && pending > 0) {
      parts.push(`還沒完成入群篩選 ${pct(pending)}`);
    }
    if (parts.length) lines.push(`這波 10 分鐘加入者：${parts.join('、')}`);
  }
  return lines.join('\n');
}

const asObject = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

const PASS_REC_ZH = {
  allow: '放行', restrict: '先限制', review: '管理員審核', block: '阻擋'
};

/**
 * Honest wording for the Pass section. There are no buttons on this
 * card and the bot never renames anyone or changes roles, so any
 * core formatter line that implies clickable buttons is rewritten
 * as plain text an admin acts on manually in Discord. Idempotent:
 * pass-registry.js applies it when composing card text, and
 * passField applies it again defensively.
 */
export function honestPassCardText(text, locale = 'zh-TW') {
  const en = locale === 'en';
  return String(text ?? '').split('\n').map(line => {
    if (/^\s*(按鈕|Buttons)\s*[:：]/.test(line)) {
      return en
        ? 'Suggested action (text only; an admin acts manually in Discord, the bot does nothing)'
        : '建議動作（文字，管理員在 Discord 自行操作，bot 不會執行）';
    }
    return line;
  }).join('\n');
}

// VERANTH Pass section (only when a pass registry is configured and the
// joining account has a registered pass; otherwise the card is exactly
// what it was before Pass). Text comes from src/pass.js plain-language
// formatters; every line is sanitized because pass display names are
// owner-controlled text landing in an admin channel.
function passField(passResult) {
  if (!passResult || typeof passResult !== 'object') return null;
  const lines = honestPassCardText(passResult.cardTextZh ?? '', 'zh-TW')
    .split('\n').map(line => sanitize(line, 300)).filter(Boolean);
  if (passResult.memberLabelZh) {
    // A suggestion for the admin to apply by hand — the bot does not
    // rename members or change roles, and the label must not read
    // as if it were already shown to members.
    lines.push('建議標籤（管理員自行套用，bot 不會改暱稱/身分組）：' +
      sanitize(passResult.memberLabelZh, 200));
  }
  if (passResult.retroactiveAlert) {
    lines.push('注意：同主人的帶證帳號一起加入已達警示門檻，bot 已另外貼一張協同警示卡，' +
      '列出先前加入、可能已被放行的帳號，請回頭一起看。');
  }
  if (passResult.degraded) {
    lines.push('注意：Pass 登記檔目前讀不到或內容有問題，判斷已降級為管理員審核；' +
      '請修好登記檔再確認，不要只憑這張卡放行。');
  } else if (passResult.reloadError) {
    lines.push('注意：登記檔剛剛重新讀取失敗，上面的判斷可能用到舊資料，請修好登記檔再確認。');
  }
  const rec = PASS_REC_ZH[passResult.recommendation] ?? '管理員審核';
  return {
    name: `VERANTH Pass 通行證（建議：${rec}；證證明授權，不證明行為）`,
    value: truncatePreservingWarnings(lines, 1000) ||
      '通行證狀態不明，先讓管理員看過，不要直接放行。'
  };
}

export function buildCard(member, account, assessment, nowMs = Date.now(), passResult = null) {
  const user = asObject(asObject(member).user);
  const safeAccount = asObject(account);
  const safeAssessment = asObject(assessment);
  const meta = asObject(safeAccount._meta);
  const seen = new Set();
  const reasonLines = [];
  // Cap the scan: a malformed assessment with a million reasons must
  // not stall the join handler. Six lines are all the card ever shows.
  const reasonsIn = Array.isArray(safeAssessment.reasons)
    ? safeAssessment.reasons.slice(0, 50) : [];
  for (const reason of reasonsIn) {
    const line = plainReason(asObject(reason), meta);
    if (line && !seen.has(line)) { seen.add(line); reasonLines.push(`• ${line}`); }
    if (reasonLines.length >= 6) break;
  }
  if (meta.isBot) reasonLines.push('• 這是 bot 帳號（Discord 標記）；bot 標記不等於經過授權');
  if (meta.pending === true) reasonLines.push('• 還沒完成伺服器的入群篩選（pending）');
  const reasons = truncatePreservingWarnings(reasonLines.slice(0, 8), 1000)
    || '• 沒有足夠的理由資料：先人工看，不要只憑分數處置他。';
  // hasOwn: '__proto__' / 'constructor' are not actions.
  const actionKey = typeof safeAssessment.recommendedAction === 'string'
    && Object.hasOwn(ACTION_ZH, safeAssessment.recommendedAction)
    ? safeAssessment.recommendedAction : null;
  const action = actionKey ? ACTION_ZH[actionKey] : '⚪ 無法判斷，請人工看';
  const num = v => {
    const n = clampNum(v, 0, 100);
    return n == null ? '？' : String(Math.round(n));
  };
  const ageDays = clampNum(meta.accountAgeDays, 0, 36500);
  // A drifting clock must not crash the card: fall back to real now.
  const when = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15 ? nowMs : Date.now();
  let timestamp;
  try { timestamp = new Date(when).toISOString(); } catch { timestamp = new Date().toISOString(); }
  return {
    embeds: [{
      title: sliceCodePoints(`VERANTH 建議：${action}`, 256),
      description:
        `新成員 **${sanitize(safeAccount.displayName)}**（\`${sanitize(user.username)}\`）剛加入。\n` +
        `這是只建議模式（shadow only）：bot 不會踢人、不會封鎖、不會改身分組，最後由管理員決定。` +
        `分數是風險建議，不是「他是假帳號」的宣判。`,
      color: actionKey ? ACTION_COLOR[actionKey] : 0x95a5a6,
      fields: [
        { name: '信任分數（0–100，越高越好）', value: num(safeAssessment.trustScore), inline: true },
        { name: '像機器人程度（0–100，越高越危險）', value: num(safeAssessment.automationRisk), inline: true },
        { name: '一起行動風險（0–100，越高越危險）', value: num(safeAssessment.coordinationRisk), inline: true },
        { name: '判斷把握（越高越有把握；資料有限，上限不高）', value: num(safeAssessment.confidence), inline: true },
        { name: '帳號年齡', value: `${ageDays == null ? '?' : Math.round(ageDays)} 天`, inline: true },
        { name: '頭像／顯示名稱', value: `${meta.hasAvatar ? '有頭像' : '沒頭像'}／${meta.hasGlobalName ? '有' : '沒'}顯示名稱`, inline: true },
        { name: '這波加入', value: sliceCodePoints(cohortContext(meta), 1000) },
        { name: '理由（白話）', value: reasons },
        ...(passField(passResult ?? safeAssessment.pass)
          ? [passField(passResult ?? safeAssessment.pass)] : []),
        {
          name: '管理員下一步（含申訴提醒）',
          value: actionKey ? NEXT_STEP_ZH[actionKey] : NEXT_STEP_UNKNOWN
        },
        {
          name: '誠實限制',
          value: '只用加入時的公開資料（帳號年齡、加入節奏、名字、頭像等）。' +
            '看不到訊息內容、IP／裝置，也量不到誰受益——量不到的就不假裝，所以把握有上限。' +
            '合成校準不代表真實準確率。'
        }
      ],
      footer: { text: 'VERANTH 私人測試 · 只建議不執行 · 資料只用公開加入訊號' },
      timestamp
    }],
    allowed_mentions: { parse: [] }
  };
}

/**
 * Extra admin alert when same-owner pass joins cross the coordination
 * threshold (>=3 within ten minutes): the earlier joins may already
 * have been allowed one by one before the pattern was visible, so
 * name them (plain ids, no pings) for a retroactive look. Text only,
 * like every card: the bot takes no action itself.
 * alert: { coordinatedCount, earlierAgentIds, currentAgentId }
 */
export function buildPassCoordinationAlertCard(alert, nowMs = Date.now()) {
  const safe = asObject(alert);
  const earlier = (Array.isArray(safe.earlierAgentIds)
    ? safe.earlierAgentIds : []).slice(0, 50)
    .map(id => sanitize(String(id), 32)).filter(Boolean);
  const current = sanitize(String(safe.currentAgentId ?? ''), 32);
  const total = count(safe.coordinatedCount) ?? (earlier.length + 1);
  const when = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15 ? nowMs : Date.now();
  let timestamp;
  try { timestamp = new Date(when).toISOString(); } catch { timestamp = new Date().toISOString(); }
  return {
    embeds: [{
      title: 'VERANTH Pass 協同警示：同主人的帶證帳號一起加入',
      description:
        `十分鐘內已有 ${total} 個同主人的帶證帳號加入。每一張證可能都是真的，` +
        '有問題的是這個一起行動的模式。先前加入的帳號可能已逐一被放行，' +
        '請管理員回頭把這幾隻一起看、先限制，等確認後再決定。' +
        '這是只建議模式：bot 不會踢人、不會封鎖、不會改身分組。',
      color: 0xe67e22,
      fields: [
        {
          name: '先前加入（可能已被放行，請回頭看）',
          value: sliceCodePoints(
            earlier.length ? earlier.map(id => `使用者 ID ${id}`).join('\n')
              : '（沒有紀錄到先前帳號）', 1000)
        },
        ...(current ? [{
          name: '這次觸發警示的帳號',
          value: `使用者 ID ${current}`
        }] : []),
        {
          name: '建議動作（文字，管理員在 Discord 自行操作）',
          value: '把上面幾隻一起先限制並逐一確認；群裡可能混著正常帳號，不要整群連坐，' +
            '處置時記下理由並給申訴方法。'
        }
      ],
      footer: { text: 'VERANTH 私人測試 · 只建議不執行 · Pass 協同警示' },
      timestamp
    }],
    allowed_mentions: { parse: [] }
  };
}

/**
 * Burst summary card: when joins arrive faster than one card each is
 * useful (see BURST_* in index.js), the aggregated joins get ONE
 * summary instead of a flood — counts by recommendation, whether a
 * coordinated group is suspected, and a capped sample of names.
 * Also used for post-queue overflow, so overflow is summarized,
 * never silently dropped. Text only, shadow only, like every card.
 * summary: { total, counts:{allow,challenge,review,block,unknown},
 *   coordinated, coordinatedCount, maxCoordinationRisk,
 *   sampleNames, windowSeconds, overflow, passCoordinatedCount }
 */
export function buildBurstSummaryCard(summary, nowMs = Date.now()) {
  const safe = asObject(summary);
  const countsIn = asObject(safe.counts);
  const counts = {
    allow: count(countsIn.allow) ?? 0,
    challenge: count(countsIn.challenge) ?? 0,
    review: count(countsIn.review) ?? 0,
    block: count(countsIn.block) ?? 0,
    unknown: count(countsIn.unknown) ?? 0
  };
  const total = count(safe.total)
    ?? (counts.allow + counts.challenge + counts.review
      + counts.block + counts.unknown);
  const sampleNames = (Array.isArray(safe.sampleNames)
    ? safe.sampleNames : []).slice(0, 10)
    .map(name => sanitize(String(name), 40)).filter(Boolean);
  const when = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15 ? nowMs : Date.now();
  let timestamp;
  try { timestamp = new Date(when).toISOString(); } catch { timestamp = new Date().toISOString(); }
  const worst = counts.block > 0 ? 'block'
    : counts.review > 0 ? 'review'
    : counts.challenge > 0 ? 'challenge' : 'allow';
  const coordinatedCount = count(safe.coordinatedCount) ?? 0;
  const passCoordinatedCount = count(safe.passCoordinatedCount) ?? 0;
  const coordinated = safe.coordinated === true
    || coordinatedCount >= 3 || passCoordinatedCount >= 3
    || (clampNum(safe.maxCoordinationRisk, 0, 100) ?? 0) >= 70;
  const windowSeconds = count(safe.windowSeconds);
  const countLines = [
    `✅ 建議放行 ${counts.allow} 人`,
    `🟡 建議先多驗證 ${counts.challenge} 人`,
    `🟠 建議管理員親自看 ${counts.review} 人`,
    `🔴 阻擋建議 ${counts.block} 人`,
    ...(counts.unknown > 0 ? [`⚪ 無法判斷 ${counts.unknown} 人`] : [])
  ];
  const warning = '注意：這是一群人的一張摘要，群裡可能混著真人（例如社群活動、宿舍／公司共用網路），' +
    '請逐個看、不要整群連坐；處置時記下理由並給申訴方法。';
  return {
    embeds: [{
      title: sliceCodePoints(safe.overflow
        ? `VERANTH 摘要：貼卡排隊溢出，${total} 張建議卡合併成這一張`
        : `VERANTH 加入爆量摘要：${total} 人合併成一張卡`, 256),
      description:
        (safe.overflow
          ? '加入太密集、貼卡排隊已滿，原本要逐張貼的建議卡合併成這張摘要，沒有被默默丟掉。\n'
          : `短時間內加入的人太多${windowSeconds ? `（約 ${windowSeconds} 秒內）` : ''}，` +
            '這批人合併成一張摘要，避免洗版；爆量開始前的人已有個別卡，不在這張重複。\n') +
        '這是只建議模式（shadow only）：bot 不會踢人、不會封鎖、不會改身分組，最後由管理員決定。',
      color: ACTION_COLOR[worst],
      fields: [
        {
          name: `這批共 ${total} 人，依建議分類`,
          value: truncatePreservingWarnings(countLines, 1000)
        },
        {
          name: '疑似一起行動的群組',
          value: coordinated
            ? `有：${passCoordinatedCount >= 3
              ? `同主人的帶證帳號已加入 ${passCoordinatedCount} 個；` : ''}` +
              `${coordinatedCount >= 3 ? `一起加入的群組至少 ${coordinatedCount} 人；` : ''}` +
              '這批人的加入模式像約好一起來的，請優先一起看。'
            : '這批資料還看不出明確的協同群組（人多本身不算證據），仍請管理員抽看。'
        },
        {
          name: `名字範例（最多列 10 個，共 ${total} 人）`,
          value: truncatePreservingWarnings(
            sampleNames.length ? sampleNames : ['（沒有可列的名字）'], 1000)
        },
        {
          name: '管理員下一步（含申訴提醒）',
          value: truncatePreservingWarnings([
            '先看「建議管理員親自看」那批，逐個確認是不是活動／共用網路／老朋友一起來。',
            warning
          ], 1000)
        },
        {
          name: '誠實限制',
          value: '摘要是爆量時的彙總，個別理由被合併了；只用加入時的公開資料，' +
            '看不到訊息內容、IP／裝置，也量不到誰受益。合成校準不代表真實準確率。'
        }
      ],
      footer: { text: 'VERANTH 私人測試 · 只建議不執行 · 爆量摘要' },
      timestamp
    }],
    allowed_mentions: { parse: [] }
  };
}
