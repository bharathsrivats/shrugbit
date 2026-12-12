// Lock screen walk: the navigation beside "Shrugbit is locked" said "nothing in it yet" for the Chest and "no wishes
// yet" for Market, which a locked vault cannot know (the notes, Guard, Proofs and Apps marks already said they could not be read).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { forgetRoot, registerRoot } from '../src/secure/vault-fs.js';
import { createUiServer } from '../src/server.js';
import { listenInRange } from './helpers/lane-ports.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-locked-marks-'));
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); forgetRoot(root); fs.rmSync(root, { recursive: true, force: true }); });

describe('the marks beside a locked page', () => {
  it('state nothing about what the vault holds', async () => {
    registerRoot(root);
    addItem({ kind: 'note', text: 'A sample note.', share: 'personal' }, root);
    const { server, port } = await listenInRange(p => createUiServer({ port: p, mcpPort: 4123, root }));
    servers.push(server);
    const origin = `http://localhost:${port}`;
    const post = (route: string, body: unknown) => fetch(`${origin}${route}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body) });
    const pass = 'lantern pickle orbit meadow';
    expect((await post('/api/vault/encrypt', { keychain: false, passphrase: pass, again: pass })).status).toBe(200);
    expect((await post('/api/vault/lock', {})).status).toBe(200);
    const res = await fetch(`${origin}/`);
    const html = await res.text();
    expect(html).toContain('Shrugbit is locked');
    expect(html).not.toMatch(/nothing in it yet|no wishes yet|no notes yet|nothing waits|connected</);
    expect(html).toContain('could not be read');
  }, 60_000);
});
