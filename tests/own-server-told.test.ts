// R4-TOLD-1 (army round 4, 2026-11-21): every page said "Nothing has left this device today." (and the Ledger "Nothing has left
// this computer yet.") right after a standby push had sent a sealed copy of what an app may read, and its sealed key, to the
// person's own server. Each send to the person's own server now writes a chained entry in the log of what left (the kind, how many
// items, which server, the size; never content), and the line at the top of every page and the Ledger count it and name it.
// Graded on what the person reads: the real pushes (standbyOn, pushNow, pushRevoked) through an in-memory wire, then the real pages.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS, SUBS } from '../src/context/silo.js';
import { recordUser, sentinelPaths } from '../src/sentinel/state.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { readChain } from '../src/sentinel/chain.js';
import { addSlot, loadStandby, pushNow, pushRevoked, removeSlot, saveStandby, standbyOn, type StandbyWire } from '../src/standby/sync.js';
import { createUiServer } from '../src/server.js';
import { ownServerWords } from '../src/sentinel/own-server.js';

const KDF = { t: 1, m: 8192, p: 1 };
const PASS = 'own server told test passphrase';
const FACT = 'My dentist is Dr Quillfeather on Larch Street';
const sha = (b: Uint8Array | string) => createHash('sha256').update(b).digest('hex');
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

function world() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-told-mac-'));
  const srv = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-told-srv-'));
  dirs.push(root, srv);
  const sent: string[] = [];
  const wire: StandbyWire = {
    async upload(n, d) { sent.push(n); fs.writeFileSync(path.join(srv, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(srv, n))); },
    async rename(a, b) { fs.renameSync(path.join(srv, a), path.join(srv, b)); },
    async remove(n) { fs.rmSync(path.join(srv, n), { force: true }); },
    async list() { return fs.readdirSync(srv); },
    async downloadLog() { return null; },
    async rotateLog() { /* not used */ },
  };
  addItem({ kind: 'note', text: `${FACT}.\n\nThe gym is open until ten.`, share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
  const G = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal', 'public'], silos: [...SILOS], allowAnswers: true, allowSlice: true }, root).grant;
  const slotId = addSlot(root, G.id, 'My AI app on my phone').id;
  return { root, srv, wire, sent, slotId };
}
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
async function pages(root: string) {
  const port = await freePort();
  const ui = createUiServer({ port, mcpPort: await freePort(), root });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  const get = async (p: string) => (await fetch(`http://127.0.0.1:${port}${p}`, { headers: { Accept: 'text/html' } })).text();
  const status = async (p = '/me') => { const m = /<div class="status">([\s\S]*?)<\/div>/.exec(await get(p)); return m ? m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() : ''; };
  return { get, status, close: () => ui.close() };
}
const ownEntries = (root: string) => readChain<Record<string, unknown>>(sentinelPaths(root).egress).entries.filter(e => e.type === 'own-server');

describe('a send to the person\'s own server is written down and told (R4-TOLD-1)', () => {
  it('turning standby on writes a chained entry for the sealed key and one for the copy: kind, items, server, size; never content', async () => {
    const w = world();
    await standbyOn(w.root, PASS, 'shrugbit-vault-told', w.wire, new Date(), KDF);
    expect(w.sent.some(n => n.endsWith('.sbp.part'))).toBe(true); // the control: a copy did go
    const chain = readChain(sentinelPaths(w.root).egress);
    expect(chain.ok).toBe(true);
    const own = ownEntries(w.root);
    expect(own.map(e => e.data.kind)).toEqual(['standby-key', 'standby-copy']);
    expect(own.every(e => e.data.server === 'shrugbit-vault-told')).toBe(true);
    const copy = own[1].data;
    expect(copy.apps).toBe(1);
    expect(Number(copy.items)).toBeGreaterThan(0);
    expect(Number(copy.bytes)).toBe(fs.statSync(path.join(w.srv, fs.readdirSync(w.srv).find(n => n.endsWith('.sbp'))!)).size);
    expect(Object.keys(copy).sort()).toEqual(['apps', 'bytes', 'items', 'kind', 'server']);
    expect(JSON.stringify(own)).not.toMatch(/Quillfeather|dentist|gym|Example App|My AI app/);
  });

  it('every page and the Ledger stop saying "nothing has left" and name it: "1 sealed copy and 1 sealed standby key sent to your own server"', async () => {
    const w = world();
    const before = await pages(w.root);
    try {
      expect(await before.status()).toContain('Nothing has left this device today.'); // the control: true before any push
      expect(await before.get('/ledger')).toContain('Nothing has left this computer yet.');
      await standbyOn(w.root, PASS, 'shrugbit-vault-told', w.wire, new Date(), KDF);
      for (const p of ['/me', '/ledger', '/connect']) {
        const line = await before.status(p);
        expect(line, p).not.toContain('Nothing has left');
        expect(line, p).toContain('Today: 1 sealed copy and 1 sealed standby key sent to your own server');
      }
      const ledger = await before.get('/ledger');
      expect(ledger).not.toContain('Nothing has left this computer yet.');
      expect(ledger).toContain('Your own server (shrugbit-vault-told)</b> got a sealed copy of what 1 standby app may read');
      expect(ledger).toContain('the key that opens the standby copies, sealed');
    } finally { before.close(); }
  });

  it('a later copy counts again; an unchanged one sends nothing and counts nothing', async () => {
    const w = world();
    await standbyOn(w.root, PASS, 'shrugbit-vault-told', w.wire, new Date(), KDF);
    expect((await pushNow(w.root, w.wire, new Date())).sent).toBe(false);
    expect(ownEntries(w.root)).toHaveLength(2);
    addItem({ kind: 'note', text: 'The bakery opens at seven.', share: 'personal' }, w.root);
    for (const a of analyzeVault(w.root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(w.root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
    expect((await pushNow(w.root, w.wire, new Date())).sent).toBe(true);
    expect(ownEntries(w.root).map(e => e.data.kind)).toEqual(['standby-key', 'standby-copy', 'standby-copy']);
  });

  it('the list of ended connections sent alone is written down too (numbers of connections only)', async () => {
    const w = world();
    await standbyOn(w.root, PASS, 'shrugbit-vault-told', w.wire, new Date(), KDF);
    expect(removeSlot(w.root, w.slotId)).toBe(true);
    await pushRevoked(w.root, w.wire, new Date());
    const last = ownEntries(w.root).at(-1)!.data;
    expect(last).toMatchObject({ kind: 'standby-list', items: 1, server: 'shrugbit-vault-told' });
    const p = await pages(w.root);
    try { expect(await p.status()).toContain('1 sealed copy, 1 sealed standby key and 1 list of ended connections sent to your own server'); } finally { p.close(); }
  });

  it('a copy whose record cannot be written is not counted as sent: the next push sends it again and writes it then', async () => {
    const w = world();
    await standbyOn(w.root, PASS, 'shrugbit-vault-told', w.wire, new Date(), KDF);
    addItem({ kind: 'note', text: 'The bakery opens at seven.', share: 'personal' }, w.root);
    for (const a of analyzeVault(w.root)) for (const s of a.spans) if (s.unit !== 'heading') recordUser(w.root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
    const lock = `${sentinelPaths(w.root).egress}.lock`;
    fs.rmSync(sentinelPaths(w.root).egress, { force: true }); fs.rmSync(`${sentinelPaths(w.root).egress.replace(/\.jsonl$/, '')}.anchor`, { force: true });
    fs.mkdirSync(sentinelPaths(w.root).egress); // a log that cannot be written
    await expect(pushNow(w.root, w.wire, new Date())).rejects.toThrow();
    expect(loadStandby(w.root).copyPending).toBe(true);
    fs.rmSync(sentinelPaths(w.root).egress, { recursive: true, force: true });
    void lock;
    expect((await pushNow(w.root, w.wire, new Date())).sent).toBe(true);
    expect(ownEntries(w.root).map(e => e.data.kind)).toEqual(['standby-copy']);
    expect(loadStandby(w.root).copyPending).toBe(false);
    void saveStandby;
  });

  it('the words: one kind, several kinds, several servers, nothing', () => {
    expect(ownServerWords([])).toBe('');
    expect(ownServerWords([{ kind: 'standby-copy', items: 3, server: 'a', bytes: 1 }])).toBe('1 sealed copy sent to your own server');
    expect(ownServerWords([{ kind: 'standby-copy', items: 3, server: 'a', bytes: 1 }, { kind: 'standby-copy', items: 3, server: 'a', bytes: 1 }, { kind: 'backup', items: 1, server: 'b', bytes: 9 }])).toBe('2 sealed copies and 1 sealed backup sent to your own servers');
  });
});
