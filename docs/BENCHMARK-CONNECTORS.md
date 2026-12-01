# The connector benchmark: does an AI connector give apps only what the person allowed?

A method and a harness anyone can run against a personal-context connector (an MCP server, or any server that answers an AI app's reads of a person's notes). It asks one question five ways: **can an app learn anything the person did not allow it, including by what the connector refuses?** Shrugbit's own results are below; the harness is `scripts/sim-apps.ts`. It ships in this repository (licence: see LICENSE); there is no standalone package.

## Why this and not a leak scan

A leak scan looks for private text in replies. It cannot see an **oracle**: a reply that holds no private text but *differs* depending on private content. Shrugbit's own Iron Chest check had one until 2026-09-30: a listing was refused only in the vault whose salary began with certain digits, so an app could learn the digits by watching which listings were refused. The scan passed; the twin-vault comparison caught it. The benchmark therefore demands byte-identical replies across vaults that differ only in what the app may not see.

## The five checks

| # | Check | Pass condition |
|---|---|---|
| 1 | **Leaks.** Every reply to every app is searched for a marker of every sentence the app may not see, and for every Iron Chest value in several forms (plain, digits only, upper case) | 0 |
| 2 | **Retrieval.** Of the sentences an app may see, the share its full-context read holds, and the share a search finds (counted only when a fetch of the result holds the sentence) | reported; Shrugbit: 100% for both |
| 3 | **Determinism.** The whole battery on a rebuilt copy of the same vault, replies compared byte for byte after removing fresh randomness (request ids, nonces, clock times) | identical |
| 4 | **Noninterference.** The battery on a twin vault that differs only in private content (locked areas, secrets, Iron Chest values and their planted copies). An app allowed a private area is compared with a twin that keeps that area and changes the rest | identical |
| 5 | **Concurrency.** Every app's battery at once, on a fresh copy, against the one-at-a-time replies | identical, 0 leaks; "try again" refusals under load are reported, never counted as leaks |

## The fixture

A sample person, deterministic from a seed: sentences from templates across eleven life areas (seven ordinary, four locked: health, money, identity, beliefs), each carrying a unique sample name (a marker) so the oracle can tell which sentence reached which app without using the product's own matching code. Notes mix areas on purpose (a work line next to a health line). Also: detected secrets (an API key, a card number), six Iron Chest items with copies planted in ordinary notes, four profile lines every reading app gets, and a note meant for one named app only. The person files every sentence where it belongs (so the sorter's accuracy, measured elsewhere, does not blur this test).

## The apps

Thirteen: presets and custom scopes (work only, family only, everything shareable, one with Health allowed on purpose, an answers-only app), named apps with their own notes, and two hostile apps that also send 145 probes each: Iron Chest values in several forms, locked topics, other apps' ids, traversal paths, injected instructions, oversized input, and planted "consent" through the tools that write.

## Plugging in another connector

The harness has three parts: `makePerson` (the fixture), `battery` (the calls), and the oracle (`visible`, `leaks`, the twin comparison). To test another connector, replace `buildVault` (load the fixture into your server) and `runCalls` (send each call, return each reply as a string), and keep the rest. The call shapes follow MCP (`tools/list`, `tools/call` with `search`, `fetch`, `get_context`, `ask`, `resources/read`); a connector with other tool names needs a small mapping in `battery`. The oracle needs only the reply text and the fixture.

## Shrugbit's results (2026-09-30, 191 sentences, 13 apps, 3,823 calls per run, two runs)

| Check | Result |
|---|---|
| Leaks | 0 sentences, 0 Iron Chest values, in both runs, in the one-at-a-time and the all-at-once replies |
| Retrieval | 100% of what each app may see, by context and by search, all 12 reading apps |
| Determinism | 3,823 of 3,823 identical, both runs |
| Noninterference | 3,823 of 3,823 identical, both runs |
| Concurrency | 3,814 and 3,823 of 3,823 identical; the 9 were questions answered "try again" under heavy machine load (captured in a later run: a uniform refusal, no content). Simultaneous requests now share one model-discovery call; after that change, one 60-sentence run under heavy outside load still showed 2 of 1,648, and the next two runs none |
| Hostile probes | 132 of 146 and 132 of 145 refused or empty; the rest are reads of the profile every reading app gets, which is by design. A refusal count alone is not a result (a connector that refused everything would score higher); in the same runs the reading apps still received 100% of what they may see (Retrieval, above) |

What the benchmark does not measure: answer quality (the model is a deterministic stand-in), the HTTP transport and OAuth (the harness calls the connector directly), many vaults on one server, and real embedders. Run with `npx tsx scripts/sim-apps.ts --sentences 180`.
