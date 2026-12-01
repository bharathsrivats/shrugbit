// Where a phone line sits, in words (2026-10-10). The Tags page's phone card showed each line with its note's title and area
// in brackets; a one-line note's title is the line itself, so the card read "Maple & Pine delivery desk: (510) 555-0142,
// weekdays 9 to 5. (Maple & Pine delivery desk: (510) 555-0142, weekdays 9 to 5., Shopping)". Found walking the page in a
// browser. The server now says where the line sits: the area alone, or the title too when the title adds something.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { addItem } from '../src/context/vault.js';
import { recordModel, spanKey } from '../src/sentinel/state.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-review-phones-where-'));
let server: http.Server;
let port = 0;
const post = (p: string, body: unknown) => new Promise<any>((res, rej) => {
  const data = JSON.stringify(body);
  const r = http.request({ host: '127.0.0.1', port, path: p, method: 'POST', headers: { Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'Content-Type': 'application/json' } }, x => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => res(JSON.parse(b))); });
  r.on('error', rej); r.write(data); r.end();
});
beforeAll(async () => {
  const line = (text: string, title: string | undefined, silo: string, sub: string) => {
    const f = addItem({ kind: 'note', ...(title ? { title } : {}), text, share: 'personal' }, root);
    recordModel(root, f.id, [{ key: spanKey(f.id, text), silo, sub, margin: 0.9, flag: 'ok' } as never], { model: 'embed:test', prompt: 'p' });
  };
  line('Maple & Pine delivery desk: (510) 555-0142, weekdays 9 to 5.', undefined, 'shopping', 'orders');
  line('Call the plumber Ravi on 510-555-0123 about the leak.', 'Contractors', 'other', 'misc');
  port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  server = createUiServer({ port, mcpPort: port + 1, root, autoSweep: false });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server.close(); });

describe('the phone card says where each line sits', () => {
  it('a one-line note: its area alone; a titled note: its title and area', async () => {
    const phones = (await post('/api/review/list', {})).phones as Array<{ text: string; where: string }>;
    const where = Object.fromEntries(phones.map(p => [p.text.slice(0, 12), p.where]));
    expect(where).toEqual({ 'Maple & Pine': 'Shopping', 'Call the plu': 'in "Contractors", Other' });
  });
  it('the page shows those words, not the title and area as they were', async () => {
    const html = await new Promise<string>((res, rej) => http.get({ host: '127.0.0.1', port, path: '/tags', headers: { Host: `127.0.0.1:${port}` } }, x => { let b = ''; x.on('data', d => { b += d; }); x.on('end', () => res(b)); }).on('error', rej));
    expect(html).toContain("esc(l.where || l.area)");
    expect(html).not.toContain("esc(l.title) + ', ' + esc(l.area)");
  });
});
