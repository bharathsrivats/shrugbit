// A page that fails while rendering must say so (500 and a reason), never answer 200 with an empty body.
import { it, expect, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';

vi.mock('../src/ui/ledger.js', async orig => ({ ...(await orig<typeof import('../src/ui/ledger.js')>()), renderLedger: () => { throw new Error('planted render failure'); } }));

it('a render failure is a 500 with an error body, and is written to the server log', async () => {
  const { createUiServer } = await import('../src/server.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-page-errors-'));
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const r = await fetch(`http://localhost:${port}/ledger`);
  expect(r.status).toBe(500);
  expect(await r.json()).toEqual({ error: 'internal error' });
  expect(logged.mock.calls.flat().join(' ')).toContain('planted render failure');
  logged.mockRestore();
  server.close();
});
