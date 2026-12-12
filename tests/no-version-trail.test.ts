// The public pages show a visitor no version number. A build label (a short hash) stays: it names the
// bytes, not a release. package.json keeps the version.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const REPO = path.resolve(__dirname, '..');
const V = (JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8')) as { version: string }).version;
const TOUR_FILE = 'site/tour/index.html';
const PAGES = ['play', 'guard', 'xray'].flatMap(d => [`site/${d}/index.html`, `site/${d}/artifact.html`]).concat(TOUR_FILE);

// The recorded tour is left out of the public export (scripts/clean-export.mjs: site/tour/), so a fresh clone of the published
// repository has no site/tour/index.html. There the tour is built in memory from the same builder and checked; where the file is on
// disk it is read as published. Either way the page a visitor could get is the one checked.
const pageText = async (f: string): Promise<string> => {
  const file = path.join(REPO, f);
  if (f === TOUR_FILE && !fs.existsSync(file)) return (await import('../scripts/build-tour-site.js')).buildTour();
  return fs.readFileSync(file, 'utf8');
};

describe('no version trail on the public pages', () => {
  for (const f of PAGES) {
    it(`${f} prints neither the version number nor a "Version" label`, async () => {
      const t = await pageText(f);
      expect(t).not.toContain(V);
      expect(t).not.toMatch(/\bVersion\s+\d/);
      expect(t).not.toMatch(/Shrugbit v\d+\.\d+/);
    }, 180_000);
  }
  it('the templates and builders do not write the version into a page', () => {
    for (const f of ['src/guard-playground/page.html', 'src/xray/page.html', 'site/play/src/page.html']) {
      expect(fs.readFileSync(path.join(REPO, f), 'utf8'), f).not.toMatch(/(Version|Build) __VERSION__/);
    }
    expect(fs.readFileSync(path.join(REPO, 'scripts/inline-page.ts'), 'utf8')).not.toContain('pkg.version');
    expect(fs.readFileSync(path.join(REPO, 'scripts/build-tour-site.ts'), 'utf8')).not.toContain('${VERSION}');
  });
});
