// IMP-1, IMP-2 and H7-3 (2026-11-29). Made-up home folder and files.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawnSync } from 'node:child_process';
import { createUiServer } from '../src/server.js';
import { addItem } from '../src/context/vault.js';
import { authenticate, createGrant } from '../src/connect/grants.js';
import { forgetInLastImport, readLastImport, writeLastImport } from '../src/review/confirm-areas.js';
import { MAX_IMPORT_CHARS, prepareImportMany } from '../src/import/report.js';

const roots: string[] = [];
const fresh = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-p2wb-import-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('IMP-1: last-import.json drops notes that left the vault', () => {
  it('only the named ids go; the time stays; a missing list is left alone', () => {
    const root = fresh();
    forgetInLastImport(root, ['x']);
    expect(readLastImport(root)).toBeNull();
    writeLastImport(root, { ids: ['quillfeather-trip', 'keep-me', 'other'], at: '2026-11-29T00:00:00.000Z' });
    forgetInLastImport(root, ['quillfeather-trip', 'not-in-list']);
    expect(readLastImport(root)).toEqual({ ids: ['keep-me', 'other'], at: '2026-11-29T00:00:00.000Z' });
    const raw = fs.readFileSync(path.join(root, 'last-import.json'), 'utf8');
    expect(raw).not.toContain('quillfeather');
  });
});

describe('IMP-2: one import report has a total cap', () => {
  const note = (name: string, n: number) => ({ name, input: { files: [{ path: `${name}.md`, data: new TextEncoder().encode(`# ${name}\n\n${'I like tea. '.repeat(n)}`) }] } });
  it('a file that would pass the cap is named as not added with the reason; the earlier files stand; a lone oversize file is an error', () => {
    const cap = 2_000;
    const r = prepareImportMany([note('a', 100), note('b', 100), note('c', 100)], undefined, cap);
    expect(r.report.unread.length).toBeGreaterThan(0);
    expect(r.report.unread.every(u => /too large for one report/.test(u.reason))).toBe(true);
    expect(r.report.unread.length).toBeLessThan(3);
    expect(() => prepareImportMany([note('big', 1000)], undefined, cap)).toThrow(/too large for one report/);
    // Added to an earlier report (the add-to path) the total counts the earlier parts too.
    const first = prepareImportMany([note('a', 100)], undefined, cap);
    const more = prepareImportMany([note('b', 100), note('c', 100)], { parts: first.parts, unread: first.report.unread }, cap);
    expect(more.report.unread.length).toBeGreaterThan(0);
    expect(MAX_IMPORT_CHARS).toBe(300_000_000);
  });
});

describe('H7-3: workspace forget says how the connections really end', () => {
  it('the real command: what it prints names the folder and serve, and revoking through that folder works', () => {
    const base = fresh();
    const env = { ...process.env, SHRUGBIT_WORKSPACES_FILE: path.join(base, 'workspaces.json'), SHRUGBIT_WORKSPACES_DIR: path.join(base, 'spaces'), SHRUGBIT_HOME: path.join(base, 'personal') };
    const cli = (e: NodeJS.ProcessEnv, ...a: string[]) => { const r = spawnSync(process.execPath, ['--import', 'tsx', 'src/index.ts', ...a], { env: e, cwd: path.join(__dirname, '..'), encoding: 'utf8' }); expect(r.status, r.stderr).toBe(0); return r.stdout; };
    cli(env, 'workspace', 'create', 'Made-up client');
    const root = (JSON.parse(fs.readFileSync(env.SHRUGBIT_WORKSPACES_FILE, 'utf8')) as { workspaces: Array<{ root: string }> }).workspaces[0].root;
    const { grant, token } = createGrant({ vendor: 'Made-up app', kinds: ['note'], shares: ['personal'] }, root);
    const said = cli(env, 'workspace', 'forget', 'Made-up client');
    expect(said).toMatch(/apps already connected to it keep reading them until you revoke each one/);
    expect(authenticate(token, root)?.id).toBe(grant.id);
    expect(said).toContain(`SHRUGBIT_HOME="${root}" shrugbit serve`);
    const named = /SHRUGBIT_HOME="([^"]+)"/.exec(said)![1];
    cli({ ...env, SHRUGBIT_HOME: named }, 'grant', 'revoke', grant.id);
    expect(authenticate(token, root)).toBeNull();
  }, 60_000);
});

describe('IMP-1: the two server routes that move a note to the Trash', () => {
  it('the note page and Tidy up each take the id out of last-import.json; a note that was not moved stays', async () => {
    const root = fresh();
    const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const post = (p: string, body: unknown) => new Promise<number>((resolve, reject) => {
      const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json' } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
      r.on('error', reject); r.end(JSON.stringify(body));
    });
    try {
      const id = (t: string) => addItem({ kind: 'note', text: `${t} is a made up line.`, title: t, share: 'personal' }, root).id;
      const [one, two, three] = ['Quillfeather one', 'Quillfeather two', 'Quillfeather three'].map(id);
      writeLastImport(root, { ids: [one, two, three], at: '2026-11-29T00:00:00.000Z' });
      expect(await post('/api/me/trash', { id: one })).toBe(200);
      expect(readLastImport(root)?.ids, 'the note page').toEqual([two, three]);
      expect(await post('/api/tidy/trash', { ids: [two, 'no-such-note'] })).toBe(200);
      expect(readLastImport(root)?.ids, 'Tidy up').toEqual([three]);
    } finally { await new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); }); }
  }, 60_000);
});
