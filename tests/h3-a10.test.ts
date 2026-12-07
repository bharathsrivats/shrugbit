// The person's tag and filing routes refuse any request that carries an app's key (Authorization), before any other
// check, like the area tap. The person's own page never sends that header. Real requests to the real server; loopback only.
import { describe, it, expect, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createTag, listTags } from '../src/context/tags.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

process.env.CI = '1';
const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
let server: http.Server | null = null;
afterEach(() => { server?.close(); server = null; });

const ROUTES = ['/api/tags/app', '/api/tags/create', '/api/tags/delete', '/api/review/decide', '/api/review/decide-batch'];

describe('H3A-10: owner-only tag and filing routes', () => {
  it('each refuses a request with an app key (403), and nothing changes', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-h3a10-'));
    roots.push(root);
    const t = createTag({ name: 'Garden', description: 'My vegetable plot.', silo: 'interests', examples: ['Sowed beans.'] }, root);
    const port = await freePort();
    server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
    await new Promise<void>(r => server!.listen(port, '127.0.0.1', () => r()));
    const origin = `http://127.0.0.1:${port}`;
    const post = (p: string, body: unknown, auth?: string) => fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...(auth ? { Authorization: auth } : {}) }, body: JSON.stringify(body) });
    const bodies: Record<string, unknown> = {
      '/api/tags/app': { id: 'x', tags: ['hobbies'] },
      '/api/tags/create': { name: 'Bees', description: 'My hives.', silo: 'interests' },
      '/api/tags/delete': { id: t.id },
      '/api/review/decide': { fileId: 'x', key: 'y', hold: true },
      '/api/review/decide-batch': { lines: [{ fileId: 'x', key: 'y' }], suggested: 'hobbies' },
    };
    for (const p of ROUTES) for (const auth of ['Bearer sbt_some-app-key', 'Basic abc']) {
      const r = await post(p, bodies[p], auth);
      expect(r.status, `${p} ${auth}`).toBe(403);
      expect(((await r.json()) as { error: string }).error, p).toMatch(/An app's key cannot/);
    }
    // Nothing changed: the tag is there, no new tag was made.
    expect(listTags(root).some(x => x.id === t.id)).toBe(true);
    expect(listTags(root).some(x => x.name === 'Bees')).toBe(false);
    // Control: the person's own page (no key) is not refused by this gate (other answers, such as 400 or 404 for the sample ids, are fine).
    for (const p of ROUTES) { const r = await post(p, bodies[p]); expect(r.status, `${p} no key`).not.toBe(403); await r.text(); }
    expect(listTags(root).some(x => x.name === 'Bees')).toBe(true);
    expect(listTags(root).some(x => x.id === t.id)).toBe(false);
  });
});
