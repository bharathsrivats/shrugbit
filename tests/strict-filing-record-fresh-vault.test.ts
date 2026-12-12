// The strict-filing switch on a brand-new vault (no decision saved yet): turning it off (confirmed) and on again writes its record to the
// decisions chain through appendDecisionRecord, so the log never stands alone; a normal decision saved afterwards must succeed and the
// chain must verify. Before: the raw append made the vault read as damaged ("it is missing") and every later save was refused.
// Simulated vault, loopback only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { loadState, recordUser, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { readChain } from '../src/sentinel/chain.js';
import { createUiServer } from '../src/server.js';
import { freePort } from './helpers/ports.js';

const roots: string[] = [];
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

describe('strict filing on a vault with no saved decision', () => {
  it('off (confirmed) and on again, then a normal decision saves; the chain verifies', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-strict-fresh-')); roots.push(root);
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    const server = createUiServer({ port, mcpPort: port + 1, root });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    try {
      const post = async (p: string, body: unknown) => { const r = await fetch(`${origin}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() as any }; };
      const text = 'Glue the broken kite spar.';
      // A vault with no saved decision: no decisions file, no journal, no chain. (A server that sorted something would already have saved.)
      const paths = sentinelPaths(root);
      for (const f of [paths.state, paths.journal, paths.mark, paths.decisions]) fs.rmSync(f, { force: true });
      expect([paths.state, paths.journal, paths.decisions].map(f => fs.existsSync(f)), 'premise: nothing saved yet').toEqual([false, false, false]);
      expect((await post('/api/tags/strict-filing', { on: false, confirm: 'turn off' })).status).toBe(200);
      // Read at once, before the background sweep that follows can save anything: the record must not stand alone.
      expect(loadState(root).damaged, 'right after the first record').toBeFalsy();
      expect((await post('/api/tags/strict-filing', { on: true })).status).toBe(200);
      expect(loadState(root).damaged, 'right after the second record').toBeFalsy();
      // A normal decision on a note written afterwards (the first decision this vault saves).
      const id = addItem({ kind: 'note', title: 'Kite', text, share: 'personal' }, root).id;
      const key = spanKey(id, text);
      expect(() => recordUser(root, id, key, { tags: ['hobbies'] } as never)).not.toThrow();
      expect(loadState(root).damaged).toBeFalsy();
      const chain = readChain(sentinelPaths(root).decisions);
      expect(chain.brokenAt ?? null).toBeNull();
      expect(chain.entries.filter(e => e.type === 'strict-filing').map(e => (e.data as { on: boolean }).on)).toEqual([false, true]);
    } finally { server.close(); }
  });
});
