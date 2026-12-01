// Lanes (src/connect/lanes.ts): each control removed on its own, the tests that guard it run, the file put back and its
// SHA-256 compared. A control whose tests still pass with it removed has no test; this script says so and exits 1.
//
// Usage:
//   tsx scripts/lanes-mutations.ts [ID ...]      run every mutation, or the ones named (C1, C2, ...)
//   tsx scripts/lanes-mutations.ts --old         also run the four lane test files on the code from before lanes (a2dfdaa)
//
// Needs a clean src/ (every file is compared afterwards). Expected: every mutation caught, except C3a, which removes one of
// the two bindings of an OAuth key on purpose to show the other still holds (it must survive).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vitest = path.join(root, 'node_modules', '.bin', 'vitest');
const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, f))).digest('hex');

interface Mutation { id: string; what: string; file: string; find: string; replace: string; also?: Array<{ find: string; replace: string }>; tests: string[]; title: string; expect?: 'caught' | 'survives' }

const M: Mutation[] = [
  { id: 'C1', what: 'the lane ceiling in grantSilos', file: 'src/connect/grants.ts',
    find: "  if (g.lane) { const ceiling = laneCeiling(g.lane); return silos.filter(s => ceiling.includes(s)); }\n  if (g.lanes?.length) { const ceiling = new Set(g.lanes.flatMap(laneCeiling)); return silos.filter(s => ceiling.has(s)); }\n  return silos;",
    replace: '  return silos;', tests: ['tests/lanes.test.ts'], title: 'the ceiling holds' },
  { id: 'C2', what: 'the key-to-address check for Share-tab keys', file: 'src/connect/mcp-http.ts',
    find: 'if (grant && !laneMatches(grant, lane)) { crossed = grant; grant = null; }', replace: 'if (grant && false) { crossed = grant; grant = null; }',
    tests: ['tests/lanes.test.ts'], title: 'works only at its own address' },
  { id: 'C3', what: 'both bindings of an OAuth key (its RFC 8707 resource and its connection\'s lane)', file: 'src/connect/mcp-http.ts',
    find: "grantForAccess(m[1], resource, opts.root) : null;", replace: "accessTokenInfo(m[1], opts.root)?.grantId ?? null : null;",
    also: [{ find: 'if (grant && !laneMatches(grant, lane)) { crossed = grant; grant = null; }', replace: 'if (grant && false) { crossed = grant; grant = null; }' }],
    tests: ['tests/lanes-oauth.test.ts'], title: 'key' },
  { id: 'C3a', what: 'only the RFC 8707 resource check (the lane check stays, and must still hold)', file: 'src/connect/mcp-http.ts',
    find: "grantForAccess(m[1], resource, opts.root) : null;", replace: "accessTokenInfo(m[1], opts.root)?.grantId ?? null : null;",
    tests: ['tests/lanes-oauth.test.ts'], title: 'key', expect: 'survives' },
  { id: 'C4', what: 'exact matching of a lane\'s address on the MCP server (the tidied path used instead)', file: 'src/connect/mcp-http.ts',
    find: "const named = laneOfTarget(req.url ?? '');", replace: 'const named = laneOfTarget(url.pathname);', tests: ['tests/lanes.test.ts'], title: 'only the exact address' },
  { id: 'C5', what: 'exact lane routes on the phone door (anything under /mcp/lane passed on)', file: 'src/phone/public-entry.ts',
    find: "const lane = p === '/mcp' ? null : laneOfTarget(raw) ?? undefined;", replace: "const lane = p === '/mcp' ? null : p.startsWith('/mcp/lane') ? (laneOfTarget(raw) ?? 'shopping') : undefined;",
    tests: ['tests/lanes-oauth.test.ts'], title: 'path tricks' },
  { id: 'C6', what: 'each lane\'s own protected-resource document in the 401 of a server', file: 'src/connect/mcp-http.ts',
    find: "const meta = `${base}${lane ? laneMetadataPath(lane) : '/.well-known/oauth-protected-resource'}`;", replace: 'const meta = `${base}/.well-known/oauth-protected-resource`;',
    tests: ['tests/lanes-oauth.test.ts'], title: 'remote mode' },
  { id: 'C6b', what: 'the phone door\'s 401 pointing at the lane\'s own document', file: 'src/phone/public-entry.ts',
    find: "const meta = lane ? laneMetadataPath(lane) : '/.well-known/oauth-protected-resource';", replace: "const meta = '/.well-known/oauth-protected-resource';",
    tests: ['tests/lanes-oauth.test.ts'], title: 'official MCP client signs one thread' },
  { id: 'C7', what: 'a lane\'s address approving that lane only, with only its own locked area', file: 'src/connect/oauth.ts',
    find: "  if (body.preset !== undefined && body.preset !== `lane:${lane}`) return { refused: `This address is the ${t.label} lane: it connects as that lane only.` };\n",
    replace: '', also: [{ find: "  if (asked.some(x => !(t.mayOpen as string[]).includes(x))) return { refused: `The ${t.label} lane never reads that area.` };\n", replace: '' }],
    tests: ['tests/lanes-oauth.test.ts'], title: 'what the approval may make' },
  { id: 'C8', what: 'soft lanes: a call without a lane gets only what every lane shares', file: 'src/connect/lanes.ts',
    find: '  if (!g.lanes?.length) return g;\n  const ids = lane', replace: '  if (!g.lanes?.length || !lane) return g;\n  const ids = lane', tests: ['tests/lanes.test.ts'], title: 'names no lane gets only' },
  { id: 'C9', what: 'soft lanes: the session latch', file: 'src/connect/lanes.ts',
    find: '    return this.lane === lane;', replace: '    return true;', tests: ['tests/lanes.test.ts'], title: 'session' },
  { id: 'C9b', what: 'soft lanes: a lane named only inside a session', file: 'src/connect/lanes.ts',
    find: '  if (!session) return { refused:', replace: '  if (false as boolean) return { refused:', tests: ['tests/lanes.test.ts'], title: 'only inside a session' },
  { id: 'C10', what: 'the agent and the lane on every access-log line', file: 'src/connect/mcp.ts',
    find: '  const lane = { ...(g.agent ? { agent: g.agent } : {}), ...(g.lane ? { lane: g.lane } : {}) };', replace: '  const lane = {};', tests: ['tests/lanes.test.ts'], title: 'revoking one lane' },
  { id: 'C11', what: 'stdio refusing a lane\'s key', file: 'src/connect/mcp-stdio.ts',
    find: 'const connection = (): Grant | null => { const g = authenticate(token, root); return g && laneMatches(g, null) ? g : null; };', replace: 'const connection = (): Grant | null => authenticate(token, root);',
    tests: ['tests/lanes.test.ts'], title: 'over stdio' },
  { id: 'C12', what: 'a refresh that names no address staying on the key\'s own lane', file: 'src/connect/oauth.ts',
    find: "f.resource || null, ctx.root), scope: 'shrugbit' };", replace: "f.resource || ctx.mcpResource, ctx.root), scope: 'shrugbit' };", tests: ['tests/lanes-oauth.test.ts'], title: 'refresh keeps the key' },
  { id: 'C13', what: 'a lane refused when made beyond its template', file: 'src/connect/grants.ts',
    find: "    if (beyond.length) throw new Error(`the ${laneLabel(input.lane)} lane never reads ${beyond.map(s => SILO_INFO[s].label).join(', ')}`);", replace: '    void beyond;',
    tests: ['tests/lanes.test.ts'], title: 'beyond its template' },
  { id: 'C14', what: 'recall naming deliveries by agent and lane', file: 'src/connect/recall.ts',
    find: 'app: g?.agent ?? g?.vendor ?? vendor,', replace: 'app: g?.vendor ?? vendor,', tests: ['tests/lanes-pages.test.ts'], title: 'who has read this' },
  { id: 'C15', what: 'the templates\' bucket rules (each lane would read every bucket of its areas)', file: 'src/connect/lanes.ts',
    find: 'silos: [...t.silos, ...opened], ...(t.buckets ? { buckets: [...t.buckets] } : {}),', replace: 'silos: [...t.silos, ...opened],', tests: ['tests/lanes.test.ts'], title: 'the matrix' },
  { id: 'C16', what: 'locked areas closed until the person opens them (the template opens them instead)', file: 'src/connect/lanes.ts',
    find: '  const opened = (o.open ?? []).filter(s => t.mayOpen.includes(s));\n  return {\n    vendor: laneVendor(name, id, o.vendorExtra),', replace: '  const opened = [...t.mayOpen];\n  return {\n    vendor: laneVendor(name, id, o.vendorExtra),',
    tests: ['tests/lanes.test.ts'], title: 'the matrix' },
  { id: 'C17', what: 'one call\'s lane kept apart from another\'s (a variable shared across a call, as a context-bleed bug would be)', file: 'src/connect/mcp.ts',
    find: '        const g = lane.grant;\n        const allowed = (toolList(g)', replace: '        bleed = lane.grant;\n        await new Promise(r => setTimeout(r, 1));\n        const g = bleed!;\n        const allowed = (toolList(g)',
    also: [{ find: 'const checkTargets = new WeakMap<object, unknown>();', replace: 'const checkTargets = new WeakMap<object, unknown>();\nlet bleed: Grant | null = null;' }],
    tests: ['tests/lanes.test.ts'], title: 'many agents at once' },
  { id: 'C18', what: 'the Lanes card on the Share page', file: 'src/ui/share.ts', find: '${lanesCard(v, uses)}', replace: '', tests: ['tests/lanes-pages.test.ts'], title: 'the Share page' },
  { id: 'C19', what: 'exact lane resources at sign-in (any address under /mcp/lane/, in any case, taken as a lane)', file: 'src/connect/lanes.ts',
    find: '  for (const id of LANE_IDS) if (r === laneResource(base, id)) return id;', replace: '  for (const id of LANE_IDS) if (r.toLowerCase().startsWith(`${base}/lane/`.toLowerCase())) return id;',
    tests: ['tests/lanes-oauth.test.ts'], title: 'not one of this vault' },
  { id: 'C20', what: 'per-lane private names (the relayed name made per site only, not per connection)', file: 'src/verify/holder.ts',
    find: 'const nameScope = (p: Pending) => (isRelayed(p) ? `relay\\u0000${p.grantId}\\u0000${p.request.rp.id}` : p.request.rp.id);',
    replace: 'const nameScope = (p: Pending) => (isRelayed(p) ? `relay\\u0000${p.request.rp.id}` : p.request.rp.id);',
    tests: ['tests/lanes-names.test.ts'], title: 'two hard lanes' },
  { id: 'C21', what: 'a hard lane refusing a call that names another lane (it would serve its own lane silently)', file: 'src/connect/lanes.ts',
    find: '    if (named === hard) return { grant: g };', replace: '    return { grant: g };', tests: ['tests/lanes.test.ts'], title: 'a lane named in a call at another lane' },
  { id: 'C22', what: 'the offer naming the agent and the lane', file: 'src/connect/mcp.ts',
    find: '    ...(g.agent ? { agent: g.agent } : {}), ...(g.lane ? { lane: g.lane } : {}), ...(g.lanes?.length ? { lanes: g.lanes } : {}),\n', replace: '',
    tests: ['tests/lanes.test.ts'], title: 'the offer says which agent and lane' },
  { id: 'C23', what: 'taking the last soft lane off revoking the connection (it would keep every lane\'s part)', file: 'src/connect/grants.ts',
    find: "  if (!rest.length) { revokeGrant(id, root, now); return 'revoked'; }\n", replace: '', tests: ['tests/lanes.test.ts'], title: 'taking one lane off' },
  { id: 'C24', what: 'soft lanes keeping no notebook', file: 'src/connect/lanes.ts',
    find: '    ...g, scope, allowSlice: false, allowProposals: proposals,', replace: '    ...g, scope, allowProposals: proposals,', tests: ['tests/lanes.test.ts'], title: 'keeps no notebook' },
  { id: 'C25', what: 'health only in the Health coach (the Shopping template may open Health)', file: 'src/connect/lanes.ts',
    find: "silos: ['shopping', 'style', 'interests'], mayOpen: [],", replace: "silos: ['shopping', 'style', 'interests'], mayOpen: ['health'],", tests: ['tests/lanes.test.ts'], title: 'locked areas: health only' },
  { id: 'C26', what: 'the Share page route refusing a locked area for a lane that is not for it', file: 'src/server.ts',
    find: "        if (beyond.length) throw new HttpError(400, `no lane chosen here reads ${beyond.map(s => SILO_INFO[s].label).join(', ')}`);\n", replace: '',
    tests: ['tests/lanes-pages.test.ts'], title: 'refuses everything else' },
];

function run(tests: string[], title?: string): { passed: number; failed: number; failures: string[] } {
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lanes-mut-')), 'r.json');
  spawnSync(vitest, ['run', '--reporter=json', `--outputFile=${out}`, ...tests, ...(title ? ['-t', title] : [])], { cwd: root, stdio: 'ignore', timeout: 900_000 });
  try {
    const j = JSON.parse(fs.readFileSync(out, 'utf8'));
    const failures = j.testResults.flatMap((t: { assertionResults: Array<{ status: string; fullName: string }>; status: string; message?: string }) => [
      ...t.assertionResults.filter(a => a.status === 'failed').map(a => a.fullName), ...(t.status === 'failed' && !t.assertionResults.length ? [`(file did not load) ${t.message ?? ''}`.slice(0, 160)] : []),
    ]);
    return { passed: j.numPassedTests, failed: j.numFailedTests + (j.numFailedTestSuites && !j.numFailedTests ? j.numFailedTestSuites : 0), failures };
  } catch { return { passed: 0, failed: -1, failures: ['no report: the test run did not finish'] }; }
}

const srcClean = () => spawnSync('git', ['status', '--porcelain', '--', 'src', 'deploy'], { cwd: root, encoding: 'utf8' }).stdout.trim() === '';
const args = process.argv.slice(2);
const only = new Set(args.filter(a => !a.startsWith('--')));
if (!srcClean()) { console.error('src/ has uncommitted changes: commit them first, so every file can be compared afterwards.'); process.exit(2); }
let bad = 0;
let ran = 0;
for (const m of M) {
  if (only.size && !only.has(m.id)) continue;
  const file = path.join(root, m.file);
  const before = sha(m.file);
  const original = fs.readFileSync(file);
  let text = original.toString('utf8');
  const edits = [{ find: m.find, replace: m.replace }, ...(m.also ?? [])];
  if (edits.some(e => text.split(e.find).length !== 2)) { console.log(`${m.id} NOT RUN: its text is not in ${m.file} exactly once (the code moved; update this script)`); bad++; continue; }
  for (const e of edits) text = text.replace(e.find, () => e.replace);
  fs.writeFileSync(file, text);
  let r: ReturnType<typeof run>;
  const t0 = Date.now();
  try { r = run(m.tests, m.title); } finally { fs.writeFileSync(file, original); }
  const restored = sha(m.file) === before;
  ran++;
  const caught = r.failed > 0;
  const ok = restored && (m.expect === 'survives' ? !caught && r.passed > 0 : caught);
  if (!ok) bad++;
  console.log(`${m.id} ${ok ? 'ok' : 'WRONG'}: ${m.what}. ${r.failed} failed, ${r.passed} passed (${((Date.now() - t0) / 1000).toFixed(0)} s); ${m.file} ${restored ? 'restored, SHA-256 identical' : 'NOT RESTORED'}${m.expect === 'survives' ? ' (expected to survive)' : ''}`);
  for (const f of r.failures.slice(0, 3)) console.log(`     failed: ${f.slice(0, 150)}`);
}
if (args.includes('--old')) {
  const changed = spawnSync('git', ['diff', '--name-only', 'a2dfdaa', 'HEAD', '--', 'src'], { cwd: root, encoding: 'utf8' }).stdout.split('\n').filter(Boolean);
  const saved = new Map(changed.map(f => [f, fs.readFileSync(path.join(root, f))]));
  const before = new Map(changed.map(f => [f, sha(f)]));
  let r: ReturnType<typeof run>;
  try {
    for (const f of changed) {
      const old = spawnSync('git', ['show', `a2dfdaa:${f}`], { cwd: root });
      if (old.status === 0) fs.writeFileSync(path.join(root, f), old.stdout); else fs.rmSync(path.join(root, f));
    }
    r = run(['tests/lanes.test.ts', 'tests/lanes-oauth.test.ts', 'tests/lanes-pages.test.ts', 'tests/lanes-names.test.ts']);
  } finally { for (const [f, data] of saved) fs.writeFileSync(path.join(root, f), data); }
  const restored = changed.every(f => sha(f) === before.get(f));
  if (!restored) bad++;
  console.log(`old code (a2dfdaa, ${changed.length} files put back): ${r.failed} failed, ${r.passed} passed; ${restored ? 'every file restored, SHA-256 identical' : 'NOT RESTORED'}`);
  for (const f of r.failures.slice(0, 12)) console.log(`     failed: ${f.slice(0, 150)}`);
}
if (!srcClean()) { console.error('src/ is not clean after the run: a mutation was left in place.'); process.exit(2); }
console.log(`${ran - bad} of ${ran} mutations as expected; src/ is clean.`);
process.exit(bad ? 1 : 0);
