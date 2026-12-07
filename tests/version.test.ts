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
    expect(page({ title: 'x', tab: 'start', body: '', nonce: 'n' })).toContain(`Shrugbit v${pkg.version}.`);
    // No version written by hand anywhere in the code that runs.
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(`${d}/${e.name}`) : e.name.endsWith('.ts') ? [`${d}/${e.name}`] : []));
    const src = new URL('../src', import.meta.url).pathname;
    const stray = walk(src).filter(f => /\bv\d+\.\d+(?:\.\d+)?\b|(?:version|VERSION)\s*[:=]\s*'\d+\.\d+\.\d+'/.test(fs.readFileSync(f, 'utf8')));
    expect(stray.map(f => f.slice(src.length + 1))).toEqual([]);
  });
});
