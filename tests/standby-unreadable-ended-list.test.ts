// Audit round 1 of 4b0c4c3 (2026-11-26), findings 1 to 3. Made-up data only; an in-memory wire stands in for SSH, and finding 3 runs
// the real ssh wire's commands in a local shell against a temporary folder.
//  1 (P1): this computer's list of ended connections is there but cannot be read. A connection revoked on the Mac must still reach the
//    server's ended list, and a live one must be held there (access removed, never kept); the tick must not die.
//  2 (P2): in that same state, with a pending panic mark, `standby remove` and `standby off` must still work.
//  3 (P2): a numbered copy is never written over, even when another send takes the number between the list and the rename.
import { describe, it, expect, afterAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createGrant, revokeGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { addSlot, loadStandby, pushNow, standbyOn, standbyTellAtNextOpening, startStandbySync, sshWire, type StandbyWire } from '../src/standby/sync.js';
import { runStandby } from '../src/standby/command.js';
import type { Run } from '../src/backup-server/transport.js';

const KDF = { t: 1, m: 8192, p: 1 };
const dirs: string[] = [];
afterAll(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex');
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };

let listFile = '';
const before = process.env.SHRUGBIT_REVOKED_FILE;
beforeEach(() => { listFile = path.join(tmp('sb-ul-list-'), 'revoked.jsonl'); process.env.SHRUGBIT_REVOKED_FILE = listFile; });
afterEach(() => { if (before === undefined) delete process.env.SHRUGBIT_REVOKED_FILE; else process.env.SHRUGBIT_REVOKED_FILE = before; });
/** The list is there and cannot be read (a folder where the file should be: EISDIR on read). */
const breakList = () => { const d = path.join(path.dirname(listFile), 'as-folder'); fs.mkdirSync(d); process.env.SHRUGBIT_REVOKED_FILE = d; };

async function world() {
  const root = path.join(tmp('sb-ul-mac-'), 'vault');
  const inDir = path.join(tmp('sb-ul-srv-'), 'standby');
  const wire: StandbyWire = {
    async upload(n, d) { fs.mkdirSync(inDir, { recursive: true }); fs.writeFileSync(path.join(inDir, n), d); },
    async sha256(n) { return sha(fs.readFileSync(path.join(inDir, n))); },
    async rename(a, b, o) { if (o?.noClobber && fs.existsSync(path.join(inDir, b))) throw new Error('exists'); fs.renameSync(path.join(inDir, a), path.join(inDir, b)); },
    async remove(n) { fs.rmSync(path.join(inDir, n), { force: true }); },
    async list() { try { return fs.readdirSync(inDir); } catch { return []; } },
    async downloadLog() { return null; },
    async rotateLog() { /* not used */ },
  };
  addItem({ kind: 'note', text: 'Vault for the unreadable ended list test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'unreadable ended list mac passphrase' });
  const mk = (v: string) => createGrant({ vendor: v, kinds: [...KINDS], shares: ['personal', 'public'], silos: ['style'] }, root).grant;
  const a = mk('Made-up App A'); const b = mk('Made-up App B');
  const sa = addSlot(root, a.id, 'App A on my phone'); const sb = addSlot(root, b.id, 'App B on my phone');
  await standbyOn(root, 'standby unreadable list passphrase', 'made-up-host', wire, new Date(), KDF);
  const told = () => JSON.parse(fs.readFileSync(path.join(inDir, 'standby-revoked.json'), 'utf8')) as { revoked: string[]; paused: string[] };
  return { root, inDir, wire, a, b, sa, sb, told };
}

describe('the list of ended connections is there but cannot be read', () => {
  it('finding 1: a revoke on the Mac reaches the server, the live connection is held there, and the tick succeeds', async () => {
    const w = await world();
    revokeGrant(w.a.id, w.root);
    breakList();
    const sync = startStandbySync(w.root, () => w.wire, { every: 3_600_000, revokeEvery: 3_600_000 });
    try { await sync.tickNow(); } finally { sync.stop(); }
    const s = loadStandby(w.root);
    expect(s.removed).toContain(w.sa.id);           // ended for ever: the Mac's own list says revoked
    expect(s.paused).toEqual([w.sb.id]);            // cannot tell whether B was ended here: held, not kept open
    expect(s.revokePending).toBe(false);            // and the server holds that list
    expect(w.told().revoked).toContain(w.sa.id);
    expect(w.told().paused).toEqual([w.sb.id]);
    expect(s.removed).not.toContain(w.sb.id);       // nothing is ended for ever on a read error
  });

  it('finding 1: once the list reads again, the held connection is let back (nothing ended for ever)', async () => {
    const w = await world();
    breakList();
    const sync = startStandbySync(w.root, () => w.wire, { every: 3_600_000, revokeEvery: 3_600_000 });
    try {
      await sync.tickNow();
      expect(w.told().paused.sort()).toEqual([w.sa.id, w.sb.id].sort());
      process.env.SHRUGBIT_REVOKED_FILE = listFile;   // repaired
      await sync.tickNow();
    } finally { sync.stop(); }
    expect(w.told().paused).toEqual([]);
    expect(loadStandby(w.root).removed).toEqual([]);
  });

  it('finding 2: `standby remove` tells the server, with a panic mark pending', async () => {
    const w = await world();
    standbyTellAtNextOpening(w.root);
    breakList();
    const out: string[] = [];
    await runStandby(['remove', w.sa.id], { root: w.root, home: w.root, input: null as never, out: l => { out.push(l); }, ensureOpen: async () => {}, wire: () => w.wire });
    expect(out.join('\n')).toMatch(/Ended\. The server refuses it from now on\./);
    expect(w.told().revoked).toContain(w.sa.id);
    expect(w.told().paused).toEqual([w.sb.id]);
  });

  it('finding 2: `standby off` removes the copies and the key, with a panic mark pending', async () => {
    const w = await world();
    standbyTellAtNextOpening(w.root);
    breakList();
    const out: string[] = [];
    await runStandby(['off'], { root: w.root, home: w.root, input: null as never, out: l => { out.push(l); }, ensureOpen: async () => {}, wire: () => w.wire });
    expect(out.join('\n')).toMatch(/removed from the server/);
    expect(fs.readdirSync(w.inDir).filter(n => n.endsWith('.sbp') || n.startsWith('standby-key'))).toEqual([]);
    expect(w.told().revoked.sort()).toEqual([w.sa.id, w.sb.id].sort());
  });
});

/** The real ssh wire's commands, run by a local shell in `cwd` (the server's folder is relative to its home). */
const localRun = (cwd: string): Run => (_cmd, args, input) => new Promise((resolve, reject) => {
  const p = spawn('sh', ['-c', args[args.length - 1]], { cwd });
  const out: Buffer[] = []; let err = '';
  p.stdout.on('data', d => out.push(d)); p.stderr.on('data', d => { err += d; });
  p.on('error', reject);
  p.on('close', code => resolve({ code, stdout: Buffer.concat(out), stderr: err }));
  p.stdin.end(input ? Buffer.from(input) : undefined);
});

describe('finding 3: a numbered copy is never written over', () => {
  const target = { ip: '192.0.2.1', keyFile: '/nonexistent/key', knownHostsFile: '/nonexistent/known' };

  it('the real wire refuses a no-clobber rename onto a name already there, and leaves it whole', async () => {
    const home = tmp('sb-ul-home-');
    const w = sshWire(target, localRun(home));
    await w.upload('shrugbit-standby-7.sbp', new TextEncoder().encode('the other computer\'s copy'));
    await w.upload('shrugbit-standby-7.sbp.part', new TextEncoder().encode('this send'));
    await expect(w.rename('shrugbit-standby-7.sbp.part', 'shrugbit-standby-7.sbp', { noClobber: true })).rejects.toThrow();
    expect(fs.readFileSync(path.join(home, 'backups/standby/shrugbit-standby-7.sbp'), 'utf8')).toBe('the other computer\'s copy');
    // The control: onto a free name it moves, and the part is gone.
    await w.rename('shrugbit-standby-7.sbp.part', 'shrugbit-standby-8.sbp', { noClobber: true });
    expect(fs.readFileSync(path.join(home, 'backups/standby/shrugbit-standby-8.sbp'), 'utf8')).toBe('this send');
    expect(fs.existsSync(path.join(home, 'backups/standby/shrugbit-standby-7.sbp.part'))).toBe(false);
  });

  it('a send whose number is taken between the list and the rename refuses, and the other copy stays', async () => {
    const w = await world();
    const home = tmp('sb-ul-home2-');
    const real = sshWire(target, localRun(home));
    const dir = path.join(home, 'backups/standby');
    // The list shows nothing; the other computer's copy appears right after it, before the rename.
    let racer: string | null = null;
    const racing: StandbyWire = { ...real,
      async list() { return []; },
      async sha256(n) { const h = await real.sha256(n); const m = /^(shrugbit-standby-\d+\.sbp)\.part$/.exec(n); if (m && !racer) { racer = m[1]; fs.writeFileSync(path.join(dir, racer), 'the other computer\'s copy'); } return h; },
    };
    addItem({ kind: 'note', text: 'Something new so the copy changes.', share: 'personal' }, w.root);
    await expect(pushNow(w.root, racing, new Date(), { force: true })).rejects.toThrow();
    expect(racer).not.toBeNull();
    expect(fs.readFileSync(path.join(dir, racer!), 'utf8')).toBe('the other computer\'s copy');
  });
});

// Referee of a78503e (2026-11-26): a background send that keeps failing reached nobody; a corrupt ended list read as empty; `ln` onto a
// folder answered success.
describe('a background send that keeps failing reaches the person', () => {
  it('a no-hard-link server: every page, `standby list` and the warning say so with the last good copy\'s age; a good send clears it', async () => {
    const { standbySendTrouble, saveStandby } = await import('../src/standby/sync.js');
    const { createUiServer } = await import('../src/server.js');
    const http = await import('node:http');
    const w = await world();
    expect(standbySendTrouble(w.root)).toBeNull();
    const noLinks: StandbyWire = { ...w.wire, async rename(a, b, o) { if (o?.noClobber) throw new Error('The server\'s command failed.'); return w.wire.rename(a, b, o); } };
    saveStandby(w.root, { ...loadStandby(w.root), copyPending: true });
    let wire = noLinks;
    const sync = startStandbySync(w.root, () => wire, { every: 3_600_000, revokeEvery: 3_600_000 });
    try {
      await sync.tickNow(); await sync.tickNow();
      const t = standbySendTrouble(w.root);
      expect(t).toMatch(/the last 2 sends to your standby server failed/);
      expect(t).toMatch(/last good copy, sent (just now|\d+ min ago)/);
      const out: string[] = [];
      await runStandby(['list'], { root: w.root, home: w.root, input: null as never, out: l => { out.push(l); }, ensureOpen: async () => {}, wire: () => w.wire });
      expect(out.join('\n')).toMatch(/sends to your standby server failed[\s\S]*Last reason: The server's command failed\./);
      // The page the person opens says it too.
      const port = await new Promise<number>(res => { const s = http.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); }); });
      const server = createUiServer({ port, mcpPort: port + 1, root: w.root });
      await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
      try {
        const html = await new Promise<string>((resolve, reject) => { http.get({ host: '127.0.0.1', port, path: '/', headers: { Host: `localhost:${port}` } }, res => { let b = ''; res.on('data', d => { b += d; }); res.on('end', () => resolve(b)); }).on('error', reject); });
        expect(html).toMatch(/standby-trouble[\s\S]*sends to your standby server failed/);
      } finally { await new Promise<void>(r => server.close(() => r())); }
      // Only a send that succeeds clears it.
      wire = w.wire;
      await sync.tickNow();
    } finally { sync.stop(); }
    expect(standbySendTrouble(w.root)).toBeNull();
    expect(loadStandby(w.root).lastFailure).toBeUndefined();
  });
});

describe('an ended list that is there but corrupt is unreadable', () => {
  it('garbage refuses; one torn last line after good ones is the only thing tolerated', async () => {
    const { revokedHere } = await import('../src/connect/revoked-tokens.js');
    const good = `${JSON.stringify({ m: 'a'.repeat(64), at: '2026-11-26T00:00:00Z' })}\n`;
    fs.writeFileSync(listFile, '\u0000ÿgarbage bytes, no record\n');
    expect(() => revokedHere('b'.repeat(64))).toThrow(/cannot be read/);
    fs.writeFileSync(listFile, `${good}not a record\n${good}`);
    expect(() => revokedHere('b'.repeat(64))).toThrow(/cannot be read/);
    fs.writeFileSync(listFile, 'garbage with no line end');
    expect(() => revokedHere('b'.repeat(64))).toThrow(/cannot be read/);
    fs.writeFileSync(listFile, `${good}{"m":"aaaa`); // an append cut by a crash
    expect(revokedHere('b'.repeat(64))).toBe(false);
  });

  it('a standby connection ended only on a corrupt list is held, not put live into a copy', async () => {
    const w = await world();
    const { recordRevoked } = await import('../src/connect/revoked-tokens.js');
    recordRevoked(w.a.tokenHash, new Date());         // ended on this computer's list only (a vault rolled back to before it)
    fs.writeFileSync(listFile, 'scribbled over\n\u0000\u00ff\n');  // then the list is damaged: its record is lost in the garbage
    const sync = startStandbySync(w.root, () => w.wire, { every: 3_600_000, revokeEvery: 3_600_000 });
    try { await sync.tickNow(); } finally { sync.stop(); }
    expect(w.told().paused.sort()).toEqual([w.sa.id, w.sb.id].sort());  // neither is served: the list cannot say which one ended
    expect(loadStandby(w.root).removed).toEqual([]);
  });
});

describe('the no-overwrite step and a folder', () => {
  it('refuses when the target name is an existing folder', async () => {
    const home = tmp('sb-ul-home3-');
    const w = sshWire({ ip: '192.0.2.1', keyFile: '/nonexistent/key', knownHostsFile: '/nonexistent/known' }, localRun(home));
    await w.upload('shrugbit-standby-9.sbp.part', new TextEncoder().encode('this send'));
    fs.mkdirSync(path.join(home, 'backups/standby/shrugbit-standby-9.sbp'));
    await expect(w.rename('shrugbit-standby-9.sbp.part', 'shrugbit-standby-9.sbp', { noClobber: true })).rejects.toThrow();
    expect(fs.readdirSync(path.join(home, 'backups/standby/shrugbit-standby-9.sbp'))).toEqual([]);
  });
});

// Referee 2 of 7357bf9 (2026-11-26): a torn tail swallowed the next record and locked every app out; the list line was written after
// the vault saved the revoke; an ended-list send cleared the failed-send warning while copies still failed.
describe('a torn tail on the ended list', () => {
  it('the next record starts on its own line: both records read, nothing is refused as damaged', async () => {
    const { revokedHere, recordRevoked } = await import('../src/connect/revoked-tokens.js');
    const a = 'a'.repeat(64); const c = 'c'.repeat(64);
    recordRevoked(a, new Date());
    fs.appendFileSync(listFile, '{"m":"0123abc'); // an append a crash cut short
    expect(revokedHere(a)).toBe(true);
    recordRevoked(c, new Date());                  // the next revoke, or the automatic expiry write
    expect(revokedHere(a)).toBe(true);
    expect(revokedHere(c)).toBe(true);
    expect(revokedHere('d'.repeat(64))).toBe(false);
  });

  it('a stop between the two writes of a revoke leaves the connection refused after a rollback of the vault', async () => {
    const { endedOnThisComputer, loadGrants } = await import('../src/connect/grants.js');
    const { homePaths } = await import('../src/home.js');
    const root = path.join(tmp('sb-ul-rev-'), 'vault');
    addItem({ kind: 'note', text: 'Vault for the revoke order test.', share: 'personal' }, root);
    const g = createGrant({ vendor: 'Made-up App C', kinds: [...KINDS], shares: ['personal'], silos: ['style'] }, root).grant;
    const file = homePaths(root).grants;
    // The vault's save fails, as a stop right after the first write would leave it: the rename onto the connections file throws.
    const real = fs.renameSync;
    const spy = vi.spyOn(fs, 'renameSync').mockImplementation((a, b) => { if (path.resolve(String(b)) === path.resolve(file)) throw new Error('stopped'); return real(a, b); });
    try { expect(() => revokeGrant(g.id, root)).toThrow(); } finally { spy.mockRestore(); }
    expect(loadGrants(root).find(x => x.id === g.id)?.revoked ?? null).toBeNull(); // the vault as it was: a rolled-back copy
    expect(endedOnThisComputer(g)).toBe(true);
  });
});

describe('the failed-send warning', () => {
  it('is not cleared by an ended-list send, only by a copy send', async () => {
    const { noteSendFailure, standbySendTrouble, pushRevoked } = await import('../src/standby/sync.js');
    const w = await world();
    noteSendFailure(w.root, 'The server\'s command failed.');
    await pushRevoked(w.root, w.wire);
    expect(standbySendTrouble(w.root)).not.toBeNull();
    await pushNow(w.root, w.wire, new Date(), { force: true });
    expect(standbySendTrouble(w.root)).toBeNull();
  });
});

// Referee 3 of 7357bf9 (2026-11-26): a completed revoke line damaged in the middle of the list was skipped as if cut short.
describe('only a true cut of a record is skipped', () => {
  const lines = async () => {
    const { recordRevoked, recordAreaEnded } = await import('../src/connect/revoked-tokens.js');
    const now = new Date('2026-11-26T15:04:05.678Z');
    recordRevoked('a'.repeat(64), now); recordRevoked('b'.repeat(64), now, 'expired'); recordRevoked('c'.repeat(64), now);
    recordAreaEnded('d'.repeat(64), 'health', '2026-12-01', now);
    return fs.readFileSync(listFile, 'utf8').split('\n').filter(Boolean);
  };

  it('the referee\'s three damaged lines refuse every app', async () => {
    const { revokedHere } = await import('../src/connect/revoked-tokens.js');
    const [A, B, C] = await lines();
    const i = B.indexOf('":"') + 3;
    const damaged = [
      B.slice(0, i + 5) + 'g' + B.slice(i + 6),                     // one hash character changed to g
      B.slice(0, i + 5) + B.slice(i + 6),                           // one hash character deleted
      B.replace('"m":"', '"xt":"').replace(/"xt":"./, '"xt":"z'),   // key renamed, first hash character changed
    ];
    for (const d of damaged) {
      fs.writeFileSync(listFile, `${A}\n${d}\n${C}\n`);
      expect(() => revokedHere('a'.repeat(64)), d).toThrow(/cannot be read/);
    }
  });

  it('a cut after every byte of each real record is skipped, and the records around it still read', async () => {
    const { revokedHere, areaEndedHere } = await import('../src/connect/revoked-tokens.js');
    const all = await lines();
    const [A, , C] = all;
    for (const L of all) for (let k = 1; k < L.length; k++) {
      fs.writeFileSync(listFile, `${A}\n${L.slice(0, k)}\n${C}\n`);
      expect(revokedHere('a'.repeat(64)), `${L.slice(0, k)}`).toBe(true);
      expect(revokedHere('c'.repeat(64))).toBe(true);
    }
    // And the whole set, uncut, reads.
    fs.writeFileSync(listFile, `${all.join('\n')}\n`);
    expect(revokedHere('b'.repeat(64))).toBe(true);
    expect(areaEndedHere('d'.repeat(64), 'health', '2026-12-01')).toBe(true);
  });
});
