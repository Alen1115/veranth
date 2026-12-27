#!/usr/bin/env node
// VERANTH Pass command-line helper (written by Muse).
//
// The Discord join event cannot challenge a joining account, so the
// proof flow happens out of band with this tool, in plain steps:
//   1. Admin:  node bot/pass-cli.js challenge --community <serverId> --out challenge.json
//   2. Owner:  node bot/pass-cli.js present --pass pass.json --challenge challenge.json --agent-key agent.private.pem --out proof.json
//   3. Admin:  node bot/pass-cli.js register --registry veranth-passes.json --agent-id <discordUserId> --owner-public-key <text> --pass pass.json --proof proof.json
//   4. The agent joins the server within five minutes; the bot checks
//      the registry and puts the Pass result on the suggestion card.
// Also: keygen (owner/agent keys), issue (owner issues a pass),
// verify-registry (admin checks what the bot will see).
//
// Private keys stay in files the owner/agent controls; this tool never
// prints a private key and never sends anything over the network.
// The registry file holds public material only — treat it as private
// config anyway: do not upload it or commit it.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { generateKeyPairSync, createPrivateKey, createPublicKey } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createPassChallenge, presentPass, issuePass, derivePairwiseOwnerRef
} from '../src/pass.js';
import {
  parsePassRegistry, loadPassRegistryFile, evaluateJoinPass
} from './pass-registry.js';

const HELP = `VERANTH Pass helper / VERANTH Pass 小工具 (written by Muse)

  keygen --out <prefix>
      Make an owner or agent key pair: <prefix>.private.pem (keep it
      private, never share) + prints the public key text.
      產生主人或 AI 的鑰匙：私鑰檔自己保管、絕不外傳，畫面只印公鑰。

  issue --owner-key <owner.private.pem> --agent-id <discordUserId>
        --agent-name <name> --agent-public-key <text> --purpose <text>
        --community <serverId> [--tier 1|2|3] [--pack public-qa|community-helper|official-announcements]
        [--days 30] [--display-name <name>] [--out pass.json]
      Owner issues a pass (default tier 2, 30 days).
      主人發一張通行證（預設第二級、30 天）。

  challenge --community <serverId> [--action public-reply] [--out challenge.json]
      Admin makes a five-minute challenge. 管理員出一個五分鐘挑戰。

  present --pass pass.json --challenge challenge.json
          --agent-key <agent.private.pem> [--out proof.json]
      Agent owner answers the challenge with the agent key.
      AI 主人用 AI 的鑰匙回答挑戰，產生即時證明。

  register --registry veranth-passes.json --agent-id <discordUserId>
           --owner-public-key <text> --pass pass.json [--proof proof.json]
           [--clean-record]
      Admin saves/updates one registry entry (public material only).
      管理員把一筆登記存進登記檔（只有公開資料）。

  verify-registry --registry veranth-passes.json --guild <serverId>
                  [--agent <discordUserId>]
      Admin checks what the bot will conclude right now.
      管理員先檢查 bot 現在會怎麼判斷。

A pass proves authorization, not behavior. 證證明授權，不證明行為。`;

function parseFlags(args) {
  const flags = {};
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) throw new Error(`看不懂的參數「${arg}」。\n${HELP}`);
    const name = arg.slice(2);
    if (name === 'clean-record' || name === 'identity-verified') {
      flags[name] = true;
    } else {
      if (i + 1 >= args.length) throw new Error(`--${name} 後面少了值。`);
      flags[name] = args[++i];
    }
  }
  return flags;
}
const need = (flags, name) => {
  if (!flags[name]) throw new Error(`少了 --${name}，照下面範例補上。\n${HELP}`);
  return flags[name];
};
const readJson = path => {
  try { return JSON.parse(readFileSync(path, 'utf8')); } catch {
    throw new Error(`讀不到或看不懂 JSON 檔：${path}（檢查路徑存在、內容是完整 JSON）。`);
  }
};
const writeOut = (flags, value, log) => {
  const text = JSON.stringify(value, null, 2) + '\n';
  if (flags.out) {
    writeFileSync(flags.out, text);
    log(`寫好了：${flags.out}`);
  } else log(text.trimEnd());
};
const publicKeyText = key =>
  key.export({ type: 'spki', format: 'der' }).toString('base64url');

export function runPassCli(argv, { log = console.log, errorLog = console.error, now = Date.now() } = {}) {
  try {
    const [command, ...rest] = argv;
    const flags = parseFlags(rest);
    switch (command) {
      case 'keygen': {
        const prefix = need(flags, 'out');
        const { publicKey, privateKey } = generateKeyPairSync('ed25519');
        const privatePath = `${prefix}.private.pem`;
        if (existsSync(privatePath)) {
          throw new Error(`${privatePath} 已經存在，不覆寫舊鑰匙。換一個 --out 名字。`);
        }
        writeFileSync(privatePath,
          privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
        log(`私鑰寫好了：${privatePath}（自己保管，絕不傳給任何人、不要上傳）`);
        log(`公鑰（可以給管理員登記）：${publicKeyText(publicKey)}`);
        return 0;
      }
      case 'issue': {
        const ownerPrivateKey = createPrivateKey(readFileSync(need(flags, 'owner-key'), 'utf8'));
        const community = need(flags, 'community');
        const tier = flags.tier === undefined ? 2 : Number(flags.tier);
        if (![1, 2, 3].includes(tier)) throw new Error('--tier 只能是 1、2 或 3（預設 2）。');
        const days = flags.days === undefined ? 30 : Number(flags.days);
        if (!Number.isInteger(days) || days < 1 || days > 90) {
          throw new Error('--days 必須是 1～90 的整數（預設 30）。');
        }
        const ownerPublicKey = createPublicKey(ownerPrivateKey);
        const pass = issuePass({
          agentId: need(flags, 'agent-id'),
          agentDisplayName: need(flags, 'agent-name'),
          agentPublicKey: need(flags, 'agent-public-key'),
          purpose: need(flags, 'purpose'),
          tier,
          ownerRef: derivePairwiseOwnerRef(ownerPublicKey, community),
          issuerType: tier === 1 ? 'self'
            : tier === 2 ? 'community-bound' : 'attested-identity',
          displayName: flags['display-name'],
          identityVerified: tier === 3 ? Boolean(flags['identity-verified']) : undefined,
          attestationRef: flags['attestation-ref'],
          permissionPack: flags.pack ?? (tier >= 2 ? 'community-helper' : 'public-qa'),
          communities: [community],
          issuedAt: now,
          expiresAt: now + days * 86400000,
          appealRoute: flags['appeal-route'] ?? 'community-admin'
        }, ownerPrivateKey);
        writeOut(flags, pass, log);
        log(`主人公鑰（給管理員登記用）：${publicKeyText(ownerPublicKey)}`);
        return 0;
      }
      case 'challenge': {
        const challenge = createPassChallenge({
          communityId: need(flags, 'community'),
          action: flags.action ?? 'public-reply',
          now
        });
        writeOut(flags, challenge, log);
        log('挑戰只有五分鐘：把 challenge.json 給 AI 主人，他回答後把 proof.json 存進登記檔，再讓 AI 加入。');
        return 0;
      }
      case 'present': {
        const pass = readJson(need(flags, 'pass'));
        const challenge = readJson(need(flags, 'challenge'));
        const agentPrivateKey = createPrivateKey(
          readFileSync(need(flags, 'agent-key'), 'utf8'));
        writeOut(flags, presentPass(pass, challenge, agentPrivateKey), log);
        log('即時證明做好了，五分鐘內有效：把 proof.json 給管理員存進登記檔，然後讓 AI 加入伺服器。');
        return 0;
      }
      case 'register': {
        const registryPath = need(flags, 'registry');
        const agentId = need(flags, 'agent-id');
        let data = { version: 1, preset: 'general', entries: [], revocations: [] };
        if (existsSync(registryPath)) data = readJson(registryPath);
        const entry = {
          agentId,
          ownerPublicKey: need(flags, 'owner-public-key'),
          pass: readJson(need(flags, 'pass')),
          ...(flags.proof ? { proof: readJson(flags.proof) } : {}),
          ...(flags['clean-record'] ? { cleanRecord: true } : {})
        };
        data.entries = (Array.isArray(data.entries) ? data.entries : [])
          .filter(e => String(e?.agentId) !== agentId);
        data.entries.push(entry);
        parsePassRegistry(data); // validate before writing anything
        writeFileSync(registryPath, JSON.stringify(data, null, 2) + '\n',
          { mode: 0o600 });
        log(`登記好了：${registryPath}（agentId ${agentId}）。登記檔是管理員私人設定，不要上傳、不要推 GitHub。`);
        return 0;
      }
      case 'verify-registry': {
        const registry = loadPassRegistryFile(need(flags, 'registry'));
        const guildId = need(flags, 'guild');
        const ids = flags.agent ? [flags.agent] : [...registry.entries.keys()];
        if (!ids.length) log('登記檔裡還沒有任何登記。');
        for (const agentId of ids) {
          const result = evaluateJoinPass(registry, {
            agentId, guildId, now, recentJoins: [], consumedNonces: new Set()
          });
          if (!result) {
            log(`${agentId}：沒有登記（bot 卡片不會有 Pass 區塊）。`);
          } else {
            log(`${agentId}：狀態 ${result.status}，建議 ${result.recommendation}`);
            log(result.cardTextZh);
          }
        }
        return 0;
      }
      default:
        log(HELP);
        return (!command || command === 'help' || command === '--help') ? 0 : 1;
    }
  } catch (err) {
    errorLog(`❌ ${err.message}`);
    return 1;
  }
}

const isMain = process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) process.exit(runPassCli(process.argv.slice(2)));
