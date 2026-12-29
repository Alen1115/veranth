// VERANTH web-signup example — local only, shadow mode by default
// (written by Muse).
// Run: node examples/web-signup/index.js
// Optional demo server (loopback only):
//   VERANTH_HASH_SALT=<32+ random chars> node examples/web-signup/index.js --serve
//   then POST /signup with JSON { "id": "..." }
//
// Trust boundary (AUDIT H1/H3): signals and agent status are computed by
// YOUR server, never accepted from the registrant. The demo server
// therefore ignores any client-supplied signals/agent/groups, derives a
// minimal server-side signal set, and answers with only the next step —
// no scores or reasons an attacker could use to tune evasion.
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createVeranthClient, explain, hashIdentifier } from '../../src/index.js';
import {
  localeFromEnv, L, actionLabel, explainLocalized, runDemo
} from '../locale.js';

export const MAX_BODY_BYTES = 16 * 1024;
const PLACEHOLDER_SALT = 'demo-only-salt-change-me-please';

// Salt handling: in production the salt is a per-tenant secret from your
// secret manager (32+ random bytes), never committed and never printed.
// The demo server refuses to start without one. The offline demo uses
// an ephemeral random salt (hashes are not stable across runs) instead
// of a published placeholder anyone could use to reverse hash groups.
let ephemeralSalt = null;
export function resolveHashSalt({ serve = false } = {}) {
  const locale = localeFromEnv();
  const fromEnv = process.env.VERANTH_HASH_SALT;
  if (fromEnv !== undefined) {
    if (fromEnv === PLACEHOLDER_SALT || fromEnv.length < 32 || new Set(fromEnv).size < 8) {
      throw new Error(L(locale,
        'VERANTH_HASH_SALT (the secret string protecting the hashes) is too weak or the example placeholder: use a random string of 32+ characters from a secret manager / environment variable (its value is never printed here). The server did not start; nobody is affected.',
        'VERANTH_HASH_SALT（保護雜湊的秘密字串）太弱或是範例佔位值：請換成 32 字元以上的隨機字串，' +
        '放在秘密管理工具／環境變數裡（這裡不會印出它的值）。伺服器沒有啟動，不影響任何人。'));
    }
    return fromEnv;
  }
  if (serve) {
    throw new Error(L(locale,
      'VERANTH_HASH_SALT (the secret string protecting the hashes) is not set, so the demo server refuses to start — a deliberate safe default. Set a random string of 32+ characters first; never write this secret into an uploaded file.',
      '沒有設定 VERANTH_HASH_SALT（保護雜湊的秘密字串），示範伺服器拒絕啟動——這是故意的安全預設。' +
      '請設 32 字元以上的隨機字串再跑，不要把這個秘密寫進檔案上傳。'));
  }
  ephemeralSalt ??= randomBytes(32).toString('hex');
  return ephemeralSalt;
}

// Registration is a reward-bearing flow: default failMode is 'closed'
// so an assessment failure goes to manual review instead of creating
// the account (AUDIT M16). VERANTH_FAIL_MODE=open is honored only as an
// explicit, warned-about opt-in; handleSignup still never creates an
// account on a validation/internal error (see below).
const failMode = process.env.VERANTH_FAIL_MODE === 'open' ? 'open' : 'closed';
const client = createVeranthClient({
  policy: 'balanced',
  mode: process.env.VERANTH_MODE === 'enforce' ? 'enforce' : 'shadow',
  failMode
});

/**
 * Map a VERANTH assessment to signup-flow behavior.
 * `input` must be assembled by your server from data you computed or
 * verified — never pass raw registrant JSON here.
 * Returns the assessment for server-side logging/audit only; do not
 * send it to the client (the demo HTTP layer below does not).
 */
export function handleSignup(input, veranth = client) {
  const assessment = veranth.assessAccountSafe(input);
  if (assessment.error) {
    // Input errors never fail-open into account creation, whatever
    // failMode says: a malformed request is a 400, any other failure
    // goes to manual review. Neither path creates the account.
    const isValidation = assessment.error.name === 'VeranthValidationError';
    return isValidation
      ? { status: 400, next: 'fix-request', assessment }
      : { status: 202, next: 'manual-review-queue', assessment };
  }
  const action = assessment.effectiveAction;
  const outcome =
    action === 'allow' ? { status: 201, next: 'create-account' } :
    action === 'challenge' ? { status: 200, next: 'extra-verification' } :
    action === 'review' ? { status: 202, next: 'manual-review-queue' } :
    { status: 403, next: 'reject-with-appeal-link' };
  return { ...outcome, assessment };
}

function demo() {
  const locale = localeFromEnv();
  const salt = resolveHashSalt();
  if (!process.env.VERANTH_HASH_SALT) {
    console.log(L(locale,
      '(VERANTH_HASH_SALT, the secret protecting the hashes, is not set: the offline demo uses a one-time random secret, so hashes are not stable across runs; --serve refuses to start without one)',
      '（未設定 VERANTH_HASH_SALT＝保護雜湊的秘密字串：離線示範改用一次性隨機秘密，雜湊不跨次穩定；開伺服器 --serve 時沒設會拒絕啟動）'));
  }
  if (failMode === 'open') {
    console.log(L(locale,
      'Warning: VERANTH_FAIL_MODE=open (allow on error) is set; signup flows should use closed (manual review on error, never auto-block). This example still never creates an account on bad input.',
      '警告：VERANTH_FAIL_MODE=open（出錯先放行）已設定；註冊流程建議 closed（出錯送人工審核、永不自動阻擋），本範例仍不會因輸入錯誤建立帳號。'));
  }
  console.log(L(locale,
    'VERANTH web-signup example (shadow mode by default: records suggestions only, blocks nobody)\n',
    'VERANTH 網站註冊範例（shadow mode＝只建議模式，預設：只記錄建議，不阻擋任何人）\n'));
  const cases = [
    [L(locale, 'Normal human', '正常真人'), {
      id: 'user-normal', platform: 'web', declaredType: 'human',
      signals: { accountAgeDays: 900, activeDays: 300, cadenceRegularity: 0.18,
        contentSimilarity: 0.08, sharedHashClusterSize: 1, networkClustering: 0.12,
        verificationLevel: 'oauth', behaviorEntropy: 0.85, syncScore: 0.05,
        reportsUpheld: 0, dataCompleteness: 0.9, dataFreshness: 0.95 }
    }],
    [L(locale, 'New legitimate user', '新註冊合法用戶'), {
      id: 'user-new', platform: 'web', declaredType: 'human',
      // Raw IP never reaches VERANTH: only a salted hash group id.
      hashGroup: hashIdentifier('203.0.113.10', { salt }),
      signals: { accountAgeDays: 0, activeDays: 1, cadenceRegularity: 0.3,
        contentSimilarity: 0.15, sharedHashClusterSize: 1, networkClustering: 0.2,
        verificationLevel: 'email', behaviorEntropy: 0.75, syncScore: 0.1,
        reportsUpheld: 0, dataCompleteness: 0.55, dataFreshness: 0.95 }
    }],
    [L(locale, 'Suspected coordinated signup (single-account view)', '疑似協同註冊（單帳號視角）'), {
      id: 'user-suspect', platform: 'web', declaredType: 'human',
      hashGroup: hashIdentifier('198.51.100.7', { salt }),
      contentGroup: 'template:promo-a', syncGroup: 'window:signup-burst-1',
      goalGroup: 'reward:signup-bonus', longWindowGroup: 'campaign:bonus-week',
      signals: { accountAgeDays: 1, activeDays: 1, cadenceRegularity: 0.9,
        contentSimilarity: 0.92, sharedHashClusterSize: 14, networkClustering: 0.85,
        verificationLevel: 'none', behaviorEntropy: 0.15, syncScore: 0.9,
        reportsUpheld: 1, dataCompleteness: 0.9, dataFreshness: 0.95,
        goalCoordinationScore: 0.85, longWindowCoordination: 0.85,
        beneficiaryConcentration: 0.8, templateFamilyScore: 0.85, lifecycleSyncScore: 0.85 }
    }],
    [L(locale, 'Bad input (demo: 400, no account created)', '輸入錯誤（示範：400，不建立帳號）'), { id: 'user-bad', signals: { cadenceRegularity: 7 } }]
  ];
  const NEXT = {
    'create-account': L(locale, 'create the account', '建立帳號'),
    'extra-verification': L(locale, 'one extra verification step', '先多做一步驗證'),
    'manual-review-queue': L(locale, 'manual review queue (no auto-block)', '進人工審核佇列（不自動阻擋）'),
    'reject-with-appeal-link': L(locale, 'reject with an appeal link (mistakes can appeal)', '拒絕並附申訴連結（誤判可申訴）'),
    'fix-request': L(locale, 'ask them to fix the input (no account created)', '請對方修正輸入（不建立帳號）')
  };
  for (const [label, input] of cases) {
    const result = handleSignup(input);
    console.log(`--- ${label} ---`);
    console.log(L(locale,
      `HTTP ${result.status} → ${NEXT[result.next] ?? result.next} (${result.next})` +
        ` (suggested ${actionLabel(locale, result.assessment.recommendedAction)}` +
        ` / effective ${actionLabel(locale, result.assessment.effectiveAction)})`,
      `HTTP ${result.status} → ${NEXT[result.next] ?? result.next}（${result.next}）` +
        `（建議 ${actionLabel(locale, result.assessment.recommendedAction)}` +
        ` / 實際 ${actionLabel(locale, result.assessment.effectiveAction)}）`));
    // explain lines are for server-side logs / admin UI. In a web
    // page insert them with textContent, never innerHTML.
    for (const line of explainLocalized(locale, result.assessment, explain)) {
      console.log('  ' + line);
    }
    console.log('');
  }
  console.log(L(locale,
    '✅ Done: normal and new users allowed, suspected coordination only suggested (not enforced), bad input creates no account and blocks nobody.',
    '✅ 跑完了：正常人與新用戶放行、疑似協同只給建議不執行、壞輸入不建帳號也不亂封。'));
  console.log(L(locale,
    'The HTTP response carries only the next step — no scores or reasons an attacker could tune against; the full assessment stays in server-side records.',
    'HTTP 回應只給「下一步」，不回分數與理由（避免攻擊者拿去調繞過）；完整評估只留在伺服器端紀錄。'));
  console.log(L(locale,
    'Next: in a real integration, stay in shadow mode first and compare with human decisions. Developers: VERANTH_MODE=enforce node examples/web-signup/index.js (still mock data)',
    '下一步：真接入先維持只建議模式比對人工決定。開發者看執行模式：VERANTH_MODE=enforce node examples/web-signup/index.js（仍是假資料）'));
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; frame-ancestors 'none'"
  });
  res.end(JSON.stringify(payload));
}

/**
 * Demo HTTP server. Loopback-only when started via --serve (see main
 * guard below); exported un-listened so tests can bind an ephemeral
 * loopback port. No auth: never expose this beyond 127.0.0.1.
 */
export function createSignupDemoServer({ salt, veranth = client } = {}) {
  const server = createServer((req, res) => {
    if (req.url !== '/signup') return sendJson(res, 404, { error: 'not found' });
    if (req.method !== 'POST') return sendJson(res, 405, { error: 'method not allowed' });
    const contentType = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
    if (contentType !== 'application/json') {
      req.resume();
      return sendJson(res, 415, { error: 'expected application/json' });
    }
    const chunks = [];
    let received = 0;
    let rejected = false;
    req.on('data', chunk => {
      if (rejected) return;
      received += chunk.length;
      if (received > MAX_BODY_BYTES) {
        rejected = true;
        sendJson(res, 413, { error: 'request body too large' });
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('error', () => { /* client went away; nothing to log with user data */ });
    req.on('end', () => {
      if (rejected) return;
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      } catch {
        return sendJson(res, 400, { error: 'invalid request' });
      }
      // Only the id is taken from the client. Signals/groups/agent are
      // server-computed; anything the registrant sends for them is
      // ignored rather than trusted.
      const id = body && typeof body === 'object' ? body.id : undefined;
      if (typeof id !== 'string' || id.length === 0 || id.length > 128) {
        return sendJson(res, 400, { error: 'invalid request' });
      }
      const remote = req.socket.remoteAddress ?? 'unknown';
      const result = handleSignup({
        id,
        platform: 'web',
        declaredType: 'human',
        hashGroup: hashIdentifier(remote, { salt }),
        signals: {
          accountAgeDays: 0, activeDays: 1, sharedHashClusterSize: 1,
          verificationLevel: 'none', dataCompleteness: 0.2, dataFreshness: 1
        }
      }, veranth);
      // Only the next step leaves the server — no scores, reasons, or
      // error details for an attacker to tune against.
      return sendJson(res, result.status, { next: result.next });
    });
  });
  server.requestTimeout = 5000;
  server.headersTimeout = 5000;
  server.timeout = 10000;
  server.keepAliveTimeout = 5000;
  server.maxRequestsPerSocket = 100;
  return server;
}

// Windows-safe main check: compare file URLs, not raw paths (drive
// letters, backslashes, and spaces break `file://${process.argv[1]}`).
const isMain = process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain && process.argv.includes('--serve')) {
  try {
    const locale = localeFromEnv();
    const salt = resolveHashSalt({ serve: true });
    const port = Number(process.env.PORT ?? 8787);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(L(locale,
        'PORT must be an integer from 0 to 65535; fix it and run again. The server did not start.',
        'PORT（連接埠）要是 0 到 65535 的整數，請改好再跑；伺服器沒有啟動。'));
    }
    if (failMode === 'open') {
      console.log(L(locale,
        'Warning: VERANTH_FAIL_MODE=open (allow on error); signup flows should use closed (manual review on error).',
        '警告：VERANTH_FAIL_MODE=open（出錯先放行）；註冊流程建議 closed（出錯送人工審核）。'));
    }
    const server = createSignupDemoServer({ salt });
    // Bind loopback explicitly: the demo has no auth and must not be
    // reachable from the LAN (school/dorm Wi-Fi included).
    server.listen(port, '127.0.0.1', () => {
      console.log(L(locale,
        `✅ Demo server ready: http://127.0.0.1:${server.address().port} (this computer only, loopback; no login protection, do not expose it)`,
        `✅ 示範伺服器開好了：http://127.0.0.1:${server.address().port}（只限這台電腦連，loopback；沒有登入保護，不要對外開放）`));
    });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else if (isMain) {
  runDemo(demo);
}
