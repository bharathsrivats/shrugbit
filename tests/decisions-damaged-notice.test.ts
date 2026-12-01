// When the sorting decisions cannot be read, every app is already held back (decisions-lost.test.ts). The person has to hear it
// where they look: the home page, Check and the Ledger (2026-11-05). Graded on the page text a person reads, damaged and healthy.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { createUiServer } from '../src/server.js';

const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const NOTICE = 'Your sorting decisions cannot be read';

async function serve(damage: ((root: string) => void) | null) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-dnotice-'));
  made.push(dir);
  const root = path.join(dir, 'vault');
  addItem({ kind: 'note', text: 'A made-up note about the garden.', share: 'personal' }, root);
  // A real decision, so a decisions file exists to damage.
  const { analyzeVault } = await import('../src/sentinel/analyze.js');
  const { recordUser } = await import('../src/sentinel/state.js');
  const a = analyzeVault(root)[0];
  recordUser(root, a.file.id, a.spans[0].key, { silo: 'interests', sub: 'hobbies' });
  damage?.(root);
  const port: number = await new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const server = createUiServer({ port, mcpPort: port + 1, root });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const get = (p: string) => new Promise<string>((resolve, reject) => {
    const host = `127.0.0.1:${port}`;
    http.get({ host: '127.0.0.1', port, path: p, headers: { Host: host } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve(t)); }).on('error', reject);
  });
  return { root, get };
}

describe('the person is told when the sorting decisions cannot be read', () => {
  it('healthy: none of the three pages carries the notice', async () => {
    const s = await serve(null);
    for (const p of ['/', '/check', '/ledger']) {
      const t = await s.get(p);
      expect(t.length, `${p} answered`).toBeGreaterThan(2000);
      expect(t, p).not.toContain(NOTICE);
    }
  });
  it.each([
    ['not JSON', (r: string) => fs.writeFileSync(sentinelPaths(r).state, 'not json at all')],
    ['a later version', (r: string) => fs.writeFileSync(sentinelPaths(r).state, JSON.stringify({ v: 2, model: {}, user: {} }))],
  ])('damaged (%s): the home page, Check and the Ledger all say so, with the reason and what to do', async (_n, damage) => {
    const s = await serve(damage);
    for (const p of ['/', '/check', '/ledger']) {
      const t = await s.get(p);
      expect(t, p).toContain(NOTICE);
      expect(t, p).toContain('no app is reading your notes');
      expect(t, p).toMatch(/Reason: [^<]{8,}/);
    }
  });
});
