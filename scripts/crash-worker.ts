/**
 * The process the crash test kills. It does what a busy person and their apps do to a vault, as fast as it can: new
 * notes, edits, connections made and revoked, Iron Chest items, app reads logged, tamper-evident entries, an app's
 * own note, tags. After each operation finishes it prints one line ("ack ..."), so the test knows which writes were
 * complete before the kill. Not part of the app; run only by scripts/crash-test.ts.
 *
 * Usage: tsx scripts/crash-worker.ts <vault folder> <seed>
 */
import path from 'node:path';
import { createHash } from 'node:crypto';
import { addItem, listContext, updateItem } from '../src/context/vault.js';
import { createGrant, loadGrants, revokeGrant } from '../src/connect/grants.js';
import { addChestItem, deleteChestItem, listChest } from '../src/chest/chest.js';
import { appendAccess } from '../src/connect/ledger.js';
import { appendChained } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';
import { writeSlice } from '../src/connect/slices.js';
import { createTag } from '../src/context/tags.js';
import { registerRoot, vaultStatus } from '../src/secure/vault-fs.js';

const [root, seedArg] = process.argv.slice(2);
if (!root) { console.error('usage: crash-worker <vault> <seed>'); process.exit(2); }
registerRoot(root);
const sealed = vaultStatus(root).encrypted;
if (sealed && !vaultStatus(root).unlocked) { console.error('locked'); process.exit(3); }

let s = Number(seedArg ?? 1) >>> 0;
const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = <T>(a: T[]): T => a[Math.floor(rnd() * a.length)];
const sha = (t: string) => createHash('sha256').update(t).digest('hex').slice(0, 16);
const ack = (line: string) => process.stdout.write(`ack ${line}\n`);

// CRASH_WORKER_HOLD=standing-notes (the self-check's "an app's finished note lost"): once it has reported a note, a connection, an
// access entry and an app's own note on two connections it has not revoked, the worker stops working and waits to be stopped. What
// is on disk is then exactly what it reported, however fast or slow the machine is.
const hold = process.env.CRASH_WORKER_HOLD === 'standing-notes';
const did = new Set<string>();
const standing = new Set<string>();
const held = () => hold && standing.size >= 2 && did.has('note') && did.has('grant') && did.has('access');

process.stdout.write('ready\n');
let n = 0;
const ops = ['note', 'note', 'note', 'edit', 'grant', 'revoke', 'access', 'access', 'egress', 'egress', 'slice', 'tag', ...(sealed ? ['chest', 'unchest'] : [])];
for (;;) {
  if (held()) { process.stdout.write('holding\n'); setInterval(() => undefined, 60_000); break; }
  n++;
  const op = pick(ops);
  try {
    switch (op) {
      case 'note': {
        // Long enough to need more than one disk block, so a cut write could leave a visibly partial file.
        const reps = 1 + Math.floor(rnd() * 200);
        const text = `Note ${seedArg}-${n}: ${'the quick brown fox jumps over the lazy dog. '.repeat(reps)}`;
        const f = addItem({ kind: 'note', text, share: 'personal', title: `crash ${seedArg}-${n}`, maxChars: 20_000 }, root);
        // The note's whole text is checked after the kill by counting the repeated sentence.
        ack(`note ${f.id} ${reps}`);
        did.add('note');
        break;
      }
      case 'edit': {
        const all = listContext(root);
        if (!all.length) break;
        const f = pick(all);
        updateItem(f.id, { priority: 1 + Math.floor(rnd() * 5) }, root);
        ack(`edit ${f.id}`);
        break;
      }
      case 'grant': {
        const { grant } = createGrant({ vendor: `App ${n}`, kinds: ['note'], shares: ['personal'], allowSlice: true }, root);
        ack(`grant ${grant.id}`);
        did.add('grant');
        break;
      }
      case 'revoke': {
        const live = loadGrants(root).filter(g => !g.revoked);
        if (!live.length) break;
        const g = pick(live);
        standing.delete(g.id);
        if (revokeGrant(g.id, root)) ack(`revoke ${g.id}`);
        break;
      }
      case 'access': {
        appendAccess({ grantId: null, vendor: 'crash test', surface: 'mcp-http', action: 'fetch', ids: [`n${n}`], bytes: n, outcome: 'ok' }, root);
        ack(`access n${n}`);
        did.add('access');
        break;
      }
      case 'egress': {
        const e = appendChained(sentinelPaths(root).egress, 'crash-test', { n });
        ack(`egress ${e.seq}`);
        break;
      }
      case 'slice': {
        const live = loadGrants(root).filter(g => !g.revoked && g.allowSlice);
        if (!live.length) break;
        const g = pick(live);
        const content = `slice ${n} ${'x'.repeat(Math.floor(rnd() * 1900))}`;
        writeSlice(g, { content }, root);
        ack(`slice ${g.id} ${sha(content)}`);
        standing.add(g.id);
        break;
      }
      case 'tag': {
        const t = createTag({ name: `tag ${seedArg} ${n}`, description: 'crash test', silo: 'work', examples: [`example sentence number ${n} about planning a team offsite`] }, root);
        ack(`tag ${t.id}`);
        break;
      }
      case 'chest': {
        if (listChest(root).length >= 150) break;
        const it = addChestItem({ label: `Account ${n}`, kind: 'account', value: `${10_000_000 + n}${Math.floor(rnd() * 1e6)}` }, root);
        ack(`chest ${it.id}`);
        break;
      }
      case 'unchest': {
        const items = listChest(root);
        if (!items.length) break;
        const it = pick(items);
        if (deleteChestItem(it.id, root)) ack(`unchest ${it.id}`);
        break;
      }
    }
  } catch (e) {
    // Refusals by design (a slice's rate limit, a duplicate tag name) are not crashes: keep going.
    if (!/rate|limit|already|exists|at most/i.test(String((e as Error).message))) { console.error(`op ${op} failed: ${(e as Error).stack}`); process.exit(4); }
  }
}

export { path };
