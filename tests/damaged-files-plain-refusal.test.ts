// When the list of connections or the Iron Chest file cannot be read (2026-11-06, cross-surface runs on 3 surfaces), Shrugbit already
// refused everything, but said so as a bare 500 "internal error" (phone: an empty 500) or a protocol "Internal error", and for the
// chest it never told the app anything. Now the refusal is in words: a 503 at the door that says the person must repair it, and for
// a missing chest a protocol refusal that says nothing about what the chest holds. The damaged file is never written over.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { addChestItem } from '../src/chest/chest.js';
import { encryptVault, forgetRoot, unlock } from '../src/secure/vault-fs.js';
import { ConnectionsDamaged, createGrant, loadGrants } from '../src/connect/grants.js';
import { startMcpHttp } from '../src/connect/mcp-http.js';
import { resetRateLimits } from '../src/connect/mcp.js';

const PASS = 'damaged files, test passphrase';
const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });

async function setUp() {
  resetRateLimits();
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-damaged-')); made.push(root);
  addItem({ kind: 'note', text: 'The dentist is on Thursday at ten.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: PASS });
  unlock(root, PASS);
  addChestItem({ label: 'Door code', kind: 'id', value: 'QX7741-CANARY-2290' }, root);
  const { token } = createGrant({ vendor: 'Assistant', kinds: ['note'], shares: ['personal'] }, root);
  const s = await startMcpHttp({ port: 0, root }); servers.push(s.server);
  const call = async (method: string, params: unknown = {}) => {
    const r = await fetch(`http://127.0.0.1:${s.port}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    return { status: r.status, text: await r.text() };
  };
  return { root, call };
}

describe('a list of connections that cannot be read', () => {
  it('every app is refused in words, and the damaged file is not written over', async () => {
    const { root, call } = await setUp();
    expect((await call('tools/list')).status).toBe(200);
    const file = path.join(root, 'grants.json');
    const whole = fs.readFileSync(file);
    fs.writeFileSync(file, whole.subarray(0, Math.floor(whole.length / 2)));
    const cut = fs.readFileSync(file);
    const r = await call('tools/list');
    expect(r.status).toBe(503);
    expect(r.text).toMatch(/cannot check which apps are connected/);
    expect(r.text).not.toMatch(/internal error/i);
    expect(() => loadGrants(root)).toThrow(ConnectionsDamaged);
    expect(() => createGrant({ vendor: 'Another', kinds: ['note'], shares: ['personal'] }, root)).toThrow();
    expect(fs.readFileSync(file).equals(cut)).toBe(true);
  }, 60_000);
});

describe('an Iron Chest file that is missing', () => {
  it('the app is told in plain words that nothing is shared, with nothing about the chest', async () => {
    const { root, call } = await setUp();
    forgetRoot(root); unlock(root, PASS);
    fs.rmSync(path.join(root, 'chest', 'chest.json'));
    const r = await call('tools/call', { name: 'get_context', arguments: {} });
    expect(r.text).toMatch(/cannot check its protections right now, so it shares nothing/);
    expect(r.text).not.toMatch(/internal error/i);
    expect(r.text).not.toMatch(/chest|QX7741|CANARY/i);
    expect(r.text).not.toContain('dentist');
  }, 60_000);
});
