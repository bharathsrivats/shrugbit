// Importing the same files again adds only what is missing (2026-11-19). Before, a second import of the same set doubled every note,
// and an import cut short at 1,455 of 4,978 notes, run again, made 4,978 more. A note is the same when its source mark and its text
// are the same; the report says how many are already there, and saving skips them unless the person ticks "Import copies".
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { listContext } from '../src/context/vault.js';
import { writeZip } from '../src/import/index.js';
import { commitImportGently, prepareImport } from '../src/import/report.js';
import { sampleChatgptExport } from '../src/import/sample-export.js';
import { renderImport } from '../src/ui/import.js';
import { runPage } from './helpers/page-vm.js';

const zipBytes = () => writeZip(sampleChatgptExport(), { date: new Date('2026-09-01T00:00:00Z') });
const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const cleanup: Array<() => void> = [];
afterAll(() => { for (const c of cleanup) c(); });
async function start(root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-again-'))) {
  const port = await freePort();
  const server: http.Server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  cleanup.push(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
  const origin = `http://127.0.0.1:${port}`;
  const preview = async () => (await fetch(`${origin}/api/import/preview`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': 'chatgpt-export.zip', Origin: origin }, body: zipBytes() })).json() as Promise<any>;
  const commit = async (token: string, extra: Record<string, unknown> = {}) => (await fetch(`${origin}/api/import/commit`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ token, share: 'private', ...extra }) })).json() as Promise<any>;
  return { root, preview, commit };
}

describe('importing the same files again', () => {
  it('the first import has nothing already in the vault; the second says all of it is, and saving adds nothing', async () => {
    const { root, preview, commit } = await start();
    const first = await preview();
    expect(first.report.alreadyInVault).toBe(0);
    const n = first.report.docs;
    expect((await commit(first.token)).added).toBe(n);
    const second = await preview();
    expect(second.report.alreadyInVault).toBe(n);
    const saved = await commit(second.token);
    expect(saved.added).toBe(0);
    expect(saved.skipped).toBe(n);
    expect(listContext(root).length).toBe(n);
  });
  it('the person can ask for copies', async () => {
    const { root, preview, commit } = await start();
    const a = await preview(); const n = a.report.docs;
    await commit(a.token);
    const b = await preview();
    const saved = await commit(b.token, { copies: true });
    expect(saved.added).toBe(n);
    expect(saved.skipped).toBe(0);
    expect(listContext(root).length).toBe(2 * n);
  });
  it('an import cut short, run again, adds only the missing notes', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-again-'));
    const docs = prepareImport({ zip: zipBytes() }).docs;
    const k = Math.floor(docs.length / 2);
    await commitImportGently(docs.slice(0, k), root, { share: 'private' });
    expect(listContext(root).length).toBe(k);
    const { preview, commit } = await start(root);
    const p = await preview();
    expect(p.report.alreadyInVault).toBe(k);
    const saved = await commit(p.token);
    expect(saved.added).toBe(docs.length - k);
    expect(listContext(root).length).toBe(docs.length);
    // No copy of any note: every source mark appears once.
    const sources = listContext(root).map(f => f.source);
    expect(new Set(sources).size).toBe(sources.length);
  });
  it('a note whose text changed is not taken for the same one', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-again-'));
    const docs = prepareImport({ zip: zipBytes() }).docs;
    await commitImportGently([{ ...docs[0], body: docs[0].body + ' An edit that makes it different.' }], root, { share: 'private' });
    const { preview } = await start(root);
    expect((await preview()).report.alreadyInVault).toBe(0);
  });
  it('the page says how many are already there, with a box for copies, and sends the choice', async () => {
    const html = renderImport({ notes: 0, sorting: false }, 'n');
    const rep = { ...prepareImport({ zip: zipBytes() }).report, alreadyInVault: 4 };
    const p = runPage(html, { path: '/import', api: (x: string) => (x === '/api/import/preview' ? { token: 't1', report: JSON.parse(JSON.stringify(rep)) } : x === '/api/import/commit' ? { added: 0, skipped: 4, total: 4, sorting: 'x', share: 'private' } : {}) });
    p.el('file-in').files = [{ name: 'a.zip', size: 10 }];
    p.el('file-in').dispatchEvent({ type: 'change' });
    await p.settle();
    const text = String(p.el('report').innerHTML).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    expect(text).toContain(`4 of these ${rep.docs} notes are already in your vault and will be skipped.`);
    expect(String(p.el('report').innerHTML)).toContain('id="copies"');
    await p.handlers.commit();
    expect(p.calls.find(c => c.path === '/api/import/commit')!.body.copies).toBe(false);
    expect(String(p.el('report').innerHTML)).toContain('4 notes were already in your vault and skipped');
  });
});
