// VERANTH Discord bot — admin suggestion card (embed) builder.
// Shadow only: the card is advice for a human admin and triggers no
// moderation action. The only buttons are optional admin feedback
// labels (confirmed problem / confirmed human / unsure, written by
// Muse): they record calibration data and change nobody's access. Wording is plain language in the
// configured locale (en by default, or zh-TW; see bot/i18n.js):
// every engine reason code is translated, cohort context is shown with
// real numbers, and what we cannot measure is stated, not hidden.
//
// Names on the card are attacker-controlled (anyone can join with a
// crafted display name), so sanitize() must neutralize mentions,
// markdown links, bare URLs, and bidi/zero-width spoofing — on top of
// allowed_mentions: { parse: [] }, which stops pings but not links.

import { isOfficialImpersonationName } from '../src/pass.js';
import { resolveLocale, t } from './i18n.js';
export { isOfficialImpersonationName };

export const ACTION_ZH = {
  allow: '✅ 建議放行',
  challenge: '🟡 建議先多驗證（不封鎖）',
  review: '🟠 建議管理員親自看一下',
  block: '🔴 阻擋建議（證據很強，仍由你決定）'
};
export const ACTION_EN = {
  allow: '✅ Suggest allow',
  challenge: '🟡 Suggest extra verification first (do not block)',
  review: '🟠 Suggest an admin look personally',
  block: '🔴 Block suggestion (strong evidence; still your call)'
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
const NEXT_STEP_EN = {
  allow: 'No action needed; welcome them normally. Do not mark them because of this card; ' +
    'only look again if their later behavior is actually abnormal.',
  challenge: 'Do not block yet. You can delay permissions (for example, no links or DMs to ' +
    'strangers for now) or watch for a few more days, with an expiry that lifts automatically. ' +
    'If you do restrict them, tell them what is restricted, for how long, and how to appeal.',
  review: 'Please look at “This join wave” and the reasons above yourself before deciding. ' +
    'Real people may be mixed into the group — check one by one, do not punish the whole ' +
    'group; do not publicly call them a fake account before deciding. If you act on them, ' +
    'record the reason and give them a way to appeal.',
  block: 'The evidence is strong, but this is still only a suggestion. First check: is this ' +
    'a community event, a shared network (dorm/company), or old friends arriving together? ' +
    'If you decide to block, record the reason category and give them a way to appeal so a ' +
    'mistake can be reversed; do not punish the whole group.'
};
const NEXT_STEP_UNKNOWN_EN =
  'Not enough data to judge. Please look manually first; do not act on this card alone.';

/** Pick a bilingual field in the chosen locale ONLY: an English
 *  card never falls back to Chinese text (and vice versa) when the
 *  matching field is missing — the caller renders its generic
 *  localized fallback instead of a mixed-language card. */
const pickText = (locale, enText, zhText) =>
  (resolveLocale(locale) === 'en'
    ? (typeof enText === 'string' && enText ? enText : null)
    : (typeof zhText === 'string' && zhText ? zhText : null));

/** Code-point-safe slice: never leaves a lone surrogate for Discord to reject. */
function sliceCodePoints(text, max) {
  const bounded = text.slice(0, max * 2 + 2);
  const points = [...bounded];
  return points.length > max ? points.slice(0, max).join('') : bounded;
}

const WARNING_LINE_RE = /注意|警告|過期|協同警示|降級|expired|warning|caution|note/i;
/** Truncate joined lines to max code points WITHOUT dropping warning
 *  lines: warnings are kept whole (in order) and ordinary lines are
 *  cut first. A card whose warning was truncated away is a card that
 *  lies by omission.
 *  `priorityLines` are warnings the SYSTEM composed (official-name,
 *  degraded-registry, retroactive-coordination): they are reserved
 *  first and can never be evicted. That distinction matters because
 *  the regex above also matches user-controlled text — a pass whose
 *  agent name / appeal route repeats "warning" produces early
 *  fake-warning lines, and when warning-looking lines alone exceed
 *  the budget the old in-order slice cut the real warnings appended
 *  at the end (verified reachable with a max-length fake-warning
 *  name plus expired-proof/self-minted/revocation notes: the
 *  degraded-registry warning disappeared entirely). Regex-matched
 *  lines from `lines` now only compete for the budget the priority
 *  warnings leave behind. Callers keep priority lines bounded well
 *  under max, so reserving them whole is exact. (Written by
 *  Muse.) */
export function truncatePreservingWarnings(lines, max = 1000,
  priorityLines = []) {
  const priority = (Array.isArray(priorityLines) ? priorityLines : [])
    .filter(Boolean);
  const prioritySet = new Set(priority);
  const clean = (Array.isArray(lines) ? lines : [])
    .filter(l => l && !prioritySet.has(l));
  const joined = [...clean, ...priority].join('\n');
  if ([...joined].length <= max) return joined;
  const priorityText = priority.join('\n');
  if ([...priorityText].length >= max) {
    return sliceCodePoints(priorityText, max);
  }
  const budget = max - [...priorityText].length -
    (priorityText ? 1 : 0);
  const warnings = clean.filter(l => WARNING_LINE_RE.test(l));
  const warningText = warnings.join('\n');
  if ([...warningText].length >= budget) {
    const kept = sliceCodePoints(warningText, Math.max(0, budget));
    return [kept, priorityText].filter(Boolean).join('\n');
  }
  const rest = clean.filter(l => !WARNING_LINE_RE.test(l));
  const restBudget = budget - [...warningText].length -
    (warningText ? 1 : 0);
  const head = sliceCodePoints(rest.join('\n'),
    Math.max(0, restBudget - 1));
  return [head ? `${head}…` : '', warningText, priorityText]
    .filter(Boolean).join('\n');
}

/**
 * Discord embed size guard (red-team undecided items, run and fixed
 * by Muse). Discord rejects the WHOLE message (HTTP 400, no card at
 * all) when any embed limit is crossed: title 256, description
 * 4096, field name 256, field value 1024, footer 2048, 25 fields,
 * and 6000 characters summed over title + description + field
 * names/values + footer + author across all embeds in the message.
 * How a "character" is counted is where emoji bite: the API counts
 * Unicode code points after trimming each part (an astral emoji is
 * 1), while JS/Discord-client style counting uses UTF-16 code units
 * (the same emoji is 2, a ZWJ family far more), and a payload byte
 * ceiling around 10 KB has been measured on top of the character
 * limits. A maximal card (Pass + batch + notice fields full of
 * emoji/CJK) measured 4545 code points but 6234 UTF-16 units and
 * over 10 KB of JSON — under one counting, rejected under the
 * others, and the admin sees nothing. So this guard satisfies all
 * three countings at once: per-part and total caps in code points
 * AND UTF-16 units, plus a conservative JSON byte budget (the post
 * body adds a nonce on top of the card). Trimming takes the
 * longest field values first and preserves warning lines
 * (truncatePreservingWarnings); a slightly shorter card that posts
 * beats a complete card Discord refuses.
 */
export const DISCORD_EMBED_LIMITS = Object.freeze({
  title: 256, description: 4096, fieldName: 256, fieldValue: 1024,
  footer: 2048, authorName: 256, fields: 25, embeds: 10,
  total: 6000, payloadBytes: 9900
});

/** Length the way Discord's API counts embed text: Unicode code
 *  points, leading/trailing whitespace trimmed (not JS .length,
 *  which counts an astral emoji as 2 UTF-16 units). */
export function discordTextLength(text) {
  return [...String(text ?? '').trim()].length;
}

/** Summed embed text length (code points) over every part Discord
 *  counts toward the 6000 total, across all embeds in the card. */
export function embedTextLength(card) {
  const embeds = Array.isArray(card?.embeds) ? card.embeds : [];
  let total = 0;
  for (const embed of embeds) {
    if (!embed || typeof embed !== 'object') continue;
    total += discordTextLength(embed.title)
      + discordTextLength(embed.description)
      + discordTextLength(embed.footer?.text)
      + discordTextLength(embed.author?.name);
    for (const field of Array.isArray(embed.fields) ? embed.fields : []) {
      total += discordTextLength(field?.name)
        + discordTextLength(field?.value);
    }
  }
  return total;
}

const utf8Encoder = new TextEncoder();
const utf8Bytes = text => utf8Encoder.encode(text).length;

/** Shallow copy preserving non-enumerable properties: overflow
 *  cards carry __veranthOnPosted/__veranthOnFailed callbacks as
 *  non-enumerable properties (bot/index.js), and a plain spread in
 *  the guard would silently drop them — the summary would post
 *  but the aggregated proofs would never commit. */
function cloneWith(object, overrides = {}) {
  const descriptors = Object.getOwnPropertyDescriptors(object);
  for (const descriptor of Object.values(descriptors)) {
    // A frozen card must still be guardable: the copy is ours to trim.
    if ('value' in descriptor) {
      descriptor.writable = true;
      descriptor.configurable = true;
    }
  }
  const out = Object.create(Object.getPrototypeOf(object), descriptors);
  return Object.assign(out, overrides);
}

/** Cap one embed part at `limit` in BOTH code points and UTF-16
 *  units, never splitting a surrogate pair. Field values and the
 *  description preserve warning lines while capping: a plain slice
 *  would cut the warnings sitting at the end of a Pass field, and a
 *  card whose warning was truncated away lies by omission. */
function capEmbedPart(text, limit, preserveWarnings = false) {
  let out = String(text ?? '').trim();
  if (preserveWarnings) {
    out = truncatePreservingWarnings(out.split('\n'), limit);
    while (out.length > limit) {
      const excess = out.length - limit;
      const target = Math.max(0,
        discordTextLength(out) - Math.max(1, Math.ceil(excess / 2)));
      const next = truncatePreservingWarnings(out.split('\n'), target);
      if (next.length >= out.length) break; // cannot shrink further
      out = next;
    }
    return out.trim();
  }
  const points = [...out.slice(0, limit * 2 + 2)].slice(0, limit);
  let utf16 = points.reduce((sum, point) => sum + point.length, 0);
  while (points.length && utf16 > limit) utf16 -= points.pop().length;
  return points.join('');
}

/**
 * Return a copy of `card` guaranteed inside every Discord embed
 * limit above. Normal cards pass through unchanged (apart from
 * trimming outer whitespace Discord would trim anyway); only an
 * oversized card is trimmed, longest field values first, warning
 * lines preserved. Applied by every card builder and again at the
 * posting boundary in bot/index.js, so no caller can post a card
 * Discord would reject whole for size.
 */
export function guardEmbedCard(card) {
  if (!card || typeof card !== 'object' || !Array.isArray(card.embeds)) {
    return card;
  }
  const embeds = card.embeds.slice(0, DISCORD_EMBED_LIMITS.embeds)
    .map(embed => {
      if (!embed || typeof embed !== 'object') return embed;
      const out = cloneWith(embed);
      if (typeof out.title === 'string') {
        out.title = capEmbedPart(out.title, DISCORD_EMBED_LIMITS.title);
      }
      if (typeof out.description === 'string') {
        out.description = capEmbedPart(
          out.description, DISCORD_EMBED_LIMITS.description, true);
      }
      if (out.footer && typeof out.footer.text === 'string') {
        out.footer = cloneWith(out.footer, {
          text: capEmbedPart(out.footer.text, DISCORD_EMBED_LIMITS.footer)
        });
      }
      if (out.author && typeof out.author.name === 'string') {
        out.author = cloneWith(out.author, {
          name: capEmbedPart(out.author.name, DISCORD_EMBED_LIMITS.authorName)
        });
      }
      if (Array.isArray(out.fields)) {
        out.fields = out.fields.slice(0, DISCORD_EMBED_LIMITS.fields)
          .map(field => {
            if (!field || typeof field !== 'object') return field;
            return cloneWith(field, {
              // Discord refuses empty field names/values outright.
              name: capEmbedPart(field.name, DISCORD_EMBED_LIMITS.fieldName)
                || '—',
              value: capEmbedPart(field.value, DISCORD_EMBED_LIMITS.fieldValue, true)
                || '—'
            });
          });
      }
      return out;
    });
  const out = cloneWith(card, { embeds });
  // Trimming slots in priority order: field values and the
  // description carry the attacker-influenced bulk; titles, field
  // names, and the footer are only touched as a last resort.
  const slots = [];
  for (const embed of embeds) {
    if (!embed || typeof embed !== 'object') continue;
    const add = (kind, get, set) => {
      if (typeof get() === 'string') slots.push({ kind, get, set });
    };
    for (const field of Array.isArray(embed.fields) ? embed.fields : []) {
      if (!field || typeof field !== 'object') continue;
      add('fieldValue', () => field.value, v => { field.value = v; });
    }
    add('description', () => embed.description, v => { embed.description = v; });
    add('footer', () => embed.footer?.text, v => { embed.footer.text = v; });
    add('title', () => embed.title, v => { embed.title = v; });
    for (const field of Array.isArray(embed.fields) ? embed.fields : []) {
      if (!field || typeof field !== 'object') continue;
      add('fieldName', () => field.name, v => { field.name = v; });
    }
    add('authorName', () => embed.author?.name, v => { embed.author.name = v; });
  }
  const measure = () => {
    let cp = 0;
    let utf16 = 0;
    for (const slot of slots) {
      const text = slot.get().trim();
      cp += [...text].length;
      utf16 += text.length;
    }
    return { cp, utf16, bytes: utf8Bytes(JSON.stringify(out)) };
  };
  const overBy = m => Math.max(
    m.cp - DISCORD_EMBED_LIMITS.total,
    m.utf16 - DISCORD_EMBED_LIMITS.total,
    Math.ceil((m.bytes - DISCORD_EMBED_LIMITS.payloadBytes) / 2));
  const rounds = [
    { kinds: ['fieldValue'], floor: 240 },
    { kinds: ['description'], floor: 240 },
    { kinds: ['fieldValue', 'description'], floor: 120 },
    {
      kinds: ['fieldValue', 'description', 'footer', 'title',
        'fieldName', 'authorName'],
      floor: 40
    },
    {
      kinds: ['fieldValue', 'description', 'footer', 'title',
        'fieldName', 'authorName'],
      floor: 1
    }
  ];
  for (const round of rounds) {
    let excess = overBy(measure());
    while (excess > 0) {
      // One pass distributes the whole excess over the longest
      // candidates (longest first), then re-measures: trimming one
      // slot per measurement would make a pathological card (10
      // embeds x 25 emoji fields) take seconds in the join handler.
      const candidates = slots
        .filter(slot => round.kinds.includes(slot.kind))
        .map(slot => ({ slot, current: discordTextLength(slot.get()) }))
        .filter(({ current }) => current > round.floor)
        .sort((a, b) => b.current - a.current);
      if (!candidates.length) break;
      let remaining = excess;
      for (const { slot, current } of candidates) {
        if (remaining <= 0) break;
        const reduction = Math.min(remaining, current - round.floor);
        const target = current - reduction;
        const trimmed = (slot.kind === 'fieldValue'
            || slot.kind === 'description')
          ? truncatePreservingWarnings(slot.get().split('\n'), target)
          : sliceCodePoints(slot.get().trim(), target);
        slot.set(trimmed.trim() || '…');
        remaining -= reduction;
      }
      excess = overBy(measure());
    }
    if (excess <= 0) break;
  }
  return out;
}

export function sanitize(value, max = 100) {
  const limit = Number.isFinite(max) ? Math.min(1000, Math.max(0, Math.floor(max))) : 100;
  const raw = typeof value === 'string' ? value
    : (typeof value === 'number' || typeof value === 'bigint' ? String(value) : '');
  return sliceCodePoints(raw, limit)
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, ' ')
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
    // Bare domains linkify in Discord even without a scheme
    // (v0.7.6 audit, written by Muse): evil.com/phish in a name
    // must not reach the card as a clickable link. Same rule as
    // src/pass.js sanitizeCardText; version numbers (v0.7.5) and
    // abbreviations (e.g.) do not match.
    .replace(/\b([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)(\.)(?=[A-Za-z0-9-]+\.[A-Za-z]{2,}\b|[A-Za-z]{2,}(?:\/|\b))/g,
      '$1\u200b$2')
    // Escape markdown incl. [link](url), <@id>, and #: a burst
    // sample name sits at the start of its own line, so an unescaped
    // "# ..." / "## ..." / "-# ..." name would render as a heading /
    // subtext and shout over the rest of the card (red-team Low,
    // written by Muse).
    .replace(/([\\`*_~|[\]()<>#])/g, '\\$1');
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
function plainReason(reason, meta, locale = 'en') {
  const en = resolveLocale(locale) === 'en';
  const cohort = meta.cohort ?? {};
  switch (reason?.code) {
    case 'cadence-regular': return en
      ? 'Joins are too dense and too regular in timing, unlike real people arriving one by one'
      : '加入的時間太密集又太整齊，不像真人陸續加入';
    case 'low-entropy': return en
      ? 'The profile is very empty (no avatar, no display name, and so on), like an account just created in bulk'
      : '個人檔案很空（沒頭像、沒顯示名稱之類），看起來像剛批量建的帳號';
    case 'content-similar': return en
      ? 'The name is too similar to others in this join wave, as if made from the same template'
      : '名字跟這波其他加入者太像，像同一個模板生的';
    case 'template-family': return en
      ? 'The name belongs to the same template family (for example freegift followed by digits)'
      : '名字屬於同一種模板（例如 freegift 後面接數字）';
    case 'sync-activity': return en
      ? `Joined almost simultaneously with others (${count(meta.joins10m ?? meta.burst) ?? '?'} joins within 10 minutes)`
      : `跟其他人幾乎同時加入（10 分鐘內共 ${count(meta.joins10m ?? meta.burst) ?? '?'} 人）`;
    case 'network-cluster': return en
      ? 'This join wave is highly clustered, as if arranged to arrive together'
      : '這波加入的人高度聚集，像約好一起來的';
    case 'goal-coordination': return en
      ? 'This wave looks like it is acting toward the same goal (flooding into this server at the same time)'
      : '這波人像朝同一個目標一起行動（同時湧入這個伺服器）';
    case 'cumulative-weak-evidence':
    case 'cumulative-evidence-v03': return en
      ? 'Several weak signals stack up and corroborate each other (new account, same template, joining at the same time…)'
      : '好幾個弱訊號疊在一起互相印證（新帳號、同模板、同時加入…）';
    case 'beneficiary-concentration':
      // Honest: we do NOT measure who profits. The engine derives this
      // from the shared join target/window, so say exactly that.
      return en
        ? 'Many accounts flooded into this server in the same time window (we cannot measure who benefits; this is inferred from the simultaneous influx)'
        : '多個帳號集中在同一個時間窗口湧入本伺服器（誰受益我們量不到，這是從「同時湧入」推的）';
    case 'cluster-member': return en
      ? 'Belongs to a group of accounts that joined together (real people may be mixed in; do not punish everyone)'
      : '屬於一群一起加入的帳號（群裡可能混著真人，不要全員連坐）';
    case 'new-account': return en
      ? `The account is very new (${count(meta.accountAgeDays) ?? '?'} days) with little history; new does not mean guilty`
      : `帳號很新（${count(meta.accountAgeDays) ?? '?'} 天），歷史很少；新不等於有罪`;
    case 'long-history': return en
      ? `Account age is ${count(meta.accountAgeDays) ?? '?'} days, with a long history`
      : `帳號年齡 ${count(meta.accountAgeDays) ?? '?'} 天，有長期歷史`;
    case 'strong-verification': return en
      ? 'Has a Discord account itself (this does not mean identity is verified)'
      : '有 Discord 帳號本身（這不代表身分已驗證）';
    case 'low-data':
    case 'insufficient-data': return en
      ? 'Only public join-time data is visible and confidence is limited, so no heavy-handed suggestion is made directly'
      : '只能看到加入時的公開資料，把握有限，所以不直接下重手建議';
    case 'signal-conflict': return en
      ? 'Signals conflict (for example an old account joining with a suspicious group); a manual look first is safer'
      : '訊號互相矛盾（例如老帳號卻跟可疑的一群一起加入），先人工看比較安全';
    case 'shared-network-protected':
    case 'shared-network-autoclear': return en
      ? 'Looks like a normal shared-network pattern (dorm/company); not treated as farm evidence'
      : '像共用網路的正常型態（宿舍／公司），不當成農場證據';
    case 'sparse-benign': return en
      ? 'Little data, but no evidence of coordinated action or abuse; leaning allow and keep watching'
      : '資料不多，但沒有一起行動或濫用的證據，傾向放行並持續觀察';
    case 'ai-assisted-context': return en
      ? 'Automation signals are high, but identity is stable with no coordination evidence; may be a real person using AI assistance'
      : '自動化訊號偏高，但身分穩定、沒有協同證據，可能是真人用 AI 輔助';
    case 'batch-coordination': return en
      ? (sanitize(reason?.textEn ?? '', 160) ||
        (reason?.text && !/[\u3400-\u9fff]/.test(reason.text)
          ? sanitize(reason.text, 160) : '') ||
        'The rate and traits of this batch of joins look coordinated ' +
        '(this holds whoever the owner is); look at them together first ' +
        'instead of allowing one by one')
      : sanitize(reason?.text ?? '', 160) ||
        '同批加入的速率與特徵像一起行動（不看主人是誰也成立），先一起看，不要逐一放行';
    case 'official-name-unproven': return en
      ? 'The name looks official, but authorization is not proven; do not treat it as an official account'
      : '名字像官方，但授權沒有被證明，不要當官方帳號';
    case 'scam-name-pattern': return en
      ? 'The presented name looks like a scam lure (freegift / Free Nitro style words plus digits); a name alone proves nothing, so extra verification only — watch what they post'
      : '呈現的名字像詐騙誘餌（freegift／Free Nitro 這類字眼加數字）；名字單獨不能證明什麼，所以只先多驗證，留意他之後的發言';
    case 'no-anomaly': return en ? 'No obvious anomaly found' : '沒發現明顯異常';
    case 'shared-hash': return en ? 'Shares the same device/network exit as several other accounts (compared by hash; no raw value stored)'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'shared-network-resident': return en ? 'A long-standing account on a shared network: stable identity, varied behavior, no fake-account-group evidence; do not extra-verify just for sharing a network'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'sparse-clean-allow': return en ? 'Little data, but no evidence of coordinated action, abuse, sudden change, or scope violation; allow and keep watching instead of burdening a new user for having little data'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'sparse-large-cluster': return en ? 'Little data and no risk evidence on its own, but part of a large cluster/shared exit; a batch of sparse new accounts is a farm pattern — extra-verify first, neither allow nor block outright'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'joint-coordination-evidence': return en ? 'Part of a group acting together: shared goal, long-window sync, and name-template signs appear at the same time; weak alone, together they are coordination evidence — extra-verify first'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'join-only-evidence-cap': return en ? 'Warning: only public join-time traits are visible so far (account age, name template, avatar, join speed), with no measured harm evidence yet (upheld reports, scope violation, behavior change, who benefits, and device/network hashes cannot be measured). A class, orientation, or fan event joining in a batch looks like this too, so this caps at admin review and never directly suggests blocking; reassess if harm evidence appears later'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'reports-upheld': return en ? 'Has a record of upheld reports'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'behavior-change': return en ? 'Behavior pattern changed suddenly; rule out a stolen or handed-over account'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'takeover-suspect-challenge': return en ? 'An established old account changed behavior moderately with another anomaly corroborating it; possibly stolen, handed over, or just back on a new device — extra-verify identity first, neither allow outright nor block'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'cluster-peer-evidence': return en ? 'Part of a large group acting together where most members carry suspicious coordination signs, and this account still shows moderate shared-goal evidence; extra-verify as a batch first, do not block on this alone'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'takeover-recovery-review': return en ? 'An established old account changed behavior suddenly, possibly stolen or handed over; use account recovery/re-verification (manual review), not a soft challenge instead'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-verified': return en ? 'AI agent authorization is proven and the action is in scope; automated work inside the authorized scope is not punished extra'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-verified-but-abused': return en ? 'The AI agent authorization itself is proven, but behavior looks out of scope; authorization protection is weakened and an admin should check scope and owner accountability'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-out-of-scope': return en ? 'This action is outside the authorized scope; out-of-scope actions get no authorization protection and must not be allowed directly'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-credential-shared': return en ? 'The same verified AI agent credential is shared by several different accounts in this batch; authorization protection goes to only one account and this one is treated as unproven. Re-verify per account; do not cache verification across accounts'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-verification-stale': return en ? 'Warning: the AI agent authorization verification is past the five-minute freshness limit (expired), so protection no longer applies; re-verify the credential instead of caching the old result'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-scope-mismatch': return en ? 'The scope of this action does not match the single scope bound at credential verification, so protection no longer applies; re-verify for this action scope'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-claim-untrusted': return en ? 'A self-declared “verified/signed” claim in the input was not checked by internal credential verification and is not trusted; authorization is treated as unproven'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-declared-only': return en ? 'Only claims to be authorized, with no proof presented; no authorization protection'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-expired': return en ? 'Warning: the AI agent authorization has expired and lost authorization protection'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-revoked': return en ? 'Warning: the AI agent authorization has been revoked and lost authorization protection'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-scope-anomaly': return en ? 'AI agent authorization is proven, but out-of-scope signs are high and behavior is abnormal; extra-verify the scope first, neither allow nor block outright'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'scope-violation': return en ? 'Behavior is outside the authorized/expected scope; valid authorization does not protect out-of-scope abuse'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'stale-signals': return en ? 'Signals are delayed or stale, so the judgment should be more conservative'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'burst-aggregated': return en ? 'Joins are bursting; this person is merged into the burst summary card instead of an individual card'
      : (sanitize(reason?.text ?? '', 160) || null);
    case 'agent-none': return en ? 'No agent authorization credential presented'
      : (sanitize(reason?.text ?? '', 160) || null);
    default: return en
      ? (sanitize(reason?.textEn ?? '', 160) ||
        (reason?.text && !/[\u3400-\u9fff]/.test(reason.text)
          ? sanitize(reason.text, 160) : '') ||
        (reason?.textZh || reason?.text
          ? 'Another signal was recorded for this account; check the scores above and look manually before acting'
          : null))
      : sanitize(reason?.text ?? '', 160) || null;
  }
}

function cohortContext(meta, locale = 'en') {
  const en = resolveLocale(locale) === 'en';
  const cohort = (meta.cohort && typeof meta.cohort === 'object') ? meta.cohort : {};
  const joins10m = count(meta.joins10m ?? meta.burst) ?? 1;
  const lines = [en
    ? `1 min: ${count(meta.joins1m) ?? 1} joins · 10 min: ${joins10m} joins · 30 min: ${count(meta.joins30m) ?? 1} joins`
    : `1 分鐘 ${count(meta.joins1m) ?? 1} 人 · 10 分鐘 ${joins10m} 人 · 30 分鐘 ${count(meta.joins30m) ?? 1} 人`];
  if (joins10m >= 3) {
    const parts = [];
    if (pct(cohort.new7dShare)) parts.push(en ? `accounts under 7 days old ${pct(cohort.new7dShare)}` : `7 天內新帳號 ${pct(cohort.new7dShare)}`);
    if (pct(cohort.new1dShare)) parts.push(en ? `accounts under 1 day old ${pct(cohort.new1dShare)}` : `1 天內新帳號 ${pct(cohort.new1dShare)}`);
    if (pct(cohort.noAvatarShare)) parts.push(en ? `no avatar ${pct(cohort.noAvatarShare)}` : `沒頭像 ${pct(cohort.noAvatarShare)}`);
    if (pct(cohort.templateShare)) parts.push(en ? `same name template ${pct(cohort.templateShare)}` : `名字同模板 ${pct(cohort.templateShare)}`);
    if (pct(cohort.sameAvatarShare)) parts.push(en ? `same avatar image ${pct(cohort.sameAvatarShare)}` : `同一個頭像 ${pct(cohort.sameAvatarShare)}`);
    if (pct(cohort.sameGlobalNameShare)) parts.push(en ? `same display name ${pct(cohort.sameGlobalNameShare)}` : `同一個顯示名稱 ${pct(cohort.sameGlobalNameShare)}`);
    if (pct(cohort.keywordShare)) parts.push(en ? `scam-lure words in presented names ${pct(cohort.keywordShare)}` : `呈現名字帶詐騙字眼 ${pct(cohort.keywordShare)}`);
    if (pct(cohort.sameDayCreatedShare)) parts.push(en ? `created the same day ${pct(cohort.sameDayCreatedShare)}` : `同一天建帳號 ${pct(cohort.sameDayCreatedShare)}`);
    const pending = clampNum(cohort.pendingShare, 0, 1);
    if (pending != null && pending > 0) {
      parts.push(en ? `membership screening unfinished ${pct(pending)}` : `還沒完成入群篩選 ${pct(pending)}`);
    }
    if (parts.length) lines.push(en
      ? `Joins in the last 10 minutes: ${parts.join(', ')}`
      : `這波 10 分鐘加入者：${parts.join('、')}`);
  }
  return lines.join('\n');
}

const asObject = value => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});

const PASS_REC_ZH = {
  allow: '放行', restrict: '先限制', review: '管理員審核', block: '阻擋'
};
const PASS_REC_EN = {
  allow: 'Allow', restrict: 'Restrict first',
  review: 'Admin review', block: 'Block'
};

// Official-impersonation name check: ONE shared normalization in
// src/pass.js (isOfficialImpersonationName, imported above and
// re-exported here), so the Discord account name check and the
// pass display-name check can never disagree (audit round 4,
// written by Muse). Disclaimers (unofficial / 非官方) only clear
// a name when nothing official remains besides the disclaimer;
// badminton/systematic are the ordinary-word exceptions.

/**
 * Rewrite the recommendation lines of composed Pass card text so they
 * always match the recommendation that will actually be acted on.
 * Degradation (registry grace / state-write failure) can downgrade
 * allow -> review AFTER the core formatter composed "Allow" lines;
 * a card that still says Allow while the bot merged review is a card
 * that lies. Only recommendation lines are rewritten — honest
 * sentences like "這張卡不能放行" are left untouched. Written by Muse.
 */
export function alignPassCardText(text, recommendation, locale = 'en') {
  const en = resolveLocale(locale) === 'en';
  void en; // recommendation lines are rewritten in whichever language they are in
  const rec = Object.hasOwn(PASS_REC_ZH, recommendation)
    ? recommendation : 'review';
  return String(text ?? '').split('\n').map(line => {
    if (/^\s*建議\s*[:：]/.test(line)) {
      return `建議：${PASS_REC_ZH[rec]}。最後由管理員決定。`;
    }
    if (/^\s*Recommendation\s*:/i.test(line)) {
      return `Recommendation: ${PASS_REC_EN[rec]}. The admin makes the final call.`;
    }
    if (/^\s*建議動作/.test(line) && /[:：]/.test(line)) {
      return '建議動作（文字，管理員在 Discord 自行操作，bot 不會執行）：' +
        PASS_REC_ZH[rec];
    }
    if (/^\s*Suggested action/i.test(line) && line.includes(':')) {
      return 'Suggested action (text only; an admin acts manually in ' +
        `Discord, the bot does nothing): ${PASS_REC_EN[rec]}`;
    }
    return line;
  }).join('\n');
}

/**
 * Honest wording for the Pass section. Pass actions are text only
 * (feedback label buttons aside) and the bot never renames anyone or changes roles, so any
 * core formatter line that implies clickable buttons is rewritten
 * as plain text an admin acts on manually in Discord. Idempotent:
 * pass-registry.js applies it when composing card text, and
 * passField applies it again defensively.
 */
export function honestPassCardText(text, locale = 'en') {
  const en = resolveLocale(locale) === 'en';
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
function passField(passResult, locale = 'en') {
  const loc = resolveLocale(locale);
  const en = loc === 'en';
  if (!passResult || typeof passResult !== 'object') return null;
  // Bot-layer defense (audit round 3): a degraded or unverified pass
  // never renders as allow and never carries the authorized label,
  // whatever text/label the registry composed before downgrading.
  const proven = passResult.status === 'verified'
    && passResult.proofVerified !== false
    && passResult.degraded !== true;
  const effectiveRec = proven
    || passResult.recommendation !== 'allow'
    ? passResult.recommendation : 'review';
  let lines = alignPassCardText(
    honestPassCardText(
      pickText(loc, passResult.cardTextEn, passResult.cardTextZh) ?? '', loc),
    effectiveRec, loc)
    .split('\n').map(line => sanitize(line, 300)).filter(Boolean);
  // System-composed warnings (official-name, retroactive,
  // degraded/reload) are priority lines: card text above can
  // contain user-controlled fake-warning lines (a name repeating
  // "warning"), and those must never evict the real warnings
  // during truncation (written by Muse).
  const priorityWarnings = [];
  if ((passResult.degraded || passResult.officialNameWarning) &&
      lines.length && /是授權 AI|is an authorized AI/.test(lines[0])) {
    // Degraded / official-name-warning cards must not open by
    // calling the account authorized and then contradict
    // themselves below (audit round 4, written by Muse).
    lines[0] = passResult.degraded
      ? t(loc,
        '⚠️ Warning: pass registry degraded — authorization from this pass cannot be treated as proven right now; have an admin review first and do not apply the “authorized AI” label.',
        '⚠️ Pass 登記檔降級中：這張證的授權暫時不能當已證明，先讓管理員審核，不要套用「授權 AI」標籤。')
      : t(loc,
        '⚠️ Warning: the name of this account looks official, but authorization is not proven; do not treat it as an official account and do not apply the “authorized AI” label.',
        '⚠️ 這個帳號的名字像官方，但授權沒有被證明，不要當官方帳號，也不要套用「授權 AI」標籤。');
  }
  if (passResult.officialNameWarning) {
    priorityWarnings.push(en
      ? 'Warning: the name of this account looks official, but authorization is not proven ' +
        '(or identity is not third-party proven). Do not treat it as an official account, ' +
        'do not apply the “authorized AI” label, and have an admin confirm personally first.'
      : '警告：這個帳號的名字像官方，但授權沒有被證明（或身分未經第三方證明）。' +
        '不要把它當官方帳號，不要套用「授權 AI」標籤，先讓管理員親自確認。');
  }
  const memberLabel = pickText(
    loc, passResult.memberLabelEn, passResult.memberLabelZh);
  const labelPrefix = t(loc,
    'Suggested label (admin applies it manually; the bot does not change nicknames/roles): ',
    '建議標籤（管理員自行套用，bot 不會改暱稱/身分組）：');
  if (memberLabel && proven
      && !passResult.officialNameWarning) {
    // A suggestion for the admin to apply by hand — the bot does not
    // rename members or change roles, and the label must not read
    // as if it were already shown to members.
    lines.push(labelPrefix + sanitize(memberLabel, 200));
  } else if (memberLabel || passResult.officialNameWarning) {
    // The official-name label is part of that warning, so it
    // shares its priority; a plain unproven label is ordinary.
    (passResult.officialNameWarning ? priorityWarnings : lines)
      .push(labelPrefix +
      (passResult.officialNameWarning
        ? t(loc,
          'AI (authorization not proven) ⚠️ official-looking name — do not treat as official',
          'AI（授權未證明）⚠️ 名字像官方，不要當官方帳號')
        : t(loc, 'AI (authorization not proven)', 'AI（授權未證明）')));
  }
  if (passResult.retroactiveAlert) {
    priorityWarnings.push(en
      ? 'Note: same-owner pass accounts joining together have hit the alert threshold; ' +
        'the bot posted a separate coordination alert listing earlier joins that may ' +
        'already have been allowed — please look back at them together.'
      : '注意：同主人的帶證帳號一起加入已達警示門檻，bot 已另外貼一張協同警示卡，' +
        '列出先前加入、可能已被放行的帳號，請回頭一起看。');
  }
  if (passResult.degraded) {
    priorityWarnings.push(en
      ? 'Warning: the pass registry cannot be read right now or its contents have a ' +
        'problem, so this judgment is degraded to admin review; fix the registry file ' +
        'and re-check — do not allow based on this card alone.'
      : '注意：Pass 登記檔目前讀不到或內容有問題，判斷已降級為管理員審核；' +
        '請修好登記檔再確認，不要只憑這張卡放行。');
  } else if (passResult.reloadError) {
    priorityWarnings.push(en
      ? 'Warning: the registry file just failed to reload, so the judgment above may ' +
        'use old data; fix the registry file and re-check.'
      : '注意：登記檔剛剛重新讀取失敗，上面的判斷可能用到舊資料，請修好登記檔再確認。');
  }
  const rec = en
    ? (PASS_REC_EN[effectiveRec] ?? 'Admin review')
    : (PASS_REC_ZH[effectiveRec] ?? '管理員審核');
  return {
    name: en
      ? `VERANTH Pass (suggestion: ${rec}; a pass proves authorization, not behavior)`
      : `VERANTH Pass 通行證（建議：${rec}；證證明授權，不證明行為）`,
    value: truncatePreservingWarnings(lines, 1000, priorityWarnings) ||
      t(loc,
        'Pass status is unclear; have an admin look first and do not allow directly.',
        '通行證狀態不明，先讓管理員看過，不要直接放行。')
  };
}

// --- S-tier card sections (written by Muse) -----------------------
// Feedback buttons: custom_id carries only snowflakes, an enum label,
// the suggested action and a permille risk score — never names or
// free text. Parsing/permission checks live in bot/official.js; the
// buttons record a label only and take no moderation action.
export const FEEDBACK_BUTTON_LABELS = Object.freeze([
  'confirmed-problem', 'confirmed-human', 'unsure'
]);
const FEEDBACK_BUTTON_TEXT = {
  'confirmed-problem': ['Confirmed problem', '確認有問題'],
  'confirmed-human': ['Confirmed human', '真人'],
  unsure: ['Unsure', '不確定']
};
export function feedbackCustomId({ guildId, accountId, label, action,
  riskScore } = {}) {
  const permille = Number.isFinite(riskScore)
    ? Math.round(Math.min(1, Math.max(0, riskScore)) * 1000) : -1;
  return `veranth:fb:v1:${label}:${guildId}:${accountId}:` +
    `${action ?? 'unknown'}:${permille}`;
}
export function feedbackComponents(feedback, locale = 'en') {
  const loc = resolveLocale(locale);
  const fb = asObject(feedback);
  if (!/^[1-9]\d{16,19}$/.test(String(fb.guildId ?? ''))
    || !/^[1-9]\d{16,19}$/.test(String(fb.accountId ?? ''))) return null;
  return [{
    type: 1,
    components: FEEDBACK_BUTTON_LABELS.map(label => ({
      type: 2,
      style: 2,
      label: t(loc, FEEDBACK_BUTTON_TEXT[label][0],
        FEEDBACK_BUTTON_TEXT[label][1]),
      custom_id: feedbackCustomId({
        guildId: fb.guildId, accountId: fb.accountId, label,
        action: fb.action, riskScore: fb.riskScore
      })
    }))
  }];
}

function recheckField(recheck, locale) {
  const loc = resolveLocale(locale);
  const r = asObject(recheck);
  if (!r.status) return null;
  const stage = sanitize(String(r.stageLabel ?? ''), 40);
  if (r.status === 'rechecked') {
    return {
      name: t(loc, 'Rechecked judgment', '已複評判斷'),
      value: t(loc,
        `This is a delayed recheck${stage ? ` (${stage} after joining)` : ''}, ` +
        'not the first impression. It replaces the provisional card for ' +
        'decision-making; still shadow only, a human decides.',
        `這是延遲複評${stage ? `（加入後 ${stage}）` : ''}，不是第一印象。` +
        '做決定請以這張已複評為準；仍只建議不執行，人做決定。')
    };
  }
  return {
    name: t(loc, 'Provisional judgment — recheck scheduled',
      '暫定判斷 — 已排程複評'),
    value: t(loc,
      'This card was judged at join time with the least information. ' +
      'The bot rechecks at 10 minutes, 1 hour and 24 hours and posts ' +
      'an update only if a cluster forms, the suggestion changes, or ' +
      'this warning should be downgraded/withdrawn; unchanged ' +
      'rechecks are summarized, not spammed.',
      '這張卡是加入當下、資訊最少時判的。bot 會在 10 分鐘、1 小時、' +
      '24 小時複評；只有群集形成、建議改變、或警示該降級／撤回時才貼' +
      '更新卡，沒變的複評會彙總成摘要，不洗版。')
  };
}

function batchContextField(context, locale) {
  const loc = resolveLocale(locale);
  const c = asObject(context);
  if (!c.baseline && !c.activity) return null;
  const lines = [];
  const baseline = asObject(c.baseline);
  if (baseline.status === 'cold-start') {
    lines.push(t(loc,
      'Server baseline: not enough history yet, so no baseline adjustment (cold start never adjusts).',
      '伺服器基準線：歷史還不夠，不做基準線調整（冷啟動永不調整）。'));
  } else if (baseline.status) {
    lines.push(t(loc,
      `Server baseline (${baseline.status}): batch factor x${baseline.anomalyFactor ?? 1} applied to the coordination component only.`,
      `伺服器基準線（${baseline.status === 'ready' ? '已就緒' : '累積中'}）：批次因子 x${baseline.anomalyFactor ?? 1}，只乘一起行動分量。`));
    for (const reason of (Array.isArray(baseline.reasons)
      ? baseline.reasons : []).slice(0, 3)) {
      if (reason?.label) lines.push(`• ${sanitize(reason.label, 200)}`);
    }
  }
  const activity = asObject(c.activity);
  if (activity.matched) {
    lines.push(t(loc,
      `Activity mode: matches the declared roster/source, batch factor x${activity.batchFactor ?? 1}. ` +
      'This dampens batch suspicion only — it is not an automatic allow and the individual judgment stands.',
      `活動模式：符合宣告名單／來源，批次因子 x${activity.batchFactor ?? 1}。` +
      '這只降低批次警戒，不是自動放行，個人判斷照常。'));
  } else if (activity.activityId) {
    lines.push(t(loc,
      'Activity mode: a window is declared but this join does not match it, so it is judged normally.',
      '活動模式：有宣告活動，但這個加入不符合名單／來源，照常判斷。'));
  }
  if (!lines.length) return null;
  return {
    name: t(loc, 'Batch context (baseline / activity)',
      '批次背景（基準線／活動）'),
    value: truncatePreservingWarnings(lines, 1000)
  };
}

function feedbackField(feedback, locale) {
  const loc = resolveLocale(locale);
  if (!feedbackComponents(feedback, loc)) return null;
  return {
    name: t(loc, 'Admin feedback (record only)', '管理員回饋（只記錄）'),
    value: t(loc,
      'Buttons below record your label for calibration only. They do ' +
      'not kick, ban, timeout, allow, or change any role — a human ' +
      'still decides and acts manually.',
      '下面按鈕只記錄你的標籤供校準，不會踢人、封鎖、禁言、放行或改' +
      '身分組——仍由人決定並手動處理。')
  };
}


export function buildCard(member, account, assessment, nowMs = Date.now(),
    passResult = null, locale = 'en') {
  const loc = resolveLocale(locale);
  const en = loc === 'en';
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
    const line = plainReason(asObject(reason), meta, loc);
    if (line && !seen.has(line)) { seen.add(line); reasonLines.push(`• ${line}`); }
    if (reasonLines.length >= 6) break;
  }
  if (meta.isBot) reasonLines.push(t(loc,
    '• This is a bot account (Discord flag); a bot flag is not authorization',
    '• 這是 bot 帳號（Discord 標記）；bot 標記不等於經過授權'));
  if (meta.pending === true) reasonLines.push(t(loc,
    '• Has not finished the server membership screening (pending)',
    '• 還沒完成伺服器的入群篩選（pending）'));
  // Bot-layer guards (audit round 3), enforced again at render time
  // so a caller that forgot them still cannot produce an "allow"
  // card for an unproven official-looking name or a degraded pass.
  const pass = passResult ?? safeAssessment.pass;
  const officialName = isOfficialImpersonationName(user.username)
    || isOfficialImpersonationName(user.global_name)
    || isOfficialImpersonationName(safeAccount.displayName);
  const passProven = pass?.status === 'verified' && pass?.degraded !== true
    && pass?.proofVerified !== false
    && pass?.officialNameWarning !== true;
  const officialUnproven = officialName && !passProven;
  // Priority, not reasonLines[8]: six engine reasons + bot +
  // pending lines would push this warning past the slice(0, 8)
  // below and drop it (written by Muse).
  const officialWarningLine = officialUnproven ? t(loc,
    '• Warning: the name looks official, but authorization is not proven; do not treat it as an official account and do not apply the “authorized AI” label',
    '• 警告：名字像官方，但授權沒有被證明，不要當官方帳號，也不要套用「授權 AI」標籤') : null;
  const reasons = truncatePreservingWarnings(
    reasonLines.slice(0, 8), 1000,
    officialWarningLine ? [officialWarningLine] : [])
    || t(loc,
      '• Not enough reason data: look manually first; do not act on the score alone.',
      '• 沒有足夠的理由資料：先人工看，不要只憑分數處置他。');
  // hasOwn: '__proto__' / 'constructor' are not actions.
  const rawActionKey = typeof safeAssessment.recommendedAction === 'string'
    && Object.hasOwn(ACTION_ZH, safeAssessment.recommendedAction)
    ? safeAssessment.recommendedAction : null;
  const ACTION_RANK = { allow: 0, challenge: 1, review: 2, block: 3 };
  let actionKey = rawActionKey;
  const floorAction = floor => {
    if (actionKey && ACTION_RANK[actionKey] < ACTION_RANK[floor]) {
      actionKey = floor;
    }
  };
  if (officialUnproven) floorAction('review');
  if (pass?.degraded === true) floorAction('review');
  if (pass && pass.status !== 'verified'
      && pass.recommendation === 'allow') floorAction('review');
  const batch = asObject(safeAssessment.batchCoordination);
  if (batch.flagged === true) {
    floorAction(batch.floorAction === 'review' ? 'review' : 'challenge');
  }
  const action = actionKey
    ? (en ? ACTION_EN[actionKey] : ACTION_ZH[actionKey])
    : t(loc, '⚪ Cannot tell — please check manually', '⚪ 無法判斷，請人工看');
  const passNotice = asObject(safeAssessment.passNotice);
  const noticeText = pickText(loc, passNotice.textEn, passNotice.textZh);
  const noticeLabel = pickText(
    loc, passNotice.memberLabelEn, passNotice.memberLabelZh);
  const noticeField = typeof noticeText === 'string'
    && noticeText
    ? {
        name: t(loc, 'Account-type note', '帳號類型提醒'),
        value: truncatePreservingWarnings([
          sanitize(noticeText, 400),
          ...(noticeLabel
            ? [t(loc,
                'Suggested label (admin applies it manually; the bot does not change nicknames/roles): ',
                '建議標籤（管理員自行套用，bot 不會改暱稱/身分組）：') +
              sanitize(noticeLabel, 200)] : [])
        ], 1000)
      } : null;
  const batchField = batch.flagged === true ? {
    name: t(loc, 'Batch-join alert (owner-independent)', '同批加入警示（不看主人是誰）'),
    value: truncatePreservingWarnings([
      sanitize(pickText(loc, batch.textEn, batch.textZh) ?? '', 400) ||
        t(loc,
          'The rate and traits of this batch of joins look coordinated; look at this batch together instead of allowing one by one.',
          '短時間內同批加入的速率與特徵像一起行動，請把這批人一起看，不要逐一放行。'),
      en
        ? 'Warning: this is a pattern alert at join time and caps at admin review — it ' +
          'never directly suggests blocking; normal accounts may be mixed in (for ' +
          'example, an admin adding several bots at once), so confirm one by one and ' +
          'do not punish the whole group.'
        : '注意：這是加入當下的模式警示，最高只到管理員親自看，不會直接建議阻擋；' +
          '群裡可能混著正常帳號（例如管理員一次加好幾個 bot），逐個確認、不要整群連坐。'
    ], 1000)
  } : null;
  const num = v => {
    const n = clampNum(v, 0, 100);
    return n == null ? t(loc, '?', '？') : String(Math.round(n));
  };
  const ageDays = clampNum(meta.accountAgeDays, 0, 36500);
  // A drifting clock must not crash the card: fall back to real now.
  const when = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15 ? nowMs : Date.now();
  let timestamp;
  try { timestamp = new Date(when).toISOString(); } catch { timestamp = new Date().toISOString(); }
  const recheck = asObject(safeAssessment.recheck);
  const titleSuffix = recheck.status === 'provisional'
    ? t(loc, ' (provisional)', '（暫定）')
    : recheck.status === 'rechecked'
      ? t(loc, ' (rechecked)', '（已複評）') : '';
  const components = feedbackComponents(safeAssessment.feedback, loc);
  return guardEmbedCard({
    embeds: [{
      title: sliceCodePoints(en
        ? `VERANTH suggestion: ${action}${titleSuffix}`
        : `VERANTH 建議：${action}${titleSuffix}`, 256),
      description: en
        ? `New member **${sanitize(safeAccount.displayName)}** (\`${sanitize(user.username)}\`) just joined.\n` +
          'This is shadow-only mode: the bot does not kick, block, or change roles; ' +
          'an admin makes the final call. The scores are a risk suggestion, not a ' +
          'verdict that “this is a fake account”.'
        : `新成員 **${sanitize(safeAccount.displayName)}**（\`${sanitize(user.username)}\`）剛加入。\n` +
          `這是只建議模式（shadow only）：bot 不會踢人、不會封鎖、不會改身分組，最後由管理員決定。` +
          `分數是風險建議，不是「他是假帳號」的宣判。`,
      color: actionKey ? ACTION_COLOR[actionKey] : 0x95a5a6,
      fields: [
        { name: t(loc, 'Trust score (0–100, higher is better)', '信任分數（0–100，越高越好）'), value: num(safeAssessment.trustScore), inline: true },
        { name: t(loc, 'How bot-like (0–100, higher is riskier)', '像機器人程度（0–100，越高越危險）'), value: num(safeAssessment.automationRisk), inline: true },
        { name: t(loc, 'Coordination risk (0–100, higher is riskier)', '一起行動風險（0–100，越高越危險）'), value: num(safeAssessment.coordinationRisk), inline: true },
        { name: t(loc, 'Confidence (higher = more sure; data is limited, so the ceiling is low)', '判斷把握（越高越有把握；資料有限，上限不高）'), value: num(safeAssessment.confidence), inline: true },
        { name: t(loc, 'Account age', '帳號年齡'), value: en ? `${ageDays == null ? '?' : Math.round(ageDays)} days` : `${ageDays == null ? '?' : Math.round(ageDays)} 天`, inline: true },
        { name: t(loc, 'Avatar / display name', '頭像／顯示名稱'), value: en ? `${meta.hasAvatar ? 'has avatar' : 'no avatar'} / ${meta.hasGlobalName ? 'has' : 'no'} display name` : `${meta.hasAvatar ? '有頭像' : '沒頭像'}／${meta.hasGlobalName ? '有' : '沒'}顯示名稱`, inline: true },
        { name: t(loc, 'This join wave', '這波加入'), value: sliceCodePoints(cohortContext(meta, loc), 1000) },
        { name: t(loc, 'Reasons (plain language)', '理由（白話）'), value: reasons },
        ...(recheckField(recheck, loc) ? [recheckField(recheck, loc)] : []),
        ...(batchContextField(safeAssessment.batchContext, loc)
          ? [batchContextField(safeAssessment.batchContext, loc)] : []),
        ...(noticeField ? [noticeField] : []),
        ...(batchField ? [batchField] : []),
        ...(feedbackField(safeAssessment.feedback, loc)
          ? [feedbackField(safeAssessment.feedback, loc)] : []),
        ...(passField(pass, loc) ? [passField(pass, loc)] : []),
        {
          name: t(loc, 'Admin next step (including appeal reminder)', '管理員下一步（含申訴提醒）'),
          value: actionKey
            ? (en ? NEXT_STEP_EN[actionKey] : NEXT_STEP_ZH[actionKey])
            : t(loc, NEXT_STEP_UNKNOWN_EN, NEXT_STEP_UNKNOWN)
        },
        {
          name: t(loc, 'Honest limits', '誠實限制'),
          value: en
            ? 'Only public join-time data is used (account age, join rhythm, name, avatar, ' +
              'and so on). Message content and IP/device are not visible, and who benefits ' +
              'cannot be measured — what cannot be measured is not faked, so confidence ' +
              'has a ceiling. Synthetic calibration is not real-world accuracy.'
            : '只用加入時的公開資料（帳號年齡、加入節奏、名字、頭像等）。' +
              '看不到訊息內容、IP／裝置，也量不到誰受益——量不到的就不假裝，所以把握有上限。' +
              '合成校準不代表真實準確率。'
        }
      ],
      footer: { text: t(loc,
        'VERANTH · suggestion only, no action taken · public join signals only',
        'VERANTH · 只建議不執行 · 資料只用公開加入訊號') },
      timestamp
    }],
    ...(components ? { components } : {}),
    allowed_mentions: { parse: [] }
  });
}

/**
 * Extra admin alert when same-owner pass joins cross the coordination
 * threshold (>=3 within ten minutes): the earlier joins may already
 * have been allowed one by one before the pattern was visible, so
 * name them (plain ids, no pings) for a retroactive look. Text only,
 * like every card: the bot takes no action itself.
 * alert: { coordinatedCount, earlierAgentIds, currentAgentId }
 */
export function buildPassCoordinationAlertCard(alert, nowMs = Date.now(),
    locale = 'en') {
  const loc = resolveLocale(locale);
  const en = loc === 'en';
  const safe = asObject(alert);
  const earlier = (Array.isArray(safe.earlierAgentIds)
    ? safe.earlierAgentIds : []).slice(0, 50)
    .map(id => sanitize(String(id), 32)).filter(Boolean);
  const current = sanitize(String(safe.currentAgentId ?? ''), 32);
  const total = count(safe.coordinatedCount) ?? (earlier.length + 1);
  const when = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15 ? nowMs : Date.now();
  let timestamp;
  try { timestamp = new Date(when).toISOString(); } catch { timestamp = new Date().toISOString(); }
  return guardEmbedCard({
    embeds: [{
      title: t(loc,
        'VERANTH Pass coordination alert: same-owner pass accounts joined together',
        'VERANTH Pass 協同警示：同主人的帶證帳號一起加入'),
      description: en
        ? ((sanitize(pickText(loc, safe.textEn, safe.textZh) ?? '', 300) ||
            `${total} same-owner pass accounts joined within ten minutes.`) + ' ' +
          'Each pass may be genuine; the problem is this coordinated pattern. ' +
          'Earlier joins may already have been allowed one by one — please look back ' +
          'at these accounts together, restrict first, and decide after confirming. ' +
          'This is shadow-only mode: the bot does not kick, block, or change roles.')
        : `十分鐘內已有 ${total} 個同主人的帶證帳號加入。每一張證可能都是真的，` +
          '有問題的是這個一起行動的模式。先前加入的帳號可能已逐一被放行，' +
          '請管理員回頭把這幾隻一起看、先限制，等確認後再決定。' +
          '這是只建議模式：bot 不會踢人、不會封鎖、不會改身分組。',
      color: 0xe67e22,
      fields: [
        {
          name: t(loc,
            'Joined earlier (may already be allowed — please look back)',
            '先前加入（可能已被放行，請回頭看）'),
          value: sliceCodePoints(
            earlier.length
              ? earlier.map(id => en ? `User ID ${id}` : `使用者 ID ${id}`).join('\n')
              : t(loc, '(no earlier accounts recorded)', '（沒有紀錄到先前帳號）'), 1000)
        },
        ...(current ? [{
          name: t(loc, 'Account that triggered this alert', '這次觸發警示的帳號'),
          value: en ? `User ID ${current}` : `使用者 ID ${current}`
        }] : []),
        {
          name: t(loc,
            'Suggested action (text only; an admin acts manually in Discord)',
            '建議動作（文字，管理員在 Discord 自行操作）'),
          value: en
            ? 'Restrict the accounts above together first and confirm one by one; ' +
              'normal accounts may be mixed in, so do not punish the whole group; ' +
              'record the reason and give an appeal route when you act.'
            : '把上面幾隻一起先限制並逐一確認；群裡可能混著正常帳號，不要整群連坐，' +
              '處置時記下理由並給申訴方法。'
        }
      ],
      footer: { text: t(loc,
        'VERANTH · suggestion only, no action taken · Pass coordination alert',
        'VERANTH · 只建議不執行 · Pass 協同警示') },
      timestamp
    }],
    allowed_mentions: { parse: [] }
  });
}

/**
 * Owner-independent batch alert (audit round 3, written by Muse):
 * rotating keys / splitting accounts across owners defeats same-owner
 * counting, so the join batch itself (rate + shared traits in ten
 * minutes) raises this alert when it crosses the threshold. Earlier
 * joins may already have been allowed one by one. Join traits alone
 * cap at admin review — this card never recommends block.
 * alert: { coordinatedCount, earlierAgentIds, currentAgentId, textZh }
 */
export function buildBatchCoordinationAlertCard(alert, nowMs = Date.now(),
    locale = 'en') {
  const loc = resolveLocale(locale);
  const en = loc === 'en';
  const safe = asObject(alert);
  const earlier = (Array.isArray(safe.earlierAgentIds)
    ? safe.earlierAgentIds : []).slice(0, 50)
    .map(id => sanitize(String(id), 32)).filter(Boolean);
  const current = sanitize(String(safe.currentAgentId ?? ''), 32);
  const total = count(safe.coordinatedCount) ?? (earlier.length + 1);
  const when = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15 ? nowMs : Date.now();
  let timestamp;
  try { timestamp = new Date(when).toISOString(); } catch { timestamp = new Date().toISOString(); }
  return guardEmbedCard({
    embeds: [{
      title: t(loc,
        'VERANTH batch-join alert: rate and traits look coordinated (owner-independent)',
        'VERANTH 同批加入警示：速率與特徵像一起行動（不看主人是誰）'),
      description: en
        ? (sanitize(pickText(loc, safe.textEn, safe.textZh) ?? '', 300) ||
            `${total} accounts joined in a batch pattern within ten minutes.`) +
          ' Rotating keys or splitting accounts across owners does not defeat this ' +
          'check, because it looks at join rate and shared traits, not owner identity. ' +
          'Earlier joins may already have been allowed one by one — please look back ' +
          'at this batch together. Join traits alone cap at admin review and never ' +
          'directly suggest blocking; this is shadow-only mode: the bot does not ' +
          'kick, block, or change roles.'
        : (sanitize(safe.textZh ?? '', 300) ||
            `十分鐘內已有 ${total} 個帳號以同批模式加入。`) +
          '換鑰匙或分給不同主人也擋不住這個判斷，因為它看的是加入速率與共同特徵，' +
          '不是主人身分。先前加入的帳號可能已逐一被放行，請管理員回頭把這批一起看。' +
          '純加入特徵最高只到管理員親自看，不直接建議阻擋；' +
          '這是只建議模式：bot 不會踢人、不會封鎖、不會改身分組。',
      color: 0xe67e22,
      fields: [
        {
          name: t(loc,
            'Joined earlier (may already be allowed — please look back)',
            '先前加入（可能已被放行，請回頭看）'),
          value: sliceCodePoints(
            earlier.length
              ? earlier.map(id => en ? `User ID ${id}` : `使用者 ID ${id}`).join('\n')
              : t(loc, '(no earlier accounts recorded)', '（沒有紀錄到先前帳號）'), 1000)
        },
        ...(current ? [{
          name: t(loc, 'Account that triggered this alert', '這次觸發警示的帳號'),
          value: en ? `User ID ${current}` : `使用者 ID ${current}`
        }] : []),
        {
          name: t(loc,
            'Suggested action (text only; an admin acts manually in Discord)',
            '建議動作（文字，管理員在 Discord 自行操作）'),
          value: en
            ? 'Restrict this batch together first and confirm one by one; normal ' +
              'accounts may be mixed in (for example, an admin adding several bots ' +
              'at once, or a community event joining in a batch), so do not punish ' +
              'the whole group; record the reason and give an appeal route when you act.'
            : '把上面這批一起先限制並逐一確認；群裡可能混著正常帳號' +
              '（例如管理員一次加好幾個 bot、社群活動整批加入），不要整群連坐，' +
              '處置時記下理由並給申訴方法。'
        }
      ],
      footer: { text: t(loc,
        'VERANTH · suggestion only, no action taken · Batch-join alert',
        'VERANTH · 只建議不執行 · 同批加入警示') },
      timestamp
    }],
    allowed_mentions: { parse: [] }
  });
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
export function buildBurstSummaryCard(summary, nowMs = Date.now(),
    locale = 'en') {
  const loc = resolveLocale(locale);
  const en = loc === 'en';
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
  const batchCoordinatedCount = count(safe.batchCoordinatedCount) ?? 0;
  const coordinated = safe.coordinated === true
    || coordinatedCount >= 3 || passCoordinatedCount >= 3
    || batchCoordinatedCount >= 3
    || (clampNum(safe.maxCoordinationRisk, 0, 100) ?? 0) >= 70;
  const windowSeconds = count(safe.windowSeconds);
  const countLines = en ? [
    `✅ Suggest allow: ${counts.allow}`,
    `🟡 Suggest extra verification first: ${counts.challenge}`,
    `🟠 Suggest an admin look personally: ${counts.review}`,
    `🔴 Block suggestion: ${counts.block}`,
    ...(counts.unknown > 0 ? [`⚪ Cannot tell: ${counts.unknown}`] : [])
  ] : [
    `✅ 建議放行 ${counts.allow} 人`,
    `🟡 建議先多驗證 ${counts.challenge} 人`,
    `🟠 建議管理員親自看 ${counts.review} 人`,
    `🔴 阻擋建議 ${counts.block} 人`,
    ...(counts.unknown > 0 ? [`⚪ 無法判斷 ${counts.unknown} 人`] : [])
  ];
  const warning = en
    ? 'Warning: this is one summary for a group; real people may be mixed in (for ' +
      'example a community event or a shared dorm/company network) — check one by ' +
      'one, do not punish the whole group; record the reason and give an appeal ' +
      'route when you act.'
    : '注意：這是一群人的一張摘要，群裡可能混著真人（例如社群活動、宿舍／公司共用網路），' +
      '請逐個看、不要整群連坐；處置時記下理由並給申訴方法。';
  return guardEmbedCard({
    embeds: [{
      title: sliceCodePoints(en
        ? (safe.overflow
          ? `VERANTH summary: card queue overflow — ${total} suggestion cards merged into this one`
          : `VERANTH join burst summary: ${total} joins merged into one card`)
        : (safe.overflow
          ? `VERANTH 摘要：貼卡排隊溢出，${total} 張建議卡合併成這一張`
          : `VERANTH 加入爆量摘要：${total} 人合併成一張卡`), 256),
      description: en
        ? (safe.overflow
          ? 'Joins came too fast and the card queue filled up, so the individual ' +
            'suggestion cards were merged into this summary instead of being ' +
            'silently dropped.\n'
          : `Too many people joined in a short time${windowSeconds ? ` (within about ${windowSeconds} seconds)` : ''}, ` +
            'so this batch is merged into one summary to avoid flooding; people ' +
            'from before the burst already have individual cards and are not ' +
            'repeated here.\n') +
          'This is shadow-only mode: the bot does not kick, block, or change ' +
          'roles; an admin makes the final call.'
        : (safe.overflow
            ? '加入太密集、貼卡排隊已滿，原本要逐張貼的建議卡合併成這張摘要，沒有被默默丟掉。\n'
            : `短時間內加入的人太多${windowSeconds ? `（約 ${windowSeconds} 秒內）` : ''}，` +
              '這批人合併成一張摘要，避免洗版；爆量開始前的人已有個別卡，不在這張重複。\n') +
          '這是只建議模式（shadow only）：bot 不會踢人、不會封鎖、不會改身分組，最後由管理員決定。',
      color: ACTION_COLOR[worst],
      fields: [
        {
          name: en
            ? `This batch: ${total} joins, by suggestion`
            : `這批共 ${total} 人，依建議分類`,
          value: truncatePreservingWarnings(countLines, 1000)
        },
        {
          name: t(loc, 'Suspected coordinated group', '疑似一起行動的群組'),
          value: en
            ? (coordinated
              ? `Yes: ${passCoordinatedCount >= 3
                ? `${passCoordinatedCount} same-owner pass accounts have joined; ` : ''}` +
                `${batchCoordinatedCount >= 3
                  ? `batch-join alert triggered (at least ${batchCoordinatedCount} batch-pattern accounts in ten minutes, even across rotated keys or different owners); ` : ''}` +
                `${coordinatedCount >= 3 ? `coordinated join group of at least ${coordinatedCount}; ` : ''}` +
                'the join pattern of this batch looks coordinated — please look at them together first.'
              : 'No clear coordinated group is visible in this batch yet (a crowd alone is not evidence); an admin should still spot-check.')
            : (coordinated
              ? `有：${passCoordinatedCount >= 3
                ? `同主人的帶證帳號已加入 ${passCoordinatedCount} 個；` : ''}` +
                `${batchCoordinatedCount >= 3
                  ? `同批加入警示已觸發（十分鐘內至少 ${batchCoordinatedCount} 個同批模式帳號，換鑰匙或分給不同主人也一樣）；` : ''}` +
                `${coordinatedCount >= 3 ? `一起加入的群組至少 ${coordinatedCount} 人；` : ''}` +
                '這批人的加入模式像約好一起來的，請優先一起看。'
              : '這批資料還看不出明確的協同群組（人多本身不算證據），仍請管理員抽看。')
        },
        {
          name: en
            ? `Sample names (up to 10 of ${total} joins)`
            : `名字範例（最多列 10 個，共 ${total} 人）`,
          value: truncatePreservingWarnings(
            sampleNames.length ? sampleNames
              : [t(loc, '(no names to list)', '（沒有可列的名字）')], 1000)
        },
        ...(recheckField(safe.recheck, loc)
          ? [recheckField(safe.recheck, loc)] : []),
        ...(batchContextField(safe.batchContext, loc)
          ? [batchContextField(safe.batchContext, loc)] : []),
        {
          name: t(loc, 'Admin next step (including appeal reminder)', '管理員下一步（含申訴提醒）'),
          value: truncatePreservingWarnings([
            en
              ? 'Start with the “admin review” group and confirm one by one whether this is an event, a shared network, or old friends arriving together.'
              : '先看「建議管理員親自看」那批，逐個確認是不是活動／共用網路／老朋友一起來。',
            warning
          ], 1000)
        },
        {
          name: t(loc, 'Honest limits', '誠實限制'),
          value: en
            ? 'This summary aggregates a burst, so individual reasons are merged; it ' +
              'uses only public join-time data and cannot see message content, ' +
              'IP/device, or who benefits. Synthetic calibration is not real-world accuracy.'
            : '摘要是爆量時的彙總，個別理由被合併了；只用加入時的公開資料，' +
              '看不到訊息內容、IP／裝置，也量不到誰受益。合成校準不代表真實準確率。'
        }
      ],
      footer: { text: t(loc,
        'VERANTH · suggestion only, no action taken · Burst summary',
        'VERANTH · 只建議不執行 · 爆量摘要') },
      timestamp
    }],
    allowed_mentions: { parse: [] }
  });
}

/**
 * Delayed-recheck update card (written by Muse): a cluster formed
 * after the provisional card, the suggestion escalated, or an
 * earlier warning should be downgraded/withdrawn because the group
 * now looks human. update: { outcome, stageLabel, accountId,
 * displayName, actionFrom, actionTo, coordinationFrom,
 * coordinationTo, coordinatedCount, earlierIds, feedback }
 */
export function buildRecheckUpdateCard(update, nowMs = Date.now(),
    locale = 'en') {
  const loc = resolveLocale(locale);
  const en = loc === 'en';
  const safe = asObject(update);
  const outcome = ['cluster-formed', 'escalated', 'downgrade', 'withdraw']
    .includes(safe.outcome) ? safe.outcome : 'escalated';
  const stage = sanitize(String(safe.stageLabel ?? ''), 40);
  const accountId = sanitize(String(safe.accountId ?? ''), 32);
  const name = sanitize(String(safe.displayName ?? ''), 60);
  const from = en ? (ACTION_EN[safe.actionFrom] ?? safe.actionFrom ?? '?')
    : (ACTION_ZH[safe.actionFrom] ?? safe.actionFrom ?? '?');
  const to = en ? (ACTION_EN[safe.actionTo] ?? safe.actionTo ?? '?')
    : (ACTION_ZH[safe.actionTo] ?? safe.actionTo ?? '?');
  const earlier = (Array.isArray(safe.earlierIds) ? safe.earlierIds : [])
    .slice(0, 20).map(id => sanitize(String(id), 32)).filter(Boolean);
  const when = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15
    ? nowMs : Date.now();
  let timestamp;
  try { timestamp = new Date(when).toISOString(); }
  catch { timestamp = new Date().toISOString(); }
  const titles = {
    'cluster-formed': t(loc,
      'VERANTH cluster update (rechecked): a coordinated group formed after the provisional card',
      'VERANTH 群集更新（已複評）：暫定卡之後形成了協同群集'),
    escalated: t(loc,
      'VERANTH recheck update: the suggestion escalated',
      'VERANTH 複評更新：建議升級'),
    downgrade: t(loc,
      'VERANTH recheck update: earlier warning downgraded',
      'VERANTH 複評更新：先前警示降級'),
    withdraw: t(loc,
      'VERANTH recheck update: earlier warning withdrawn',
      'VERANTH 複評更新：先前警示撤回')
  };
  const bodies = {
    'cluster-formed': t(loc,
      'At join time this looked individual; by this recheck the joins ' +
      'around it form a coordinated cluster. Earlier joins may already ' +
      'have been allowed one by one — please look back at the group ' +
      'together. Real people may be mixed in (a class or event also ' +
      'arrives as a group): check one by one, do not punish everyone.',
      '加入當下看起來像個人；到這次複評，周圍的加入已形成協同群集。' +
      '先前加入的人可能已逐一被放行，請回頭把這群人一起看。群裡可能' +
      '混著真人（班級／活動也會整群來）：逐個確認，不要整群連坐。'),
    escalated: t(loc,
      'The recheck found stronger batch evidence than the provisional ' +
      'card had. Please look again before allowing; this is still a ' +
      'suggestion, not a verdict.',
      '複評找到比暫定卡更強的批次證據。放行前請再看一次；這仍是建議，' +
      '不是宣判。'),
    downgrade: t(loc,
      'The group now looks more like real people arriving together ' +
      '(for example a class, orientation, or shared network), so the ' +
      'earlier warning is downgraded. If you already restricted anyone ' +
      'based on the provisional card, please reconsider and use the ' +
      'appeal route; do not keep a restriction the evidence no longer ' +
      'supports.',
      '這群人現在更像真人一起來（例如班級、迎新或共用網路），所以先前' +
      '警示降級。如果你已依暫定卡限制了任何人，請重新考慮並走申訴' +
      '管道；不要保留證據已不支持的限制。'),
    withdraw: t(loc,
      'The recheck no longer supports the earlier warning, so it is ' +
      'withdrawn. If you already restricted anyone based on the ' +
      'provisional card, please lift it and tell them; a withdrawn ' +
      'warning must not follow a real person around.',
      '複評已不支持先前警示，所以撤回。如果你已依暫定卡限制了任何人，' +
      '請解除並告訴他；撤回的警示不該跟著真人走。')
  };
  const components = feedbackComponents(safe.feedback, loc);
  return guardEmbedCard({
    embeds: [{
      title: sliceCodePoints(titles[outcome], 256),
      description: bodies[outcome] + t(loc,
        ' Shadow only: the bot does not kick, block, or change roles; an admin decides.',
        ' 只建議模式：bot 不會踢人、不會封鎖、不會改身分組，由管理員決定。'),
      color: outcome === 'withdraw' ? 0x2ecc71
        : outcome === 'downgrade' ? 0xf1c40f : 0xe67e22,
      fields: [
        {
          name: t(loc, 'Rechecked judgment (replaces provisional)',
            '已複評判斷（取代暫定）'),
          value: truncatePreservingWarnings([
            t(loc,
              `Stage: ${stage || 'delayed recheck'} after joining`,
              `階段：加入後 ${stage || '延遲複評'}`),
            ...(name || accountId ? [t(loc,
              `Account: ${name || '(name not stored)'} (User ID ${accountId || '?'})`,
              `帳號：${name || '（名字未保存）'}（使用者 ID ${accountId || '?'}）`)] : []),
            t(loc, `Suggestion: ${from} → ${to}`,
              `建議：${from} → ${to}`),
            t(loc,
              `Coordination risk: ${count(safe.coordinationFrom) ?? '?'} → ${count(safe.coordinationTo) ?? '?'}`,
              `一起行動風險：${count(safe.coordinationFrom) ?? '?'} → ${count(safe.coordinationTo) ?? '?'}`)
          ], 1000)
        },
        ...(earlier.length ? [{
          name: t(loc, 'Group members to look back at (ids only)',
            '請回頭看的群組成員（只有 ID）'),
          value: sliceCodePoints(earlier.map(id => t(loc,
            `User ID ${id}`, `使用者 ID ${id}`)).join('\n'), 1000)
        }] : []),
        ...(feedbackField(safe.feedback, loc)
          ? [feedbackField(safe.feedback, loc)] : []),
        {
          name: t(loc, 'Admin next step (including appeal reminder)',
            '管理員下一步（含申訴提醒）'),
          value: outcome === 'downgrade' || outcome === 'withdraw'
            ? t(loc,
              'Reconsider any restriction made from the provisional card, ' +
              'lift what the evidence no longer supports, and keep an appeal route open.',
              '重新考慮依暫定卡做的任何限制，解除證據已不支持的，並保留申訴管道。')
            : t(loc,
              'Look at the group together, confirm one by one whether this is an ' +
              'event, a shared network, or a coordinated farm; record the reason ' +
              'and give an appeal route when you act.',
              '把這群人一起看，逐個確認是活動、共用網路還是協同農場；處置時' +
              '記下理由並給申訴方法。')
        }
      ],
      footer: { text: t(loc,
        'VERANTH · suggestion only, no action taken · Delayed recheck (rechecked)',
        'VERANTH · 只建議不執行 · 延遲複評（已複評）') },
      timestamp
    }],
    ...(components ? { components } : {}),
    allowed_mentions: { parse: [] }
  });
}

/**
 * Deduped recheck summary: unchanged rechecks for one guild+stage
 * coalesce into ONE card (counts + capped sample ids), never one
 * card per join. summary: { stageLabel, total, unchanged, downgraded,
 * withdrawn, escalated, clusterFormed, sampleIds }
 */
export function buildRecheckSummaryCard(summary, nowMs = Date.now(),
    locale = 'en') {
  const loc = resolveLocale(locale);
  const safe = asObject(summary);
  const stage = sanitize(String(safe.stageLabel ?? ''), 40);
  const total = count(safe.total) ?? 0;
  const sample = (Array.isArray(safe.sampleIds) ? safe.sampleIds : [])
    .slice(0, 10).map(id => sanitize(String(id), 32)).filter(Boolean);
  const when = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15
    ? nowMs : Date.now();
  let timestamp;
  try { timestamp = new Date(when).toISOString(); }
  catch { timestamp = new Date().toISOString(); }
  const line = (enText, zhText, value) => t(loc,
    `${enText}: ${count(value) ?? 0}`, `${zhText}：${count(value) ?? 0}`);
  return guardEmbedCard({
    embeds: [{
      title: sliceCodePoints(t(loc,
        `VERANTH recheck summary (rechecked): ${total} joins rechecked${stage ? ` at ${stage}` : ''}`,
        `VERANTH 複評摘要（已複評）：${total} 個加入已複評${stage ? `（${stage}）` : ''}`), 256),
      description: t(loc,
        'Delayed rechecks with nothing material to report are summarized ' +
        'here instead of one card per join. Material changes (cluster ' +
        'formed, downgrade/withdraw) get their own update cards. Shadow ' +
        'only: a human decides.',
        '沒有重大變化的延遲複評彙總在這裡，不逐張貼卡。重大變化（群集' +
        '形成、降級／撤回）會另外貼更新卡。只建議不執行：人做決定。'),
      color: 0x95a5a6,
      fields: [
        {
          name: t(loc, 'Recheck outcomes', '複評結果'),
          value: [
            line('Unchanged', '沒變', safe.unchanged),
            line('Downgraded', '降級', safe.downgraded),
            line('Withdrawn', '撤回', safe.withdrawn),
            line('Escalated', '升級', safe.escalated),
            line('Cluster formed', '群集形成', safe.clusterFormed)
          ].join('\n')
        },
        ...(sample.length ? [{
          name: t(loc, 'Sample account ids (up to 10)',
            '帳號 ID 範例（最多 10 個）'),
          value: sliceCodePoints(sample.map(id => t(loc,
            `User ID ${id}`, `使用者 ID ${id}`)).join('\n'), 1000)
        }] : [])
      ],
      footer: { text: t(loc,
        'VERANTH · suggestion only, no action taken · Recheck summary (deduped)',
        'VERANTH · 只建議不執行 · 複評摘要（已去重）') },
      timestamp
    }],
    allowed_mentions: { parse: [] }
  });
}

/**
 * Random-audit card for an allowed account (written by Muse):
 * allowed accounts are the ones nobody looks at, so a sampled share
 * asks an admin for a label. Record only — the account stays allowed
 * whatever the admin clicks; sampling changes no access.
 * audit: { accountId, displayName, riskScore, feedback }
 */
export function buildAuditCard(audit, nowMs = Date.now(), locale = 'en') {
  const loc = resolveLocale(locale);
  const safe = asObject(audit);
  const accountId = sanitize(String(safe.accountId ?? ''), 32);
  const name = sanitize(String(safe.displayName ?? ''), 60);
  const when = Number.isFinite(nowMs) && Math.abs(nowMs) <= 8.64e15
    ? nowMs : Date.now();
  let timestamp;
  try { timestamp = new Date(when).toISOString(); }
  catch { timestamp = new Date().toISOString(); }
  const components = feedbackComponents(safe.feedback, loc);
  return guardEmbedCard({
    embeds: [{
      title: t(loc,
        'VERANTH random audit: an allowed account was sampled for an admin label',
        'VERANTH 隨機抽查：一個已放行帳號被抽中，請管理員標籤'),
      description: t(loc,
        'This account was suggested allow and randomly sampled so admins ' +
        'also label accounts the bot let through — otherwise misses are ' +
        'invisible. Please label it with the buttons below. Record only: ' +
        'the label changes nobody\u2019s access and takes no action.',
        '這個帳號被建議放行，並被隨機抽中，讓管理員也標籤 bot 放行的人' +
        '——不然漏判永遠看不見。請用下面按鈕標籤。只記錄：標籤不會改變' +
        '任何人的權限，也不會執行任何處置。'),
      color: 0x95a5a6,
      fields: [
        {
          name: t(loc, 'Sampled account', '被抽查帳號'),
          value: t(loc,
            `${name || '(name not stored)'} (User ID ${accountId || '?'})`,
            `${name || '（名字未保存）'}（使用者 ID ${accountId || '?'}）`)
        },
        ...(feedbackField(safe.feedback, loc)
          ? [feedbackField(safe.feedback, loc)] : [])
      ],
      footer: { text: t(loc,
        'VERANTH · suggestion only, no action taken · Random audit of allowed accounts',
        'VERANTH · 只建議不執行 · 放行者隨機抽查') },
      timestamp
    }],
    ...(components ? { components } : {}),
    allowed_mentions: { parse: [] }
  });
}
