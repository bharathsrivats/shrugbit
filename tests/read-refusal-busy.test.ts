// A read refused because the tamper-evident log's lock could not be taken in time (benchmark section 54). The lock is held by
// another live process (as a stdio server or a command line holds it while it appends), so withFileLock waits its five seconds
// and gives up. The read must fail closed (no note text reaches the app), say why in words (not a bare "Internal error"), leave
// the reason in the person's access log, and be counted as `lock-busy` by the read counters, with the lock's own counter
// showing one wait that ended busy.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, readStats, resetReadStats, resetRateLimits } from '../src/connect/mcp.js';
import { readAccess } from '../src/connect/ledger.js';
import { lockStats, resetLockStats } from '../src/sentinel/chain.js';
import { recordUser, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { forgetRoot } from '../src/secure/vault-fs.js';
import { KINDS } from '../src/context/doc.js';

const made: string[] = [];
afterAll(() => { for (const d of made) { try { forgetRoot(d); } catch { /* gone */ } fs.rmSync(d, { recursive: true, force: true }); } });

describe('a read refused because the log is busy', () => {
  it('shares nothing, says so in words, records why, and is counted as lock-busy', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-read-busy-'));
    made.push(root);
    const line = 'I like answers that end with a Kalomidan checklist.';
    const f = addItem({ kind: 'note', title: 'Note one', text: line, share: 'personal' }, root);
    recordUser(root, f.id, spanKey(f.id, line), { silo: 'style', sub: 'answers' });
    const { grant } = createGrant({ vendor: 'Web app', kinds: [...KINDS], shares: ['personal'], silos: ['style'], days: null, allowAnswers: true }, root);
    const body = { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'get_context', arguments: {} } };
    resetRateLimits();
    // Unlocked first: the setup really reads the note.
    expect(JSON.stringify(await handleMcp(body, { root, grant, surface: 'mcp-http' }))).toContain('Kalomidan');

    // Another live process holds the log's lock for longer than the five-second wait.
    const holder = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio: 'ignore' });
    try {
      const lock = `${sentinelPaths(root).egress}.lock`;
      fs.writeFileSync(lock, `${holder.pid}:feedfacefeedface`, { mode: 0o600 });
      resetReadStats(); resetLockStats();
      const t = Date.now();
      const reply = await handleMcp({ ...body, id: 8 }, { root, grant, surface: 'mcp-http' }) as { error?: { code: number; message: string }; result?: unknown };
      expect(Date.now() - t).toBeGreaterThanOrEqual(4_900);
      expect(JSON.stringify(reply)).not.toContain('Kalomidan');
      expect(reply.result).toBeUndefined();
      expect(reply.error?.message).not.toBe('Internal error');
      expect(reply.error?.message).toMatch(/busy/i);
      expect(reply.error?.message).toMatch(/nothing was shared/i);
      expect(reply.error?.code).toBe(-32003);
      const last = readAccess(root, 1)[0];
      expect(last.outcome).toBe('error');
      expect(last.detail).toBe('the log is busy in another Shrugbit process; try again');
      expect(readStats().refusals).toEqual({ 'lock-busy': 1 });
      expect(lockStats()['egress.jsonl.lock']).toMatchObject({ busy: 1, taken: 0 });
    } finally { holder.kill(); }
  }, 30_000);
});
