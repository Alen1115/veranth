# What "challenge" actually means: the action menu

> Written by Muse (Built with Muse).

> [Documentation index](INDEX.md) · [README](../README.md) · [Quickstart](QUICKSTART.md) · [繁體中文](CHALLENGE_MENU.zh-TW.md)

Status: product definition (current as of v0.12.0). VERANTH only
recommends actions; the actual steps are carried out by the platform
or community moderators. The Discord bot is recommend-only
(shadow): it records "which item would have been chosen if this were
enforced" without actually enforcing anything.

Why define this: in the synthetic benchmark, 131 of 360 accounts land in
challenge — the single largest outcome (current synthetic benchmark;
re-run with `npm run benchmark`). Without a definition, each platform would have to invent its own,
friction would be uncontrollable, and trials would have nothing to measure.
VERANTH explicitly does not do CAPTCHA, so "challenge" has to be the set of
soft, reversible, human-friendly actions below.

## The menu (lightest to heaviest; items can be combined)

| Code | Action | Fits when | Cost to a real person | Clears when |
|---|---|---|---|---|
| `delayed-privileges` | Delayed privileges: can browse/post, but temporarily cannot DM strangers, post links, claim rewards, or invite | New accounts, sparse data, soft false flags on shared networks | Low; normal use is barely affected | Observation period ends with nothing abnormal; clears automatically |
| `rate-limit` | Rate limit: lower caps on posting/joining/reward-claim frequency | Synchronized joins, during a raid, templated content | Low to medium | Rate returns to normal, or the observation period ends |
| `extra-verification` | Extra verification: the platform's existing methods (email / phone / community vouching / invite from a long-standing member) — **not** ID documents, not biometrics, and not CAPTCHA as the only path | Low identity assurance but otherwise weak evidence | Medium; there must be an alternative path for people who cannot verify | Verification completes, or a moderator overrides |
| `observation` | Observation period: no usage limits; flagged in the moderator queue for N days, escalated only if something abnormal happens | Ambiguous cases, conflicting signals, long-window evidence still accumulating | Almost zero | Period ends with nothing abnormal; flag removed automatically |
| `reward-hold` | Reward hold: giveaway/reward payouts held for batch review, not confiscated | Giveaway farms, concentrated beneficiaries | Medium; the reason category and appeal route must be disclosed | Batch review completes |

## Selection principles

1. **Light before heavy**: default to `delayed-privileges` + `observation`;
   add `rate-limit` / `reward-hold` only as evidence gets stronger and harm
   more immediate.
2. **Reversible and time-boxed**: every challenge needs an automatic clearing
   condition and a maximum duration (7–14 days suggested); never indefinite.
3. **Notice and appeal**: users must know what they're restricted from, for
   how long, and how to appeal; give the reason category only, without
   disclosing threshold details.
4. **No guilt by association**: cluster evidence supports batch review, not
   challenging the whole cluster at once; judge evidence strength account by
   account.
5. **Legitimate agents**: an agent whose authorization is proven and who stays
   in scope does not enter challenge; out-of-scope behavior is handled from
   this menu in proportion to the overreach.
6. **Measurement**: during trials, record for each challenged person the code
   actually used (or hypothetically chosen, in shadow mode), clearing time,
   appeals, and appeal success rate (suggested field:
   `challenge_action_code`); otherwise friction cannot be evaluated.
7. **Base-rate reality**: when fake accounts are 1% of signups, most
   challenged people are normal (converted precision is about 34.7%; roughly
   19 of every 1,000 normal new members get a soft challenge — see the
   base-rate conversion in `../BENCHMARK.md`), so challenge cost must be low
   enough that "a normal person wrongly challenged just waits a little
   longer." That is a hard constraint on this menu's design. Synthetic metrics
   do not equal real-world accuracy; trials run shadow-only throughout,
   recording hypothetical codes only.

## Example notice wording (for a challenged real person; don't scare them)

> Hi — your account just joined. To keep fake-account floods out, new members
> temporarily can't post links or DM strangers for the first few days;
> everything else works normally, and the limit lifts automatically when the
> period ends. This is not a ban, and it doesn't mean you're a fake account.
> If you think this is a mistake, tell us through our appeal channel
> (name the real channel here) and we'll reply and reconsider within
> the stated time limit (state the real deadline here).

The point: state clearly what's restricted, for how long, and how to appeal;
no public labels, no disclosed threshold details.

## What does not belong in "challenge"

Automatic bans, public labels/blacklists, requiring ID documents or
biometrics, indefinite restrictions, and using challenge as punishment. If
those are ever wanted, they belong to review/block policy and need separate
approval and an appeal-process design; they are not part of this menu.
