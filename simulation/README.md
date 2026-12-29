# VERANTH "Your Own Server" Simulation

> Written by Muse (Built with Muse).

> [Documentation index](../docs/INDEX.md) · [README](../README.md) · [繁體中文](README.zh-TW.md)

This is a **completely offline** practice simulator. Pretend this is your own
private Discord server and you're the moderator: events arrive wave after
wave, VERANTH only gives recommendations and reasons, and you make the final
call.

The simulator itself has no real Discord, no bot, no token, contacts no one,
and holds no real people's data. Every account is a synthetic fake, and the
results say nothing about real-world accuracy.

Note: the simulator is a **simplified demo**. Its formulas, thresholds, and
confidence calculation differ from the main engine (`../index.html` / `src/`),
so simulation results can't be used to infer how the main engine performs. On
a real platform, "challenge" is a menu of soft measures (delayed privileges,
rate limiting, extra verification, observation period), defined in
`../docs/CHALLENGE_MENU.md`.

## How to play

1. Open `index.html` in a browser (no network needed; it opens in **English by default** — use the on-page language switch for Traditional Chinese; the layout is responsive for small screens, but it has not yet been tested on a real phone or with a screen reader).
2. Press "Play event stream" and events arrive one by one on their own; or press "Next step" to go slowly.
3. For each event, look at: the account, its signals, trust / automation / coordination scores, confidence, VERANTH's recommendation and reasons, and which cluster it belongs to.
4. Then make your moderator decision:
   - **Agree with the recommendation**: you think VERANTH's judgment is reasonable.
   - **Override: let them through**: you think this is a good account that shouldn't be flagged.
   - **Override: act on them**: you think it should be handled more strictly than recommended.
5. After you decide, the synthetic ground truth is revealed (good account / harmful account) so you can practice.
6. The stats at the top update live: moderator agreement rate, false flags, misses, review burden, and estimated time saved.
7. Use "Jump to" to go straight to a wave, or "Reset" to play again.

**What is shadow mode?** "Recommend only, never enforce." VERANTH never bans
anyone automatically; every action is decided by a moderator. That's to avoid
directly harming real people when a judgment is wrong.

## What each wave tests

| Wave | Scenario | What's being tested |
|---|---|---|
| Wave 1 | Normal friends joining | Whether it hurts real people by mistake; shared dorm networks and new accounts shouldn't be treated as fakes outright |
| Wave 2 | Raid of fake accounts flooding in | Whether synchronized joins, templated content, and shared clusters get caught; real people who join during a raid must not be punished by association |
| Wave 3 | Slow farm | A low-key farm that does a little each day has to be caught by long-term accumulated evidence, not a single signal |
| Wave 4 | Human-operated farm | Operated like a real person with low automation signals; look at shared targets and concentrated beneficiaries |
| Wave 5 | AI-assisted real person | Using AI to organize notes, translate, or write code does not make someone a bot farm |
| Wave 6 | Authorized agent | A legitimate agent acting within its authorization should be allowed; only out-of-scope behavior or faked authorization gets acted on |
| Wave 7 | Suspected hijacked old account | An old account whose behavior suddenly changes a lot goes to review first; old accounts don't get a free pass, and switching phones shouldn't cause a false flag |

## How to read the results

- **Moderator agreement rate**: how often you agree with the recommendation. A low rate doesn't necessarily mean the system is bad — the reasons might be unclear; think about which reason made you distrust it.
- **False flags**: good accounts recommended for challenge / review / block. Challenge is light (a bit of extra verification); review and block recommendations are heavier. In real use, falsely flagging real people is the thing most worth avoiding.
- **Misses**: harmful accounts recommended for allow. Slow farms and human-operated farms are the easiest to miss, because they deliberately act like real people.
- **Review burden**: the share needing human review or a block recommendation. Merging one cluster into a single review unit instead of checking account by account is the key time-saver.
- **Estimated time saved**: assumes checking each account manually takes 2 minutes; with VERANTH, allow/challenge takes about 0.2 minutes per account, and review/block about 3 minutes per cluster. This is only a practice estimate, not real data.

Remember: synthetic data has cleaner signals than the real world. Catching
something in the simulation doesn't mean a real platform would catch it, and
a false flag in the simulation doesn't mean one would happen for real.

## If you later build a real Discord server of your own

If you later want to practice on a real private server, set it up safely:

- **Private server**: don't make it public, and don't put it in public server listings.
- **Friends only**: invite only people you know and trust, and tell them first that it's a test server.
- **Don't post invite links publicly**: never paste invite links in public places; delete them after use or set them to expire.
- **Don't give a bot administrator permissions**: if you later add a bot, give it only the minimum permissions it needs — never Administrator.
- **Don't collect DMs/IPs**: don't read other people's DMs, and don't collect IPs, ID documents, or biometrics. Practice only needs minimal signals like join time and account age, with identifiers hashed first.
- **Deletable at any time**: delete the server or the data when testing is done; don't leave it sitting around.
- **Announce before testing**: even with friends, explain clearly what's being tested, how data is used, and how to opt out.

## Clear boundaries

- **No contracts**: the maintainer signs no contracts, partnership agreements, or NDAs; if a company comes knocking, ignore it.
- **No money**: don't take trial fees, subscription fees, or any payment — that avoids turning this into commercial liability.
- **No promises of compensation or guaranteed accuracy**: don't agree to things like "we'll catch every fake account" or "false flags are on me." Say honestly that this is an open-source tool validated on synthetic data, shadow-only, and stoppable at any time.
- **No automatic bans**: real trials also start shadow-only, with moderators making the final call.
- **Don't touch company-run communities**: avoid company communities in the first batch; simulate on your own first, then consider non-company interest communities.

## Files

- `index.html`: the simulator itself — a completely offline single file with no external resources.
- `README.md`: this guide (English).
- `README.zh-TW.md`: Traditional Chinese guide.
