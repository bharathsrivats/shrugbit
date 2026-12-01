// Two sends that start together (the referee's probe against e4eb1d5, 2026-11-26): both read the server's list before either copy was
// up, took the same number, and the later one's copy was renamed over the earlier one's while the earlier one wrote its fingerprint
// last. The Mac then believed the server held one content while it held the other, and a line the person removed stayed there. Made-up
// data only; an in-memory wire stands in for SSH, and the order of the two sends is forced.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem, trashItem } from '../src/context/vault.js';
import { encryptVault, writeText } from '../src/secure/vault-fs.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SUBS } from '../src/context/silo.js';
import { recordUser } from '../src/sentinel/state.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { addSlot, loadStandby, packKey, PACK_KEY_REL, pushNow, standbyOn, startStandbySync, type StandbyWire } from '../src/standby/sync.js';
import { openPack } from '../src/standby/seal.js';
import { makeBackup, restoreBackup } from '../src/vault/backup.js';

const KDF = { t: 1, m: 8192, p: 1 };
const PASS = 'standby restore test passphrase';
const MAC_PASS = 'restore overlap mac vault passphrase';
const OLD = 'I like replies that are short and plain';
const NEWER = 'I keep the Brackenfold spare key under the blue pot';
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

function say(root: string, text: string): string {
  const f = addItem({ kind: 'note', text: `${text}.`, share: 'personal' }, root);
  for (const a of analyzeVault(root)) if (a.file.id === f.id) for (const s of a.spans) if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0], release: true });
  return f.id;
}

async function world() {
  const root = path.join(tmp('shrugbit-ro-mac-'), 'vault');
  const server = tmp('shrugbit-ro-srv-');
  const inDir = path.join(server, 'standby');
  const wire: StandbyWire = {
    async upload(n, d) { fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(inDir, n))); },
    async rename(a, b) { fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
    async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
    async downloadLog() { return null; },
    async rotateLog() { /* not used */ },
  };
  addItem({ kind: 'note', text: 'Vault for the restore and overlap test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: MAC_PASS });
  say(root, OLD);
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: ['style'] }, root).grant;
  addSlot(root, g.id, 'My AI app on my phone');
  await standbyOn(root, PASS, 'made-up-host', wire, new Date(), KDF);
  const names = () => fs.readdirSync(inDir).filter(n => /\.sbp(\.part)?$/.test(n)).sort();
  const seqOf = (n: string) => Number(/-(\d+)\.sbp/.exec(n)![1]);
  const newest = (key: Uint8Array) => { const n = names().filter(x => x.endsWith('.sbp')).sort((a, b) => seqOf(b) - seqOf(a))[0]; return JSON.stringify(openPack(key, new Uint8Array(fs.readFileSync(path.join(inDir, n))))); };
  return { root, inDir, wire, names, seqOf, newest };
}


const gate = () => { let open!: () => void; const p = new Promise<void>(r => { open = r; }); return { p, open }; };
describe('two sends that start together', () => {
  it('the fingerprint the Mac keeps matches the copy the server holds', async () => {
    const w = await world();
    const aListed = gate(), aGo = gate(), aRenamed = gate(), aGo2 = gate();
    let aFirstList = true;
    const aWire: StandbyWire = { ...w.wire,
      async upload(n, d) { if (aFirstList && /\.sbp\.part$/.test(n)) { aFirstList = false; aListed.open(); await aGo.p; } await w.wire.upload(n, d); },
      async rename(a, b) { await w.wire.rename(a, b); if (b.endsWith('.sbp')) { aRenamed.open(); await aGo2.p; } },
    };
    const bWire: StandbyWire = { ...w.wire,
      async upload(n, d) { if (/\.sbp\.part$/.test(n)) await aRenamed.p; await w.wire.upload(n, d); },
    };
    const first = pushNow(w.root, aWire, new Date(), { force: true });
    await aListed.p;                       // A has read the list and built its copy and sent the ended list; it is about to upload its copy
    const extra = say(w.root, NEWER);      // the vault changes
    const second = pushNow(w.root, bWire, new Date(), { force: true }); // B reads the same list
    await new Promise(r => setTimeout(r, 300));
    aGo.open();                            // A builds, uploads and renames, then waits
    const b = await second;                // B renames over A and writes its state
    aGo2.open();
    const a = await first;                 // A writes its state last
    const st = loadStandby(w.root);
    const onServer = w.newest(packKey(w.root)!);
    // Shape only, no content: which send each side reflects.
    expect(a.seq).not.toBe(b.seq); // never the same number
    expect(st.seq).toBe(Math.max(a.seq, b.seq));
    expect(onServer).toContain('Brackenfold'); // the newer copy is the one served while the line is there
    trashItem(extra, w.root);              // the person takes the line out again
    const r = await pushNow(w.root, w.wire);
    const after = w.newest(packKey(w.root)!);
    expect(r.sent).toBe(true);
    expect(after).not.toContain('Brackenfold');
  }, 120_000);
});

describe('a number already on the server is never written over', () => {
  it('another computer\'s copy under the same name stays; this send says so and the next takes a higher number', async () => {
    const w = await world();
    const before = w.names();
    let planted = '';
    const racing: StandbyWire = { ...w.wire, async upload(n, d) { if (/\.sbp\.part$/.test(n) && !planted) { planted = n.replace(/\.part$/, ''); fs.writeFileSync(path.join(w.inDir, planted), 'the other computer'); } await w.wire.upload(n, d); } };
    await expect(pushNow(w.root, racing, new Date(), { force: true })).rejects.toThrow(/already on the server/);
    expect(fs.readFileSync(path.join(w.inDir, planted), 'utf8')).toBe('the other computer');
    expect(loadStandby(w.root).copyPending).toBe(true);
    const next = await pushNow(w.root, w.wire, new Date(), { force: true });
    expect(w.seqOf(w.names().filter(n => n.endsWith('.sbp')).sort((x, y) => w.seqOf(y) - w.seqOf(x))[0])).toBe(next.seq);
    expect(next.seq).toBeGreaterThan(w.seqOf(planted));
    expect(before.length).toBeGreaterThan(0);
  }, 120_000);

  it('a copy changed on the server right after it landed is not believed: it stays owed and is sent again', async () => {
    const w = await world();
    const swapped: StandbyWire = { ...w.wire, async rename(a, b) { await w.wire.rename(a, b); if (b.endsWith('.sbp')) fs.writeFileSync(path.join(w.inDir, b), 'not what was sent'); } };
    await expect(pushNow(w.root, swapped, new Date(), { force: true })).rejects.toThrow(/not the copy just sent/);
    expect(loadStandby(w.root)).toMatchObject({ copyPending: true, lastPackSha: null });
    expect((await pushNow(w.root, w.wire)).sent).toBe(true);
    expect(loadStandby(w.root).copyPending).toBe(false);
  }, 120_000);
});
