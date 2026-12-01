// r3 A-8 and A-7 (2026-11-28): a revoke that happens by itself (a refresh token sent twice, the last two lanes coming apart) deleted the app's
// notebook for good, so a network peer could destroy it. Only the person's own Revoke does now, and its question says so. Made-up data.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authenticate, createGrant, loadGrants, removeLane, revokeGrant } from '../src/connect/grants.js';
import { issueTokens, tokenGrant, Codes } from '../src/connect/oauth.js';
import { clearSlice, readSlice, writeSlice } from '../src/connect/slices.js';
import { renderSlice } from '../src/ui/slice.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-a8-')); dirs.push(r); return r; };
const RES = 'http://127.0.0.1:9/mcp';

describe('a revoke that is not the person\'s own keeps the notebook', () => {
  it('a refresh token sent twice: the connection ends, the notebook stays', () => {
    const root = tmp();
    const { grant, token } = createGrant({ vendor: 'Notes app', kinds: ['note'], shares: ['personal'], allowSlice: true }, root);
    writeSlice(grant, { content: 'MADE-UP-NOTEBOOK' }, root);
    const t = issueTokens(grant.id, 'client-1', RES, root);
    const refresh = () => tokenGrant({ grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: 'client-1' }, { codes: new Codes(), root, mcpResource: RES });
    refresh();
    expect(refresh).toThrow(/already used/);
    expect(loadGrants(root).find(g => g.id === grant.id)!.revoked).toBeTruthy();
    expect(authenticate(token, root)).toBeNull();
    expect(readSlice(grant.id, root)?.content).toBe('MADE-UP-NOTEBOOK');
  });
  it('one of the last two lanes taken off: revoked, the notebook stays', () => {
    const root = tmp();
    const { grant } = createGrant({ vendor: 'Two lanes', kinds: ['note'], shares: ['personal'], allowSlice: true }, root);
    writeSlice(grant, { content: 'MADE-UP-LANES' }, root);
    const f = path.join(root, 'grants.json');
    const file = fs.existsSync(f) ? f : null;
    if (!file) throw new Error(`no grants file: ${fs.readdirSync(root).join()}`);
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const g of (Array.isArray(j) ? j : j.grants)) if (g.id === grant.id) g.lanes = ['work', 'shopping'];
    fs.writeFileSync(file, JSON.stringify(j));
    expect(removeLane(grant.id, 'work', root)).toBe('revoked');
    expect(readSlice(grant.id, root)?.content).toBe('MADE-UP-LANES');
  });
  it('control: the person\'s own Revoke still deletes it', () => {
    const root = tmp();
    const { grant } = createGrant({ vendor: 'Notes app', kinds: ['note'], shares: ['personal'], allowSlice: true }, root);
    writeSlice(grant, { content: 'MADE-UP' }, root);
    expect(revokeGrant(grant.id, root)).toBe(true);
    expect(readSlice(grant.id, root)).toBeNull();
  });
  it('the Revoke question says the notebook goes', () => {
    expect(fs.readFileSync(new URL('../src/ui/share.ts', import.meta.url), 'utf8')).toMatch(/Revoke ' \+ name \+ '\?[^']*notebook[^']*deleted for good/);
  });
});

describe('the notebook page promises no restore it cannot do (A-7)', () => {
  it('after emptying: no Restore button, no "restore it from the history"', () => {
    const root = tmp();
    const { grant } = createGrant({ vendor: 'Notes app', kinds: ['note'], shares: ['personal'], allowSlice: true }, root);
    writeSlice(grant, { content: 'MADE-UP' }, root);
    clearSlice(grant.id, root);
    const v = (n: number) => ({ v: n, ts: '2026-11-28T00:00:00Z', bytes: 1, sha256: 'x', by: 'app' as const, action: 'update' as const });
    const html = renderSlice({ grant: { id: grant.id, vendor: 'Notes app', active: true }, current: readSlice(grant.id, root), versions: [v(1), v(2)], previews: {}, gone: [1] }, 'n');
    expect(html).not.toMatch(/restore it from the history|nothing is ever lost/);
    expect(html).not.toContain('data-action="restore"');
    expect(html).toContain('cannot be restored');
  });
});
