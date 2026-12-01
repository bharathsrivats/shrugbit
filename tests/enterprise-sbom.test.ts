// The bill of materials a release attaches (scripts/sbom.mjs, 2026-10-27): every package Shrugbit ships, each with its version
// and licence, judged against the lockfile read separately. npm's own output (10.9.8) left out 3 of the 42 shipped packages
// and named the top entry after the checkout's folder; the script completes it from the lockfile and refuses to write an
// incomplete list. Each check below is broken on purpose (a package missing, no version, no licence, a development package
// listed, the wrong top entry) and must be caught.
import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSbom, completeSbom, shippedPackages, installedPackages, ADDED } from '../scripts/sbom.mjs';

const ROOT = path.join(__dirname, '..');
const pkg = { name: 'demo-app', version: '1.2.3' };
const lock = {
  lockfileVersion: 3,
  packages: {
    '': { name: 'demo-app', version: '1.2.3', dependencies: { left: '^1.0.0' }, devDependencies: { tool: '^9.0.0' } },
    'node_modules/left': { version: '1.0.0', license: 'MIT', integrity: `sha512-${Buffer.alloc(64, 1).toString('base64')}`, resolved: 'https://registry.npmjs.org/left/-/left-1.0.0.tgz', dependencies: { right: '^2.0.0' } },
    'node_modules/left/node_modules/right': { version: '2.0.0', license: '(MIT OR Apache-2.0)' },
    'node_modules/tool': { version: '9.0.0', license: 'MIT', dev: true },
    'node_modules/alias-name': { name: 'real-name', version: '3.0.0', license: 'ISC' },
  },
};
const component = (name: string, version: string, licenses: unknown[] = [{ license: { id: 'MIT' } }]) => ({ 'bom-ref': `${name}@${version}`, type: 'library', name, version, licenses });
const good = () => ({
  bomFormat: 'CycloneDX', specVersion: '1.5',
  metadata: { component: { 'bom-ref': 'demo-app@1.2.3', name: 'demo-app', version: '1.2.3', licenses: [{ license: { id: 'AGPL-3.0-only' } }] } },
  components: [component('left', '1.0.0'), component('right', '2.0.0', [{ expression: '(MIT OR Apache-2.0)' }]), component('real-name', '3.0.0', [{ license: { id: 'ISC' } }])],
  dependencies: [],
});

describe('what ships, from the lockfile', () => {
  it('every production package at every level, by its real name; no development package', () => {
    const { packages, problems } = shippedPackages(lock);
    expect([...packages.keys()].sort()).toEqual(['left@1.0.0', 'real-name@3.0.0', 'right@2.0.0']);
    expect(problems).toEqual([]);
  });
  it('a linked folder cannot be listed from the lockfile: it is a problem, not a silent gap', () => {
    const { problems } = shippedPackages({ packages: { '': {}, 'node_modules/x': { link: true, resolved: '../x' } } });
    expect(problems.join(' ')).toMatch(/link/);
  });
  it('a lockfile without a packages section is refused', () => {
    expect(() => shippedPackages({ lockfileVersion: 1, dependencies: {} })).toThrow(/lockfile version 2/);
  });
});

describe('the check', () => {
  it('passes a complete list', () => {
    expect(checkSbom(good(), lock, pkg)).toEqual([]);
  });
  it('catches a shipped package that is not listed', () => {
    const s = good(); s.components = s.components.filter(c => c.name !== 'right');
    expect(checkSbom(s, lock, pkg)).toContain('right@2.0.0 ships but is not listed');
  });
  it('catches a package with no version', () => {
    const s = good(); (s.components[0] as { version?: string }).version = '';
    expect(checkSbom(s, lock, pkg).join('\n')).toMatch(/left has no version/);
  });
  it('catches a package with no licence (an empty list, or an empty expression)', () => {
    for (const licenses of [[], [{ expression: ' ' }], [{ license: {} }]]) {
      const s = good(); s.components[0].licenses = licenses;
      expect(checkSbom(s, lock, pkg)).toContain('left@1.0.0 has no licence');
    }
  });
  it('catches a development package listed as if it shipped', () => {
    const s = good(); s.components.push(component('tool', '9.0.0'));
    expect(checkSbom(s, lock, pkg)).toContain('tool@9.0.0 is listed but does not ship (a development package, or not in the lockfile)');
  });
  it('catches a top entry named after the folder, or with the wrong version or no licence', () => {
    const s = good(); s.metadata.component.name = 'agent-a16ee1de85637167b'; s.metadata.component.version = '0.0.1'; s.metadata.component.licenses = [];
    const p = checkSbom(s, lock, pkg);
    expect(p).toContain('the top entry is named "agent-a16ee1de85637167b", not "demo-app"');
    expect(p).toContain('the top entry has version "0.0.1", not "1.2.3"');
    expect(p).toContain('the top entry has no licence');
  });
  it('refuses a document that is not CycloneDX', () => {
    expect(checkSbom({ ...good(), bomFormat: 'SPDX' }, lock, pkg)).toContain('not a CycloneDX document');
  });
});

describe('completing npm\'s output', () => {
  it('adds what npm left out, marked, with its licence, hash and links; renames the top entry', () => {
    const s = good(); s.components = s.components.filter(c => c.name !== 'right'); s.metadata.component.name = 'some-folder';
    const { sbom, added } = completeSbom(s, lock, pkg);
    expect(added).toEqual(['right@2.0.0']);
    const right = sbom.components.find((c: { name: string }) => c.name === 'right');
    expect(right.licenses).toEqual([{ expression: '(MIT OR Apache-2.0)' }]);
    expect(right.properties).toContainEqual({ name: ADDED, value: 'package-lock.json' });
    expect(sbom.metadata.component.name).toBe('demo-app');
    expect(sbom.dependencies).toContainEqual({ ref: 'left@1.0.0', dependsOn: ['right@2.0.0'] });
    expect(sbom.dependencies).toContainEqual({ ref: 'demo-app@1.2.3', dependsOn: ['left@1.0.0'] });
    expect(checkSbom(sbom, lock, pkg)).toEqual([]);
  });
  it('never invents a licence: a lockfile entry without one stays a problem', () => {
    const l = structuredClone(lock) as typeof lock; delete (l.packages['node_modules/left/node_modules/right'] as { license?: string }).license;
    const s = good(); s.components = s.components.filter(c => c.name !== 'right');
    const { sbom } = completeSbom(s, l, pkg);
    expect(checkSbom(sbom, l, pkg)).toContain('right@2.0.0 has no licence');
  });
});

describe('the copy inside an app', () => {
  it('reads the packages on disk, nested ones and scoped ones, and reports a link', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sbom-installed-'));
    const put = (p: string, name: string, version: string) => { fs.mkdirSync(path.join(dir, p), { recursive: true }); fs.writeFileSync(path.join(dir, p, 'package.json'), JSON.stringify({ name, version })); };
    put('node_modules/left', 'left', '1.0.0');
    put('node_modules/left/node_modules/right', 'right', '2.0.0');
    put('node_modules/@scope/pkg', '@scope/pkg', '4.0.0');
    fs.symlinkSync(path.join(dir, 'node_modules/left'), path.join(dir, 'node_modules/linked'));
    const found = installedPackages(dir);
    expect([...found].filter(x => !x.startsWith('LINK:')).sort()).toEqual(['@scope/pkg@4.0.0', 'left@1.0.0', 'right@2.0.0']);
    expect([...found].some(x => x.startsWith('LINK:'))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe('the script on this checkout (npm sbom, offline, from the lockfile)', () => {
  it('lists every shipped package with a version and a licence, and writes nothing when told to check an incomplete copy', () => {
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sbom-run-')), 'sbom.cdx.json');
    const log = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'sbom.mjs'), '--out', out], { cwd: ROOT, encoding: 'utf8' });
    const lockfile = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));
    const shipped = shippedPackages(lockfile).packages.size;
    expect(log).toContain(`PASS: ${shipped} of ${shipped} shipped packages listed`);
    const sbom = JSON.parse(fs.readFileSync(out, 'utf8'));
    expect(sbom.components).toHaveLength(shipped);
    expect(sbom.metadata.component.name).toBe('shrugbit');
    expect(checkSbom(sbom, lockfile, JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')))).toEqual([]);
    // An app folder holding a package the lockfile does not ship: the script refuses and writes no file.
    const app = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sbom-app-'));
    fs.mkdirSync(path.join(app, 'node_modules', 'stowaway'), { recursive: true });
    fs.writeFileSync(path.join(app, 'node_modules', 'stowaway', 'package.json'), JSON.stringify({ name: 'stowaway', version: '6.6.6' }));
    const out2 = path.join(app, 'sbom.cdx.json');
    let failed = '';
    try { execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'sbom.mjs'), '--installed', app, '--out', out2], { cwd: ROOT, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { failed = String((e as { stderr?: string }).stderr); }
    expect(failed).toContain('stowaway@6.6.6 is in');
    expect(failed).toContain('No bill of materials was written.');
    expect(fs.existsSync(out2)).toBe(false);
    fs.rmSync(path.dirname(out), { recursive: true, force: true });
    fs.rmSync(app, { recursive: true, force: true });
  }, 60_000);
  it('run through a link (macOS\'s /var is one) it still runs: it never exits 0 having written nothing', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-sbom-link-'));
    fs.symlinkSync(path.join(ROOT, 'scripts'), path.join(d, 'scripts-link'));
    const out = path.join(d, 'sbom.cdx.json');
    const log = execFileSync(process.execPath, [path.join(d, 'scripts-link', 'sbom.mjs'), '--out', out], { cwd: ROOT, encoding: 'utf8' });
    expect(log).toContain('PASS:');
    expect(fs.existsSync(out)).toBe(true);
    fs.rmSync(d, { recursive: true, force: true });
  }, 60_000);
});
