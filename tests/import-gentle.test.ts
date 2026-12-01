// An import is saved without holding everything else up, and without checking every taken name again for each note. Saved
// in one go, each note flushed to the drive on its own (8.5 ms), 1,000 notes held Shrugbit up for about 10 s; and chats that
// share a title ("New chat", common in exports) each checked "New chat", "New chat-2", ... from the start: 501,500 file
// checks at 1,000 notes (measured 2026-10-03). Every note must still be on the drive before the import is reported saved.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { listContext } from '../src/context/vault.js';
import { encryptVault, forgetRoot, registerRoot } from '../src/secure/vault-fs.js';

const NOTES = 300;
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-import-gentle-'));
let server: http.Server;
let origin = '';
beforeAll(async () => {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };

describe('saving an import', () => {
  it('lets other work run, checks each name once, and flushes every note before it says saved', async () => {
    const files = Array.from({ length: NOTES }, (_, i) => ({ name: `chats/c${i}/New chat.md`, b64: Buffer.from(`# New chat\n\nAsked about bread, step ${i}. The crust came out better.`).toString('base64') }));
    const pv = await post('/api/import/preview', { files });
    expect(pv.status).toBe(200);

    // What the commit does, counted: names checked, files written between two turns of the event loop, notes flushed.
    let checks = 0;
    let since = 0;
    let most = 0;
    let flushed = 0;
    const real = { existsSync: fs.existsSync, renameSync: fs.renameSync, fsyncSync: fs.fsyncSync, open: fs.promises.open };
    fs.existsSync = ((p: fs.PathLike) => { checks++; return real.existsSync(p); }) as typeof fs.existsSync;
    fs.renameSync = ((a: fs.PathLike, b: fs.PathLike) => { since++; return real.renameSync(a, b); }) as typeof fs.renameSync;
    fs.fsyncSync = ((fd: number) => { flushed++; return real.fsyncSync(fd); }) as typeof fs.fsyncSync;
    fs.promises.open = (async (...a: Parameters<typeof fs.promises.open>) => {
      const h = await real.open(...a);
      const sync = h.sync.bind(h);
      h.sync = async () => { flushed++; return sync(); };
      return h;
    }) as typeof fs.promises.open;
    const tick = setInterval(() => { most = Math.max(most, since); since = 0; }, 1);
    let r: { status: number; json: any };
    try { r = await post('/api/import/commit', { token: pv.json.token }); } finally {
      clearInterval(tick);
      Object.assign(fs, { existsSync: real.existsSync, renameSync: real.renameSync, fsyncSync: real.fsyncSync });
      fs.promises.open = real.open;
    }
    most = Math.max(most, since);
    expect(r.status).toBe(200);
    expect(r.json.added).toBe(NOTES);
    expect(listContext(root).filter(f => f.title === 'New chat').length).toBe(NOTES);
    // Before: 300 notes written in one go, and 45,150 name checks (each "New chat-n" from 2 again).
    expect(most).toBeGreaterThan(0);
    expect(most).toBeLessThanOrEqual(20);
    expect(checks).toBeLessThan(NOTES * 6);
    // Every note on the drive before "saved".
    expect(flushed).toBeGreaterThanOrEqual(NOTES);
  }, 120_000);
});

// The same save on an encrypted vault (2026-10-27, scripts/stress/import-encrypted.ts): the flush opened each note by its
// real name, which an encrypted vault never writes (its notes have opaque names), so the person was told the import failed
// ("ENOENT ... context/note-b.md") after the notes were saved, and trying again imported copies.
describe('saving an import into an encrypted vault', () => {
  const encRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-import-gentle-enc-'));
  let encServer: http.Server;
  let encOrigin = '';
  beforeAll(async () => {
    registerRoot(encRoot);
    encryptVault(encRoot, { keychain: false, passphrase: 'correct horse battery staple', snapshot: () => null });
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    encOrigin = `http://127.0.0.1:${port}`;
    encServer = createUiServer({ port, mcpPort: port + 1, root: encRoot });
    await new Promise<void>(r => encServer.listen(port, '127.0.0.1', () => r()));
  });
  afterAll(() => { encServer.close(); forgetRoot(encRoot); fs.rmSync(encRoot, { recursive: true, force: true }); });
  const encPost = async (p: string, body: unknown) => { const r = await fetch(`${encOrigin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: encOrigin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };

  it('saves without an error, every note once, flushed; a retry of the same preview adds nothing', async () => {
    const files = [
      { name: 'notes/a.md', b64: Buffer.from('# A\n\nI like short answers.\n').toString('base64') },
      { name: 'notes/b.md', b64: Buffer.from('# B\n\nOur team ships on Thursdays.\n').toString('base64') },
      { name: 'notes/c.md', b64: Buffer.from('# C\n\nThe crust came out better with steam.\n').toString('base64') },
    ];
    const pv = await encPost('/api/import/preview', { files });
    expect(pv.status).toBe(200);
    let flushed = 0;
    const realOpen = fs.promises.open;
    fs.promises.open = (async (...a: Parameters<typeof fs.promises.open>) => {
      const h = await realOpen(...a);
      const sync = h.sync.bind(h);
      h.sync = async () => { flushed++; return sync(); };
      return h;
    }) as typeof fs.promises.open;
    let r: { status: number; json: any };
    try { r = await encPost('/api/import/commit', { token: pv.json.token, share: 'personal' }); } finally { fs.promises.open = realOpen; }
    // Before: 400, "ENOENT ... context/b.md", with the notes already saved.
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.added).toBe(3);
    expect(flushed).toBeGreaterThanOrEqual(3);
    const titles = () => listContext(encRoot).map(f => f.title).sort();
    expect(titles()).toEqual(['a', 'b', 'c']);
    // Nothing on the disk under a note's real name, and the notes read back whole.
    expect(fs.readdirSync(path.join(encRoot, 'context')).filter(n => /^[abc]\.md$/.test(n))).toEqual([]);
    expect(listContext(encRoot).find(f => f.title === 'b')?.body).toContain('Thursdays');
    // The same preview again: the token was spent, so nothing is added twice.
    const again = await encPost('/api/import/commit', { token: pv.json.token, share: 'personal' });
    expect(again.status).toBe(400);
    expect(titles()).toEqual(['a', 'b', 'c']);
  }, 60_000);
});
