// The hosted image must not fetch a prebuilt SQLite binary unchecked: npm ci runs with install scripts off, and a later step builds
// better-sqlite3 from source (or compares a SHA-256). Static check of deploy/Dockerfile.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const lines = fs.readFileSync(path.resolve(__dirname, '..', 'deploy', 'Dockerfile'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('#'));

describe('deploy/Dockerfile native module', () => {
  it('runs every npm ci with --ignore-scripts', () => {
    const ci = lines.filter((l) => /\bnpm (ci|install)\b/.test(l));
    expect(ci.length).toBeGreaterThan(0);
    for (const l of ci) expect(l).toMatch(/--ignore-scripts/);
  });
  it('builds better-sqlite3 from source (no download step) or checks a SHA-256, after npm ci', () => {
    const ciAt = lines.findIndex((l) => /\bnpm ci\b/.test(l));
    const later = lines.slice(ciAt + 1);
    // The package's build-release script is node-gyp alone; its "install" script (prebuild-install first) must not be what runs.
    const source = later.some((l) => /cd node_modules\/better-sqlite3 && npm run build-release\b/.test(l) && /test -f build\/Release\/better_sqlite3\.node/.test(l));
    const script = (JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'node_modules', 'better-sqlite3', 'package.json'), 'utf8')) as { scripts: Record<string, string> }).scripts['build-release'];
    expect(script).toBe('node-gyp rebuild --release');
    const sha = later.some((l) => /sha256sum|shasum -a 256/.test(l) && /[0-9a-f]{64}/.test(l));
    expect(source || sha).toBe(true);
  });
  it('no step lets npm run install scripts again (no bare npm rebuild of everything, no ignore-scripts=false)', () => {
    for (const l of lines) { expect(l).not.toMatch(/ignore-scripts[= ]false/); expect(l).not.toMatch(/npm rebuild\b|npm run install\b|prebuild-install/); }
  });
});
