/**
 * Showcase screenshots for the GitHub launch. Run: ./node_modules/.bin/tsx scripts/showcase/capture.ts
 * Builds a fresh practice vault in a temporary folder (never the real home or Keychain), seeds a made-up person, starts the server on
 * ports 6370/6371, drives a headless Chromium with its own empty profile, writes docs/launch/screens/01..14, then stops everything and
 * deletes the temporary vault. Pages are found by address and then waited for by visible text, so a redesign that keeps the words works.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

process.env.SHRUGBIT_PRACTICE = '1';
process.env.CI = '1';
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const OUT = path.join(repo, 'docs/launch/screens');
const PORTS = { ui: 6370, mcp: 6371, board: 6372, shops: [6373, 6374] as [number, number], phone: 6375 };

export const SHOTS: Array<{ file: string; path: string; wait: string[]; theme?: 'light' | 'dark'; width?: number; prep?: 'connect'; fold?: boolean; advanced?: boolean; phone?: boolean; rewards?: boolean; card?: string }> = [
  { file: '01-home.png', path: '/', wait: ['Shrugbit'] },
  { file: '02-notes.png', path: '/me', wait: ['Notes', 'Suggested'] },
  { file: '03-review.png', path: '/me', wait: ['Suggested by connected apps'], fold: true },
  { file: '04-apps-at-a-glance.png', path: '/share', wait: ['Atlas Assistant', 'Kestrel Shopping'] },
  { file: '05-connect-an-app.png', path: '/share', wait: ['Atlas Assistant'], prep: 'connect', fold: true },
  { file: '06-iron-chest.png', path: '/chest', wait: ['Passport number'] },
  { file: '07-guard.png', path: '/guard', wait: ['Guard'] },
  { file: '08-proofs.png', path: '/verify', wait: ['Harbour Outfitters'] },
  { file: '09-market.png', path: '/wishlist', wait: ['Your wishes'] },
  { file: '10-phone-face-id.png', path: '/phone', wait: ['Face ID'], phone: true },
  { file: '11-ledger.png', path: '/ledger', wait: ['Atlas Assistant'], advanced: true },
  { file: '12-notes-dark.png', path: '/me', wait: ['Notes'], theme: 'dark' },
  { file: '13-phone-width.png', path: '/', wait: ['Shrugbit'], width: 390, fold: true },
  // Experimental and simulated: the rewards card on the Verify page, with made-up receipts seeded for this shot only.
  { file: '14-rewards.png', path: '/verify', wait: ['Agent-priced requests'], advanced: true, rewards: true, card: '[data-setting="agent-rewards"]' },
];

function findPlaywright(): any {
  const cands = [process.env.PLAYWRIGHT_CORE, path.join(repo, 'node_modules/playwright-core'), path.join(repo, 'node_modules/playwright'),
    ...(() => { try { const d = path.join(os.homedir(), '.npm/_npx'); return fs.readdirSync(d).map(x => path.join(d, x, 'node_modules/playwright-core')); } catch { return []; } })()].filter(Boolean) as string[];
  for (const c of cands) { if (fs.existsSync(path.join(c, 'package.json'))) return createRequire(import.meta.url)(c); }
  throw new Error('playwright-core not found: set PLAYWRIGHT_CORE to its folder (the repo does not depend on it; the screenshots need it)');
}

async function launch(pw: any) {
  try { return await pw.chromium.launch({ headless: true }); } catch (e) {
    // The package may want a newer browser build than the one installed: use any Chromium already in the Playwright cache.
    const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
    const dirs = fs.existsSync(cache) ? fs.readdirSync(cache).filter(d => d.startsWith('chromium-')).sort().reverse() : [];
    for (const d of dirs) {
      const exe = path.join(cache, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
      if (fs.existsSync(exe)) return pw.chromium.launch({ headless: true, executablePath: exe });
    }
    throw e;
  }
}

async function main() {
  const t0 = Date.now();
  fs.mkdirSync(OUT, { recursive: true });
  const { startWalkthrough } = await import('../../src/demo/walkthrough.js');
  const { seedShowcase } = await import('./seed.js');
  const w = await startWalkthrough({ ui: PORTS.ui, mcp: PORTS.mcp, board: PORTS.board, shops: PORTS.shops });
  const home = process.env.SHRUGBIT_HOME!;
  let browser: any;
  let phoneServer: import('node:http').Server | undefined;
  try {
    const seeded = await seedShowcase(home);
    if (seeded.log.length) console.log('seed notes:\n  ' + seeded.log.join('\n  '));
    // The Phone page with phone access OFF and one made-up phone listed for Face ID: a second page server over the same vault whose
    // phone mode only reports a status. Nothing is turned on and Tailscale is never called.
    const { createUiServer } = await import('../../src/server.js');
    const off = { state: 'off', closing: false, steps: [], problem: null, note: null, passphraseNeeded: false, url: null, connector: null, keepAwake: { available: false, on: false }, faceid: { readable: true, enrolling: null, passkeys: [{ id: 'showcase', name: "Mira's phone", created: new Date().toISOString(), lastUsed: null }] } };
    phoneServer = createUiServer({ port: PORTS.phone, mcpPort: PORTS.mcp, root: home, localAuth: true, phone: { status: () => off, dispose: async () => {} } as never });
    await new Promise<void>(res => phoneServer!.listen(PORTS.phone, '127.0.0.1', () => res()));
    const pw = findPlaywright();
    browser = await launch(pw);
    const shot = async (s: typeof SHOTS[number]) => {
      const width = s.width ?? 1440;
      const ctx = await browser.newContext({ viewport: { width, height: s.width ? 844 : 900 }, deviceScaleFactor: s.width ? 3 : 2, colorScheme: s.theme ?? 'light', reducedMotion: 'reduce' });
      const page = await ctx.newPage();
      try {
        await page.goto(w.openUrl, { waitUntil: 'load' }); // hands this empty profile the local key
        // The key's cookie lives on the vault's own host (G4-1, 2026-11-28): the open link's page moves this browser there.
        const { ownHostOf } = await import('../own-host.js');
        const base = `http://${ownHostOf(home, s.phone ? PORTS.phone : PORTS.ui)}`;
        const arrived = (u: URL) => u.origin === base && u.pathname !== '/open';
        if (!s.phone) await page.waitForURL(arrived, { waitUntil: 'load' });
        if (s.phone) { const { openLink, ensureLocalKey } = await import('../../src/secure/local-key.js'); await page.goto(openLink(PORTS.phone, ensureLocalKey(home)), { waitUntil: 'load' }); await page.waitForURL(arrived, { waitUntil: 'load' }); }
        await page.goto(base + s.path, { waitUntil: 'load' });
        // The "Advanced features" view is remembered by the server, so it is switched on for one shot and off again after it.
        const advanced = (on: boolean) => page.evaluate((v: boolean) => fetch('/api/display/advanced', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: v }) }).then(r => r.status), on);
        if (s.rewards) { const { seedRewards } = await import('./seed.js'); (await seedRewards(home)).forEach(l => console.log('  rewards seed: ' + l)); }
        if (s.advanced) { await advanced(true); await page.reload({ waitUntil: 'load' }); }
        for (const t of s.wait) await page.getByText(t, { exact: false }).first().waitFor({ timeout: 8000 }).catch(() => console.log(`  (${s.file}: no "${t}" on the page)`));
        if (s.prep === 'connect') {
          const b = page.getByRole('button', { name: /connect|add an app|new app/i }).first();
          if (await b.count()) await b.click().catch(() => {});
        }
        await page.waitForTimeout(700);
        // Crop to content: the height of the page, capped so a long page stays a legible image.
        const h = await page.evaluate(() => Math.ceil(Math.max(document.body.scrollHeight, document.documentElement.scrollHeight)));
        const cap = s.width ? 1700 : 1500;
        const base_h = s.width ? 844 : 900;
        if (s.card) {
          const el = page.locator(s.card).first();
          // Fixed or sticky bars (the practice-vault banner, the live strip) would sit on top of the card: hide them for this shot only.
          await page.evaluate((sel: string) => { const card = document.querySelector(sel); document.querySelectorAll('body *').forEach(n => { const p = getComputedStyle(n).position; if ((p === 'fixed' || p === 'sticky') && !(card && (card.contains(n) || n.contains(card)))) (n as HTMLElement).style.visibility = 'hidden'; }); }, s.card);
          await el.scrollIntoViewIfNeeded();
          // A full-page capture clipped to the card's place in the document, so the sticky top bar never lands on top of it.
          const b = await el.evaluate((n: Element) => { const r = n.getBoundingClientRect(); return { x: Math.max(0, r.left + scrollX - 12), y: Math.max(0, r.top + scrollY - 12), width: r.width + 24, height: r.height + 24 }; });
          await page.screenshot({ path: path.join(OUT, s.file), clip: b, fullPage: true });
        } else if (s.fold) await page.screenshot({ path: path.join(OUT, s.file) });
        else await page.screenshot({ path: path.join(OUT, s.file), clip: { x: 0, y: 0, width, height: Math.min(Math.max(h, base_h), cap) }, fullPage: true });
        if (s.advanced) await advanced(false);
        if (s.rewards) { const { setAgentRewards } = await import('../../src/demand/rewards-setting.js'); setAgentRewards(false, home); }
      } finally { await ctx.close(); }
    };
    // Optional: `--only 14-rewards` (or a full file name) captures just the named shots.
    const oi = process.argv.indexOf('--only');
    const only = oi > 0 ? process.argv.slice(oi + 1).filter(a => !a.startsWith('--')) : [];
    const chosen = only.length ? SHOTS.filter(s => only.some(o => s.file === o || s.file === o + '.png' || s.file.startsWith(o))) : SHOTS;
    if (!chosen.length) throw new Error('no shot matches ' + only.join(', '));
    for (const s of chosen) { await shot(s); console.log(`  ${s.file}`); }
  } finally {
    await browser?.close().catch(() => {});
    phoneServer?.closeAllConnections();
    phoneServer?.close();
    await w.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
  console.log(`done in ${Math.round((Date.now() - t0) / 1000)}s`);
}
main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
