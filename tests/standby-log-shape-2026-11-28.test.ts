// cov2 F2 (2026-11-28): a server holding the pack key could write any field type and size into the Mac's access log (the chain proves
// order and integrity, not the shape of each entry), and one entry with a number for a vendor made the Ledger's words throw. The download
// was also unbounded. Made-up key and entries; nothing connects anywhere.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sealLogLine, newPackKey } from '../src/standby/seal.js';
import { mergeServerLog, readsFile } from '../src/standby/log.js';
import { canonical, sha256 } from '../src/sentinel/canon.js';
import { GENESIS } from '../src/sentinel/chain.js';
import { readAccess } from '../src/connect/ledger.js';
import { accessWords } from '../src/ui/access-words.js';
import { MAX_LOG_BYTES, sshWire } from '../src/standby/sync.js';
import { spawnRun, type Run } from '../src/backup-server/transport.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const mac = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-logshape-')); dirs.push(d); return d; };
const key = newPackKey();
const forge = (datas: unknown[]) => {
  let prev = GENESIS; const lines: string[] = []; let last: { seq: number; h: string } | null = null;
  datas.forEach((data, i) => {
    const b = { seq: i + 1, ts: '2026-11-28T10:00:00.000Z', type: 'standby-read', data, prev };
    const h = sha256(canonical(b)); lines.push(sealLogLine(key, JSON.stringify({ ...b, h }))); prev = h; last = { seq: i + 1, h };
  });
  return { log: `${lines.join('\n')}\n`, anchor: sealLogLine(key, JSON.stringify(last)) };
};
const GOOD = { slot: 'sb_AbCdEfGhIjKlMnOp', vendor: 'Example App', tool: 'get_context', ids: ['sha256 0123456789abcdef'], bytes: 120, outcome: 'ok', copy: 3 };
const BAD = [
  { ...GOOD, vendor: 5 },
  { ...GOOD, ids: 'notanarray' },
  { ...GOOD, vendor: 'A'.repeat(200_000) },
  { ...GOOD, outcome: 'granted' },
  { ...GOOD, slot: 'g_someoneElsesGrant' },
  { ...GOOD, bytes: -1 },
  { ...GOOD, tool: 'x'.repeat(5000) },
  { ...GOOD, detail: { html: '<script>1</script>' } },
  { ...GOOD, ids: Array.from({ length: 5000 }, (_, i) => `doc-${i}`) },
  { ...GOOD, vendor: 'line\nbreak' },
  'just a string',
];

describe('the server log taken back into the Mac', () => {
  it('drops every malformed entry with a count, keeps the good ones, and the Ledger words never throw', () => {
    const root = mac();
    const { log, anchor } = forge([GOOD, ...BAD, { ...GOOD, tool: 'search' }]);
    const r = mergeServerLog(root, 'srv', log, anchor, key, null);
    expect(r.report).toMatchObject({ ok: true, imported: 2, dropped: BAD.length, chainOk: true });
    expect(r.state?.seq).toBe(BAD.length + 2); // the chain position still moves past the dropped entries
    const acc = readAccess(root).filter(a => (a.detail ?? '').includes('standby copy'));
    expect(acc.length).toBe(2);
    for (const a of acc) { expect(typeof a.vendor).toBe('string'); expect(() => accessWords(a, () => null)).not.toThrow(); }
    expect(fs.statSync(readsFile(root)).size).toBeLessThan(20_000); // the 200 KB vendor never reached the disk
  });
  it('a log larger than the cap is refused whole by the real wire, whatever the server sends', async () => {
    // The real spawnRun, with a local program standing in for ssh that prints more than the cap. Nothing connects.
    const big = MAX_LOG_BYTES + 1024;
    const run: Run = (_cmd, _args, input, opts) => spawnRun(process.execPath, ['-e', `process.stdout.write(Buffer.alloc(${big}, 97))`], input, opts);
    const w = sshWire({ ip: '203.0.113.10', keyFile: '/h/b/id', knownHostsFile: '/h/b/known' }, run);
    await expect(w.downloadLog('standby-log.jsonl')).rejects.toThrow(/larger than this Mac takes back/);
  });
  it('the real runner stops the program once the answer passes the cap, keeping none of it in memory', async () => {
    const r = await spawnRun(process.execPath, ['-e', 'process.stdout.write(Buffer.alloc(4 * 1024 * 1024, 97))'], undefined, { maxOut: 1024 });
    expect(r.code).toBeNull();
    expect(r.stdout.length).toBe(0);
    expect(r.stderr).toMatch(/^too large/);
  });
});
