// A time-limited area never goes into the standby copy (2026-11-26, audit of 348bcde). The copy held the sentences of an area the person
// had opened "until a date", and the server checked only when the whole connection ended: 2 and 22 days after the area's end, search and
// get_context still returned them. A standby server cannot be trusted to forget on a date (it has its own clock and may be offline from the
// Mac), so the fix is to leave every time-limited area out of the copy altogether: the server never holds it. The areas the connection
// holds without an end date are copied as before. Made-up data only; a fake clock and an in-memory wire stand in for time and SSH.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createGrant, setLeases, loadGrants, grantSilos, type Grant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SUBS, type Silo } from '../src/context/silo.js';
import { recordUser } from '../src/sentinel/state.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { addSlot, loadStandby, packKey, pushNow, standbyOn, startStandbySync, type StandbyWire } from '../src/standby/sync.js';
import { openPack, sealPack } from '../src/standby/seal.js';
import { StandbyCore } from '../src/standby/core.js';
import { buildPack } from '../src/standby/pack.js';
import { LOG_FILE } from '../src/standby/log.js';

const KDF = { t: 1, m: 8192, p: 1 }; // small for tests
const PASS = 'standby test passphrase four words';
const LEASED = 'The quarterly review with Ines is on Friday at the Quillfeather boathouse';
const LEASED_TOO = 'I plan to buy the Larkspur standing desk in spring';
const KEPT = 'I like replies that are short and plain';
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');

/** A vault with one sentence in "style" (held for good) and one each in "work" and "shopping" (held until tomorrow), and a standby copy of one connection. */
async function world(scope: { silos: Silo[]; buckets?: string[] }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lease-mac-'));
  const server = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lease-srv-'));
  dirs.push(root, server);
  const inDir = path.join(server, 'standby'), outDir = path.join(server, 'standby-log');
  // The Mac's access rules read the real clock for a lease, so the clock starts now; the server's moves by hand.
  let clock = Date.now();
  const now = () => new Date(clock);
  const wire: StandbyWire = {
    async upload(n, d) { fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(inDir, n))); },
    async rename(a, b) { fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
    async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
    async downloadLog(n) { try { return fs.readFileSync(path.join(outDir, n), 'utf8'); } catch { return null; } },
    async rotateLog(sfx) { for (const n of [LOG_FILE, 'standby-log.anchor']) if (fs.existsSync(path.join(outDir, n))) fs.renameSync(path.join(outDir, n), path.join(outDir, `broken-${sfx}-${n}`)); },
  };
  addItem({ kind: 'note', text: 'Vault for the leased standby test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'standby mac vault passphrase' });
  for (const text of [LEASED, LEASED_TOO, KEPT]) addItem({ kind: 'note', text: `${text}.`, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.unit === 'heading') continue;
    const silo: Silo = s.text.startsWith('The quarterly') ? 'work' : s.text.startsWith('I plan to buy') ? 'shopping' : 'style';
    recordUser(root, a.file.id, s.key, { silo, sub: SUBS[silo][0], release: true });
  }
  const G = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], ...scope }, root).grant;
  const until = new Date(clock + 86_400_000).toISOString();
  setLeases(G.id, () => [{ silo: 'work', until }, { silo: 'shopping', until }], root);
  const slot = addSlot(root, G.id, 'My AI app on my phone', now()).id;
  await standbyOn(root, PASS, 'made-up-host', wire, now(), KDF);
  const grant = (): Grant => loadGrants(root).find(g => g.id === G.id)!;
  return { root, wire, inDir, outDir, now, tick: (ms: number) => { clock += ms; }, slot, grant, until };
}
type World = Awaited<ReturnType<typeof world>>;

/** Everything the server would hand an app: get_context, an empty search, a search for each word, and every document fetched. */
function everyRead(w: World): string {
  const core = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
  expect(core.unlock(PASS, 8)).toMatchObject({ ok: true });
  const call = (name: string, args: Record<string, unknown> = {}) => core.handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, w.slot) as { result?: any; error?: unknown };
  const out: unknown[] = [call('get_context'), call('get_offer'), call('get_profile')];
  for (const query of ['', 'quarterly review boathouse', 'standing desk', 'short plain replies']) {
    const found = call('search', { query });
    out.push(found);
    for (const r of found.result?.structuredContent?.results ?? []) out.push(call('fetch', { id: r.id }));
  }
  return JSON.stringify(out);
}
const NEEDLES = ['Quillfeather', 'boathouse', 'Larkspur', 'standing desk'];

describe('a time-limited area is not in the standby copy', () => {
  for (const [name, scope] of [
    ['a connection that reads one area for good and two for a day', { silos: ['style'] as Silo[] }],
    ['a connection with bucket rules, whose lease would open two areas whole', { silos: ['style', 'work', 'shopping'] as Silo[], buckets: ['style/*'] }],
  ] as const) {
    it(`${name}: the copy never holds the leased lines, before or after the end date, and the lasting area is still served`, async () => {
      const w = await world({ silos: [...scope.silos], ...('buckets' in scope ? { buckets: [...scope.buckets] } : {}) });
      // The control that the lease is real on the Mac: both areas are in the connection's reach while the yes holds.
      expect(grantSilos(w.grant())).toEqual(expect.arrayContaining(['work', 'shopping']));
      const { pack } = buildPack(w.root, loadStandby(w.root).slots, [], { seq: 99, now: w.now() });
      const bytes = JSON.stringify(pack);
      for (const n of NEEDLES) expect(bytes, `in the copy: ${n}`).not.toContain(n);
      expect(bytes).toContain('replies that are short and plain');
      expect(JSON.stringify(pack.slots[0].offer)).not.toContain('leases');
      for (const days of [0, 2, 22]) {
        if (days) w.tick((days === 2 ? 2 : 20) * 86_400_000); // only the server's clock moves: the Mac pushed nothing more
        const read = everyRead(w);
        for (const n of NEEDLES) expect(read, `${days} days: ${n}`).not.toContain(n);
        expect(read, `${days} days: the lasting area`).toContain('replies that are short and plain');
      }
    }, 60_000);
  }
});

describe('the copy before the newest one (AUDF2-3)', () => {
  it('an older copy that holds timed lines, whole or half-sent, is gone from the server once a new copy lands, and nothing on disk opens to them', async () => {
    const w = await world({ silos: ['style'] });
    const key = packKey(w.root)!;
    const names = () => fs.readdirSync(w.inDir).filter(n => /\.sbp(\.part)?$/.test(n)).sort();
    // A copy as a Mac before the fix would have made it: the newest one, with a timed line put into it, whole and as a half-sent file.
    const [first] = names();
    const old = openPack(key, new Uint8Array(fs.readFileSync(path.join(w.inDir, first)))) as { seq: number; slots: Array<{ docs: Array<{ id: string; title: string; text: string; metadata: object; priority: number }> }> };
    old.slots[0].docs.push({ id: 'n-old', title: 'Old', text: `${LEASED}.`, metadata: {}, priority: 1 });
    fs.writeFileSync(path.join(w.inDir, first), sealPack(key, old));
    fs.writeFileSync(path.join(w.inDir, `${first}.part`), sealPack(key, old));
    // The control: the server would serve it now.
    expect(everyRead(w)).toContain('Quillfeather');
    await pushNow(w.root, w.wire, w.now(), { force: true });
    expect(names()).toHaveLength(1);
    expect(names()[0]).not.toBe(first);
    for (const n of names()) expect(JSON.stringify(openPack(key, new Uint8Array(fs.readFileSync(path.join(w.inDir, n)))))).not.toContain('Quillfeather');
    expect(everyRead(w)).not.toContain('Quillfeather');
    // The new copy removed or unreadable: there is nothing older left to fall back to.
    fs.rmSync(path.join(w.inDir, names()[0]));
    const later = new StandbyCore({ inDir: w.inDir, outDir: w.outDir, now: w.now });
    expect(later.unlock(PASS, 8)).toMatchObject({ ok: false });
  }, 60_000);
});

describe('an older copy whose removal fails is removed at the next tick, not only when the content next changes', () => {
  for (const [how, again] of [
    ['the next copy tick with nothing changed', async (w: World) => { await pushNow(w.root, w.wire, w.now()); }],
    ['the next half-minute tick', async (w: World) => { const sync = startStandbySync(w.root, () => w.wire, { now: w.now, every: 3_600_000, revokeEvery: 3_600_000 }); try { await sync.tickNow(); } finally { sync.stop(); } }],
  ] as const) {
    it(`${how}`, async () => {
      const w = await world({ silos: ['style'] });
      const names = () => fs.readdirSync(w.inDir).filter(n => /\.sbp(\.part)?$/.test(n)).sort();
      const [first] = names();
      const real = w.wire.remove.bind(w.wire);
      let refuse = true;
      w.wire.remove = async n => { if (refuse && n === first) throw new Error('the server did not answer'); await real(n); };
      await pushNow(w.root, w.wire, w.now(), { force: true });
      // The control: the removal failed, the older copy is still there, and the Mac wrote down that it is.
      expect(names()).toContain(first);
      expect(loadStandby(w.root).oldCopiesPending).toBe(true);
      refuse = false;
      await again(w);
      expect(names()).not.toContain(first);
      expect(names()).toHaveLength(1);
      expect(loadStandby(w.root).oldCopiesPending).toBe(false);
    }, 60_000);
  }
});

