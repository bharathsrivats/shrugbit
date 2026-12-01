// The standby wire never reports a failure as success (AUD21-24, army round 1, 2026-11-21). Its listing hid errors (`ls 2>/dev/null;
// true`), so a server folder that could not be read looked empty: "standby off" then said the copies and the sealed key were removed
// while they were still there, and the next copy number ignored the server's. The log read and the log move hid errors the same
// way. Graded through the real command strings: a stand-in for ssh runs each one with /bin/sh in a made-up server home folder.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { KINDS } from '../src/context/doc.js';
import { SILOS } from '../src/context/silo.js';
import { addSlot, standbyOn, sshWire, IN_DIR, OUT_DIR, type StandbyWire } from '../src/standby/sync.js';
import { runStandby } from '../src/standby/command.js';
import type { Run } from '../src/backup-server/transport.js';

const KDF = { t: 1, m: 8192, p: 1 };
const made: string[] = [];
afterAll(() => { for (const d of made) { spawnSync('chmod', ['-R', 'u+rwx', d]); fs.rmSync(d, { recursive: true, force: true }); } });
const tmp = (p: string) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); made.push(d); return d; };

/** The stand-in for ssh: the last argument is the command the server would run; it runs here, in `home`, with a sha256sum shim. */
function fakeSsh(home: string): Run {
  const shims = tmp('shrugbit-fake-ssh-bin-');
  fs.writeFileSync(path.join(shims, 'sha256sum'), '#!/bin/sh\nexec shasum -a 256 "$@"\n', { mode: 0o755 });
  return async (cmd, args, input) => {
    expect(cmd).toBe('ssh');
    const r = spawnSync('/bin/sh', ['-c', args[args.length - 1]], { cwd: home, input: input ? Buffer.from(input) : undefined, env: { PATH: `${shims}:/usr/bin:/bin` } });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr.toString() };
  };
}
const target = { ip: '192.0.2.10', user: 'shrugbit', keyFile: '/nonexistent/backup-server/id_ed25519', knownHostsFile: '/nonexistent/backup-server/known_hosts' };

async function world() {
  const home = tmp('shrugbit-fake-server-home-');
  const root = path.join(tmp('shrugbit-wire-mac-'), 'mac');
  addItem({ kind: 'note', text: 'Made-up note for the wire test.', share: 'personal' }, root);
  const g = createGrant({ vendor: 'Example App', kinds: [...KINDS], shares: ['personal'], silos: [...SILOS] }, root).grant;
  addSlot(root, g.id, 'My AI app on my phone');
  const w = sshWire(target, fakeSsh(home));
  await standbyOn(root, 'wire test standby passphrase', 'shrugbit-vault-test', w, new Date(), KDF);
  return { home, root, w, inDir: path.join(home, IN_DIR), outDir: path.join(home, OUT_DIR) };
}

describe('the standby wire never reports a failure as success (AUD21-24)', () => {
  it('a listing that fails is an error, not an empty list; a folder that is not there is an empty list', async () => {
    const x = await world();
    expect((await x.w.list()).some(n => n.endsWith('.sbp'))).toBe(true); // the control: the real commands put a copy there
    fs.chmodSync(x.inDir, 0o000);
    await expect(x.w.list()).rejects.toThrow(/command failed/);
    fs.chmodSync(x.inDir, 0o700);
    const bare = sshWire(target, fakeSsh(tmp('shrugbit-fake-server-empty-')));
    expect(await bare.list()).toEqual([]);
  });
  it('a log that cannot be read is an error, not "no log"; a log that is not there is null', async () => {
    const x = await world();
    expect(await x.w.downloadLog('standby-log.jsonl')).toBeNull();
    fs.mkdirSync(x.outDir, { recursive: true });
    fs.writeFileSync(path.join(x.outDir, 'standby-log.jsonl'), '{"made":"up"}\n');
    expect(await x.w.downloadLog('standby-log.jsonl')).toBe('{"made":"up"}\n'); // the control
    fs.chmodSync(path.join(x.outDir, 'standby-log.jsonl'), 0o000);
    await expect(x.w.downloadLog('standby-log.jsonl')).rejects.toThrow(/command failed/);
  });
  it('a log that cannot be moved aside is an error; no log folder at all is nothing to move', async () => {
    const x = await world();
    await expect(x.w.rotateLog('20261121T200000Z')).resolves.toBeUndefined();
    fs.mkdirSync(x.outDir, { recursive: true });
    fs.writeFileSync(path.join(x.outDir, 'standby-log.jsonl'), 'x\n');
    fs.chmodSync(x.outDir, 0o500);
    await expect(x.w.rotateLog('20261121T200000Z')).rejects.toThrow(/command failed/);
    fs.chmodSync(x.outDir, 0o700);
    await x.w.rotateLog('20261121T200000Z');
    expect(fs.readdirSync(x.outDir)).toEqual(['broken-20261121T200000Z-standby-log.jsonl']); // the control: a real move happens
  });
  it('standby off with a server folder that cannot be listed does not say the copies were removed', async () => {
    const x = await world();
    fs.chmodSync(x.inDir, 0o300); // can write the ended list into it, cannot list it
    const out: string[] = [];
    await expect(runStandby(['off'], { root: x.root, home: x.root, input: null as never, out: l => { out.push(l); }, ensureOpen: async () => {}, wire: () => x.w })).rejects.toThrow(/still holds the copies/);
    expect(out.join('\n')).not.toMatch(/removed from the server/);
    fs.chmodSync(x.inDir, 0o700);
    expect(fs.readdirSync(x.inDir).some(n => n.endsWith('.sbp'))).toBe(true); // they really are still there
    // The ended list did arrive (the folder could be written), so every standby connection is refused there; only the copies remain.
    expect(JSON.parse(fs.readFileSync(path.join(x.inDir, 'standby-revoked.json'), 'utf8')).revoked.length).toBe(1);
  });
  it('standby off on a server that says it removed the files but kept them names what is still there', async () => {
    const x = await world();
    const keeps: StandbyWire = { ...x.w, async remove() { /* says done, removes nothing */ } };
    const out: string[] = [];
    await expect(runStandby(['off'], { root: x.root, home: x.root, input: null as never, out: l => { out.push(l); }, ensureOpen: async () => {}, wire: () => keeps })).rejects.toThrow(/still there after removing: .*shrugbit-standby-\d+\.sbp/);
    expect(out.join('\n')).not.toMatch(/removed from the server/);
    // The control: with the honest wire, off removes them and says so.
    await runStandby(['off'], { root: x.root, home: x.root, input: null as never, out: l => { out.push(l); }, ensureOpen: async () => {}, wire: () => x.w });
    expect(out.join('\n')).toMatch(/removed from the server/);
    expect(fs.readdirSync(x.inDir).filter(n => n.endsWith('.sbp') || n === 'standby-key.json')).toEqual([]);
  });
});
