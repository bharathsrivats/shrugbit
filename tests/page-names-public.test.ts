import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// One name per page (src/ui/layout.ts PAGE_NAMES). Public text must never call a page by a name the app no longer uses.
// History records keep them on purpose.
const ROOT = process.env.PAGE_NAMES_ROOT || path.resolve(__dirname, '..');
const OLD = /\b(?:the |on the |open the |to the |Open the )?(Share|Vault|Tags|Me|Verify|Wishlist|Iron Chest) (?:page|tab)\b/g;
const HISTORY = new Set(['docs/DECISIONS.md', 'docs/BENCHMARKS-2026-09-28.md']);
function walk(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!['node_modules', '.git'].includes(e.name)) walk(p, out); }
    else if (/\.(md|html)$/.test(e.name) && !e.name.includes('.before-')) out.push(p);
  }
  return out;
}
export function oldNameHits(root: string): string[] {
  const files = [...walk(path.join(root, 'publish/clean')), ...walk(path.join(root, 'docs')), path.join(root, 'README.md')]
    .filter(f => fs.existsSync(f) && !HISTORY.has(path.relative(root, f)));
  const hits: string[] = [];
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8').split('\n');
    text.forEach((l, i) => { for (const m of l.matchAll(OLD)) hits.push(`${path.relative(root, f)}:${i + 1}: ${m[0]}`); });
  }
  return hits;
}
describe('public text uses the one name per page', () => {
  it('no public document calls a page by a name the app no longer uses', () => {
    const hits = oldNameHits(ROOT);
    expect(hits, hits.slice(0, 12).join('\n')).toEqual([]);
  });
  it('the scanner sees an old name (so a pass is not blindness)', () => {
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'pn-'));
    fs.mkdirSync(path.join(dir, 'docs'));
    fs.writeFileSync(path.join(dir, 'docs/X.md'), 'Open the Share page and then the Vault page.\n');
    expect(oldNameHits(dir).length).toBe(2);
  });
});
