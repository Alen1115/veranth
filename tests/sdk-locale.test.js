// SDK locale tests (written by Muse): English is the SDK default,
// Traditional Chinese (zh-TW) keeps the original wording verbatim,
// and an unsupported locale is a loud error everywhere. Judgment
// (scores, actions, reason codes) must not depend on locale — only
// human-readable text (reasons[].text, riskBand, cluster evidence,
// explain lines) changes language. Engine-level defaults stay zh-TW
// so the synced single-file dashboard keeps its current wording.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createVeranthClient, explain, applyAppealOutcome, summarizeFeedback,
  verifyAgentAuthorization, formatPassAdminCard, formatPassMemberLabel,
  ACTION_LABEL, ACTION_LABEL_EN, VERANTH_LOCALES
} from '../src/index.js';
import {
  assessAll, assessBatchSafeCore, explainAssessment, scoreAccount
} from '../src/engine.js';
import { normalSignals, farmSignals, farmBatch } from './fixtures.js';

const CJK = /[\u3400-\u9fff\uf900-\ufaff]/;
const enClient = createVeranthClient();
const zhClient = createVeranthClient({ locale: 'zh-TW' });

// Younger/weaker identity than normalSignals: with evidence-family
// dedupe the old mild fixture (900d, OAuth) now scores trust >80
// ('low'), so the medium-low band case uses a 90d email account.
const mildSignals = {
  ...normalSignals, accountAgeDays: 90, activeDays: 30,
  verificationLevel: 'email', cadenceRegularity: 0.6,
  contentSimilarity: 0.4, behaviorEntropy: 0.5, syncScore: 0.4,
  networkClustering: 0.4, goalCoordinationScore: 0.3,
  longWindowCoordination: 0.3
};
const midSignals = {
  ...normalSignals, accountAgeDays: 30, activeDays: 20,
  cadenceRegularity: 0.7, contentSimilarity: 0.55, behaviorEntropy: 0.4,
  syncScore: 0.55, networkClustering: 0.5, verificationLevel: 'email',
  goalCoordinationScore: 0.5, longWindowCoordination: 0.5,
  beneficiaryConcentration: 0.4, templateFamilyScore: 0.4,
  lifecycleSyncScore: 0.4
};
// Automation ~94 with a declared-only agent: triggers the
// agent-unverified-action guard reason in decorate/applySdkGuards.
const automationSignals = {
  accountAgeDays: 300, activeDays: 250, cadenceRegularity: 0.95,
  contentSimilarity: 0.9, sharedHashClusterSize: 1,
  networkClustering: 0.2, verificationLevel: 'oauth',
  behaviorEntropy: 0.05, syncScore: 0.2, reportsUpheld: 0,
  dataFreshness: 0.95, scopeViolationScore: 0
};

test('default client locale is en and is exposed in config', () => {
  assert.equal(enClient.config.locale, 'en');
  assert.equal(createVeranthClient({ locale: 'en' }).config.locale, 'en');
  assert.equal(zhClient.config.locale, 'zh-TW');
  assert.deepEqual([...VERANTH_LOCALES], ['en', 'zh-TW']);
  assert.equal(ACTION_LABEL_EN.allow, 'allow');
  assert.equal(ACTION_LABEL.allow, '放行');
});

test('english default: assess output has no CJK anywhere', () => {
  const batch = enClient.assessBatch([
    ...farmBatch(6),
    { id: 'normal', signals: normalSignals },
    { id: 'declared-agent', declaredType: 'agent',
      agent: { principalId: 'p1', agentId: 'declared-agent', scopes: ['reply'] },
      signals: automationSignals }
  ]);
  const serialized = JSON.stringify({
    assessments: batch.assessments, clusters: batch.clusters,
    reviewQueue: batch.reviewQueue
  });
  assert.ok(!CJK.test(serialized), 'default (en) batch output must not contain CJK');
  assert.ok(batch.clusters[0].evidence.includes('shared device/IP hash'));
  const farm = batch.assessments[0];
  assert.equal(farm.riskBand, 'very-high');
  assert.ok(farm.reasons.some(r => r.code === 'cluster-member' &&
    r.text.includes('evidence:') && r.text.includes('shared device/IP hash')));
  const declared = batch.assessments.find(a => a.accountId === 'declared-agent');
  assert.ok(declared.reasons.some(r => r.code === 'agent-unverified-action' &&
    !CJK.test(r.text)));
  assert.ok(!CJK.test(enClient.explain(farm).join('\n')));
});

test('riskBand maps to english by default and zh-TW on request', () => {
  const cases = [
    [{ id: 'low', signals: normalSignals }, 'low', '低'],
    [{ id: 'medium-low', signals: mildSignals }, 'medium-low', '中低'],
    [{ id: 'high', signals: midSignals }, 'high', '高'],
    [{ id: 'very-high', signals: {} }, 'very-high', '極高']
  ];
  for (const [account, enBand, zhBand] of cases) {
    assert.equal(enClient.assessAccount(account).riskBand, enBand, account.id);
    assert.equal(zhClient.assessAccount(account).riskBand, zhBand, account.id);
  }
});

test('zh-TW keeps the original Chinese wording verbatim', () => {
  const farm = zhClient.assessAccount({
    id: 'f1', signals: farmSignals, hashGroup: 'h', contentGroup: 'c',
    syncGroup: 's', goalGroup: 'g', longWindowGroup: 'l'
  });
  const cadence = farm.reasons.find(r => r.code === 'cadence-regular');
  assert.equal(cadence.text, '活動節奏過度規律（0.88），不像自然使用。');
  assert.equal(farm.riskBand, '極高');
  const batch = zhClient.assessBatch(farmBatch(6));
  assert.ok(batch.clusters[0].evidence.includes('共用裝置/IP 雜湊'));
  assert.ok(batch.assessments[0].reasons.some(r =>
    r.code === 'cluster-member' && r.text.includes('證據：') &&
    r.text.includes('不能全員連坐')));
  const normal = zhClient.assessAccount({ id: 'u1', signals: normalSignals });
  assert.ok(normal.reasons.some(r =>
    r.text === '驗證等級高（OAuth）。'));
  assert.equal(zhClient.explain(normal)[0],
    '建議結果：放行（只建議模式：只記錄，不執行）');
});

test('judgment is locale-independent: scores, actions, codes match', () => {
  const accounts = [...farmBatch(6),
    { id: 'normal', signals: normalSignals },
    { id: 'mid', signals: midSignals }];
  const en = enClient.assessBatch(accounts);
  const zh = zhClient.assessBatch(accounts);
  assert.equal(en.assessments.length, zh.assessments.length);
  en.assessments.forEach((a, i) => {
    const b = zh.assessments[i];
    assert.equal(a.trustScore, b.trustScore, a.accountId);
    assert.equal(a.recommendedAction, b.recommendedAction, a.accountId);
    assert.deepEqual(a.reasons.map(r => r.code), b.reasons.map(r => r.code),
      a.accountId);
    assert.deepEqual(a.reasons.map(r => r.strength),
      b.reasons.map(r => r.strength), a.accountId);
  });
  assert.equal(en.clusters.length, zh.clusters.length);
  assert.equal(en.clusters[0].size, zh.clusters[0].size);
});

test('explain: english by default, zh-TW on request, client locale applies', () => {
  const enA = enClient.assessAccount({ id: 'u1', signals: normalSignals });
  const zhA = zhClient.assessAccount({ id: 'u1', signals: normalSignals });

  // Standalone explain defaults to English.
  const enLines = explain(enA);
  assert.equal(enLines[0],
    'Recommended action: allow (shadow mode: recorded only, not enforced)');
  assert.ok(enLines[1].startsWith('trust '));
  assert.ok(!CJK.test(enLines.join('\n')));

  // Standalone explain with explicit zh-TW.
  const zhLines = explain(zhA, { locale: 'zh-TW' });
  assert.equal(zhLines[0], '建議結果：放行（只建議模式：只記錄，不執行）');
  assert.ok(zhLines[1].startsWith('信任 '));
  assert.ok(zhLines.some(l => l.startsWith('[信任]')));

  // client.explain uses the client locale without being told.
  assert.equal(enClient.explain(enA)[0], enLines[0]);
  assert.equal(zhClient.explain(zhA)[0], zhLines[0]);
  // Per-call override wins over the client locale (labels only;
  // reason text stays as stored).
  assert.equal(zhClient.explain(zhA, { locale: 'en' })[0], enLines[0]);
  assert.equal(enClient.explain(enA, { locale: 'zh-TW' })[0], zhLines[0]);
});

test('fallback assessments follow the locale', () => {
  const bad = { id: 'x', signals: { cadenceRegularity: 'no' } };
  const en = enClient.assessAccountSafe(bad);
  assert.equal(en.riskBand, null);
  assert.ok(!CJK.test(en.reasons[0].text));
  assert.match(en.reasons[0].text, /route to human review/);
  const zh = zhClient.assessAccountSafe(bad);
  assert.equal(zh.reasons[0].text,
    '評估失敗或輸入不合法：送人工審核，不自動阻擋，也不因壞輸入放行。');
  const safe = enClient.assessBatchSafe([bad, { id: 'ok', signals: normalSignals }]);
  assert.ok(!CJK.test(JSON.stringify(safe.assessments)));
});

test('invalid locale is a loud error, never a silent fallback', () => {
  const isLocaleError = e => e instanceof TypeError &&
    e.code === 'VERANTH_INVALID_OPTION' &&
    /locale must be 'en' or 'zh-TW'/.test(e.message);
  assert.throws(() => createVeranthClient({ locale: 'fr' }), isLocaleError);
  assert.throws(() => createVeranthClient({ locale: 'zh' }), isLocaleError);
  assert.throws(() => createVeranthClient({ locale: 42 }), isLocaleError);
  assert.throws(() => explain({ recommendedAction: 'allow' }, { locale: 'fr' }),
    isLocaleError);
  assert.throws(() => enClient.explain({ recommendedAction: 'allow' },
    { locale: 'fr' }), isLocaleError);
  // Typo'd option key is rejected too.
  assert.throws(() => explain({ recommendedAction: 'allow' }, { local: 'en' }),
    /unknown explain option/);
  assert.throws(
    () => applyAppealOutcome({ recommendedAction: 'review', reasons: [] },
      'approved', { locale: 'fr' }),
    /options\.locale: must be 'en' or 'zh-TW'/);
  assert.throws(() => summarizeFeedback([], { locale: 'fr' }),
    /options\.locale: must be 'en' or 'zh-TW'/);
  // verifyAgentAuthorization fails closed instead of throwing.
  const bad = verifyAgentAuthorization(null,
    { revocations: [], scope: 'reply', expectedAgentId: 'a1', locale: 'fr' });
  assert.equal(bad.status, 'invalid');
  assert.equal(bad.reasons[0].code, 'agent-options-malformed');
  assert.match(bad.reasons[0].text, /locale must be 'en' or 'zh-TW'/);
  // Engine entry points reject it too.
  assert.throws(() => scoreAccount({ id: 'x', signals: {} }, null, 'fr'),
    /locale must be 'en' or 'zh-TW'/);
  assert.throws(() => assessAll([{ id: 'x', signals: {} }], undefined, 'fr'),
    /locale must be 'en' or 'zh-TW'/);
  assert.throws(() => assessBatchSafeCore([], { locale: 'fr' }),
    /locale must be 'en' or 'zh-TW'/);
});

test('engine defaults stay zh-TW for the synced dashboard', () => {
  const { assessments, graph } = assessAll(farmBatch(6));
  const a = assessments.get('farm-1');
  assert.equal(a.riskBand, '極高');
  assert.ok(CJK.test(a.reasons[0].text));
  assert.ok(graph.clusters[0].evidence.includes('共用裝置/IP 雜湊'));
  assert.ok(explainAssessment(a)[0].startsWith('建議結果：'));
  // Explicit engine locale still works for SDK-style callers.
  const en = assessAll(farmBatch(6), undefined, 'en');
  assert.equal(en.assessments.get('farm-1').riskBand, 'very-high');
  assert.ok(!CJK.test(JSON.stringify([...en.assessments.values()])));
  assert.ok(explainAssessment(en.assessments.get('farm-1'), 'en')[0]
    .startsWith('Recommended action:'));
  const core = assessBatchSafeCore(farmBatch(6), { locale: 'en' });
  assert.ok(!CJK.test(JSON.stringify(core.assessments)));
});

test('appeal, summary and agent-verify text follow locale', () => {
  const base = { recommendedAction: 'review', reasons: [] };
  const enAppeal = applyAppealOutcome(base, 'approved');
  assert.ok(!CJK.test(enAppeal.reasons[0].text));
  const zhAppeal = applyAppealOutcome(base, 'approved', { locale: 'zh-TW' });
  assert.equal(zhAppeal.reasons[0].text,
    '申訴成立：人工複核推翻原建議，改為放行；原建議與理由保留供校準。');
  // Client locale applies without being told.
  assert.equal(zhClient.applyAppealOutcome(base, 'approved').reasons[0].text,
    zhAppeal.reasons[0].text);

  assert.ok(!CJK.test(summarizeFeedback([]).notes.join('\n')));
  assert.ok(summarizeFeedback([], { locale: 'zh-TW' }).notes
    .some(n => n.includes('不會自動改門檻')));
  assert.ok(zhClient.summarizeFeedback().notes
    .some(n => n.includes('不會自動改門檻')));

  const declared = { proofLevel: 'self-declared' };
  const opts = { revocations: [], scope: 'reply', expectedAgentId: 'a1' };
  const enVerify = verifyAgentAuthorization(declared, opts);
  assert.equal(enVerify.status, 'declared');
  assert.ok(!CJK.test(enVerify.reasons[0].text));
  const zhVerify = verifyAgentAuthorization(declared,
    { ...opts, locale: 'zh-TW' });
  assert.equal(zhVerify.reasons[0].text,
    '僅宣稱經授權、未提出可驗證證明，不享有授權保護。');
  assert.equal(zhClient.verifyAgentAuthorization(declared, opts)
    .reasons[0].text, zhVerify.reasons[0].text);
});


test('pass card helpers default to English; zh-TW is explicit opt-in', () => {
  const input = { verification: { status: 'declared', payload: {} } };
  const defaultCard = formatPassAdminCard(input);
  assert.equal(defaultCard, formatPassAdminCard(input, 'en'));
  assert.equal(formatPassAdminCard(input, null), defaultCard);
  assert.match(defaultCard, /This AI presented no valid pass/);
  assert.match(defaultCard, /Recommendation:/);
  assert.ok(!CJK.test(defaultCard));

  const zhCard = formatPassAdminCard(input, 'zh-TW');
  assert.match(zhCard, /這個 AI 沒有提出有效的證與即時證明/);
  assert.match(zhCard, /建議：/);

  assert.equal(formatPassMemberLabel(null),
    'AI (authorization not proven)');
  assert.equal(formatPassMemberLabel(null, null),
    'AI (authorization not proven)');
  assert.equal(formatPassMemberLabel(null, 'en'),
    'AI (authorization not proven)');
  assert.equal(formatPassMemberLabel(null, 'zh-TW'),
    'AI（授權未證明）');
});
