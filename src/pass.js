// VERANTH Pass — Community Agent Pass core (written by Muse).
//
// Let AI agents enter human communities with accountability.
// 讓 AI 帶著責任，光明正大進社群。
//
// A pass proves AUTHORIZATION, not good behavior. Behavior is scored
// separately by the community / VERANTH engine and combined only at
// the recommendation step. Nothing here labels a pass holder with a
// character judgment; cards state facts (who is accountable, what the
// agent may and may not do, its behavior record, the recommendation)
// and a human admin always makes the final call. This module never
// kicks, bans, or enforces anything.
//
// Audit-hardened rules (do not weaken):
// - One pass = exactly one community, for every tier. The owner
//   issues one pass per community; that is what makes the pairwise
//   ownerRef sound. `ownerRef` must equal
//   derivePairwiseOwnerRef(ownerPublicKey, communityId); verification
//   recomputes it and fails on mismatch, so nobody can copy another
//   owner's ref or mint a fresh ref per pass to evade same-owner
//   grouping. Group coordinated passes by `ownerFingerprint`
//   (ownerKeyFingerprint of the owner public key), not by ownerRef.
// - Tier-3 `identityVerified:true` is only a claim until an attester
//   the community trusts has signed it (attestationSignature) and
//   the verifier passes that attester in `trustedAttesters`.
//   Unattested claims are worded as self-claimed everywhere, and the
//   official-announcements pack is never recommended `allow` without
//   a trusted attestation or explicit communityApprovedOfficial.
//   The attestation signature binds passId, agentId, agentPublicKey,
//   agentDisplayName, displayName, purpose, permissionPack (scope),
//   communityId, tier, ownerRef, attestationRef, the attester public
//   key, and an issued/expires window (expiry required, at most
//   90 days); an expired, transplanted (pack/name changed), or
//   mismatched attestation attests nothing. Signing requires the
//   exact pack and agent name. An official-looking name (official/
//   admin/system wording anywhere, e.g. x官方客服) with no trusted
//   attestation and no community approval is never recommended
//   allow, whatever the pack. (Written by Muse.)
// - Revocation records fail closed per record: a malformed record
//   (unknown fields, bad revokedAt, newline reason) or a future-dated
//   revokedAt still blocks the pass it names, with a loud warning,
//   without taking down verification of every other pass.
// - Verification results are branded (WeakMap) with the pass, action,
//   community, payload hash and time they were verified for.
//   recommendPassAction / formatPassAdminCard / formatPassMemberLabel
//   only grant "authorized" wording to a branded, fresh (<=5 min),
//   matching result. A plain pass object, a forged or deserialized
//   result, or a stale one is "authorization not proven".
// - New-pass observation is anchored on when the community first saw
//   the pass (`firstSeenAt`), not on the owner-chosen issuedAt:
//   backdating issuedAt cannot skip observation.
// - Proofs are bound to the exact pass payload (passPayloadHash),
//   are single-use (`consumedNonces` is required unless the caller
//   explicitly passes allowReplayUnsafe:true), and challenges live
//   at most five minutes. Challenge nonces are always fresh 32-byte
//   random values minted by createPassChallenge (never caller-
//   chosen). Verification is fail-closed by default (audit round 4,
//   written by Muse): `revocations` is REQUIRED (pass an empty
//   array when the community has none) and `issuedNonces` (the
//   challenges the community issued) is REQUIRED unless the caller
//   explicitly passes allowSelfMintedUnsafe:true; omitting either
//   can never produce a verified/allow result. passIds support
//   Chinese/special characters end to end (issue, revocation,
//   registry, state) with NFC matching.
// - Clock skew: a pass issuedAt up to 5 minutes in the future is
//   accepted (CLOCK_SKEW_MS) so a slightly fast owner clock does
//   not brick a fresh pass; anything further future is refused.
//   This 5-minute issuedAt skew needs documenting wherever pass
//   timestamps are explained (docs follow-up, written by Muse).
//
// PROTOTYPE KEY MANAGEMENT (same warning as src/agent.js): keys are
// generated and held by the caller. There is no issuer registry, key
// rotation service, HSM, transparency log, or hosted revocation
// service, and no central personal-data database: passes, revocations
// and behavior records stay with each community. The owner public key
// must reach the verifier through a channel the community already
// relies on (for tier 2, the binding to the owner's community
// account); a key that arrives together with the pass proves only
// self-consistency, which is exactly why self-issued passes are
// tier 1 with the lowest privileges. Challenge nonces must be stored
// by the community until they expire and consumed on first use, or a
// captured proof can be replayed inside its 5-minute window.
import {
  generateKeyPairSync, sign as cryptoSign, verify as cryptoVerify,
  randomUUID, randomBytes, createHash, createPublicKey, createPrivateKey
} from 'node:crypto';
import {
  isSafeIdentifier, isIsoTimestampString, snapshotObject,
  hasUnsafeTextChars, sanitizeErrorText
} from './validate.js';
import { canonicalJson } from './internal.js';

export const PASS_TYPE = 'community-agent-pass';
export const PASS_VERSION = 1;
export const PASS_DEFAULT_TTL_DAYS = 30;
export const PASS_MAX_TTL_DAYS = 90;
export const PASS_CHALLENGE_TTL_MS = 5 * 60000;
export const PASS_NEW_OBSERVATION_DAYS = 7;
export const PASS_ATTESTATION_MAX_TTL_DAYS = 90;

const SIGNING_DOMAIN = 'community-agent-pass.v1\n';
const PROOF_DOMAIN = 'community-agent-pass.proof.v1\n';
const ATTESTATION_DOMAIN = 'community-agent-pass.attestation.v1\n';
const CLOCK_SKEW_MS = 5 * 60000;
const CHALLENGE_FUTURE_SKEW_MS = 60000;
const BRAND_FRESH_MS = 5 * 60000;
const RENEW_GRACE_MS = 7 * 86400000;
// 90-day boundary tolerance (written by Muse): computing
// issuedAt=Date.now()-14d and expiresAt=Date.now()+76d in two calls
// lands a few ms over exactly 90 days and used to flake. A lifetime
// within 1s over the cap is clamped/accepted as exactly the cap;
// anything beyond is still refused.
const BOUNDARY_TOLERANCE_MS = 1000;
const MAX_ID = 128;
const MAX_TEXT = 200;
const MAX_REVOCATIONS = 100000;
const MAX_TRUSTED_ATTESTERS = 32;

/** Permission packs. Owners pick a pack, not individual switches.
 *  `minimumTier` is the lowest accountability tier that may hold it. */
export const PERMISSION_PACKS = Object.freeze({
  'public-qa': Object.freeze({
    id: 'public-qa',
    labelEn: 'Public Q&A', labelZh: '公開問答',
    allowed: Object.freeze(['public-reply', 'answer-when-mentioned']),
    prohibited: Object.freeze(['direct-message', 'post-links', 'proactive-mention']),
    rateLimitPerMinute: 2, minimumTier: 1
  }),
  'community-helper': Object.freeze({
    id: 'community-helper',
    labelEn: 'Community helper', labelZh: '社群助手',
    allowed: Object.freeze(['public-reply', 'answer-when-mentioned', 'post-links-public']),
    prohibited: Object.freeze(['direct-message', 'proactive-mention']),
    rateLimitPerMinute: 5, minimumTier: 2
  }),
  'official-announcements': Object.freeze({
    id: 'official-announcements',
    labelEn: 'Official announcements', labelZh: '官方公告',
    allowed: Object.freeze(['post-announcements', 'public-reply', 'post-links-public']),
    prohibited: Object.freeze(['direct-message']),
    rateLimitPerMinute: 1, minimumTier: 3
  })
});

/** Community presets. Admins pick one preset, not a wall of switches.
 *  A pass below `minimumTier` is not auto-blocked: it is restricted
 *  (or sent to review under `strict`) so tier 1 stays possible with
 *  fewer privileges instead of forcing identity disclosure. */
export const COMMUNITY_PRESETS = Object.freeze({
  open: Object.freeze({
    id: 'open', labelEn: 'Open community', labelZh: '開放社群',
    minimumTier: 1, restrictNewPasses: false
  }),
  general: Object.freeze({
    id: 'general', labelEn: 'General community', labelZh: '一般社群',
    minimumTier: 2, restrictNewPasses: true
  }),
  strict: Object.freeze({
    id: 'strict', labelEn: 'Strict community', labelZh: '嚴格社群',
    minimumTier: 2, restrictNewPasses: true
  })
});

export const PASS_REASON_CODES = Object.freeze([
  'pass-verified', 'pass-declared-only', 'pass-proof-missing',
  'pass-proof-invalid', 'pass-challenge-expired', 'pass-challenge-replayed',
  'pass-signature-invalid', 'pass-owner-key-missing', 'pass-owner-key-invalid',
  'pass-agent-mismatch', 'pass-owner-ref-mismatch',
  'pass-community-mismatch', 'pass-out-of-scope', 'pass-expired',
  'pass-revoked', 'pass-not-yet-valid', 'pass-malformed',
  'pass-options-malformed', 'pass-new-observation', 'pass-below-preset-tier',
  'pass-coordinated-risk', 'pass-behavior-violations',
  'pass-behavior-clean', 'pass-self-issued',
  'pass-identity-attested', 'pass-identity-self-claimed',
  'pass-official-unattested', 'pass-verification-unbranded',
  'pass-verification-stale', 'pass-replay-protection-missing',
  'pass-revocation-malformed', 'pass-revocation-future-dated',
  'pass-attestation-expired', 'pass-attestation-not-yet-valid',
  'pass-attester-key-invalid', 'pass-behavior-malformed',
  'pass-official-name-unattested', 'pass-challenge-not-issued',
  'pass-attestation-scope-unbound', 'pass-revocations-missing',
  'pass-issued-nonces-missing', 'pass-issued-challenge-unbound'
]);

const ACTION_LABELS = {
  'public-reply': ['reply in public', '公開回覆'],
  'answer-when-mentioned': ['answer when mentioned', '被標記時回答'],
  'post-links-public': ['post links in public channels', '在公開頻道貼連結'],
  'post-announcements': ['post announcements', '發布公告'],
  'direct-message': ['send direct messages', '私訊成員'],
  'post-links': ['post links', '貼連結'],
  'proactive-mention': ['proactively mention members', '主動標記成員']
};
const ALL_ACTIONS = Object.freeze(Object.keys(ACTION_LABELS));

// Canonical JSON is shared with src/agent.js via src/internal.js
// (one implementation, byte-identical signing output; written by
// Muse). `canonical` stays as the local alias at call sites.
const canonical = canonicalJson;
function payloadHash(payload) {
  return createHash('sha256').update(canonical(payload)).digest('hex');
}

// --- text / identifier hygiene -------------------------------------------
// Bidi isolates/controls, Arabic letter mark, variation selectors and
// Unicode tag characters can visually forge names and split one
// identity into two look-alikes; they never belong in pass text.
const EXTRA_UNSAFE_RE =
  /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u202a-\u202e\u2060-\u206f\u2800\u3164\ufe00-\ufe0f\uffa0\ufff0-\ufffb\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/u;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
// Obfuscated email / contact leaks (audit round 4, written by
// Muse): bob [at] example, bob (at) example, and the spelled-out
// "bob at example dot com" form are contact details too.
const OBFUSCATED_EMAIL_RE =
  /\uff20|\[\s*at\s*\]|\(\s*at\s*\)|\[\s*dot\s*\]|\(\s*dot\s*\)|\b[^\s@]+\s+at\s+[^\s@]+\s+(?:dot|\.)\s*[a-z]{2,}\b/i;
const MARKDOWN_RE = /[*_`~|<>[\]]/;
// PII shapes that must never ride in a name or purpose (audit
// round 4, written by Muse): dotted IPv4 (1.2.3.4, spaces around
// the dots included), dotted/spaced/dashed phone groups
// (0912.345.678), long digit runs, and email forms above.
const IPV4_RE = /\b\d{1,3}(?:\s*\.\s*\d{1,3}){3}\b/;
const PHONE_GROUP_RE = /\d{3,4}[\s.-]\d{3,4}[\s.-]\d{3,4}/;
// Bare domains are links too (v0.7.6 audit, written by Muse):
// evil.com/phish in a name or purpose linkifies in Discord with
// no scheme at all, so issuance refuses domain-shaped text with a
// common TLD. The TLD list keeps ordinary dotted words issuable
// (Node.js, Dr.Smith, mei.ling); the admin card additionally
// breaks ANY domain-shaped token at display time, so a TLD not
// listed here still cannot reach the card as a clickable link.
const BARE_DOMAIN_RE =
  /\b[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*\.(?:com|net|org|io|gg|me|co|xyz|top|site|online|click|link|app|dev|info|biz|cc|tv|ly|to|club|vip|pro|live|fun|store|tech|ai|gov|edu|mil|cn|tw|hk|jp|kr|uk|de|fr|ru|br|in|id|vn|th|ph|my|sg|au|ca|us|eu|su|pw|ws|mobi|name|asia|tel|sucks|gripe|security|protection)\b/i;
function hasPiiText(v) {
  return EMAIL_RE.test(v) || OBFUSCATED_EMAIL_RE.test(v) ||
    IPV4_RE.test(v) || PHONE_GROUP_RE.test(v) || /\d{7,}/.test(v) ||
    BARE_DOMAIN_RE.test(v);
}
// Lone surrogates are not valid text: they render as replacement
// glyphs, break Discord payloads, and split one identity into
// look-alikes. Refused everywhere pass text is accepted.
const LONE_SURROGATE_RE =
  /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;
const hasLoneSurrogate = v =>
  typeof v === 'string' && LONE_SURROGATE_RE.test(v);

// Official-name impersonation check — ONE shared normalization for
// the core and the bot card (audit round 4, written by Muse;
// bot/card.js imports isOfficialImpersonationName from here so the
// two can never disagree again). Guarantee scope (v0.7.6 audit,
// written by Muse): a name is flagged when, after NFKC folding,
// diacritic stripping, Cyrillic/Greek/Armenian/Latin look-alike
// (confusable) folding, leet folding, and removal of every
// symbol/punctuation/space, it contains one of the official-role
// terms below (English, Chinese traditional/simplified, Japanese,
// Korean, and the word for "official"/"administrator"/"moderator"/
// "customer service" in ~25 other languages), or a
// repeated-letter-squeezed form of one (offficial, staaff), or
// the standalone token mod/mods.
// Decorating an official name does not launder it: （官方）, ★官方,
// [ Official ], o.f.f.i.c.i.a.l, οfficial (Greek omicron), admιn
// (Greek iota), 0ff1c14l and Discord Staff all flag. This is a
// term list, not a proof: a novel synonym, a language not listed,
// or a visual trick outside the fold table can still slip through,
// which is why flagged-or-not only ever gates the unattested
// "allow" wording and a human admin still decides.
const CONFUSABLE_FOLD = {
  // Cyrillic look-alikes
  '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p',
  '\u0441': 'c', '\u0445': 'x', '\u0456': 'i', '\u0458': 'j',
  '\u04bb': 'h', '\u0455': 's', '\u0443': 'y', '\u0432': 'b',
  '\u043a': 'k', '\u043c': 'm', '\u043d': 'h', '\u0442': 't',
  '\u043f': 'n', '\u044f': 'r', '\u044d': 'e',
  // Greek look-alikes
  '\u03b1': 'a', '\u03b2': 'b', '\u03b3': 'r', '\u03b5': 'e',
  '\u03b7': 'n', '\u03b8': 'o', '\u03b9': 'i', '\u03ba': 'k',
  '\u03bc': 'u', '\u03bd': 'v', '\u03bf': 'o', '\u03c0': 'n',
  '\u03c1': 'p', '\u03c3': 'o', '\u03c4': 't', '\u03c5': 'u',
  '\u03c7': 'x', '\u03c9': 'w', '\u03c2': 'c', '\u03f2': 'c',
  '\u03f3': 'j',
  // Armenian look-alikes
  '\u0585': 'o', '\u0578': 'n', '\u057d': 'u',
  // Latin look-alikes that NFKC/diacritic stripping do not fold
  '\u0251': 'a', '\u0131': 'i', '\u0142': 'l', '\u00f8': 'o',
  '\u0111': 'd', '\u0127': 'h', '\u0167': 't', '\u0192': 'f',
  '\u0269': 'i', '\u0254': 'c', '\u0259': 'e',
  // Leet / symbol substitutions
  '0': 'o', '3': 'e', '4': 'a', '5': 's', '7': 't', '$': 's',
  '@': 'a', '\u20ac': 'e', '+': 't'
};
const CONFUSABLE_RE = new RegExp(
  '[' + Object.keys(CONFUSABLE_FOLD).join('') + ']', 'g');
/** Fold a name for comparison: NFKC (fullwidth Ｏｆｆｉｃｉａｌ ->
 *  Official), lowercase, strip diacritics (modérateur -> moderateur,
 *  επίσημος -> επισημος; NFC recomposition keeps Hangul syllables
 *  whole), then fold look-alike letters and leet. Ambiguous leet
 *  characters (1, !, | can each read as i or l: off1cial, adm!n,
 *  officia!) are left in place here and expanded into variants by
 *  normalizeNameVariants. Written by Muse. */
function foldNameText(name) {
  return name.normalize('NFKC').toLowerCase()
    .normalize('NFD').replace(/\p{Mn}/gu, '').normalize('NFC')
    .replace(CONFUSABLE_RE, ch => CONFUSABLE_FOLD[ch] ?? ch);
}
function normalizeNameVariants(name) {
  if (typeof name !== 'string') return [];
  const folded = foldNameText(name);
  // 1, ! and | are ambiguous leet (i or l): check every reading.
  const variants = new Set();
  for (const one of ['i', 'l']) for (const bang of ['i', 'l']) {
    for (const pipe of ['i', 'l']) {
      variants.add(folded.replace(/1/g, one).replace(/!/g, bang)
        .replace(/\|/g, pipe).replace(/[^\p{L}\p{N}]+/gu, ''));
    }
  }
  return [...variants];
}
/** Word tokens of a name (camelCase split, then folded), for the
 *  few role words that are only impersonation as a standalone word:
 *  "Mod Helper" and "DiscordMod" flag, "Modern Model" does not. */
function nameTokens(name) {
  if (typeof name !== 'string') return [];
  const spaced = name.normalize('NFKC')
    .replace(/([\p{Ll}\p{N}])([\p{Lu}])/gu, '$1 $2')
    .replace(/([\p{Lu}]+)([\p{Lu}][\p{Ll}])/gu, '$1 $2');
  return foldNameText(spaced).replace(/[1!|]/g, 'i')
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
// Impersonation terms ANYWHERE in the name count, not only as a
// prefix (written by Muse): xAdminx, myadminbot, thesystembot,
// helperadmin, Discord Staff, 客服中心, 版主助手, x官方客服,
// 系统管理员助手 (simplified Chinese), 公式サポート (Japanese),
// 공식 운영팀 (Korean), Equipo Oficial (Spanish) and Offizielles
// Team (German) are all official-looking. Terms are stored in
// their natural spelling and folded through the same pipeline as
// names, so a Russian/Greek/Arabic term still matches after
// look-alike folding. Ordinary-word exceptions (badminton contains
// "admin", systematic contains "system", Flagstaff/Stafford
// contain "staff", supporter/supportive contain "support",
// unverified contains "verified", 公式計算 is a math-formula
// helper) are removed first, so badmintonadmin, systematicadmin
// and 公式計算客服 still flag on what remains.
const IMPERSONATION_TERMS_RAW = [
  // Chinese (traditional + simplified)
  '系統', '系统', '管理員', '管理员', '管理者', '管理人', '官方',
  '客服', '版主', '版務', '版务', '管理團隊', '管理团队', '管理組',
  '管理组', '運營團隊', '运营团队', '運營', '运营', '技術支援',
  '技术支援', '支援中心', '支援團隊',
  // Trust & safety / security-team impersonation (red-team route
  // 3, written by Muse): "Discord Security", "Trust and Safety"
  // and their translations claim platform authority without using
  // the words official/admin/staff. Bare 安全/安全 alone does not
  // flag (an ordinary topic word); the team/center/account
  // compounds do.
  '信任與安全', '信任与安全', '信任和安全', '安全團隊', '安全团队',
  '資安團隊', '资安团队', '資訊安全團隊', '信息安全团队', '安全中心',
  '帳號安全', '账号安全', '帳戶安全', '账户安全', '平台安全',
  '社群安全團隊', '社区安全团队',
  // Japanese / Korean
  'システム', '公式', '運営', 'サポートチーム', 'カスタマーサポート',
  'オフィシャル', '安全チーム', 'セキュリティチーム',
  'トラストアンドセーフティ', '信頼と安全',
  '공식', '운영팀', '운영진', '운영자', '관리자', '시스템', '고객센터',
  '스태프', '모더레이터', '오피셜', '보안팀', '신뢰와안전', '안전팀',
  // English role words. Bare "support" does NOT flag ("Example
  // Support" is an ordinary organization name); support only
  // flags in role compounds (Customer Support, Support Team).
  'administrator', 'official', 'moderator', 'admin', 'system',
  'staff', 'helpdesk', 'servicedesk', 'customerservice',
  'customersupport', 'techsupport', 'supportteam', 'supportbot',
  'supportagent', 'supporthelper', 'supportcenter', 'supportcentre',
  'supportdesk', 'discordsupport',
  'verified', 'discordteam', 'discordmod', 'modteam', 'modbot',
  'modhelper', 'modonly',
  // Platform-authority compounds (red-team route 3, written by
  // Muse): Discord Security / Trust and Safety / Security Team
  // impersonate the platform without saying official or staff.
  // Bare "security", "safety", or "trust" does NOT flag (ordinary
  // topic words: "Security Helper", "Safety Tips"); the authority
  // compounds do, including Trust & Safety (normalized to
  // trustsafety) and T&S-style spacing variants.
  'discordsecurity', 'discordsafety', 'discordadmin',
  'discordtrustandsafety', 'discordtrustsafety',
  'trustandsafety', 'trustsafety', 'trustandsafetyteam',
  'securityteam', 'safetyteam', 'platformsecurity',
  'platformsafety', 'accountsecurity', 'communitysafetyteam',
  'moderationteam', 'discordmoderation', 'appealsteam',
  'sicherheits team', 'vertrauenundsicherheit',
  'confianceetsecurite', 'confianzayseguridad', 'fiduciaesicurezza',
  'segurancaeconfianca', 'veiligheidsteam', 'bezpieczenstwozespol',
  'довериеибезопасность', 'службабезопасности',
  'güvenlikekibi', 'ekipkeamanan', 'timkeamanan', 'độibảomật',
  'ทีมความปลอดภัย', 'सुरक्षाटीम', 'فريقالأمان', 'فريقالثقةوالأمان',
  // "official / administrator / moderator / customer-service" in
  // other languages (stems where the ending inflects)
  'oficial', 'administrador', 'moderador', 'sistema',
  'soportetecnico', 'suportetecnico',
  'offiziell', 'kundenservice', 'verwaltung',
  'officiel', 'administrateur', 'modérateur', 'serviceclient',
  'ufficiale', 'amministratore', 'moderatore', 'assistenzaclienti',
  'officieel', 'beheerder', 'systeem', 'klantenservice',
  'oficjaln', 'offisiell', 'virallinen', 'ylläpitäjä',
  'moderaattori', 'hivatalos', 'sistem', 'resmi', 'rasmi',
  'opisyal', 'yönetici', 'chínhthức', 'quảntrị', 'hệthống',
  'официальн', 'администратор', 'модератор', 'система',
  'службаподдержки', 'техподдержка', 'офіційн', 'адміністратор',
  'επίσημ', 'διαχειριστ',
  'ทางการ', 'ผู้ดูแล', 'แอดมิน',
  'आधिकारिक', 'प्रशासक',
  'رسمي', 'مشرف', 'إدارة', 'رسمی', 'سرکاری',
  'רשמי',
  'অফিসিয়াল', 'அதிகாரப்பூர்வ', 'అధికారిక', 'ಅಧಿಕೃತ',
  'ഔദ്യോഗിക', 'अधिकृत',
  'ოფიციალური', 'պաշտոնական', 'ресми'
];
const IMPERSONATION_EXCEPTIONS_RAW = [
  'systematically', 'systematic', 'badminton', 'flagstaff',
  'stafford', 'staffy', 'staffshire', 'supporter', 'supportive',
  'unverified', '公式計算', '公式集'
];
// Explicit disclaimers (unofficial / 非官方 / 非公式 / not official
// and the same in other languages) only clear a name when NOTHING
// official remains besides the disclaimer itself (audit round 4,
// written by Muse): "unofficial helper", 非官方小幫手 and
// Equipo Inoficial are honest disclaimer names and may be issued;
// "Official Support (unofficial)" and 官方客服（非官方） still
// claim official status and flag.
const DISCLAIMER_PHRASES_RAW = [
  'unofficial', 'notanofficial', 'notofficial', 'nonofficial',
  'notverified', '不是官方', '非官方', '非公式', '公式ではない',
  '公式じゃない', '비공식', 'inoficial', 'inoffiziell',
  'nonofficiel', 'inofficiel', 'uoffisiell', 'epävirallinen',
  'nemhivatalos', 'neoficial', 'gayriresmi', 'tidakresmi',
  'diopisyal'
];
const foldTerm = term =>
  foldNameText(term).replace(/[^\p{L}\p{N}]+/gu, '');
const IMPERSONATION_TERMS = [...new Set(
  IMPERSONATION_TERMS_RAW.map(foldTerm).filter(Boolean))];
const IMPERSONATION_EXCEPTIONS = [...new Set(
  IMPERSONATION_EXCEPTIONS_RAW.map(foldTerm).filter(Boolean))];
const DISCLAIMER_PHRASES = [...new Set(
  DISCLAIMER_PHRASES_RAW.map(foldTerm).filter(Boolean))];
/** Collapse repeated letters: offficiaaal -> oficial. Compared
 *  against squeezed terms/exceptions/disclaimers, so padding an
 *  official word with doubled letters does not launder it. */
const squeezeName = text => text.replace(/(.)\1+/gu, '$1');
const SQUEEZED_TERMS = [...new Set(IMPERSONATION_TERMS.map(squeezeName))];
const SQUEEZED_EXCEPTIONS = [...new Set(
  IMPERSONATION_EXCEPTIONS.map(squeezeName))];
const SQUEEZED_DISCLAIMERS = [...new Set(
  DISCLAIMER_PHRASES.map(squeezeName))];
function variantFlags(variant, terms, exceptions, disclaimers) {
  let rest = variant;
  for (const word of exceptions) rest = rest.split(word).join('');
  for (const phrase of disclaimers) rest = rest.split(phrase).join('');
  return terms.some(term => rest.includes(term));
}
// Length cap (red-team M2 Low, written by Muse): the folding
// pipeline below runs several normalizations plus a split/join per
// term over the whole string, so an unbounded name was a CPU
// amplifier (megabytes of padding, ~150 terms). No legitimate
// display name in this system exceeds 200 chars (MAX_TEXT / account
// displayName cap); 512 is generous headroom. Overlong names fail
// closed (flagged official-like) instead of being truncated, so
// padding an official word past the cap cannot launder it — the
// flag only ever gates the unattested "allow" wording and a human
// admin still decides.
const MAX_OFFICIAL_NAME_CHECK_LENGTH = 512;
export function isOfficialImpersonationName(name) {
  if (typeof name !== 'string' || !name) return false;
  if (name.length > MAX_OFFICIAL_NAME_CHECK_LENGTH) return true;
  const flagged = normalizeNameVariants(name).some(variant =>
    variantFlags(variant, IMPERSONATION_TERMS,
      IMPERSONATION_EXCEPTIONS, DISCLAIMER_PHRASES) ||
    variantFlags(squeezeName(variant), SQUEEZED_TERMS,
      SQUEEZED_EXCEPTIONS, SQUEEZED_DISCLAIMERS));
  if (flagged) return true;
  // Standalone "mod"/"mods" (moderator slang) only: substring
  // matching would flag modern/model/module.
  return nameTokens(name).some(token => {
    const squeezed = squeezeName(token);
    return squeezed === 'mod' || squeezed === 'mods';
  });
}
const isImpersonationName = isOfficialImpersonationName;
// Mass mentions, user/role/channel mention syntax, and Discord
// invite links never belong in a display/agent name (NFKC first, so
// fullwidth ＠ｅｖｅｒｙｏｎｅ is caught too). Written by Muse.
function hasMentionOrInvite(value) {
  if (typeof value !== 'string') return false;
  const folded = value.normalize('NFKC');
  return /@everyone|@here|<@[!&]?\d+>|<#\d+>/i.test(folded) ||
    /discord\s*\.\s*gg\b|discord(?:app)?\.com\/invite\b/i.test(folded);
}
const isId = v => isSafeIdentifier(v, MAX_ID) && !EXTRA_UNSAFE_RE.test(v) &&
  !EMAIL_RE.test(v) && !hasLoneSurrogate(v);
// passId full-character support (written by Muse): Chinese and other
// scripts, punctuation, internal spaces, and leading symbols such as
// -, @, %, = are all valid passIds. Only invisible/control/bidi/tag
// characters, surrounding whitespace, over-length, and (at issuance)
// email-shaped ids are refused. Revocation matching is NFC-based on
// BOTH sides, so a pass signed with an NFD passId is still revoked by
// the NFC spelling (and vice versa) — revocation never silently
// drops a passId it cannot spell in ASCII.
export const normalizePassId = v => (typeof v === 'string' ? v.normalize('NFC') : v);
export function isPassId(v, { forIssue = false } = {}) {
  if (typeof v !== 'string' || v.length === 0 || v.length > 512 ||
      [...v].length > MAX_ID || v.trim() !== v ||
      hasUnsafeTextChars(v) || EXTRA_UNSAFE_RE.test(v) ||
      hasLoneSurrogate(v)) return false;
  if (forIssue && (EMAIL_RE.test(v) || OBFUSCATED_EMAIL_RE.test(v))) {
    return false;
  }
  return true;
}
const isChallengeNonce = v => typeof v === 'string' &&
  /^[A-Za-z0-9_-]{43}$/.test(v) &&
  Buffer.from(v, 'base64url').length === 32 &&
  Buffer.from(v, 'base64url').toString('base64url') === v;
const isText = v => typeof v === 'string' && v.length > 0 &&
  v.length <= MAX_TEXT && v.trim() === v && !hasUnsafeTextChars(v) &&
  !EXTRA_UNSAFE_RE.test(v) && !hasLoneSurrogate(v);
/** Display names: plain text only, no markdown/HTML that could render
 *  as a link, badge or fake system notice in community clients. */
const isCleanName = v => isText(v) && !MARKDOWN_RE.test(v) &&
  !hasPiiText(v) && !hasMentionOrInvite(v);
function isCleanPurpose(v) {
  if (!isText(v) || hasPiiText(v)) return false; // email/IP/phone leaks
  if (hasMentionOrInvite(v)) return false; // no pings / invites in purpose
  if (/https?:\/\/|www\./i.test(v)) return false; // no links in purpose
  if (/[A-Za-z0-9+/=_-]{32,}/.test(v)) return false; // token-like blob
  return true;
}
/** Appeal route: a short plain label (no spaces, no markdown) such as
 *  `community-admin`, or one https:// URL. Nothing else — a free-text
 *  route is a phishing vector on the admin card. */
function isCleanAppealRoute(v) {
  if (!isText(v) || EMAIL_RE.test(v) || MARKDOWN_RE.test(v)) return false;
  if (v.startsWith('https://')) {
    try {
      const url = new URL(v);
      return url.protocol === 'https:' && !url.username && !url.password &&
        url.hostname.includes('.');
    } catch { return false; }
  }
  return !/\s/.test(v) && !/:\/\//.test(v);
}

/** Deep private-material scan (written by Muse): a private key
 *  buried at any nesting depth — a PEM string, or a
 *  private/secret/token/password/seed-shaped field name — makes the
 *  whole object malformed, not just the level that was checked.
 *  Bounded (depth/nodes) and cycle-safe; unreadable = malformed.
 *  Size caps run BEFORE any full scan (v0.7.6 audit, written by
 *  Muse): keys are enumerated with an early stop instead of
 *  Object.keys(), so a hostile pass object with millions of keys
 *  is refused after the first 65 instead of materializing the
 *  whole key list and child stack (measured 2.4s at 2M keys).
 *  Every child pushed counts against the node budget, so the
 *  stack itself can never grow past the budget either. A real
 *  pass object has at most 14 keys at any level; 64 is generous. */
const PRIVATE_FIELD_RE = /private|secret|token|password|seed/i;
const PEM_PRIVATE_KEY_RE = /-----BEGIN[^-]*PRIVATE KEY-----/i;
const MAX_SCAN_KEYS_PER_OBJECT = 64;
const MAX_SCAN_NODES = 2000;
function hasNestedPrivateMaterial(root) {
  try {
    const seen = new Set();
    const stack = [[root, 0]];
    let nodes = 1;
    while (stack.length) {
      const [current, depth] = stack.pop();
      if (depth > 12) return true;
      if (typeof current === 'string') {
        if (PEM_PRIVATE_KEY_RE.test(current)) return true;
        continue;
      }
      if (!current || typeof current !== 'object') continue;
      if (seen.has(current)) continue;
      seen.add(current);
      if (Array.isArray(current)) {
        // Bounded index scan WITHOUT reading .length: length-lying
        // proxies must not get a second length read here (the shape
        // checks cap known arrays by length themselves), and a huge
        // sparse array must stay cheap. Private material deeper in
        // an array is still caught by the unknown-field / type
        // checks on every known array field.
        for (let i = 0; i < 64; i += 1) {
          if (i in current) {
            if (++nodes > MAX_SCAN_NODES) return true;
            stack.push([current[i], depth + 1]);
          }
        }
        continue;
      }
      let keys = 0;
      for (const key in current) {
        if (!Object.prototype.hasOwnProperty.call(current, key)) continue;
        if (++keys > MAX_SCAN_KEYS_PER_OBJECT) return true;
        if (PRIVATE_FIELD_RE.test(key)) return true;
        if (++nodes > MAX_SCAN_NODES) return true;
        stack.push([current[key], depth + 1]);
      }
    }
    return false;
  } catch { return true; }
}

// --- timestamps ------------------------------------------------------------
const ISO_PARTS_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,9})?)?(Z|[+-]\d{2}:?\d{2})$/;
/** Strict ISO-8601: rejects overflow dates Date.parse would silently
 *  normalize (2026-02-31, 24:00, leap seconds, +99:99 offsets). */
function isStrictIsoTimestamp(v) {
  if (!isIsoTimestampString(v)) return false;
  const m = ISO_PARTS_RE.exec(v);
  if (!m) return false;
  const year = Number(m[1]); const month = Number(m[2]); const day = Number(m[3]);
  const hour = Number(m[4]); const minute = Number(m[5]);
  const second = m[6] === undefined ? 0 : Number(m[6]);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (day < 1 || day > daysInMonth[month - 1]) return false;
  if (m[7] !== 'Z') {
    const digits = m[7].slice(1).replace(':', '');
    if (Number(digits.slice(0, 2)) > 14 || Number(digits.slice(2)) > 59) {
      return false;
    }
  }
  return Number.isFinite(Date.parse(v));
}
function parseTime(v) {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    return isStrictIsoTimestamp(v) ? Date.parse(v) : NaN;
  }
  return NaN;
}

// --- bounded array snapshot -------------------------------------------------
/** Read `.length` exactly once and cap it BEFORE iterating, so sparse
 *  huge arrays and length-lying proxies cannot force a huge
 *  allocation. Returns a fresh dense array, or null when malformed. */
function snapshotArray(value, cap) {
  try {
    if (!Array.isArray(value)) return null;
    const length = value.length;
    if (!Number.isInteger(length) || length < 0 || length > cap) return null;
    const out = new Array(length);
    for (let i = 0; i < length; i += 1) out[i] = value[i];
    return out;
  } catch { return null; }
}

// --- Ed25519 keys -------------------------------------------------------------
function publicKeyToString(key) {
  if (typeof key === 'string') return key;
  return key.export({ type: 'spki', format: 'der' }).toString('base64url');
}
function publicKeyFromString(text) {
  return createPublicKey({
    key: Buffer.from(text, 'base64url'), type: 'spki', format: 'der'
  });
}
// Reject small-order / off-curve Ed25519 points: with a small-order
// agent key anyone can forge a "proof" without holding any private
// key. Checked with plain curve arithmetic: the point must be on the
// curve, canonically encoded, and [8]P must not be the identity.
const ED_P = (1n << 255n) - 19n;
const ED_D = (() => {
  const mod = (a) => ((a % ED_P) + ED_P) % ED_P;
  const inv = (a) => {
    let r = 1n; let b = mod(a); let e = ED_P - 2n;
    while (e > 0n) { if (e & 1n) r = (r * b) % ED_P; b = (b * b) % ED_P; e >>= 1n; }
    return r;
  };
  return mod(-121665n * inv(121666n));
})();
function isUsableEd25519Point(raw) {
  try {
    if (!Buffer.isBuffer(raw) || raw.length !== 32) return false;
    const mod = (a) => ((a % ED_P) + ED_P) % ED_P;
    const inv = (a) => {
      let r = 1n; let b = mod(a); let e = ED_P - 2n;
      while (e > 0n) { if (e & 1n) r = (r * b) % ED_P; b = (b * b) % ED_P; e >>= 1n; }
      return r;
    };
    const pow = (a, e) => {
      let r = 1n; let b = mod(a);
      while (e > 0n) { if (e & 1n) r = (r * b) % ED_P; b = (b * b) % ED_P; e >>= 1n; }
      return r;
    };
    let y = 0n;
    for (let i = 31; i >= 0; i -= 1) y = (y << 8n) | BigInt(raw[i]);
    const xSign = (y >> 255n) & 1n;
    y &= (1n << 255n) - 1n;
    if (y >= ED_P) return false; // non-canonical encoding
    const y2 = (y * y) % ED_P;
    const x2 = mod((y2 - 1n) * inv(ED_D * y2 + 1n));
    let x = pow(x2, (ED_P + 3n) / 8n);
    if ((x * x) % ED_P !== x2) {
      x = (x * pow(2n, (ED_P - 1n) / 4n)) % ED_P; // multiply by sqrt(-1)
      if ((x * x) % ED_P !== x2) return false; // not on the curve
    }
    if (x === 0n && xSign === 1n) return false; // invalid encoding
    if ((x & 1n) !== xSign) x = ED_P - x;
    const add = ([x1, y1], [x2p, y2p]) => {
      const t = mod(ED_D * x1 * x2p * y1 * y2p);
      return [
        mod((x1 * y2p + x2p * y1) * inv(1n + t)),
        mod((y1 * y2p + x1 * x2p) * inv(1n - t))
      ];
    };
    let point = [x, y];
    point = add(point, point);
    point = add(point, point);
    point = add(point, point); // [8]P
    return !(point[0] === 0n && point[1] === 1n);
  } catch { return false; }
}
const validKeyTextCache = new Set();
function validPublicKeyString(text) {
  if (typeof text !== 'string' || text.length < 40 || text.length > 200 ||
      !/^[A-Za-z0-9_-]+$/.test(text)) return false;
  if (validKeyTextCache.has(text)) return true;
  try {
    const key = publicKeyFromString(text);
    if (key.asymmetricKeyType !== 'ed25519' ||
        publicKeyToString(key) !== text) return false;
    const der = key.export({ type: 'spki', format: 'der' });
    if (!isUsableEd25519Point(der.subarray(der.length - 32))) return false;
    if (validKeyTextCache.size >= 1024) validKeyTextCache.clear();
    validKeyTextCache.add(text);
    return true;
  } catch { return false; }
}
/** Normalize a public key given as a KeyObject or base64url SPKI text.
 *  Returns { key, text } or null. Anything else (PEM, private keys,
 *  other algorithms, {key, dsaEncoding} wrappers) is rejected. */
function normalizePublicKey(value) {
  try {
    if (typeof value === 'string') {
      if (!validPublicKeyString(value)) return null;
      return { key: publicKeyFromString(value), text: value };
    }
    if (value && typeof value === 'object' && value.type === 'public' &&
        value.asymmetricKeyType === 'ed25519') {
      const text = publicKeyToString(value);
      if (!validPublicKeyString(text)) return null;
      return { key: value, text };
    }
    return null;
  } catch { return null; }
}
/** Require an Ed25519 private key (KeyObject or PEM). Returns
 *  { privateKey, publicKey, publicKeyText }; throws otherwise, so a
 *  pass can never be "Ed25519" in name but ECDSA/RSA in fact. */
function requireEd25519PrivateKey(value, label) {
  let privateKey = null;
  try {
    if (value && typeof value === 'object' && value.type === 'private') {
      privateKey = value;
    } else if (typeof value === 'string' || Buffer.isBuffer(value)) {
      privateKey = createPrivateKey(value);
    }
  } catch { privateKey = null; }
  if (!privateKey || privateKey.asymmetricKeyType !== 'ed25519') {
    throw new TypeError(`${label} requires an Ed25519 private key`);
  }
  const publicKey = createPublicKey(privateKey);
  return { privateKey, publicKey, publicKeyText: publicKeyToString(publicKey) };
}
function isCanonicalSignatureText(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{86}$/.test(v) &&
    Buffer.from(v, 'base64url').length === 64 &&
    Buffer.from(v, 'base64url').toString('base64url') === v;
}

/** Pairwise owner reference for the pass's one community: the same
 *  owner gets an unlinkable reference in every community, so passes
 *  cannot be used to stitch one person's identities across
 *  communities together. Verification recomputes this from the owner
 *  public key, so the ref cannot be copied or randomized. */
export function derivePairwiseOwnerRef(ownerPublicKey, communityId) {
  if (!isId(communityId)) {
    throw new TypeError('derivePairwiseOwnerRef requires a communityId');
  }
  const normalized = normalizePublicKey(ownerPublicKey);
  if (!normalized) {
    throw new TypeError('derivePairwiseOwnerRef requires an Ed25519 public key');
  }
  return 'owner_' + createHash('sha256')
    .update(`community-agent-pass.owner-ref.v1\0${communityId}\0${normalized.text}`)
    .digest('hex').slice(0, 32);
}

/** Stable grouping key for one owner key: sha256 hex of the SPKI
 *  base64url text. Communities group coordinated same-owner passes
 *  by this fingerprint (it is the same across that owner's passes
 *  in this community because the owner key is), never by ownerRef. */
export function ownerKeyFingerprint(ownerPublicKey) {
  let normalized = normalizePublicKey(ownerPublicKey);
  if (!normalized && ownerPublicKey && typeof ownerPublicKey === 'object' &&
      ownerPublicKey.type === 'private' &&
      ownerPublicKey.asymmetricKeyType === 'ed25519') {
    normalized = normalizePublicKey(createPublicKey(ownerPublicKey));
  }
  if (!normalized) {
    throw new TypeError('ownerKeyFingerprint requires an Ed25519 public key');
  }
  return createHash('sha256').update(normalized.text).digest('hex');
}

// --- identity attestation (written by Muse) ------------------------------
// The attester signs EXACTLY these fields; verification rebuilds the
// same object from the pass payload plus the candidate attester key,
// so swapping the agent key, purpose, community, tier, display name,
// agent display name, permission pack (scope), or expiry after
// attestation breaks the signature: an attestation for a helper pack
// can never be transplanted onto an official-announcements pass, and
// renaming the agent downgrades it to self-claimed. Both
// agentDisplayName and permissionPack are REQUIRED when signing —
// an attester must state the exact scope they are attesting.
// Attestations signed without them (pre-scope format) no longer
// verify as attested. Unknown fields are rejected everywhere an
// attestation is read. Written by Muse.
export const PASS_ATTESTATION_FIELDS = Object.freeze([
  'passId', 'agentId', 'agentPublicKey', 'agentDisplayName',
  'displayName', 'purpose', 'permissionPack',
  'communityId', 'tier', 'ownerRef', 'attestationRef', 'issuedAt',
  'expiresAt', 'attesterPublicKey'
]);
const ATTESTATION_SIGNED_FIELDS = PASS_ATTESTATION_FIELDS;

/** Validate + normalize attestation fields. Returns the signed-field
 *  object (timestamps as ISO strings, agent key as SPKI text) or
 *  throws TypeError. `attesterPublicKeyText` is the key that will
 *  sign / is claimed to have signed; it is part of the signed bytes. */
function normalizeAttestationFields(rawFields, attesterPublicKeyText) {
  if (!rawFields || typeof rawFields !== 'object' || Array.isArray(rawFields)) {
    throw new TypeError('identity attestation requires a fields object');
  }
  let fields;
  try {
    fields = snapshotObject(rawFields, 32, [...ATTESTATION_SIGNED_FIELDS]);
  } catch {
    throw new TypeError('identity attestation fields could not be read');
  }
  if (!fields) throw new TypeError('identity attestation has too many fields');
  for (const key of Object.keys(fields)) {
    if (!ATTESTATION_SIGNED_FIELDS.includes(key)) {
      throw new TypeError(
        `identity attestation unknown field "${sanitizeErrorText(String(key).slice(0, 64))}"`);
    }
  }
  const agentKey = normalizePublicKey(fields.agentPublicKey);
  if (!isPassId(fields.passId) || !isId(fields.agentId) || !agentKey ||
      !isCleanName(fields.agentDisplayName) ||
      !isCleanName(fields.displayName) || !isCleanPurpose(fields.purpose) ||
      !Object.prototype.hasOwnProperty.call(
        PERMISSION_PACKS, fields.permissionPack) ||
      !isId(fields.communityId) || fields.tier !== 3 ||
      !isId(fields.ownerRef) || !isId(fields.attestationRef)) {
    throw new TypeError(
      'identity attestation requires passId, agentId, agentPublicKey, ' +
      'agentDisplayName, displayName, purpose, permissionPack (the exact ' +
      'scope being attested), communityId, tier 3, ownerRef, and attestationRef');
  }
  if (fields.attesterPublicKey !== undefined &&
      fields.attesterPublicKey !== attesterPublicKeyText) {
    throw new TypeError(
      'identity attestation attesterPublicKey does not match the signing key');
  }
  for (const label of ['issuedAt', 'expiresAt']) {
    if (typeof fields[label] === 'string' &&
        !isStrictIsoTimestamp(fields[label])) {
      throw new TypeError(
        `identity attestation ${label} must be a strict ISO-8601 string`);
    }
  }
  const issuedAtMs = fields.issuedAt === undefined
    ? Date.now() : parseTime(fields.issuedAt);
  let expiresAtMs = fields.expiresAt === undefined
    ? issuedAtMs + PASS_ATTESTATION_MAX_TTL_DAYS * 86400000
    : parseTime(fields.expiresAt);
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs) ||
      expiresAtMs <= issuedAtMs) {
    throw new TypeError(
      'identity attestation requires expiresAt after issuedAt (expiry is required)');
  }
  if (expiresAtMs - issuedAtMs >
      PASS_ATTESTATION_MAX_TTL_DAYS * 86400000 + BOUNDARY_TOLERANCE_MS) {
    throw new TypeError(
      `identity attestation lifetime must not exceed ${PASS_ATTESTATION_MAX_TTL_DAYS} days`);
  }
  // Clamp the ms-boundary race to exactly the cap (see above). When
  // verifying an existing attestation whose signed expiresAt is a
  // few ms over, the caller passes the signed window; clamping here
  // would change the signed bytes, so verifyIdentityAttestation
  // checks the signature against the unclamped window first via
  // normalizeAttestationFields' `clampExpiry` opt-out below.
  if (expiresAtMs - issuedAtMs > PASS_ATTESTATION_MAX_TTL_DAYS * 86400000 &&
      attesterPublicKeyText !== null) {
    expiresAtMs = issuedAtMs + PASS_ATTESTATION_MAX_TTL_DAYS * 86400000;
  }
  return {
    passId: normalizePassId(fields.passId), agentId: fields.agentId,
    agentPublicKey: agentKey.text,
    agentDisplayName: fields.agentDisplayName.normalize('NFC'),
    displayName: fields.displayName.normalize('NFC'),
    purpose: fields.purpose.normalize('NFC'),
    permissionPack: fields.permissionPack,
    communityId: fields.communityId, tier: 3,
    ownerRef: fields.ownerRef, attestationRef: fields.attestationRef,
    issuedAt: new Date(issuedAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    attesterPublicKey: attesterPublicKeyText
  };
}
function attestationBytes(signedFields) {
  return Buffer.from(ATTESTATION_DOMAIN + canonical(signedFields));
}

/** Sign a tier-3 identity attestation. The attester (a party the
 *  community chooses to trust, e.g. the platform) signs
 *  PASS_ATTESTATION_FIELDS; the owner puts the returned signature in
 *  the pass as `attestationSignature` together with
 *  `attestationRef`, `attestationIssuedAt` and
 *  `attestationExpiresAt`, and verifiers list the attester's public
 *  key in `trustedAttesters`. Without that, identityVerified is a
 *  self-claim. Prefer createIdentityAttestation, which returns the
 *  whole attestation object (fields + signature) so the issued/
 *  expires window cannot be lost between signing and issuing. */
export function signIdentityAttestation(rawFields, attesterPrivateKey) {
  return createIdentityAttestation(rawFields, attesterPrivateKey).signature;
}

/** Create a complete identity attestation object:
 *  { type, version, ...PASS_ATTESTATION_FIELDS, signature }.
 *  This is the file shape `pass-cli attest` writes and
 *  `pass-cli issue --attestation` reads. Written by Muse. */
export function createIdentityAttestation(rawFields, attesterPrivateKey) {
  const attester = requireEd25519PrivateKey(
    attesterPrivateKey, 'createIdentityAttestation');
  const signed = normalizeAttestationFields(rawFields, attester.publicKeyText);
  const signature = cryptoSign(
    null, attestationBytes(signed), attester.privateKey).toString('base64url');
  return {
    type: 'community-agent-pass.identity-attestation', version: 1,
    ...signed, signature
  };
}

/** Check an attestation object against a supplied attester public
 *  key. Returns { valid, expired, code, text } and never throws on
 *  malformed input: unknown fields, a garbage signature, a key
 *  mismatch, a not-yet-valid window, or an expired window all come
 *  back valid:false. A valid result only proves the signature
 *  matches THIS key; whether the community trusts that key is the
 *  community's decision (trustedAttesters). Written by Muse. */
export function verifyIdentityAttestation(attestation, attesterPublicKey, rawOptions = {}) {
  const invalid = (code, text, expired = false) =>
    ({ valid: false, expired, code, text });
  try {
    // Strict options (red-team M2 residual): a typo'd `noww` must
    // not silently fall back to the wall clock. Key-capped
    // snapshot; unknown options are malformed, never ignored.
    if (!rawOptions || typeof rawOptions !== 'object' ||
        Array.isArray(rawOptions)) {
      return invalid('pass-attestation-malformed',
        'Attestation options must be an object.');
    }
    const options = snapshotObject(rawOptions, 8, ['now']);
    if (!options) {
      return invalid('pass-attestation-malformed',
        'Attestation options have too many fields.');
    }
    for (const key of Object.keys(options)) {
      if (key !== 'now') {
        return invalid('pass-attestation-malformed',
          `Unknown attestation option "${sanitizeErrorText(String(key).slice(0, 64))}".`);
      }
    }
    const now = options.now === undefined ? Date.now() : parseTime(options.now);
    if (!Number.isFinite(now)) {
      return invalid('pass-attestation-malformed', 'Attestation check time is invalid.');
    }
    const attester = normalizePublicKey(attesterPublicKey);
    if (!attester) {
      return invalid('pass-attester-key-invalid',
        'Attester public key is not a usable Ed25519 public key.');
    }
    if (!attestation || typeof attestation !== 'object' ||
        Array.isArray(attestation)) {
      return invalid('pass-attestation-malformed', 'Attestation must be an object.');
    }
    const allowed = ['type', 'version', ...ATTESTATION_SIGNED_FIELDS, 'signature'];
    const snap = snapshotObject(attestation, 32, allowed);
    if (!snap) return invalid('pass-attestation-malformed', 'Attestation has too many fields.');
    for (const key of Object.keys(snap)) {
      if (!allowed.includes(key)) {
        return invalid('pass-attestation-malformed',
          `Attestation has unknown field "${sanitizeErrorText(String(key).slice(0, 64))}".`);
      }
    }
    if ((snap.type !== undefined &&
          snap.type !== 'community-agent-pass.identity-attestation') ||
        (snap.version !== undefined && snap.version !== 1)) {
      return invalid('pass-attestation-malformed', 'Attestation type/version is not recognized.');
    }
    if (!isCanonicalSignatureText(snap.signature)) {
      return invalid('pass-attestation-malformed',
        'Attestation signature is not a canonical Ed25519 signature.');
    }
    let signed;
    try {
      const fieldSubset = {};
      for (const key of ATTESTATION_SIGNED_FIELDS) {
        if (snap[key] !== undefined) fieldSubset[key] = snap[key];
      }
      signed = normalizeAttestationFields(fieldSubset, attester.text);
    } catch (err) {
      return invalid('pass-attestation-malformed', err.message);
    }
    // normalizeAttestationFields defaults a missing window; an
    // attestation being CHECKED must carry its window explicitly.
    if (snap.issuedAt === undefined || snap.expiresAt === undefined) {
      return invalid('pass-attestation-malformed',
        'Attestation must carry issuedAt and expiresAt (expiry is required).');
    }
    const issuedAtMs = Date.parse(signed.issuedAt);
    const expiresAtMs = Date.parse(signed.expiresAt);
    if (issuedAtMs > now + CHALLENGE_FUTURE_SKEW_MS) {
      return invalid('pass-attestation-not-yet-valid',
        'Attestation issuedAt is in the future; it attests nothing yet.');
    }
    if (expiresAtMs <= now) {
      return invalid('pass-attestation-expired',
        'Attestation has expired; the identity claim is self-claimed until re-attested.',
        true);
    }
    let ok = false;
    try {
      ok = cryptoVerify(null, attestationBytes(signed), attester.key,
        Buffer.from(snap.signature, 'base64url'));
    } catch { ok = false; }
    if (!ok) {
      return invalid('pass-attestation-signature-invalid',
        'Attestation signature does not verify against the supplied attester public key.');
    }
    return {
      valid: true, expired: false, code: 'pass-identity-attested',
      text: 'Attestation signature verifies against the supplied attester ' +
        'public key (whether that key is trusted is the community\'s decision).'
    };
  } catch {
    return invalid('pass-attestation-malformed', 'Attestation could not be read.');
  }
}

/** Attester keypair helper. The private key stays in this closure. */
export function createPassAttester() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey,
    publicKeyText: publicKeyToString(publicKey),
    sign(fields) { return signIdentityAttestation(fields, privateKey); },
    attest(fields) { return createIdentityAttestation(fields, privateKey); }
  };
}

/** Owner keypair helper. The private key stays in this closure; the
 *  returned object can issue/renew/revoke but cannot leak the key by
 *  being logged or serialized. */
export function createPassOwner() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey,
    publicKeyText: publicKeyToString(publicKey),
    fingerprint: ownerKeyFingerprint(publicKey),
    ownerRefFor(communityId) { return derivePairwiseOwnerRef(publicKey, communityId); },
    issue(input) { return issuePass(input, privateKey); },
    renew(pass, options = {}) {
      // Bounded snapshot instead of spreading the caller's options
      // (red-team M2 residual): a spread enumerates/reads every
      // key and getter unbounded. renewPass re-checks unknown keys
      // and the key cap, so a snapshot failure forwards the
      // original object for its fail-closed verdict.
      let snap = null;
      try {
        if (options && typeof options === 'object' &&
            !Array.isArray(options)) {
          snap = snapshotObject(options, 16,
            ['ownerPrivateKey', 'ownerPublicKey', 'now', 'expiresAt',
             'revocations', 'passId', 'attestationRef',
             'attestationSignature', 'attestationIssuedAt',
             'attestationExpiresAt', 'attesterPublicKey']);
        }
      } catch { snap = null; }
      return renewPass(pass, snap
        ? { ...snap, ownerPrivateKey: privateKey, ownerPublicKey: publicKey }
        : options);
    },
    revoke(passId, reason) {
      return revokePass(passId, reason, ownerKeyFingerprint(publicKey));
    }
  };
}

/** Agent keypair helper. The agent private key proves, in real time,
 *  that the presenting account holds the key named in the pass; a
 *  screenshot or a copied pass file proves nothing. */
export function createPassAgent() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    publicKey,
    publicKeyText: publicKeyToString(publicKey),
    present(pass, challenge, options) {
      return presentPass(pass, challenge, privateKey, options);
    }
  };
}

const ISSUE_FIELDS = [
  'passId', 'agentId', 'agentDisplayName', 'agentPublicKey', 'purpose',
  'tier', 'ownerRef', 'displayName', 'identityVerified', 'attestationRef',
  'attestationSignature', 'attestationIssuedAt', 'attestationExpiresAt',
  'attesterPublicKey', 'issuerType', 'permissionPack', 'communities',
  'issuedAt', 'expiresAt', 'appealRoute'
];

/**
 * Issue a Community Agent Pass for exactly ONE community, signed by
 * the owner's Ed25519 key. Defaults: tier 2, 30-day expiry, public-qa
 * pack. `communities` must be a single-item array `[communityId]`
 * (issue one pass per community) and `ownerRef` must be
 * derivePairwiseOwnerRef(ownerPublicKey, communityId).
 * Tier-3 identityVerified:true additionally requires an explicit
 * passId, attestationRef, attestationSignature,
 * attestationIssuedAt and attestationExpiresAt (window at most
 * 90 days) from createIdentityAttestation over the bound fields.
 * Pass `attesterPublicKey` to have the signature checked at issue
 * time (a garbage or expired attestation then refuses issuance);
 * without it the claim is only checked by verifiers that trust an
 * attester, and stays self-claimed everywhere else.
 * Throws TypeError on any malformed or unknown field (fail closed).
 * A pass never carries a real name (except a voluntary tier-3
 * display name), email, IP, password/token, or private chats;
 * unknown fields — including PII-shaped ones — are rejected.
 */
export function issuePass(rawInput, ownerPrivateKey) {
  const owner = requireEd25519PrivateKey(ownerPrivateKey, 'issuePass');
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new TypeError('issuePass requires an input object');
  }
  let input;
  try { input = snapshotObject(rawInput, 64, ISSUE_FIELDS); } catch {
    throw new TypeError('issuePass input could not be read');
  }
  if (!input) throw new TypeError('issuePass input has too many fields');
  for (const key of Object.keys(input)) {
    if (!ISSUE_FIELDS.includes(key)) {
      throw new TypeError(`issuePass unknown field "${sanitizeErrorText(String(key).slice(0, 64))}"`);
    }
  }
  if (hasNestedPrivateMaterial(input)) {
    throw new TypeError(
      'issuePass input carries private-key material at some nesting depth; ' +
      'a pass only ever carries public material');
  }
  const tier = input.tier ?? 2;
  const packId = input.permissionPack ?? 'public-qa';
  const pack = Object.prototype.hasOwnProperty.call(PERMISSION_PACKS, packId)
    ? PERMISSION_PACKS[packId] : null;
  if (!pack) {
    throw new TypeError(
      `issuePass permissionPack must be one of ${Object.keys(PERMISSION_PACKS).join('|')}`);
  }
  if (![1, 2, 3].includes(tier)) {
    throw new TypeError('issuePass tier must be 1, 2, or 3');
  }
  if (tier < pack.minimumTier) {
    throw new TypeError(
      `issuePass pack "${packId}" requires accountability tier ${pack.minimumTier} or higher`);
  }
  // NFC-normalize human text + passId at issuance so one identity
  // cannot split into NFC/NFD look-alikes (written by Muse).
  for (const field of ['agentDisplayName', 'purpose', 'displayName']) {
    if (typeof input[field] === 'string') {
      input[field] = input[field].normalize('NFC');
    }
  }
  if (typeof input.passId === 'string') {
    input.passId = normalizePassId(input.passId);
  }
  if (!isId(input.agentId) || !isCleanName(input.agentDisplayName) ||
      !isCleanPurpose(input.purpose)) {
    throw new TypeError(
      'issuePass requires agentId, agentDisplayName, and a one-line purpose ' +
      '(no email addresses, links, phone numbers, or tokens)');
  }
  if (input.passId !== undefined &&
      !isPassId(input.passId, { forIssue: true })) {
    throw new TypeError(
      'issuePass passId must be a non-empty id string (Chinese and ' +
      'special characters are allowed; no invisible/control characters ' +
      'or email-shaped ids)');
  }
  const agentKey = normalizePublicKey(input.agentPublicKey);
  if (!agentKey) {
    throw new TypeError('issuePass requires the agent Ed25519 public key');
  }
  if (agentKey.text === owner.publicKeyText) {
    // Owner key == agent key collapses the two roles into one key
    // (audit round 4, written by Muse): whoever holds the agent
    // key could then issue/renew/revoke as the owner. Refused at
    // issuance, not merely warned about; generate a separate agent
    // keypair (createPassAgent / pass-cli keygen --role agent).
    throw new TypeError(
      'issuePass agentPublicKey must not be the owner public key: ' +
      'the agent key and the owner key must be different keys, or ' +
      'the agent could issue passes as its own owner');
  }
  const communities = snapshotArray(input.communities, 1);
  if (!communities || communities.length !== 1 || !isId(communities[0])) {
    throw new TypeError(
      'issuePass communities must name exactly one community, e.g. ' +
      'communities: ["discord-demo"]; issue one pass per community ' +
      '("any-participating" and multi-community passes do not exist)');
  }
  const communityId = communities[0];
  if (!isId(input.ownerRef)) {
    throw new TypeError(
      'issuePass requires a pairwise ownerRef (see derivePairwiseOwnerRef); ' +
      'never put a real name, email, or cross-community id here');
  }
  if (input.ownerRef !== derivePairwiseOwnerRef(owner.publicKey, communityId)) {
    throw new TypeError(
      'issuePass ownerRef must equal derivePairwiseOwnerRef(ownerPublicKey, ' +
      'communityId) for this pass\'s one community; copied or random refs are refused');
  }
  const issuerType = input.issuerType ??
    (tier === 1 ? 'self' : tier === 2 ? 'community-bound' : 'self');
  if (!['self', 'community-bound', 'attested-identity'].includes(issuerType)) {
    throw new TypeError('issuePass issuerType must be self|community-bound|attested-identity');
  }
  if (tier === 1 && issuerType !== 'self') {
    throw new TypeError('issuePass tier 1 is self-issued by definition');
  }
  if (tier === 2 && issuerType !== 'community-bound') {
    throw new TypeError(
      'issuePass tier 2 must be community-bound (bound to the owner account in that community)');
  }
  const identityVerified = input.identityVerified ?? false;
  if (typeof identityVerified !== 'boolean') {
    throw new TypeError('issuePass identityVerified must be a boolean');
  }
  if (tier !== 3 && (input.displayName !== undefined || identityVerified ||
      input.attestationRef !== undefined ||
      input.attestationSignature !== undefined ||
      input.attestationIssuedAt !== undefined ||
      input.attestationExpiresAt !== undefined ||
      input.attesterPublicKey !== undefined)) {
    throw new TypeError(
      'issuePass displayName/identityVerified exist only at tier 3 (voluntary public identity)');
  }
  if (tier === 3) {
    if (!isCleanName(input.displayName)) {
      throw new TypeError('issuePass tier 3 requires a voluntary displayName');
    }
    if (identityVerified &&
        (issuerType !== 'attested-identity' || !isId(input.attestationRef) ||
         !isCanonicalSignatureText(input.attestationSignature) ||
         input.passId === undefined ||
         !isStrictIsoTimestamp(input.attestationIssuedAt) ||
         !isStrictIsoTimestamp(input.attestationExpiresAt))) {
      throw new TypeError(
        'issuePass identityVerified requires issuerType attested-identity, an ' +
        'attestationRef, an explicit passId, an attestationSignature, and ' +
        'attestationIssuedAt/attestationExpiresAt (createIdentityAttestation); ' +
        'an unattested claim must stay identityVerified:false and is shown ' +
        'as self-claimed');
    }
    if (identityVerified) {
      const attIssuedMs = Date.parse(input.attestationIssuedAt);
      const attExpiresMs = Date.parse(input.attestationExpiresAt);
      if (attExpiresMs <= attIssuedMs ||
          attExpiresMs - attIssuedMs >
            PASS_ATTESTATION_MAX_TTL_DAYS * 86400000 +
              BOUNDARY_TOLERANCE_MS) {
        throw new TypeError(
          `issuePass attestation window must be positive and at most ${PASS_ATTESTATION_MAX_TTL_DAYS} days`);
      }
    }
  }
  if ((input.attestationRef !== undefined ||
       input.attestationSignature !== undefined ||
       input.attestationIssuedAt !== undefined ||
       input.attestationExpiresAt !== undefined ||
       input.attesterPublicKey !== undefined) && !identityVerified) {
    throw new TypeError(
      'issuePass attestation fields require identityVerified:true');
  }
  const attestedTier3 = tier === 3 && identityVerified;
  const officialLikeName = isImpersonationName(input.agentDisplayName) ||
    (tier === 3 && isImpersonationName(input.displayName));
  if (!attestedTier3 && officialLikeName) {
    throw new TypeError(
      'issuePass display names must not contain 系統/管理員/官方/System/' +
      'Admin/Official anywhere (x官方客服 counts) unless the tier-3 ' +
      'identity is attested');
  }
  if (attestedTier3 && officialLikeName &&
      input.attesterPublicKey === undefined) {
    // A garbage attestation signature must not mint an
    // official-looking tier-3 pass (audit round 4, written by
    // Muse): an official-like name is issued only when the
    // attestation signature is verified against a supplied
    // attesterPublicKey right here (the check below). Without the
    // key, the claim stays unverifiable at issuance and the
    // official name is refused; a non-official attested claim may
    // still issue and is judged by each verifier's trusted list.
    throw new TypeError(
      'issuePass an official-looking name with identityVerified:true ' +
      'requires attesterPublicKey so the attestation signature can ' +
      'be verified at issue time; a garbage attestation cannot mint ' +
      'an official-looking pass');
  }
  const appealRoute = input.appealRoute ?? 'community-admin';
  if (!isCleanAppealRoute(appealRoute)) {
    throw new TypeError(
      'issuePass appealRoute must be a short plain label (no spaces or ' +
      'markdown) or an https:// URL');
  }
  if ((typeof input.issuedAt === 'string' && !isStrictIsoTimestamp(input.issuedAt)) ||
      (typeof input.expiresAt === 'string' && !isStrictIsoTimestamp(input.expiresAt))) {
    throw new TypeError('issuePass timestamps must be strict ISO-8601 strings');
  }
  const issuedAtMs = input.issuedAt === undefined ? Date.now() : parseTime(input.issuedAt);
  let expiresAtMs = input.expiresAt === undefined
    ? issuedAtMs + PASS_DEFAULT_TTL_DAYS * 86400000
    : parseTime(input.expiresAt);
  if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs)) {
    throw new TypeError('issuePass requires valid issuedAt/expiresAt timestamps');
  }
  if (issuedAtMs > Date.now() + CLOCK_SKEW_MS) {
    throw new TypeError('issuePass issuedAt must not be in the future');
  }
  if (expiresAtMs <= issuedAtMs) {
    throw new TypeError('issuePass expiresAt must be after issuedAt');
  }
  if (expiresAtMs - issuedAtMs >
      PASS_MAX_TTL_DAYS * 86400000 + BOUNDARY_TOLERANCE_MS) {
    throw new TypeError(`issuePass lifetime must not exceed ${PASS_MAX_TTL_DAYS} days; renew instead`);
  }
  if (expiresAtMs - issuedAtMs > PASS_MAX_TTL_DAYS * 86400000) {
    expiresAtMs = issuedAtMs + PASS_MAX_TTL_DAYS * 86400000; // ms race clamp
  }
  if (attestedTier3 && input.attesterPublicKey !== undefined) {
    // Issue-time check (written by Muse): when the attester public
    // key is supplied, a garbage/expired/mismatched attestation
    // refuses issuance instead of printing as third-party verified.
    const check = verifyIdentityAttestation({
      type: 'community-agent-pass.identity-attestation', version: 1,
      passId: input.passId, agentId: input.agentId,
      agentPublicKey: agentKey.text,
      agentDisplayName: input.agentDisplayName,
      displayName: input.displayName,
      purpose: input.purpose, permissionPack: packId,
      communityId, tier: 3,
      ownerRef: input.ownerRef, attestationRef: input.attestationRef,
      issuedAt: input.attestationIssuedAt,
      expiresAt: input.attestationExpiresAt,
      attesterPublicKey: typeof input.attesterPublicKey === 'string'
        ? input.attesterPublicKey
        : normalizePublicKey(input.attesterPublicKey)?.text,
      signature: input.attestationSignature
    }, input.attesterPublicKey,
      { now: Math.max(issuedAtMs, Date.parse(input.attestationIssuedAt)) });
    if (!check.valid) {
      throw new TypeError(
        `issuePass attestation does not verify against the supplied ` +
        `attester public key (${check.code}: ${check.text}); refusing to ` +
        'issue it as an attested identity');
    }
  }
  const accountability = { tier, ownerRef: input.ownerRef, issuerType };
  if (tier === 3) {
    accountability.displayName = input.displayName;
    accountability.identityVerified = identityVerified;
    if (identityVerified) {
      accountability.attestationRef = input.attestationRef;
      accountability.attestationSignature = input.attestationSignature;
      accountability.attestationIssuedAt = input.attestationIssuedAt;
      accountability.attestationExpiresAt = input.attestationExpiresAt;
    }
  }
  const payload = {
    passId: input.passId ?? randomUUID(),
    agentId: input.agentId,
    agentDisplayName: input.agentDisplayName,
    agentPublicKey: agentKey.text,
    purpose: input.purpose,
    accountability,
    permissionPack: packId,
    allowedActions: [...pack.allowed],
    prohibitedActions: [...pack.prohibited],
    rateLimitPerMinute: pack.rateLimitPerMinute,
    communities: [communityId],
    issuedAt: new Date(issuedAtMs).toISOString(),
    expiresAt: new Date(expiresAtMs).toISOString(),
    appealRoute
  };
  const signature = cryptoSign(
    null, Buffer.from(SIGNING_DOMAIN + canonical(payload)), owner.privateKey
  ).toString('base64url');
  return {
    type: PASS_TYPE, version: PASS_VERSION,
    proofLevel: 'cryptographically-signed',
    payload,
    signature: { alg: 'Ed25519', value: signature }
  };
}

/** Revocation record for one pass. Communities keep their own list;
 *  there is no central registry to phone home to. Pass the owner's
 *  fingerprint (ownerKeyFingerprint) so the revocation cannot be
 *  replayed against a different owner's pass that happens to share
 *  the passId. createPassOwner().revoke does this automatically. */
export function revokePass(passId, reason = 'owner-revoked', ownerFingerprint) {
  // Any existing passId can be revoked, including Chinese/special/
  // email-shaped legacy ids: revocation must never refuse the id it
  // is meant to block (written by Muse).
  if (!isPassId(passId)) throw new TypeError('revokePass requires a passId');
  if (!isText(reason)) throw new TypeError('revokePass reason must be short text');
  const fingerprint = (ownerFingerprint && typeof ownerFingerprint === 'object')
    ? ownerFingerprint.ownerFingerprint : ownerFingerprint;
  if (fingerprint !== undefined &&
      (typeof fingerprint !== 'string' || !/^[0-9a-f]{64}$/.test(fingerprint))) {
    throw new TypeError('revokePass ownerFingerprint must be ownerKeyFingerprint output');
  }
  const record = {
    passId: normalizePassId(passId), reason,
    revokedAt: new Date().toISOString()
  };
  if (fingerprint !== undefined) record.ownerFingerprint = fingerprint;
  return record;
}

/**
 * Renewal is reissue: a fresh passId and window starting NOW (never
 * backdated), same accountability and pack. The old pass must verify
 * under the owner key first, so a tampered pass cannot be laundered
 * into a renewed one. `revocations` is REQUIRED (fail closed): a
 * revoked pass — including by owner-fingerprint entry — cannot be
 * renewed, and a pass expired more than 7 days ago cannot either;
 * issue a new one deliberately instead.
 * Renewal preserves the observation window: the bot/registry keys
 * firstSeen by agent + owner + community + agent key continuity, so
 * a renewed pass (new passId, same agent/owner/community/agent key)
 * keeps its firstSeenAt instead of restarting observation. A new
 * owner, agent key, or community does NOT inherit it.
 * Identity attestation fields are preserved, but the attestation
 * signature binds the OLD passId, so a renewed pass is self-claimed
 * until re-attested: pass `passId` (the new id) plus a fresh
 * `attestationSignature`/`attestationRef`/`attestationIssuedAt`/
 * `attestationExpiresAt` (and `attesterPublicKey` to have it checked
 * at renewal time) to renew attested.
 */
export function renewPass(pass, rawOptions = {}) {
  if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
    throw new TypeError('renewPass requires an options object');
  }
  const OPTION_FIELDS = [
    'ownerPrivateKey', 'ownerPublicKey', 'now', 'expiresAt', 'revocations',
    'passId', 'attestationRef', 'attestationSignature',
    'attestationIssuedAt', 'attestationExpiresAt', 'attesterPublicKey'
  ];
  let options;
  try {
    options = snapshotObject(rawOptions, 16, OPTION_FIELDS);
  } catch { throw new TypeError('renewPass options could not be read'); }
  if (!options) throw new TypeError('renewPass options have too many fields');
  for (const key of Object.keys(options)) {
    if (!OPTION_FIELDS.includes(key)) {
      throw new TypeError(
        `renewPass unknown option "${sanitizeErrorText(String(key).slice(0, 64))}" ` +
        '(issuedAt cannot be set: renewal starts now)');
    }
  }
  if (!options.ownerPrivateKey || !options.ownerPublicKey) {
    throw new TypeError('renewPass requires ownerPrivateKey and ownerPublicKey');
  }
  const owner = requireEd25519PrivateKey(options.ownerPrivateKey, 'renewPass');
  const ownerPublic = normalizePublicKey(options.ownerPublicKey);
  if (!ownerPublic || ownerPublic.text !== owner.publicKeyText) {
    throw new TypeError('renewPass ownerPublicKey must match the owner private key');
  }
  if (options.revocations === undefined) {
    throw new TypeError(
      'renewPass requires revocations (the community revocation list, ' +
      'possibly empty); renewal fails closed without it');
  }
  const now = options.now === undefined ? Date.now() : parseTime(options.now);
  if (!Number.isFinite(now) || now < 0) {
    throw new TypeError('renewPass now is not a valid timestamp');
  }
  const checked = readPass(pass);
  if (!checked.ok) throw new TypeError('renewPass pass is malformed');
  if (!verifyOwnerSignature(checked.payload, checked.signature, ownerPublic.key)) {
    throw new TypeError('renewPass pass signature does not verify under the owner key');
  }
  const p = checked.payload;
  if (p.accountability.ownerRef !==
      derivePairwiseOwnerRef(ownerPublic.key, p.communities[0])) {
    throw new TypeError('renewPass pass ownerRef does not bind to the owner key');
  }
  const revoked = snapshotRevocations(options.revocations, now);
  if (revoked === null) throw new TypeError('renewPass revocations are malformed');
  const blocking = findRevocation(
    revoked, p.passId, ownerKeyFingerprint(ownerPublic.key));
  if (blocking) {
    throw new TypeError(
      'renewPass cannot renew a revoked pass; issue a new one deliberately' +
      (blocking.warning ? ` (${blocking.warning})` : ''));
  }
  if (now > Date.parse(p.expiresAt) + RENEW_GRACE_MS) {
    throw new TypeError(
      'renewPass pass expired more than 7 days ago; issue a new one deliberately');
  }
  if (Date.parse(p.issuedAt) > now + CLOCK_SKEW_MS) {
    throw new TypeError('renewPass pass is not yet valid');
  }
  if (options.passId !== undefined &&
      normalizePassId(options.passId) === normalizePassId(p.passId)) {
    // Renewal is reissue under a FRESH passId (audit round 4,
    // written by Muse): reusing the old passId would let the old
    // attestation signature (which binds the passId) ride along as
    // if freshly attested, and would blur revocation/first-seen
    // identity between the old and new pass. Refused outright.
    throw new TypeError(
      'renewPass passId must be a fresh id, not the old passId: ' +
      'renewal is reissue, and reusing the old passId would carry ' +
      'the old attestation over without re-attesting');
  }
  return issuePass({
    // Attested passes need an explicit passId at issue; renewal
    // generates the fresh one (the preserved attestation signature
    // still binds the old passId until re-attested).
    passId: options.passId ??
      (p.accountability.identityVerified ? randomUUID() : undefined),
    agentId: p.agentId,
    agentDisplayName: p.agentDisplayName,
    agentPublicKey: p.agentPublicKey,
    purpose: p.purpose,
    tier: p.accountability.tier,
    ownerRef: p.accountability.ownerRef,
    displayName: p.accountability.displayName,
    identityVerified: p.accountability.identityVerified,
    attestationRef: options.attestationRef ?? p.accountability.attestationRef,
    attestationSignature:
      options.attestationSignature ?? p.accountability.attestationSignature,
    attestationIssuedAt:
      options.attestationIssuedAt ?? p.accountability.attestationIssuedAt,
    attestationExpiresAt:
      options.attestationExpiresAt ?? p.accountability.attestationExpiresAt,
    attesterPublicKey: options.attesterPublicKey,
    issuerType: p.accountability.issuerType,
    permissionPack: p.permissionPack,
    communities: p.communities,
    issuedAt: now,
    expiresAt: options.expiresAt,
    appealRoute: p.appealRoute
  }, owner.privateKey);
}

/** Community-issued challenge: one nonce, one community, one action,
 *  five minutes. The agent answers by signing it with its own key. */
export function createPassChallenge(rawInput = {}) {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new TypeError('createPassChallenge requires an input object');
  }
  let input;
  try {
    input = snapshotObject(rawInput, 16, ['communityId', 'action', 'now']);
  } catch { throw new TypeError('createPassChallenge input could not be read'); }
  if (!input) throw new TypeError('createPassChallenge input has too many fields');
  for (const key of Object.keys(input)) {
    if (!['communityId', 'action', 'now'].includes(key)) {
      throw new TypeError(
        `createPassChallenge unknown field "${sanitizeErrorText(String(key).slice(0, 64))}" ` +
        '(nonce cannot be chosen by the caller: the community mints ' +
        'a fresh 32-byte random nonce, so a proof cannot be pre-signed ' +
        'for a self-chosen nonce)');
    }
  }
  if (!isId(input.communityId)) {
    throw new TypeError('createPassChallenge requires a communityId');
  }
  if (!ALL_ACTIONS.includes(input.action)) {
    throw new TypeError(`createPassChallenge action must be one of ${ALL_ACTIONS.join('|')}`);
  }
  const now = input.now === undefined ? Date.now() : parseTime(input.now);
  if (!Number.isFinite(now) || now < 0) {
    throw new TypeError('createPassChallenge now is not a valid timestamp');
  }
  const nonce = randomBytes(32).toString('base64url');
  return {
    type: 'community-agent-pass.challenge',
    nonce, communityId: input.communityId, action: input.action,
    issuedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + PASS_CHALLENGE_TTL_MS).toISOString()
  };
}

function proofBytes(fields) {
  return Buffer.from(PROOF_DOMAIN + canonical(fields));
}

/**
 * Agent-side answer to a challenge. Only the holder of the agent
 * private key named in the pass can produce this, and only for a
 * live challenge in the pass's one community for an allowed action:
 * presentPass refuses expired/future challenges, other communities,
 * prohibited actions, an expired pass, and any key that is not the
 * pass's Ed25519 agent key (no signing-oracle use). The proof is
 * bound to the exact payload via passPayloadHash.
 * options: { now } (defaults to Date.now()).
 */
export function presentPass(pass, challenge, agentPrivateKey, rawOptions = {}) {
  const agent = requireEd25519PrivateKey(agentPrivateKey, 'presentPass');
  const checked = readPass(pass);
  if (!checked.ok) throw new TypeError('presentPass pass is malformed');
  if (agent.publicKeyText !== checked.payload.agentPublicKey) {
    throw new TypeError(
      'presentPass agent key does not match the agentPublicKey named in the pass');
  }
  if (!challenge || typeof challenge !== 'object' || Array.isArray(challenge)) {
    throw new TypeError('presentPass requires a challenge object');
  }
  let ch;
  try {
    // Known-fields-only (red-team M2 residual): unknown challenge
    // fields were already ignored; never enumerate a presented
    // challenge object to find them. Every known field is still
    // shape/window/community/action-checked below.
    ch = snapshotObject(challenge, 16,
      ['type', 'nonce', 'communityId', 'action', 'issuedAt', 'expiresAt'],
      { knownOnly: true });
  } catch { throw new TypeError('presentPass challenge could not be read'); }
  if (!ch || ch.type !== 'community-agent-pass.challenge' ||
      !isChallengeNonce(ch.nonce) ||
      !isId(ch.communityId) || !ALL_ACTIONS.includes(ch.action) ||
      !isStrictIsoTimestamp(ch.issuedAt) || !isStrictIsoTimestamp(ch.expiresAt)) {
    throw new TypeError('presentPass challenge is malformed');
  }
  let options = {};
  if (rawOptions && typeof rawOptions === 'object' && !Array.isArray(rawOptions)) {
    try { options = snapshotObject(rawOptions, 8, ['now']); } catch {
      throw new TypeError('presentPass options could not be read');
    }
    // Key-cap overflow fails closed instead of silently dropping
    // every option (including a typo'd one) and using defaults.
    if (!options) throw new TypeError('presentPass options have too many fields');
    for (const key of Object.keys(options)) {
      if (key !== 'now') {
        throw new TypeError(`presentPass unknown option "${sanitizeErrorText(String(key).slice(0, 64))}"`);
      }
    }
  } else if (rawOptions !== undefined && rawOptions !== null) {
    throw new TypeError('presentPass options must be an object');
  }
  const now = options.now === undefined ? Date.now() : parseTime(options.now);
  if (!Number.isFinite(now) || now < 0) {
    throw new TypeError('presentPass now is not a valid timestamp');
  }
  const challengeIssuedMs = Date.parse(ch.issuedAt);
  const challengeExpiresMs = Date.parse(ch.expiresAt);
  if (challengeExpiresMs <= challengeIssuedMs ||
      challengeExpiresMs - challengeIssuedMs > PASS_CHALLENGE_TTL_MS) {
    throw new TypeError('presentPass challenge window is malformed');
  }
  if (challengeIssuedMs > now + CHALLENGE_FUTURE_SKEW_MS) {
    throw new TypeError('presentPass challenge is dated in the future');
  }
  if (challengeExpiresMs <= now) {
    throw new TypeError('presentPass challenge has expired; ask for a fresh one');
  }
  if (ch.communityId !== checked.payload.communities[0]) {
    throw new TypeError(
      'presentPass challenge community is not this pass\'s one community');
  }
  if (!checked.payload.allowedActions.includes(ch.action) ||
      checked.payload.prohibitedActions.includes(ch.action)) {
    throw new TypeError(
      `presentPass action "${ch.action}" is not allowed by this pass`);
  }
  if (Date.parse(checked.payload.expiresAt) <= now) {
    throw new TypeError('presentPass pass has expired; renewal is reissue');
  }
  if (Date.parse(checked.payload.issuedAt) > now + CLOCK_SKEW_MS) {
    throw new TypeError('presentPass pass is not yet valid');
  }
  const fields = {
    passId: checked.payload.passId,
    agentId: checked.payload.agentId,
    communityId: ch.communityId,
    action: ch.action,
    nonce: ch.nonce,
    challengeIssuedAt: ch.issuedAt,
    challengeExpiresAt: ch.expiresAt,
    passPayloadHash: payloadHash(checked.payload)
  };
  const signature = cryptoSign(
    null, proofBytes(fields), agent.privateKey).toString('base64url');
  return { ...fields, signature: { alg: 'Ed25519', value: signature } };
}

const PAYLOAD_FIELDS = [
  'passId', 'agentId', 'agentDisplayName', 'agentPublicKey', 'purpose',
  'accountability', 'permissionPack', 'allowedActions', 'prohibitedActions',
  'rateLimitPerMinute', 'communities', 'issuedAt', 'expiresAt', 'appealRoute'
];
const ACCOUNTABILITY_FIELDS = [
  'tier', 'ownerRef', 'issuerType', 'displayName', 'identityVerified',
  'attestationRef', 'attestationSignature', 'attestationIssuedAt',
  'attestationExpiresAt'
];

/** Snapshot + shape-check a pass exactly once. Unknown fields anywhere
 *  (including PII-shaped extras) make it malformed, never ignored.
 *  Array lengths are capped before any iteration. */
function readPass(pass) {
  try {
    if (!pass || typeof pass !== 'object' || Array.isArray(pass)) return { ok: false };
    if (hasNestedPrivateMaterial(pass)) return { ok: false };
    const outer = snapshotObject(pass, 16,
      ['type', 'version', 'proofLevel', 'payload', 'signature']);
    if (!outer) return { ok: false };
    if (outer.proofLevel === 'self-declared' || !outer.signature || !outer.payload) {
      // Known-fields-only (red-team M2 residual): a declared
      // payload is attacker-presented and earns no protection;
      // only known fields are read/echoed, unknown fields are
      // never enumerated.
      const p = (outer.payload && typeof outer.payload === 'object' &&
        !Array.isArray(outer.payload))
        ? snapshotObject(outer.payload, 32, PAYLOAD_FIELDS,
            { knownOnly: true }) : null;
      return { ok: false, declared: true, payload: p };
    }
    for (const key of Object.keys(outer)) {
      if (!['type', 'version', 'proofLevel', 'payload', 'signature'].includes(key)) {
        return { ok: false };
      }
    }
    if (outer.type !== PASS_TYPE || outer.version !== PASS_VERSION ||
        outer.proofLevel !== 'cryptographically-signed' ||
        typeof outer.payload !== 'object' || Array.isArray(outer.payload) ||
        typeof outer.signature !== 'object' || Array.isArray(outer.signature)) {
      return { ok: false };
    }
    const payload = snapshotObject(outer.payload, 32, PAYLOAD_FIELDS);
    const signature = snapshotObject(outer.signature, 8, ['alg', 'value']);
    if (!payload || !signature) return { ok: false };
    for (const key of Object.keys(payload)) {
      if (!PAYLOAD_FIELDS.includes(key)) return { ok: false };
    }
    for (const key of Object.keys(signature)) {
      if (!['alg', 'value'].includes(key)) return { ok: false };
    }
    if (!payload.accountability || typeof payload.accountability !== 'object' ||
        Array.isArray(payload.accountability)) return { ok: false };
    const accountability = snapshotObject(
      payload.accountability, 16, ACCOUNTABILITY_FIELDS);
    if (!accountability) return { ok: false };
    for (const key of Object.keys(accountability)) {
      if (!ACCOUNTABILITY_FIELDS.includes(key)) return { ok: false };
    }
    payload.accountability = accountability;
    payload.allowedActions = snapshotArray(payload.allowedActions, 16);
    payload.prohibitedActions = snapshotArray(payload.prohibitedActions, 16);
    payload.communities = snapshotArray(payload.communities, 1);
    const pack = Object.prototype.hasOwnProperty.call(
      PERMISSION_PACKS, payload.permissionPack)
      ? PERMISSION_PACKS[payload.permissionPack] : null;
    const sameList = (a, b) => Array.isArray(a) && a.length === b.length &&
      a.every((v, i) => v === b[i]);
    if (!pack ||
        !isPassId(payload.passId) || !isId(payload.agentId) ||
        !isCleanName(payload.agentDisplayName) ||
        !isCleanPurpose(payload.purpose) ||
        !validPublicKeyString(payload.agentPublicKey) ||
        ![1, 2, 3].includes(accountability.tier) ||
        accountability.tier < pack.minimumTier ||
        !isId(accountability.ownerRef) ||
        !['self', 'community-bound', 'attested-identity'].includes(accountability.issuerType) ||
        (accountability.tier === 1 && accountability.issuerType !== 'self') ||
        (accountability.tier === 2 && accountability.issuerType !== 'community-bound') ||
        !sameList(payload.allowedActions, pack.allowed) ||
        !sameList(payload.prohibitedActions, pack.prohibited) ||
        payload.rateLimitPerMinute !== pack.rateLimitPerMinute ||
        !Array.isArray(payload.communities) ||
        payload.communities.length !== 1 || !isId(payload.communities[0]) ||
        !isStrictIsoTimestamp(payload.issuedAt) ||
        !isStrictIsoTimestamp(payload.expiresAt) ||
        !isCleanAppealRoute(payload.appealRoute) ||
        signature.alg !== 'Ed25519' ||
        !isCanonicalSignatureText(signature.value)) {
      return { ok: false, payload };
    }
    if (accountability.tier !== 3 &&
        (accountability.displayName !== undefined ||
         accountability.identityVerified !== undefined ||
         accountability.attestationRef !== undefined ||
         accountability.attestationSignature !== undefined ||
         accountability.attestationIssuedAt !== undefined ||
         accountability.attestationExpiresAt !== undefined)) {
      return { ok: false, payload };
    }
    if (accountability.tier === 3) {
      if (!isCleanName(accountability.displayName) ||
          typeof accountability.identityVerified !== 'boolean' ||
          (accountability.identityVerified &&
            (accountability.issuerType !== 'attested-identity' ||
             !isId(accountability.attestationRef) ||
             !isCanonicalSignatureText(accountability.attestationSignature) ||
             !isStrictIsoTimestamp(accountability.attestationIssuedAt) ||
             !isStrictIsoTimestamp(accountability.attestationExpiresAt) ||
             Date.parse(accountability.attestationExpiresAt) <=
               Date.parse(accountability.attestationIssuedAt) ||
             Date.parse(accountability.attestationExpiresAt) -
               Date.parse(accountability.attestationIssuedAt) >
               PASS_ATTESTATION_MAX_TTL_DAYS * 86400000 +
                 BOUNDARY_TOLERANCE_MS)) ||
          (!accountability.identityVerified &&
            (accountability.attestationRef !== undefined ||
             accountability.attestationSignature !== undefined ||
             accountability.attestationIssuedAt !== undefined ||
             accountability.attestationExpiresAt !== undefined))) {
        return { ok: false, payload };
      }
    }
    const attestedClaim = accountability.tier === 3 &&
      accountability.identityVerified === true;
    if (!attestedClaim &&
        (isImpersonationName(payload.agentDisplayName) ||
         (accountability.tier === 3 &&
          isImpersonationName(accountability.displayName)))) {
      return { ok: false, payload };
    }
    const issuedAtMs = Date.parse(payload.issuedAt);
    const expiresAtMs = Date.parse(payload.expiresAt);
    if (!Number.isFinite(issuedAtMs) || !Number.isFinite(expiresAtMs) ||
        expiresAtMs <= issuedAtMs ||
        expiresAtMs - issuedAtMs >
          PASS_MAX_TTL_DAYS * 86400000 + BOUNDARY_TOLERANCE_MS) {
      return { ok: false, payload };
    }
    return { ok: true, payload, signature };
  } catch {
    return { ok: false };
  }
}

function verifyOwnerSignature(payload, signature, ownerPublicKey) {
  try {
    const sigBytes = Buffer.from(signature.value, 'base64url');
    return cryptoVerify(
      null, Buffer.from(SIGNING_DOMAIN + canonical(payload)),
      ownerPublicKey, sigBytes);
  } catch { return false; }
}

/**
 * Normalize a revocation list, per record (written by Muse).
 * Entries are a passId string or
 * {passId, ownerFingerprint?, revokedAt?, reason?}. Returns null
 * only when the CONTAINER is malformed (not an array, over the cap,
 * unreadable) — that fails the whole check closed. Individual bad
 * records are isolated:
 * - A record naming a passId but carrying unknown fields, a bad
 *   ownerFingerprint, a malformed revokedAt (e.g. 2026-02-31) or a
 *   newline reason BLOCKS that pass (fail closed, loud warning);
 *   it is never silently ignored, and other passes are unaffected.
 * - A revokedAt more than 60s in the future still blocks its pass,
 *   with a warning: a future date must not un-revoke anything.
 * - A record with no identifiable passId cannot block a specific
 *   pass; it is reported in `warnings` on every result so the
 *   community fixes its list, instead of crashing all verification.
 * An entry without ownerFingerprint matches that passId under any
 * owner; with one, only that owner's pass. A malformed fingerprint
 * matches any owner (fail closed).
 */
const REVOCATION_FIELDS = ['passId', 'ownerFingerprint', 'revokedAt', 'reason'];
function snapshotRevocations(revocations, nowMs = Date.now()) {
  if (revocations === undefined) return null; // required: fail closed
  const rawEntries = snapshotArray(revocations, MAX_REVOCATIONS);
  if (!rawEntries) return null;
  const entries = [];
  const warnings = [];
  for (const entry of rawEntries) {
    if (typeof entry === 'string') {
      if (isPassId(entry)) {
        entries.push({
          passId: normalizePassId(entry),
          ownerFingerprint: null, warning: null
        });
      } else {
        warnings.push(
          'A revocation entry is not a valid pass id and names no pass; ' +
          'fix the revocation list.');
      }
      continue;
    }
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      warnings.push(
        'A revocation entry is not a pass id or an object and names no ' +
        'pass; fix the revocation list.');
      continue;
    }
    let snap = null;
    try {
      snap = snapshotObject(entry, 8, REVOCATION_FIELDS);
    } catch { snap = null; }
    if (!snap) {
      // Key-cap overflow / unreadable entry (red-team M2
      // residual): probe the passId directly (no enumeration).
      // A record naming a pass must BLOCK that pass — treating an
      // over-cap record as "names no pass" would let padding a
      // revocation record with extra keys un-revoke the pass.
      let namedId;
      try { namedId = entry.passId; } catch { namedId = undefined; }
      if (isPassId(namedId)) {
        entries.push({
          passId: normalizePassId(namedId), ownerFingerprint: null,
          warning: 'revocation record for this pass is malformed ' +
            '(too many fields or unreadable); the pass is blocked ' +
            'until the community fixes the record',
          warningCode: 'pass-revocation-malformed'
        });
        continue;
      }
    }
    if (!snap || !isPassId(snap.passId)) {
      warnings.push(
        'A revocation entry has no readable passId and names no pass; ' +
        'fix the revocation list.');
      continue;
    }
    const problems = [];
    for (const key of Object.keys(snap)) {
      if (!REVOCATION_FIELDS.includes(key)) {
        problems.push(`unknown field "${sanitizeErrorText(String(key).slice(0, 64))}"`);
      }
    }
    let ownerFingerprint = null;
    if (snap.ownerFingerprint !== undefined) {
      if (typeof snap.ownerFingerprint === 'string' &&
          /^[0-9a-f]{64}$/.test(snap.ownerFingerprint)) {
        ownerFingerprint = snap.ownerFingerprint;
      } else {
        problems.push('malformed ownerFingerprint');
      }
    }
    if (snap.reason !== undefined && !isText(snap.reason)) {
      problems.push('malformed reason');
    }
    let futureDated = false;
    if (snap.revokedAt !== undefined) {
      if (!isStrictIsoTimestamp(snap.revokedAt)) {
        problems.push('malformed revokedAt');
      } else if (Date.parse(snap.revokedAt) > nowMs + CHALLENGE_FUTURE_SKEW_MS) {
        futureDated = true;
      }
    }
    if (problems.length) {
      entries.push({
        passId: normalizePassId(snap.passId), ownerFingerprint,
        warning: `revocation record for this pass is malformed ` +
          `(${problems.join(', ')}); the pass is blocked until the ` +
          'community fixes the record',
        warningCode: 'pass-revocation-malformed'
      });
    } else if (futureDated) {
      entries.push({
        passId: normalizePassId(snap.passId), ownerFingerprint,
        warning: 'revocation record for this pass is future-dated ' +
          '(revokedAt beyond 60s clock skew); it still blocks the pass',
        warningCode: 'pass-revocation-future-dated'
      });
    } else {
      entries.push({ passId: normalizePassId(snap.passId), ownerFingerprint, warning: null });
    }
  }
  return { entries, warnings };
}
function findRevocation(snapshot, passId, fingerprint) {
  const wanted = normalizePassId(passId);
  return snapshot.entries.find(entry =>
    normalizePassId(entry.passId) === wanted &&
    (entry.ownerFingerprint === null ||
     entry.ownerFingerprint === fingerprint)) ?? null;
}

/** New-pass observation anchor (written by Muse): `firstSeenAt`
 *  is accepted ONLY from the caller (the community/bot, which
 *  persists when it first saw this agent+owner in this community,
 *  keyed by agent+owner+community+agent-key continuity so renewal keeps it but a new owner/key/community cannot inherit it). The core never
 *  stamps, derives, or stores a first-seen time on any path —
 *  issue/renew/register-like flows carry no observation state, so
 *  nothing the owner submits can shorten observation. Without a
 *  usable firstSeenAt, a pass issued more than a day ago is still
 *  treated as new — the owner-chosen issuedAt can be backdated, so
 *  it never shortens observation by itself. An invalid firstSeenAt
 *  is treated as absent (still new), never as long-ago. */
function computeIsNewPass(issuedAtMs, nowMs, firstSeenAtMs) {
  if (!Number.isFinite(nowMs)) return false;
  if (Number.isFinite(firstSeenAtMs)) {
    return nowMs - firstSeenAtMs < PASS_NEW_OBSERVATION_DAYS * 86400000;
  }
  if (!Number.isFinite(issuedAtMs)) return false;
  if (issuedAtMs < nowMs - 86400000) return true;
  return nowMs - issuedAtMs < PASS_NEW_OBSERVATION_DAYS * 86400000;
}

/**
 * Evaluate a pass payload against a community preset. Pure facts:
 * tier vs minimum, new-pass observation, pack vs tier.
 * `now` may be a timestamp or {now, firstSeenAt}; a fourth argument
 * {firstSeenAt} (or a firstSeenAt timestamp) is also accepted.
 * firstSeenAt comes only from the caller (see computeIsNewPass);
 * this function stamps nothing.
 */
export function evaluatePassPreset(passOrPayload, presetId = 'general', now = Date.now(), options) {
  const preset = Object.prototype.hasOwnProperty.call(COMMUNITY_PRESETS, presetId)
    ? COMMUNITY_PRESETS[presetId] : null;
  if (!preset) {
    throw new TypeError(
      `evaluatePassPreset preset must be one of ${Object.keys(COMMUNITY_PRESETS).join('|')}`);
  }
  let nowValue = now;
  let firstSeenAt;
  if (now && typeof now === 'object' && !(now instanceof Date)) {
    firstSeenAt = now.firstSeenAt;
    nowValue = now.now ?? Date.now();
  }
  if (options !== undefined) {
    firstSeenAt = (options && typeof options === 'object' &&
      !(options instanceof Date)) ? options.firstSeenAt : options;
  }
  const payload = passOrPayload?.payload ?? passOrPayload;
  const tier = payload?.accountability?.tier;
  const issuedAtMs = Date.parse(payload?.issuedAt ?? '');
  const nowMs = parseTime(nowValue);
  const firstSeenAtMs = firstSeenAt === undefined ? NaN : parseTime(firstSeenAt);
  const isNewPass = computeIsNewPass(issuedAtMs, nowMs, firstSeenAtMs);
  return {
    preset: preset.id,
    minimumTier: preset.minimumTier,
    tier: [1, 2, 3].includes(tier) ? tier : null,
    meetsMinimumTier: [1, 2, 3].includes(tier) && tier >= preset.minimumTier,
    isNewPass,
    restrictNewPasses: preset.restrictNewPasses,
    observation: isNewPass && preset.restrictNewPasses
  };
}

// --- verification branding ---------------------------------------------------
// Only results minted by verifyPassPresentation in this process carry
// a brand. recommend/card/label check it, so a forged, copied,
// deserialized or stale "verified" object earns nothing.
const verificationBrands = new WeakMap();
function brandVerification(result, brand) {
  verificationBrands.set(result, Object.freeze(brand));
  return result;
}
/** Returns {brand} when `verification` is a branded result whose
 *  payload/action/community still match the brand and that is fresh
 *  (verified within the last 5 minutes, not future-dated). */
function checkBrand(verification, nowMs) {
  if (!verification || typeof verification !== 'object') return null;
  const brand = verificationBrands.get(verification);
  if (!brand) return null;
  const age = nowMs - brand.verifiedAtMs;
  if (!Number.isFinite(age) || age > BRAND_FRESH_MS ||
      age < -CHALLENGE_FUTURE_SKEW_MS) return null;
  if (verification.action !== brand.action ||
      verification.communityId !== brand.communityId ||
      verification.status !== brand.status) return null;
  const payload = verification.payload ?? null;
  if (brand.payloadHash === null) {
    if (payload !== null) return null;
  } else {
    if (!payload || payload.passId !== brand.passId ||
        payload.agentId !== brand.agentId) return null;
    try {
      if (payloadHash(payload) !== brand.payloadHash) return null;
    } catch { return null; }
  }
  return brand;
}
function hasBrand(verification) {
  return Boolean(verification && typeof verification === 'object' &&
    verificationBrands.has(verification));
}

const VERIFY_OPTION_FIELDS = [
  'expectedAgentId', 'communityId', 'action', 'now', 'revocations',
  'ownerPublicKey', 'consumedNonces', 'allowReplayUnsafe',
  'trustedAttesters', 'communityApprovedOfficial', 'firstSeenAt',
  'issuedNonces', 'allowSelfMintedUnsafe'
];

/** Bound community-issued challenge check (audit 2027-01-01, written
 *  by Muse). A bare nonce proves almost nothing: whoever received
 *  the challenge knows the nonce and can re-sign it later with fresh
 *  agent-chosen timestamps, so a Set of nonce strings — or a record
 *  missing fields — must never silently count as a bound challenge.
 *  A record binds only when it carries the FULL challenge the
 *  community issued and every field equals the signed proof:
 *  {nonce, communityId, action, agentId, issuedAt, expiresAt}
 *  (issuedAtMs/expiresAtMs millisecond numbers are accepted instead
 *  of the ISO strings, which is how the bot registry stores them).
 *  The proof already signs nonce+community+action+issued+expires,
 *  so field-for-field equality with the community's record binds
 *  the proof to that exact challenge as tightly as a challenge
 *  hash would, without a proof-format break.
 *  Returns 'bound' | 'unbound' (a record/set names this nonce but
 *  does not bind it — caller error, fix the record) | 'not-issued'
 *  (nothing names this nonce). */
function checkIssuedChallenge(issued, proof) {
  const recordTimeMs = (record, isoField, msField) => {
    if (typeof record[msField] === 'number' &&
        Number.isFinite(record[msField])) return record[msField];
    if (typeof record[isoField] === 'string' &&
        isStrictIsoTimestamp(record[isoField])) {
      return Date.parse(record[isoField]);
    }
    return NaN;
  };
  let sawNonce = false;
  for (const raw of issued) {
    if (typeof raw === 'string') {
      if (raw === proof.nonce) sawNonce = true;
      continue;
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    let record;
    try {
      record = snapshotObject(raw, 16,
        ['type', 'nonce', 'communityId', 'action', 'agentId',
         'issuedAt', 'expiresAt', 'issuedAtMs', 'expiresAtMs'],
        { knownOnly: true });
    } catch { continue; }
    if (!record || record.nonce !== proof.nonce) continue;
    sawNonce = true;
    const issuedMs = recordTimeMs(record, 'issuedAt', 'issuedAtMs');
    const expiresMs = recordTimeMs(record, 'expiresAt', 'expiresAtMs');
    if (record.communityId === proof.communityId &&
        record.action === proof.action &&
        (typeof record.agentId === 'string' ||
         typeof record.agentId === 'number') &&
        String(record.agentId) === proof.agentId &&
        issuedMs === Date.parse(proof.challengeIssuedAt) &&
        expiresMs === Date.parse(proof.challengeExpiresAt)) {
      return 'bound';
    }
  }
  return sawNonce ? 'unbound' : 'not-issued';
}

/**
 * Verify one presentation: pass + real-time proof, for one expected
 * agent, the pass's one community, one action. Fail closed with
 * stable reason codes. A screenshot, a copied pass, or a bare claim
 * has no proof and earns nothing.
 * Options:
 * - expectedAgentId, communityId, action (required; never copy
 *   expectedAgentId from the pass itself)
 * - ownerPublicKey (required): Ed25519 public KeyObject or base64url
 *   SPKI text, obtained through a channel the community relies on
 * - consumedNonces (required Set kept until challenges expire, so
 *   each proof is single-use) — or allowReplayUnsafe:true to
 *   explicitly accept replay inside the 5-minute window
 * - issuedNonces (REQUIRED array of FULL challenge records the
 *   COMMUNITY issued: {nonce, communityId, action, agentId,
 *   issuedAt, expiresAt}, with issuedAtMs/expiresAtMs accepted
 *   instead of the ISO strings): a proof answering a self-minted /
 *   pre-signed challenge the community never issued is refused
 *   (pass-challenge-not-issued) and its nonce is not consumed. A
 *   bare Set/array of nonce strings, or a record missing any bound
 *   field, fails closed as pass-issued-challenge-unbound — a nonce
 *   alone does not bind expiry/community/action/agent, because the
 *   agent who received it could re-sign it later with fresh
 *   timestamps (audit 2027-01-01). An empty array (or empty Set)
 *   is the explicit "none issued". Omitting it fails closed
 *   (pass-issued-nonces-missing, never verified) unless the caller
 *   explicitly passes allowSelfMintedUnsafe:true and accepts that
 *   any fresh proof from the agent key holder verifies — the
 *   community then cannot tell who minted the challenge. (Audit
 *   round 4, written by Muse.)
 * - revocations (REQUIRED, may be an empty array): array of
 *   passId strings or {passId, ownerFingerprint?, revokedAt?,
 *   reason?}. Omitting it fails closed
 *   (pass-revocations-missing, never verified): a caller that
 *   forgot the revocation list must not silently un-revoke every
 *   pass. (Audit round 4, written by Muse.)
 * - trustedAttesters: array (max 32) of Ed25519 public keys
 *   (KeyObject or base64url SPKI text) whose identity attestations
 *   this community trusts
 * - communityApprovedOfficial: boolean; the community itself has
 *   approved this agent as its official announcer
 * - firstSeenAt: when this community first saw the pass (observation
 *   anchor), supplied and persisted by the caller only — the core
 *   never stamps it; without it, backdating issuedAt cannot skip
 *   observation
 * - now: verification time (defaults to Date.now())
 * Returns a branded { status, authorized, reasons, payload, action,
 * communityId, verifiedAt, isNewPass, identityAttested,
 * communityApprovedOfficial, ownerFingerprint } where status is one
 * of verified | declared | expired | revoked | out-of-scope |
 * invalid. identityAttested is true only when a trusted attester's
 * signature checks out; otherwise a tier-3 identity claim is
 * self-claimed. Pass the SAME result object to recommendPassAction /
 * formatPassAdminCard / formatPassMemberLabel within 5 minutes.
 */
export function verifyPassPresentation(pass, proof, rawOptions = {}) {
  const reasons = [];
  const meta = {
    action: null, communityId: null, verifiedAt: null, nowMs: NaN,
    firstSeenAtMs: NaN, identityAttested: false,
    communityApprovedOfficial: false, ownerFingerprint: null,
    officialLikeName: false,
    warnings: [], revocationWarning: null
  };
  const done = (status, payload = null) => {
    const result = {
      status, authorized: status === 'verified', reasons, payload,
      action: meta.action, communityId: meta.communityId,
      verifiedAt: meta.verifiedAt,
      isNewPass: payload
        ? computeIsNewPass(Date.parse(payload.issuedAt), meta.nowMs,
            meta.firstSeenAtMs)
        : false,
      identityAttested: status === 'verified' && meta.identityAttested,
      // Scope-bound attestation: identityAttested now always means
      // the signature bound this exact pack + agent name (Muse).
      attestationScopeBound: status === 'verified' && meta.identityAttested,
      officialLikeName: meta.officialLikeName,
      communityApprovedOfficial: meta.communityApprovedOfficial,
      ownerFingerprint: meta.ownerFingerprint,
      // Loud, non-fatal problems (malformed revocation records that
      // name no/other passes, unusable attester keys, a future-dated
      // or malformed revocation blocking this pass). Written by Muse.
      warnings: [...meta.warnings],
      revocationWarning: meta.revocationWarning
    };
    return brandVerification(result, {
      status,
      passId: payload?.passId ?? null,
      agentId: payload?.agentId ?? null,
      communityId: meta.communityId,
      action: meta.action,
      verifiedAtMs: Number.isFinite(meta.nowMs) ? meta.nowMs : Date.now(),
      identityAttested: result.identityAttested,
      officialLikeName: meta.officialLikeName,
      communityApprovedOfficial: meta.communityApprovedOfficial,
      ownerFingerprint: meta.ownerFingerprint,
      isNewPass: result.isNewPass,
      permissionPack: payload?.permissionPack ?? null,
      payloadHash: payload ? payloadHash(payload) : null
    });
  };
  const fail = (status, code, text, payload = null) => {
    reasons.push({ code, text });
    return done(status, payload);
  };
  try {
    if (!rawOptions || typeof rawOptions !== 'object' || Array.isArray(rawOptions)) {
      return fail('invalid', 'pass-options-malformed', 'Verification options must be an object.');
    }
    const options = snapshotObject(rawOptions, 16, VERIFY_OPTION_FIELDS);
    if (!options) {
      return fail('invalid', 'pass-options-malformed', 'Verification options have too many fields.');
    }
    for (const key of Object.keys(options)) {
      if (!VERIFY_OPTION_FIELDS.includes(key)) {
        return fail('invalid', 'pass-options-malformed',
          `Unknown verification option "${sanitizeErrorText(String(key).slice(0, 64))}".`);
      }
    }
    if (!isId(options.expectedAgentId) || !isId(options.communityId) ||
        !ALL_ACTIONS.includes(options.action)) {
      return fail('invalid', 'pass-options-malformed',
        'expectedAgentId, communityId, and a known action are all required; ' +
        'never copy expectedAgentId from the pass itself.');
    }
    meta.action = options.action;
    meta.communityId = options.communityId;
    const now = options.now === undefined ? Date.now() : parseTime(options.now);
    if (!Number.isFinite(now) || now < 0) {
      return fail('invalid', 'pass-options-malformed', 'Verification time (now) is invalid.');
    }
    meta.nowMs = now;
    if (options.firstSeenAt !== undefined) {
      meta.firstSeenAtMs = parseTime(options.firstSeenAt);
      if (!Number.isFinite(meta.firstSeenAtMs) || meta.firstSeenAtMs < 0) {
        return fail('invalid', 'pass-options-malformed', 'firstSeenAt is invalid.');
      }
    }
    if (options.communityApprovedOfficial !== undefined &&
        typeof options.communityApprovedOfficial !== 'boolean') {
      return fail('invalid', 'pass-options-malformed',
        'communityApprovedOfficial must be a boolean.');
    }
    meta.communityApprovedOfficial = options.communityApprovedOfficial === true;
    if (options.allowReplayUnsafe !== undefined &&
        typeof options.allowReplayUnsafe !== 'boolean') {
      return fail('invalid', 'pass-options-malformed',
        'allowReplayUnsafe must be a boolean.');
    }
    if (options.allowSelfMintedUnsafe !== undefined &&
        typeof options.allowSelfMintedUnsafe !== 'boolean') {
      return fail('invalid', 'pass-options-malformed',
        'allowSelfMintedUnsafe must be a boolean.');
    }
    // Fail-closed defaults (audit round 4, written by Muse):
    // omitting revocations or issuedNonces can never verify. The
    // gate itself sits just before success (below) so a tampered /
    // expired / declared presentation still reports its own precise
    // reason; only a would-be verified result is refused here.
    const revocationsMissing = options.revocations === undefined;
    const issuedNoncesMissing = options.issuedNonces === undefined &&
      options.allowSelfMintedUnsafe !== true;
    if (options.consumedNonces !== undefined &&
        !(options.consumedNonces instanceof Set)) {
      return fail('invalid', 'pass-options-malformed',
        'consumedNonces must be a Set kept by the community until challenges expire.');
    }
    if (options.consumedNonces === undefined &&
        options.allowReplayUnsafe !== true) {
      return fail('invalid', 'pass-replay-protection-missing',
        'consumedNonces is required so each proof is single-use; pass a Set ' +
        'the community keeps until challenges expire, or explicitly accept ' +
        'replay with allowReplayUnsafe:true.');
    }
    // Community-issued challenge binding (written by Muse). Only
    // full challenge records bind (see checkIssuedChallenge); a
    // non-empty bare Set is kept readable so it can fail with the
    // precise unbound error instead of a generic malformed one.
    let issuedNonceCheck = null;
    if (options.issuedNonces !== undefined) {
      const issued = options.issuedNonces;
      if (issued instanceof Set) {
        const nonces = [...issued];
        if (nonces.length > 100000) {
          return fail('invalid', 'pass-options-malformed',
            'issuedNonces has too many entries.');
        }
        issuedNonceCheck = proof => checkIssuedChallenge(nonces, proof);
      } else if (Array.isArray(issued) && issued.length <= 100000) {
        const records = snapshotArray(issued, 100000);
        if (!records) {
          return fail('invalid', 'pass-options-malformed',
            'issuedNonces array could not be read.');
        }
        issuedNonceCheck = proof => checkIssuedChallenge(records, proof);
      } else {
        return fail('invalid', 'pass-options-malformed',
          'issuedNonces must be an array of full challenge records ' +
          '{nonce, communityId, action, agentId, issuedAt, expiresAt} ' +
          'the community issued (an empty array means none).');
      }
    }
    const revoked = revocationsMissing
      ? { entries: [], warnings: [] }
      : snapshotRevocations(options.revocations, now);
    if (revoked === null) {
      return fail('invalid', 'pass-options-malformed',
        'revocations must be an array of pass ids or ' +
        '{passId, ownerFingerprint?, revokedAt?, reason?} objects.');
    }
    let trustedAttesters = [];
    if (options.trustedAttesters !== undefined) {
      const entries = snapshotArray(options.trustedAttesters, MAX_TRUSTED_ATTESTERS);
      if (!entries) {
        return fail('invalid', 'pass-options-malformed',
          `trustedAttesters must be an array of at most ${MAX_TRUSTED_ATTESTERS} Ed25519 public keys.`);
      }
      for (const entry of entries) {
        const normalized = normalizePublicKey(entry);
        if (!normalized) {
          // Per-key isolation (written by Muse): one unusable
          // attester key (e.g. a small-order point) attests nothing
          // and is reported loudly, but does not crash verification
          // of the pass itself.
          meta.warnings.push(
            'A trustedAttesters entry is not a usable Ed25519 public ' +
            'key and was ignored for attestation; fix the attester list.');
          reasons.push({
            code: 'pass-attester-key-invalid',
            text: '有一把第三方證明者公鑰不能用（格式不對或不安全），' +
              '已略過那一把、它證明不了任何身分；請管理員修好證明者名單。' +
              ' (One trusted attester key is unusable and attests ' +
              'nothing; fix the attester list.)'
          });
          continue;
        }
        trustedAttesters.push(normalized);
      }
    }

    const checked = readPass(pass);
    if (checked.declared) {
      return fail('declared', 'pass-declared-only',
        '只宣稱有通行證、未提出可驗證的證與即時證明，不享有授權。' +
        ' (A claim or screenshot is not a pass.)', checked.payload ?? null);
    }
    if (!checked.ok) {
      return fail('invalid', 'pass-malformed',
        'Pass structure is malformed or carries unknown fields.', checked.payload ?? null);
    }
    const payload = checked.payload;
    meta.officialLikeName =
      isImpersonationName(payload.agentDisplayName) ||
      (payload.accountability.tier === 3 &&
        isImpersonationName(payload.accountability.displayName));
    if (options.ownerPublicKey === undefined || options.ownerPublicKey === null) {
      return fail('invalid', 'pass-owner-key-missing',
        'No owner public key supplied through a channel the community relies on; ' +
        'the pass signature cannot be checked.', payload);
    }
    const ownerPublic = normalizePublicKey(options.ownerPublicKey);
    if (!ownerPublic) {
      return fail('invalid', 'pass-owner-key-invalid',
        'Owner public key is not an Ed25519 public key (KeyObject or ' +
        'base64url SPKI text).', payload);
    }
    meta.ownerFingerprint = ownerKeyFingerprint(ownerPublic.key);
    if (ownerPublic.text === payload.agentPublicKey) {
      // Hand-crafted owner==agent pass (issuePass refuses these):
      // one key holding both roles is never verified (Muse).
      return fail('invalid', 'pass-malformed',
        'Pass agentPublicKey is the owner public key; the agent and ' +
        'owner keys must be different keys.', payload);
    }
    if (!verifyOwnerSignature(payload, checked.signature, ownerPublic.key)) {
      return fail('invalid', 'pass-signature-invalid',
        'Pass signature does not verify (tampered pass or wrong owner key).', payload);
    }
    if (payload.agentId !== options.expectedAgentId) {
      return fail('invalid', 'pass-agent-mismatch',
        `Pass was issued to agent "${payload.agentId}", not the expected agent ` +
        `"${options.expectedAgentId}".`, payload);
    }
    if (payload.communities[0] !== options.communityId) {
      return fail('out-of-scope', 'pass-community-mismatch',
        'This pass is not valid in this community (one pass, one community).', payload);
    }
    if (payload.accountability.ownerRef !==
        derivePairwiseOwnerRef(ownerPublic.key, options.communityId)) {
      return fail('invalid', 'pass-owner-ref-mismatch',
        'Pass ownerRef does not bind to the owner key for this community ' +
        '(copied or randomized owner reference).', payload);
    }
    if (Date.parse(payload.issuedAt) > now + CLOCK_SKEW_MS) {
      return fail('invalid', 'pass-not-yet-valid', 'Pass issuedAt is in the future.', payload);
    }
    for (const warning of revoked.warnings) meta.warnings.push(warning);
    for (const entry of revoked.entries) {
      if (entry.warning &&
          normalizePassId(entry.passId) !== normalizePassId(payload.passId)) {
        meta.warnings.push(
          `A revocation record for another pass (${entry.passId}) is ` +
          'malformed or future-dated and blocks that pass; fix the list.');
      }
    }
    const blockingRevocation = findRevocation(
      revoked, payload.passId, meta.ownerFingerprint);
    if (blockingRevocation) {
      if (blockingRevocation.warning) {
        meta.revocationWarning = blockingRevocation.warning;
        meta.warnings.push(blockingRevocation.warning);
        reasons.push({
          code: blockingRevocation.warningCode,
          text: '撤銷紀錄有問題，但這張證照樣被擋下（不會因為紀錄格式不對就放行）：' +
            `${blockingRevocation.warning}。請管理員修好撤銷紀錄。` +
            ' (The revocation record is malformed or future-dated, and ' +
            'the pass is blocked anyway; fix the record.)'
        });
      }
      return fail('revoked', 'pass-revoked',
        '通行證已被撤銷，立刻失效。(Pass revoked; it no longer authorizes anything.)', payload);
    }
    if (meta.warnings.length) {
      reasons.push({
        code: 'pass-revocation-malformed',
        text: '撤銷名單裡有格式不對的紀錄；這張證不受影響，但請管理員' +
          '修好名單。(Some revocation records are malformed; this pass ' +
          'is unaffected, fix the list.)'
      });
    }
    if (Date.parse(payload.expiresAt) <= now) {
      return fail('expired', 'pass-expired',
        '通行證已到期，立刻失效；主人續期（重新發證）後才有效。' +
        ' (Pass expired; renewal is reissue.)', payload);
    }
    // Real-time proof: the presenting account must hold the agent key.
    if (!proof || typeof proof !== 'object' || Array.isArray(proof)) {
      return fail('declared', 'pass-proof-missing',
        '沒有即時證明：截圖或複製的證都不算，必須證明鑰匙在手。' +
        ' (No real-time proof; a screenshot or copied pass proves nothing.)', payload);
    }
    if (!payload.allowedActions.includes(options.action) ||
        payload.prohibitedActions.includes(options.action)) {
      return fail('out-of-scope', 'pass-out-of-scope',
        `Action "${options.action}" is outside this pass: allowed ` +
        `[${payload.allowedActions.join(', ')}], prohibited ` +
        `[${payload.prohibitedActions.join(', ')}]. The action is blocked and recorded.`,
        payload);
    }
    const proofFields = [
      'passId', 'agentId', 'communityId', 'action', 'nonce',
      'challengeIssuedAt', 'challengeExpiresAt', 'passPayloadHash', 'signature'
    ];
    const proofSnap = snapshotObject(proof, 16, proofFields);
    if (!proofSnap) {
      return fail('invalid', 'pass-proof-invalid', 'Proof has too many fields.', payload);
    }
    for (const key of Object.keys(proofSnap)) {
      if (!proofFields.includes(key)) {
        return fail('invalid', 'pass-proof-invalid', 'Proof has unknown fields.', payload);
      }
    }
    const proofSig = (proofSnap.signature && typeof proofSnap.signature === 'object' &&
      !Array.isArray(proofSnap.signature))
      ? snapshotObject(proofSnap.signature, 8, ['alg', 'value'],
          { knownOnly: true }) : null;
    if (!proofSig || proofSig.alg !== 'Ed25519' ||
        !isCanonicalSignatureText(proofSig.value) ||
        proofSnap.passId !== payload.passId ||
        proofSnap.agentId !== payload.agentId ||
        proofSnap.communityId !== options.communityId ||
        proofSnap.action !== options.action ||
        !isChallengeNonce(proofSnap.nonce) ||
        !isStrictIsoTimestamp(proofSnap.challengeIssuedAt) ||
        !isStrictIsoTimestamp(proofSnap.challengeExpiresAt) ||
        proofSnap.passPayloadHash !== payloadHash(payload)) {
      return fail('invalid', 'pass-proof-invalid',
        'Proof does not match this pass, agent, community, and action.', payload);
    }
    const challengeIssuedMs = Date.parse(proofSnap.challengeIssuedAt);
    const challengeExpiresMs = Date.parse(proofSnap.challengeExpiresAt);
    if (challengeIssuedMs > now + CHALLENGE_FUTURE_SKEW_MS ||
        challengeExpiresMs - challengeIssuedMs > PASS_CHALLENGE_TTL_MS ||
        challengeExpiresMs <= challengeIssuedMs) {
      return fail('invalid', 'pass-proof-invalid',
        'Challenge window is malformed, future-dated, or longer than five minutes.', payload);
    }
    if (challengeExpiresMs <= now) {
      return fail('invalid', 'pass-challenge-expired',
        '即時證明已過期（挑戰只有五分鐘），請重新證明。' +
        ' (Challenge expired; prove again.)', payload);
    }
    if (options.consumedNonces?.has(proofSnap.nonce)) {
      return fail('invalid', 'pass-challenge-replayed',
        '這個即時證明已經用過了，不能重播。(Proof already used; replay refused.)', payload);
    }
    const issuedState = issuedNonceCheck
      ? issuedNonceCheck(proofSnap) : 'bound';
    if (issuedState === 'unbound') {
      return fail('invalid', 'pass-issued-challenge-unbound',
        '社群給的挑戰紀錄不完整，無法綁定這個證明：只給 nonce 字串' +
        '（或缺 communityId／action／agentId／issuedAt／expiresAt）' +
        '不算綁定挑戰，驗證失敗關閉。請傳入社群發出挑戰時保存的完整' +
        '紀錄 {nonce, communityId, action, agentId, issuedAt, expiresAt}。' +
        ' (The issued-challenge record does not bind this proof: a bare ' +
        'nonce, or a record missing communityId/action/agentId/' +
        'issuedAt/expiresAt, is not a bound challenge. Pass the full ' +
        'record the community stored when it issued the challenge; ' +
        'verification fails closed until then.)', payload);
    }
    if (issuedState !== 'bound') {
      return fail('invalid', 'pass-challenge-not-issued',
        '這個即時證明回答的不是社群發出的挑戰（可能是自己鑄的或預先簽好的），' +
        '不算數。請管理員重新出挑戰。' +
        ' (This proof does not answer a challenge this community issued; ' +
        'self-minted or pre-signed proofs are refused. Ask the admin for ' +
        'a fresh challenge.)', payload);
    }
    const signedFields = {
      passId: proofSnap.passId, agentId: proofSnap.agentId,
      communityId: proofSnap.communityId, action: proofSnap.action,
      nonce: proofSnap.nonce,
      challengeIssuedAt: proofSnap.challengeIssuedAt,
      challengeExpiresAt: proofSnap.challengeExpiresAt,
      passPayloadHash: proofSnap.passPayloadHash
    };
    let proofOk = false;
    try {
      proofOk = cryptoVerify(
        null, proofBytes(signedFields),
        publicKeyFromString(payload.agentPublicKey),
        Buffer.from(proofSig.value, 'base64url'));
    } catch { proofOk = false; }
    if (!proofOk) {
      return fail('invalid', 'pass-proof-invalid',
        '即時證明失敗：出示者沒有這張證的鑰匙。' +
        ' (Real-time proof failed; the presenter does not hold the agent key.)', payload);
    }
    if (revocationsMissing) {
      return fail('invalid', 'pass-revocations-missing',
        '沒有給撤銷名單（revocations），驗證失敗關閉：忘了給名單不能讓被撤銷的證復活。' +
        '請傳入社群的撤銷名單，沒有撤銷就傳空陣列 []。' +
        ' (revocations is required — pass the community revocation ' +
        'list, or an empty array when there are none; omitting it ' +
        'never verifies.)', payload);
    }
    if (issuedNoncesMissing) {
      return fail('invalid', 'pass-issued-nonces-missing',
        '沒有給社群發出的挑戰名單（issuedNonces），驗證失敗關閉：自己鑄的證明不能算數。' +
        '請傳入社群發出的挑戰，或明示 allowSelfMintedUnsafe:true 接受風險。' +
        ' (issuedNonces is required — pass the challenges this ' +
        'community issued, or explicitly accept self-minted proofs ' +
        'with allowSelfMintedUnsafe:true; omitting it never verifies.)',
        payload);
    }
    options.consumedNonces?.add(proofSnap.nonce);
    // Identity attestation: only a signature from an attester THIS
    // community trusts turns the tier-3 claim into an attested fact.
    const a = payload.accountability;
    let attestationExpired = false;
    let attestationNotYetValid = false;
    if (a.tier === 3 && a.identityVerified === true) {
      // Expiry is checked whether or not any attester is trusted:
      // an expired attestation attests nothing. Written by Muse.
      if (Date.parse(a.attestationExpiresAt) <= now) {
        attestationExpired = true;
      } else if (Date.parse(a.attestationIssuedAt) >
          now + CHALLENGE_FUTURE_SKEW_MS) {
        attestationNotYetValid = true;
      } else if (trustedAttesters.length > 0) {
        const sigBytes = Buffer.from(a.attestationSignature, 'base64url');
        meta.identityAttested = trustedAttesters.some(attester => {
          const attIssuedMs = Date.parse(a.attestationIssuedAt);
          const attExpiresMs = Date.parse(a.attestationExpiresAt);
          const signedFields = {
            passId: normalizePassId(payload.passId),
            agentId: payload.agentId,
            agentPublicKey: payload.agentPublicKey,
            agentDisplayName: payload.agentDisplayName.normalize('NFC'),
            displayName: a.displayName.normalize('NFC'),
            purpose: payload.purpose.normalize('NFC'),
            permissionPack: payload.permissionPack,
            communityId: payload.communities[0], tier: a.tier,
            ownerRef: a.ownerRef, attestationRef: a.attestationRef,
            issuedAt: a.attestationIssuedAt,
            expiresAt: attExpiresMs - attIssuedMs >
                PASS_ATTESTATION_MAX_TTL_DAYS * 86400000
              ? new Date(attIssuedMs +
                  PASS_ATTESTATION_MAX_TTL_DAYS * 86400000).toISOString()
              : a.attestationExpiresAt,
            attesterPublicKey: attester.text
          };
          try {
            return cryptoVerify(null, attestationBytes(signedFields),
              attester.key, sigBytes);
          } catch { return false; }
        });
      }
    }
    meta.verifiedAt = new Date(now).toISOString();
    reasons.push({
      code: 'pass-verified',
      text: '通行證與即時證明都成立：授權屬實（這只證明授權，不證明行為）。' +
        ' (Pass and real-time proof check out: authorization is real; ' +
        'this says nothing about behavior.)'
    });
    if (a.tier === 3 && a.identityVerified === true) {
      if (attestationExpired) {
        reasons.push({
          code: 'pass-attestation-expired',
          text: '第三方身分證明已經到期，身分回到自稱；要重新證明才算數。' +
            ' (The identity attestation has expired; the identity is ' +
            'self-claimed until re-attested.)'
        });
      } else if (attestationNotYetValid) {
        reasons.push({
          code: 'pass-attestation-not-yet-valid',
          text: '第三方身分證明的日期在未來，還不能算數，身分只是自稱。' +
            ' (The identity attestation is future-dated and attests ' +
            'nothing yet; the identity is self-claimed.)'
        });
      }
      reasons.push(meta.identityAttested
        ? {
            code: 'pass-identity-attested',
            text: `公開負責人「${a.displayName}」的身分已經社群信任的第三方證明。` +
              ' (The public owner identity is attested by a trusted attester.)'
          }
        : {
            code: 'pass-identity-self-claimed',
            text: `負責人自稱是「${a.displayName}」，但沒有社群信任的第三方證明；` +
              '身分只是自稱。(The owner identity is self-claimed, not attested ' +
              'by anyone this community trusts.)'
          });
    }
    if (a.tier === 3 && a.identityVerified === true &&
        !meta.identityAttested && trustedAttesters.length > 0 &&
        !attestationExpired && !attestationNotYetValid) {
      reasons.push({
        code: 'pass-attestation-scope-unbound',
        text: '第三方證明簽章對不上這張證的權限包、名字或欄位（可能被移植或改名），' +
          '身分降級為自稱。(The attestation signature does not bind this ' +
          'pass\'s permission pack, names, or fields — transplanted or ' +
          'renamed attestations downgrade to self-claimed.)'
      });
    }
    if (meta.officialLikeName && !meta.identityAttested &&
        !meta.communityApprovedOfficial) {
      reasons.push({
        code: 'pass-official-name-unattested',
        text: '名字看起來像官方／管理員，但身分沒有社群信任的第三方證明、' +
          '也沒有社群核准：不會建議放行。(The name looks official, but ' +
          'the identity is not attested by a trusted attester and the ' +
          'community has not approved it: never recommended allow.)'
      });
    }
    if (a.issuerType === 'self') {
      reasons.push({
        code: 'pass-self-issued',
        text: '這是主人自己發的證（第一級）：權限最低，新證觀察中。' +
          ' (Self-issued tier-1 pass: lowest privileges, new-pass observation applies.)'
      });
    }
    return done('verified', payload);
  } catch {
    return fail('invalid', 'pass-malformed',
      'Pass, proof, or options could not be read.');
  }
}

/**
 * Combine pass verification (authorization) with a SEPARATE behavior
 * input into one recommendation: allow | restrict | review | block.
 * A valid pass never overrides behavior: coordinated risk restricts
 * even when every individual pass is genuine. Recommendation only —
 * the admin decides; nothing here enforces.
 * Only a branded, fresh (<=5 min), matching verification result from
 * verifyPassPresentation can be allowed; anything else (forged,
 * copied, deserialized, stale, or mutated) is unverified and gets
 * review, or block for DM/link attempts.
 * behavior: { cleanRecord?, violations?, coordinatedRisk?,
 *   coordinatedCount?, preset?, now? } — `now` overrides the clock
 *   used for the freshness check (tests / simulated time).
 */
const BEHAVIOR_FIELDS = [
  'cleanRecord', 'violations', 'coordinatedRisk', 'coordinatedCount',
  'preset', 'now'
];
/** Validate the behavior input strictly (written by Muse): an
 *  unknown preset typo, a string where a boolean/count belongs, an
 *  unknown field, or a bad clock must yield `review`, never fall
 *  through to `allow`. Returns the behavior object or null. */
function validateBehavior(rawBehavior) {
  if (rawBehavior === undefined) return {};
  if (!rawBehavior || typeof rawBehavior !== 'object' ||
      Array.isArray(rawBehavior)) return null;
  let behavior;
  try {
    behavior = snapshotObject(rawBehavior, 16, BEHAVIOR_FIELDS);
  } catch { return null; }
  if (!behavior) return null;
  for (const key of Object.keys(behavior)) {
    if (!BEHAVIOR_FIELDS.includes(key)) return null;
  }
  if (behavior.cleanRecord !== undefined &&
      typeof behavior.cleanRecord !== 'boolean') return null;
  if (behavior.coordinatedRisk !== undefined &&
      typeof behavior.coordinatedRisk !== 'boolean') return null;
  for (const field of ['violations', 'coordinatedCount']) {
    if (behavior[field] !== undefined &&
        (!Number.isInteger(behavior[field]) || behavior[field] < 0 ||
         behavior[field] > 100000)) return null;
  }
  if (behavior.preset !== undefined &&
      !Object.prototype.hasOwnProperty.call(COMMUNITY_PRESETS, behavior.preset)) {
    return null;
  }
  if (behavior.now !== undefined) {
    const nowMs = parseTime(behavior.now);
    if (!Number.isFinite(nowMs) || nowMs < 0) return null;
  }
  return behavior;
}

export function recommendPassAction(verification, rawBehavior = {}) {
  const reasons = [];
  const validatedBehavior = validateBehavior(rawBehavior);
  const behavior = validatedBehavior ?? {};
  const behaviorMalformed = validatedBehavior === null;
  const status = verification?.status;
  const payload = verification?.payload ?? null;
  const action = verification?.action ?? null;
  const done = recommendation => ({ recommendation, reasons, status: status ?? null });
  const nowMs = behavior.now === undefined ? Date.now() : parseTime(behavior.now);
  const brand = checkBrand(verification, Number.isFinite(nowMs) ? nowMs : Date.now());

  if (!brand) {
    const stale = hasBrand(verification);
    if (action === 'direct-message' || action === 'post-links') {
      reasons.push({
        code: stale ? 'pass-verification-stale' : 'pass-verification-unbranded',
        textEn: 'Authorization is unverified (no fresh verification result) ' +
          'and it tried to DM members or post links. Block and record it.',
        textZh: '授權未經證明（沒有新鮮的驗證結果），卻想私訊成員或貼連結。' +
          '擋下這個動作，並記錄下來。'
      });
      return done('block');
    }
    reasons.push({
      code: stale ? 'pass-verification-stale' : 'pass-verification-unbranded',
      textEn: 'Authorization is unverified: this is not a fresh verification ' +
        'result from verifyPassPresentation. A human should look before ' +
        'anything is allowed.',
      textZh: '授權未經證明：這不是 verifyPassPresentation 的新鮮驗證結果。' +
        '先讓管理員看過，不要直接放行。'
    });
    return done('review');
  }

  if (status !== 'verified') {
    if (status === 'out-of-scope') {
      reasons.push({
        code: 'pass-out-of-scope',
        textEn: 'The attempted action is outside the pass. Block the action and record it.',
        textZh: '它想做的事超出通行證範圍。擋下這個動作，並記錄下來。'
      });
      return done('block');
    }
    if (status === 'revoked' || status === 'expired') {
      reasons.push({
        code: status === 'revoked' ? 'pass-revoked' : 'pass-expired',
        textEn: 'The pass no longer authorizes anything.',
        textZh: '這張通行證已經不能授權任何事。'
      });
      return done('block');
    }
    if ((status === 'declared' || status === 'invalid') &&
        (action === 'direct-message' || action === 'post-links')) {
      reasons.push({
        code: 'pass-proof-missing',
        textEn: 'No valid pass and real-time proof, yet it tried to DM members or post links.',
        textZh: '沒有有效的證與即時證明，卻想私訊成員或貼連結。'
      });
      return done('block');
    }
    reasons.push({
      code: 'pass-declared-only',
      textEn: 'Authorization was not proven. A human should look before anything is allowed.',
      textZh: '授權沒有被證明。先讓管理員看過，不要直接放行。'
    });
    return done('review');
  }

  if (behaviorMalformed) {
    reasons.push({
      code: 'pass-behavior-malformed',
      textEn: 'The behavior input is malformed (unknown preset, or a ' +
        'field with the wrong type). Nothing is allowed on malformed ' +
        'input; a human should look.',
      textZh: '行為紀錄的輸入格式不對（社群模式打錯字，或欄位型別不對）。' +
        '格式不對就不放行，先讓管理員看過。'
    });
    return done('review');
  }
  const violations = Number.isInteger(behavior.violations) && behavior.violations > 0
    ? behavior.violations : 0;
  if (behavior.coordinatedRisk === true) {
    const count = Number.isInteger(behavior.coordinatedCount) &&
      behavior.coordinatedCount > 1 ? behavior.coordinatedCount : null;
    reasons.push({
      code: 'pass-coordinated-risk',
      textEn: count
        ? `${count} accounts with passes from the same owner arrived together. ` +
          'Each pass is genuine; the pattern is the problem. Restrict all and wait for the admin.'
        : 'Passes from the same owner arrived together. Each pass is genuine; ' +
          'the pattern is the problem. Restrict and wait for the admin.',
      textZh: count
        ? `有 ${count} 個同主人的帶證帳號一起加入。每一張證都是真的，` +
          '有問題的是這個一起行動的模式。全部先限制，等管理員確認。'
        : '同主人的帶證帳號一起加入。每一張證都是真的，有問題的是這個' +
          '一起行動的模式。先限制，等管理員確認。'
    });
    return done('restrict');
  }
  if (violations >= 3) {
    reasons.push({
      code: 'pass-behavior-violations',
      textEn: `Behavior record shows ${violations} violations. The pass proves ` +
        'authorization, not behavior; block and let the owner appeal.',
      textZh: `行為紀錄有 ${violations} 次違規。證只證明授權，不證明行為；` +
        '建議阻擋，主人可以申訴。'
    });
    return done('block');
  }
  if (violations >= 1) {
    reasons.push({
      code: 'pass-behavior-violations',
      textEn: `Behavior record shows ${violations} violation(s); restrict while the admin looks.`,
      textZh: `行為紀錄有 ${violations} 次違規；先限制，等管理員看過。`
    });
    return done('restrict');
  }
  // Official announcements speak for the community: cryptographic
  // verification alone is not enough. Without a trusted identity
  // attestation or the community's own approval, never allow.
  if (brand.permissionPack === 'official-announcements' &&
      !brand.identityAttested && !brand.communityApprovedOfficial) {
    reasons.push({
      code: 'pass-official-unattested',
      textEn: 'This pass claims the official-announcements pack, but its ' +
        'identity is self-claimed: no trusted attestation and no community ' +
        'approval. Restrict until an admin confirms who this really is.',
      textZh: '這張證用的是官方公告權限，但身分只是自稱：沒有社群信任的' +
        '第三方證明，也沒有社群自己的核准。先限制，等管理員確認它到底是誰。'
    });
    return done(behavior.preset === 'strict' ? 'review' : 'restrict');
  }
  // Official-looking name + failed/absent attestation: never allow,
  // whatever the pack (written by Muse). A fake attestation on a
  // helper pack with an official name used to sail through on a
  // clean record; now it restricts until a trusted attestation
  // (bound to this pack and name) or explicit community approval.
  if (brand.officialLikeName && !brand.identityAttested &&
      !brand.communityApprovedOfficial) {
    reasons.push({
      code: 'pass-official-name-unattested',
      textEn: 'The name looks official (official/admin/system wording ' +
        'anywhere in it), but the identity is not attested by an ' +
        'attester this community trusts and the community has not ' +
        'approved it. Restrict until an admin confirms who this is.',
      textZh: '名字看起來像官方（含有官方／管理員／系統等字眼），但身分沒有' +
        '社群信任的第三方證明，也沒有社群核准。先限制，等管理員確認它到底是誰。'
    });
    return done(behavior.preset === 'strict' ? 'review' : 'restrict');
  }
  const presetId = behavior.preset ?? 'general';
  let evaluation = null;
  try {
    evaluation = evaluatePassPreset(payload, presetId, brand.verifiedAtMs);
  } catch { evaluation = null; }
  if (evaluation && !evaluation.meetsMinimumTier) {
    reasons.push({
      code: 'pass-below-preset-tier',
      textEn: `Tier ${evaluation.tier} pass in a community whose preset asks for ` +
        `tier ${evaluation.minimumTier} for full privileges: restrict, do not force ` +
        'identity disclosure.',
      textZh: `這是第 ${evaluation.tier} 級的證，這個社群的模式要求第 ` +
        `${evaluation.minimumTier} 級才有完整權限：先限制，不要強迫它露身分。`
    });
    return done(presetId === 'strict' ? 'review' : 'restrict');
  }
  if (brand.isNewPass && evaluation?.restrictNewPasses) {
    reasons.push({
      code: 'pass-new-observation',
      textEn: 'New pass, still in its observation window: restrict until its ' +
        'behavior record is established.',
      textZh: '新證，還在觀察期：先限制，等行為紀錄建立起來。'
    });
    return done('restrict');
  }
  if (behavior.cleanRecord === true) {
    reasons.push({
      code: 'pass-behavior-clean',
      textEn: 'Authorization proven and behavior record is clean.',
      textZh: '授權已證明，行為紀錄乾淨。'
    });
    return done('allow');
  }
  reasons.push({
    code: 'pass-new-observation',
    textEn: 'Authorization proven, but there is no behavior record yet: ' +
      'restrict and observe.',
    textZh: '授權已證明，但還沒有行為紀錄：先限制，觀察看看。'
  });
  return done('restrict');
}

function accountabilityText(payload, locale, identityAttested) {
  const a = payload?.accountability ?? {};
  if (a.tier === 3 && a.displayName) {
    const shown = guardedName(a.displayName, locale, identityAttested);
    return identityAttested
      ? (locale === 'en'
          ? `accountable owner shown publicly: ${shown} (identity attested)`
          : `公開負責人：${shown}（身分已經第三方證明）`)
      : (locale === 'en'
          ? `accountable owner self-claims to be: ${shown} (not attested)`
          : `負責人自稱是：${shown}（未經第三方證明）`);
  }
  if (a.tier === 2) {
    // Honest tier-2 wording (audit round 4, written by Muse):
    // the pass binds to this community, but NO member binding is
    // verified — an ownerMemberId in a registry is whatever an
    // admin recorded, never proof that account is the owner.
    return locale === 'en'
      ? 'bound to one community; the owner member account is not ' +
        'verified (any ownerMemberId in the registry was recorded ' +
        'by an admin, not proven to be the owner)'
      : '綁定這個社群；主人成員帳號未驗證本人（登記檔若有寫，' +
        '是管理員登記的，未證明那個帳號就是主人）';
  }
  if (a.tier === 1) {
    return locale === 'en'
      ? 'an accountable owner exists (identity not shown, self-issued)'
      : '背後有一位負責的主人（不露身分，自己發的證）';
  }
  return locale === 'en' ? 'accountability not proven' : '誰負責還沒有被證明';
}

function actionList(actions, locale) {
  return (Array.isArray(actions) ? actions : []).map(a => {
    const label = ACTION_LABELS[a];
    return label ? label[locale === 'en' ? 0 : 1] : a;
  }).join(locale === 'en' ? ', ' : '、');
}

/** Sanitize user-controlled text for the card/label (written by
 *  Muse), mirroring the bot card: newlines and control/bidi chars
 *  collapse to spaces (a name cannot forge extra card lines),
 *  mentions, invite links and bare domains are broken, markdown
 *  is escaped, and
 *  a leading recommendation-like line is labelled as user text so
 *  it cannot pose as the card's own recommendation. Truncation is
 *  code-point safe and happens BEFORE any warning wrapper is added,
 *  so the warning always survives. */
function sanitizeCardText(value, locale, max = 200) {
  if (typeof value !== 'string') return '';
  let text = value
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, ' ')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const points = [...text];
  if (points.length > max) text = points.slice(0, max).join('') + '…';
  text = text
    .replace(/@/g, '@\u200b')
    .replace(/(https?)(:)/gi, '$1\u200b$2')
    .replace(/\b(www)(\.)/gi, '$1\u200b$2')
    .replace(/discord(\s*\.\s*gg)/gi, 'discord\u200b$1')
    // Bare domains linkify in Discord even without a scheme
    // (v0.7.6 audit, written by Muse): evil.com/phish in a name
    // or purpose must not reach the card as a clickable link.
    // Break every domain-shaped token (label.label with a
    // letter TLD, optional path) with a zero-width space before
    // its first dot. Version numbers (v0.7.5) and abbreviations
    // (e.g.) do not match: the final label must be 2+ letters.
    .replace(/\b([A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)(\.)(?=[A-Za-z0-9-]+\.[A-Za-z]{2,}\b|[A-Za-z]{2,}(?:\/|\b))/g,
      '$1\u200b$2')
    // Escape markdown incl. #: card text sits at the start of its
    // own line, so an unescaped "# ..." / "## ..." / "-# ..." name
    // or purpose would render as a heading/subtext and shout over
    // the rest of the card (same rule as bot/card.js sanitize;
    // red-team M2 residual, written by Muse).
    .replace(/([\\`*_~|[\]<>#])/g, '\\$1');
  if (/^(建議|推薦|建議動作|按鈕|recommendation|buttons)\s*[:：]/i.test(text)) {
    text = (locale === 'en' ? '(user text) ' : '（使用者文字）') + text;
  }
  return text;
}

/** Impersonation-looking names are always shown as a self-claim
 *  unless the identity is attested. The name is sanitized and
 *  truncated first; the self-claim wrapper is added after, so
 *  truncation can never cut the warning off. */
function guardedName(name, locale, identityAttested) {
  const shown = sanitizeCardText(name, locale, 80);
  if (!shown) return locale === 'en' ? 'This AI' : '這個 AI';
  if (!identityAttested && isImpersonationName(name)) {
    return locale === 'en' ? `self-claimed "${shown}"` : `自稱「${shown}」`;
  }
  return shown;
}

const RECOMMENDATION_LABELS = {
  allow: ['Allow', '放行'],
  restrict: ['Restrict first', '先限制'],
  review: ['Admin review', '管理員審核'],
  block: ['Block', '阻擋']
};

/**
 * Plain-language admin card. Facts only: who is accountable, what the
 * agent may and may not do, behavior, recommendation, buttons.
 * "Authorized AI" wording appears only for a branded, fresh, verified
 * result; anything else is shown as an unproven claim and the
 * recommendation is downgraded accordingly. A supplied
 * recommendation is never trusted (audit round 4, written by
 * Muse): the recommendation is recomputed from the verification
 * + behavior, and when the supplied one disagrees the card uses
 * the more restrictive of the two — a caller may add context that
 * restricts further (e.g. the bot's unrecorded-challenge gate),
 * but no caller can talk the card into a laxer recommendation
 * than recomputation allows. input: { verification,
 * recommendation?, behavior?, pass?, now? }.
 * locale: 'en' (default) or 'zh-TW'. Only an explicit 'zh-TW'
 * selects Traditional Chinese; omitted/null/unsupported values
 * stay English so a missing setting cannot surprise a caller
 * with the other language (written by Muse).
 */
export function formatPassAdminCard(input, locale = 'en') {
  const lang = locale === 'zh-TW' ? 'zh' : 'en';
  const verification = input?.verification ?? input ?? {};
  const behavior = input?.behavior ?? {};
  const nowValue = input?.now ?? behavior?.now;
  const nowMs = nowValue === undefined ? Date.now() : parseTime(nowValue);
  const brand = checkBrand(verification, Number.isFinite(nowMs) ? nowMs : Date.now());
  const proven = Boolean(brand) && verification.status === 'verified';
  const supplied = input?.recommendation;
  const suppliedUsable = proven && supplied &&
    typeof supplied === 'object' &&
    Object.prototype.hasOwnProperty.call(
      RECOMMENDATION_LABELS, supplied.recommendation) &&
    (supplied.reasons === undefined || Array.isArray(supplied.reasons));
  // Bounded snapshot instead of spreading behavior (red-team M2
  // residual): unknown behavior fields must still reach
  // recommendPassAction's strict check (malformed -> review), so
  // this is the enumerating key-capped snapshot, not knownOnly;
  // on overflow the original object is forwarded and the strict
  // check there fails closed the same way.
  let behaviorForRec = behavior;
  if (nowValue !== undefined) {
    let snap = null;
    try {
      if (behavior && typeof behavior === 'object' &&
          !Array.isArray(behavior)) {
        snap = snapshotObject(behavior, 16, BEHAVIOR_FIELDS);
      }
    } catch { snap = null; }
    behaviorForRec = snap ? { ...snap, now: nowValue }
      : { now: nowValue, __veranthBehaviorUnreadable: true };
  }
  const recomputed = recommendPassAction(verification, behaviorForRec);
  const REC_RANK = { allow: 0, restrict: 1, review: 2, block: 3 };
  const recommendation = suppliedUsable &&
      REC_RANK[supplied.recommendation] > REC_RANK[recomputed.recommendation]
    ? supplied
    : recomputed;
  const payload = verification.payload ?? input?.pass?.payload ?? null;
  const identityAttested = proven && brand.identityAttested;
  const name = guardedName(payload?.agentDisplayName, lang, identityAttested);
  const rec = RECOMMENDATION_LABELS[recommendation.recommendation] ??
    RECOMMENDATION_LABELS.review;
  const lines = [];
  if (proven && payload) {
    lines.push(lang === 'en'
      ? `${name} is an authorized AI, ${accountabilityText(payload, lang, identityAttested)}.`
      : `${name}是授權 AI，${accountabilityText(payload, lang, identityAttested)}。`);
    lines.push(lang === 'en'
      ? `May: ${actionList(payload.allowedActions, lang)}. ` +
        `May not: ${actionList(payload.prohibitedActions, lang)}. ` +
        `At most ${payload.rateLimitPerMinute} actions per minute.`
      : `能做：${actionList(payload.allowedActions, lang)}。` +
        `不能做：${actionList(payload.prohibitedActions, lang)}。` +
        `每分鐘最多 ${payload.rateLimitPerMinute} 次。`);
    if (brand.isNewPass) {
      lines.push(lang === 'en'
        ? 'New pass: observation label applies.'
        : '新證，觀察中。');
    }
  } else {
    const claim = payload?.agentDisplayName
      ? (lang === 'en'
          ? `${name} claims to be authorized, but that was not proven.`
          : `${name}自稱有授權，但沒有被證明。`)
      : (lang === 'en'
          ? 'This AI presented no valid pass and real-time proof.'
          : '這個 AI 沒有提出有效的證與即時證明。');
    lines.push(claim);
  }
  for (const reason of (recommendation.reasons ?? []).slice(0, 8)) {
    const text = sanitizeCardText(
      lang === 'en' ? reason?.textEn : reason?.textZh, lang, 300);
    if (text) lines.push(text);
  }
  lines.push(lang === 'en'
    ? `Recommendation: ${rec[0]}. The admin makes the final call.`
    : `建議：${rec[1]}。最後由管理員決定。`);
  lines.push(lang === 'en'
    ? 'Buttons: [Allow] [Restrict] [Block]'
    : '按鈕：[放行] [先限制] [阻擋]');
  if (proven && payload?.appealRoute) {
    const route = sanitizeCardText(payload.appealRoute, lang, 120);
    lines.push(lang === 'en'
      ? `Appeal route: ${route}.`
      : `申訴方式：${route}。`);
  }
  return lines.join('\n');
}

/**
 * Member-facing label shown next to the agent's name. Only a branded,
 * fresh, verified result earns the authorized label; a plain pass
 * object (or anything unverified/stale) is "AI (authorization not
 * proven)" by default, or "AI（授權未證明）" with locale 'zh-TW'.
 * options: { now, ownerMemberId } — now overrides the freshness
 * clock; ownerMemberId (from the community registry, recorded by
 * an admin) only changes the tier-2 wording to say a member
 * account was recorded, never that it was verified as the owner.
 */
export function formatPassMemberLabel(verificationOrPass, locale = 'en', options) {
  const lang = locale === 'zh-TW' ? 'zh' : 'en';
  const nowValue = options?.now;
  const nowMs = nowValue === undefined ? Date.now() : parseTime(nowValue);
  const brand = checkBrand(
    verificationOrPass, Number.isFinite(nowMs) ? nowMs : Date.now());
  if (!brand || verificationOrPass.status !== 'verified' ||
      !verificationOrPass.payload?.accountability) {
    return lang === 'en' ? 'AI (authorization not proven)' : 'AI（授權未證明）';
  }
  const a = verificationOrPass.payload.accountability;
  if (a.tier === 3 && a.displayName) {
    return brand.identityAttested
      ? (lang === 'en'
          ? `Authorized AI, accountable owner: ${sanitizeCardText(a.displayName, lang, 80)}`
          : `授權 AI，公開負責人：${sanitizeCardText(a.displayName, lang, 80)}`)
      : (lang === 'en'
          ? `Authorized AI, owner self-claims: ${guardedName(a.displayName, lang, false)}`
          : `授權 AI，負責人自稱：${guardedName(a.displayName, lang, false)}`);
  }
  if (a.tier === 2) {
    // No verified member binding exists at tier 2 (audit round 4,
    // written by Muse): never claim a community member is
    // accountable. With a recorded ownerMemberId, say exactly
    // that — admin-recorded, not verified as the owner.
    const recorded = typeof options?.ownerMemberId === 'string' &&
      options.ownerMemberId.length > 0;
    if (recorded) {
      return lang === 'en'
        ? 'Authorized AI, owner member account recorded by an admin ' +
          '(not verified as the owner)'
        : '授權 AI，主人成員帳號由管理員登記（未驗證本人）';
    }
    return lang === 'en'
      ? 'Authorized AI, bound to this community; owner member ' +
        'account not recorded or verified'
      : '授權 AI，綁定這個社群；主人成員帳號未登記、未驗證本人';
  }
  return lang === 'en'
    ? 'Authorized AI, an accountable owner exists'
    : '授權 AI，背後有負責的主人';
}
