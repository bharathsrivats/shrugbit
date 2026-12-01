// No page of the app makes an unqualified promise in the one word that sounds like a promise: the pages state what Shrugbit's checks do and what they measured, and the Iron Chest
// page says where its protection ends. This reads the served pages (scripts included, so toasts count) and the page source
// files (comment lines excluded), and the one unscoped promise on the Iron Chest page is held to its recorded scope.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-wording-'));
fs.writeFileSync(path.join(root, 'practice-vault.json'), '{"v":1}\n');
// The word is built from two halves so this file does not itself contain it.
const WORD = new RegExp('guar' + 'antee', 'i');
const PAGES = ['/', '/tour', '/me', '/import', '/profile', '/chest', '/share', '/vault', '/demo', '/tags', '/ask', '/wishlist', '/ledger', '/recall', '/guard', '/verify', '/market', '/check', '/phone'];
let server: http.Server;
let base = '';
beforeAll(async () => {
  const port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
  base = `http://127.0.0.1:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });

describe('no page uses the promise word', () => {
  it('none of the served pages, scripts included, uses the word or its past form', async () => {
    const bad: string[] = [];
    let seen = 0;
    for (const p of PAGES) {
      const r = await fetch(`${base}${p}`, { headers: { Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' } });
      const body = await r.text();
      if (r.status === 200) seen++;
      const m = WORD.exec(body);
      if (m) bad.push(`${p}: "${body.slice(Math.max(0, m.index - 40), m.index + 40).replace(/\s+/g, ' ')}"`);
    }
    expect(seen, 'pages that loaded').toBeGreaterThanOrEqual(PAGES.length - 3);
    expect(bad).toEqual([]);
  });
  it('none of the page source files writes the word outside a comment', () => {
    const dir = path.join(__dirname, '..', 'src', 'ui');
    const bad: string[] = [];
    for (const f of fs.readdirSync(dir).filter(n => n.endsWith('.ts'))) {
      fs.readFileSync(path.join(dir, f), 'utf8').split('\n').forEach((line, i) => {
        if (/^\s*(\/\/|\/\*|\*)/.test(line)) return;
        if (WORD.test(line)) bad.push(`${f}:${i + 1}`);
      });
    }
    expect(bad).toEqual([]);
  });
  it('the Iron Chest page names its protection, and saving an item does not promise "ever" without its scope', async () => {
    const html = await (await fetch(`${base}/chest`, { headers: { Accept: 'text/html', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' } })).text();
    expect(html).toContain('<h2>How this is protected</h2>');
    expect(html).not.toMatch(/will ever receive/);
    expect(html).toMatch(/in any form its check recognises/);
    expect(html).toMatch(/What it cannot catch/);
  });
});
