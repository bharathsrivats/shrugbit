// The recorded tour (T35, 2026-11-12): site/tour/index.html is ONE static file of the real pages with simulated data, built by
// scripts/build-tour-site.ts from the demo vault. A person opens it with a double click: nothing runs, nothing is sent, and it cannot
// show anyone's notes. These tests hold that: no script, no address, no path or port of the machine that built it, no key or token,
// every link stays inside the page, two builds are byte for byte the same, and the file in the repository is the current build.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildTour, normalise, relink, pageBody, TOUR_PAGES } from '../scripts/build-tour-site.js';
import { ageAtLeast } from '../src/verify/protocol.js';

const FILE = path.resolve('site/tour/index.html');
let first = '';
let second = '';
beforeAll(async () => { first = await buildTour(); second = await buildTour(); }, 180_000);

describe('the recorded tour', () => {
  it('is one page with every tab as a section and a banner that says what it is', () => {
    for (const p of TOUR_PAGES) { expect(first).toContain(`<section id="${p.id}"`); expect(first).toContain(`href="#${p.id}"`); }
    expect(first).toContain('with simulated data');
    expect(first).toContain('Nothing on this page runs, nothing is sent anywhere');
    expect(first).toContain(`Content-Security-Policy" content="default-src 'none'`);
  });

  it('runs nothing: no script, no event handler, no form that can send, no frame or object', () => {
    expect(first).not.toMatch(/<script\b/i);
    expect(first).not.toMatch(/\son[a-z]+="(?!return false)/i);
    expect(first).not.toMatch(/<(iframe|object|embed|link\b[^>]*rel="?stylesheet)/i);
    for (const f of first.match(/<form\b[^>]*>/g) ?? []) expect(f).toContain('onsubmit="return false"');
  });

  it('names no address and no machine: no http address, no localhost or port, no temporary path', () => {
    expect(first).not.toMatch(/https?:\/\//i);
    expect(first).not.toMatch(/127\.0\.0\.1|localhost|\[::1\]/);
    expect(first).not.toMatch(/\/var\/folders|\/private\/|\/tmp\/|\/Users\/|shrugbit-demo-/);
  });

  it('holds no key, token, cookie or long hex string', () => {
    expect(first).not.toMatch(/Bearer |shrugbit_key|set-cookie|token=|key=/i);
    expect(first.replace(/0{16}/g, '')).not.toMatch(/[0-9a-f]{20,}/i);
  });

  it('every link stays inside the page and points at a section that exists', () => {
    const ids = new Set(TOUR_PAGES.map(p => p.id));
    for (const m of first.matchAll(/\shref="([^"]*)"/g)) {
      const h = m[1];
      expect(h === '#' || (h.startsWith('#') && ids.has(h.slice(1))), `href ${h}`).toBe(true);
    }
  });

  it('is the same two builds in a row, byte for byte', () => { expect(second).toBe(first); });

  it('is the file in the repository: a page that changed makes this fail until the tour is rebuilt', () => {
    expect(fs.existsSync(FILE), 'site/tour/index.html is missing: npx tsx scripts/build-tour-site.ts').toBe(true);
    expect(fs.readFileSync(FILE, 'utf8') === first, 'site/tour/index.html is out of date: npx tsx scripts/build-tour-site.ts').toBe(true);
  });

  // Found 2026-11-13 in a whole-suite run: the Vault page lists the workspaces of whatever registry the build reads, so a
  // test that made a workspace at the same moment put it into the tour, and a build on a developer's computer would
  // publish the names of that developer's workspaces. The build now reads an empty registry of its own.
  it('shows no workspace of the computer that builds it, and is the same build whatever that computer holds', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-tour-ws-'));
    const before = process.env.SHRUGBIT_WORKSPACES_FILE;
    fs.writeFileSync(path.join(dir, 'workspaces.json'), JSON.stringify({ v: 1, workspaces: [
      { id: 'quillmere', name: 'Quillmere Private', color: '#2563eb', root: path.join(dir, 'quillmere'), port: 3480, created: '2026-11-13T00:00:00.000Z' },
    ] }));
    process.env.SHRUGBIT_WORKSPACES_FILE = path.join(dir, 'workspaces.json');
    try {
      const built = await buildTour();
      expect(built).not.toContain('Quillmere');
      expect(built === first, 'a workspace on the building computer changed the tour').toBe(true);
      expect(process.env.SHRUGBIT_WORKSPACES_FILE).toBe(path.join(dir, 'workspaces.json'));
    } finally {
      if (before === undefined) delete process.env.SHRUGBIT_WORKSPACES_FILE; else process.env.SHRUGBIT_WORKSPACES_FILE = before;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }, 180_000);
});

const RealDate = Date;   // taken at load, so a clock left shifted by a failed test can never become "the real one"

/** Runs `fn` with the clock set to `iso` and still ticking, as a build on that day would see it; the real clock is put back after. One at a time. */
async function atClock<T>(iso: string, fn: () => Promise<T>): Promise<T> {
  const Real = RealDate;
  const offset = Real.parse(iso) - Real.now();
  class Shifted extends Real {
    constructor(...a: unknown[]) { if (a.length === 0) super(Real.now() + offset); else super(...(a as [number])); }
    static now(): number { return Real.now() + offset; }
  }
  globalThis.Date = Shifted as unknown as DateConstructor;
  try { return await fn(); } finally { globalThis.Date = Real; }
}

// Found 2026-11-14: the Verify page's age line ("born on or before <day>") is the day that many years before today, so the file
// committed on one day was out of date the next, on every computer. Found the same day: the Start page shows a card when no model
// server answers, so the published page depended on whether the building computer had one (the release workflow builds on Linux,
// which has none). Both are fixed in the build, and held here.
describe('the tour does not depend on the day or on the builder\'s model server', () => {
  it('two builds on different days, a month, a year and a leap day apart, are byte for byte the same, and the clock really moved', async () => {
    const days = ['2026-03-01T13:00:00Z', '2028-02-29T13:00:00Z', '2031-12-31T13:00:00Z'];
    const asked: number[] = [];
    for (const d of days) asked.push(await atClock(d, async () => ageAtLeast(21).max));
    expect(new Set(asked).size, 'the faked clock did not change what the age line would say').toBe(days.length);
    for (const d of days) {
      const built = await atClock(d, () => buildTour());
      expect(built === first, `a build on ${d} differs from the build on the real day`).toBe(true);
    }
    expect(Date, 'the clock was left shifted').toBe(RealDate);
    expect(first).toContain('born on or before that day');
    expect(first).not.toMatch(/born on or before \d/);
  }, 180_000);

  it('is the same build whether a model server is installed or not, and shows no card about it', async () => {
    const before = process.env.SHRUGBIT_OLLAMA_URL;
    process.env.SHRUGBIT_OLLAMA_URL = 'http://127.0.0.1:1';   // nothing listens there: as on a computer with no model server
    try {
      const built = await buildTour();
      expect(built).not.toContain('One step left: the local model');
      expect(built).not.toContain('sorter-card');
      expect(built === first, 'the absence of a model server changed the tour').toBe(true);
      expect(process.env.SHRUGBIT_OLLAMA_URL).toBe('http://127.0.0.1:1');
    } finally { if (before === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = before; }
    expect(first).not.toContain('sorter-card');
  }, 180_000);
});

// Found 2026-11-14 on Linux: the Vault page tells whether the building computer has FileVault and a Keychain, so the tour built on
// the release workflow's Linux machine differed from the one committed from a Mac. The build now records a Mac with FileVault on
// and a Keychain, whatever it runs on, and takes the Mac wording from the product's own renderer.
describe('the tour does not depend on the builder\'s platform', () => {
  it('is byte for byte the same when the building computer is Linux: no FileVault to ask, no Keychain', async () => {
    const real = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const fake = process.env.SHRUGBIT_FAKE_FDESETUP;
    delete process.env.SHRUGBIT_FAKE_FDESETUP;
    Object.defineProperty(process, 'platform', { value: 'linux' });
    try {
      const built = await buildTour();
      expect(built).toContain('How safe is this Mac: 3 of 5');
      expect(built).toContain('FileVault is on.');
      expect(built).not.toContain('No Keychain on this computer');
      expect(built === first, 'building on Linux changed the tour').toBe(true);
    } finally {
      Object.defineProperty(process, 'platform', real);
      if (fake === undefined) delete process.env.SHRUGBIT_FAKE_FDESETUP; else process.env.SHRUGBIT_FAKE_FDESETUP = fake;
    }
    expect(process.env.SHRUGBIT_FAKE_FDESETUP).toBe(fake);
  }, 180_000);
  it('is the same when the building Mac has FileVault off, and puts no setting of this build into the environment afterwards', async () => {
    const before = process.env.SHRUGBIT_FAKE_FDESETUP;
    process.env.SHRUGBIT_FAKE_FDESETUP = 'FileVault is Off.';
    try {
      const built = await buildTour();
      expect(built === first, 'FileVault being off on the builder changed the tour').toBe(true);
      expect(process.env.SHRUGBIT_FAKE_FDESETUP).toBe('FileVault is Off.');
    } finally { if (before === undefined) delete process.env.SHRUGBIT_FAKE_FDESETUP; else process.env.SHRUGBIT_FAKE_FDESETUP = before; }
  }, 180_000);
});

describe('the builder helpers', () => {
  it('normalise makes times, ports, paths and ids the same on every build', () => {
    const a = normalise('<time datetime="2026-11-12T10:00:00Z">2026-11-12 10:00 UTC</time> http://127.0.0.1:4711/x /var/folders/ab/cd/T/shrugbit-demo-1 deadbeefdeadbeefdeadbeef 26ffd9a029d7 key ending zrNk 4 min ago');
    expect(a).toBe('<time>earlier</time> # your vault folder 0000000000000000 0000000000000000 key ending xxxx a while ago');
  });
  it('normalise removes every calendar date: the charts count back from today, so the page must not depend on the day it was built', () => {
    expect(normalise('<title>2026-10-16: 0 withheld</title> read 2026-11-13.')).toBe('<title>that day: 0 withheld</title> read that day.');
  });
  it('normalise fixes the age line, which is computed from today, and leaves the made-up dates in words alone', () => {
    expect(normalise('Age is 21 or older (born on or before 14 November 2005)')).toBe('Age is 21 or older (born on or before that day)');
    expect(normalise('(born on or before 1 March 2007) and 12 April 1988')).toBe('(born on or before that day) and 12 April 1988');
  });
  it('normalise also hides a demo folder under any temporary root, not only the system one', () => {
    expect(normalise('in <code>/Users/sam/work/tmp/s46/shrugbit-demo-AbC123/context</code>.')).toBe('in <code>your vault folder</code>.');
    expect(normalise('<code>/srv/x/shrugbit-demo-Zz9/notes</code>')).toBe('<code>your vault folder</code>');
  });
  it('relink points inside pages at tabs and shows outside addresses as plain text', () => {
    expect(relink('<a href="/me">Me</a> <a class="x" href="https://example.org/a">out</a> <a href="/note/abc?x=1">n</a>')).toBe('<a href="#me">Me</a> <span class="ext">out</span> <a href="#start">n</a>');
  });
  it('pageBody drops scripts, the live status line and the footer, and keeps the page', () => {
    const html = '<div class="container">\n<!--shrugbit:status-->\n<div class="status">Today: 3 reads</div>\n<h1>Me</h1><script nonce="n">x()</script><button data-action="go">Go</button>\n<footer>v1</footer>\n</div></main>';
    const b = pageBody(html);
    expect(b).toContain('<h1>Me</h1>'); expect(b).not.toMatch(/script|Today:|footer|data-action/);
  });
});

describe('the front page points at the tour', () => {
  it('the README and the landing page link to site/tour/index.html, which exists', () => {
    expect(fs.readFileSync('README.md', 'utf8')).toContain('(site/tour/index.html)');
    expect(fs.readFileSync('site/index.html', 'utf8')).toContain('href="tour/index.html"');
    expect(fs.existsSync(FILE)).toBe(true);
  });
});

