/**
 * The recorded tour (T35, 2026-11-12): site/tour/index.html, ONE static file that shows the real Shrugbit pages with simulated data,
 * so a person can see what Shrugbit does without installing anything and without a server: double-click it, nothing runs, nothing
 * is sent, no port is opened by the page. It is built from the pages the product itself renders (src/ui through the demo vault of
 * src/demo/walkthrough.ts, which is made up and lives in a temporary folder removed on close), never from a screenshot or a
 * hand-written copy, so it cannot drift from the product without the drift test (tests/tour-site.test.ts) saying so.
 *
 *   npx tsx scripts/build-tour-site.ts            writes site/tour/index.html
 *   npx tsx scripts/build-tour-site.ts --check    builds in memory and fails if the file on disk differs
 *
 * The pages say what the computer that builds them has installed (the Start page shows a card when no model server answers), so the
 * build points the product at a stand-in model server of its own (tests/helpers/fake-ollama.ts) and the page is the same on a computer
 * with a model server, on one without, and in the release workflow's Linux build. The same goes for the day: every calendar date a
 * page shows is made fixed (see normalise).
 *
 * What is removed from each page: every script (the tour is read-only), the live status line (it counts today's reads), the shell
 * sidebar (the tour has its own tab strip), and everything that differs between two builds (times, ports, ids, the temporary path).
 * What is kept: the page's own styles and body, byte for byte, so the pages look exactly as in the app.
 */
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { startWalkthrough } from '../src/demo/walkthrough.js';
import { startFakeOllama } from '../tests/helpers/fake-ollama.js';
import { VERSION } from '../src/version.js';
import { encryptForm } from '../src/ui/encrypt.js';

export const TOUR_PAGES: Array<{ id: string; route: string; label: string; note: string }> = [
  { id: 'start', route: '/', label: 'Start', note: 'Where a first visit begins: bring your history in, and see what Shrugbit found.' },
  { id: 'me', route: '/me', label: 'Me', note: 'What AI apps may know about you, in your words, and the receipt you can share.' },
  { id: 'guard', route: '/guard', label: 'Guard', note: 'The checkpoint in front of an AI app and the tools it uses.' },
  { id: 'share', route: '/share', label: 'Share', note: 'Which app may read what, for how long. Nothing leaves without a grant.' },
  { id: 'ledger', route: '/ledger', label: 'Ledger', note: 'Reads and many refusals, with the reason.' },
  { id: 'vault', route: '/vault', label: 'Vault', note: 'Encryption, the recovery key, and a check of the disk.' },
  { id: 'verify', route: '/verify', label: 'Verify', note: 'Proving a fact without handing over the data behind it.' },
];

const MONTH_WORDS = 'January|February|March|April|May|June|July|August|September|October|November|December';

/** Everything that changes between two builds of the same code: made fixed. */
export function normalise(html: string): string {
  return html
    .replace(/<time\b[^>]*>[^<]*<\/time>/g, '<time>earlier</time>')
    .replace(/\b20\d\d-\d\d-\d\d\b/g, 'that day')   // the charts count back from today, so a build on another day would differ
    // The Verify page writes the age line as "born on or before 14 November 2005": the day that many years before today. Only this
    // line is computed from the clock; the other dates in words (the demo person's birthday, a policy's start) are simulated data and stay.
    .replace(new RegExp(`\\b(born on or before) \\d{1,2} (?:${MONTH_WORDS}) \\d{4}\\b`, 'g'), '$1 that day')
    .replace(/https?:\/\/127\.0\.0\.1:\d+[^"'\s<)]*/g, '#')
    .replace(/\/[^\s<"']*shrugbit-demo-[A-Za-z0-9]+[^\s<"']*/g, 'your vault folder')
    .replace(/(?:\/private)?\/var\/folders\/[^\s<"']+/g, 'your vault folder')
    .replace(/\/tmp\/[^\s<"']+/g, 'your vault folder')
    .replace(/(?<![0-9a-f])[0-9a-f]{12,}(?![0-9a-f])/g, '0000000000000000')
    .replace(/key ending [A-Za-z0-9_-]{4}(?![A-Za-z0-9_-])/g, 'key ending xxxx')
    .replace(/nonce="[^"]*"/g, '')
    .replace(/\b\d+ (?:sec|min|minute|minutes|hour|hours|day|days) ago\b/g, 'a while ago');
}

/**
 * The Vault page says whether the computer that builds it has FileVault and a Keychain. The tour records a Mac that has both,
 * whatever builds it: FileVault is pinned through the product's own test switch (see buildTour), and the encryption form, which
 * the product draws differently with no Keychain or with Touch ID, is put back to the Mac wording by drawing both with the
 * product's own renderer, so a change to that wording still shows as a change to the tour.
 */
export function asRecordedMac(html: string): string {
  const mac = encryptForm({ keychainAvailable: true, busy: false, touchId: false });
  let out = html;
  for (const [keychainAvailable, touchId] of [[false, false], [true, true], [false, true]] as const) {
    out = out.split(encryptForm({ keychainAvailable, busy: false, touchId })).join(mac);
  }
  return out;
}

const between = (s: string, a: string, b: string): string => { const i = s.indexOf(a); if (i < 0) return ''; const j = s.indexOf(b, i + a.length); return j < 0 ? '' : s.slice(i + a.length, j); };

/** The body of one page: the container, without scripts, the live status line, the footer or the sidebar. */
export function pageBody(html: string): string {
  let body = between(html, '<div class="container">', '</div></main>');
  if (!body) throw new Error('a page had no container to record');
  body = body.replace(/<script\b[\s\S]*?<\/script>/g, '')
    .replace(/<div class="status">[\s\S]*?<\/div>\s*(?=<)/, '')
    .replace(/<div class="practice-bar"[\s\S]*?<\/div>/, '')
    .replace(/<footer>[\s\S]*?<\/footer>/, '')
    .replace(/<!--shrugbit:status-->/g, '')
    .replace(/\s(?:data-action|data-id|data-ask|data-path|onclick)="[^"]*"/g, '')
    .replace(/<form\b/g, '<form onsubmit="return false"');
  return body;
}

export function pageStyle(html: string): string { return between(html, '<style>', '</style>'); }

/** A recording has no live links: a page of the tour links to the tour's own tabs, and an outside address is shown as plain text. */
export function relink(html: string): string {
  const ids = new Map(TOUR_PAGES.map(p => [p.route, p.id] as const));
  return html
    .replace(/<a\b([^>]*?)\shref="https?:\/\/[^"]*"([^>]*)>([\s\S]*?)<\/a>/g, '<span class="ext">$3</span>')
    .replace(/\shref="(\/[^"#?]*)(?:[?#][^"]*)?"/g, (_m, p: string) => ` href="#${ids.get(p) ?? 'start'}"`);
}

/** One GET to this computer with the Host a browser would send (fetch cannot set Host, and `<name>.localhost` need not resolve here). */
function getFrom(port: number, route: string, host: string, cookie = ''): Promise<{ status: number; body: string; setCookie: string[] }> {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: route, headers: { Host: host, 'User-Agent': 'shrugbit-tour-builder', ...(cookie ? { Cookie: cookie } : {}) } }, r => {
      let body = '';
      r.setEncoding('utf8');
      r.on('data', c => { body += c; });
      r.on('error', reject);
      r.on('end', () => resolve({ status: r.statusCode ?? 0, body, setCookie: r.headers['set-cookie'] ?? [] }));
    }).on('error', reject);
  });
}

export async function buildTour(): Promise<string> {
  // The Vault page lists every workspace in the registry it is pointed at. The tour gets an empty one of its own, so the
  // names of the builder's workspaces (or of a test run's) never reach the published page and every build is the same.
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-tour-'));
  // The model server is the stand-in's too, for the same reason: the Start page shows a card when none answers, and what is
  // installed on the builder must not decide what the published page says. The product's own address setting points at it.
  const fake = await startFakeOllama();
  const keys = ['SHRUGBIT_WORKSPACES_FILE', 'SHRUGBIT_WORKSPACES_DIR', 'SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_FAKE_FDESETUP'] as const;
  const before = Object.fromEntries(keys.map(k => [k, process.env[k]]));
  process.env.SHRUGBIT_WORKSPACES_FILE = path.join(own, 'workspaces.json');
  process.env.SHRUGBIT_WORKSPACES_DIR = path.join(own, 'workspaces');
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  process.env.SHRUGBIT_FAKE_FDESETUP = 'FileVault is On.';   // the product's own switch for the disk check: the page records a Mac with FileVault on
  const restore = async () => {
    for (const k of keys) { const v = before[k]; if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    await fake.close();
    fs.rmSync(own, { recursive: true, force: true });
  };
  let w: Awaited<ReturnType<typeof startWalkthrough>>;
  try { w = await startWalkthrough(); } catch (e) { await restore(); throw e; }
  try {
    const got: Array<{ id: string; label: string; note: string; body: string }> = [];
    let css = '';
    // The practice pages ask for the browser key: arrive through the key link, as a browser does, and carry its cookie.
    // The cookie is set on the vault's own host only (G4-1, 2026-11-28): the link on plain localhost names that host, the same link
    // there sets the cookie, and the pages are read there.
    const link = new URL(w.openUrl);
    const port = Number(link.port);
    const host = /data-host="([0-9a-f]{32}\.localhost:\d+)"/.exec((await getFrom(port, link.pathname + link.search, link.host)).body)?.[1];
    if (!host) throw new Error('the key link did not name the vault\'s own host');
    const opened = await getFrom(port, link.pathname + link.search, host);
    const cookie = opened.setCookie.map(c => c.split(';')[0]).join('; ');
    if (opened.status !== 200 || !cookie) throw new Error(`the key link answered ${opened.status} with ${opened.setCookie.length} cookies`);
    for (const p of TOUR_PAGES) {
      const r = await getFrom(port, p.route, host, cookie);
      if (r.status !== 200) throw new Error(`${p.route} answered ${r.status}`);
      const html = r.body;
      if (!css) css = pageStyle(html);
      got.push({ id: p.id, label: p.label, note: p.note, body: relink(normalise(pageBody(asRecordedMac(html)))) });
    }
    const tabs = got.map((g, i) => `<a class="tour-tab${i === 0 ? ' on' : ''}" href="#${g.id}">${g.label}</a>`).join('');
    const sections = got.map(g => `<section id="${g.id}" class="tour-page" aria-label="${g.label}"><p class="tour-note"><b>${g.label}.</b> ${g.note}</p><div class="container tour-inner">${g.body}</div></section>`).join('\n');
    return normalise(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">
<title>Shrugbit, a recorded tour</title>
<style>${css}
.tour-bar { position: sticky; top: 0; z-index: 30; background: var(--card); border-bottom: 1px solid var(--border); padding: 0.6rem 1rem; }
.tour-bar p { max-width: 880px; margin: 0 auto 0.45rem; font-size: var(--t-14); line-height: var(--lh-14); color: var(--fg2); }
.tour-tabs { max-width: 880px; margin: 0 auto; display: flex; gap: 0.3rem; flex-wrap: wrap; }
.tour-tab { font-size: var(--t-14); line-height: var(--lh-14); font-weight: 600; padding: 0.35rem 0.8rem; border-radius: var(--radius-sm); border: 1px solid var(--border); color: var(--fg); text-decoration: none; }
.tour-tab:hover, .tour-tab:target { background: var(--card2); }
.tour-page { border-top: 1px solid var(--border); padding-top: 1rem; }
.tour-note { max-width: 880px; margin: 0 auto; padding: 0 2.2rem; color: var(--fg3); font-size: var(--t-14); line-height: var(--lh-14); }
.tour-inner { padding-top: 0.8rem; }
.tour-page button, .tour-page .btn, .tour-page input, .tour-page select, .tour-page textarea, .tour-page a { pointer-events: none; }
.tour-bar a { pointer-events: auto; }
</style>
</head>
<body>
<header class="tour-bar">
<p><b>A recording of Shrugbit v${VERSION}, with simulated data.</b> These are the real pages, saved. Nothing on this page runs, nothing is sent anywhere, and no one's notes are shown. To try it for real, run <code>shrugbit demo</code>.</p>
<nav class="tour-tabs" aria-label="Pages of the tour">${tabs}</nav>
</header>
<main id="main">
${sections}
</main>
</body>
</html>
`);
  } finally { await w.close(); await restore(); }
}

const OUT = path.resolve(import.meta.dirname, '../site/tour/index.html');

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const html = await buildTour();
  if (process.argv.includes('--check')) {
    const disk = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
    if (disk !== html) { console.error('site/tour/index.html is out of date: run npx tsx scripts/build-tour-site.ts'); process.exit(1); }
    console.log('site/tour/index.html is current');
  } else {
    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, html);
    console.log(`wrote ${path.relative(process.cwd(), OUT)} (${html.length} bytes, ${TOUR_PAGES.length} pages)`);
  }
  process.exit(0);
}
