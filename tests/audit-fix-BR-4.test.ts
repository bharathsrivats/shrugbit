// BR-4 (audit 2026-11-19): the app's Back up button (`/api/backup`) checked only the passphrase's type and length, so "password1234"
// sealed a backup, while the command line refuses it. The backup file is what a thief copies and guesses at offline. The route now uses
// the same rule as the command line and says why; nothing is sealed and nothing is logged as a backup.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';
import { readAccess } from '../src/connect/ledger.js';
import { createUiServer } from '../src/server.js';
import { listenInRange } from './helpers/lane-ports.js';

const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) { forgetRoot(d); fs.rmSync(d, { recursive: true, force: true }); } });

describe('BR-4: the Back up button refuses a weak passphrase', () => {
  it('common, run-based or repeated passphrases of 12 or more characters are refused with the reason; a strong one still works', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-fix-br4-'));
    made.push(root);
    registerRoot(root);
    addItem({ kind: 'note', text: 'A made-up note for the backup test.', share: 'personal' }, root);
    const { server, port } = await listenInRange(p => createUiServer({ port: p, mcpPort: 4123, root }));
    servers.push(server);
    const origin = `http://localhost:${port}`;
    const send = async (body: unknown) => {
      const r = await fetch(`${origin}/api/backup`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
      const text = await r.text();
      let json: Record<string, unknown> = {};
      try { json = JSON.parse(text); } catch { /* not JSON */ }
      return { status: r.status, text, json };
    };
    for (const weak of ['password1234', 'qwertyuiop12', '123456789012', 'abcabcabcabc', 'shrugbit2026!']) {
      const r = await send({ passphrase: weak });
      expect(r.status, weak).toBe(400);
      expect(r.json.b64, weak).toBeUndefined();
      expect(r.text).toMatch(/Nothing was saved/);
      expect(r.text.includes(weak)).toBe(false);
    }
    expect(readAccess(root).filter(e => e.action === 'backup').length, 'no refused backup is logged as made').toBe(0);
    const ok = await send({ passphrase: 'lantern pickle orbit meadow' });
    expect(ok.status, ok.text.slice(0, 200)).toBe(200);
    expect(typeof ok.json.b64).toBe('string');
  }, 120_000);
});
