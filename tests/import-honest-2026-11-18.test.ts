// Import: the report never claims what it did not establish, and every chosen file is read (2026-11-18, defects D6 and D11).
// D6: a Claude export holding "my apartment router login is admin / lamp-harbor-77" got "No passwords or keys found." although
// the line was locked. D11: a ChatGPT export and a Claude export chosen together read one, with "1 file(s) not read" and no name.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { listContext } from '../src/context/vault.js';
import { writeZip, type VirtualFile } from '../src/import/index.js';
import { prepareImport, prepareImportMany } from '../src/import/report.js';
import { sampleChatgptExport } from '../src/import/sample-export.js';
import { renderImport } from '../src/ui/import.js';
import { runPage } from './helpers/page-vm.js';

const te = new TextEncoder();
const file = (p: string, s: string): VirtualFile => ({ path: p, data: te.encode(s) });
const zip = (files: VirtualFile[]) => writeZip(files, { date: new Date('2026-09-01T00:00:00Z') });
const claudeZip = (text: string) => zip([
  file('conversations.json', JSON.stringify([{ uuid: 'x1', name: 'Home network', summary: '', created_at: '2026-09-01T10:00:00Z', updated_at: '2026-09-01T11:00:00Z',
    chat_messages: [{ uuid: 'm1', sender: 'human', text: text, content: [{ type: 'text', text }], created_at: '2026-09-01T10:00:00Z', attachments: [], files: [] }] }])),
  file('users.json', '[]'),
]);
const ROUTER = 'my apartment router login is admin / lamp-harbor-77';
const chatgptZip = () => zip(sampleChatgptExport());

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const cleanup: Array<() => void> = [];
afterAll(() => { for (const c of cleanup) c(); });
async function start() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-imphonest-'));
  const port = await freePort();
  const server: http.Server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  cleanup.push(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${port}`;
  const raw = async (bytes: Uint8Array, name: string, addTo?: string) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(name), Origin: origin };
    if (addTo) headers['X-Import-Add-To'] = addTo;
    const r = await fetch(`${origin}/api/import/preview`, { method: 'POST', headers, body: bytes });
    return { status: r.status, json: await r.json() as any };
  };
  const post = async (p: string, body: unknown) => {
    const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
    return { status: r.status, json: await r.json() as any };
  };
  return { root, raw, post };
}

/** The Import page, given a report as the sample button gets it, and the words it drew. */
async function drawn(report: unknown): Promise<string> {
  const html = renderImport({ notes: 0, sorting: false }, 'n');
  const p = runPage(html, { path: '/import', api: (path_: string) => (path_ === '/api/import/sample' ? { report: JSON.parse(JSON.stringify(report)), conversations: 1, ms: 1 } : {}) });
  await p.handlers.sample(p.el('sample'));
  return String(p.el('report').innerHTML).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
}

describe('D6: the report never says "none found" when it locked something', () => {
  it('counts a locked router login as account details', () => {
    const r = prepareImport({ zip: claudeZip(ROUTER) }).report;
    expect(r.credentials.count).toBeGreaterThanOrEqual(1);
    expect(r.credentials.findings[0].doc).toBe('Home network');
  });
  it('the page says what was found and locked, and never "No passwords or keys found."', async () => {
    const text = await drawn(prepareImport({ zip: claudeZip(ROUTER) }).report);
    expect(text).not.toContain('No passwords or keys found');
    expect(text).toMatch(/1 line that looks like account details, a password or a key was locked/);
  });
  it('when nothing matched it says only that nothing was recognised, and sends the person to read the lines', async () => {
    const text = await drawn(prepareImport({ zip: claudeZip('I like long hikes and quiet cafes on weekends.') }).report);
    expect(text).not.toContain('No passwords or keys found');
    expect(text).toContain('Nothing that looks like a password or key was recognised. Look through the locked and waiting lines yourself.');
  });
  it('the shareable summary does not claim a count of zero for a locked login', async () => {
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    const r = prepareImport({ zip: claudeZip(ROUTER) }).report;
    const p = runPage(html, { path: '/import', api: (x: string) => (x === '/api/import/preview' ? { token: 't1', report: JSON.parse(JSON.stringify(r)) } : {}) });
    p.el('file-in').files = [{ name: 'claude-export.zip', size: 10 }];
    p.el('file-in').dispatchEvent({ type: 'change' });
    await p.settle();
    expect(String(p.el('report').innerHTML)).toContain('It recognised 1 line that looks like passwords, keys or account details');
  });
});

describe('D11: every chosen file is read, and a file that cannot be read is named', () => {
  it('two exports together are two exports in one report', () => {
    const p = prepareImportMany([{ name: 'chatgpt-export.zip', input: { zip: chatgptZip() } }, { name: 'claude-export.zip', input: { zip: claudeZip(ROUTER) } }]);
    const one = prepareImport({ zip: chatgptZip() }).report.docs;
    expect(p.report.files).toBe(2);
    expect(p.report.docs).toBe(one + 1);
    expect(p.report.label).toBe('ChatGPT export and Claude export');
    expect(p.report.unread).toEqual([]);
    expect(p.docs.some(d => d.body.includes('lamp-harbor-77'))).toBe(true);
  });
  it('a file that cannot be read is named with its reason; the others still count', () => {
    const p = prepareImportMany([{ name: 'good.zip', input: { zip: claudeZip(ROUTER) } }, { name: 'broken.zip', input: { zip: new Uint8Array([1, 2, 3, 4, 5]) } }]);
    expect(p.report.docs).toBe(1);
    expect(p.report.unread).toHaveLength(1);
    expect(p.report.unread[0].name).toBe('broken.zip');
    expect(p.report.unread[0].reason.length).toBeGreaterThan(5);
  });
  it('through the server: files sent one after another join one report, and saving saves all of them', async () => {
    const { root, raw, post } = await start();
    const a = await raw(chatgptZip(), 'chatgpt-export.zip');
    expect(a.status).toBe(200);
    const b = await raw(claudeZip(ROUTER), 'claude-export.zip', a.json.token);
    expect(b.status).toBe(200);
    expect(b.json.report.files).toBe(2);
    expect(b.json.report.docs).toBe(a.json.report.docs + 1);
    const bad = await raw(new Uint8Array([9, 9, 9, 9]), 'notes.zip', b.json.token);
    expect(bad.status).toBe(200);
    expect(bad.json.report.unread.map((u: { name: string }) => u.name)).toEqual(['notes.zip']);
    expect(bad.json.report.docs).toBe(b.json.report.docs);
    const saved = await post('/api/import/commit', { token: bad.json.token, share: 'private' });
    expect(saved.status).toBe(200);
    expect(saved.json.added).toBe(a.json.report.docs + 1);
    expect(listContext(root).length).toBe(a.json.report.docs + 1);
  });
  it('through the server: an old or wrong token to add to is refused, and nothing changes', async () => {
    const { raw } = await start();
    const r = await raw(claudeZip(ROUTER), 'claude-export.zip', 'not-a-token');
    expect(r.status).toBe(400);
    expect(String(r.json.error)).toMatch(/expired/);
  });
  it('through the server: two zips sent in one list are both read (the first read one, the second vanished)', async () => {
    const { post } = await start();
    const b64 = (u: Uint8Array) => Buffer.from(u).toString('base64');
    const r = await post('/api/import/preview', { files: [{ name: 'chatgpt-export.zip', b64: b64(chatgptZip()) }, { name: 'claude-export.zip', b64: b64(claudeZip(ROUTER)) }] });
    expect(r.status).toBe(200);
    expect(r.json.report.files).toBe(2);
    expect(r.json.report.label).toBe('ChatGPT export and Claude export');
  });
  it('the page lets the person choose several files, sends each, and names one that failed', async () => {
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    expect(html).toMatch(/<input id="file-in" type="file"[^>]*\smultiple/);
    const good = prepareImportMany([{ name: 'chatgpt-export.zip', input: { zip: chatgptZip() } }]);
    let n = 0;
    const p = runPage(html, { path: '/import', api: (x: string) => { if (x !== '/api/import/preview') return {}; n++; if (n === 2) throw new Error('That is not a zip Shrugbit can read.'); return { token: `t${n}`, report: JSON.parse(JSON.stringify(good.report)) }; } });
    p.el('file-in').files = [{ name: 'a.zip', size: 10 }, { name: 'b.zip', size: 10 }, { name: 'c.zip', size: 10 }];
    p.el('file-in').dispatchEvent({ type: 'change' });
    await p.settle();
    const sent = p.calls.filter(c => c.path === '/api/import/preview');
    expect(sent).toHaveLength(3);
    expect(sent[0].headers?.['X-Import-Add-To']).toBeUndefined();
    expect(sent[1].headers?.['X-Import-Add-To']).toBe('t1');
    expect(sent[2].headers?.['X-Import-Add-To']).toBe('t1');
    const text = String(p.el('report').innerHTML).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain('1 file you chose could not be read');
    expect(text).toContain('b.zip');
    expect(text).toContain('That is not a zip Shrugbit can read.');
  });
  it('after saving, a clear saved message with the counts is on the page', async () => {
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    const rep = prepareImportMany([{ name: 'claude-export.zip', input: { zip: claudeZip(ROUTER) } }]).report;
    const p = runPage(html, { path: '/import', api: (x: string) => (x === '/api/import/preview' ? { token: 't1', report: JSON.parse(JSON.stringify(rep)) } : x === '/api/import/commit' ? { added: 1, total: 4, sorting: 'Sorting starts in a few seconds, on this computer.', share: 'private' } : {}) });
    p.el('file-in').files = [{ name: 'claude-export.zip', size: 10 }];
    p.el('file-in').dispatchEvent({ type: 'change' });
    await p.settle();
    await p.handlers.commit();
    const text = String(p.el('report').innerHTML).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toMatch(/Saved 1 note, all private\. 1 line that looks like account details, a password or a key is locked\./);
    expect(p.toasts.map(t => t.msg).join(' ')).toContain('Saved 1 note');
  });
});
