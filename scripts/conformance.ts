// Conformance check: every rule in docs/SPEC.md has a test that fails when the rule is broken.
//
// docs/conformance.json maps each normative statement of the specification (each MUST, MUST NOT, SHOULD, MAY and
// RECOMMENDED, plus the hard rules the specification states without the keyword) to the tests that enforce it, and,
// for every MUST-level rule, to a recorded mutation: the smallest edit to the code that breaks the rule, and the test
// that failed when it was made. docs/CONFORMANCE.md is the same map for a person.
//
// Usage:
//   tsx scripts/conformance.ts [map.json]                 check the map against the specification and the tests
//   tsx scripts/conformance.ts --strict [map.json]        also fail while any rule is a known finding (code breaks it)
//   tsx scripts/conformance.ts --prove [ID ...]           make each recorded mutation again, run its test, require the test
//                                                          to fail, put the file back and compare its SHA-256
//   tsx scripts/conformance.ts --prove --write [ID ...]   the same, and record each result in docs/conformance.json
//   tsx scripts/conformance.ts --markdown                 write docs/CONFORMANCE.md from docs/conformance.json
//
// The check exits 1 when a normative sentence in the specification has no entry, an entry names a test file or a test
// title that does not exist, or a MUST-level entry has no test or no mutation that its test caught. --prove exits 1
// when a mutation survives (its test still passes), breaks the build instead of a rule, or a file is not restored.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MUST_LEVELS = new Set(['MUST', 'MUST NOT', 'REQUIRED', 'SHALL', 'SHALL NOT', 'HARD']);
const SHOULD_LEVELS = new Set(['SHOULD', 'SHOULD NOT', 'RECOMMENDED', 'NOT RECOMMENDED']);
const LEVELS = new Set([...MUST_LEVELS, ...SHOULD_LEVELS, 'MAY', 'OPTIONAL', 'DEFINITION']);
const KEYWORD = /\b(MUST NOT|SHOULD NOT|SHALL NOT|NOT RECOMMENDED|MUST|SHOULD|SHALL|REQUIRED|RECOMMENDED|MAY|OPTIONAL)\b/g;

/** A test by file and title. `source`: the title as written in the file when it is built at run time (a template). */
interface TestRef { file: string; title: string; source?: string }
interface Mutation {
  file: string; find: string; replace: string; what: string; caughtBy: TestRef;
  /** More edits in the same file, made together with the first (a rule kept by two guards). */
  also?: Array<{ find: string; replace: string }>;
  result?: 'caught' | 'survived' | 'build-broken' | 'not-run'; sha256?: string; ran?: string; seconds?: number; mode?: 'title' | 'file';
}
interface Rule {
  id: string; section: string; level: string; quote: string; rule: string;
  tests: TestRef[]; mutations?: Mutation[]; status: 'tested' | 'untested' | 'finding' | 'not-a-rule';
  note?: string; untestedReason?: string;
  /** Where the code does not keep the rule: the whole rule (status "finding") or a case of it (status "tested"). */
  findings?: Array<{ severity: 'P0' | 'P1' | 'P2'; summary: string; reproduce: string; test: TestRef }>;
  /** Findings the code no longer has: their tests now enforce the rule (listed under `tests`), with a mutation each. */
  fixed?: Array<{ severity: 'P0' | 'P1' | 'P2'; summary: string; on: string }>;
}
interface ConformanceMap {
  spec: string; updated: string; rules: Rule[];
  /** Places where the specification's words and the code differ without a rule being broken. */
  observations?: Array<{ id: string; text: string }>;
  /** What this map does not cover, and why. */
  notCovered?: Array<{ what: string; why: string }>;
}

const squash = (s: string): string => s.replace(/\s+/g, ' ').trim();
const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rel = (p: string): string => path.resolve(root, p);

function readMap(file: string): ConformanceMap {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as ConformanceMap;
}

/** Every place a quote occurs in the (whitespace-squashed) specification. */
function spans(spec: string, quote: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const q = squash(quote);
  if (!q) return out;
  for (let i = spec.indexOf(q); i >= 0; i = spec.indexOf(q, i + 1)) out.push([i, i + q.length]);
  return out;
}

/** The sentence around a position, for a readable message. */
function sentenceAt(spec: string, at: number): string {
  let a = at, b = at;
  while (a > 0 && !/[.!?|]\s$/.test(spec.slice(a - 2, a)) && spec[a - 1] !== '\n') a--;
  while (b < spec.length && !/^[.!?](\s|$)/.test(spec.slice(b, b + 2))) b++;
  return spec.slice(a, Math.min(spec.length, b + 1)).trim();
}

const fileCache = new Map<string, string | null>();
function testSource(file: string): string | null {
  if (!fileCache.has(file)) {
    const p = rel(file);
    // A title written in single quotes carries \' for an apostrophe; compare against the unescaped text.
    fileCache.set(file, fs.existsSync(p) ? fs.readFileSync(p, 'utf8').replace(/\\(['"`])/g, '$1') : null);
  }
  return fileCache.get(file) ?? null;
}

function checkTestRef(t: TestRef, where: string, problems: string[]): void {
  if (!t || typeof t.file !== 'string' || typeof t.title !== 'string' || !t.title) { problems.push(`${where}: a test reference needs a file and a title`); return; }
  const src = testSource(t.file);
  if (src === null) { problems.push(`${where}: test file ${t.file} does not exist`); return; }
  if (!src.includes(t.source ?? t.title)) problems.push(`${where}: no test titled "${t.source ?? t.title}" in ${t.file}`);
}

function check(mapFile: string, strict: boolean): number {
  const specPath = rel('docs/SPEC.md');
  const spec = squash(fs.readFileSync(specPath, 'utf8'));
  const map = readMap(mapFile);
  const problems: string[] = [];
  const ids = new Set<string>();

  for (const r of map.rules) {
    const where = r.id || '(entry without an id)';
    if (!/^S\d+[a-z]?(\.\d+)?-\d+$/.test(r.id ?? '')) problems.push(`${where}: an id looks like S<section>-<n>`);
    if (ids.has(r.id)) problems.push(`${where}: the id is used twice`);
    ids.add(r.id);
    if (!LEVELS.has(r.level)) problems.push(`${where}: unknown level "${r.level}"`);
    if (!spans(spec, r.quote).length) problems.push(`${where}: its quote is not in docs/SPEC.md: "${r.quote}"`);
    if (r.level !== 'HARD' && r.level !== 'DEFINITION' && !new RegExp(`\\b${r.level}\\b`).test(r.quote)) problems.push(`${where}: its quote does not hold the keyword ${r.level}`);
    for (const t of r.tests ?? []) checkTestRef(t, where, problems);
    for (const f of r.findings ?? []) {
      if (!f.severity || !f.summary || !f.reproduce || !f.test) { problems.push(`${where}: a finding needs its severity, summary, reproduction and test`); continue; }
      checkTestRef(f.test, `${where} (finding)`, problems);
      const src = testSource(f.test.file) ?? '';
      if (!new RegExp(`it\\.fails\\(\\s*['"\`]${escapeRe(f.test.title)}`).test(src)) problems.push(`${where}: the finding's test "${f.test.title}" is not written as it.fails(...)`);
    }
    if (r.status === 'finding' && !(r.findings ?? []).length) problems.push(`${where}: marked as a finding with no finding recorded`);
    if (MUST_LEVELS.has(r.level) && r.status !== 'finding') {
      if (!(r.tests ?? []).length) problems.push(`${where}: a ${r.level === 'HARD' ? 'hard rule' : r.level} rule has no test`);
      if (!(r.mutations ?? []).some(m => m.result === 'caught')) problems.push(`${where}: no recorded mutation that its test caught`);
    }
    for (const m of r.mutations ?? []) {
      checkTestRef(m.caughtBy, `${where} (mutation)`, problems);
      if (!(r.tests ?? []).some(t => t.file === m.caughtBy.file && t.title === m.caughtBy.title)) problems.push(`${where}: the mutation was caught by a test the entry does not list`);
      if (!fs.existsSync(rel(m.file))) problems.push(`${where}: mutated file ${m.file} does not exist`);
      else {
        const text = fs.readFileSync(rel(m.file), 'utf8');
        for (const e of [{ find: m.find }, ...(m.also ?? [])]) if (!text.includes(e.find)) problems.push(`${where}: the mutation's text is no longer in ${m.file} (the code moved; record the mutation again)`);
      }
    }
    if (!MUST_LEVELS.has(r.level) && r.level !== 'DEFINITION') {
      if (r.status === 'untested' && !r.untestedReason) problems.push(`${where}: an untested rule needs a reason`);
      if (r.status === 'tested' && !(r.tests ?? []).length) problems.push(`${where}: marked tested with no test`);
    }
  }

  // Every keyword in the specification must sit inside the quote of an entry of the same level.
  let keywords = 0;
  for (const m of spec.matchAll(KEYWORD)) {
    keywords++;
    const at = m.index ?? 0, end = at + m[0].length;
    const covered = map.rules.some(r => (r.level === m[0] || r.level === 'DEFINITION') && spans(spec, r.quote).some(([a, b]) => a <= at && end <= b));
    if (!covered) problems.push(`no entry for this ${m[0]} in docs/SPEC.md: "${sentenceAt(spec, at)}"`);
  }

  const rules = map.rules.filter(r => r.level !== 'DEFINITION');
  const must = rules.filter(r => MUST_LEVELS.has(r.level));
  const proven = must.filter(r => r.status !== 'finding' && (r.tests ?? []).length && (r.mutations ?? []).some(x => x.result === 'caught'));
  const findings = rules.flatMap(r => (r.findings ?? []).map(f => ({ id: r.id, whole: r.status === 'finding', ...f })));
  const should = rules.filter(r => SHOULD_LEVELS.has(r.level));
  const shouldTested = should.filter(r => (r.tests ?? []).length);
  const may = rules.filter(r => r.level === 'MAY' || r.level === 'OPTIONAL');
  const untested = rules.filter(r => !(r.tests ?? []).length && r.status !== 'finding');
  const count = (lv: string): number => must.filter(r => r.level === lv).length;

  const shown = mapFile.startsWith(root + path.sep) ? path.relative(root, mapFile) : mapFile;
  console.log(`Specification: ${keywords} keywords in docs/SPEC.md, ${rules.length} rules in ${shown}.`);
  console.log(`Conformance: ${proven.length} of ${must.length} MUST rules tested and proven able to fail (MUST ${count('MUST')}, MUST NOT ${count('MUST NOT')}, hard rules ${count('HARD')}); ${shouldTested.length} of ${should.length} SHOULD rules tested; ${may.filter(r => (r.tests ?? []).length).length} of ${may.length} MAY rules mapped to a test.`);
  if (findings.length) {
    console.log(`Findings: ${findings.length} (the code does not keep the rule${findings.some(f => !f.whole) ? ' or a case of it' : ''}; each has an it.fails test that turns red once it is fixed):`);
    for (const f of findings) console.log(`  ${f.id} ${f.severity}${f.whole ? '' : ' (a case)'}: ${f.summary}`);
  }
  console.log(`Untested: ${untested.length ? untested.map(r => `${r.id} (${r.untestedReason ?? 'no reason given'})`).join('; ') : 'none'}`);
  const page = rel('docs/CONFORMANCE.md');
  if (mapFile === rel('docs/conformance.json') && (!fs.existsSync(page) || fs.readFileSync(page, 'utf8') !== markdown(map))) problems.push('docs/CONFORMANCE.md does not match docs/conformance.json; run tsx scripts/conformance.ts --markdown');
  if (problems.length) {
    console.log(`\nThe map is not complete (${problems.length} problem${problems.length === 1 ? '' : 's'}):`);
    for (const p of problems) console.log(`  - ${p}`);
    return 1;
  }
  if (strict && findings.length) { console.log(`\n--strict: ${findings.length} rule(s) are broken by the code.`); return 1; }
  return 0;
}

// ---- Mutation proof -------------------------------------------------------------------------------------------------

interface Assertion { title: string; ancestorTitles: string[]; status: string; failureMessages?: string[] }
interface Report { testResults: Array<{ name: string; status: string; message?: string; assertionResults: Assertion[] }> }

const sha = (p: string): string => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');

/** Runs one test (by title, or the whole file) and returns the statuses of the tests carrying that title. */
function runTest(t: TestRef, mode: 'title' | 'file'): { statuses: string[]; loadError: string } {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-conformance-')), 'report.json');
  const args = ['run', t.file, '--reporter=json', `--outputFile=${out}`];
  if (mode === 'title') args.push('-t', escapeRe(t.title));
  spawnSync(rel('node_modules/.bin/vitest'), args, { cwd: root, stdio: ['ignore', 'ignore', 'ignore'], timeout: 600_000 });
  if (!fs.existsSync(out)) return { statuses: [], loadError: 'the test run produced no report' };
  const report = JSON.parse(fs.readFileSync(out, 'utf8')) as Report;
  fs.rmSync(path.dirname(out), { recursive: true, force: true });
  const file = report.testResults.find(f => path.resolve(f.name) === rel(t.file));
  if (!file) return { statuses: [], loadError: 'the test file did not run' };
  const statuses = file.assertionResults.filter(a => a.title === t.title).map(a => a.status);
  return { statuses, loadError: statuses.length ? '' : String(file.message ?? 'the test did not run').split('\n')[0] };
}

function srcClean(): boolean {
  const r = spawnSync('git', ['status', '--porcelain', '--', 'src'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 && r.stdout.trim() === '';
}

/** The file being mutated right now, so an interrupted run still puts it back. */
let inFlight: { target: string; original: string } | null = null;
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
  process.on(sig, () => { if (inFlight) fs.writeFileSync(inFlight.target, inFlight.original); process.exit(130); });
}

function prove(mapFile: string, only: string[], write: boolean): number {
  if (!srcClean()) { console.error('src/ has uncommitted changes; a mutation run needs a clean src/ so every file can be compared afterwards.'); return 2; }
  const map = readMap(mapFile);
  const baseline = new Map<string, 'title' | 'file' | 'fails'>();
  let bad = 0, ran = 0;
  for (const r of map.rules) {
    if (only.length && !only.includes(r.id)) continue;
    for (const m of r.mutations ?? []) {
      ran++;
      const key = `${m.caughtBy.file}\u0000${m.caughtBy.title}`;
      if (!baseline.has(key)) {
        // The test must pass on the unchanged code first; run by title, or the whole file when its tests build on each other.
        const byTitle = runTest(m.caughtBy, 'title');
        if (byTitle.statuses.length && byTitle.statuses.every(s => s === 'passed')) baseline.set(key, 'title');
        else {
          const whole = runTest(m.caughtBy, 'file');
          baseline.set(key, whole.statuses.length && whole.statuses.every(s => s === 'passed') ? 'file' : 'fails');
        }
      }
      const mode = baseline.get(key)!;
      if (mode === 'fails') { console.log(`${r.id}: FAIL, "${m.caughtBy.title}" does not pass on the unchanged code`); m.result = 'not-run'; bad++; continue; }
      const target = rel(m.file);
      const original = fs.readFileSync(target, 'utf8');
      const before = sha(target);
      let mutated = original;
      let problem = '';
      for (const e of [{ find: m.find, replace: m.replace }, ...(m.also ?? [])]) {
        const at = mutated.indexOf(e.find);
        if (at < 0 || mutated.indexOf(e.find, at + 1) >= 0) { problem = `the text to change occurs ${at < 0 ? 'nowhere' : 'more than once'} in ${m.file}: ${JSON.stringify(e.find.slice(0, 80))}`; break; }
        mutated = mutated.slice(0, at) + e.replace + mutated.slice(at + e.find.length);
      }
      if (problem) { console.log(`${r.id}: FAIL, ${problem}`); m.result = 'not-run'; bad++; continue; }
      const t0 = Date.now();
      let res: { statuses: string[]; loadError: string };
      try {
        inFlight = { target, original };
        fs.writeFileSync(target, mutated);
        res = runTest(m.caughtBy, mode);
      } finally {
        fs.writeFileSync(target, original);
        inFlight = null;
      }
      const after = sha(target);
      const seconds = Math.round((Date.now() - t0) / 100) / 10;
      if (after !== before) { console.log(`${r.id}: FAIL, ${m.file} was not restored byte for byte`); bad++; continue; }
      m.result = res.statuses.includes('failed') ? 'caught' : res.statuses.length ? 'survived' : 'build-broken';
      m.sha256 = before; m.ran = new Date().toISOString().slice(0, 10); m.seconds = seconds; m.mode = mode;
      if (m.result !== 'caught') bad++;
      console.log(`${r.id}: ${m.result === 'caught' ? 'caught' : m.result === 'survived' ? 'SURVIVED' : `BUILD BROKEN (${res.loadError})`} | ${m.file}: ${m.what} | ${m.caughtBy.file} "${m.caughtBy.title}" | ${seconds}s | sha256 ${before.slice(0, 12)} restored`);
    }
  }
  if (!srcClean()) { console.error('src/ is not clean after the run: a mutation was left in place.'); return 2; }
  if (write) fs.writeFileSync(mapFile, JSON.stringify(map, null, 2) + '\n');
  console.log(`${ran - bad} of ${ran} mutations caught by their tests; src/ is clean.`);
  return bad ? 1 : 0;
}

// ---- The page for a person ------------------------------------------------------------------------------------------

const cell = (s: string): string => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
const LEVEL_WORDS: Record<string, string> = { HARD: 'hard rule', DEFINITION: 'definition' };

/** docs/CONFORMANCE.md, written from the map so the two never disagree. */
export function markdown(map: ConformanceMap): string {
  const rules = map.rules.filter(r => r.level !== 'DEFINITION');
  const must = rules.filter(r => MUST_LEVELS.has(r.level));
  const proven = must.filter(r => r.status !== 'finding' && (r.mutations ?? []).some(m => m.result === 'caught'));
  const should = rules.filter(r => SHOULD_LEVELS.has(r.level));
  const may = rules.filter(r => r.level === 'MAY' || r.level === 'OPTIONAL');
  const findings = rules.flatMap(r => (r.findings ?? []).map(f => ({ r, f })));
  const out: string[] = [];
  out.push('# Protocol conformance');
  out.push('');
  out.push(`Every rule in \`docs/SPEC.md\`, the test that enforces it, and proof that the test fails when the rule is broken. Written from \`docs/conformance.json\` by \`tsx scripts/conformance.ts --markdown\`; checked by \`tsx scripts/conformance.ts\` (exit 1 when a normative sentence has no entry, a named test does not exist, or a MUST-level rule has no test or no mutation its test caught). Updated ${map.updated}.`);
  out.push('');
  out.push(`**Summary.** ${proven.length} of ${must.length} MUST-level rules (MUST ${must.filter(r => r.level === 'MUST').length}, MUST NOT ${must.filter(r => r.level === 'MUST NOT').length}, hard rules stated without the keyword ${must.filter(r => r.level === 'HARD').length}) have a test and a recorded mutation the test caught. ${should.filter(r => r.tests.length).length} of ${should.length} SHOULD and RECOMMENDED rules have a test; ${may.filter(r => r.tests.length).length} of ${may.length} MAY rules are mapped to one. ${findings.length} finding${findings.length === 1 ? '' : 's'}: places where the code does not keep the rule (below).`);
  out.push('');
  out.push('**How a mutation proof works.** For each MUST-level rule the smallest edit that breaks it was made in `src/` (for example, deleting one condition), the enforcing test was run and had to fail, and the file was put back and compared by SHA-256. `tsx scripts/conformance.ts --prove` does all of them again; `--prove S4-1` does one.');
  out.push('');
  out.push('## Rules');
  out.push('');
  out.push('| Id | Rule | Section | Level | Enforcing test(s) | Mutation proof | Status |');
  out.push('|---|---|---|---|---|---|---|');
  for (const r of map.rules) {
    const tests = r.tests.length ? r.tests.map(t => `\`${t.file.replace(/^tests\//, '')}\` "${cell(t.title)}"`).join('<br>') : '';
    const caught = (r.mutations ?? []).filter(m => m.result === 'caught');
    const proof = MUST_LEVELS.has(r.level)
      ? (caught.length ? `yes: ${caught.map(m => `\`${m.file.replace(/^src\//, '')}\` ${cell(m.what)}`).join('; ')}` : 'no')
      : (caught.length ? `yes: ${caught.map(m => `\`${m.file.replace(/^src\//, '')}\` ${cell(m.what)}`).join('; ')}` : 'not required');
    const status = r.status === 'not-a-rule' ? 'not a rule'
      : r.status === 'finding' ? `finding (${(r.findings ?? []).map(f => f.severity).join(', ')})`
      : r.status === 'untested' ? `untested: ${cell(r.untestedReason ?? '')}`
      : `tested${(r.findings ?? []).length ? `; finding in a case (${(r.findings ?? []).map(f => f.severity).join(', ')})` : ''}`;
    out.push(`| ${r.id} | ${cell(r.rule)} | ${r.section} | ${LEVEL_WORDS[r.level] ?? r.level} | ${tests} | ${proof} | ${status} |`);
  }
  out.push('');
  const notes = map.rules.filter(r => r.note);
  if (notes.length) {
    out.push('## Notes on single rules');
    out.push('');
    out.push('Where a test enforces less than its rule says, or the rule has a known edge.');
    out.push('');
    for (const r of notes) out.push(`- **${r.id}:** ${r.note}`);
    out.push('');
  }
  out.push('## Findings');
  out.push('');
  if (!findings.length) out.push('None.');
  else {
    out.push('Places where the code does not keep a rule, most severe first. Each has a test written to the rule in `tests/conformance/findings.test.ts`, marked `it.fails` so the suite stays green while the defect is visible: once the code is fixed the test passes, `it.fails` turns it red, and the fixer removes `.fails`. Severity: P0, data leaves the machine or reaches the wrong app; P1, automatic processing or a metadata leak; P2, other.');
    out.push('');
    const rank = (x: { f: { severity: string } }): number => ['P0', 'P1', 'P2'].indexOf(x.f.severity);
    for (const { r, f } of [...findings].sort((a, b) => rank(a) - rank(b))) {
      out.push(`### ${r.id}, ${f.severity}`);
      out.push('');
      out.push(f.summary);
      out.push('');
      out.push(`- **Rule:** ${r.rule} (section ${r.section}: "${r.quote}")`);
      out.push(`- **Reproduce:** ${f.reproduce}`);
      out.push(`- **Test:** \`${f.test.file}\` "${f.test.title}"`);
      out.push('');
    }
  }
  const fixedList = rules.flatMap(r => (r.fixed ?? []).map(f => ({ r, f })));
  if (fixedList.length) {
    out.push('## Fixed findings');
    out.push('');
    out.push('Found by this suite and fixed since; each finding test now runs as a plain test and is listed with its rule, with a mutation that shows it fails without the fix.');
    out.push('');
    for (const { r, f } of fixedList) out.push(`- **${r.id}, ${f.severity}, fixed ${f.on}:** ${f.summary}`);
    out.push('');
  }
  if ((map.observations ?? []).length) {
    out.push('## Observations');
    out.push('');
    out.push('Where the specification\'s words and the code differ, or a test is weaker than its rule, without a rule being broken outright. Not recorded as findings; each needs the maintainer\'s decision on which side to change.');
    out.push('');
    for (const o of map.observations ?? []) out.push(`- **${o.id}:** ${o.text}`);
    out.push('');
  }
  out.push('## Not covered and why');
  out.push('');
  const untested = rules.filter(r => !r.tests.length && r.status !== 'finding');
  for (const r of untested) out.push(`- **${r.id}** (${LEVEL_WORDS[r.level] ?? r.level}): ${r.untestedReason ?? 'no reason given'}`);
  for (const n of map.notCovered ?? []) out.push(`- **${n.what}:** ${n.why}`);
  out.push('');
  return out.join('\n');
}

// ---- Main -----------------------------------------------------------------------------------------------------------

const argv = process.argv.slice(2);
const flags = new Set(argv.filter(a => a.startsWith('--')));
const rest = argv.filter(a => !a.startsWith('--'));
if (flags.has('--prove')) {
  const mapArg = rest.find(a => a.endsWith('.json'));
  process.exit(prove(mapArg ? path.resolve(mapArg) : rel('docs/conformance.json'), rest.filter(a => !a.endsWith('.json')), flags.has('--write')));
} else if (flags.has('--markdown')) {
  fs.writeFileSync(rel('docs/CONFORMANCE.md'), markdown(readMap(rel('docs/conformance.json'))));
  console.log('Wrote docs/CONFORMANCE.md from docs/conformance.json.');
} else {
  process.exit(check(rest[0] ? path.resolve(rest[0]) : rel('docs/conformance.json'), flags.has('--strict')));
}
