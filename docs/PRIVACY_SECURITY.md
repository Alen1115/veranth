# VERANTH Privacy and Security

> Written by Muse (Built with Muse).

> [Documentation index](INDEX.md) · [README (English)](../README.md) · [Quickstart](QUICKSTART.md) · [Traditional Chinese](PRIVACY_SECURITY.zh-TW.md)

VERANTH is a risk-recommendation system, not a verdict of fact. Collecting data
the wrong way to produce a score will damage user trust more than fake accounts
themselves. The following is the minimum bar for any deployment; before a
real trial, review again against the target market's laws and platform terms.

## Plain-language version first (for admins and members)

- **What it looks at**: public signals, or signals the platform already has, at join/signup time — for example account age,
  join cadence, whether names follow the same template, and whether a crowd arrives all at once. The Discord bot version only looks at
  public data available at join time.
- **What it does not look at**: no DMs, no message content, no identity documents, no face/biometric recognition,
  no real-name requirement. The bot has no kick/ban capability; it only posts suggestion cards for admins.
- **A score is not a verdict**: a high score only means "worth an admin taking a second look"; it does not mean the person
  is a fake account. Most flagged people may be normal (see the base-rate warning in the README),
  so the default is recommend-only, and any action must be appealable and reversible.
- **Where data lives**: by default the bot's join cohort lives only in RAM and a restart forgets it — but suggestion cards stay in your Discord admin channel until you delete them, and console logs contain joining members' display names and recommendations (plus guild/channel/role names in privacy checks), so logs are member data. The baseline always runs in RAM and declared activity windows always live in RAM; only their persistence to a file is opt-in, as are the optional memory file, feedback store, and Pass registry + state file on the admin's machine. In official mode (live, free) the same per-guild data lives on the operator's free host (Bot-Hosting.net); see [PRIVACY.md](PRIVACY.md). ⚠️ If that admin channel is ever made public, its full history — every old card with names and scores — becomes visible; clear the channel before making it public.
  With the SDK version, the integrating platform decides retention; before a trial, tell members clearly the purpose,
  retention period, and deletion method (see "Retention and deletion").
- **If you are misjudged**: see the concrete steps under "False positives, appeals, and human override" below;
  a successful appeal must correct/delete the wrong label so the same mistake does not keep happening.

## Data minimization

- Send only the signals needed for the decision (0-1 scores, counts, group ids), not raw content,
  DMs, complete behavior logs, or identity-document data.
- No biometrics, no KYC, no real name as the only path.
- Event metadata (the extra fields on an event) holds only already-minimized fields; do not stuff full post text into metadata.

## Hashing identifiers

- Hash identifiers such as IP, device id, and email before use: `hashIdentifier(value, {salt})`.
- The salt (the secret string mixed into the hash so others cannot guess the original value) differs per tenant, is at least 32 random bytes
  (16 varied characters is the hard floor and triggers a weak-salt warning),
  lives in a secret manager (a tool dedicated to storing secrets; never hard-code it), and rotates regularly;
  rotation severs historical cluster links, so plan a transition period.
- Group ids (hashGroup and the like) should expire, to avoid permanently tracking the same device/egress.

## Shadow mode first

- Every new integration starts in shadow: record recommendations and reasons only; do not execute challenge/review/block.
- Use shadow results to measure false-positive slices (shared-network real users, AI-assisted real users, new users),
  and only enforce after confirming admin burden and the appeal process.
- Enforce in stages too: challenge/review first; block only for multi-evidence, high-confidence cases.

## False positives, appeals, and human override

- Every action must carry reason codes and text; anyone flagged must have an appeal entry point.
- Admins can override (disregard the recommendation and apply their own decision); the override reason and decision go into the audit log. Appeal/override are dashboard practice + SDK feedback, not Discord-bot built-ins — the community runs its own appeal channel.
- Low confidence, conflicting signals, or sparse data never auto-block.
- A shared network (dorm/company egress) is not itself evidence of guilt; guilt-by-association actions against everyone are forbidden.

An appeal process must at minimum do the following (write it before the trial; do not improvise after a false positive):

1. **Notice**: the restricted person must know what is restricted, for how long, and the reason category
   (for example "new account + joined together with a group of accounts"), without disclosing threshold details.
   Do not publicly label them a fake account.
2. **Entry point**: provide an appeal channel someone actually reads (form / DM an admin /
   appeal link); do not just write "contact us if you have questions" with nobody replying.
3. **Time limit**: state a response deadline up front (for example within 3 days); soft challenge restrictions
   must also auto-expire (see [CHALLENGE_MENU.md](CHALLENGE_MENU.md)).
4. **Override and cleanup**: a successful appeal lifts the restriction, corrects or deletes the wrong label,
   and records it as calibration evidence; the same person must not be repeatedly blocked by the same stale label.

## Fail mode

- `failMode` is the default behavior when the system errors. `'closed'` (recommended for signup/rewards/privilege escalation): assessment failure goes to human review, never auto-block;
  this prevents attackers from deliberately sending bad data to bypass checks.
- `failMode: 'open'`: assessment failure allows and logs the error; only for low-risk, availability-first flows,
  not recommended for signup, reward claims, or privilege escalation.
- Monitor error rates in both modes; if errors spike, degrade to pure shadow.

## Keys and credentials (prototype limits)

- The agent-credential prototype uses in-memory Ed25519 (signature algorithm) keys: no issuer registry, no rotation,
  no HSM (dedicated key-storage hardware), no transparency log, no hosted revocation service. **Do not ship this as-is.**
- A production version must define: who may issue, how public keys are distributed and verified, revocation propagation deadlines,
  principal liability, and handling of lost/stolen credentials.
- API keys / hash salts live only in a secret manager and environment variables;
  never write them into code, examples, or docs; placeholders in examples are not real keys.

## Retention and deletion

- Signals, assessment results, and audit logs need retention periods and a deletion mechanism;
  before a trial, explain purpose, period, and deletion method to community admins and users.
- After a successful appeal, correct or delete the wrong label to avoid repeat false positives.
- Exported reports contain scores and reasons; protect and transmit them at personal-data grade.

## Threat notes

- **Rules being bypassed**: layer the open-source core apart from private cloud signals; a public benchmark
  does not mean publishing all real-time signals and thresholds.
- **The system being abused to label others**: restrict query and batch-scoring permissions, audit callers,
  and do not offer a public "is this account a bot?" lookup.
- **Cluster guilt by association**: evidence propagation in mixed clusters (real users + farm) is capped,
  member actions are computed per account, and batch review does not mean batch banning.
- **Authorized agents being abused**: authorization protects only in-scope behavior; out-of-scope actions, abrupt changes, and
  abuse history void the protection, and the principal must be accountable and revocable.
- **Data-breach liability**: collect less, hash identifiers, retain briefly —
  the first line of defense for legal and trust risk.


- **Agent objects are bearer objects**: the verified-agent object
  carries protection to whichever account it is attached to. Bind it
  server-side to the exact verified account/agent; never accept one
  from the client or move it between accounts.
- **One bot instance, careful state restores**: run exactly one bot
  instance per community (two instances accept the same proof twice
  and race state writes). Restoring an old registry/state backup
  rolls back consumed nonces, observation times, and revocations —
  a captured proof can replay and a revoked pass can revive. Treat
  restores as security events and re-check revocations afterwards.
- **CSV exports need escaping**: display names and reason text are
  user-influenced; quote CSV cells and neutralize formula-leading
  characters (`= + - @`, tab/CR, even after leading whitespace) or a
  spreadsheet may execute the cell as a formula.

## Remaining gaps (before a production trial)

- Real labeled calibration and per-slice false-positive rates (currently synthetic benchmark only)
- Production key management, revocation service, and issuer trust model
- Multi-tenant isolation, permissions, encryption, audit retention policy
- Platform API terms and regional privacy-law review

## Pseudonymization, AI assistance, and known-rules attackers

- Hashed identifiers are **pseudonymization, not anonymization**: small clusters or cross-referencing with other data can still re-identify a person;
  always protect them at personal-data grade (restricted access, short retention, protected exports, no public lists).
- If an AI assistant helps organize trial data, the member notice must say so (scope of processing, storage location);
  if the community does not agree, do it purely by hand.
- After the source is public, attackers will know the weights and thresholds and probe for bypasses (known-rules attacker floor measured: diluting the five coordination signals to about 0.38 still passes, and at about 0.45 cells of ≤3 still pass while cells of ≥4 are challenged, for old/verified/diverse accounts; see `../BENCHMARK.md`);
  licensed under Apache-2.0, see `../LICENSE` and `../NOTICE`.
- Security reporting process: see `../SECURITY.md`.

Current-state reminder (v0.14.1): "memory only" needs correcting —
by default the join cohort lives in RAM and is forgotten on restart,
but suggestion cards stay in your Discord admin channel until you
delete them, logs keep what was printed, and the optional memory
file, baseline/activity/feedback persistence, and Pass registry +
state file (file persistence off by default; baseline/activity
processing itself always runs in RAM) persist on the admin's machine.
Console logs contain display names and recommendations.
Appeal/override are dashboard practice plus SDK feedback, not
Discord-bot built-ins; the community runs its own appeal channel.
Written by Muse.
