// A read that finds the sorting decisions changing on every one of its five looks (another Shrugbit process saving them
// without a pause) used to hold everything back for that read: the app got a normal-looking answer with the note missing
// (benchmark section 54). Every save is made holding the decisions lock, so one more look taken holding that lock sees
// files no save is changing. These tests make the decisions file look changed at every look taken while the lock is free,
// as a saver that never stops would, and stable while the lock is held, as every saver honours it.
//   1. The old behaviour (an empty answer) is gone: the note comes back.
//   2. Waiting never lets through what the latest decisions withhold: a sentence the person has just made private, and one
//      just moved to a locked area the app may not read, stay withheld, even though this process had shared them before.
//   3. If the look holding the lock also sees changes, the read still holds everything back, and the counter says so.
import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { decisionReadStats, recordUser, resetDecisionReadStats, sentinelPaths, spanKey } from '../src/sentinel/state.js';
import { forgetRoot } from '../src/secure/vault-fs.js';
import { KINDS } from '../src/context/doc.js';

const made: string[] = [];
afterAll(() => { for (const d of made) { try { forgetRoot(d); } catch { /* gone */ } fs.rmSync(d, { recursive: true, force: true }); } });
afterEach(() => { vi.restoreAllMocks(); });

const A = 'I like answers that end with a Kalomidan checklist.';
const B = 'Please keep replies under Vorpelli words.';
const C = 'My doctor said the Quassinet results look fine.';

function setup(lines: string[]) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-decisions-wait-'));
  made.push(root);
  const f = addItem({ kind: 'note', title: 'Note one', text: lines.join('\n\n'), share: 'personal' }, root);
  for (const l of lines) recordUser(root, f.id, spanKey(f.id, l), { silo: 'style', sub: 'answers' });
  const { grant } = createGrant({ vendor: 'Web app', kinds: [...KINDS], shares: ['personal'], silos: ['style'], days: null, allowAnswers: true }, root);
  return { root, f, grant };
}

/** The decisions file seen as changed at every look; `alsoLocked`: even while the decisions lock is held. */
function savesNeverStop(root: string, alsoLocked = false) {
  const { state } = sentinelPaths(root);
  const lock = `${state}.lock`;
  const real = fs.statSync.bind(fs);
  let n = 0;
  vi.spyOn(fs, 'statSync').mockImplementation(((p: fs.PathLike, o?: fs.StatSyncOptions) => {
    const st = real(p, o as fs.StatSyncOptions) as fs.Stats;
    if (String(p) !== state || (!alsoLocked && fs.existsSync(lock))) return st;
    return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { mtimeMs: st.mtimeMs + ++n });
  }) as typeof fs.statSync);
}

const read = async (root: string, grant: ReturnType<typeof setup>['grant'], id: number) => {
  resetRateLimits();
  return JSON.stringify(await handleMcp({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant, surface: 'mcp-http' }));
};

describe('a read while another process keeps saving the sorting decisions', () => {
  it('answers with the note after one more look holding the decisions lock, instead of an empty answer', async () => {
    const { root, grant } = setup([A]);
    expect(await read(root, grant, 1)).toContain('Kalomidan');
    savesNeverStop(root);
    resetDecisionReadStats();
    expect(await read(root, grant, 2)).toContain('Kalomidan');
    expect(decisionReadStats()).toMatchObject({ gaveUp: 1, secondLookAnswered: 1, secondLookHeld: 0 });
  });

  it('never lets through what the latest decisions withhold: a sentence just made private, or just moved to a locked area', async () => {
    const { root, f, grant } = setup([A, B, C]);
    // Shared before: this process has read all three as shareable.
    const before = await read(root, grant, 1);
    expect(before).toContain('Kalomidan'); expect(before).toContain('Vorpelli'); expect(before).toContain('Quassinet');
    // The person's latest decisions: B kept private, C moved to health, an area this app may not read.
    recordUser(root, f.id, spanKey(f.id, B), { silo: 'style', sub: 'answers', hold: true });
    recordUser(root, f.id, spanKey(f.id, C), { silo: 'health' });
    savesNeverStop(root);
    resetDecisionReadStats();
    const after = await read(root, grant, 2);
    expect(after).toContain('Kalomidan');
    expect(after).not.toContain('Vorpelli');
    expect(after).not.toContain('Quassinet');
    expect(decisionReadStats()).toMatchObject({ gaveUp: 1, secondLookAnswered: 1 });
  });

  it('holds everything back, as before, when the look holding the lock also sees changes', async () => {
    const { root, grant } = setup([A]);
    savesNeverStop(root, true);
    resetDecisionReadStats();
    const r = await read(root, grant, 1);
    expect(r).not.toContain('Kalomidan');
    expect(decisionReadStats()).toMatchObject({ gaveUp: 1, secondLookAnswered: 0, secondLookHeld: 1 });
  });
});
