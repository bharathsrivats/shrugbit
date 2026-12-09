// The licence is named in the legal files only. Every other file says "see LICENSE", so the text of the licence can change
// in one place. This reads the files git tracks, so a new page that names the licence is caught.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { TAG_THRESHOLDS } from '../src/sentinel/tagger.js';

const ROOT = path.resolve(__dirname, '..');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
// Legal files and records that must name it, plus files whose text is data for other tests (licence ids in a bill of materials).
const LEGAL = new Set([
  'LICENSE', 'NOTICE', 'CLA.md', 'package.json', 'package-lock.json', 'packaging/homebrew/shrugbit.rb', 'scripts/license-check.mjs',
  'scripts/publish-check.sh', 'docs/DECISIONS.md', 'tests/publish-check.test.ts', 'tests/enterprise-mac.test.ts', 'tests/enterprise-sbom.test.ts',
  'tests/demo-launcher.test.ts', 'tests/docs-licence-neutral.test.ts',
  // The public README and FAQ say in one sentence what the licence is (source available, noncommercial, unchanged) and point at LICENSE.
  'publish/clean/README.md', 'publish/clean/docs/FAQ.md',
  // In the public tree those two files sit at the top (there is no publish/clean folder there).
  ...(fs.existsSync(path.join(ROOT, 'publish', 'clean')) ? [] : ['README.md', 'docs/FAQ.md']),
]);
const TEXT = /\.(md|html|ts|mts|mjs|js|sh|yml|yaml|json|command|txt|rb)$/;

describe('the licence is named in the legal files only', () => {
  it('no other tracked text file names the licence (AGPL, Affero, BUSL, Business Source, PolyForm)', () => {
    const bad: string[] = [];
    for (const f of tracked) {
      if (LEGAL.has(f) || !TEXT.test(f) || f.startsWith('node_modules/') || f.startsWith('bench/') || f.startsWith('docs/bench/') || f.startsWith('tests/fixtures/')) continue;
      const p = path.join(ROOT, f);
      if (!fs.existsSync(p)) continue;
      const lines = fs.readFileSync(p, 'utf8').split('\n');
      lines.forEach((l, i) => { if (/\bAGPL\b|\bAffero\b|\bBUSL\b|Business Source|PolyForm/i.test(l)) bad.push(`${f}:${i + 1}: ${l.trim().slice(0, 100)}`); });
    }
    expect(bad).toEqual([]);
  });
  it('no page or document calls the project "free and open source"', () => {
    const bad: string[] = [];
    for (const f of tracked.filter(f => /^(README\.md|CONTRIBUTING\.md|docs\/[^/]+\.md|site\/index\.html)$/.test(f))) {
      const p = path.join(ROOT, f);
      if (!fs.existsSync(p)) continue;
      fs.readFileSync(p, 'utf8').split('\n').forEach((l, i) => { if (/free and open[- ]source|is open[- ]source|\bopen[- ]source \(/i.test(l)) bad.push(`${f}:${i + 1}: ${l.trim().slice(0, 100)}`); });
    }
    expect(bad).toEqual([]);
  });
});

describe('the specification states the tag rule the code applies', () => {
  const spec = fs.readFileSync(path.join(ROOT, 'docs/SPEC.md'), 'utf8');
  it('the best tag\'s floor and the runner-up limits in SPEC section 3.1 are the values of TAG_THRESHOLDS', () => {
    const t = TAG_THRESHOLDS;
    const floors = new Set([t.strict.floor, t.balanced.floor, t.relaxed.floor]);
    expect(floors.size).toBe(1);
    const floor = [...floors][0]!.toFixed(2);
    expect(spec).toContain(`the best tag's own score is at least ${floor}`);
    expect(spec).toContain(`(${t.strict.second.toFixed(2)} Strict, ${t.balanced.second.toFixed(2)} Balanced, ${t.relaxed.second.toFixed(2)} Relaxed)`);
    expect(new Set([t.strict.ratio, t.balanced.ratio, t.relaxed.ratio])).toEqual(new Set([0.5]));
    expect(spec).toContain('less than half of the best score');
  });
});
