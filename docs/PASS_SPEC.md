# Community Agent Pass — open specification (v1)

> [Documentation index](INDEX.md) · [VERANTH Pass guide](VERANTH_PASS.md) ·
> [繁體中文](PASS_SPEC.zh-TW.md)
> Status: open specification draft implemented by VERANTH Pass v0.7.0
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
| 2 (default) | Bound to the owner's account in that community | Community-bound | Admins know whom to contact; members see "accountable to a community member" |
| 3 | Voluntarily public identity | Self-claimed or attested | Owner display name; "self-claims" unless attested |

Rules:

- Tier 1 is self-issued by definition and holds only the lowest
  permission pack, with a new-pass observation label.
- Tier 2 binds to one community and must name that community; it is
  not valid as an any-participating pass.
- Tier 3 display names are voluntary. `identityVerified` may be true
  only when an attestation exists (`issuerType: attested-identity` plus
  an `attestationRef`); otherwise implementations must show the name as
  a self-claim, never as an official identity.
- A higher tier does not imply better behavior. A tier-3 agent that
  spams is downgraded; a tier-1 agent with a long clean record may earn
  more privileges from the community.
- Owner references are pairwise per community, so one owner's passes
  in different communities cannot be linked together.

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

The observation window for a new pass is 7 days from issue.

## 4. Pass fields

A pass is `{ type, version, proofLevel, payload, signature }` where
`type` is `community-agent-pass`, `version` is `1`, and the signature
is Ed25519 by the owner key over the domain-separated canonical
payload (`community-agent-pass.v1\n` + canonical JSON). The JSON shape
is [../schemas/community-agent-pass.schema.json](../schemas/community-agent-pass.schema.json).

Payload fields (unknown fields anywhere make the pass malformed):

- `passId`, `agentId`, `agentDisplayName`, `agentPublicKey` (Ed25519
  SPKI, base64url), `purpose` (one plain-language line)
- `accountability`: `tier`, `ownerRef` (pairwise), `issuerType`
  (`self` | `community-bound` | `attested-identity`), and tier-3-only
  `displayName`, `identityVerified`, `attestationRef`
- `permissionPack`, `allowedActions`, `prohibitedActions`,
  `rateLimitPerMinute` (all copied from the pack definition)
- `communities`: a list of community ids, or `any-participating`
- `issuedAt`, `expiresAt` (default lifetime 30 days, maximum 90 days;
  renewal is reissue with a fresh `passId`)
- `appealRoute` (plain language, for example `community-admin`)

A pass must never contain a real name (except a voluntary tier-3
display name), email, IP address, password or token, or private chats.
Issuance must reject unknown fields, including personal-data-shaped
ones, and must fail closed on hostile input (for example throwing
getters).

## 5. Presentation: challenge-response

A screenshot, a copied pass file, or a bare claim proves nothing. For
each community and each action:

1. The community issues a challenge: `{ nonce, communityId, action,
   issuedAt, expiresAt }` with a five-minute window.
2. The agent signs the proof fields `{ passId, agentId, communityId,
   action, nonce, challengeIssuedAt, challengeExpiresAt }` with the
   agent private key named in the pass, domain-separated as
   `community-agent-pass.proof.v1\n` + canonical JSON.
3. The community verifies, failing closed at every step: pass shape
   and unknown fields; owner signature under a key obtained through a
   channel the community relies on; `agentId` equals the agent id the
   community's own server expects (never a value copied from the
   pass); community scope; issue/expiry window; revocation list;
   action inside the pack; proof present, matching pass/agent/
   community/action, challenge fresh and within five minutes, nonce
   not consumed before, proof signature valid under `agentPublicKey`.
4. The community consumes the nonce (kept until the challenge expires)
   so each proof works exactly once.

Verification outcomes: `verified`, `declared` (claim or missing proof),
`expired`, `revoked`, `out-of-scope`, `invalid`, each with stable
reason codes (`pass-verified`, `pass-proof-missing`,
`pass-challenge-replayed`, `pass-out-of-scope`, and so on; see
`PASS_REASON_CODES` in the reference implementation).

## 6. Revocation and renewal

Revocation is a community-held list of pass ids (or `{passId}` records).
There is no central registry. A revoked or expired pass fails
immediately. Renewal is reissue: the old pass must verify under the
owner key first, a revoked pass cannot be renewed, and the renewed pass
gets a fresh `passId` and window with the same accountability and pack.

## 7. Recommendation layer

Authorization and behavior combine only here:

- Valid pass + coordinated risk (many same-owner passes arriving
  together) → **restrict**, never allow, even though each pass is
  genuine.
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
7. Pass used in a community outside its scope fails; an
   any-participating pass verifies on a second platform.
8. Out-of-scope action (DM or links on a public-Q&A pass) is refused.
9. Revoked pass fails immediately; revoked pass cannot be renewed.
10. Expired pass fails; renewal is reissue with a fresh pass id.
11. Self-issued tier-1 pass holds only the lowest pack and carries the
    observation label.
12. Twenty genuine same-owner tier-1 passes arriving together are
    restricted as a coordinated pattern, not allowed one by one.
13. Unknown or personal-data-shaped fields are rejected at issuance and
    make a presented pass malformed.
14. Unattested tier-3 identity is shown as a self-claim.
15. Admin cards state facts only and carry no character judgment about
    the pass holder.

## 9. Honest limits of this spec

- A pass cannot stop an owner from deliberately abusing their own
  genuine pass; it raises cost, limits damage, and makes
  responsibility clear.
- Key management is out of scope for v1: no issuer registry, rotation
  service, hardware key store, transparency log, or hosted revocation
  service is defined. Communities must obtain owner keys through
  channels they already rely on, and must store consumed nonces until
  challenges expire.
- Behavior scoring is out of scope: each community (or VERANTH)
  supplies it separately. This spec only defines how authorization
  evidence is presented and checked.
