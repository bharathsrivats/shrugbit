// One version everywhere. The walk-through on 2026-10-02 found three: the pages said v0.2, the connector told apps 0.3.0,
// and package.json (what a release is tagged from) said 0.1.0.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import { VERSION } from '../src/version.js';
import { SERVER_VERSION } from '../src/connect/mcp.js';
import { page } from '../src/ui/layout.js';

const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };

describe('one version everywhere', () => {
  it('the connector, the pages and the command line show the version in package.json, and no other', () => {
    expect(VERSION).toBe(pkg.version);
    expect(SERVER_VERSION).toBe(pkg.version);
    // No page shows a version number (the connector and the command line still do).
    const html = page({ title: 'x', tab: 'start', body: '', nonce: 'n' });
    expect(html).not.toContain(`v${pkg.version}`);
    expect(html).not.toMatch(/Shrugbit v\d/);
    expect(html).toContain('Nothing leaves this machine unless you grant it');
    // No version written by hand anywhere in the code that runs.
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name.endsWith('.ts') ? [`${d}/${e.name}`] : []));
    const src = new URL('../src', import.meta.url).pathname;
    const stray = walk(src).filter(f => /\bv\d+\.\d+(?:\.\d+)?\b|(?:version|VERSION)\s*[:=]\s*'\d+\.\d+\.\d+'/.test(fs.readFileSync(f, 'utf8')));
    expect(stray.map(f => f.slice(src.length + 1))).toEqual([]);
  });
});

describe('the shared self-check text carries no version number', () => {
  it('the text a person copies from "Check Shrugbit yourself" names no version (the command line report keeps its own)', async () => {
    const { runSelftest } = await import('../src/selftest.js');
    const os = await import('node:os');
    const path = await import('node:path');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-version-share-'));
    try {
      const r = await runSelftest({ root, server: null, lsof: () => '', handles: () => [], configs: {}, synced: () => null });
      expect(r.share).toContain('Shrugbit self-check, ');
      expect(r.share).not.toMatch(/self-check, version|\bv?\d+\.\d+\.\d+/i);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
  });
});
