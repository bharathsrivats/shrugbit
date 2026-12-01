// A vault written under the program's earlier name cannot be read by this version. It is recognised by the shape of its labels
// (never by the earlier name), and said so in plain words: on the unlock error, on every page's status line, in `shrugbit status` and in
// the Check page. Nothing is changed or deleted. The made-up name below stands for any earlier name.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { spawnSync } from 'node:child_process';
import { EARLIER_VAULT_MESSAGE, earlierVault, holdsEarlierVault } from '../src/earlier-vault.js';
import { addItem } from '../src/context/vault.js';
import { createUiServer } from '../src/server.js';
import { runSelftest } from '../src/selftest.js';

const made: string[] = [];
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); made.push(d); return d; };
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const NAME = 'oldname';

/** An encrypted vault as an earlier name wrote it: its settings file and its sealed notes carry that name's labels. */
function encryptedEarlier(root: string) {
  fs.mkdirSync(path.join(root, 'context'), { recursive: true });
  fs.writeFileSync(path.join(root, 'vault.json'), JSON.stringify({ format: `${NAME}-vault`, version: 1, id: 'v1', encrypted: true, created: '2026-01-01T00:00:00Z', keyCheck: 'x', wraps: [], keychain: null, state: 'ready' }));
  fs.writeFileSync(path.join(root, 'context', 'note-a.md.xe'), Buffer.concat([Buffer.from('OLE1', 'latin1'), Buffer.alloc(60, 7)]));
}
/** A plain vault as an earlier name wrote it: the header block of every note is under that name. */
function plainEarlier(root: string) {
  fs.mkdirSync(path.join(root, 'context'), { recursive: true });
  fs.writeFileSync(path.join(root, 'context', 'note-a.md'), `---\ntitle: Garden\n${NAME}:\n  kind: note\n  share: personal\n  source: typed\n  created: 2026-01-01T00:00:00.000Z\n---\n\nPlant beans in May.\n`);
}

describe('recognising a vault from an earlier name', () => {
  it('finds an encrypted one, a plain one and a backup, by shape', () => {
    const a = tmp('shrugbit-earlier-a-'); encryptedEarlier(a);
    const b = tmp('shrugbit-earlier-b-'); plainEarlier(b);
    const c = tmp('shrugbit-earlier-c-'); fs.writeFileSync(path.join(c, `${NAME}-backup-2026-01-01T00-00-00Z.olv`), 'x');
    const d = tmp('shrugbit-earlier-d-'); fs.mkdirSync(path.join(d, 'context')); fs.writeFileSync(path.join(d, 'context', 'x.xe'), Buffer.concat([Buffer.from('OLE1', 'latin1'), Buffer.alloc(60)]));
    for (const r of [a, b, c, d]) expect(holdsEarlierVault(r), r).toBe(true);
    expect(earlierVault(a)).toEqual({ found: true, where: 'vault' });
  });
  it('does not call this version\'s own vault, an empty folder, or ordinary notes an earlier vault', () => {
    const own = tmp('shrugbit-earlier-own-'); addItem({ kind: 'note', text: 'Plant beans in May.', share: 'personal' }, own);
    fs.writeFileSync(path.join(own, 'shrugbit-backup-2026-01-01T00-00-00Z.sbv'), 'x');
    fs.writeFileSync(path.join(own, 'vault.json'), JSON.stringify({ format: 'shrugbit-vault' }));
    const empty = tmp('shrugbit-earlier-empty-');
    const plainNotes = tmp('shrugbit-earlier-notes-'); fs.mkdirSync(path.join(plainNotes, 'context'));
    fs.writeFileSync(path.join(plainNotes, 'context', 'a.md'), '---\ntitle: A\ntags:\n  - x\n---\nhello\n');
    fs.writeFileSync(path.join(plainNotes, 'context', 'b.md'), 'no header at all\n');
    for (const r of [own, empty, plainNotes, path.join(empty, 'missing')]) expect(holdsEarlierVault(r), r).toBe(false);
  });
  it('looks in the home folder only when the vault folder holds no vault of its own and the person set no folder', () => {
    const home = tmp('shrugbit-earlier-home-'); encryptedEarlier(path.join(home, `.${NAME}`));
    const root = path.join(home, '.shrugbit'); fs.mkdirSync(root);
    expect(earlierVault(root, home)).toEqual({ found: true, where: 'home' });
    expect(earlierVault(root)).toEqual({ found: false, where: null });
    addItem({ kind: 'note', text: 'Plant beans in May.', share: 'personal' }, root);
    expect(earlierVault(root, home)).toEqual({ found: false, where: null });
  });
});

describe('what a person sees', () => {
  let server: http.Server; let origin = ''; const root = tmp('shrugbit-earlier-server-');
  beforeAll(async () => {
    encryptedEarlier(root);
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    origin = `http://127.0.0.1:${port}`;
    server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  afterAll(() => { server.close(); });
  const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/&#39;|&apos;/g, "'").replace(/\s+/g, ' ');
  it('the status line of the Start page says it, in the plain words', async () => {
    const html = await (await fetch(`${origin}/`, { headers: { Accept: 'text/html' } })).text();
    expect(text(html)).toContain(EARLIER_VAULT_MESSAGE);
  });
  it('the unlock error says it, and nothing is changed', async () => {
    const before = fs.readFileSync(path.join(root, 'vault.json'), 'utf8');
    const r = await fetch(`${origin}/api/vault/unlock`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ secret: 'a passphrase' }) });
    const j = await r.json() as { error?: string };
    expect(r.status).toBe(401);
    expect(j.error).toContain(EARLIER_VAULT_MESSAGE);
    expect(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).toBe(before);
    expect(fs.existsSync(path.join(root, 'context', 'note-a.md.xe'))).toBe(true);
  });
  it('shrugbit status says it', () => {
    const r = spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/index.ts'), 'status'], { encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: root }, timeout: 60_000 });
    expect(r.stdout).toContain(EARLIER_VAULT_MESSAGE);
  });
  it('the Check page\'s files check says it instead of judging files it cannot read', async () => {
    const rep = await runSelftest({ root, server: null, lsof: () => null, handles: () => [] });
    const files = rep.results.find(c => c.id === 'files')!;
    expect(files.verdict).toBe('ATTENTION');
    expect(files.sentence).toBe(EARLIER_VAULT_MESSAGE);
  });
  it('a plain vault of an earlier name is said too, and an ordinary vault shows no such line', async () => {
    const plain = tmp('shrugbit-earlier-plain-'); plainEarlier(plain);
    const r = spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/index.ts'), 'status'], { encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: plain }, timeout: 60_000 });
    expect(r.stdout).toContain(EARLIER_VAULT_MESSAGE);
    const own = tmp('shrugbit-earlier-ordinary-'); addItem({ kind: 'note', text: 'Plant beans in May.', share: 'personal' }, own);
    const r2 = spawnSync(process.execPath, ['--import', 'tsx', path.resolve('src/index.ts'), 'status'], { encoding: 'utf8', env: { ...process.env, SHRUGBIT_HOME: own }, timeout: 60_000 });
    expect(r2.stdout).not.toContain('earlier version');
  });
});
