// Conformance, docs/SPEC.md sections 8, 10 and 11: what Shrugbit refuses on the way in. An import refuses a link inside a zip;
// the Iron Chest never opens IDs, accounts, phones, emails, addresses or passwords to questions; the profile is not drafted
// when its second opinion cannot run. Sample data only; each test has its own folder and its own stand-in model server.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { parseImport, writeZip, type VirtualFile } from '../../src/import/index.js';
import { encryptVault } from '../../src/secure/vault-fs.js';
import { addChestItem, setChestAsk, type ChestItem } from '../../src/chest/chest.js';
import { compileProfile } from '../../src/profile/compile.js';

const te = new TextEncoder();
const tmpRoot = (name: string): string => fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-conf-${name}-`));
const file = (p: string, s: string): VirtualFile => ({ path: p, data: te.encode(s) });
const bodies = (docs: Array<{ body: string }>): string => docs.map(d => d.body).join('\n');

/** A zip whose entry `name` is marked, in its central directory record, as a symbolic link made on the given host system. */
function zipWithLink(name: string, host: number): Uint8Array {
  const z = Buffer.from(writeZip([file('keep.md', 'MARKER-KEEP-1180 the bike needs new brake pads.'), file(name, 'MARKER-LINK-7702 ../../outside/secrets.md')], { date: new Date('2026-09-01T00:00:00Z') }));
  const sig = Buffer.from([0x50, 0x4b, 0x01, 0x02]);
  for (let at = z.indexOf(sig); at >= 0; at = z.indexOf(sig, at + 4)) {
    const len = z.readUInt16LE(at + 28);
    if (z.subarray(at + 46, at + 46 + len).toString('utf8') !== name) continue;
    z.writeUInt16LE((host << 8) | 20, at + 4); // version made by: the host system in the high byte
    z.writeUInt32LE(((0o120777 << 16) >>> 0), at + 38); // external attributes: a symbolic link, rwx for all
    return new Uint8Array(z);
  }
  throw new Error('entry not found');
}

describe('S8-5: an import refuses a symbolic link inside a zip', () => {
  it('a link made on a Unix system is skipped and named; the ordinary file beside it is read', () => {
    const r = parseImport({ zip: zipWithLink('link.md', 3) });
    expect(bodies(r.docs)).toContain('MARKER-KEEP-1180');
    expect(bodies(r.docs)).not.toContain('MARKER-LINK-7702');
    expect(r.skippedFiles.some(f => f.path === 'link.md' && /link/.test(f.reason))).toBe(true);
  });
});

describe('S10-8: IDs, accounts, phones, emails, addresses and passwords are never askable', () => {
  const NEVER: Array<[ChestItem['kind'], string]> = [
    ['id', 'K7Q4419ZX2'], ['account', 'GB29 NWBK 6016 1331 9268 19'], ['phone', '+1 415 555 0142'],
    ['email', 'sample.person@example.com'], ['address', '1200 Sample Street, Springfield, OR 97405'], ['password', 'correct-horse-77-battery'],
  ];
  const ASK = { name: 'a sample question', limit: 3 };

  it('each of the six kinds is refused when added with a question, and when a question is opened on it later', () => {
    const root = tmpRoot('askable');
    encryptVault(root, { keychain: false, passphrase: 'a long enough sample passphrase' });
    for (const [kind, value] of NEVER) {
      expect(() => addChestItem({ label: `Sample ${kind}`, kind, value, ask: ASK }, root), kind).toThrow(/only amounts, numbers, dates and plain text/);
      const it = addChestItem({ label: `Sample ${kind}`, kind, value }, root);
      expect(() => setChestAsk(it.id, { ...ASK, name: `question ${kind}` }, root), kind).toThrow(/only amounts, numbers, dates and plain text/);
    }
    // The control: an amount may be opened.
    const pay = addChestItem({ label: 'Pay', kind: 'money', value: '$184,500' }, root);
    expect(setChestAsk(pay.id, { ...ASK, name: 'annual income' }, root).ask?.name).toBe('annual income');
  });
});

describe('S11-3: if the profile\'s second opinion cannot run, nothing is drafted', () => {
  it('a privacy check that fails (the model server answers it with an error) stops the draft before the drafting call', async () => {
    let drafts = 0;
    const server = http.createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', c => chunks.push(c as Buffer));
      req.on('end', () => {
        const send = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
        if (req.url !== '/api/chat') return send(404, { error: 'not found' });
        const body = JSON.parse(Buffer.concat(chunks).toString() || '{}') as { format?: { properties?: Record<string, { items?: { properties?: Record<string, unknown> } }> } };
        if (body.format?.properties?.items?.items?.properties?.label) return send(500, { error: 'the second opinion is not available' });
        drafts++;
        return send(200, { message: { content: JSON.stringify({ facts: ['MARKER-DRAFTED-4410'], preferences: [], rules: [], skills: [], flags: [] }) } });
      });
    });
    await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r()));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const root = tmpRoot('screen');
      await expect(compileProfile('I mostly cook vegetarian food. I like short answers.', root, { model: 'sample-model', ep: { url, local: true, remoteAllowed: false } })).rejects.toThrow();
      expect(drafts).toBe(0);
    } finally { server.close(); }
  });
});
