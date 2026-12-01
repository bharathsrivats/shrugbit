// Proof that the rewards tests bite (CONTRIBUTING.md, rule 5): for each property of rewards for a demand signal (2026-10-28), the
// smallest edit to the code that breaks it, the test that must then fail, and the file put back byte for byte (SHA-256).
//
// Usage:
//   ./node_modules/.bin/tsx scripts/prove-rewards.ts                  every mutation below
//   ./node_modules/.bin/tsx scripts/prove-rewards.ts M3 M7            some of them
//   ./node_modules/.bin/tsx scripts/prove-rewards.ts --whole [base]   put back the code from before rewards (default: the commit
//                                                                     before the first rewards commit) and run the tests on it
//
// Each test is first run on the unchanged code and must pass. A mutation is "caught" when its test then fails, "SURVIVED" when
// it still passes, "BUILD BROKEN" when the test did not run at all. Exits 1 unless every mutation is caught and src/ is clean.
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p: string) => path.join(root, p);
const sha = (p: string) => crypto.createHash('sha256').update(fs.readFileSync(rel(p))).digest('hex');

interface Edit { file: string; find: string; replace: string }
/** `title`: the start of the test's title in `test`. */
interface Mutation { id: string; what: string; edits: Edit[]; test: string; title: string }

const R = 'tests/rewards.test.ts';
const NM = 'tests/no-money.test.ts';
const MUTATIONS: Mutation[] = [
  { id: 'M1', what: 'no blinding: the number the signer sees is the code\'s own hash (blinding factor 1)', test: R, title: '8 people claim one reward',
    edits: [{ file: 'src/demand/blind.ts', find: "  for (;;) {\n    r = BigInt(`0x${randomBytes(byteLen(n)).toString('hex')}`) % n;\n    if (r > 1n) { try { modinv(r, n); break; } catch { /* not coprime: pick again */ } }\n  }", replace: '  r = 1n;' }] },
  { id: 'M2', what: 'the board lets a signal claim a second time', test: R, title: 'a signal claims once',
    edits: [{ file: 'src/demand/board.ts', find: "      throw new Error('this signal already claimed a reward (one per signal)');", replace: '      /* a second claim for the same signal goes through */' }] },
  { id: 'M3', what: 'the checkout forgets which codes it took', test: R, title: 'takes a code once',
    edits: [{ file: 'src/demo/store.ts', find: 'const spentNow = (serial: string) => !!spent[serial];', replace: 'const spentNow = (serial: string) => serial.length < 0 && !!spent[serial];' }] },
  { id: 'M4', what: 'the checkout takes any seller\'s code (no seller check, every seller\'s keys)', test: R, title: 'refuses another seller',
    edits: [
      { file: 'src/demand/checkout.ts', find: "  if (c.seller !== o.seller) return { ok: false, reason: 'seller',", replace: "  if (c.seller !== c.seller) return { ok: false, reason: 'seller'," },
      { file: 'src/demand/checkout.ts', find: 'const k = o.keys.find(x => x.tier === tier && x.seller === o.seller && tierId(x.seller, x) === tier);', replace: 'const k = o.keys.find(x => x.tier === tier && tierId(x.seller, x) === tier);' },
      { file: 'src/demo/store.ts', find: '`${boardUrl}/rewards/keys?seller=${encodeURIComponent(shop.name)}`', replace: '`${boardUrl}/rewards/keys`' },
    ] },
  { id: 'M5', what: 'the checkout does not check the signature', test: R, title: 'refuses a forged code',
    edits: [{ file: 'src/demand/checkout.ts', find: '  if (!verifyBlindSig(couponMessage(c), c.sig, k.key)) return', replace: '  if (false) return' }] },
  { id: 'M6', what: 'the checkout tries every key of the seller, so the key no longer fixes the value', test: R, title: 'refuses a code worth more',
    edits: [{ file: 'src/demand/checkout.ts', find: '  const tier = tierId(c.seller, c);\n  const k = o.keys.find(x => x.tier === tier && x.seller === o.seller && tierId(x.seller, x) === tier);', replace: "  const k = o.keys.find(x => x.seller === o.seller && verifyBlindSig(couponMessage(c), c.sig, x.key));\n  const tier = k ? k.tier : '';" }] },
  { id: 'M7', what: 'the checkout takes expired codes', test: R, title: 'refuses an expired code',
    edits: [{ file: 'src/demand/checkout.ts', find: '  if ((o.now ?? Date.now()) > Date.parse(c.expires)) return', replace: '  if (false) return' }] },
  { id: 'M8', what: 'the board does not tie the secret to a signal of its own (any person\'s signal will do)', test: R, title: 'a secret that is no signal on the board',
    edits: [{ file: 'src/demand/board.ts', find: 'const signal = this.s.signals.find(x => x.claimHash === claimHash && !x.simulated);', replace: "const signal = this.s.signals.find(x => !x.simulated && (x.claimHash === claimHash || x.cell.includes('|')));" }] },
  { id: 'M9', what: 'the board takes the fingerprint it holds as if it were the secret', test: R, title: 'a secret that is no signal on the board',
    edits: [{ file: 'src/demand/board.ts', find: '    const claimHash = sha256(secret);', replace: '    const claimHash = secret;' }] },
  { id: 'M10', what: 'the seller\'s cap on rewards is not kept', test: R, title: 'a seller\'s cap holds',
    edits: [{ file: 'src/demand/board.ts', find: '    if (r.claimed >= r.limit) throw new Error(`all ${r.limit} of these rewards are claimed`);\n', replace: '' }] },
  { id: 'M11', what: 'the board pays for any signal, whatever its label, city or week', test: R, title: 'a signal for something else',
    edits: [{ file: 'src/demand/board.ts', find: "    if (!rewardCovers(r, signal.cell)) throw new Error('that signal is not for anything this reward pays for');\n", replace: '' }] },
  { id: 'M12', what: 'a claim is sent without being written to the egress log', test: R, title: 'every claim, refused or not',
    edits: [{ file: 'src/demand/holder.ts', find: "    res = await logged(root, () => ({ board: p.board, what: 'reward claim',", replace: "    res = await ((_r: unknown, _e: unknown, send: () => Promise<{ signed: string }>) => send())(root, () => ({ board: p.board, what: 'reward claim'," }] },
  { id: 'M13', what: 'a code is handed out without being written to the egress log', test: R, title: 'every claim, refused or not',
    edits: [{ file: 'src/demand/holder.ts', find: "    logEgress(root, { board: c.board, what: 'reward code for checkout',", replace: "    void ({ board: c.board, what: 'reward code for checkout'," }] },
  { id: 'M14', what: 'automatic claiming ignores the person\'s switch', test: R, title: 'automatic claiming',
    edits: [{ file: 'src/demand/holder.ts', find: '    if (!(s0.autoClaim ?? AUTO_CLAIM_DEFAULT) || !boardContactAllowed(root)) return done();', replace: '    if (!boardContactAllowed(root)) return done();' }] },
  { id: 'M15', what: 'automatic claiming also claims for wishes the person switched off', test: R, title: 'automatic claiming',
    edits: [{ file: 'src/demand/holder.ts', find: '    const on = (s: Store) => (x: Signal) => s.wishes.some(w => w.id === x.wishId && w.share && active(w));', replace: '    const on = (s: Store) => (x: Signal) => s.wishes.some(w => w.id === x.wishId);' }] },
  { id: 'M16', what: 'a claim is not saved before it is sent, so a lost answer loses the reward', test: R, title: 'an answer lost on the way',
    edits: [{ file: 'src/demand/holder.ts', find: '  mutate(root, x => { (x.pendingClaims ??= []).push(p); });', replace: '  /* not saved before it is sent */' }] },
  { id: 'M17', what: 'the person\'s Shrugbit keeps a code without checking the seller\'s signature', test: R, title: 'a signature that does not check out',
    edits: [{ file: 'src/demand/holder.ts', find: '  const good = !!coupon.sig && verifyBlindSig(couponMessage(coupon), coupon.sig, p.key);', replace: '  const good = !!coupon.sig;' }] },
  { id: 'M18', what: 'a board\'s reward is taken whatever its shape', test: R, title: 'a board\'s reward that is not exactly',
    edits: [{ file: 'src/demand/holder.ts', find: '...(rewardShape(reward) ? { reward } : {})', replace: '...(reward ? { reward } : {})' }] },
  { id: 'M19', what: 'the Wishlist page loses its rewards card', test: R, title: 'through the real server',
    edits: [{ file: 'src/ui/wishlist.ts', find: '<div class="card" id="rewards-card">', replace: '<div class="card" id="rewards-gone" hidden>' }] },
  { id: 'M20', what: 'four signals a week per person instead of three', test: R, title: '3 signals a week per verified person',
    edits: [{ file: 'src/demand/protocol.ts', find: 'export const SLOTS = 3;', replace: 'export const SLOTS = 4;' }] },
  { id: 'M21', what: 'the checkout keeps its spent list in memory only, so a restart takes a code again', test: R, title: 'takes a code once',
    edits: [{ file: 'src/demo/store.ts', find: 'writeFileAtomic(path.join(opts.dir, `shop-${port}-spent.json`), JSON.stringify(spent));', replace: 'void 0;' }] },
  { id: 'M24', what: 'the line at the top of every page leaves out what went to the demand board', test: R, title: 'through the real server',
    edits: [{ file: 'src/server.ts', find: '      const demand = demandSentSince(r, start.getTime());', replace: '      const demand = { board: 0, codes: 0 };' }] },
  { id: 'M25', what: 'the person\'s Shrugbit claims with a weak key (1024 bits, or exponent 3)', test: R, title: 'a board\'s reward that is not exactly',
    edits: [{ file: 'src/demand/holder.ts', find: "/^[1-9a-f][0-9a-f]{511,1099}$/.test(x.key.n) && x.key.e === '10001'", replace: "/^[0-9a-f]{64,1100}$/.test(x.key.n) && /^[0-9a-f]{1,16}$/.test(x.key.e)" }] },
  { id: 'M26', what: 'automatic claiming contacts the board when no reward qualifies', test: R, title: 'automatic claiming',
    edits: [{ file: 'src/demand/holder.ts', find: '    if (!pending && !open0.some(sig => rewardsFor(s0, sig, list).length)) return done();\n', replace: '' }] },
  { id: 'M27', what: 'the shop asks the board for its keys at every checkout', test: R, title: 'asks the board for its keys apart from checkouts',
    edits: [{ file: 'src/demo/store.ts', find: '(!fresh && keys ? keys : fetchKeys())', replace: '(fresh || !fresh ? fetchKeys() : keys!)' }] },
  { id: 'M28', what: 'the page draws the switch off whatever is saved', test: R, title: 'through the real server',
    edits: [{ file: 'src/ui/wishlist.ts', find: "${opts.autoClaim ? ' checked' : ''}", replace: "${opts.autoClaim ? '' : ''}" }] },
  { id: 'M22', what: 'a kept code also records an amount paid (money on disk)', test: NM, title: 'after a market match and a wish',
    edits: [{ file: 'src/demand/holder.ts', find: '  const kept: StoredReward = { ...coupon, board: p.board,', replace: '  const kept: StoredReward = { ...coupon, paidCents: 0, board: p.board,' }] },
  { id: 'M23', what: 'what the Wishlist page fetches for rewards names an amount paid', test: NM, title: 'what the pages fetch after loading',
    edits: [{ file: 'src/demand/holder.ts', find: '  const rewards = (s.rewards ?? []).map(c => ({ serial: c.serial, seller: c.seller,', replace: '  const rewards = (s.rewards ?? []).map(c => ({ serial: c.serial, paid: 0, seller: c.seller,' }] },
];

interface Report { testResults: Array<{ name: string; message?: string; assertionResults: Array<{ title: string; status: string }> }> }
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Run one test file, or one test in it by the start of its title; the statuses of the matching tests. */
function runTest(file: string, title?: string): { statuses: string[]; note: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-prove-rewards-'));
  const out = path.join(dir, 'report.json');
  const args = ['run', file, '--reporter=json', `--outputFile=${out}`];
  if (title) args.push('-t', escapeRe(title));
  spawnSync(rel('node_modules/.bin/vitest'), args, { cwd: root, stdio: ['ignore', 'ignore', 'ignore'], timeout: 600_000 });
  if (!fs.existsSync(out)) return { statuses: [], note: 'the test run produced no report' };
  const report = JSON.parse(fs.readFileSync(out, 'utf8')) as Report;
  fs.rmSync(dir, { recursive: true, force: true });
  const f = report.testResults.find(x => path.resolve(x.name) === rel(file));
  if (!f) return { statuses: [], note: 'the test file did not run' };
  const statuses = f.assertionResults.filter(a => !title || a.title.startsWith(title)).map(a => a.status);
  return { statuses, note: statuses.length ? '' : String(f.message ?? 'no test ran').split('\n')[0] };
}

const clean = (dirs: string[]) => { const r = spawnSync('git', ['status', '--porcelain', '--', ...dirs], { cwd: root, encoding: 'utf8' }); return r.status === 0 && r.stdout.trim() === ''; };

/** Files being changed right now, so an interrupted run still puts them back. */
let inFlight = new Map<string, Buffer | null>();
const putBack = () => { for (const [f, b] of inFlight) { if (b === null) fs.rmSync(rel(f), { force: true }); else fs.writeFileSync(rel(f), b); } inFlight = new Map(); };
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(sig, () => { putBack(); process.exit(130); });

function prove(only: string[]): number {
  if (!clean(['src', 'tests'])) { console.error('src/ or tests/ has uncommitted changes: a mutation run needs both clean, so every file can be compared afterwards.'); return 2; }
  const baseline = new Map<string, boolean>();
  let caught = 0;
  const list = MUTATIONS.filter(m => !only.length || only.includes(m.id));
  for (const m of list) {
    const key = `${m.test}\u0000${m.title}`;
    if (!baseline.has(key)) { const b = runTest(m.test, m.title); baseline.set(key, b.statuses.length > 0 && b.statuses.every(s => s === 'passed')); }
    if (!baseline.get(key)) { console.log(`${m.id}: NOT RUN, "${m.title}..." does not pass on the unchanged code`); continue; }
    const files = [...new Set(m.edits.map(e => e.file))];
    const before = new Map(files.map(f => [f, sha(f)]));
    const texts = new Map(files.map(f => [f, fs.readFileSync(rel(f), 'utf8')]));
    let problem = '';
    for (const e of m.edits) {
      const t = texts.get(e.file)!;
      const at = t.indexOf(e.find);
      if (at < 0 || t.indexOf(e.find, at + 1) >= 0) { problem = `the text to change occurs ${at < 0 ? 'nowhere' : 'more than once'} in ${e.file}: ${JSON.stringify(e.find.slice(0, 70))}`; break; }
      texts.set(e.file, t.slice(0, at) + e.replace + t.slice(at + e.find.length));
    }
    if (problem) { console.log(`${m.id}: NOT RUN, ${problem}`); continue; }
    const t0 = Date.now();
    let res: ReturnType<typeof runTest>;
    try {
      for (const f of files) { inFlight.set(f, fs.readFileSync(rel(f))); fs.writeFileSync(rel(f), texts.get(f)!); }
      res = runTest(m.test, m.title);
    } finally { putBack(); }
    const restored = files.every(f => sha(f) === before.get(f));
    const verdict = !restored ? 'NOT RESTORED' : res.statuses.includes('failed') ? 'caught' : res.statuses.length ? 'SURVIVED' : `BUILD BROKEN (${res.note})`;
    if (verdict === 'caught') caught++;
    console.log(`${m.id}: ${verdict} | ${m.what} | ${files.join(', ')} | ${m.test} "${m.title}..." | ${((Date.now() - t0) / 1000).toFixed(1)} s | SHA-256 ${files.map(f => before.get(f)!.slice(0, 12)).join(', ')} ${restored ? 'restored' : 'DIFFERENT'}`);
  }
  if (!clean(['src', 'tests'])) { console.error('src/ or tests/ is not clean after the run: a mutation was left in place.'); return 2; }
  console.log(`${caught} of ${list.length} mutations caught by their tests; src/ and tests/ are clean.`);
  return caught === list.length ? 0 : 1;
}

/** The code from before rewards, put back whole: every test in the rewards file, and the no-money test, must fail on it. */
function whole(baseArg?: string): number {
  if (!clean(['src', 'tests'])) { console.error('src/ or tests/ has uncommitted changes.'); return 2; }
  const first = spawnSync('git', ['log', '--reverse', '--format=%H', '--grep=^Rewards for a demand signal', 'HEAD'], { cwd: root, encoding: 'utf8' }).stdout.trim().split('\n')[0];
  const base = spawnSync('git', ['rev-parse', baseArg ?? (first ? `${first}^` : 'HEAD')], { cwd: root, encoding: 'utf8' }).stdout.trim();
  if (!base) { console.error('no base: name the commit before rewards'); return 2; }
  const changed = spawnSync('git', ['diff', '--name-only', base, 'HEAD', '--', 'src'], { cwd: root, encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean);
  const before = new Map(changed.map(f => [f, sha(f)]));
  let out: Array<[string, ReturnType<typeof runTest>]> = [];
  try {
    for (const f of changed) {
      inFlight.set(f, fs.readFileSync(rel(f)));
      const old = spawnSync('git', ['show', `${base}:${f}`], { cwd: root, encoding: 'buffer' });
      if (old.status === 0) fs.writeFileSync(rel(f), old.stdout); else fs.rmSync(rel(f)); // a file rewards added: gone
    }
    out = [[R, runTest(R)], [NM, runTest(NM)]];
  } finally { putBack(); }
  const restored = changed.every(f => sha(f) === before.get(f));
  console.log(`Old code from ${base.slice(0, 12)} put back in ${changed.length} files: ${changed.join(', ')}`);
  for (const [file, r] of out) {
    const failed = r.statuses.filter(s => s === 'failed').length;
    console.log(`  ${file}: ${r.statuses.length ? `${failed} of ${r.statuses.length} tests failed` : `did not run on the old code (${r.note})`}`);
  }
  console.log(`Every file restored, SHA-256 equal: ${restored ? 'yes' : 'NO'}`);
  const rewardsFailed = out[0][1].statuses.length === 0 || out[0][1].statuses.every(s => s === 'failed');
  const noMoneyFailed = out[1][1].statuses.includes('failed');
  return restored && rewardsFailed && noMoneyFailed && clean(['src', 'tests']) ? 0 : 1;
}

const args = process.argv.slice(2);
process.exitCode = args[0] === '--whole' ? whole(args[1]) : prove(args);
