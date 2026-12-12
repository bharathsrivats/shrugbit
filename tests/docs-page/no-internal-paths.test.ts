/**
 * No shipped comment or document points at a file in the maintainer's own working folder (it is never
 * exported, so the pointer leads nowhere and names an internal layout). Locked benchmark records under bench/ are left alone, and so is
 * the export and clean-scan tests that use such paths as planted test data.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const NAME = new RegExp('(?<![A-Za-z0-9_/.-])p' + 'm/[A-Za-z0-9._-]+');
const SKIP = new Set(['tests/export-internal-notes-2026-11-28.test.ts', 'scripts/export-rules.sh', 'tests/docs-page/no-internal-paths.test.ts', 'scripts/clean-scan.mjs', 'tests/clean-export-rules-2026-12-06.test.ts']);
function walk(dir: string, out: string[] = []): string[] {
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walk(rel, out); } else if (/\.(ts|mts|mjs|sh|md|yml|yaml|txt|html)$/.test(e.name)) out.push(rel);
  }
  return out;
}

describe('no pointer into the internal working folder', () => {
  const files = ['src', 'scripts', 'docs', 'tests', 'deploy'].flatMap(d => walk(d)).filter(f => !SKIP.has(f) && !f.startsWith('docs/launch/'));
  it('looks at a real set of files', () => expect(files.length).toBeGreaterThan(300));
  it('finds none', () => {
    const hits = files.filter(f => NAME.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
    expect(hits).toEqual([]);
  });
});
