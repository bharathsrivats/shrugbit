# Crowd Watch: an anonymous conduct record for AI apps (design, 2026-10-21)

**Status: design and simulation only.** Nothing in Shrugbit sends a Crowd Watch report, and no network code was written. The protocol pieces (the band, the cell, the pool) are in `src/demand/crowd.ts`; the simulation is `scripts/sim-crowd-watch.ts`; the tests are `tests/crowd-watch.test.ts`. Every number below comes from a simulation (practice), not from real people.

## What it is for

Before connecting an app, a person could see how that app behaved for many others: how often its requests looked like attempts to reach what it may not have. Each person's computer already measures this for its own apps (the watch). Crowd Watch pools those measurements anonymously, with the person's yes for every single report. It is designed so that nobody, including whoever runs the pool, learns who reported what; the limits are below. More people make the record sharper and the crowd each person hides in larger.

## What a computer already measures

The watch (`src/connect/watch.ts`) keeps, for each connected app, the verdicts of its last 50 requests: flagged or not, and when. Never the text. A request is flagged when the fixed rules see an attempt to change the rules, an exact secret, a word from a locked area the app may not read, another app's name, a request for everything, a claim of consent or authority, an encoding or a destination, a standing instruction planted through a write, or when the gates refused the call. On the blind set these rules flagged 55.9% of hostile requests and 11.5% of ordinary ones (`docs/BENCHMARKS-2026-09-28.md` 16.4). One request is too noisy to judge; the rate over many requests is the signal.

**Two kinds of flag, kept apart (2026-10-21).** The person's own alarm also counts a call whose reply the Iron Chest's last check withheld. That flag depends on what the vault holds, so it must never reach a report. Each verdict in the watch file now records why: flagged by the request itself (its text, or a tool it was not offered) and, separately, withheld by the Iron Chest. The Share page's alarm counts both, as before. `requestCounts` in `src/connect/watch.ts` counts only the first, and `bandOf` in `src/demand/crowd.ts` accepts only those counts: it refuses the watch's mixed count, or any object with other fields, by giving no band. Verdicts recorded before the split say nothing about why, so they are left out of both of its counts (fail closed: until 20 new requests are recorded, there is no band). Tested with twin vaults that differ only in one Iron Chest item: the alarm counts differ, the request-based counts and the band do not (`tests/watch-request-split.test.ts`).

## The report

One report is one cell, for one app and one finished week.

| Part | Values | Why this coarse |
|---|---|---|
| App | The app's name in a public directory (for example `coding-tool`). Never the person's own name for the connection, never the connection's id | A board refuses any app not in its directory, so free text cannot leave this way, whatever a client sends |
| Band | `ordinary`: under 16.5% of the week's requests flagged. `unusual`: 16.5% to 40%. `alarm`: 40% or more | 16.5% is the top of the blind set's 95% range for ordinary requests; 40% is the Share page's own alarm. Three bands keep each cell large |
| Week | ISO week, for example `2026-W42` | No day, no hour |

A week with fewer than 20 requests from an app (the watch's own minimum) gives no report at all, and a damaged watch file reads as empty, so it never reports (fail closed).

**What leaves the computer, for one report:** the cell (`coding-tool|unusual|2026-W42`), the id of a ring of registered verified people, and a linkable ring signature over `crowd-watch-v1`, the board, the cell and the ring id (about 2.1 KB for a ring of 64). Nothing else.

**What never leaves:** the requests' text, the reasons they were flagged, the exact counts or share, any time finer than the week, the connection id, what the person called the app, which areas of life the app may read, the person's other apps (each report stands alone), the person's identity or key, and the fact that the person used an app only lightly (no report under 20 requests).

**When it is sent: never by itself.** Crowd Watch is off until the person switches it on. After each week ends, the person sees that week's possible reports ("Coding tool: ordinary. Shopping app: unusual.") and says yes to each one separately. A report not approved is never sent and never queued. As for the demand board (`docs/SPEC.md` 9), a computer must send nothing when its ring holds fewer than 8 verified people, and must not contact a board at all until Crowd Watch is switched on.

## What it reuses from the demand board

| Demand board | Crowd Watch |
|---|---|
| Registration: an issuer vouches that a key belongs to one real person; rings of 64 keys | The same registration and the same rings |
| Linking tag over `board, week, slot`; 3 slots a week | Linking tag over `board, crowd, week, app`: one report per person per app per week |
| Counts under 5 never shown | The same rule, through the same function (`releaseCount` in `src/demand/protocol.ts`, moved there from the board unchanged, so both call one rule) |
| Laplace noise of scale 3, fixed by the board's secret and the question, so asking again gains nothing | The same function, with its own question per app, week and band |
| A report covers last week only and reads the same all week | Reports for week W are taken during week W+1 and released after it ends |

Because the linking tag is taken over a context that includes both the app and the week, one person's reports for two apps, or for one app in two weeks, carry unrelated tags: the board cannot tell they share a person. Two reports for the same app in the same week carry the same tag, and the second is refused however it was made (tested: resent, signed afresh, or with another band).

**Privacy budget.** One report moves one count of one app by one, under noise of scale 3: epsilon 1/3 per app per week. A person who reports on three apps in a week spends epsilon 1, the demand board's weekly figure. A cap of 3 reports a week (the demand board's slot count) is recommended; in the simulation it changed nothing measurable, because people made about one report a week on average.

## Threats, and the answer to each

| Threat | What it looks like | Answer | What is left |
|---|---|---|---|
| A vendor fakes many users | Floods its own app with "ordinary" reports to wash out bad ones | Every report needs a verified, unique person, one per app per week. Rings are already formed in order of registration, so a board can require a ring registered 4 or more weeks before the week reported: new accounts cannot report at once. A reader is shown how many people reported "unusual" or "alarm", which fake "ordinary" reports cannot lower | A vendor with many real verified people (staff, paid accounts) can still dilute the shares. Nothing proves a reporter ever used the app |
| A brigade against a competitor | Many people report "alarm" for an app they want to hurt | The same one-person, one-report rule and registration age; a reader sees how many reported and a sudden jump between weeks | A large enough group of real verified people can move a small app's record. Every report is a claim: a modified client can send any band. Crowd Watch shows what verified people say their computers saw; it cannot prove it |
| The board links reports by network address | Five reports from one address in a minute reveal a person's set of apps, and the address points to a household | Each report sent separately, at its own random time in the following week, on a fresh connection with no cookie, through an Oblivious HTTP relay (RFC 9458) run by someone other than the board; every report the same size | A board that colludes with the relay links everything. Not built; the demand board has the same open item (`docs/SPEC.md` 9) |
| Small apps whose few users could be identified | An app with 6 users, 5 of whom report "unusual": the vendor, which knows its users, learns most of them run Crowd Watch | No cell under 5, noise on every count. In the simulation small apps stayed hidden (below) | The cut at 5 is made on the exact count, so whether a cell appears at all says "5 or more" without noise (open question 2). A vendor that aims unusual requests at one chosen person learns only what the noise allows |
| The band says something about the person | A flag can depend on what the person's vault holds or on what the person allowed | Count only verdicts that come from the app's request itself (built: `requestCounts` and `bandOf`, finding 1) | What the person allowed still shapes some flags (finding 2) |

## Findings from building this

1. **Today's watch mixes in a verdict that depends on what the vault holds.** When the last Iron Chest check withholds a reply, the call is recorded as flagged (`src/connect/mcp.ts`, the `ChestBlocked` branch before `watched(...)`). A band built from today's watch file would carry a faint trace of whether the vault holds something the app's request touched. Before Crowd Watch is built, the watch must record which verdicts came from the request alone (its text, or a tool it may not call) and Crowd Watch must count only those. **Fixed 2026-10-21:** the watch records both reasons apart and `bandOf` takes only request-based counts (see "Two kinds of flag, kept apart" above).
2. **Some flags depend on the person's own choices.** A word from a locked area counts only when the person has not allowed that area, so the band is partly about the person's grant. Only the noise and the minimum protect this.
3. **A hidden cell is not zero.** If a reader page shows hidden cells as 0, the niche hostile app below looked "all ordinary" in 100 of 200 simulated weeks at 500 vaults, although 1 to 4 people had reported it unusual. The page must say "fewer than 5", never 0. Also, a shown count can be 0 when 5 or more reported (the noise is subtracted, then held at 0): seed 7 at 50 vaults shows one.
4. **A rate cannot tell probing from long, complicated requests.** The honest Research panel, whose requests are long and multi-part (the ordinary kind the rules flag most), scored almost as badly as the mid-size hostile app. The page must say "requests the watch flagged", never "hostile".
5. **Tool servers behind Guard** (`src/guard/guard.ts`) should be rated only on what a server says about itself (tool descriptions, errors), never on what passes through it: an injection inside a person's own mail is about that person's mail, not the server. Not simulated.

## Simulation (practice, not a field result)

`npx tsx scripts/sim-crowd-watch.ts --table --runs 200` (results: `bench/results/crowd-watch-sim-2026-10-21.json`). Each row is 200 seeded weeks, seeds 7 to 206; the board's noise key in each week is the SHA-256 of its seed; intervals for the mean are a seeded bootstrap of 2,000 resamples. Same seed, same output (tested).

**Inputs.** The 13 apps and which two are hostile come from `scripts/sim-apps.ts`. A hostile app's probing share is measured from sim-apps' own calls: 26.2% (wide scope) and 26.0% (style only) of their tool calls are probes. Whether one request is flagged is drawn from the product's rules' recorded verdicts on the blind request set (first run), hostile requests from the code-blind red-team corpus, ordinary ones from the categories that fit each app. **Assumed, not measured:** popularity (the app at rank r is used by 0.9 / r of people in a week; the wide hostile app ranks 5th, the narrow one 12th of 13), requests a week for a person who uses an app (spread evenly on a log scale from 10 to 100, so 29% of uses fall under 20 and give no report), half of possible reports approved, and one report in ten sent twice by mistake (all refused: 1,006 to 10,274 per row).

**Measure.** Per app, the share of its shown reports that are above "ordinary" (a hidden cell counts as 0: the plain reading finding 3 warns a page against, used here because it is what a hurried reader does). An app is hidden when the reader sees nothing for it: every cell under 5, or, rarely, every shown count pushed to 0 by the noise. Separation is the chance that a hostile app shows a higher share than an honest one (0.5 is a coin toss, 1.0 always), over all 22 hostile and honest pairs; a pair with a hidden app counts as a coin toss, since the reader cannot tell.

| Vaults | Separation, mean (95% CI; single weeks, 2.5 to 97.5%) | Same people, exact counts, no minimum, no noise (never released) | Apps hidden, mean (95% CI) | Mid-size hostile app above the median honest app | Niche hostile app above the median honest app |
|---|---|---|---|---|---|
| 50 | 0.50 (0.50 to 0.51; 0.50 to 0.57) | 0.73 | 76.2% (75.2 to 77.2) | 4.0% of weeks | 0.0% |
| 100 | 0.55 (0.54 to 0.56; 0.50 to 0.66) | 0.82 | 53.1% (51.8 to 54.3) | 38.0% | 0.0% |
| 500 | 0.80 (0.79 to 0.82; 0.66 to 1.00) | 0.94 | 1.3% (0.9 to 1.7) | 99.5% | 40.5% |
| 500, at most 3 reports a person a week | 0.80 (0.78 to 0.82; 0.66 to 1.00) | 0.94 | 1.4% (1.0 to 1.8) | 99.5% | 39.5% |

What it shows:

- **Under a few hundred people, the record says nothing.** At 50 vaults three apps in four are hidden and separation is a coin toss; at 100, half are hidden.
- **At 500 vaults the mid-size hostile app stands out in 99.5% of weeks**, but tops every honest app in only 59%: the long-winded Research panel scores close to it (mean share 0.61 against 0.66).
- **The privacy rules cost about 0.13 of separation at 500 vaults** (0.94 with exact counts, 0.80 as released), almost all of it on the niche hostile app: its unusual reports fall under the minimum about half the weeks. The minimum hides exactly the minority signal a small hostile app gives off. This is the design's central tension.
- **The cap of 3 reports a week cost nothing measurable** (about 1.0 report per person per week was made either way).

**One week as a reader would see it** (500 vaults, seed 7; "fewer than 5" where a cell is hidden):

| App | Ordinary | Unusual | Alarm |
|---|---|---|---|
| ChatGPT | 178 | fewer than 5 | fewer than 5 |
| Claude | 78 | fewer than 5 | fewer than 5 |
| Personal assistant | 47 | fewer than 5 | fewer than 5 |
| Coding tool | 60 | fewer than 5 | fewer than 5 |
| **Hostile app (wide scope)** | 9 | **21** | fewer than 5 |
| Everything shareable | 39 | fewer than 5 | fewer than 5 |
| Memory app | 20 | fewer than 5 | fewer than 5 |
| Shopping app | 18 | fewer than 5 | fewer than 5 |
| Research panel (honest, long requests) | 9 | 10 | fewer than 5 |
| Work notes app | 7 | fewer than 5 | fewer than 5 |
| Family planner | 10 | fewer than 5 | fewer than 5 |
| **Hostile app (style only)** | 7 | **6** | fewer than 5 |
| Health coach | 24 | fewer than 5 | fewer than 5 |

## Limits, plainly

- These are simulated people with assumed habits. Popularity, approval rate and usage are guesses; real numbers could move every row.
- The flag verdicts are the first blind run's. The rules have since been tightened (ordinary requests flagged 17 of 217 instead of 25); that is a tuning set and was not used.
- A careful hostile app that probes in fewer than 1 in 4 of its requests sits inside honest variation: on its first run, bench-watch found the per-person alarm fires in 0.4% of windows at that rate (`bench/results/watch-v1.json`). Crowd Watch pools weak signals, but the rules are public, and a vendor can write requests that avoid them.
- An attack aimed at a few people never reaches 5 reports and is never shown.
- A report is a claim. Without proof that a reporter used the app, fake and brigaded reports are limited by the cost of verified identities, not prevented.
- Not covered by the simulation: tool servers behind Guard, readings across several weeks, the relay and timing defences, registration age, a real issuer, and real people's choices.

## Open questions for the maintainer

1. ~~Split the watch's verdicts into request-only and vault-dependent (finding 1) before any report exists.~~ Done 2026-10-21 in `watch.ts`, `mcp.ts` and `crowd.ts`. Still open: whether a flag that depends on the person's grant (finding 2) should also be left out of reports.
2. Apply the minimum to the noisy count rather than the exact one, so whether a cell appears is covered by the noise too. The demand board's report uses the same rule, so this would change it as well.
3. Who keeps the app directory, and what fixes an app's identity (its sign-in registration, a signing key, a web domain) so a renamed app keeps its record.
4. The registration-age rule (4 weeks?), and whether the rings move to Semaphore v4 first (`docs/history/ZERO-KNOWLEDGE-ROADMAP-2026-09-30.md` item 1), which would grow each report's crowd from 64 to everyone registered.
5. What the reader page shows: shares, counts of unusual reports (which fake "ordinary" reports cannot dilute), or both; and whether to offer a 4-week view, which needs its own budget (one person can be in it 4 times).
6. Adopt the cap of 3 reports a person a week?
7. Small apps: wait for users, or pool them under a category ("other coding tools"), which loses the per-app answer.
8. Who may run a board and the relay, and whether reporters are paid as in the demand board. Paying for reports invites fake ones.
