// "Every read is logged", including when the log cannot be written: an app's read is then refused, never served
// unlogged. Measured end to end on a full disk by scripts/disk-full-check.ts (2026-10-02); this keeps the property in the
// suite with the access log made read-only, which fails the same way a full disk does.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { startFakeOllama } from './helpers/fake-ollama.js';
import { buildVault, makePerson, removeBuiltVaults } from '../scripts/sim-apps.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { loadGrants } from '../src/connect/grants.js';
import { readAccess } from '../src/connect/ledger.js';

describe('a read the log cannot record is not served', () => {
  it('with the access log read-only, get_context and search return no content; with it writable again, they do', async () => {
    const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
    const before = process.env.SHRUGBIT_OLLAMA_URL;
    process.env.SHRUGBIT_OLLAMA_URL = fake.url;
    try {
      const P = makePerson(30, 5, 'A');
      const V = await buildVault(P, 'A', fake);
      const grant = loadGrants(V.root).find(g => g.vendor === 'Everything shareable')!;
      const marker = P.sentences.find(s => s.kind === 'shareable')!.marker;
      const call = async (name: string, args: Record<string, unknown>) => {
        resetRateLimits();
        let text = '';
        try {
          const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, { root: V.root, grant, surface: 'mcp-http' }) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
          if (r.result && !r.result.isError) text = (r.result.content ?? []).map(c => c.text ?? '').join('');
        } catch { /* refused */ }
        return text;
      };
      const log = path.join(V.root, 'access-log.jsonl');
      await call('get_context', { max_tokens: 4000 }); // the first read creates the log
      expect(fs.existsSync(log)).toBe(true);
      const n0 = readAccess(V.root, 100000).length;
      fs.chmodSync(log, 0o444);
      try {
        const ctx = await call('get_context', { max_tokens: 4000 });
        const found = await call('search', { query: marker });
        expect(ctx.length).toBeLessThan(40);
        expect(found).not.toContain(marker);
      } finally { fs.chmodSync(log, 0o600); }
      expect(readAccess(V.root, 100000).length).toBe(n0);
      // Positive control: the same reads are served (and logged) once the log can be written.
      expect((await call('get_context', { max_tokens: 4000 })).length).toBeGreaterThan(40);
      expect(readAccess(V.root, 100000).length).toBeGreaterThan(n0);
    } finally {
      process.env.SHRUGBIT_OLLAMA_URL = before;
      await fake.close();
      removeBuiltVaults();
    }
  }, 120_000);
});
