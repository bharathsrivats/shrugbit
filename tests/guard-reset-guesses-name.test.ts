// /api/guard/reset-guesses resets only a tool server Guard keeps a guess count or hold for. Any other name creates no file and writes
// nothing to the chained log of what left this computer.
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { countGuesses, GUESS_BUDGET, guessingServers } from '../src/guard/guesses.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import type { Needle } from '../src/chest/match.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-reset-name-'));
let server: http.Server; let origin = '';
beforeAll(async () => {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  origin = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); fs.rmSync(root, { recursive: true, force: true }); });
// Each test starts with Mail held for guessing, whichever test ran before it.
beforeEach(() => {
  const needles = [{ item: 'Card PIN', kind: 'id', digits: { value: '4821', exact: true } } as Needle];
  for (let i = 0; i <= GUESS_BUDGET[4].day; i++) countGuesses(root, 'Mail', { method: 'tools/call', params: { name: 'x', arguments: { query: `Is it ${String(i).padStart(4, '0')}?` } } }, needles);
});
const post = async (body: unknown) => { const r = await fetch(`${origin}/api/guard/reset-guesses`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
const files = () => { const d = path.join(root, 'guard'); return fs.existsSync(d) ? fs.readdirSync(d).sort() : []; };
const resets = () => readChain<{ server: string }>(sentinelPaths(root).egress).entries.filter(e => e.type === 'guess-reset').length;

describe('reset-guesses by name', () => {
  it('refuses a name Guard knows nothing about, with a plain message, and creates no file and no log entry', async () => {
    expect(guessingServers(root).map(g => g.server)).toEqual(['Mail']);
    const before = files(); const logged = resets();
    for (let i = 0; i < 25; i++) {
      const r = await post({ server: `bogus-${i}` });
      expect(r.status).toBe(404);
      expect(r.json.error ?? JSON.stringify(r.json)).toMatch(/no guess count/);
    }
    expect((await post({ server: '../../x' })).status).toBe(404);
    expect([400, 404]).toContain((await post({ server: '' })).status);
    expect(files()).toEqual(before);
    expect(resets()).toBe(logged);
  });
  it('still resets a server that is held, once, with its log entry', async () => {
    const logged = resets();
    expect((await post({ server: 'Mail' })).status).toBe(200);
    expect(guessingServers(root)).toEqual([]);
    expect(resets()).toBe(logged + 1);
  });
});
