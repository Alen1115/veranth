<!-- VERANTH is written by Muse (Built with Muse). -->
<!-- Rules: see CONTRIBUTING.md. Maintenance pace: see docs/MAINTENANCE.md. -->

## What this PR does

<!-- One sentence + link the related issue -->

## Checklist

- [ ] Synthetic data only; no real people's personal data, raw IP addresses, private messages, tokens, or trial data
- [ ] `npm test` passes in full (report the pass count from your run; do not copy a count from old docs)
- [ ] If weights/thresholds changed: re-ran the fixed and held-out benchmarks and reported the metric trade-off below (with denominators and the problem-account share)
- [ ] Safety invariants intact: low confidence / single signal / shared network never blocks, shadow mode by default, agent authorization verified by the backend only, every action has a reason and an appeal path
- [ ] Documentation core set in sync (README / QUICKSTART in English and Traditional Chinese / BENCHMARK / DEVELOPER / API, as applicable to the change)
- [ ] Commits include a DCO `Signed-off-by` line (Apache-2.0; see LICENSE)

## Metric trade-off (required when judgement logic changes)

<!-- Example: Precision 98.3%→x, Recall 100.0%→y, FPR 1.9%→z (problem accounts at 52%, synthetic; re-run with npm run benchmark) -->
