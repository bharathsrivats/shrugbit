// What every search reads, kept between searches (2026-10-29): the passages and their vectors are read once and kept until
// the index changes (a write here, or on disk by another process), and dropped on lock. At 30,000 notes a search had taken
// 9.4 s, most of it reading and decoding everything again (BENCHMARKS 35).
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { IndexStore, cachedIndexRoots } from '../src/understand/store.js';
import { encryptVault, lock, unlock } from '../src/secure/vault-fs.js';
import type { Chunk } from '../src/understand/chunk.js';

const REPO = path.resolve(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); });
function vault(): string { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-readcache-')); made.push(d); return d; }
const chunk = (i: number, text = `Passage ${i} about the Harrow roadmap.`): Chunk => ({ id: `c${i}`, fileId: `n${Math.floor(i / 10)}`, ord: i % 10, heading: 'Note', text, hash: `h${i}-${text.length}`, kind: 'note', share: 'personal', title: 'Note', tokens: 8, silo: 'work', bucket: 'work/meetings', state: 'shareable', spans: [`k${i}`] });
const vec = (i: number) => Float32Array.from({ length: 64 }, (_, j) => Math.sin(i + j));
function fill(root: string, n: number): void {
  const s = new IndexStore(root);
  try { s.replaceChunks(Array.from({ length: n }, (_, i) => chunk(i))); s.putVectors(Array.from({ length: n }, (_, i) => ({ chunkId: `c${i}`, role: 'body', model: 'm', vec: vec(i) }))); } finally { s.close(); }
}
const read = (root: string) => { const s = new IndexStore(root); try { return { chunks: s.chunks(), vectors: s.vectors('m', { only: 'body' }) }; } finally { s.close(); } };

describe('search reads kept between searches', () => {
  it('a second search reads the same passages, far faster; a change here is seen at once', () => {
    const root = vault();
    fill(root, 20_000);
    let t = performance.now(); const a = read(root); const cold = performance.now() - t;
    // The fastest of five kept reads (2026-11-06): a kept read takes about 1 ms against about 70 ms from disk (80 times faster,
    // measured: measurements/post-freeze-2026-11-06/read-cache-ratio.txt), so one pause of the test worker landing on a single
    // timed read made it look slow (26 to 32 ms, in 3 gate runs out of 36 rounds). The bar is unchanged.
    let b = read(root);
    let warm = Infinity;
    for (let k = 0; k < 5; k++) { t = performance.now(); b = read(root); warm = Math.min(warm, performance.now() - t); }
    expect(b.chunks).toEqual(a.chunks);
    expect(b.vectors.size).toBe(20_000);
    expect(warm).toBeLessThan(cold / 5);
    const s = new IndexStore(root);
    // A passage whose words change gets a new id (as the index makes them), so the old one goes and the new one comes.
    try { s.replaceChunks([{ ...chunk(0, 'Passage 0, changed.'), id: 'c0-new' }, ...Array.from({ length: 19_999 }, (_, i) => chunk(i + 1))]); } finally { s.close(); }
    const now = read(root).chunks;
    expect(now.some(c => c.text === 'Passage 0, changed.')).toBe(true);
    expect(now.some(c => c.id === 'c0')).toBe(false);
  });

  it('a change written by another process is seen by the next search here', () => {
    const root = vault();
    fill(root, 50);
    expect(read(root).chunks.length).toBe(50);
    const f = path.join(root, '..', `${path.basename(root)}-w.mts`);
    fs.writeFileSync(f, `import { IndexStore } from ${JSON.stringify(path.join(REPO, 'src/understand/store.ts'))};
const s = new IndexStore(${JSON.stringify(root)}); s.replaceChunks([{ id: 'only', fileId: 'n', ord: 0, heading: 'N', text: 'Written elsewhere.', hash: 'h', kind: 'note', share: 'personal', title: 'N', tokens: 2, silo: 'work', bucket: 'work/meetings', state: 'shareable', spans: [] }]); s.close();`);
    const r = spawnSync(path.join(REPO, 'node_modules/.bin/tsx'), [f], { encoding: 'utf8' });
    fs.rmSync(f, { force: true });
    expect(r.status, r.stderr).toBe(0);
    const after = read(root).chunks;
    expect(after.map(c => c.text)).toEqual(['Written elsewhere.']);
  });

  it('what is kept cannot be changed by a reader', () => {
    const root = vault();
    fill(root, 3);
    const { chunks } = read(root);
    expect(() => { (chunks[0] as { text: string }).text = 'tampered'; }).toThrow();
    expect(read(root).chunks[0].text).toBe('Passage 0 about the Harrow roadmap.');
  });

  it('locking drops what was kept: no passage text outlives a lock', () => {
    const root = vault();
    const recovery = encryptVault(root, { keychain: false }).recoveryKey;
    fill(root, 5);
    read(root);
    expect(cachedIndexRoots()).toContain(path.resolve(root));
    lock(root);
    expect(cachedIndexRoots()).not.toContain(path.resolve(root));
    expect(unlock(root, recovery)).toBe(true);
    expect(read(root).chunks.length).toBe(5);
  });
});
