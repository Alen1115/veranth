// VERANTH agent-authorization example — signed credential prototype.
// Ed25519 via Node built-ins. Keys live in memory for this demo only:
// no issuer registry, rotation, HSM, or hosted revocation service exists.
// Run: node examples/agent-authorization/index.js
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  createVeranthClient, createAgentIssuer, agentFromVerification, explain
} from '../../src/index.js';

function demo() {
  const issuer = createAgentIssuer(); // in production: platform/principal key management
  const client = createVeranthClient({ policy: 'balanced', mode: 'shadow' });

  const credential = issuer.issue({
    principalId: 'principal-alice',
    agentId: 'agent-helper-1',
    scopes: ['reply', 'schedule'],
    expiresAt: new Date(Date.now() + 180 * 86400000).toISOString()
  });

  const agentSignals = {
    accountAgeDays: 300, activeDays: 250, cadenceRegularity: 0.85, contentSimilarity: 0.35,
    sharedHashClusterSize: 1, networkClustering: 0.2, verificationLevel: 'oauth',
    behaviorEntropy: 0.45, syncScore: 0.2, reportsUpheld: 0,
    dataCompleteness: 0.9, dataFreshness: 0.95, scopeViolationScore: 0.05
  };

  // expectedAgentId 是必填的：伺服器預期這個帳號是誰，就填誰；
  // 不能從憑證本身抄，否則別人憑證冒用也看不出來。
  const expectedAgentId = 'agent-helper-1';
  function assessWith(verification, scopeViolationScore, agent) {
    return client.assessAccount({
      id: 'agent-helper-1', platform: 'web', declaredType: 'agent',
      agent: agent ?? agentFromVerification(verification),
      // 把「這次要做的動作」告訴引擎，引擎自己判斷有沒有越界，
      // 不用接入者手動把 scopeViolationScore 拉高。
      requestedScope: verification.requestedScope,
      signals: { ...agentSignals, scopeViolationScore }
    });
  }

  console.log('VERANTH Agent 授權憑證範例（agent＝經授權的 AI 代理；原型金鑰管理，勿直接上線）\n');
  // Plain summary instead of a raw JSON payload. Fields are demo
  // constants here; never print attacker-controlled names unescaped.
  const pl = credential.payload;
  console.log(`憑證內容：授權者 ${pl.principalId} 授權代理 ${pl.agentId}，` +
    `可做範圍 ${pl.scopes.join('、')}（reply＝回覆、schedule＝排程），到期 ${pl.expiresAt.slice(0, 10)}`);

  // 6 分鐘前驗證過的結果：憑證本身沒過期，但驗證新鮮度只有 5 分鐘，
  // 快取太久保護就失效，必須重新驗證。
  const oldCredential = issuer.issue({
    principalId: 'principal-alice', agentId: expectedAgentId,
    scopes: ['reply', 'schedule'],
    issuedAt: new Date(Date.now() - 10 * 60000).toISOString(),
    expiresAt: new Date(Date.now() + 180 * 86400000).toISOString()
  });
  const cases = [
    ['範圍內動作：回覆（reply）', issuer.verify(credential, {
      scope: 'reply', expectedAgentId }), 0.05],
    // 越界分數故意不拉高（0.05）：引擎自己看 requestedScope 判越界。
    ['越界動作：轉帳（transfer-funds，不在授權範圍）', issuer.verify(credential, {
      scope: 'transfer-funds', expectedAgentId }), 0.05],
    ['授權已過期', issuer.verify(credential, {
      scope: 'reply', expectedAgentId, now: Date.now() + 365 * 86400000 }), 0.05],
    ['只宣稱、無簽章', issuer.verify(
      { proofLevel: 'self-declared', payload: credential.payload },
      { scope: 'reply', expectedAgentId }), 0.05],
    ['竄改憑證內容（payload）', issuer.verify(
      { ...credential, payload: { ...credential.payload, scopes: ['reply', 'transfer-funds'] } },
      { scope: 'transfer-funds', expectedAgentId }), 0.05],
    ['拿別人的憑證冒用（預期 agent-other，憑證是 agent-helper-1 的）',
      issuer.verify(credential, { scope: 'reply', expectedAgentId: 'agent-other' }), 0.05],
    ['驗證結果快取太久（6 分鐘前驗的，超過 5 分鐘新鮮度）', issuer.verify(
      oldCredential, { scope: 'reply', expectedAgentId, now: Date.now() - 6 * 60000 }), 0.05]
  ];

  for (const [label, verification, scopeViolationScore] of cases) {
    const assessment = assessWith(verification, scopeViolationScore);
    console.log(`\n--- ${label} ---`);
    const STATUS_ZH = {
      verified: '授權已證明', declared: '只宣稱、沒證明', expired: '授權已過期',
      revoked: '授權已撤銷', 'out-of-scope': '超出授權範圍', invalid: '憑證無效（簽章／結構錯誤）',
      none: '沒有授權'
    };
    const ACTION_ZH = { allow: '放行', challenge: '先多驗證（軟性，不封鎖）', review: '管理員親自看', block: '阻擋建議' };
    console.log(`驗證結果：${STATUS_ZH[verification.status] ?? verification.status}（${verification.status}），` +
      `評估時授權狀態：${assessment.agentAuthorization}` +
      ` → 建議處置：${ACTION_ZH[assessment.recommendedAction] ?? assessment.recommendedAction}（信任 ${assessment.trustScore}，越高越好）`);
    // explain() lines: server-side logs / admin UI via textContent,
    // never innerHTML.
    for (const line of explain(assessment)) console.log('  ' + line);
  }

  // 撤銷後快取失效：先驗證並留著同一個 agent 物件，再發現撤銷，
  // 之後拿舊物件評估也不能再受保護。
  const cachedVerification = issuer.verify(credential, {
    scope: 'reply', expectedAgentId });
  const cachedAgent = agentFromVerification(cachedVerification);
  const before = assessWith(cachedVerification, 0.05, cachedAgent);
  const revoked = issuer.verify(credential, {
    scope: 'reply', expectedAgentId,
    revocations: [credential.payload.credentialId] });
  const after = assessWith(cachedVerification, 0.05, cachedAgent);
  console.log('\n--- 授權被撤銷後，舊的快取物件立刻失效 ---');
  console.log(`撤銷前評估：${before.agentAuthorization}；重新驗證發現：${revoked.status}；` +
    `再拿舊物件評估：${after.agentAuthorization}（不再受保護）`);
  for (const line of explain(after)) console.log('  ' + line);

  console.log('\n✅ 跑完了：範圍內的合法代理被放行，越界／撤銷／過期／冒用／快取太久都失去保護，但只升到多驗證或人工看，沒有直接封鎖。');
  console.log('原則：宣稱不算數；身分（expectedAgentId）、簽章、範圍、到期、撤銷、新鮮度（5 分鐘）任一不過，授權保護就失效。');
  console.log('每次動作前重新驗證、把 requestedScope 告訴引擎，不要快取舊的驗證結果跨動作重用。');
}

// Windows-safe main check (drive letters/backslashes/spaces); importing
// this module no longer runs the demo as a side effect.
const isMain = process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isMain) demo();
