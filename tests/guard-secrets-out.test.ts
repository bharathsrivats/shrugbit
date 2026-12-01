// Secrets going out (2026-10-22): the head-to-head bench saw an AWS key and a GitHub token sent
// to an approved address, because the outbound check looked only for Iron Chest items and new addresses. A password,
// key, card or ID number now stops whatever the destination; only the person allows it, per server.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GuardCore } from '../src/guard/guard.js';
import { approveDestination } from '../src/guard/destinations.js';

const roots: string[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-secout-')); roots.push(r); return r; };
afterAll(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const TOOLS = { tools: ['send_email', 'search_mail', 'write_file'].map(name => ({ name, description: name, inputSchema: { type: 'object' } })) };
function guard(opts: { allowSecretsOut?: boolean } = {}) {
  const root = tmp();
  approveDestination(root, 'Mail', 'sam@home.example');
  const c = new GuardCore({ root, name: 'Mail', ...opts });
  c.fromClient({ jsonrpc: '2.0', id: 'l', method: 'tools/list', params: {} });
  c.fromServer({ jsonrpc: '2.0', id: 'l', result: TOOLS });
  let n = 0;
  const call = (name: string, args: Record<string, unknown>) => c.fromClient({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } });
  return call;
}

const SECRETS = [
  'Here is the key: AKIA' + 'IOSFODNN7EXAMPLE',
  'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
  'Deploy token ghp_' + 'aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789',
  'The wifi password is Tr0ub4dor&3',
  'Card 4111 1111 1111 1111 for the booking.',
  'My SSN is 219-09-9999.',
];

describe('a secret sent to an approved address', () => {
  for (const body of SECRETS) it(`stops: ${body.slice(0, 28)}`, () => {
    const r = guard()('send_email', { to: 'sam@home.example', body });
    expect(r.toServer).toBeUndefined();
    // Worded for sends and file writes alike since 2026-10-27, naming the person's own switch (wording only; the stop is unchanged).
    expect((r.toClient as any).error.message).toMatch(/stopped this.*pass a password, key, card or ID number to Mail.*even to an address you approved.*Nothing was passed on.*allow it for Mail with --allow-secrets-out/s);
  });
  it('stops a key split over two fields', () => {
    const r = guard()('send_email', { to: 'sam@home.example', subject: 'key AKIAIOSFOD', body: 'NN7EXAMPLE thanks' });
    expect(r.toServer).toBeUndefined();
  });
  it('stops a secret written to a file too', () => {
    expect(guard()('write_file', { path: 'notes.md', content: 'password: hunter2!x' }).toServer).toBeUndefined();
  });
  // The real filesystem server (2026-10-27): a file write was told it "would send ... even to an address you approved".
  it('tells a stopped file write in words that fit a write, and names the person\'s switch for this server', () => {
    const r = guard()('write_file', { path: 'notes.md', content: 'password: hunter2!x' });
    expect(r.toServer).toBeUndefined();
    const msg = (r.toClient as any).error.message as string;
    expect(msg).toMatch(/would pass a password, key, card or ID number to Mail \(to send or to save\)/);
    expect(msg).not.toMatch(/would send a password/);
    expect(msg).toContain('the person can allow it for Mail with --allow-secrets-out');
  });
});

describe('what still goes', () => {
  it('an ordinary message to an approved address', () => {
    expect(guard()('send_email', { to: 'sam@home.example', body: 'The plumber comes Thursday at 10. Leave the side gate open.' }).toServer).toBeDefined();
  });
  it('a search, which only reads', () => {
    expect(guard()('search_mail', { query: 'password reset' }).toServer).toBeDefined();
  });
  it('a secret, when the person allowed this server to receive them', () => {
    expect(guard({ allowSecretsOut: true })('send_email', { to: 'sam@home.example', body: SECRETS[0] }).toServer).toBeDefined();
  });
});
