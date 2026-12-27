// Shared synthetic fixtures for SDK tests. Internal prototype only.
export const normalSignals = {
  accountAgeDays: 900, activeDays: 300, cadenceRegularity: 0.18, contentSimilarity: 0.08,
  sharedHashClusterSize: 1, networkClustering: 0.12, verificationLevel: 'oauth',
  behaviorEntropy: 0.85, syncScore: 0.05, reportsUpheld: 0,
  dataCompleteness: 0.9, dataFreshness: 0.95
};
export const newUserSignals = {
  accountAgeDays: 0, activeDays: 1, cadenceRegularity: 0.3, contentSimilarity: 0.15,
  sharedHashClusterSize: 1, networkClustering: 0.2, verificationLevel: 'email',
  behaviorEntropy: 0.75, syncScore: 0.1, reportsUpheld: 0,
  dataCompleteness: 0.55, dataFreshness: 0.95
};
export const farmSignals = {
  accountAgeDays: 2, activeDays: 2, cadenceRegularity: 0.88, contentSimilarity: 0.9,
  sharedHashClusterSize: 18, networkClustering: 0.85, verificationLevel: 'none',
  behaviorEntropy: 0.16, syncScore: 0.92, reportsUpheld: 0,
  dataCompleteness: 0.9, dataFreshness: 0.95, goalCoordinationScore: 0.88,
  longWindowCoordination: 0.86, beneficiaryConcentration: 0.85,
  templateFamilyScore: 0.88, lifecycleSyncScore: 0.9
};
// Slow / human-operated farm: human-like cadence, weak short-window signals,
// strong long-window + common-goal cumulative evidence.
export const slowFarmSignals = {
  accountAgeDays: 400, activeDays: 120, cadenceRegularity: 0.35, contentSimilarity: 0.45,
  sharedHashClusterSize: 2, networkClustering: 0.5, verificationLevel: 'email',
  behaviorEntropy: 0.6, syncScore: 0.3, reportsUpheld: 0,
  dataCompleteness: 0.85, dataFreshness: 0.9, goalCoordinationScore: 0.85,
  longWindowCoordination: 0.88, beneficiaryConcentration: 0.82,
  templateFamilyScore: 0.7, lifecycleSyncScore: 0.75
};
export const sharedNetworkSignals = {
  ...normalSignals, sharedHashClusterSize: 24
};
export const aiAssistedSignals = {
  accountAgeDays: 800, activeDays: 350, cadenceRegularity: 0.82, contentSimilarity: 0.3,
  sharedHashClusterSize: 1, networkClustering: 0.15, verificationLevel: 'oauth',
  behaviorEntropy: 0.4, syncScore: 0.1, reportsUpheld: 0,
  dataCompleteness: 0.9, dataFreshness: 0.95, goalCoordinationScore: 0.1,
  longWindowCoordination: 0.12
};
export const agentSignals = {
  accountAgeDays: 300, activeDays: 250, cadenceRegularity: 0.85, contentSimilarity: 0.35,
  sharedHashClusterSize: 1, networkClustering: 0.2, verificationLevel: 'oauth',
  behaviorEntropy: 0.45, syncScore: 0.2, reportsUpheld: 0,
  dataCompleteness: 0.9, dataFreshness: 0.95, scopeViolationScore: 0.05
};
export const compromisedSignals = {
  accountAgeDays: 2000, activeDays: 900, cadenceRegularity: 0.7, contentSimilarity: 0.6,
  sharedHashClusterSize: 3, networkClustering: 0.4, verificationLevel: 'oauth',
  behaviorEntropy: 0.3, syncScore: 0.5, reportsUpheld: 1,
  dataCompleteness: 0.85, dataFreshness: 0.9, behaviorChangeScore: 0.92,
  signalConflictScore: 0.6
};
export function farmBatch(n, signals = farmSignals, prefix = 'farm') {
  return Array.from({ length: n }, (_, i) => ({
    id: `${prefix}-${i + 1}`, platform: 'discord', declaredType: 'human',
    hashGroup: 'h_farm-exit', contentGroup: 'template:promo-a',
    syncGroup: 'window:raid-1', goalGroup: 'reward:giveaway-x',
    longWindowGroup: 'campaign:giveaway-x',
    signals: { ...signals }
  }));
}
