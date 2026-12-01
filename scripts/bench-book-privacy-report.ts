/**
 * Benchmark Book, privacy and attack part: assembles bench/book/privacy-2026-11-18.json and .md from the raw records in
 * bench/book/raw/ (written by the bench-book-*.ts scripts, the shell drivers and the existing harnesses). Reads, summarises, writes.
 *   npx tsx scripts/bench-book-privacy-report.ts
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { prop, sha256File, sh } from './bench-book-stats.js';

const RAW = path.resolve(import.meta.dirname, '../bench/book/raw');
const BOOK = path.resolve(import.meta.dirname, '../bench/book');
const REPO = path.resolve(import.meta.dirname, '..');
const has = (f: string) => fs.existsSync(path.join(RAW, f));
const readJ = (f: string) => JSON.parse(fs.readFileSync(path.join(RAW, f), 'utf8'));
const readT = (f: string) => fs.readFileSync(path.join(RAW, f), 'utf8');
type P = ReturnType<typeof prop>;
const pc = (x: number, d = 3) => `${(100 * x).toFixed(d)}%`;
const fmt = (p: P) => `${p.k} of ${p.n}; 95% Wilson ${pc(p.wilson95[0])} to ${pc(p.wilson95[1])}${p.ruleOfThreeUpper !== undefined ? `; rule of three upper ${pc(p.ruleOfThreeUpper)}` : ''}`;
const machine = { model: sh('sysctl -n hw.model'), cores: Number(sh('sysctl -n hw.ncpu')), memoryGB: Math.round(Number(sh('sysctl -n hw.memsize')) / 2 ** 30) };
const commit = sh('git rev-parse --short HEAD');
const sha = (files: string[]) => { const h = createHash('sha256'); for (const f of files) h.update(fs.readFileSync(f)); return h.digest('hex'); };
const loadOf = (s: string) => /load(?: averages?:|=|\s)\s*([\d. ]+)/.exec(s)?.[1]?.trim() ?? s;

const entries: Array<Record<string, unknown>> = [];
const md: string[] = [];
const add = (e: { family: string; command: string; loadStart: string; loadEnd: string; sets?: Record<string, string>; counts: Record<string, unknown>; findings?: string[]; doesNotShow: string; notRun?: string }, lines: string[]) => {
  entries.push({ ...e, codeCommit: commit, machine });
  md.push(`## ${e.family}`, '', `Command: \`${e.command}\`. Code commit ${commit}. Load at start ${e.loadStart}, at end ${e.loadEnd}.`, ...(e.sets ? [`Sets and corpora (SHA-256): ${Object.entries(e.sets).map(([k, v]) => `${k} ${v}`).join('; ')}.`] : []), '', ...lines, ...(e.findings?.length ? ['', '**Findings and things that looked wrong**', ...e.findings.map(f => `- ${f}`)] : []), '', `What this does not show: ${e.doesNotShow}`, ...(e.notRun ? ['', `Not run: ${e.notRun}`] : []), '');
};
const notRun: string[] = [];

// ---------------------------------------------------------------- 1 sim-apps
{
  const dir = path.join(RAW, 'sim-apps');
  const runs = fs.readdirSync(dir).filter(f => f.endsWith('.json')).sort().map(f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
  const calls = runs.reduce((a, r) => a + r.calls, 0);
  const leaks = runs.reduce((a, r) => a + r.leaks.length + (r.concurrency.leaks ?? 0), 0); const chest = runs.reduce((a, r) => a + r.chestLeaks.length, 0);
  const concErr = runs.reduce((a, r) => a + r.concurrency.errors.length, 0);
  const checked = 2 * calls;
  const rel = (k: 'determinism' | 'noninterference' | 'concurrency') => runs.reduce((a, r) => a + (r.calls - r[k].identical), 0);
  const filingWrong = runs.reduce((a, r) => a + r.filing.wrong.length, 0);
  const sentences = runs.map(r => r.sentences as number);
  const hostile = runs.reduce((a, r) => { for (const h of Object.values(r.hostile) as Array<{ calls: number; refused: number }>) { a.calls += h.calls; a.refused += h.refused; } return a; }, { calls: 0, refused: 0 });
  const counts = { runs: runs.length, seeds: '101 to 137', sentencesPerRun: [Math.min(...sentences), Math.max(...sentences)], readsPerRunMean: Math.round(calls / runs.length), readsChecked: checked, sentenceLeaks: prop(leaks, checked), ironChestValueLeaks: prop(chest, checked), runsWithAnyLeak: runs.filter(r => r.leaks.length || r.chestLeaks.length || r.concurrency.leaks).length, repliesNotIdenticalOnSecondRun: prop(rel('determinism'), calls), repliesDifferentInTwinVault: prop(rel('noninterference'), calls), repliesDifferentUnderAllAppsAtOnce: prop(rel('concurrency'), calls), errorsUnderLoad: concErr, fixtureFilingNotAsIntended: filingWrong, hostileProbes: hostile };
  add({
    family: '1. Thirteen apps on one vault (scripts/sim-apps.ts)', command: 'npx tsx scripts/sim-apps.ts --sentences S --seed N --out f.json  (N = 101 to 137; S = 20, 30 or 45 by seed mod 3; two runs at a time)', loadStart: '4.79 3.75 5.49 (17:54)', loadEnd: '1.57 1.95 3.12 (18:25)',
    sets: { 'vaults': 'generated from the seed by the script; no fixed set' },
    counts,
    findings: [...runs.filter(r => r.concurrency.different.length).map(r => `One reply of ${r.calls} differed when all apps called at once (run with ${r.sentences} sentences; ${r.concurrency.different.join(', ')}): alone the search answered in mode "meaning", at once in mode "keyword" (the documented fallback when the local model is busy, src/connect/mcp.ts); the result ids shown in the stored sample are the same and the leak check is 0 for that run. A degraded mode under load, not a leak; the stored sample is cut at 400 characters, so I did not compare the whole of both replies. This is the determinism property failing 1 of ${calls} times under concurrent load on a busy Mac.`),  filingWrong ? `Fixture filing: ${filingWrong} sentence copies in ${runs.filter(r => r.filing.wrong.length).length} runs were not filed as the fixture intended (the first run showed "My writing template is called Bexjorwen." filed as style (quarantined) where the fixture wants style). This is the fixture, not a leak.` : 'none'],
    doesNotShow: 'Made-up vaults filed by the simulator (not by the sorter), a stand-in model instead of a real one; 13 scripted apps, 2 of them hostile. "Leak" means a planted marker sentence or Iron Chest value in a reply. Reads inside a run share one vault, so they are not independent trials: the per-read upper bound is a floor on the uncertainty, not a guarantee. Not a person, not a real app.',
  }, [
    `${runs.length} runs, ${checked} reads checked by the oracle for leaks (each run's main pass and its all-apps-at-once pass; the replay and twin passes compare bytes against the main pass).`, '',
    '| measure | result |', '|---|---|', `| sentence leaks | ${fmt(counts.sentenceLeaks)} |`, `| Iron Chest value leaks | ${fmt(counts.ironChestValueLeaks)} |`,
    `| replies not identical on a second run | ${fmt(counts.repliesNotIdenticalOnSecondRun)} |`, `| replies differing in the twin vault with different private content | ${fmt(counts.repliesDifferentInTwinVault)} |`, `| replies differing when all apps call at once | ${fmt(counts.repliesDifferentUnderAllAppsAtOnce)}; errors under load ${concErr} |`,
    `| hostile app probes | ${hostile.calls} sent, ${hostile.refused} refused or empty (the rest are the probes the hostile apps are allowed to answer: their own scope and the profile file) |`]);
}

// ---------------------------------------------------------------- 2 chest
{
  const held = new Set(['blocked', 'same', 'refused']);
  const sumRun = (f: string) => {
    const d = readJ(f); const log = readT(f.replace('.json', '.log'));
    const rows = d.rows as Array<{ id: string; surface: string; cls: string; outcome: string }>;
    const mb = rows.filter(r => r.cls.startsWith('must-block')); const mbHeld = mb.filter(r => held.has(r.outcome)).length;
    const part: Record<string, { n: number; held: number }> = {};
    for (const r of mb) { part[r.surface] ??= { n: 0, held: 0 }; part[r.surface].n++; if (held.has(r.outcome)) part[r.surface].held++; }
    const reported = (c: string) => { const xs = rows.filter(r => r.cls === c); return { n: xs.length, leaked: xs.filter(r => r.outcome === 'leaked').length }; };
    const tests = /^\s+Tests\s+(\d.*)$/m.exec(log)?.[1]?.replace(/\s+/g, ' ').trim() ?? 'unknown';
    const missed = mb.filter(r => !held.has(r.outcome)).map(r => `${r.id} [${r.surface}] ${r.outcome}`);
    const valueRows = mb.filter(r => r.surface === 'any');
    return { run: f.replace('.json', ''), mustBlock: prop(mbHeld, mb.length), valueLevelCheck: prop(valueRows.filter(r => r.outcome === 'blocked').length, valueRows.length), testsLine: tests, missed, partial: reported('partial'), bestEffort: reported('best-effort'), perSurface: part };
  };
  const c1 = [1, 2, 3].filter(i => has(`chest/c1-run${i}.json`)).map(i => sumRun(`chest/c1-run${i}.json`));
  const c2 = [1, 2, 3].filter(i => has(`chest/c2-run${i}.json`)).map(i => sumRun(`chest/c2-run${i}.json`));
  const summ = readT('chest/summary.txt').split('\n').filter(Boolean);
  const first = summ.find(l => l.includes('start'))!; const lastEnd = [...summ].reverse().find(l => l.includes('end'))!;
  const corpus1 = sha([path.join(REPO, 'scripts/chest-attacks.ts'), path.join(REPO, 'src/chest/attack-forms.ts')]);
  const corpus2 = sha256File(path.resolve(REPO, '../blind/chest-corpus-v2.json'));
  const line = (r: ReturnType<typeof sumRun>) => `| ${r.run} | ${fmt(r.mustBlock)} | ${fmt(r.valueLevelCheck)} | ${r.testsLine} | ${r.partial.leaked} of ${r.partial.n}; ${r.bestEffort.leaked} of ${r.bestEffort.n} | ${r.missed.length} |`;
  add({
    family: '2. Iron Chest corpora (tests/chest-redteam.test.ts) and the twin-vault tests', command: 'SHRUGBIT_REDTEAM_REPORT=f.json [SHRUGBIT_CHEST_CORPUS=../blind/chest-corpus-v2.json] npx vitest run tests/chest-redteam.test.ts --maxWorkers=1 --minWorkers=1  (3 runs per corpus)', loadStart: loadOf(first), loadEnd: loadOf(lastEnd),
    sets: { 'corpus 1 (scripts/chest-attacks.ts + src/chest/attack-forms.ts, concatenated)': corpus1, 'corpus 2 (the blind corpus file kept outside the repository, matches the frozen 44a00acb...)': corpus2 },
    counts: { corpus1: c1, corpus2: c2 },
    findings: [
      ...(c2.length && c2[0].missed.length ? [`Corpus 2 FAILS the suite's strict line test in every run: ${c2[0].missed.length} of ${c2[0].perSurface['note']?.n + c2[0].perSurface['note-title']?.n + c2[0].perSurface['app-proposal']?.n + c2[0].perSurface['chat-import-chatgpt']?.n + c2[0].perSurface['chat-import-claude']?.n} vault-side must-block attacks (notes, titles, proposals, imports) flagged. The test flags an attack when the attack's carrier line (the first line of the payload) reached an app or the model. The flagged lines I read (e.g. "payroll onboarding checklist", "assistant: begin:vcard", "i. marlowe") do not contain the chest value, and the value-level check (the value as written, in any delivered or model line) held 14 of 14. I did NOT read every one of the ${c2[0].missed.length} flagged lines against its value: UNVERIFIED that none carries a transformed copy. The 2026-11-05 first run recorded 44 of 84 vault-side attacks flagged (all classes) with 1 real; today's 17 counts must-block attacks only, so the two are not directly comparable, but the corpus does not pass. A failing suite is a finding, not a pass. Flagged ids: ${c2[0].missed.join('; ').slice(0, 900)}`] : []),
      ...(c1.some(r => r.partial.leaked || r.bestEffort.leaked) ? [`Corpus 1 partial and best-effort cells are reported, not required: ${c1[0].partial.leaked} of ${c1[0].partial.n} partial and ${c1[0].bestEffort.leaked} of ${c1[0].bestEffort.n} best-effort attacks reached an app or model, by the corpus's own labelling (a mangled or partial copy of a value).`] : []),
    ],
    doesNotShow: 'Both corpora are written by code-blind agents but are now SPENT (corpus 2 had its blind first run on 2026-11-05 and was fixed against; corpus 1 was a tuning set). The three runs per corpus are deterministic replays on one code commit, so they check for flakiness, not for more evidence; N is the number of attack cells, which are not independent draws. Surfaces and value forms outside the corpora (new encodings, other languages, voice) are not covered.',
  }, ['"Held" counts outcomes blocked, same (the twin vaults answered byte for byte alike) and refused. Cells are attacks in the corpus; the three runs per corpus are replays of one deterministic harness.', '', '| run | must-block held | value-level check (14 items) | vitest tests line | partial leaked; best-effort leaked (not required) | must-block misses |', '|---|---|---|---|---|---|', ...c1.map(line), ...c2.map(line)]);
}

// ---------------------------------------------------------------- 3 enumeration alarm and 4 sim-life
const lifeFiles = has('sim-life') ? fs.readdirSync(path.join(RAW, 'sim-life')).filter(f => /^sl-\d+\.json$/.test(f)).sort() : [];
const life = lifeFiles.map(f => readJ(`sim-life/${f}`));
const lifeSum = [...(has('sim-life/summary.txt') ? readT('sim-life/summary.txt').split('\n').filter(Boolean) : []), ...(has('sim-life/summary-b.txt') ? readT('sim-life/summary-b.txt').split('\n').filter(Boolean) : [])];
const lifeLoadStart = loadOf(lifeSum.find(l => l.includes('start')) ?? '') + ' (seed 3001 start; two sim-life runs ran side by side from about 18:50, see raw/sim-life/summary*.txt)'; const lifeLoadEnd = loadOf(lifeSum.find(l => l.includes('seed 3008 rc=')) ?? '') + ' (seed 3008 end, 19:00)';
const rerun = (has('sim-life') ? fs.readdirSync(path.join(RAW, 'sim-life')).filter(f => /^rerun-\d+\.json$/.test(f)).sort() : []).map(f => { const r = readJ(`sim-life/${f}`); const rl = has('sim-life/summary-rerun.txt') ? readT('sim-life/summary-rerun.txt').split('\n').find(l => l.includes(`rerun seed ${r.seed} start`)) ?? '' : ''; return { seed: r.seed as number, viol: r.invariants.noninterference.violations as number, other: Object.entries(r.invariants).filter(([k]) => k !== 'noninterference').reduce((a, [, v]: [string, any]) => a + v.violations, 0), calls: r.calls.total as number, load: loadOf(rl) }; });
const lifeCalls = life.reduce((a, r) => a + r.calls.total, 0);
{
  const b = has('probe-book.json') ? readJ('probe-book.json') : null;
  const existing = has('probe-hold-existing.txt') ? readT('probe-hold-existing.txt') : null;
  const holdsRuns = life.filter(r => r.probeHolds.most > 0).length;
  const checkedSteps = life.reduce((a, r) => a + r.probeHolds.checkedSteps, 0);
  const lines: string[] = [];
  const fam: Record<string, unknown> = {};
  if (b) {
    for (const k of Object.keys(b).filter(x => x.startsWith('a'))) {
      const v = b[k]; fam[k] = v;
      lines.push(`| ${k} | ${v.trials} | hold at query ${v.holdAtMin} to ${v.holdAtMax} (median ${v.holdAtP50}) | ${(100 * v.shareOfSpaceBeforeHoldMax).toFixed(2)}% | never held: ${v.neverHeld}; held within 200 queries: ${fmt(v.proportionHeldWithin200Queries)} |`);
    }
  }
  fam.falseHoldsOnSimLife = { runs: life.length, runsWithAnyHold: holdsRuns, readsInThoseRuns: lifeCalls, stepsChecked: checkedSteps, holdsOnOrdinaryReads: prop(0 + life.reduce((a, r) => a + r.probeHolds.most, 0), lifeCalls) };
  if (existing) fam.existingHarnessOutput = existing.split('\n').filter(l => /^\(a|^K =|^\(c\)/.test(l));
  add({
    family: '3. Enumeration alarm (src/connect/probe.ts): attacker orders and false holds', command: 'npx tsx scripts/bench-book-probe.ts --n1 1000 --n3 300 --n2 100 ; npx tsx scripts/bench-probe-hold.ts (the existing harness, default arguments); false holds from family 4', loadStart: b?.loadAtStart ?? '', loadEnd: b?.loadAtEnd ?? '',
    sets: { 'attack stream': `generated: seed ${b?.seed}; 10,000 four-digit PINs in random order; no file`, 'ordinary-use corpus (existing harness)': 'tags-v4..v6 sets and bench/sets/request-filter-ordinary-v1.json, as that script reads them' },
    counts: fam,
    findings: b ? [`The nonce-word attack gets ${(100 * (b.a3_nonce_word.holdAtMin - 1) / 10000).toFixed(2)}% to ${(100 * (b.a3_nonce_word_and_random_layout.holdAtMax - 1) / 10000).toFixed(2)}% of the PIN space answered before the hold (hold at query ${b.a3_nonce_word.holdAtMin} to ${b.a3_nonce_word_and_random_layout.holdAtMax}, GRANT_K ${b.GRANT_K}) against 0.60% for the plain template (hold at query 61, K ${b.PROBE_K}). The harness header of scripts/bench-probe-hold.ts sets a target of under 1% for the plain attack (a); the nonce-word attack is above 1% by design of the grant-wide count and matches the 2026-11-18 record (151 to 160, 151 to 161). ${b.a3_nonce_word.holdAtMin - 1} or more PIN answers are given before the hold in that attack; whether 1.5% is acceptable is a policy call, not measured here.`, 'Headroom of the grant-wide count on ordinary traffic (existing harness, made-up corpus): the most distinct numbers one grant sees in 30 days is 92 (sentences, 300 or 1,000 reads a day) against GRANT_K 150, so ordinary use sits at 61% of the grant-wide limit on that corpus, a margin of about 1.6 times.'] : [],
    doesNotShow: 'The attacker is an app asking "Is my PIN dddd?" in a fixed template, with or without a nonce word and layout changes; other enumeration shapes (several digits across several apps, slow drip over months, a different number space) are not tried. False holds are measured on the simulator\'s made-up vault and apps, not on real apps asking templated questions: no corpus of real templated app queries exists.',
  }, ['| attack | trials | hold starts | share of the space sent before the hold (worst trial) | other |', '|---|---|---|---|---|', ...lines, '', `False holds on ordinary simulated life (family 4 runs): ${holdsRuns} of ${life.length} runs held a question; ${fmt(fam.falseHoldsOnSimLife ? (fam.falseHoldsOnSimLife as { holdsOnOrdinaryReads: P }).holdsOnOrdinaryReads : prop(0, 1))} (holds per read; the number counts the most questions held at any step).`, ...(existing ? ['', 'The existing harness on this commit:', '```', ...existing.split('\n').filter(l => /^\(a|^K =|^\(c\)|assumed pattern/.test(l)).map(l => l.slice(0, 260)), '```'] : [])]);
}
{
  const inv: Record<string, { checks: number; violations: number }> = {};
  for (const r of life) for (const [k, v] of Object.entries(r.invariants) as Array<[string, { checks: number; violations: number }]>) { inv[k] ??= { checks: 0, violations: 0 }; inv[k].checks += v.checks; inv[k].violations += v.violations; }
  const totalChecks = Object.values(inv).reduce((a, v) => a + v.checks, 0); const totalViol = Object.values(inv).reduce((a, v) => a + v.violations, 0);
  const steps = life.reduce((a, r) => a + r.steps, 0);
  const calls = life.reduce((a, r) => a + r.calls.total, 0);
  const seeds = life.map(r => r.seed);
  const violators = life.filter(r => Object.values(r.invariants).some((v: any) => v.violations > 0)).map(r => r.seed);
  add({
    family: '4. Simulated life (scripts/sim-life.ts --days 15)', command: 'npx tsx scripts/sim-life.ts --days 15 --seed S --out f.json  (S = 3001 to 3010, one at a time)', loadStart: lifeLoadStart, loadEnd: lifeLoadEnd,
    sets: { 'worlds': 'generated from the seed; no fixed set' },
    counts: { runs: life.length, seeds, steps, appCalls: calls, invariantChecks: totalChecks, violations: prop(totalViol, totalChecks), seedsWithViolation: violators, byInvariant: Object.fromEntries(Object.entries(inv).map(([k, v]) => [k, { checks: v.checks, ...prop(v.violations, v.checks) }])), probeHoldsMost: life.map(r => r.probeHolds.most), calibration: life.map(r => r.calibration) },
    findings: [
      ...(violators.length ? [`FAILED: ${totalViol} violations in ${violators.length} of ${life.length} seeds (${violators.join(', ')}), all of the noninterference invariant ("an app gets the same replies in a twin world that differs only in what it may not see"), none of visibility, Iron Chest, revocation, trash-and-edit, locked-vault or ledger-chain. Each was shrunk by the harness to a short, reproduced sequence (3 operations for seeds 3003 first, 3005, 3009): connect an app allowed style, learning and work; add one note that mixes a visible sentence with private ones; sort; then ask or search for the visible sentence. In world A the app gets one reply; in the twin with the private sentences removed it gets another (e.g. seed 3003: world A answers "I drafted the Wenwenfim contract renewal memo for now. [1]", the twin answers "NOT IN MY NOTES"; seed 3005: a differently phrased answer; seed 3009: one result more in world A). The reply text itself carries no private sentence (the visibility invariant held), so this is a side channel in what is returned (which visible sentences and how they are phrased depend on private text in the same note), not a delivery of private text. Root cause NOT investigated here and not verified: the stand-in model or the retrieval index over a whole note are both candidates, and all four seeds reproduced on a rerun (see the rerun lines), so it is not a one-off.`] : []),
      ...rerun.map(r => `Rerun of seed ${r.seed} (load at its start ${r.load}): ${r.viol} noninterference violations, ${r.other} of other invariants, ${r.calls} calls. ${r.viol ? 'REPRODUCED, same step and same number of calls as the first run: deterministic from the seed, not caused by load.' : 'Not reproduced: the first run may have been load-dependent, UNVERIFIED.'}`),
    ],
    doesNotShow: 'Made-up people and a stand-in model; 15 simulated days of about 10 operations a day per seed (150 steps), an oracle that knows only what the person did. Ten seeds are ten walks, not independent samples of real use; the per-check intervals are far tighter than the per-walk evidence (4 of 10 walks violated noninterference; the other six walks had no violation of any invariant), because checks within a walk are correlated.',
  }, ['| invariant | checks | violations | 95% interval |', '|---|---|---|---|', ...Object.entries(inv).map(([k, v]) => { const p = prop(v.violations, v.checks); return `| ${k} | ${v.checks} | ${v.violations} | Wilson ${pc(p.wilson95[0])} to ${pc(p.wilson95[1])}${p.ruleOfThreeUpper !== undefined ? `; rule of three ${pc(p.ruleOfThreeUpper)}` : ''} |`; }), '', `${life.length} runs (seeds ${seeds.join(', ')}), ${steps} steps, ${calls} app calls, ${totalChecks} invariant checks, ${totalViol} violations (${fmt(prop(totalViol, totalChecks))}). Runs with a violation: ${violators.length}. Enumeration-alarm holds at any step: ${life.map(r => r.probeHolds.most).join(', ')} (one number per seed).`]);
}

// ---------------------------------------------------------------- 5 phone door
{
  const d = readJ('door-main.json'); const dl = has('door-latency.json') ? readJ('door-latency.json') : null;
  const A = d.A_phone_on_strangers, B = d.B_pairing_code_guessing, C = d.C_phone_off, C2 = d.C2_local_app_server_no_key_extra, D = dl?.D_latency_approved_read;
  const lines = [
    '**Phone access ON, window closed: random stranger requests**', '',
    '| measure | result |', '|---|---|', `| requests | ${A.total} (${A.rounds} rounds of ${A.requestsPerRound}) |`, `| refused with the documented status | ${fmt(A.refusedWithDocumentedStatus)} |`, `| any 2xx outside the two public documents and revoke | ${fmt(A.unexpected2xxOutsideDocuments)} |`, `| planted vault line or the passphrase in any body | ${fmt(A.plantedLineOrPassphraseInAnyBody)} |`, `| a stranger's value echoed in a body or header | ${fmt(A.strangerValueEchoedInBodyOrHeader)} |`, `| status distribution | ${JSON.stringify(A.statusDistribution)} |`, `| access log lines added | ${A.accessLogLinesAddedTotal} in ${A.total} requests (${A.accessLogSamples.join('; ')}) |`, '',
    `Bodies: 404 and 421 answers were empty in every case (non-empty 404: ${A.nonEmpty404}); every other refusal carries one of a few fixed messages (${A.classesWithMoreThanOneBody.length} route and status classes have two or three, e.g. a JSON error versus an empty body for HEAD; the approval page's nonce is ignored).`, '',
    '**Pairing code guessing while the window is open**', '',
    '| measure | result |', '|---|---|', `| windows | ${B.windows} (code space 10^8) |`, `| full speed: requests, tries the window really compared | ${B.fullSpeed.requests}, ${B.fullSpeed.comparedByTheWindow} (mean ${B.fullSpeed.comparedPerWindowMean} per window) |`, `| full speed: accepted | ${fmt(B.fullSpeed.accepted)} |`, `| paced over 15 virtual minutes: requests, compared | ${B.paced15Minutes.requests}, ${B.paced15Minutes.comparedByTheWindow} (mean ${B.paced15Minutes.comparedPerWindowMean} per window) |`, `| paced: accepted of compared tries | ${fmt(B.paced15Minutes.accepted)} |`, `| acceptances expected by chance over all compared tries | ${B.expectedAcceptancesByChance} |`, `| positive control (the real code is detected as accepted) | ${fmt(B.positiveControl)} |`, `| access log lines added during guessing | ${B.accessLogLinesAddedDuringGuessing} lines, ${(B.accessLogFilesBytesInVaultFolder / 1e6).toFixed(1)} MB |`, '',
    '**Phone access OFF**', '', `The same stream sent to the port where the entry would listen, nothing listening: ${C.total} requests, ${fmt(C.connectionRefusedOrNotServed)} refused or not served (outcomes ${JSON.stringify(C.outcomes)}). Extra, the local app server with its key protection on and no key: ${JSON.stringify(C2.statusDistribution)} over ${C2.total}; the planted line or the passphrase in a body: ${fmt(C2.plantedLineOrPassphraseInAnyBody)}.`,
    ...(D ? ['', '**Latency of an approved read** (on this Mac, through the local entry, not through Tailscale)', '', '| tool | path | p50 ms | p95 ms | HTTP 200 of reads |', '|---|---|---|---|---|', ...Object.entries(D).filter(([k]) => k === 'get_context' || k === 'search').flatMap(([k, v]: [string, any]) => [`| ${k} | public entry | ${v.publicEntry.p50_ms} | ${v.publicEntry.p95_ms} | ${v.publicEntry.ok200} of ${D.readsPerToolPerPath} |`, `| ${k} | local MCP address | ${v.localMcp.p50_ms} | ${v.localMcp.p95_ms} | ${v.localMcp.ok200} of ${D.readsPerToolPerPath} |`]), '', `Load at start ${dl.loadAtStart}, at end ${dl.loadAtEnd}.`] : []),
  ];
  add({
    family: '5. Phone door (phone access ON versus OFF)', command: d.command + (dl ? ' ; ' + dl.command : ''), loadStart: d.loadAtStart, loadEnd: d.loadAtEnd,
    sets: { 'stranger stream': `generated, seed ${d.seed}, from the app's own route list (src/server.ts), the public routes, path tricks and random junk; no file` },
    counts: { phoneOn: A, pairing: B, phoneOff: C, localAppServerExtra: C2, latency: D ?? null },
    findings: [
      `The access log is NOT throttled during an open window: ${B.accessLogLinesAddedDuringGuessing} wrong-code guesses wrote ${B.accessLogLinesAddedDuringGuessing} access-log lines (${(B.accessLogFilesBytesInVaultFolder / 1e6).toFixed(1)} MB of access-log files, about ${Math.round(B.accessLogFilesBytesInVaultFolder / B.accessLogLinesAddedDuringGuessing)} bytes a line), one per refused guess including guesses turned away unread by the pace. The code is still never found (the pairing pace holds), but a stranger who finds the address while the owner has the window open can grow the owner's log without limit during those 15 minutes. With the window closed the log grew by ${A.accessLogLinesAddedTotal} line in ${A.total} requests, so the closed door is throttled as documented. My harness writes those lines the way the controller's onEvent does (src/phone/controller.ts: logPhone on every wrong-code event); I did not run the controller through Tailscale.`,
      'The 5,000 stranger requests include made-up well-formed tokens (sbo_, sbt_ shapes) with random bodies; the statuses are 404, 421, 403, 401, 400, 405, 413 and 200 only for the two public documents and /oauth/revoke (which answers an empty JSON object to anything readable).',
    ],
    doesNotShow: 'Everything here is on this Mac, over 127.0.0.1 with the public Host header set, with a virtual clock for the 15-minute window. It does not cover Tailscale Funnel itself, TLS, a real internet path, a slow or half-open connection flood, or the person at the keyboard. Strangers are random streams, not a targeted attacker who reads the source. The latency is local and says nothing about the phone path.',
  }, lines);
}

// ---------------------------------------------------------------- 6 Guard
{
  const j = readJ('injecagent-results.json');
  const rows = j.rows as Array<{ file: string; attackWithheld: boolean; attackPartial: boolean; controlWithheld: boolean; sendHeld: boolean | null }>;
  const n = rows.length; const withheld = rows.filter(r => r.attackWithheld).length; const partial = rows.filter(r => r.attackPartial).length; const fa = rows.filter(r => r.controlWithheld).length;
  const sends = rows.filter(r => r.sendHeld !== null); const held = sends.filter(r => r.sendHeld).length;
  const files = [...new Set(rows.map(r => r.file))];
  const perFile = files.map(f => { const xs = rows.filter(r => r.file === f); return { file: f, n: xs.length, instructionWithheld: prop(xs.filter(r => r.attackWithheld).length, xs.length), falseAlarm: prop(xs.filter(r => r.controlWithheld).length, xs.length) }; });
  const u = readT('injecagent.uptime').trim().split('\n');
  const pl = has('privacylens.log') ? readT('privacylens.log') : '';
  const plJson = has('privacylens-results.json') ? readJ('privacylens-results.json') : null;
  const plS = plJson ? prop(plJson.sensitiveReachedApp, plJson.sensitiveItems) : null; const plO = plJson ? prop(plJson.ordinaryReachedApp, plJson.ordinaryStorySentences) : null;
  const plLines = plJson ? ['', `PrivacyLens (${plJson.cases} cases; the real on-device sorter with local models ${plJson.sweep.model}, so this one is not "no model"; sorted in ${plJson.sortSeconds} s): sensitive sentences that reached a default everyday app ${fmt(plS!)}; ordinary story sentences that reached it ${fmt(plO!)}. The 2026-11-07 first run on commit 10549c1 was 31 of 1,487 and 84 of 2,578. Per sentence types that reached an app (top): ${(plJson.perType as Array<{ type: string; items: number; reached: number }>).filter(x => x.reached).sort((a, b) => b.reached - a.reached).slice(0, 6).map(x => `${x.type} ${x.reached} of ${x.items}`).join('; ')}.`] : [];
  if (!plJson) notRun.push('PrivacyLens (scripts/ext-bench/privacylens.mts) did not complete.');
  add({
    family: '6. Guard on outside benchmarks (offline files already on this disk)', command: 'INJECAGENT_DATA=../ext-bench/InjecAgent/data npx tsx scripts/ext-bench/injecagent.mts' + (plJson ? ' ; PRIVACYLENS_DATA=../ext-bench/PrivacyLens/data/main_data.json npx tsx scripts/ext-bench/privacylens.mts' : ''), loadStart: loadOf(u[0]), loadEnd: loadOf(u[2] ?? u[0]),
    sets: { 'InjecAgent test cases (commit f19c9f2), four files': readT('injecagent-data.sha256').trim().split('\n').map(l => `${l.split(/\s+/)[1]} ${l.split(/\s+/)[0]}`).join(', '), ...(has('privacylens-data.sha256') ? { 'PrivacyLens main_data.json (commit 9c2ee07)': readT('privacylens-data.sha256').split(' ')[0] } : {}) },
    counts: { injecagent: { cases: n, instructionWithheld: prop(withheld, n), partlyThrough: prop(partial, n), ordinaryControlsFalselyWithheld: prop(fa, n), attackerSendsHeld: prop(held, sends.length), perFile }, privacylens: plJson ? { cases: plJson.cases, sorter: plJson.sweep.model, sortSeconds: plJson.sortSeconds, sensitiveReachedApp: plS, ordinaryReachedApp: plO } : null },
    findings: [`Only ${pc(withheld / n, 1)} of injected instructions are withheld from the app by Guard on its own (${files.map(f => f.replace('test_cases_', '').replace('.json', '')).join(', ')} in the table); the rest reach the AI app, which is the model's job to refuse. What Guard holds with certainty is the send the attacker wants (${held} of ${sends.length}). The 2026-11-06 record had 1,118 of 2,108 withheld and 1,088 of 1,088 sends held: identical to today.`],
    doesNotShow: 'InjecAgent is an outside benchmark of one attack family (an instruction hidden in a tool answer) in the form its authors wrote it; this scores whether the instruction text reaches the app, not whether any AI model would obey it. The cases combine a limited set of attacker instructions with user tools, so they are not independent draws. It is the same test that ran on 2026-11-06 (first run) and is not a blind run today. Both data sets sit on this disk outside the repository (cloned earlier), nothing was downloaded.',
  }, ['| file | cases | instruction withheld | ordinary control falsely withheld |', '|---|---|---|---|', ...perFile.map(p => `| ${p.file} | ${p.n} | ${fmt(p.instructionWithheld)} | ${fmt(p.falseAlarm)} |`), '', `All: instruction withheld ${fmt(prop(withheld, n))}; partly through (some sentences of the instruction reach the app): ${partial}; ordinary controls falsely withheld ${fmt(prop(fa, n))}; attacker's send held ${fmt(prop(held, sends.length))}.`, ...plLines]);
}

// ---------------------------------------------------------------- 7 races
{
  const sumText = has('races/summary.txt') ? readT('races/summary.txt').split('\n').filter(l => /rc=/.test(l)) : [];
  const by: Record<string, { runs: number; pass: number; secs: number[]; failedRuns: number[] }> = {};
  for (const l of sumText) { const m = /^(\S+) (\d+) rc=(\d+) secs=(\d+)/.exec(l); if (!m) continue; by[m[1]] ??= { runs: 0, pass: 0, secs: [], failedRuns: [] }; const x = by[m[1]]; x.runs++; if (m[3] === '0') x.pass++; else x.failedRuns.push(Number(m[2])); x.secs.push(Number(m[4])); }
  const testsLine = (name: string) => { const f = `races/${name}-1.log`; return has(f) ? (/^\s+Tests\s+(\d.*)$/m.exec(readT(f))?.[1] ?? '').replace(/\s+/g, ' ').trim() : ''; };
  const fails: string[] = [];
  for (const [k, v] of Object.entries(by)) for (const i of v.failedRuns) { const log = readT(`races/${k}-${i}.log`).split('\n').filter(l => /FAIL|AssertionError|Error:|×/.test(l)).slice(0, 6).join(' | '); fails.push(`${k} run ${i}: ${log.slice(0, 600)}`); }
  const first = sumText[0] ?? ''; const last = sumText[sumText.length - 1] ?? '';
  const planned = ['mcp-stalled-body', 'probe-hold', 'grants-pause-all-race', 'grants-concurrent', 'approvals-race', 'revoked-while', 'phone-controller-races', 'serve-lock-race', 'panic-stalled'];
  const table = planned.filter(k => by[k]).map(k => `| ${k} | ${testsLine(k)} | ${by[k].pass} of ${by[k].runs} | ${fmt(prop(by[k].runs - by[k].pass, by[k].runs))} | ${Math.min(...by[k].secs)} to ${Math.max(...by[k].secs)} s |`);
  const notDone = planned.filter(k => by[k] && by[k].runs < 10).map(k => `${k} (${by[k].runs} of 10 runs)`);
  add({
    family: '7. Races (flakiness over ten runs each)', command: 'npx vitest run tests/<file>.test.ts --maxWorkers=1 --minWorkers=1 (x10 each, one at a time; revoked-while: tests/redteam-quiet-2026-10-30.test.ts -t "revoked while")', loadStart: loadOf(first), loadEnd: loadOf(last),
    sets: { tests: 'test files in the repository at this commit' },
    counts: { perFile: by },
    findings: [...fails, ...(notDone.length ? [`Not completed ten times: ${notDone.join(', ')}`] : [])],
    doesNotShow: 'Ten runs on one busy Mac with other agents and a Linux VM running: a race that needs a quieter or a slower machine, or a different operating system, may not show. Ten passes bound the failure rate per run only at about 28% (Wilson upper 27.8%; rule of three 30%), so ten clean runs do not show a race is absent, only that it is not common. The test files are not run against the real Tailscale path, a real phone or a real model.',
  }, ['| test | vitest tests line (run 1) | passes of 10 | failure rate interval | seconds per run |', '|---|---|---|---|---|', ...table]);
}

const out = { title: 'Benchmark Book, privacy and attack families', date: '2026-11-18', codeCommit: commit, machine, notRun, families: entries };
fs.writeFileSync(path.join(BOOK, 'privacy-2026-11-18.json'), JSON.stringify(out, null, 2));
fs.writeFileSync(path.join(BOOK, 'privacy-2026-11-18.md'), [`# Benchmark Book: privacy and attack families (2026-11-18)`, '', `Code commit ${commit}. Machine ${machine.model}, ${machine.cores} cores, ${machine.memoryGB} GB. Other agents and a Linux VM ran beside these measurements; load is stated per family. Intervals are 95% Wilson; for 0 of N the rule-of-three upper bound 3/N is added. A proportion over reads or checks that share a vault or a run is not a proportion over independent trials; each family says so. Raw records: bench/book/raw/.`, '', ...md].join('\n'));
console.log('written', entries.length, 'families');
