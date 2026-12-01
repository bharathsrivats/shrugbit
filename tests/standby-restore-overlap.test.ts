// Two ways the server could be left with a newer or an older copy than the Mac thinks (AUDF3-4, audit round 3, 2026-11-26).
// 1. A restored vault kept the backup's fingerprint of the copy it had sent, so an unchanged body was not sent again and the server kept
//    the newer copy made after the backup. A normal restore brings neither the standby key nor the server's SSH key (a backup never holds
//    them), so it cannot send at all until the server is connected again: the restore now says so, and the first tick that can send does.
// 2. A removal of older copies that finished late cleared the mark a newer send had set for a removal that failed; and a send that was
//    overtaken wrote its own lower number and fingerprint over the newer one.
// Made-up data only; an in-memory wire stands in for SSH.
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

/** A backup of the vault, then a newer line sent to the server, then the backup restored into a new folder beside the vault in use. */
async function restored() {
  const w = await world();
  const blob = makeBackup(w.root, 'restore overlap backup passphrase', { withConnections: true, kdf: KDF }).blob;
  say(w.root, NEWER);
  await pushNow(w.root, w.wire, new Date(), { force: true });
  const key = packKey(w.root)!;
  expect(w.newest(key)).toContain('Brackenfold'); // the control: the server holds the newer copy
  const to = path.join(tmp('shrugbit-ro-restored-'), 'vault');
  const r = restoreBackup(blob, 'restore overlap backup passphrase', to, { encrypt: true, passphrase: MAC_PASS, current: w.root });
  return { w, to, key, r };
}

describe('after a restore (AUDF3-4)', () => {
  it('the restore says the copy on the server stays as it was last sent, because this restored Shrugbit holds no key to it', async () => {
    const { to, r } = await restored();
    expect(packKey(to)).toBeNull(); // the fact the sentence rests on: the standby key is never in a backup
    expect(r.strict.mayLoosen.join(' ')).toMatch(/Standby: .*the copy on your server stays as it was last sent/);
  }, 120_000);
  for (const [how, send] of [
    ['the next half-minute tick', async (to: string, wire: StandbyWire) => { const s = startStandbySync(to, () => wire, { every: 3_600_000, revokeEvery: 3_600_000 }); try { await s.tickNow(); expect(s.lastError()).toBeNull(); } finally { s.stop(); } }],
    ['the next copy tick, with content equal to the backup\'s', async (to: string, wire: StandbyWire) => { expect((await pushNow(to, wire)).sent).toBe(true); }],
  ] as const) {
    it(`once the restored vault can send again, ${how} replaces the newer copy`, async () => {
      const { w, to, key } = await restored();
      writeText(path.join(to, PACK_KEY_REL), Buffer.from(key).toString('base64')); // the person puts the key back
      await send(to, w.wire);
      expect(w.newest(key)).toContain('replies that are short and plain');
      expect(w.newest(key)).not.toContain('Brackenfold');
      expect(w.names()).toHaveLength(1);
    }, 120_000);
  }
});

/** A wire whose one chosen call waits until it is let go, after doing its work. */
function held(real: StandbyWire, op: 'remove' | 'rename') {
  let release!: () => void; let reached!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const waiting = new Promise<void>(r => { reached = r; });
  let used = false;
  const wire: StandbyWire = { ...real, [op]: async (a: string, b?: string) => {
    await (op === 'remove' ? real.remove(a) : real.rename(a, b!));
    if (!used && (op === 'remove' || (b ?? '').endsWith('.sbp'))) { used = true; reached(); await gate; }
  } };
  return { wire, release, waiting };
}

describe('two sends that overlap (AUDF3-4)', () => {
  it('a removal that finishes late does not clear the mark a newer send set for a removal that failed', async () => {
    const w = await world();
    const a = held(w.wire, 'remove');
    const first = pushNow(w.root, a.wire, new Date(), { force: true });
    await a.waiting; // the first send is in place and is removing the copy before it
    const stuck = w.names().filter(n => n.endsWith('.sbp')).sort((x, y) => w.seqOf(y) - w.seqOf(x))[0];
    await pushNow(w.root, { ...w.wire, async remove(n) { if (n === stuck) throw new Error('refused'); await w.wire.remove(n); } }, new Date(), { force: true });
    expect(loadStandby(w.root).oldCopiesPending).toBe(true); // the control: the second send marked the failure
    a.release();
    await first;
    expect(w.names()).toContain(stuck);
    expect(loadStandby(w.root).oldCopiesPending).toBe(true);
    const s = startStandbySync(w.root, () => w.wire, { every: 3_600_000, revokeEvery: 3_600_000 });
    try { await s.tickNow(); } finally { s.stop(); }
    expect(w.names()).not.toContain(stuck);
    expect(loadStandby(w.root).oldCopiesPending).toBe(false);
  }, 120_000);

  it('a send that is overtaken does not write its lower number and fingerprint over the newer one', async () => {
    const w = await world();
    const a = held(w.wire, 'rename');
    const noteId = say(w.root, 'The first send carries this line');
    const first = pushNow(w.root, a.wire, new Date(), { force: true });
    await a.waiting;
    const extra = say(w.root, NEWER);
    const second = await pushNow(w.root, w.wire, new Date(), { force: true });
    a.release();
    await first;
    expect(loadStandby(w.root).seq).toBe(second.seq);
    // The line is taken out again, so the content is what the overtaken send carried: it must still be sent.
    trashItem(extra, w.root);
    expect(noteId).toBeTruthy();
    expect((await pushNow(w.root, w.wire)).sent).toBe(true);
    expect(w.newest(packKey(w.root)!)).not.toContain('Brackenfold');
  }, 120_000);
});
