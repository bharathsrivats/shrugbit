// Lines held back only for a phone number, filed with one tap (2026-10-10). A line a rule locks is never
// asked about, and of 29 everyday lines the rules locked for three test people, 21 were the numbers of shops, services and
// colleagues: releasing them meant opening each note. The Tags page now lists every line whose only lock is a phone number,
// with the area the sorter put it in; the person keeps any personal one private and files the rest with one tap. A line with
// any other lock (a clinic's number about MRI results), a secret, or a private area of its own is not listed, and a request
// that names one anyway files nothing.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem } from '../src/context/vault.js';
import { recordModel, spanKey } from '../src/sentinel/state.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';

const LINES: Record<string, [string, string, string]> = {
  pizza: ["Joe's Pizza: 510-555-0199, open till 11.", 'shopping', 'orders'],
  plumber: ['Call the plumber Ravi on 510-555-0123 about the leak.', 'other', 'misc'],
  clinic: ['Clinic 510-555-0100 for the MRI results.', 'health', 'care'],
};
// Each case gets its own vault and server, so neither leans on what the other did (the shuffled-order gate, 2026-10-10).
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); });
async function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-review-phones-'));
  const ids: Record<string, string> = {};
  for (const [name, [text, silo, sub]] of Object.entries(LINES)) {
    const f = addItem({ kind: 'note', title: name, text, share: 'personal' }, root);
    ids[name] = f.id;
    recordModel(root, f.id, [{ key: spanKey(f.id, text), silo, sub, margin: 0.9, flag: 'ok' } as never], { model: 'embed:test', prompt: 'p' });
  }
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  const server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
  servers.push(server);
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  const post = (p: string, body: unknown) => new Promise<any>((res, rej) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json' } }, x => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => res(JSON.parse(b))); });
    r.on('error', rej); r.write(data); r.end();
  });
  const context = async (silos: string[]) => {
    resetRateLimits();
    const g = createGrant({ vendor: `App ${silos.join(' ')} ${Math.random()}`, kinds: [...KINDS], shares: ['personal'], silos: silos as never }, root).grant;
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: { max_tokens: 50000 } } }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as { result: { content: Array<{ text: string }> } };
    return r.result.content[0].text;
  };
  return { ids, post, context };
}

describe('lines held back only for a phone number', () => {
  it('are listed with the area the sorter put them in; a line with another lock is not', async () => {
    const v = await setup();
    expect(await v.context(['shopping', 'other'])).not.toContain("Joe's Pizza");
    const r = await v.post('/api/review/list', {});
    const listed = (r.phones as Array<{ title: string; area: string }>).map(p => `${p.title}: ${p.area}`).sort();
    expect(listed).toEqual(['pizza: Shopping', 'plumber: Other']);
  });
  it('one tap files them; a forged request for the clinic line files nothing more', async () => {
    const v = await setup();
    const lines = [...['pizza', 'plumber', 'clinic'].map(n => ({ fileId: v.ids[n], key: spanKey(v.ids[n], LINES[n][0]) }))];
    expect((await v.post('/api/review/file-phones', { lines })).filed).toBe(2);
    const shop = await v.context(['shopping']);
    expect(shop).toContain("Joe's Pizza: 510-555-0199");
    expect(shop).not.toContain('Clinic');
    expect(await v.context(['health'])).not.toContain('MRI');
    expect((await v.post('/api/review/list', {})).phones).toEqual([]);
  });
});
