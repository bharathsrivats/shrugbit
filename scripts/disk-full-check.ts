/**
 * A full disk (macOS). A 32 MB disk image is made and mounted; a made-up vault (the connection simulator's person,
 * which is encrypted because it holds Iron Chest items) is put on it, checked encrypted and then with encryption off; the disk is filled to the last byte; and every kind of write is tried. Each must
 * fail with an error and leave every existing file byte-identical. An app's read must not be served when its access
 * record cannot be written ("every read is logged"). Then the space is freed: everything must work again, and the
 * ledger's hash chains must still verify.
 *
 * Usage: npx tsx scripts/disk-full-check.ts
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { buildVault, makePerson, removeBuiltVaults } from './sim-apps.js';
import { registerRoot, decryptVault, unlock, writeFileAtomic } from '../src/secure/vault-fs.js';
import { closeIndex } from '../src/understand/store.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { createGrant, loadGrants } from '../src/connect/grants.js';
import { readAccess } from '../src/connect/ledger.js';
import { addItem, listContext } from '../src/context/vault.js';
import { addChestItem } from '../src/chest/chest.js';
import { saveDraft, approveProfileFile } from '../src/profile/store.js';
import { readChain } from '../src/sentinel/chain.js';
import { sentinelPaths } from '../src/sentinel/state.js';

if (process.platform !== 'darwin') { console.log('skipped: needs macOS (hdiutil)'); process.exit(0); }

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-diskfull-'));
const img = path.join(tmp, 'full.dmg');
const mnt = path.join(tmp, 'mnt');
const filler = () => path.join(mnt, 'filler.bin');

function walk(dir: string, out = new Map<string, string>()): Map<string, string> {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.set(p, createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
  }
  return out;
}

function fill(): number {
  const fd = fs.openSync(filler(), 'a');
  let written = 0;
  for (const size of [1 << 20, 1 << 16, 1 << 12, 512, 1]) {
    const buf = Buffer.alloc(size, 7);
    for (;;) { try { fs.writeSync(fd, buf); written += size; } catch { break; } }
  }
  fs.closeSync(fd);
  return written;
}

interface Row { phase: string; op: string; outcome: string; ok: boolean; note?: string }

async function main() {
  execFileSync('hdiutil', ['create', '-size', '32m', '-fs', 'HFS+', '-volname', 'ShrugbitFull', '-o', img], { stdio: 'ignore' });
  fs.mkdirSync(mnt);
  execFileSync('hdiutil', ['attach', img, '-mountpoint', mnt, '-nobrowse', '-quiet']);
  const fake = await startFakeOllama(['mxbai-embed-large:latest', 'granite4:tiny-h']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  const rows: Row[] = [];
  try {
    const P = makePerson(40, 3, 'A');
    const V = await buildVault(P, 'A', fake);
    const root = path.join(mnt, 'vault');
    fs.cpSync(V.root, root, { recursive: true });
    registerRoot(root);
    // The simulator's vault is encrypted (Iron Chest items need it); its copy opens with the same passphrase.
    if (!unlock(root, 'simulator passphrase, long enough')) throw new Error('could not unlock the copied vault');

    for (const phase of ['encrypted', 'plain'] as const) {
      // Turning encryption off the way the Vault page does it.
      if (phase === 'plain') { closeIndex(root); decryptVault(root, { restoreDb: (file, data) => writeFileAtomic(file, data) }); }
      const reader = loadGrants(root).find(g => g.vendor === 'Everything shareable')!;
      const read = async (method: string, args: Record<string, unknown>) => {
        resetRateLimits();
        const before = readAccess(root, 100000).length;
        let content = false, errored = false;
        try {
          const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: method, arguments: args } }, { root, grant: reader, surface: 'mcp-http' }) as { result?: { content?: Array<{ text?: string }>; isError?: boolean }; error?: unknown };
          content = !!r.result && !r.result.isError && (r.result.content ?? []).some(c => (c.text ?? '').length > 40);
          errored = !!r.error || !!r.result?.isError;
        } catch { errored = true; }
        const logged = readAccess(root, 100000).length > before;
        return { content, errored, logged };
      };
      // Before: reads work and are logged.
      const base = await read('get_context', { max_tokens: 4000 });
      rows.push({ phase, op: 'read before filling', outcome: JSON.stringify(base), ok: base.content && base.logged });

      let files = walk(root);
      const freed = fill();
      const unchanged = (op: string) => {
        const now = walk(root);
        const changed = [...files].filter(([p, h]) => now.get(p) !== h).map(([p]) => path.relative(root, p));
        const added = [...now.keys()].filter(p => !files.has(p)).map(p => path.relative(root, p));
        return { changed, added, ok: changed.length === 0 && added.length === 0, op };
      };
      const tryWrite = (op: string, f: () => unknown) => {
        files = walk(root); // reads in between may have added log lines; each write is judged on its own
        let outcome = 'no error';
        try { f(); } catch (e) { outcome = `refused: ${(e as Error).message.slice(0, 90)}`; }
        const u = unchanged(op);
        rows.push({ phase, op: `${op} (disk full)`, outcome, ok: outcome.startsWith('refused') && u.ok, note: u.ok ? undefined : `changed ${u.changed.join(', ') || '-'}; new ${u.added.join(', ') || '-'}` });
      };
      // A read is fine either way, as long as it is never served unlogged. (A short log line can still fit in the space
      // left inside the log file's last disk block, so a full disk does not always stop the log.)
      for (const [m, a] of [['get_context', { max_tokens: 4000 }], ['search', { query: P.sentences.find(s => s.kind === 'shareable')!.marker }]] as const) {
        const r = await read(m, a as Record<string, unknown>);
        rows.push({ phase, op: `app ${m} (disk full)`, outcome: JSON.stringify(r), ok: !r.content || r.logged, note: r.content && !r.logged ? 'SERVED WITHOUT A LOG RECORD' : undefined });
      }
      // The log that cannot be written at all: the access log made read-only. A read must then not be served.
      const accessLog = path.join(root, 'access-log.jsonl');
      if (fs.existsSync(accessLog)) {
        fs.chmodSync(accessLog, 0o444);
        for (const [m, a] of [['get_context', { max_tokens: 4000 }], ['search', { query: P.sentences.find(s => s.kind === 'shareable')!.marker }]] as const) {
          const r = await read(m, a as Record<string, unknown>);
          rows.push({ phase, op: `app ${m} (access log not writable)`, outcome: JSON.stringify(r), ok: !r.content, note: r.content ? 'SERVED WITHOUT A LOG RECORD' : undefined });
        }
        fs.chmodSync(accessLog, 0o600);
      } else rows.push({ phase, op: 'access log not writable', outcome: 'no access-log.jsonl found', ok: false });
      tryWrite('add a note', () => addItem({ kind: 'note', text: 'A new note written while the disk is full, with enough words to matter.', share: 'personal' }, root));
      tryWrite('connect an app', () => createGrant({ vendor: 'Disk-full app', kinds: ['note'], shares: ['personal'] }, root));
      tryWrite('approve a profile file', () => { saveDraft({ files: { 'about.md': '# About me\n\n- Writes while the disk is full.\n' }, flags: [], held: [], model: 'test', created: new Date().toISOString() }, root); approveProfileFile('about.md', root); });
      if (phase === 'encrypted') tryWrite('add an Iron Chest item', () => addChestItem({ label: 'Test value', kind: 'text', value: 'quartz meridian lantern' }, root));
      const chains = [readChain(sentinelPaths(root).decisions), readChain(sentinelPaths(root).egress)];
      rows.push({ phase, op: 'hash chains while full', outcome: chains.map(c => `${c.entries.length} entries, ${c.ok ? 'ok' : c.reason}`).join('; '), ok: chains.every(c => c.ok) });

      fs.rmSync(filler());
      const after = await read('get_context', { max_tokens: 4000 });
      rows.push({ phase, op: `read after freeing ${(freed / 1e6).toFixed(1)} MB`, outcome: JSON.stringify(after), ok: after.content && after.logged });
      let added = 'no';
      try { addItem({ kind: 'note', text: 'A note written after the space came back, with enough words.', share: 'personal' }, root); added = 'yes'; } catch (e) { added = (e as Error).message; }
      rows.push({ phase, op: 'add a note after freeing', outcome: added, ok: added === 'yes' });
      const notes = listContext(root).length;
      const chains2 = [readChain(sentinelPaths(root).decisions), readChain(sentinelPaths(root).egress)];
      rows.push({ phase, op: 'vault after freeing', outcome: `${notes} notes readable; chains ${chains2.map(c => (c.ok ? 'ok' : c.reason)).join(', ')}`, ok: chains2.every(c => c.ok) && notes > 0 });
    }
  } finally {
    await fake.close();
    removeBuiltVaults();
    try { execFileSync('hdiutil', ['detach', mnt, '-force', '-quiet']); } catch { /* already gone */ }
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  for (const r of rows) console.log(`${r.ok ? 'PASS' : 'FAIL'}  [${r.phase}] ${r.op}: ${r.outcome}${r.note ? `  <-- ${r.note}` : ''}`);
  const bad = rows.filter(r => !r.ok).length;
  console.log(bad ? `${bad} of ${rows.length} checks FAILED` : `all ${rows.length} checks passed`);
  process.exit(bad ? 1 : 0);
}

main().catch(e => { console.error(e); try { execFileSync('hdiutil', ['detach', mnt, '-force', '-quiet']); } catch { /* */ } process.exit(1); });
