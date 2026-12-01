// The person's lock holds in every Shrugbit process whatever the clock says (2026-10-09). The lock is a mark in the vault that
// every process reads before a request; a process obeyed it only when the time written in it was later than its own last
// unlock. Clocks are not that reliable: the system clock steps back (a time server's correction, a manual change, a virtual
// machine resumed), and then "Lock now" in the Shrugbit window left the stdio server Claude Desktop starts answering, while the
// window said "Locked". The life simulator found it (scripts/sim-life.ts, seed 3001, step 40, two gate rounds of two): its
// own clock is simulated and was behind the real one the stdio server keeps. Here the same by hand: the clock of the window
// that locks is an hour behind, the stdio server reads at once.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { recordUser, spanKey } from '../src/sentinel/state.js';
import { encryptVault, forgetRoot, lock, unlock } from '../src/secure/vault-fs.js';
import { KINDS } from '../src/context/doc.js';

const REPO = path.join(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) { try { forgetRoot(d); } catch { /* gone */ } fs.rmSync(d, { recursive: true, force: true }); } });

const contextBody = (id: number) => JSON.stringify({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_context', arguments: {} } });

/** `shrugbit mcp` as its own process, as Claude Desktop starts it, on the real clock. */
function stdioServer(root: string, token: string, keyFile: string) {
  const child: ChildProcessWithoutNullStreams = spawn(path.join(REPO, 'node_modules', '.bin', 'tsx'), [path.join(REPO, 'src', 'index.ts'), 'mcp'], { env: { ...process.env, SHRUGBIT_HOME: root, SHRUGBIT_TOKEN: token, SHRUGBIT_VAULT_KEY_FILE: keyFile }, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  const waiting = new Map<number, (line: string) => void>();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d: string) => {
    buf += d;
    let i: number;
    while ((i = buf.indexOf('\n')) >= 0) { const line = buf.slice(0, i); buf = buf.slice(i + 1); try { const id = (JSON.parse(line) as { id: number }).id; waiting.get(id)?.(line); waiting.delete(id); } catch { /* not a reply */ } }
  });
  return {
    call: (id: number) => new Promise<string>(r => {
      const t = setTimeout(() => { waiting.delete(id); r(''); }, 30_000);
      waiting.set(id, line => { clearTimeout(t); r(line); });
      child.stdin.write(`${contextBody(id)}\n`);
    }),
    close: () => new Promise<void>(r => { if (child.exitCode !== null || child.signalCode !== null) return r(); child.once('exit', () => r()); child.kill(); }),
  };
}

/** Run fn with this process's clock an hour behind, as after a time server stepped it back. */
function withClockBehind<T>(fn: () => T): T {
  const Real = Date;
  const offset = 3_600_000;
  class Behind extends Real {
    constructor(...a: unknown[]) {
      if (a.length === 0) super(Real.now() - offset);
      else super(...(a as [number]));
    }
    static override now(): number { return Real.now() - offset; }
  }
  (globalThis as { Date: DateConstructor }).Date = Behind as unknown as DateConstructor;
  try { return fn(); } finally { (globalThis as { Date: DateConstructor }).Date = Real; }
}

describe('Lock now stops the stdio app even when the clock went back', () => {
  const r = { before: '', locked: '', unlockedAgain: '', lockedAgain: '' };
  beforeAll(async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-lock-clock-'));
    made.push(root);
    const f = addItem({ kind: 'note', title: 'Note one', text: 'I like answers that end with a Kalomidan checklist.', share: 'personal' }, root);
    recordUser(root, f.id, spanKey(f.id, 'I like answers that end with a Kalomidan checklist.'), { silo: 'style', sub: 'answers' });
    const pass = 'a long enough passphrase for this test';
    encryptVault(root, { keychain: false, passphrase: pass });
    const keyFile = path.join(path.dirname(root), `${path.basename(root)}.key`);
    fs.writeFileSync(keyFile, pass, { mode: 0o600 });
    made.push(keyFile);
    const token = createGrant({ vendor: 'Desktop app', kinds: [...KINDS], shares: ['personal'], silos: ['style'], days: null }, root).token;
    const stdio = stdioServer(root, token, keyFile);
    try {
      r.before = await stdio.call(1);
      withClockBehind(() => lock(root));
      r.locked = await stdio.call(2);
      // The person unlocks with the passphrase; the stdio server opens the vault again by its key file, then a second lock.
      unlock(root, pass);
      r.unlockedAgain = await stdio.call(3);
      withClockBehind(() => lock(root));
      r.lockedAgain = await stdio.call(4);
    } finally {
      await stdio.close();
    }
  }, 120_000);

  it('preconditions: unlocked, the stdio app reads the note, and again after the person unlocks', () => {
    expect(r.before).toContain('Kalomidan');
    expect(r.unlockedAgain).toContain('Kalomidan');
  });

  it('after Lock now, with the clock an hour behind, the stdio server returns no note text and says Shrugbit is locked', () => {
    for (const reply of [r.locked, r.lockedAgain]) {
      expect(reply).not.toContain('Kalomidan');
      expect(reply).toContain('Shrugbit is locked');
    }
  });
});
