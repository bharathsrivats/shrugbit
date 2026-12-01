// A held read (connect/probe.ts) leaves a chained entry that says nothing left (AUD21-23, army round 1, 2026-11-21). Two things were
// out of step: the comment said its fingerprint was "that of the word held" while the code writes one constant for every held read
// (the stricter reading, pinned here), and the Ledger said "What left this computer: N entries" counting held entries that its rows
// leave out. Graded on the chain file and on the Ledger page as the person reads it. Made-up data only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { appendEgress, appendHeldRead, type EgressRecord } from '../src/sentinel/policy.js';
import { createUiServer } from '../src/server.js';

const made: string[] = [];
const servers: http.Server[] = [];
afterAll(() => { for (const s of servers) s.close(); for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const GUESS = 'Quillfeatherguess';
const rec = (delivered: string[]): EgressRecord => ({ grant: 'g_made_up', vendor: 'Example App', tool: 'search', delivered, tokens: { delivered: 3, withheld: {}, total: 3, sent: 3 }, sha256: sha(delivered.join('\n')) });

describe('held reads in the record of what left (AUD21-23)', () => {
  it('every held entry carries the same constant fingerprint and nothing of what the app asked or would have got', async () => {
    const root = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-held-count-')), 'vault'); made.push(path.dirname(root));
    addItem({ kind: 'note', text: 'A made-up note about the garden shed.', share: 'personal' }, root);
    appendEgress(root, rec(['The shed is green.']));
    appendHeldRead(root, rec([`${GUESS} one`]));
    appendHeldRead(root, rec([`${GUESS} two`]));
    const raw = fs.readFileSync(sentinelPaths(root).egress, 'utf8');
    const held = raw.split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(e => e.type === 'read-held');
    expect(held.length).toBe(2); // the control: both were written
    for (const e of held) expect(JSON.stringify(e)).toContain(sha('held'));
    expect(raw).not.toContain(GUESS);
    expect(raw).not.toContain(sha(`${GUESS} one`));
    expect(raw).not.toContain(sha(`${GUESS} two`));

    const port: number = await new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const mcpPort: number = await new Promise(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const server = createUiServer({ port, mcpPort, root });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    const page = await new Promise<string>((resolve, reject) => { http.get({ host: '127.0.0.1', port, path: '/ledger', headers: { Host: `127.0.0.1:${port}` } }, res => { let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve(t)); }).on('error', reject); });
    // The count says which entries are held reads, so it agrees with the one row of what left.
    expect(page).toMatch(/What left this computer: 3 entries \(2 of them held reads: nothing was sent, so they are not listed below\)/);
    const table = page.slice(page.indexOf('What left this computer (latest first)'));
    expect((table.match(/<tr>/g) ?? []).length - 1).toBe(1); // one row of what left (the header row aside)
    expect(page).not.toContain(GUESS);
  });
});
