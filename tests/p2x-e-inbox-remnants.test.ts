// INB-3 (2026-11-29, second pass): no unlisted copy of a suggestion stays on disk: not of one the person kept, not of an app that ended by
// its date or by a restore. Made-up home folder and apps, real Me page.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { approveProposal, listProposals, proposeMemory } from '../src/connect/inbox.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { recordRevoked } from '../src/connect/revoked-tokens.js';
import { ensureHome } from '../src/home.js';
import { listContext } from '../src/context/vault.js';
import { createUiServer } from '../src/server.js';

const roots: string[] = [];
const fresh = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p2x-remnant-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const app = (root: string, vendor: string, extra: Record<string, unknown> = {}) => createGrant({ vendor, kinds: ['memory'], shares: ['personal'], mode: 'read', allowProposals: true, ...extra }, root).grant;
const jsons = (dir: string) => fs.readdirSync(dir).filter(n => /^(?:approved-)?p_.*\.json$/.test(n)).sort();

/** Opens the real Me page on a real loopback server. */
async function openMe(root: string): Promise<string> {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  try {
    return await new Promise<string>((resolve, reject) => http.get({ host: '127.0.0.1', port, path: '/me', headers: { Host: `localhost:${port}` } }, res => { let b = ''; res.on('data', c => { b += c; }); res.on('end', () => (res.statusCode === 200 ? resolve(b) : reject(new Error(String(res.statusCode))))); }).on('error', reject));
  } finally { await new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); }); }
}

describe('INB-3: no unlisted copy stays', () => {
  it('a kept suggestion leaves the note and no file in the inbox or the trash folder', () => {
    const root = fresh();
    const g = app(root, 'App A');
    const p = proposeMemory(g, { text: 'Quillfeather likes tea.' }, root);
    approveProposal(p.id, 'personal', root);
    const h = ensureHome(root);
    expect(jsons(h.inbox)).toEqual([]);
    expect(jsons(h.trash)).toEqual([]);
    expect(listContext(root).map(f => f.body.trim())).toEqual(['Quillfeather likes tea.']);
  });
  it('opening Me removes what an ended app and an older build left, and nothing else', async () => {
    const root = fresh();
    const h = ensureHome(root);
    const byDate = app(root, 'Ends by date', { days: 30 }), byRestore = app(root, 'Ended by restore'), paused = app(root, 'Paused'), live = app(root, 'Live');
    const ids = [byDate, byRestore, paused, live].map(g => proposeMemory(g, { text: `${g.vendor} suggests a thing.` }, root).id);
    const grants = JSON.parse(fs.readFileSync(h.grants, 'utf8')) as Array<Record<string, unknown>>;
    const of = (id: string) => grants.find(g => g.id === id)!;
    of(byDate.id).expires = '2026-01-01T00:00:00.000Z';
    of(byRestore.id).revoked = '2026-11-01T00:00:00.000Z';
    of(paused.id).paused = '2026-11-01T00:00:00.000Z';
    fs.writeFileSync(h.grants, JSON.stringify(grants));
    loadGrants(root);
    // Kept for the person: a note in the Trash, a suggestion that cannot be read, an app's suggestion not in the list, another file.
    fs.writeFileSync(path.join(h.trash, 'approved-p_00000000000000aa.json'), '{"text":"Quillfeather copy"}');
    fs.writeFileSync(path.join(h.trash, '2026-11-01T00-00-00-000Z-note.md'), 'A note.');
    fs.writeFileSync(path.join(h.trash, 'approved-list.json'), '{}');
    fs.writeFileSync(path.join(h.inbox, 'p_00000000000000bb.json'), 'not json');
    fs.writeFileSync(path.join(h.inbox, 'p_00000000000000cc.json'), JSON.stringify({ id: 'p_00000000000000cc', grantId: 'g_nobody', vendor: 'x', kind: 'memory', text: 'x', created: '2026-11-01T00:00:00.000Z' }));
    const page = await openMe(root);
    expect(page).toContain('Live suggests a thing.');
    expect(jsons(h.inbox)).toEqual([`${ids[2]}.json`, `${ids[3]}.json`, 'p_00000000000000bb.json', 'p_00000000000000cc.json'].sort());
    expect(fs.readdirSync(h.trash).filter(n => /^approved-p_/.test(n))).toEqual([]);
    expect(fs.existsSync(path.join(h.trash, 'approved-list.json'))).toBe(true);
    expect(fs.existsSync(path.join(h.trash, '2026-11-01T00-00-00-000Z-note.md'))).toBe(true);
  }, 60_000);
  it('a list of apps that cannot be read removes nothing', async () => {
    const root = fresh();
    const h = ensureHome(root);
    const g = app(root, 'App A');
    const p = proposeMemory(g, { text: 'A thing.' }, root);
    recordRevoked(g.tokenHash, new Date());
    fs.writeFileSync(h.grants, '{oops');
    const { sweepSuggestions } = await import('../src/connect/inbox.js');
    sweepSuggestions(root);
    expect(jsons(h.inbox)).toEqual([`${p.id}.json`]);
    expect(listProposals(root)).toEqual([]);
  });
});
