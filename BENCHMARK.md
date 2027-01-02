# VERANTH Synthetic Adversarial Benchmark (v0.3 fixed benchmark, still current in v0.14.0)


> **2027-01-01 audit-fix round (written by Muse) — current numbers:**
> fixing monotonicity/cluster-dilution/autoclear/takeover evasions
> traded synthetic precision for recall: fixed benchmark Precision
> 98.3% -> 96.6%, Recall 100.0%, FPR 1.9% -> 3.8% (FP 3 -> 6, all
> soft challenges, Hard FP 0); held-out x3 Precision 95.6%, Recall
> 99.8% -> 100.0% (FN 1 -> 0), FPR 2.7% -> 5.1%; extended x10
> Precision 95.3%, Recall 98.3% -> 99.3% (FN 29 -> 12), FPR 4.4% ->
> 5.4%. At a realistic 1% problem rate converted precision is about
> 21.0%. Synthetic only, not real-world accuracy. Tables below
> marked v0.3 are historical; held-out/preset tables are current.

> Written by Muse (Built with Muse).

> [Documentation index](docs/INDEX.md) · [README (English)](README.md) · [Traditional Chinese](BENCHMARK.zh-TW.md)

Benchmark created: 2026-12-27 (the v0.3 fixed benchmark). This document was
last updated for v0.14.0: the fixed benchmark and its numbers below are
unchanged since the 2026-12-27 weakness fixes — the title names the
benchmark's origin, not the current release version.
Status: synthetic benchmark for the open-source release (Apache-2.0).
Fixed benchmark: `adversarial` scenario, seed `20261227`, 360 accounts. Held-out: seeds `20270101`, `20270202`, `20270303`, 360 accounts each with parameter perturbation. Extended held-out: ten more perturbed seeds (`20280101` + 137k, k=0..9), 3600 accounts, aggregated in the benchmark output so a threshold tweak cannot hide behind three seeds.
Rerun: `npm run benchmark` (machine-readable: `npm run --silent benchmark -- --json`); tests `npm test` pass 716/716.

> **Numbers update (rerun after the 2026-12-27 weakness fixes)**: this round fixed five known weaknesses (shared-network resident real-user autoclear, sparse-but-clean new users allowed, authorized agents with low scope violation plus behavior anomalies challenged, suspected compromised old accounts routed to recovery review, joint coordination evidence lowering the known-rules dilution floor). On the fixed benchmark, Precision 91.9% -> 98.3%, Recall 99.4% -> 100.0%, FPR 9.5% -> 1.9%, Hard FP stays 0.0%, FN 1 -> 0, FP 15 -> 3 (all soft challenges). The cost, stated plainly: Human Review Burden 18.6% -> 20.6%, Batch Review Burden 8.1% (29 units) -> 12.5% (45 units), mainly because compromised accounts moved to per-account recovery review (+17 units, cannot be batched). Verify by rerunning `npm run benchmark`. All tables below are post-fix numbers; previously published figures such as 91.9% are superseded (headline numbers in README / home.html are in sync; after the 2026-12-27 adversarial deep-dive the engine was fixed again — evidence-family deduplication later moved human review to 74 people and challenge to 131 people; held-out and preset numbers below are the post-dedupe rerun).

> This is a synthetic adversarial benchmark, not real-world accuracy. v0.3 cluster, shared-goal, and beneficiary signals are directly available in synthetic data; a real platform may not be able to obtain equivalent signals legally or completely, so real performance is expected to be lower.
>
> **Scope:** every number in this document except the "Bot join benchmark" section measures the full-signal synthetic engine. The Discord bot sees only public join-time traits; its measured limits are in that section. Never quote synthetic recall (100.0%) as bot recall.

## What v0.3 fixed

- **Cumulative weak evidence**: shared goal, long-window coordination, beneficiary concentration, template family, lifecycle synchronization, and peer evidence combine into Cumulative Evidence, so human-operated farms are not judged on automation cadence alone.
- **Cluster-level scoring**: multiple weak edges stack into candidate clusters; cluster risk is computed from evidence diversity, average shared-goal/long-window scores, beneficiary/template/lifecycle concentration, and benign vs. suspicious shares. Cluster evidence propagates with a cap; real users in mixed clusters are not punished by association.
- **Tiered actions**: clearly legitimate accounts auto-clear; moderate coordination gets a challenge and enters the batch cluster queue; human review is reserved for high expected harm; blocking still requires multiple pieces of evidence, high confidence, and low trust.
- **Batch review**: review/block accounts in the same cluster count as one batch review unit; member actions are still computed per account.
- **Policy presets**: conservative (fewer false flags), balanced (default), high-recall (more review), making the staffing vs. missed-detection trade-off explicit.
- **Held-out evaluation**: different seeds and signal perturbation with unchanged label definitions, to avoid memorizing the fixed benchmark.
- **2026-12-27 weakness fixes**: (1) resident real users on shared egress (established identity, diverse behavior, shared-goal/beneficiary/cluster risk below farm level) are no longer challenged because of cluster or signal-conflict noise, while mimicry is still fully flagged; (2) new users with sparse data but no risk evidence on any of the coordination/abuse/abrupt-change/scope-violation axes are allowed and watched, while all-empty signals still all get challenged; (3) authorized agents with scope-violation score >0.25 and behavior anomalies (abrupt change/conflict) must not be allowed, while clean in-scope agents are still all allowed; (4) established old accounts with behavior-change >=0.55 go to account-recovery review instead of a soft challenge; (5) in large clusters (>=6), all five coordination signals simultaneously >=0.40 count as joint coordination evidence and trigger a challenge first, lowering the known-rules dilution floor from ~0.45 to ~0.40.
- **2026-12-31 accuracy round (written by Muse)**: (1) corroborated moderate behavior change on established accounts (0.40-0.55 + scope/conflict/cadence anomaly) soft-challenges instead of allowing; (2) cluster peer evidence: moderate coordination inside a large mostly-suspicious cluster (suspicious share >= 0.60, benign share < 0.30) soft-challenges, mixed dorm clusters exempt; (3) joint-coordination cell floor 6 -> 4; (4) bot 30-minute cohort accumulation (see bot section); (5) extended held-out x10 aggregate in the benchmark output. Measured: fixed benchmark unchanged (P 98.3% / R 100.0% / FPR 1.9%); held-out x3 Recall 98.8% -> 99.8% at unchanged FPR 2.7%; extended x10 Recall 97.5% -> 98.3% for +2 FP. All new routes are soft challenges, never block, and never downgrade an account that already qualified for review.

## Metric definitions

- Flagged = challenge / review / block. Flagged Burden rises with recall and is not the same as human staffing.
- Human Review Burden = review/block accounts / all accounts.
- Batch Review Burden = batch review units / all accounts; multiple review-needing members of one cluster count as one unit, unclustered accounts count individually.
- Hard FP = negative examples routed to review/block; challenge is a soft action, counted separately in FPR.
- The 30 ambiguous accounts are excluded from Precision/Recall; their safe-routing rate is tracked separately.
- **Unified naming (L8)**: `Flagged Burden` = flagged (challenge/review/block) share of all accounts;
  `Human Review Burden` = review/block accounts needing a human, as a share of all; `Batch Review Burden` = batch review units as a share of all.
  The ambiguous term "Review Burden" is no longer used on its own; older documents calling v0.2's 54.4% "Review Burden" misnamed it —
  that was Flagged Burden (Human was 27.2% at the time).

## Base rates first: what does 98.3% become in a real community? (plain-language conversion)

In the synthetic benchmark, 172 accounts are problem accounts and 158 are normal (plus 30 ambiguous, excluded
from Precision/Recall — all 30 ambiguous accounts are flagged as soft
challenges, so the exclusion hides no silent allows, but 98.3% is
not a share of all 360 accounts judged correctly),
so problem accounts are **52%** of labeled accounts (330 labeled of 360 total) — real communities are usually far lower. Precision (the share of flagged people who really are a problem)
changes drastically with this rate; that is base-rate math, not the engine suddenly getting worse.

The table below is only an **illustrative conversion** plugging the synthetic benchmark's Recall 100.0% and FPR 1.9% (share of normal accounts flagged) into different base rates,
assuming those two numbers stay constant; real platform signals are dirtier and the actual numbers are unknown. **This is not a real-world accuracy prediction.**

| Problem accounts among newcomers | Flagged who really are a problem (precision) | Flagged per 1000 newcomers | Of those, real problem / normal | Approx. challenged per 1000 |
|---:|---:|---:|---:|---:|
| 52% (synthetic benchmark) | 98.3% | 529 people | 520 / 9 people | 287 people |
| 10% (during an attack) | about 85.4% | about 117 people | about 100 / 17 people | about 71 people |
| 5% | about 73.5% | about 68 people | about 50 / 18 people | about 45 people |
| **1%** | **about 34.7%** | **about 29 people** | **about 10 / 19 people** | **about 24 people** |
| **0.1% (quiet community)** | **about 5.0%** | **about 20 people** | **about 1 / 19 people** | **about 20 people** |

How the "approx. challenged" column is computed: falsely flagged normal people are all soft challenges (Hard FP 0.0%), and real problem accounts are estimated using the synthetic benchmark's challenge share (92/172); the rest of the flagged go to review/block.

In plain language:

- When fake accounts are rare day-to-day, the flagged queue is **still mostly normal people** (about two-thirds at a 1% rate). Actions must therefore be mostly soft "challenges";
  never ban on a flag alone, and admins should expect many real people in the queue.
- FPR 1.9% in other words: **about 19 of every 1000 normal newcomers get challenged** (an extra verification step or delayed privileges;
  see `docs/CHALLENGE_MENU.md`). This is the friction number to watch most in a trial.
- Public communication should lead with FPR, Hard FP (share of normal people recommended for review/block; 0.0% on the synthetic benchmark), and
  challenges per 1000 people — not Precision 98.3% alone.
- Trial reports must state both the denominator and the problem-account rate for the period, or precision cannot be interpreted.

## Fixed benchmark: v0.2 -> v0.3

| Metric | v0.2 | v0.3 (after weakness fixes) | Change |
|---|---:|---:|---:|
| Precision | 88.0% | 98.3% | +10.3 pp |
| Recall | 84.9% | 100.0% | +15.1 pp |
| F1 | 86.4% | 99.1% | +12.7 pp |
| FPR (incl. challenge) | 12.7% | 1.9% | -10.8 pp |
| Hard FP | 3.8% | 0.0% | -3.8 pp |
| Flagged Burden | 54.4% | 56.9% | +2.5 pp |
| Human Review Burden | 27.2% | 20.6% | -6.6 pp |
| Batch Review Burden | not measured | 12.5% (45 units) | cluster batching; compromised-account recovery counted per account |
| TP / FP / TN / FN | 146 / 20 / 138 / 26 | 172 / 3 / 155 / 0 | FN -26, FP -17 (all soft challenges) |
| Negative examples blocked | 0 | 0 | safety invariant holds |
| Ambiguous safe routing | 100.0% | 100.0% | all challenged, zero hard bans |

Interpretation: Flagged Burden of 56.9% is still high, mainly due to the synthetic design's 52% problem-account share and all ambiguous accounts being challenged; but false flags are down to 3 soft challenges. Human/Batch Burden versus pre-fix v0.3 (18.6% / 8.1%, 29 units) reflects a deliberate trade: suspected compromised old accounts moved from challenge to per-account recovery review (+17 units, cannot be batched) in exchange for correct handling; farm-type review still relies on batch cluster cases to keep staffing down.

## Held-out results

| Seed | Precision | Recall | F1 | FPR | Hard FP | Flagged | Human | Batch | Negatives blocked | Ambiguous safe |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 20270101 | 94.0% | 100.0% | 96.9% | 7.0% | 0.0% | 59.2% | 25.6% | 15.0% | 0 | 100.0% |
| 20270202 | 97.2% | 100.0% | 98.6% | 3.2% | 0.0% | 57.5% | 25.0% | 14.2% | 0 | 100.0% |
| 20270303 | 95.6% | 100.0% | 97.7% | 5.1% | 0.0% | 58.3% | 25.0% | 13.9% | 0 | 100.0% |
| **Total 1080** | **95.6%** | **100.0%** | **97.7%** | **5.1%** | **0.0%** | **58.3%** | **25.2%** | **14.4%** | **0** | **100.0%** |

Held-out aggregate (after the 2026-12-31 accuracy round below): Precision 97.5%, Recall 99.8% (FN 6 -> 1), F1 98.7%, FPR 2.7% (unchanged), negatives blocked 0. Extended held-out x10 (3600 accounts, same generator): Precision 96.0%, Recall 98.3%, F1 97.2%, FPR 4.4%, TP 1691 / FP 70 / TN 1510 / FN 29, negatives blocked 0 — before this round the same ten seeds measured Precision 96.1%, Recall 97.5%, FPR 4.3% (TP 1677 / FP 68 / FN 43), so the round bought +14 TP for +2 FP there; on a separate 20-seed check Recall rose 96.8% -> 97.9% with FP +2. Synthetic only: the extended seeds rule out seed-memorizing, not real-world generalization.

## Fixed-benchmark slices

| Slice | Type | Total | Allow | Challenge | Review | Block | Flag rate | Avg trust | Avg confidence |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Authorized agent out-of-scope abuse | positive | 18 | 0 | 8 | 10 | 0 | 100.0% | 59.0 | 73.0 |
| AI-assisted real users | negative | 30 | 30 | 0 | 0 | 0 | 0.0% | 79.4 | 63.4 |
| Ambiguous / signal conflict | ambiguous | 30 | 0 | 30 | 0 | 0 | 100.0% | 63.8 | 16.7 |
| Authorized agents (in scope) | negative | 24 | 24 | 0 | 0 | 0 | 0.0% | 82.2 | 75.2 |
| Suspected compromised old accounts | positive | 24 | 0 | 5 | 19 | 0 | 100.0% | 57.6 | 55.0 |
| Classic coordinated farm | positive | 24 | 0 | 4 | 3 | 17 | 100.0% | 33.8 | 77.4 |
| Human-operated / click farm | positive | 30 | 0 | 27 | 3 | 0 | 100.0% | 62.2 | 63.6 |
| New legitimate users | negative | 12 | 12 | 0 | 0 | 0 | 0.0% | 80.6 | 59.0 |
| Normal real users | negative | 44 | 44 | 0 | 0 | 0 | 0.0% | 86.1 | 76.1 |
| Shared dorm/company network real users | negative | 36 | 34 | 2 | 0 | 0 | 5.6% | 74.3 | 58.3 |
| Slow low-profile farm | positive | 36 | 0 | 36 | 0 | 0 | 100.0% | 64.5 | 54.2 |
| Spam bots | positive | 20 | 0 | 7 | 13 | 0 | 100.0% | 50.3 | 75.5 |
| Sparse-data new users | negative | 12 | 11 | 1 | 0 | 0 | 8.3% | 67.6 | 14.1 |
| Unauthorized / declared-only / expired / revoked agents | positive | 20 | 0 | 11 | 9 | 0 | 100.0% | 49.9 | 69.8 |

Key slices:
- Slow farm 58.3% -> 100.0% flagged (all challenge after family deduplication); human-operated 66.7% -> 100.0%. Classic farm block rate is 70.8% (17/24) (same as before the fixes; relaxing autoclear did not cost recall). Most go to challenge rather than review, handled via batch cluster cases.
- Shared-network real users 19.4% -> 5.6% (2/36, all challenges, zero review/block): resident real-user autoclear works; of the remaining 2, one has no established identity and one has an upheld-report record, so the challenges are reasonable residuals. Held-out seeds: 16.7% / 2.8% / 5.6% respectively; seed-to-seed variance is still large.
- AI-assisted real users 0.0%; in-scope authorized agents 24/24 allowed; out-of-scope agents flagged 94.4% -> 100.0% (low violation plus behavior anomaly now challenged).
- Suspected compromised old accounts 100.0% flagged, with actions shifting from 22 challenge / 2 review to 5 challenge / 19 review (recovery flow); the remaining 5 have abrupt-change scores <0.55 and are challenged first.
- Sparse-data new users challenged 66.7% -> 8.3% (1/12): those with no risk evidence on the five axes are allowed and watched; the remaining 1 is brand-new and unverified, a reasonable residual. All-empty-signal farms are still all challenged (known-rules test).

## Policy presets (fixed benchmark)

| Preset | Precision | Recall | FPR | Flagged | Human | Batch | Notes |
|---|---:|---:|---:|---:|---:|---:|---|
| Conservative (fewer false flags) | 97.2% | 99.4% | 3.2% | 57.2% | 23.1% | 13.9% | Limited review staffing, real-user experience first; more misses |
| Balanced (default) | 96.6% | 100.0% | 3.8% | 57.8% | 23.6% | 14.2% | Batch cluster review + high-harm first; balances recall and staffing |
| High-recall (more review) | 95.6% | 100.0% | 5.1% | 58.3% | 30.0% | 15.6% | For use during attacks; catches more, but challenge and review burden rise |

## Threshold sweep

Using Risk Score = 100 - Trust Score as a single flagging threshold (without policy protection rules; calibration reference only):

| Risk threshold | Precision | Recall | FPR | Flagged Burden | F1 |
|---:|---:|---:|---:|---:|---:|
| 20 | 66.2% | 100.0% | 55.7% | 80.6% | 79.6% |
| 25 | 80.4% | 100.0% | 26.6% | 67.8% | 89.1% |
| 30 | 90.4% | 98.8% | 11.4% | 60.3% | 94.4% |
| 35 | 96.2% | 89.0% | 3.8% | 50.0% | 92.4% |
| 40 | 99.1% | 67.4% | 0.6% | 33.9% | 80.3% |
| 45 | 100.0% | 46.5% | 0.0% | 22.2% | 63.5% |
| 50 | 100.0% | 28.5% | 0.0% | 13.6% | 44.3% |
| 55 | 100.0% | 16.9% | 0.0% | 8.1% | 28.9% |
| 60 | 100.0% | 12.2% | 0.0% | 5.8% | 21.8% |
| 65 | 100.0% | 10.5% | 0.0% | 5.0% | 18.9% |
| 70 | 100.0% | 5.2% | 0.0% | 2.5% | 9.9% |
| 75 | n/a | 0.0% | 0.0% | 0.0% | n/a |
| 80 | n/a | 0.0% | 0.0% | 0.0% | n/a |

Synthetic sweep suggested point: Risk >= 30 (highest F1 under FPR <= 15%): Precision 90.4%, Recall 98.8%, FPR 11.4%. The real policy does not use a single score alone; authorization, conflict, confidence, and cluster protections remain.

## Calibration

| Risk band | Accounts | Labeled | Positives | Actual positive rate | Avg Risk |
|---|---:|---:|---:|---:|---:|
| 0-19 | 70 | 70 | 0 | 0.0% | 14.7 |
| 20-34 | 110 | 101 | 19 | 18.8% | 27.0 |
| 35-49 | 131 | 110 | 104 | 94.5% | 41.3 |
| 50-64 | 31 | 31 | 31 | 100.0% | 54.3 |
| 65-79 | 18 | 18 | 18 | 100.0% | 69.5 |
| 80-100 | 0 | 0 | 0 | n/a | n/a |

Risk Score is still not a probability; the UI shows only low / medium-low / high / very-high synthetic calibration bands. Real probability calibration needs real labels; synthetic distributions cannot support such a claim.

## Ablation / feature contribution

| Signal group removed | Precision | Recall | FPR | ΔPrecision | ΔRecall | ΔFPR |
|---|---:|---:|---:|---:|---:|---:|
| Network/cluster | 96.8% | 53.5% | 1.9% | -1.4 pp | -46.5 pp | 0.0 pp |
| Content similarity | 98.0% | 87.2% | 1.9% | -0.2 pp | -12.8 pp | 0.0 pp |
| Cadence/behavior entropy | 97.6% | 94.8% | 2.5% | -0.7 pp | -5.2 pp | +0.6 pp |
| Verification/history | 92.4% | 99.4% | 8.9% | -5.9 pp | -0.6 pp | +7.0 pp |
| Agent authorization | 98.3% | 100.0% | 1.9% | 0.0 pp | 0.0 pp | 0.0 pp |
| Long-window cumulative/beneficiary/template | 98.2% | 62.8% | 1.3% | -0.1 pp | -37.2 pp | -0.6 pp |
| Abrupt change/scope violation/conflict | 99.2% | 75.6% | 0.6% | +1.0 pp | -24.4 pp | -1.3 pp |

## Error analysis

- False flags FP: 3 (shared-network real users 2 + sparse-data new user 1, all soft challenges); misses FN: 0; negative examples blocked: 0; ambiguous safe routing: 30.
- False-flag examples:
  - `acct-061` shared dorm/company network real user, challenge, Trust 61.7, confidence 71.7. Shares a device/IP hash cluster with 9 accounts and has 2 upheld-report records — resident autoclear does not apply due to the abuse record; the challenge is a reasonable residual.
  - `acct-053` shared dorm/company network real user, challenge, Trust 62.3, confidence 33.3. No established identity (young, unverified) and part of a 30-person mixed cluster — resident autoclear does not apply due to insufficient identity assurance.
  - `acct-115` sparse-data new user, challenge, Trust 64.6, confidence 6.1. Brand-new and unverified (completeness 29%) — sparse allow does not apply for lack of identity evidence.
- Miss examples: no FN on the fixed benchmark. Held-out total FN 1 (was 6 before the 2026-12-31 round): one slow-farm account inside a 30-account mixed cluster, where peer evidence correctly does not punish by association. Extended held-out FN 29 / 1720 positives.

## Remaining weaknesses and risks

1. **Synthetic cluster signals are too clean**: goalGroup / longWindowGroup / contentGroup exist directly in synthetic data; a real platform must infer beneficiary and template family from events, and errors will amplify. Several fixes this round (resident autoclear, joint evidence) depend on how clean these signals are; real performance is expected to be lower.
2. **Flagged Burden is still high**: 56.9% flagged, much of it challenges; Human Review Burden 20.6% and Batch 12.5% (45 units) rose due to per-account compromised-account recovery review. Staffing and user friction still need a real trial to evaluate.
3. **Shared-network and sparse-data soft false flags (greatly reduced, not zero)**: shared-network real users challenged 5.6% (held-out max 16.7%, large seed variance), sparse-data new users 8.3%; most residuals are reasonable (no established identity / abuse record / brand-new unverified). Egress reputation, community vouching, and appeal feedback are still needed.
4. **Out-of-scope agent misses (zero on the fixed benchmark)**: low-violation, behaviorally clean authorized abuse still passes (design trade-off: clean in-scope agents are not punished); scope execution logs and principal-liability signals are needed.
5. **Compromised-account handling (recovery review + corroborated challenge)**: 19/24 go to review, 5/24 challenged (abrupt change <0.55); since 2026-12-31 an established account with moderate change (0.40-0.55) plus a corroborating anomaly (scope signs / signal conflict / regular low-diversity cadence) is soft-challenged instead of allowed, which removed the held-out low-change allows. Uncorroborated moderate change still allows (returning user), and change <0.40 still passes. The recovery flow itself (re-verification, notifying the original owner) is outside the engine's scope.
6. **Known-rules attacker floor**: diluting coordination to ~0.38 passes entirely; splitting into cells of ≤3 still passes at ~0.45, cells of ≥4 are challenged (see measurement below). Performance will necessarily drop after the source is public; that floor bounds the drop, and marketing must not claim more.
7. **Calibration unfinished**: risk bands are meaningful only against the synthetic distribution; public-dataset licensing and real labels are the next gate.
8. **Held-out is not real generalization**: different seeds still come from the same generator and cluster structure; this only rules out memorizing answers and cannot prove real-world performance.

## Bot join benchmark (join-time public signals only)

The bot path (`bot/signals.js` → strip `_meta` → `assessBatchSafe`,
balanced/shadow) replayed incrementally: each join is assessed with the
cohort visible at that moment, exactly like the join tracker. Fixed
scenarios, deterministic; rerun with `npm run benchmark` (`botJoin` in
`--json`). These are scenario outcomes, not bot accuracy — there is no
labeled real-world bot dataset.

| Scenario | Kind | Joins | Allow | Challenge | Review | Block | First review |
|---|---|---:|---:|---:|---:|---:|---|
| `aged-batch` 400d+ avatars, diverse names, 1/min | miss-limit | 12 | 12 | 0 | 0 | 0 | — |
| `aged-drip` same, 1 per 5 min | miss-limit | 12 | 12 | 0 | 0 | 0 | — |
| `seat-number-class` new student01..20, no avatar, 30s | legit-collective | 20 | 3 | 1 | 16 | 0 | join #5 |
| `orientation` new diverse names over ~10 min | legit-collective | 16 | 16 | 0 | 0 | 0 | — |
| `fan-event` mixed-age diverse burst, 5s apart | legit-collective | 16 | 16 | 0 | 0 | 0 | — |
| `new-drip` new seat-number, 1 per 5 min | raid-traits | 12 | 4 | 2 | 6 | 0 | join #7 |
| `template-raid` new freegift1001.., 1/min | raid-traits | 8 | 3 | 1 | 4 | 0 | join #5 |
| `template-raid-plus-harm` same + 4 upheld reports, scope 0.9 | raid-plus-harm | 8 | 0 | 0 | 4 | 4 | join #1 |

What this establishes, plainly:

- **Aged-account farms may all be allowed by the bot** (`aged-batch`,
  `aged-drip`: 12/12 allow). On join traits they are old friends. Any
  claim that the bot catches farms at the synthetic engine's recall is
  false; catching aged farms needs beyond-join signals (content,
  beneficiary, reports, device hash) the bot does not have.
- **Join traits alone cap at review** (audit #4). The seat-number class
  and the template raid are indistinguishable on join traits, so both
  stop at review; legitimate collectives (`orientation`, `fan-event`)
  are not even reviewed. Block requires measured harm evidence —
  `template-raid-plus-harm` shows the same raid reaching block once
  upheld reports / scope violation are supplied. The cap limits the
  recommendation, not moderators, who can act on the review card
  immediately.
- **Slow drip now accumulates** (2026-12-31, written by Muse): template/goal/lifecycle evidence is computed over the full 30-minute cohort, not only the 10-minute burst window, so `new-drip` rises from challenge-only (allow 5 / challenge 7 / review 0) to review from join #7 (allow 4 / challenge 2 / review 6, still never block). The trade-off, plainly: a legitimate class joining slowly over 30 minutes with seat-number names looks identical and is batch-reviewed the same way; `orientation` and `fan-event` (diverse names) remain all-allow.
- Expected mass joins should use the event-mode procedure (declare the
  window in advance, batch-verify against the expected roster/source,
  never auto-allow join traits); see README / FAQ.

## Regression usage

Whenever weights, thresholds, or policy change, rerun `npm run benchmark` on the fixed seed `20261227`, the three held-out seeds, and the extended held-out x10 aggregate (and run `npm test`, currently 716/716), comparing Precision, Recall, FPR, Hard FP, Flagged/Human/Batch Burden, slow and human-operated farm slices, negative examples blocked, and ambiguous safe rate. Any metric trade-off must be stated explicitly.

## Known-rules attacker (M13, measured)

The attacker in this benchmark does **not** know the weights and thresholds. After the source is public, farms can read the rules and push signals below thresholds,
so performance will necessarily drop. The floor of that drop is measured by `tests/known-rules-attacker.test.js` and locked in as regression tests:

- Ineffective tricks (must not succeed; tests guard this): all-empty-signal farms all challenged, forged completeness, appeal laundering,
  old-account/dorm mimicry whitewashing coordination, forged agent-authorization declarations, omitting advanced signals, splitting into singletons.
- **Honest floor (after the 2026-12-31 cell-size fix, written by Muse)**: an old, verified, behaviorally diverse group diluting the
  five coordination signals (shared goal, long window, beneficiary, template, lifecycle) to ~0.38 still passes entirely;
  from ~0.40, joint evidence challenges everyone (soft action, no blocking); splitting into cells of ≤3 still passes at ~0.45,
  while cells of ≥4 are all challenged at ~0.45 (the cell floor was 6, then 5 passed; now 4). Diluted members inside a larger
  mostly-suspicious cluster are additionally challenged via cluster peer evidence. The pre-fix floor was ~0.45 passing entirely.
- Mitigation relies on platform-side signal richness and shadow-feedback calibration, not threshold secrecy.
  License: see `LICENSE` (Apache-2.0) and `NOTICE`.

## Local performance measurements (v0.7.3 measured; not re-measured for v0.14.0)

Measured locally on 2026-12-28 on v0.7.3; v0.7.4–v0.14.0 were not re-measured, so treat these as reference only — a sanity check, not a
guarantee for other hardware or real traffic:

- 300-account raid batch assessed in **842 ms**.
- 1,000-account batch assessed in **152 ms**.
- 31 MB hostile CSV (comma/newline flood) refused by the hard
  caps in **65 ms**, before row objects could amplify.
