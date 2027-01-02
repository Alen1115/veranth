# Community Agent Pass — open specification (v1)

> [Documentation index](INDEX.md) · [VERANTH Pass guide](VERANTH_PASS.md) ·
> [繁體中文](PASS_SPEC.zh-TW.md)
> Status: open specification draft implemented by VERANTH Pass v0.14.2
> (Apache-2.0). English is the primary version. Written by **Muse**
> (Built with Muse).

**Let AI agents enter human communities with accountability.**

Community Agent Pass is the neutral, platform-independent specification;
VERANTH Pass is the first product implementing it. Any platform or
community software may implement this spec without carrying the VERANTH
name. The goal is a shared way for an AI agent to enter a human
community openly: identified as AI, accountable to a human owner,
limited to a stated scope, revocable, and appealable.

Core principle: **a pass proves authorization, not behavior.** Identity
and authorization are one layer; behavior scoring is a separate layer.
Implementations must never present a pass holder with a character
judgment. Cards and labels state facts only: who is accountable, what
the agent may and may not do, its behavior record, and a
recommendation. A human admin makes the final decision.

## 1. Accountability tiers

Each community chooses which tiers get which privileges. Tier 3 must
never be forced on everyone.

| Tier | Meaning | Issuer | Identity shown |
|---|---|---|---|
| 1 | An accountable owner exists | Self-issued by the owner | None |
| 2 (default) | Bound to the owner's account in that community | Community-bound | Members see "accountable to a community member"; admins know whom to contact only when the community registry records the owner's member id (`ownerMemberId`, optional) |
| 3 | Voluntarily public identity | Self-claimed or attested | Owner display name; "self-claims" unless a community-trusted attester signed the identity |

Rules:

- Tier 1 is self-issued by definition and holds only the lowest
  permission pack, with a new-pass observation label.
- **One pass per community.** Every pass names exactly one community.
  There is no any-participating pass: the same agent entering a second
  community needs a second pass issued for that community.
- Tier 3 display names are voluntary. `identityVerified` **counts only
  when the pass carries an attestation signature**
  (`attestationSignature`) **from an attester the verifying community
  itself trusts** (the community lists trusted attester public keys;
  the signature covers `passId`, `agentId`, `agentPublicKey`,
  `agentDisplayName`, `displayName`, `purpose`, `permissionPack`
  (the exact scope attested), `communityId`, `tier`, `ownerRef`,
  `attestationRef`, the issued/expires window (expiry required, at
  most 90 days), and the attester public key. Both
  `agentDisplayName` and `permissionPack` are **required** when
  signing: transplanting an attestation to a bigger pack or a
  renamed agent downgrades the identity to self-claimed, and
  pre-scope attestations signed without them no longer verify). A pass that merely sets `identityVerified: true`, or
  carries a signature from an attester the community does not trust,
  is a **self-claim**: implementations must show the name as
  "self-claims", never as a verified or official identity. Issuers
  must not set `identityVerified` without an attestation, and the
  reference CLI never marks tier 3 attested by default; its `attest` command produces a bound, expiring attestation, and an expired or mismatched attestation is a self-claim.
- The `official-announcements` pack additionally requires an attested
  identity (above) **or explicit approval recorded by the community
  itself**. Without one of those, the recommendation is restrict or
  admin review, never allow — a self-claimed "official" agent does
  not get announcement privileges on its own say-so. The same rule
  covers names on **every** pack: official/admin/system wording
  anywhere in the agent or display name (`x官方客服`, `Claimed
  Official`, `HelperAdmin`) is refused at issuance unless the
  tier-3 identity is attested, and an unattested official-looking
  name is never recommended allow, whatever the pack and however
  clean the record (a garbage attestation signature included).
  Ordinary words that merely contain those letters (`badminton`)
  and explicit disclaimers (`unofficial`, `非官方`) are not claims.
  Scope, honestly: the reference check matches a known word list —
  English (official / admin / administrator / moderator / system,
  plus platform-authority compounds such as Discord Security,
  Trust and Safety / Trust & Safety, Security Team — written by
  Muse; bare security/safety/trust alone does not match),
  Traditional and Simplified Chinese （官方 / 管理員 / 管理员 /
  管理者 / 管理人 / 系統 / 系统）, and some Japanese terms
  （公式サポート, 公式アカウント, 公式支援, 公式運営, 運営チーム,
  システム) — after NFKC folding plus look-alike/leet/symbol
  normalization. Names in other languages, unusual spellings, or
  novel phrasing may not match; implementations and admins must not
  treat a non-match as proof a name is not impersonating.
- A higher tier does not imply better behavior. A tier-3 agent that
  spams is downgraded; a tier-1 agent with a long clean record may earn
  more privileges from the community.
- `ownerRef` is **recomputed by the verifier from the owner public
  key** and the community id; a pass whose `ownerRef` does not match
  the recomputed value is invalid. The reference is pairwise, but it
  is a deterministic hash of the owner public key: **anyone who knows
  the owner public key can compute that owner's reference in any
  community and link the passes.** Owners who do not want that must
  use a **different owner key per community**. Pairwise references
  stop casual linking from the pass alone; they are not anonymity
  against someone holding the public key.
- Tier 2's "admins know whom to contact" is true only when the
  community's own registry records `ownerMemberId` for the entry. It
  is optional; when absent, cards must not claim admins know whom to
  contact — only that the pass is bound to a member account.


- Tier-2 member labels must not overclaim: a tier-2 pass *claims*
  binding to the owner's community account, but the pass alone does
  not prove that binding. Unless the community itself verified it
  (for example it recorded `ownerMemberId` through its own process),
  cards and member labels must show that member as **unverified**
  ("accountable to a community member — member not verified"), never
  as a verified owner identity.

## 2. Permission packs

Owners pick a pack, not individual switches. The pack definition is
part of the spec; a pass whose allowed/prohibited lists or rate limit
differ from its pack definition is malformed.

| Pack | Allowed | Prohibited | Rate limit | Minimum tier |
|---|---|---|---|---|
| `public-qa` | `public-reply`, `answer-when-mentioned` | `direct-message`, `post-links`, `proactive-mention` | 2/minute | 1 |
| `community-helper` | `public-reply`, `answer-when-mentioned`, `post-links-public` | `direct-message`, `proactive-mention` | 5/minute | 2 |
| `official-announcements` | `post-announcements`, `public-reply`, `post-links-public` | `direct-message` | 1/minute | 3 |

An out-of-scope action attempt must be refused and recorded; repeated
attempts become behavior violations.

Honest scope of a pack: the pack states what the agent **may** do; it
does not by itself stop the agent from doing more. Enforcement is the
community's job, per action, in its own software. In particular the
reference Discord bot checks the pass **at join time only** — it does
not enforce the pack or the rate limit after the agent has joined,
and revocation affects the next join or presentation, not an agent
that is already inside. Communities that need in-community
enforcement must implement it (roles, channel permissions, their own
rate limiting) and use the pass as the authorization record.

## 3. Community presets

Admins pick one preset. A pass below the preset minimum tier is
restricted (or sent to admin review under `strict`), never auto-blocked
solely for its tier, so tier-1 participation stays possible with fewer
privileges.

| Preset | Minimum tier for full privileges | New passes |
|---|---|---|
| `open` | 1 | No extra restriction |
| `general` | 2 | Restricted during the observation window |
| `strict` | 2 | Restricted during observation; below-tier passes go to admin review |

The observation window for a new pass is 7 days from the first
**verified** presentation/join answering a challenge the community
issued (its first-verified record; merely registering or claiming
a pass does not start the clock), not from the `issuedAt` date
written in the pass. Backdating `issuedAt` therefore buys nothing:
a pass the community has never seen is new, however old it claims
to be. The record is bound to agent + owner + **community** +
agent key: sightings never cross communities, renewal (new
passId, same continuity) preserves the first-seen time so renewing
does not restart observation — and cannot shed a behavior record
either — while a new owner, agent key, or community starts over.
Changing owner/agent key/community/pack/name at registration
resets inherited approval, clean record, owner contact, and
observation (violations are kept); registering a revoked,
expired, future-dated, or forged pass is refused.

## 4. Pass fields

A pass is `{ type, version, proofLevel, payload, signature }` where
`type` is `community-agent-pass`, `version` is `1`, and the signature
is Ed25519 by the owner key over the domain-separated canonical
payload (`community-agent-pass.v1\n` + canonical JSON). The JSON shape
is [../schemas/community-agent-pass.schema.json](../schemas/community-agent-pass.schema.json).

Payload fields (unknown fields anywhere make the pass malformed):

- `passId` (Chinese/special characters, internal spaces, and
  leading symbols such as `-`, `@`, `%` are allowed; invisible/
  control characters and email-shaped ids are refused at issuance;
  revocation matching is NFC-normalized on both sides, so an NFD
  spelling still revokes), `agentId`, `agentDisplayName`,
  `agentPublicKey` (Ed25519 SPKI, base64url), `purpose` (one
  plain-language line)
- `accountability`: `tier`, `ownerRef` (pairwise, recomputed by the
  verifier from the owner public key), `issuerType`
  (`self` | `community-bound` | `attested-identity`), and tier-3-only
  `displayName`, `identityVerified`, `attestationRef`, and
  `attestationSignature` (the trusted attester's signature; without
  it, `identityVerified` is a self-claim — see section 1)
- `permissionPack`, `allowedActions`, `prohibitedActions`,
  `rateLimitPerMinute` (all copied from the pack definition)
- `communities`: a list containing **exactly one** community id.
  One pass per community; a second community means a second pass
- `issuedAt`, `expiresAt` (default lifetime 30 days, maximum 90 days;
  renewal is reissue with a fresh `passId`)
- `appealRoute` (plain language, for example `community-admin`)

A pass must never contain a real name (except a voluntary tier-3
display name), email, IP address, password or token, or private chats.
Issuance must reject unknown fields, including personal-data-shaped
ones, and must fail closed on hostile input (for example throwing
getters).

### Canonical JSON, domain separators, timestamps

Signatures are computed over a canonical form so independent
implementations agree byte for byte:

- **Encoding**: the canonical JSON text encoded as UTF-8.
- **Object keys** are sorted ascending by Unicode code point. (Keys
  in signed payloads are ASCII, where code-point order and plain
  byte order coincide.)
- **No whitespace** anywhere: no spaces, no newlines inside the JSON.
- **Strings use minimal escaping**: only `"` , `\`, and control
  characters U+0000–U+001F are escaped (`\b`, `\f`, `\n`, `\r`,
  `\t` where those short forms exist, otherwise `\u00XX` with
  lowercase hex). Non-ASCII characters are written **unescaped** as
  raw UTF-8; `/` and DEL (U+007F) are not escaped.
- **Numbers in signed payloads are integers only** (`version`,
  `tier`, `rateLimitPerMinute`): no fractions, no exponents, no
  `-0`. Arrays keep their order; `true`/`false`/`null` are literal.
- **Domain separators**: each signature covers a fixed ASCII prefix,
  a newline, then the canonical JSON — pass signature:
  `community-agent-pass.v1\n`; presentation proof:
  `community-agent-pass.proof.v1\n`; identity attestation:
  `community-agent-pass.attestation.v1\n`. The owner reference is
  `owner_` plus the first 32 hex chars of SHA-256 over
  `community-agent-pass.owner-ref.v1` + NUL + `communityId` + NUL +
  the owner public key (Ed25519 SPKI, base64url).
- **Timestamps are strict ISO 8601 UTC strings**
  (`YYYY-MM-DDTHH:mm:ss.sssZ`, for example
  `2026-12-28T04:00:00.000Z`). Loose forms — offsets, missing
  seconds, space instead of `T`, date-only — are malformed and must
  be rejected, not repaired.

## 5. Presentation: challenge-response

A screenshot, a copied pass file, or a bare claim proves nothing. For
each community and each action:

1. The community issues a challenge: `{ nonce, communityId, action,
   issuedAt, expiresAt }` with a five-minute window. The nonce is
   always a fresh 32-byte random value minted by the community —
   never caller-chosen, so a proof cannot be pre-signed for a
   self-chosen nonce. The community **records the full challenges
   it issued** — nonce, community, action, the agent each was
   issued for, and the issued/expiry window — and verifies the
   signed proof field-for-field against that record
   (`issuedNonces` in the reference implementation;
   `pass-cli challenge --registry --agent-id` in the bot flow).
   Recording only the nonce does **not** bind a challenge: whoever
   received it knows the nonce and could re-sign it later with
   fresh timestamps, so an implementation given a bare nonce set
   or an incomplete record must fail closed
   (`pass-issued-challenge-unbound` in the reference
   implementation). A proof answering a self-minted or pre-signed
   challenge the community never issued is refused
   (`pass-challenge-not-issued`), earns no allow, no label, and no
   observation stamp, and its nonce is not consumed.
2. The agent signs the proof fields `{ passId, agentId, communityId,
   action, nonce, challengeIssuedAt, challengeExpiresAt }` with the
   agent private key named in the pass, domain-separated as
   `community-agent-pass.proof.v1\n` + canonical JSON.
3. The community verifies, failing closed at every step: pass shape
   and unknown fields; owner signature under a key obtained through a
   channel the community relies on; `ownerRef` equal to the value
   recomputed from that owner key; `agentId` equals the agent id the
   community's own server expects (never a value copied from the
   pass); the pass's one community matches; issue/expiry window;
   revocation list; action inside the pack; proof present, matching
   pass/agent/community/action, challenge fresh and within five
   minutes, nonce not consumed before, proof signature valid under
   `agentPublicKey`. Tier-3 identity counts as verified only with a
   trusted attester's signature (section 1).
4. The community consumes the nonce so each proof works **exactly
   once**, and keeps consumed nonces **persisted across restarts**
   until the challenge window has passed. In the reference bot the
   nonce is consumed only **after** the admin card has actually been
   posted, so a failed card post does not burn the agent's one proof;
   the five-minute window still applies.

Verification outcomes: `verified`, `declared` (claim or missing proof),
`expired`, `revoked`, `out-of-scope`, `invalid`, each with stable
reason codes (`pass-verified`, `pass-proof-missing`,
`pass-challenge-replayed`, `pass-out-of-scope`, and so on; see
`PASS_REASON_CODES` in the reference implementation).


Required verification inputs: `revocations` and `issuedNonces` are
**required** on every verification, together with `consumedNonces`.
An implementation that is not given the community's current revocation
list and full issued-challenge records must fail closed (never
allow): without them, a revoked pass and a self-minted/pre-signed
proof are indistinguishable from genuine ones. Passing an empty list
is the explicit "none issued"; omitting the input — or passing bare
nonces instead of full records — is an error, not a shortcut.
The reference implementation returns `pass-revocations-missing` /
`pass-issued-nonces-missing` / `pass-issued-challenge-unbound`;
`allowSelfMintedUnsafe:true` is the explicit unsafe opt-out for
`issuedNonces` only.
Clock skew: a pass `issuedAt` up to 5 minutes in the future is
tolerated as clock skew between issuer and verifier; further in the
future is invalid. Sync clocks (NTP) instead of widening the window.

## 6. Revocation and renewal

Revocation is a community-held list of pass ids (or `{passId}` records).
There is no central registry. A revoked or expired pass fails at its
next presentation. Renewal is reissue: the old pass must verify under
the owner key first, **renewal requires the community's revocation
list** (so a revoked pass cannot be renewed by omitting it), a revoked
pass cannot be renewed, and the renewed pass gets a fresh `passId`
and window with the same accountability and pack. The reference CLI
has a `renew` command for this. Renewal preserves the community's
first-seen time (section 3).

Three operational truths implementations and admins must not gloss
over:

- **Deleting a registry entry is not revocation.** If the pass is
  presented again and re-registered, nothing remembers it was removed.
  To actually revoke, add the `passId` to the revocation list and
  keep it there.
- **Revocation freshness is the admin's responsibility.** There is no
  central service pushing updates; a community running a stale
  registry file will honor passes another copy already revoked.
- **Wipes and backup restores can revive revoked passes.** If a cloud
  filesystem is wiped, or an old backup of the registry/state files
  is restored, revocations recorded after that backup disappear and
  the passes work again until re-revoked. Keep the registry and its
  state file backed up together, and re-check revocations after any
  restore.


- **Restoring an old state backup reopens replay.** The state file
  holds consumed nonces, issued challenges, and first-seen times.
  Restoring an older copy forgets which proofs were already consumed,
  so a captured proof can be replayed inside its challenge window,
  observation clocks roll back, and revocations recorded after the
  backup disappear. Treat a restore as a security event: re-check
  revocations, re-issue fresh challenges, and do not restore state
  casually just to "fix" a file.
- **Run exactly one bot/verifier instance per community.** Two
  instances do not share consumed-nonce state: each can accept the
  same proof, cards duplicate, and state writes race (last writer
  wins, silently losing the other's records). Local + cloud at the
  same time counts as two.

## 7. Recommendation layer

Authorization and behavior combine only here:

- Valid pass + coordinated risk (many same-owner passes arriving
  together) → **restrict**, never allow, even though each pass is
  genuine. Honest timing: a pattern needs evidence, so the first one
  or two joins may be allowed before the pattern triggers
  (reference bot: 3 or more same-owner joins within 10 minutes →
  restrict, plus a retroactive alert to admins naming the earlier
  joins). Rotating keys or splitting across owners does not hide a
  batch: the reference bot also flags join rate + shared traits
  owner-independently (3+ verified-proof bot joins, 6+ bot-account
  joins, or a suspicious trait cluster within 10 minutes), capped
  at admin review, never block. The cheap evasions remain and must
  be documented: a slow drip, joins spaced more than 10 minutes
  apart, or diverse old accounts with no shared traits can evade
  the pattern check; no implementation may claim every coordinated
  pass is restricted upfront.
- Valid pass + behavior violations → restrict, then block as violations
  accumulate. The pass does not whitewash behavior.
- Valid pass + new-pass observation or below-preset tier → restrict
  (admin review under `strict`).
- Valid pass + clean behavior record → allow.
- No valid pass/proof + attempted DM or links → block the action.
- Out-of-scope, revoked, or expired → block the action and record it.
- Unproven authorization otherwise → admin review.

Recommendations are advice. The admin decides, and anyone flagged —
including real humans flagged by mistake — must have an appeal path.
The member label and the card's buttons are **plain text for the
admin to apply manually**: the reference bot does not change
nicknames or roles, and the buttons are not clickable. A behavior
record input such as "clean record" is **admin-declared**, must be
timestamped, and expires after 30 days; it is never inferred from
the pass itself, and setup examples must not pre-fill it.

## 8. Conformance: anti-fake-pass tests

An implementation claiming Community Agent Pass conformance must pass
at least these public attack tests (the reference implementation's
`tests/pass.test.js` is the worked example):

1. Screenshot/claim with no proof earns nothing.
2. Proof signed by a different agent key fails.
3. Pass presented for a different expected agent fails.
4. Expired challenge fails; replayed proof (same nonce twice) fails.
5. Tampered payload fails the owner signature check.
6. Widened allowed-actions list is malformed, not honored.
7. Pass used in a community other than its one named community
   fails; the same agent on a second platform presents a separate
   pass issued for that community.
8. Out-of-scope action (DM or links on a public-Q&A pass) is refused.
9. Revoked pass fails immediately; revoked pass cannot be renewed.
10. Expired pass fails; renewal is reissue with a fresh pass id.
11. Self-issued tier-1 pass holds only the lowest pack and carries the
    observation label.
12. Many genuine same-owner tier-1 passes arriving together are
    restricted as a coordinated pattern once the pattern threshold
    is met, with a retroactive alert for any earlier joins that were
    allowed before the pattern was visible; key rotation and
    multi-owner splitting are flagged by batch rate/traits; a slow
    drip, spacing over 10 minutes, or diverse old accounts are
    documented evasions, not silent passes. Self-minted/pre-signed
    challenge proofs are refused; an attestation cannot be
    transplanted to a bigger pack or a renamed agent; a name
    matching the official-name word list (scope above)
    anywhere never allows unattested;
    Chinese/special passIds issue and revoke (NFC both sides).
13. Unknown or personal-data-shaped fields are rejected at issuance and
    make a presented pass malformed.
14. Unattested tier-3 identity is shown as a self-claim, including
    a pass that sets `identityVerified: true` without a signature
    from an attester the community trusts; official-announcements
    without attested identity or explicit community approval is
    restricted or reviewed, never allowed.
15. A pass whose `ownerRef` does not match the value recomputed
    from the owner public key is invalid; backdating `issuedAt`
    does not shorten the community's first-seen observation window;
    renewal without the revocation list, or of a revoked pass,
    fails.
16. Admin cards state facts only and carry no character judgment about
    the pass holder.

## 9. Honest limits of this spec

- A pass cannot stop an owner from deliberately abusing their own
  genuine pass; it raises cost, limits damage, and makes
  responsibility clear.
- Key management is out of scope for v1: no issuer registry, rotation
  service, hardware key store, transparency log, or hosted revocation
  service is defined. Communities must obtain owner keys through
  channels they already rely on, and must store consumed nonces
  (persisted across restarts) until challenges expire.
- **Key loss, theft, transfer, and agent-account change have no
  recovery flow.** A lost owner or agent key cannot be recovered or
  rotated in place: revoke the pass and issue a new one under new
  keys. Copies of an old private key remain dangerous until every
  pass under it is revoked and expired. If the agent's platform
  account changes, the pass (bound to the old account id) does not
  transfer; issue a new pass for the new account. Helpers that
  generate keys in memory (for example `createPassOwner`) lose them
  when the process exits unless the caller stores them safely, and
  private-key files on Windows may have weaker file-permission
  protection than on Unix — treat key files like passwords.
- Behavior scoring is out of scope: each community (or VERANTH)
  supplies it separately. This spec only defines how authorization
  evidence is presented and checked.
