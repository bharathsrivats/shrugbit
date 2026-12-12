import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

// 
// Scope: publish/clean/**, README.md, docs/*.md (history files excepted) and the app's own screens (src/ui).
const ROOT = process.env.FILED_FIGURE_ROOT || path.resolve(__dirname, '..');
const HISTORY = /^docs\/(?:DECISIONS\.md|BENCHMARKS-[^/]*\.md)$/;
const ROUNDED = /\babout (?:25\s*%|25 percent|a quarter\b|one in four\b)|\brounded down\b|\brounds (?:this|it) down\b|\bbelow the measured\b/i;
const FILING = /\bno tap\b|\bfiled\b|\bfiling\b|\bwithout (?:a |your )?tap\b|30\.3\s*%/i;
function walk(dir: string, re: RegExp, deep: boolean, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (deep && !['node_modules', '.git'].includes(e.name)) walk(p, re, deep, out); }
    else if (re.test(e.name) && !e.name.includes('.before-')) out.push(p);
  }
  return out;
}
export function roundedFilingHits(root: string): string[] {
  const files = [
    ...walk(path.join(root, 'publish/clean'), /\.(md|html|txt)$/, true),
    path.join(root, 'README.md'),
    ...walk(path.join(root, 'docs'), /\.md$/, false),
    ...walk(path.join(root, 'src/ui'), /\.ts$/, true),
  ].filter(f => fs.existsSync(f) && !HISTORY.test(path.relative(root, f)));
  const hits: string[] = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((l, i) => {
      if (ROUNDED.test(l) && FILING.test(l)) hits.push(`${path.relative(root, f)}:${i + 1}: ${l.slice(0, 160)}`);
    });
  }
  return hits;
}
describe('filing with no tap is stated as measured', () => {
  it('no public text rounds the no-tap filing figure down to about 25% or explains a rounding', () => {
    const hits = roundedFilingHits(ROOT);
    expect(hits, hits.slice(0, 12).join('\n')).toEqual([]);
  });
  it('the scanner sees the rounded wording (so a pass is not blindness)', () => {
    const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'ff-'));
    fs.mkdirSync(path.join(dir, 'docs'));
    fs.mkdirSync(path.join(dir, 'publish/clean/docs'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'publish/clean/docs/X.md'), 'Shrugbit filed about 25% of one-tag lines with no tap.\nTry it in about a quarter of an hour.\n');
    fs.writeFileSync(path.join(dir, 'docs/DECISIONS.md'), 'History: filed about 25% with no tap.\n');
    fs.writeFileSync(path.join(dir, 'README.md'), 'Filing with no tap: 30.3% (63 of 208).\n');
    expect(roundedFilingHits(dir)).toEqual(['publish/clean/docs/X.md:1: Shrugbit filed about 25% of one-tag lines with no tap.']);
  });
});
