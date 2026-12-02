/**
 * Crash test: kill Shrugbit in the middle of real writes, again and again, and check the vault every time.
 *
 * For each trial a worker process (scripts/crash-worker.ts) hammers one vault with notes, edits, connections, Iron
 * Chest items, logged reads and tamper-evident entries, and is killed with SIGKILL (no chance to clean up) after a
 * random moment. Then this script opens the vault the way Shrugbit does and checks:
 *   - every note opens (none damaged) and every write the worker finished before the kill is there, byte for byte;
 *   - every settings file (connections, chest, tags) is whole and parses;
 *   - the access log reads, and loses no finished entry;
 *   - the tamper-evident log is intact (a cut-off last line counts as unfinished, not as tampering);
 *   - an app's own note (slice) opens at a finished version, unless the person revoked that app (Revoke deletes it, 2026-11-28):
 *     then nothing of it is left once the revoke was reported finished;
 *   - after the start-up sweep, no temporary file is left.
 * The same vault lives through every trial, as a real one would. Plain and encrypted vaults both.
 *
 * Two ways to crash it:
 *   random kills (default): SIGKILL after a random moment. Realistic, but a kill timed in milliseconds almost never
 *     lands inside a write that lasts microseconds, so on its own it proves little about the writes themselves;
 *   crash points (--points): the worker kills itself exactly at a named point inside a write (after the new file is
 *     complete but before it replaces the old one; just after; half-way through a log line), at its 1st, 2nd, ...
 *     K-th pass. Deterministic: the same seed reaches the same point in the same operation every run.
 * --self-check plants each kind of damage the checks look for (a cut note, a half-written settings file, a lost log
 * entry, an edited tamper-evident entry, the record of the newest entry set ahead of its log, an app's note lost, a revoked app's
 * note left behind) and fails unless every one is
 * reported: the test of the test.
 *
 * Usage: npx tsx scripts/crash-test.ts [--trials 60] [--points] [--depth 15] [--self-check] [--seed 1] [--out file.json]
 * Exit code 1 if anything is wrong.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { encryptVault, forgetRoot, listNames, readText, registerRoot, sweepStaleTemp, unlock, readLinesInfo, writeText } from '../src/secure/vault-fs.js';
import { sqliteSnapshot } from '../src/understand/store.js';
import { anchorFile, canonical, readChain, sha256 } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { readAccess } from '../src/connect/ledger.js';
import { accessChainStatus } from '../src/connect/access-chain.js';
import { readSlice } from '../src/connect/slices.js';
import { loadGrants } from '../src/connect/grants.js';
import { forgetParsed, listContext } from '../src/context/vault.js';
import { fileURLToPath } from 'node:url';

const arg = (name: string, dflt: number) => { const i = process.argv.indexOf(name); return i >= 0 ? Number(process.argv[i + 1]) : dflt; };
const TRIALS = arg('--trials', 60);
const DEPTH = arg('--depth', 15);
const POINTS = process.argv.includes('--points');
const SELF_CHECK = process.argv.includes('--self-check');
const FAILPOINTS = ['write:before-rename', 'write:after-rename', 'append:partial'];
const SEED = arg('--seed', 1);
const outIdx = process.argv.indexOf('--out');
const OUT = outIdx >= 0 ? process.argv[outIdx + 1] : null;
const WORKER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'crash-worker.ts');
const PROJECT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

let s = SEED >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

interface Trial { kind: string; trial: number; killAfterMs: number; point: string | null; acks: number; problems: string[]; tempSwept: number }

function runWorker(root: string, seed: number, env: NodeJS.ProcessEnv, killAfterMs: number | null, ready: (acks: string[]) => boolean = () => true): Promise<string[]> {
  return new Promise((resolve, reject) => {
    // The TypeScript loader runs inside the worker's own process (node --import tsx). The tsx command would start the
    // worker as a second process, and SIGKILL to the first would leave the real worker running.
    const child = spawn(process.execPath, ['--import', 'tsx', WORKER, root, String(seed)], { cwd: PROJECT, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let timer: NodeJS.Timeout | null = null;
    // Killed killAfterMs after it is ready and has done what the caller needs (the self-check damages a connection and a
    // log entry it made: on a busy machine 0.6 s was not always enough to make a connection, 2026-10-03).
    const acked = () => out.split('\n').filter(l => l.startsWith('ack ')).map(l => l.slice(4));
    child.stdout.on('data', d => {
      out += d.toString();
      if (!timer && killAfterMs !== null && out.includes('ready\n') && ready(acked())) timer = setTimeout(() => child.kill('SIGKILL'), killAfterMs);
    });
    child.stderr.on('data', d => { err += d.toString(); });
    child.on('exit', (code, signal) => {
      if (timer) clearTimeout(timer);
      if (signal !== 'SIGKILL') return reject(new Error(`worker ended by itself (code ${code}): ${err.slice(0, 2000)}`));
      resolve(out.split('\n').filter(l => l.startsWith('ack ')).map(l => l.slice(4)));
    });
    // A worker that never says ready, or never reaches its crash point, is killed after 30 s (reported by the caller).
    const guard = setTimeout(() => { if (!timer) { err += '\n(timed out)'; child.kill('SIGKILL'); } }, 30_000);
    child.on('exit', () => clearTimeout(guard));
  });
}

function check(root: string, acks: string[], ackedSoFar: Map<string, string>, prevNotes: number): { problems: string[]; notes: number } {
  const problems: string[] = [];
  forgetRoot(root);
  registerRoot(root);
  forgetParsed(root);
  if (process.env.CRASH_UNLOCK) unlock(root, process.env.CRASH_UNLOCK);

  // Notes: none damaged, all finished ones present with their exact words.
  const { names, damaged } = listNames(path.join(root, 'context'));
  if (damaged.length) problems.push(`${damaged.length} damaged note file(s): ${damaged.slice(0, 3).join(', ')}`);
  for (const n of names) {
    try { readText(path.join(root, 'context', n)); } catch (e) { problems.push(`note ${n} does not open: ${(e as Error).message}`); }
  }
  for (const a of acks) {
    const [kind, id, reps] = a.split(' ');
    if (kind === 'note') ackedSoFar.set(id, reps);
  }
  const files = new Map(listContext(root).map(f => [f.id, f]));
  for (const [id, reps] of ackedSoFar) {
    const f = files.get(id);
    if (!f) { problems.push(`finished note ${id} is missing`); continue; }
    const count = f.body.split('lazy dog.').length - 1;
    if (count !== Number(reps)) problems.push(`finished note ${id} holds ${count} of its ${reps} sentences`);
  }
  if (names.length < prevNotes) problems.push(`notes went from ${prevNotes} to ${names.length}`);

  // Settings files: whole and parseable (a missing file is fine: nothing was written yet).
  for (const rel of ['grants.json', 'tags.json', 'chest/chest.json']) {
    try { const t = readText(path.join(root, rel)); JSON.parse(t); } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') problems.push(`${rel} is not whole: ${(e as Error).message}`);
    }
  }

  // Access log: every finished entry is there; at most one cut-off line, and only at the very end.
  const finishedAccess = acks.filter(a => a.startsWith('access ')).map(a => a.split(' ')[1]);
  const seen = new Set(readAccess(root, 1_000_000).flatMap(e => e.ids));
  for (const id of finishedAccess) if (!seen.has(id)) problems.push(`finished access entry ${id} is missing`);
  const info = readLinesInfo(path.join(root, 'access-log.jsonl'));
  let unparsed = info.dropped;
  for (const l of info.lines) { try { JSON.parse(l); } catch { unparsed++; } }
  if (unparsed > 1 + cutsSoFar.access) problems.push(`access log has ${unparsed} unreadable lines`);

  // Tamper-evident log: intact; every finished entry present.
  const chain = readChain(sentinelPaths(root).egress);
  if (!chain.ok) problems.push(`tamper-evident log reads as broken: ${chain.reason}`);
  const maxSeq = Math.max(0, ...chain.entries.map(e => e.seq));
  for (const a of acks.filter(x => x.startsWith('egress '))) if (Number(a.split(' ')[1]) > maxSeq) problems.push(`finished tamper-evident entry ${a} is missing`);

  // App notes (slices): the last finished version opens. The person's own Revoke deletes a connection's slice (slice audit 2, F3,
  // 2026-11-28), so a slice may be gone only when its connection was revoked; a finished revoke leaves nothing of it on disk, and
  // at most one revoke, the one the kill interrupted, may be recorded without having been reported finished.
  const sliceIds = new Set(acks.filter(x => x.startsWith('slice ')).map(a => a.split(' ')[1]));
  const revokeAcked = new Set(acks.filter(x => x.startsWith('revoke ')).map(a => a.split(' ')[1]));
  let revoked = new Set<string>();
  try { revoked = new Set(loadGrants(root).filter(g => g.revoked).map(g => g.id)); } catch (e) { problems.push(`connections do not open: ${(e as Error).message}`); }
  const cutRevokes = [...sliceIds].filter(id => revoked.has(id) && !revokeAcked.has(id));
  if (cutRevokes.length > 1) problems.push(`${cutRevokes.length} connections are revoked without a finished revoke`);
  for (const id of sliceIds) {
    if (revoked.has(id)) {
      if (revokeAcked.has(id) && fs.existsSync(path.join(root, 'slices', id))) problems.push(`slice ${id} is still there after its connection's finished revoke`);
      continue;
    }
    try { if (!readSlice(id, root)) problems.push(`slice ${id} has no version`); } catch (e) { problems.push(`slice ${id} does not open: ${(e as Error).message}`); }
  }
  return { problems, notes: names.length };
}

const cutsSoFar = { access: 0 };

/** The test of the test: each planted kind of damage must be reported. */
async function selfCheck(): Promise<void> {
  const failures: string[] = [];
  // Every temporary folder it makes (vaults, and the key files of encrypted ones) is gone when it finishes.
  const made: string[] = [];
  for (const kind of ['plain', 'encrypted']) {
    const plant = async (label: string, damage: (root: string, acks: string[]) => void, ready: (acks: string[]) => boolean = () => true, hold = false) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-crash-self-${kind}-`));
      made.push(root);
      registerRoot(root);
      const env: NodeJS.ProcessEnv = { ...process.env };
      delete env.CRASH_WORKER_HOLD;
      if (hold) env.CRASH_WORKER_HOLD = 'standing-notes';
      delete process.env.CRASH_UNLOCK;
      if (kind === 'encrypted') {
        const r = encryptVault(root, { keychain: false, snapshot: sqliteSnapshot });
        const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-crash-key-')), 'key');
        made.push(path.dirname(keyFile));
        fs.writeFileSync(keyFile, r.recoveryKey, { mode: 0o600 });
        env.SHRUGBIT_VAULT_KEY_FILE = keyFile;
        process.env.CRASH_UNLOCK = r.recoveryKey;
      }
      try {
        const acks = await runWorker(root, 4242, env, 600, a => a.some(x => x.startsWith('grant ')) && a.some(x => x.startsWith('access ')) && a.some(x => x.startsWith('note ')) && ready(a));
        cutsSoFar.access = 0;
        const clean = check(root, acks, new Map(), 0);
        if (clean.problems.length) failures.push(`${kind}/${label}: undamaged vault reported ${clean.problems.join('; ')}`);
        damage(root, acks);
        const hit = check(root, acks, new Map(), 0);
        if (!hit.problems.length) failures.push(`${kind}/${label}: NOT reported`);
        else console.log(`self-check ${kind}/${label}: reported (${hit.problems[0]})`);
      } finally {
        forgetRoot(root);
        fs.rmSync(root, { recursive: true, force: true });
        if (env.SHRUGBIT_VAULT_KEY_FILE) fs.rmSync(path.dirname(env.SHRUGBIT_VAULT_KEY_FILE), { recursive: true, force: true });
      }
    };
    const notesOnDisk = (root: string) => fs.readdirSync(path.join(root, 'context')).filter(n => !n.startsWith('.')).map(n => path.join(root, 'context', n));
    // Plain: the largest note the worker reported finished (2026-11-26, gate round 72 under load: the largest file was a note written but not
    // yet reported, or an app's own note, which the check rightly does not hold to its words, so cutting it proved nothing). Sealed: names are
    // hashed and any cut file fails to decrypt, so the largest file is still the target.
    await plant('a note cut short', (root, acks) => {
      const finished = new Set(acks.filter(a => a.startsWith('note ')).map(a => `${a.split(' ')[1]}.md`));
      const pool = kind === 'plain' ? notesOnDisk(root).filter(f => finished.has(path.basename(f))) : notesOnDisk(root);
      if (!pool.length) throw new Error('the worker reported no finished note on disk; raise its run time');
      const f = pool.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
      const b = fs.readFileSync(f); fs.writeFileSync(f, b.subarray(0, Math.floor(b.length * 0.6)));
    });
    await plant('a half-written connections file', root => { const f = path.join(root, 'grants.json'); const b = fs.readFileSync(f); fs.writeFileSync(f, b.subarray(0, Math.floor(b.length / 2))); });
    await plant('a finished log entry lost', (root, acks) => {
      const f = path.join(root, 'access-log.jsonl');
      const lines = fs.readFileSync(f, 'utf8').split('\n');
      const firstAck = acks.find(a => a.startsWith('access '));
      if (!firstAck) throw new Error('the worker logged no access entry; raise its run time');
      // Remove the line holding that entry (plain: find its id; sealed: the line count matches the order of appends).
      // Sealed: the lines are in the order of the appends, but since 2026-11-21 (T40) the access log is chained and its FIRST line is the chain's
      // marked starting point, not a finished entry: removing it removes the marker, which tests/access-chain.test.ts covers as its own cell
      // ("the chain's marked starting point is missing"). This cell is about a finished entry, so skip the marker when there is one.
      const idx = kind === 'plain' ? lines.findIndex(l => l.includes(`"${firstAck.split(' ')[1]}"`)) : (accessChainStatus(root).started ? 1 : 0);
      lines.splice(idx, 1);
      fs.writeFileSync(f, lines.join('\n'));
    });
    await plant('a tamper-evident entry edited', root => {
      const f = sentinelPaths(root).egress;
      const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
      if (lines.length < 3) throw new Error('the worker wrote too few tamper-evident entries; raise its run time');
      if (kind === 'plain') lines[1] = lines[1].replace(/"n":(\d+)/, (_m, d) => `"n":${Number(d) + 1000}`);
      else lines.splice(1, 1);
      fs.writeFileSync(f, `${lines.join('\n')}\n`);
    });
    // The record of the newest entry (the anchor beside the log, which an append trusts instead of re-reading the whole log)
    // set two entries ahead of the log, with a consistent length and checksum: the check must report entries missing.
    await plant('the record of the newest entry set ahead of the log', root => {
      const f = sentinelPaths(root).egress;
      const last = readChain(f).entries.at(-1)?.seq ?? 0;
      const h = 'f'.repeat(64);
      const bytes = fs.statSync(f).size;
      writeText(anchorFile(f), JSON.stringify({ v: 1, seq: last + 2, h, bytes, c: sha256(canonical({ seq: last + 2, h, bytes })).slice(0, 16) }));
    });
    // An app's finished note gone while its connection stands: never excused by the rule that Revoke deletes it.
    const standing = (acks: string[]) => acks.filter(x => x.startsWith('slice ')).map(a => a.split(' ')[1]).filter(id => !acks.includes(`revoke ${id}`));
    const revokedOnes = (acks: string[]) => acks.filter(x => x.startsWith('slice ')).map(a => a.split(' ')[1]).filter(id => acks.includes(`revoke ${id}`));
    // Independent of timing (2026-12-02): the worker used to be stopped 0.6 s after it had reported two standing app notes, and whatever
    // it did in that time (on a fast machine, revoking both connections) decided whether a note was left to damage; a second try ran the
    // same seeded steps and ended the same way. Now the worker stops working by itself once it has reported two app notes on
    // connections it has not revoked, and waits to be stopped, so what is on disk is what it reported. The note damaged is one whose
    // connection stands in the connections file, whose folder is on disk and whose write the worker reported. The demand is the same:
    // the loss must be reported.
    await plant('an app\'s finished note lost', (root, acks) => {
      const live = new Set(loadGrants(root).filter(g => !g.revoked).map(g => g.id));
      const id = standing(acks).find(x => live.has(x) && fs.existsSync(path.join(root, 'slices', x)));
      if (!id) throw new Error('the worker left no app note on a standing connection, although it reported two and then stopped working');
      fs.rmSync(path.join(root, 'slices', id), { recursive: true });
    }, acks => new Set(standing(acks)).size >= 2, true);
    await plant('a revoked app\'s note left behind', (root, acks) => {
      const dir = path.join(root, 'slices', revokedOnes(acks)[0], 'v');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, '000001.md'), 'left behind');
    }, acks => revokedOnes(acks).length > 0);
  }
  const left = made.filter(d => fs.existsSync(d));
  if (left.length) failures.push(`left ${left.length} temporary folder(s) behind: ${left.map(d => path.basename(d)).join(', ')}`);
  console.log(failures.length ? `SELF-CHECK FAILED:\n${failures.join('\n')}` : 'self-check: every planted kind of damage was reported, and no undamaged vault was');
  process.exit(failures.length ? 1 : 0);
}

async function main(): Promise<void> {
  if (SELF_CHECK) return selfCheck();
  const results: Trial[] = [];
  const t0 = Date.now();
  for (const kind of ['plain', 'encrypted']) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), `shrugbit-crash-${kind}-`));
    registerRoot(root);
    const env: NodeJS.ProcessEnv = { ...process.env };
    delete process.env.CRASH_UNLOCK;
    if (kind === 'encrypted') {
      const r = encryptVault(root, { keychain: false, snapshot: sqliteSnapshot });
      const keyFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-crash-key-')), 'key');
      fs.writeFileSync(keyFile, r.recoveryKey, { mode: 0o600 });
      env.SHRUGBIT_VAULT_KEY_FILE = keyFile;
      process.env.CRASH_UNLOCK = r.recoveryKey;
    }
    const acked = new Map<string, string>();
    let notes = 0;
    cutsSoFar.access = 0;
    const plan: Array<{ killAfterMs: number | null; point: string | null }> = POINTS
      ? FAILPOINTS.flatMap(pt => Array.from({ length: DEPTH }, (_, i) => ({ killAfterMs: null, point: `${pt}:${i + 1}` })))
      // Kill early (during start-up writes) as well as deep into the run.
      : Array.from({ length: TRIALS }, () => ({ killAfterMs: Math.floor(rnd() < 0.3 ? rnd() * 15 : 15 + rnd() * 400), point: null }));
    try {
      for (let trial = 1; trial <= plan.length; trial++) {
        const { killAfterMs, point } = plan[trial - 1];
        const wenv = point ? { ...env, SHRUGBIT_FAILPOINT: point } : env;
        const acks = await runWorker(root, SEED * 1000 + trial, wenv, killAfterMs);
        const tempLeft = fs.readdirSync(root, { recursive: true }).filter(n => String(n).includes('.tmp-')).length;
        const swept = sweepStaleTemp(root);
        const r = check(root, acks, acked, notes);
        // A cut-off line from this kill may sit at the end of the access log; the next trial's first append ends it.
        cutsSoFar.access += 1;
        notes = r.notes;
        if (tempLeft !== swept) r.problems.push(`${tempLeft} temporary files found, ${swept} swept`);
        const after = fs.readdirSync(root, { recursive: true }).filter(n => String(n).includes('.tmp-')).length;
        if (after) r.problems.push(`${after} temporary files left after the sweep`);
        results.push({ kind, trial, killAfterMs: killAfterMs ?? -1, point, acks: acks.length, problems: r.problems, tempSwept: swept });
        if (r.problems.length) console.log(`${kind} trial ${trial} (${point ? `crash point ${point}` : `killed at ${killAfterMs} ms`} after ${acks.length} finished writes): ${r.problems.join('; ')}`);
      }
    } finally {
      forgetRoot(root);
      fs.rmSync(root, { recursive: true, force: true });
      if (env.SHRUGBIT_VAULT_KEY_FILE) fs.rmSync(path.dirname(env.SHRUGBIT_VAULT_KEY_FILE), { recursive: true, force: true });
    }
  }
  const bad = results.filter(r => r.problems.length);
  const summary = {
    trials: results.length, seed: SEED, seconds: Math.round((Date.now() - t0) / 1000),
    finishedWritesChecked: results.reduce((a, r) => a + r.acks, 0),
    tempFilesSwept: results.reduce((a, r) => a + r.tempSwept, 0),
    trialsWithProblems: bad.length,
    mode: POINTS ? `crash points x ${DEPTH} passes` : 'random kills',
    problems: bad.map(r => ({ kind: r.kind, trial: r.trial, point: r.point, killAfterMs: r.killAfterMs, problems: r.problems })),
  };
  console.log(JSON.stringify({ ...summary, problems: summary.problems.slice(0, 10) }, null, 2));
  if (OUT) fs.writeFileSync(OUT, JSON.stringify({ summary, results }, null, 2));
  process.exit(bad.length ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(2); });
