// The owner's rule (2026-11-30): a password or code of under 8 letters and digits is not recognised when written with spaces or dashes, so
// the Chest page refuses such a password; anything else that short is kept, as it was before, and the page says what is not caught. Made-up data.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import type http from 'node:http';
import { createUiServer } from '../src/server.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { ensureHome } from '../src/home.js';
import { findChest, needleFor } from '../src/chest/match.js';
import { listChest, shortInChest } from '../src/chest/chest.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';

const freePort = () => new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-short-'));
let ui: http.Server, origin = '', cookie = '';
const add = async (label: string, value: string, kind = 'auto') => { const r = await fetch(`${origin}/api/chest/add`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie }, body: JSON.stringify({ label, value, kind }) }); return { status: r.status, text: await r.text() }; };

beforeAll(async () => {
  ensureHome(root);
  encryptVault(root, { passphrase: 'made up words for this test only' });
  const port = await freePort();
  ui = createUiServer({ port, mcpPort: await freePort(), root, localAuth: true });
  await new Promise<void>(r => ui.listen(port, '127.0.0.1', () => r()));
  origin = `http://localhost:${port}`;
  cookie = `${localCookieName(port)}=${readLocalKey(root)}`;
}, 60_000);
afterAll(() => { ui.close(); fs.rmSync(root, { recursive: true, force: true }); });

describe('short passwords and codes', () => {
  it.each([['Wifi', 'Falcon7', 'password'], ['Wifi', 'Falcon', 'password'], ['Wifi password', 'Falcon7', 'auto']])('%s %s as %s: refused, with the reason, and not kept', async (l, v, k) => {
    const before = listChest(root).length;
    const r = await add(l, v, k);
    expect(r.status).toBe(400);
    expect(r.text).toContain('at least 8 letters and digits');
    expect(r.text).not.toContain(v);
    expect(listChest(root).length).toBe(before);
  });
  it.each([['Wifi', 'Falcon77', 'password'], ['Gate', '48-21-39', 'password'], ['Passport', 'X1234567', 'id']])('%s %s as %s: kept, nothing more said', async (l, v, k) => {
    const r = await add(l, v, k);
    expect(r.status, r.text).toBe(200);
    expect(JSON.parse(r.text).item.short).toBeUndefined();
  });
  it.each([['Diagnosis', 'lupus', 'text', 'text'], ['Diagnosis', 'Type 2', 'text', 'text'], ['House alarm code', '4829', 'auto', 'text'], ['PIN', '48291', 'auto', 'password'], ['Door', '48-29', 'password', 'password']])('%s %s as %s: kept under its own kind, and the reply says it is short', async (l, v, k, kept) => {
    const r = await add(l, v, k);
    expect(r.status, r.text).toBe(200);
    expect(JSON.parse(r.text).item).toMatchObject({ kind: kept, short: true });
  });
  it.each(['For my work project I use 4829, 2 times a day.', 'It takes 4829, 2 fobs.', '1. 4829', 'flat 12, 4829', '4829 (2 tries only)'])('a short code of digits is still held beside another number: %s', async line => {
    // Kept here if no earlier test has: this test stands on its own in any order.
    if (!listChest(root).some(x => x.value === '4829')) expect((await add('House alarm code', '4829')).status).toBe(200);
    const it = listChest(root).find(x => x.value === '4829')!;
    expect(findChest(line, [needleFor(it)]).length).toBeGreaterThan(0);
  });
  it('the rule and the matcher agree: what it lets through without a word is caught spaced out and hyphenated', () => {
    for (const [kind, value] of [['password', 'Falcon77'], ['text', 'Quillons'], ['password', 'ab12cd34'], ['text', 'North Pier 9'], ['password', '48-21-39']] as const) {
      expect(shortInChest(kind, value)).toBeNull();
      const n = needleFor({ id: 'c_000000000001', kind, value });
      const ch = [...value.replace(/[^A-Za-z0-9]/g, '')];
      for (const sep of [' ', '-', '.']) expect(findChest(`It says ${ch.join(sep)} here.`, [n]).length, `${value} ${sep}`).toBeGreaterThan(0);
    }
  });
});
