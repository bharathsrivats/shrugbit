// Regression tests for the 2026-11-19 audit defects IE-1 to IE-10, IE-12, EU-1, EU-2, NU-1 and PA-1 (made-up data only, port 0).
// Each test fails on the code at c536c81 and passes with its fix. IE-11 and EU-3 (a joined emoji stays held) and C11 (a grown
// conversation is a second note) are decisions, not changes: docs/DECISIONS.md.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createUiServer } from '../src/server.js';
import { importFiles, listContext, trashItem, addItem, getContext } from '../src/context/vault.js';
import { commitImportGently, markAlreadyIn, prepareImport } from '../src/import/report.js';
import { parseImport } from '../src/import/index.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { sqliteSnapshot } from '../src/understand/store.js';
import { holdsEarlierVault } from '../src/earlier-vault.js';
import { createGrant, revokeGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { readAccess } from '../src/connect/ledger.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { renderConsent } from '../src/ui/oauth.js';
import { PRESETS } from '../src/connect/presets.js';
import { renderImport } from '../src/ui/import.js';
import { recordUser, spanKey } from '../src/sentinel/state.js';

const te = new TextEncoder();
const roots: string[] = [];
const fresh = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-auditfix-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const run = (name: string, text: string) => parseImport({ files: [{ path: name, data: te.encode(text) }] });
const mdDocs = (n: number) => prepareImport({ files: Array.from({ length: n }, (_, i) => ({ path: `Notes/n${i}.md`, data: te.encode(`I water the plant number ${i} on Sundays.`) })) });

const servers: import('node:http').Server[] = [];
afterAll(() => { for (const s of servers) { try { s.closeAllConnections?.(); s.close(); } catch { /* closed */ } } });
async function startServer(root: string) {
  for (let i = 0; i < 12; i++) {
    const port = await new Promise<number>((res, rej) => { const s = net.createServer(); s.once('error', rej); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const server = createUiServer({ port, mcpPort: port + 1, root, localAuth: false, autoSweep: false });
    const ok = await new Promise<boolean>(res => { server.once('error', () => res(false)); server.listen(port, '127.0.0.1', () => res(true)); });
    if (!ok) continue;
    servers.push(server);
    const origin = `http://127.0.0.1:${port}`;
    const post = async (route: string, body: unknown) => { const r = await fetch(origin + route, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
    return { post };
  }
  throw new Error('no free port');
}

describe('IE-1: a previewed import does not survive the vault closing', () => {
  it('Lock, then unlock: the old token is refused and nothing is saved', async () => {
    const root = fresh();
    const S = await startServer(root);
    encryptVault(root, { keychain: false, passphrase: 'a long passphrase for the fix test', snapshot: sqliteSnapshot });
    const pv = await S.post('/api/import/preview', { text: '- Lives in Lisbon.\n- Prefers short answers.' });
    expect(pv.status).toBe(200);
    expect((await S.post('/api/vault/lock', {})).status).toBe(200);
    expect((await S.post('/api/vault/unlock', { secret: 'a long passphrase for the fix test' })).status).toBe(200);
    expect((await S.post('/api/import/commit', { token: pv.json.token })).status).toBe(400);
    expect(listContext(root).length).toBe(0);
  });
});

describe('IE-2: a note in the Trash does not come back on a re-import; a note deleted for good does (stated limit)', () => {
  const sampleDocs = () => mdDocs(3);
  it('in the Trash: skipped, and "copies" still brings it back', async () => {
    const root = fresh();
    await commitImportGently(sampleDocs().docs, root, { share: 'private' });
    const gone = listContext(root).find(f => f.body.includes('number 1 '))!;
    expect(trashItem(gone.id, root)).toBe(true);
    const p = markAlreadyIn(sampleDocs(), root);
    expect(p.report.alreadyInVault).toBe(3);
    const r = await commitImportGently(p.docs, root, { share: 'private' });
    expect(r.added).toBe(0);
    expect(listContext(root).some(f => f.body.includes('number 1 '))).toBe(false);
    expect((await commitImportGently(p.docs, root, { share: 'private', copies: true })).added).toBe(3);
  });
  it('deleted for good (Trash emptied): nothing is kept of it, so it is imported again', async () => {
    const root = fresh();
    await commitImportGently(sampleDocs().docs, root, { share: 'private' });
    const gone = listContext(root).find(f => f.body.includes('number 1 '))!;
    trashItem(gone.id, root);
    for (const n of fs.readdirSync(path.join(root, 'trash'))) fs.rmSync(path.join(root, 'trash', n));
    const r = await commitImportGently(sampleDocs().docs, root, { share: 'private' });
    expect(r.added).toBe(1);
  });
});

describe('IE-3: Save spends its token at once', () => {
  it('the page script clears the token before it waits for the answer', () => {
    const html = renderImport('n');
    const i = html.indexOf('async function commit(share)');
    const body = html.slice(i, html.indexOf('document.getElementById(\'note-count\')', i));
    expect(body.indexOf('token = null')).toBeGreaterThan(-1);
    expect(body.indexOf('token = null')).toBeLessThan(body.indexOf("await api('/api/import/commit'"));
  });
});

describe('IE-4: two saves at once write each note once', () => {
  it('overlapping saves of the same export give 10 notes, not 20', async () => {
    const root = fresh();
    const docs = mdDocs(10).docs;
    const [a, b] = await Promise.all([commitImportGently(docs, root, { share: 'private' }), commitImportGently(docs, root, { share: 'private' })]);
    expect(listContext(root).length).toBe(10);
    expect(a.added + b.added).toBe(10);
    expect(a.skipped + b.skipped).toBe(10);
  });
});

describe('IE-5: the report says how many files were left out, not 50', () => {
  it('137 unused files are counted as 137, with the first 50 listed', () => {
    const files = [{ path: 'Notes/a.md', data: te.encode('I keep bees on the roof.') }, ...Array.from({ length: 137 }, (_, i) => ({ path: `Notes/img/p${i}.png`, data: new Uint8Array([137, 80, 78, 71, i]) }))];
    const r = prepareImport({ files }).report;
    expect(r.skippedFiles.length).toBeLessThanOrEqual(50);
    expect(r.skippedTotal).toBeGreaterThanOrEqual(137);
    expect(r.notes.join(' ')).toMatch(/1\d\d files in your export were left out; the first 50 are listed/);
  });
});

describe('IE-6: a cut title never splits an emoji', () => {
  const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  it('a conversation title cut at 120 characters', () => {
    const title = `${'a'.repeat(116)}\u{1F600}more`;
    const conv = [{ id: 'c', conversation_id: 'c', title, create_time: 1_760_000_000, update_time: 1_760_000_001, current_node: 'a', mapping: {
      root: { id: 'root', message: null, parent: null, children: ['a'] },
      a: { id: 'a', message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['I plan my week on Sunday evenings.'] }, create_time: 1_760_000_000 }, parent: 'root', children: [] },
    } }];
    const r = prepareImport({ files: [{ path: 'conversations.json', data: te.encode(JSON.stringify(conv)) }] });
    expect(r.docs[0].title).not.toMatch(LONE);
    expect(r.docs[0].title.length).toBeLessThanOrEqual(120);
  });
  it('the title of a pasted fact longer than 80 characters', () => {
    const line = `${'y'.repeat(76)}\u{1F600} and then some more words after it so the line is long`;
    const r = prepareImport({ text: `- ${line}` });
    expect(r.docs[0].title).not.toMatch(LONE);
    expect(r.docs[0].body).toBe(line);
  });
});

describe('IE-7: the Me page upload names a UTF-16 file as UTF-16', () => {
  it('both byte orders', () => {
    const root = fresh();
    for (const bom of [[0xff, 0xfe], [0xfe, 0xff]]) {
      const data = new Uint8Array([...bom, ...[...'Journal entry'].flatMap(c => (bom[0] === 0xff ? [c.charCodeAt(0), 0] : [0, c.charCodeAt(0)]))]);
      const r = importFiles([{ name: 'journal.txt', data }], {}, root);
      expect(r.added).toEqual([]);
      expect(r.rejected[0].reason).toMatch(/UTF-16/);
    }
  });
});

describe('IE-8: a folder pick that left files out says so in the report', () => {
  it('skippedByPicker reaches report.notes, clamped to a number', async () => {
    const root = fresh();
    const S = await startServer(root);
    const b64 = Buffer.from('I keep bees on the roof.').toString('base64');
    const r = await S.post('/api/import/preview', { files: [{ name: 'Notes/a.md', b64 }], skippedByPicker: 12 });
    expect(r.status).toBe(200);
    expect(r.json.report.notes.join(' ')).toMatch(/12 files in the folder you picked were not looked at/);
    const none = await S.post('/api/import/preview', { files: [{ name: 'Notes/a.md', b64 }], skippedByPicker: 'x' });
    expect(none.json.report.notes.join(' ')).not.toMatch(/not looked at/);
  });
});

describe('IE-9: a skipped file name is shown without its line break', () => {
  it('no line feed, carriage return or tab in the name', () => {
    const r = prepareImport({ files: [{ path: 'Notes/a.md', data: te.encode('I keep bees.') }, { path: 'Notes/pic\nture\r1\t.png', data: new Uint8Array([1, 2, 3]) }] }).report;
    const names = r.skippedFiles.map(s => s.path).concat(r.dropped.map(d => d.what));
    expect(names.some(n => /picture1/.test(n))).toBe(true);
    for (const n of names) expect(n).not.toMatch(/[\n\r\t]/);
  });
});

describe('IE-10: a revoked key that keeps calling over stdio leaves a line in the access record', () => {
  it('one denied line against its connection, no text of hers, and a loop does not fill the record', () => {
    const root = fresh();
    addItem({ kind: 'note', title: 'Editor', text: 'I use the Nord theme in my editor.', share: 'personal' }, root);
    const g = createGrant({ vendor: 'Coding tool', kinds: [...KINDS], shares: ['personal', 'public'], mode: 'read' }, root);
    revokeGrant(g.grant.id, root);
    const msg = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } });
    const r = spawnSync(path.join(__dirname, '..', 'node_modules', '.bin', 'tsx'), ['src/index.ts', 'mcp'], {
      cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 50_000, input: `${msg}\n${msg}\n${msg}\n`,
      env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', SHRUGBIT_HOME: root, SHRUGBIT_TOKEN: g.token },
    });
    expect((r.stdout.match(/Unauthorized/g) ?? []).length).toBe(3);
    const refused = readAccess(root).filter(e => e.grantId === g.grant.id && e.outcome === 'denied');
    expect(refused.length).toBe(1);
    expect(refused[0].detail).toBe('this connection is paused, revoked or ended');
    expect(JSON.stringify(refused)).not.toContain('Nord theme');
  }, 60_000);
});

describe('IE-12: a keycap keeps its emoji selector', () => {
  it('1, 2 and # keycaps come through byte for byte; a stray selector after a digit is still stripped', () => {
    const caps = '1\uFE0F\u20E3 2\uFE0F\u20E3 #\uFE0F\u20E3 *\uFE0F\u20E3';
    const r = run('Notes/k.md', `Steps ${caps} done.`);
    expect(r.docs[0].body).toContain(`Steps ${caps} done.`);
    expect(run('Notes/k.md', 'Steps 1\uFE0F done.').docs[0].body).toContain('Steps 1 done.');
    expect(run('Notes/k.md', 'Steps 1\uFE0F\uFE0F\u20E3 done.').docs[0].body).not.toContain('\uFE0F\uFE0F');
  });
});

describe('EU-1: a file the upload accepts can be read afterwards', () => {
  it('a file of exactly 512 KB is refused in the limit sentence; one that fits is read back whole', () => {
    const root = fresh();
    const big = new Uint8Array(512 * 1024).fill(97);
    const r = importFiles([{ name: 'big.md', data: big }], {}, root);
    expect(r.added).toEqual([]);
    expect(r.rejected[0].reason).toBe('larger than 512 KB');
    const small = importFiles([{ name: 'ok.md', data: new Uint8Array(500 * 1024).fill(97) }], {}, root);
    expect(small.added.length).toBe(1);
    const back = getContext(small.added[0].id, root)!;
    expect(back.warnings.join(' ')).not.toMatch(/too large/);
    expect(back.body.length).toBeGreaterThan(400_000);
  });
});

describe('EU-2: a site generator\'s own "share" setting is not an earlier vault', () => {
  it('Hugo front matter is not, a header with kind and share under another name is', () => {
    const root = fresh();
    fs.mkdirSync(path.join(root, 'context'), { recursive: true });
    fs.writeFileSync(path.join(root, 'context', 'ferry.md'), '---\ntitle: Ferry trip\nparams:\n  share: true\n  created: 2026-03-01\n---\n\nBook the ferry.\n');
    expect(holdsEarlierVault(root)).toBe(false);
    fs.writeFileSync(path.join(root, 'context', 'tags.md'), '---\ntitle: T\ntags:\n  - a\noldname:\n  kind: note\n  share: personal\n---\n\nPlant beans.\n');
    expect(holdsEarlierVault(root)).toBe(true);
  });
});

describe('NU-1: the day an app is told is named UTC', () => {
  it('fetch gives written_utc (the UTC day) and no field called written', async () => {
    const root = fresh();
    const f = addItem({ kind: 'note', title: 'Bag', text: 'Pack the school bag for Thursday.', share: 'personal', now: new Date('2026-12-31T23:50:00-08:00') }, root);
    const g = createGrant({ vendor: 'Day planner', kinds: [...KINDS], shares: ['personal'], silos: ['interests'] }, root).grant;
    recordUser(root, f.id, spanKey(f.id, 'Pack the school bag for Thursday.'), { silo: 'interests', sub: 'hobbies' });
    resetRateLimits();
    const ctx = { root, grant: loadGrants(root).find(x => x.id === g.id)! as Grant, surface: 'mcp-stdio' as const };
    const tools = await handleMcp({ jsonrpc: '2.0', id: 0, method: 'tools/list' }, ctx) as any;
    expect(JSON.stringify(tools)).toMatch(/written_utc/);
    const found = await handleMcp({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'search', arguments: { query: 'school bag' } } }, ctx) as any;
    const res = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'fetch', arguments: { id: found.result.structuredContent.results[0].id } } }, ctx) as any;
    const meta = JSON.parse(res.result.content[0].text).metadata;
    expect(meta.written).toBeUndefined();
    expect(meta.written_utc).toBe('2027-01-01');
  });
});

describe('PA-1: the approval page wraps a long unbroken name', () => {
  it('overflow-wrap is set for the name and the address', () => {
    const html = renderConsent({ clientName: 'A'.repeat(80), redirectHost: `${'h'.repeat(60)}.example`, kind: 'dcr', clientId: 'c', params: {}, presets: PRESETS.map(p => ({ ...p, remote: true })), phone: true }, 'n');
    expect(html).toMatch(/\.card p[^{}]*\{[^}]*overflow-wrap:\s*anywhere/);
  });
});
