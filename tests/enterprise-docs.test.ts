// The due-diligence pack (docs/ENTERPRISE.md), the signing guide (docs/MAC-SIGNING.md) and the release workflow stay true
// to the repository (2026-10-27): every file they cite as evidence exists, every control row has an honest status from a
// fixed set, the pack says at the top that there is no certification and no outside audit, the house style holds (no em
// dashes), and the release really attaches the checked bill of materials.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.join(__dirname, '..');
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const enterprise = read('docs/ENTERPRISE.md');
const signing = read('docs/MAC-SIGNING.md');

/** Backticked repository paths: what a reader is told to open. Commands, routes and generated files are left out. */
function citedPaths(md: string): string[] {
  const roots = /^(src|tests|scripts|docs|deploy|site|mac|\.github)\/|^(SECURITY|CONTRIBUTING|README|CLA)\.md$|^install\.sh$/;
  return [...new Set([...md.matchAll(/`([^`\s]+)`/g)].map(m => m[1]).filter(p => roots.test(p)))];
}

describe('docs/ENTERPRISE.md', () => {
  it('says first that there is no certification and no outside audit', () => {
    const top = enterprise.slice(0, enterprise.indexOf('## 1.'));
    expect(top).toMatch(/holds no certification/);
    expect(top).toMatch(/no outside audit/);
    expect(top).toMatch(/deliberate project decision/);
  });
  it('every file it cites exists', () => {
    const cited = citedPaths(enterprise);
    expect(cited.length).toBeGreaterThan(60);
    // deploy/.env is the settings file the server's owner makes from deploy/.env.example; it is never in the repository.
    expect(cited.filter(p => p !== 'deploy/.env' && !fs.existsSync(path.join(ROOT, p)))).toEqual([]);
    expect(fs.existsSync(path.join(ROOT, 'deploy/.env.example'))).toBe(true);
  });
  it('every control row maps to all three frameworks and has an honest status', () => {
    const rows = enterprise.split('\n').filter(l => /^\| \d+ \|/.test(l));
    expect(rows.length).toBeGreaterThanOrEqual(30);
    rows.forEach((r, i) => {
      const cells = r.split(' | ');
      expect(cells, r).toHaveLength(7);
      expect(Number(cells[0].replace('| ', '')), 'rows numbered in order').toBe(i + 1);
      expect(cells[2].trim(), `${i + 1}: SOC 2`).not.toBe('');
      expect(cells[3].trim(), `${i + 1}: ISO`).toMatch(/\d/);
      expect(cells[4].trim(), `${i + 1}: NIST CSF`).toMatch(/\b(GV|ID|PR|DE|RS|RC)\.[A-Z]{2}\b/);
      expect(cells[6], `${i + 1}: status`).toMatch(/^(In place and tested|In place \(|Partial|Not done|Not applicable)/);
    });
  });
  it('covers the disclosure path, the bill of materials, signed releases, no telemetry, the gates and the runbook', () => {
    for (const h of ['## 4. Reporting a vulnerability', '## 5. Supply chain and releases', '## 7. No telemetry', '## 8. Release gates', '## 9. Running it']) expect(enterprise).toContain(h);
    for (const w of ['**Install.**', '**Upgrade.**', '**Back up.**', '**Restore.**', '**Uninstall,**']) expect(enterprise).toContain(w);
  });
  it('offers no support: no response time, no fix date, no supported version, in the policy or in the pack', () => {
    // Shrugbit is provided as is. SECURITY.md and the pack say the same thing, and neither names a time a reporter can hold anyone to.
    const policy = read('SECURITY.md');
    for (const [name, text] of [['SECURITY.md', policy], ['docs/ENTERPRISE.md', enterprise]]) {
      expect(text, name).toMatch(/provided as is/);
      expect(text, name).not.toMatch(/\bwithin (7|14|90) days\b|\bwithin 14\b|first reply (within|in) \d|assessment (within|in) \d/);
      expect(text, name).toMatch(/no (maintenance or security fix|response time)/);
      expect(text, name).not.toMatch(/Only the latest release|only the latest release/);
    }
  });
});

describe('docs/MAC-SIGNING.md', () => {
  it('gives the one command, the notary profile step and the neutral enrolment sentence, and nothing personal', () => {
    expect(signing).toContain('sh scripts/build-mac-app.sh --release');
    expect(signing).toContain('xcrun notarytool store-credentials shrugbit --apple-id <the Apple ID email> --team-id <TEAM ID>');
    expect(signing).toContain("An individual enrolment shows the person's legal name in the app's signature, while an organization enrolment shows the organization's name and needs a legal entity and a D-U-N-S number.");
    expect(signing).not.toMatch(/Developer ID Application: [A-Z][a-z]+ [A-Z][a-z]+ \(/);
  });
  it('the build script it describes takes --release and runs the release check', () => {
    const build = read('scripts/build-mac-app.sh');
    expect(build).toContain('--release) RELEASE=1; DMG=1 ;;');
    expect(build).toContain('sh "$ROOT/scripts/mac-release-check.sh" "$APP"');
    expect(build).toContain('--options runtime');
  });
});

describe('house style', () => {
  it('no em dashes in the new documents', () => {
    for (const [name, text] of [['ENTERPRISE', enterprise], ['MAC-SIGNING', signing]]) expect(text.includes('—'), name).toBe(false);
  });
});

describe('the release workflow', () => {
  const release = read('.github/workflows/release.yml');
  it('makes the bill of materials with the checking script, attests every release file and attaches them all', () => {
    expect(release).toContain('node scripts/sbom.mjs --out "build/release/shrugbit-${GITHUB_REF_NAME#v}.sbom.cdx.json"');
    expect(release).not.toMatch(/npm sbom/);
    expect(release).toMatch(/subject-path: build\/release\/\*\n/);
    expect(release).toContain('gh release create "$GITHUB_REF_NAME" build/release/*');
    // The checked list is made after the archive and before it is attested and published.
    expect(release.indexOf('scripts/sbom.mjs')).toBeGreaterThan(release.indexOf('package-release.sh'));
    expect(release.indexOf('scripts/sbom.mjs')).toBeLessThan(release.indexOf('attest-build-provenance'));
  });
});
