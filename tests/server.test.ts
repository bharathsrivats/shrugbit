import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { createUiServer } from '../src/server.js';
import { verifyBackup } from '../src/vault/backup.js';
import { listContext, trashItem } from '../src/context/vault.js';
import { readAccess } from '../src/connect/ledger.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ui-'));
let port = 0;
let server: http.Server;
let ORIGIN = '';

async function freePort(): Promise<number> {
  return new Promise(resolve => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => resolve(p)); });
  });
}

/** Raw request so tests control the Host header, which fetch() does not allow. */
function req(method: string, p: string, opts: { host?: string; origin?: string; body?: string; type?: string; site?: string; navigate?: boolean } = {}): Promise<{ status: number; headers: http.IncomingHttpHeaders; text: string }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { Host: opts.host ?? `localhost:${port}` };
    if (opts.origin) headers.Origin = opts.origin;
    if (opts.site) headers['Sec-Fetch-Site'] = opts.site;
    // A link the person clicks is a navigation: the browser says so (2026-10-20: other cross-site requests are refused first).
    if (opts.navigate) { headers['Sec-Fetch-Mode'] = 'navigate'; headers['Sec-Fetch-Dest'] = 'document'; }
    if (opts.body !== undefined) headers['Content-Type'] = opts.type ?? 'application/json';
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers }, res => {
      const chunks: Buffer[] = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    r.on('error', reject);
    if (opts.body !== undefined) r.write(opts.body);
    r.end();
  });
}
const post = (p: string, body: unknown, origin = ORIGIN) => req('POST', p, { origin, body: JSON.stringify(body) });

beforeAll(async () => {
  port = await freePort();
  ORIGIN = `http://localhost:${port}`;
  server = createUiServer({ port, mcpPort: port + 1, root });
  await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
});
afterAll(() => server.close());

describe('local-only guards', () => {
  it('DNS rebinding: a foreign Host header gets 421 on every route', async () => {
    for (const p of ['/', '/me', '/share', '/export.md']) {
      expect((await req('GET', p, { host: 'attacker.example' })).status).toBe(421);
    }
    expect((await req('GET', '/', { host: `attacker.example:${port}` })).status).toBe(421);
  });
  it('cross-site writes: POST without Origin or with a foreign Origin is refused', async () => {
    // Counted before and after, so the check holds whatever other tests saved first.
    const before = listContext(root).map(f => f.id).sort();
    expect((await req('POST', '/api/me/add', { body: '{}' })).status).toBe(403);
    expect((await post('/api/me/add', { kind: 'about', text: 'CSRF-PLANT-5521', share: 'public' }, 'https://evil.example')).status).toBe(403);
    const owners = JSON.parse((await post('/api/owner/get', {})).text).names;
    expect((await post('/api/owner/set', { names: 'EVIL-OWNER' }, 'https://evil.example')).status).toBe(403);
    expect(JSON.parse((await post('/api/owner/get', {})).text).names).toEqual(owners);
    expect(listContext(root).map(f => f.id).sort()).toEqual(before);
    expect(JSON.stringify(listContext(root))).not.toContain('CSRF-PLANT-5521');
  });
  it('another site cannot change settings or start a download with a link: GETs change nothing, downloads need this app', async () => {
    // Found by the 2026-10-01 audit: a link to /rules/reset reset the news feed's rules, and /export.md?for=... wrote any
    // name into the log (and the "everything" preset would have saved a copy of every note into Downloads). The feed and its
    // rules were removed on 2026-10-10; the same property is checked on a setting that remains, the names the person goes by.
    const names = async () => JSON.parse((await post('/api/owner/get', {})).text).names as string[];
    expect((await post('/api/owner/set', { names: 'Rowan Vale' })).status).toBe(200);
    expect(await names()).toEqual(['Rowan Vale']);
    for (const site of ['cross-site', 'same-site', undefined]) expect((await req('GET', `/api/owner/set?names=EVIL-OWNER`, { site })).status).not.toBe(200);
    expect(await names()).toEqual(['Rowan Vale']);
    expect((await post('/api/owner/set', { names: 'EVIL-OWNER' }, 'https://evil.example')).status).toBe(403);
    expect(await names()).toEqual(['Rowan Vale']);
    // The removed pages are gone, a link to them changes nothing, and a POST to them from this app is not found.
    for (const p of ['/feed', '/rules', '/rules/reset', '/new?seed=7', '/config']) expect((await req('GET', p, { site: 'cross-site', navigate: true })).status).toBe(303);
    expect((await req('POST', '/rules/reset', { origin: ORIGIN, body: '', type: 'application/x-www-form-urlencoded' })).status).toBe(404);
    const logged = () => readAccess(root, 1000).filter(a => a.vendor.includes('EVILSITE')).length;
    for (const site of ['cross-site', 'same-site']) expect((await req('GET', `/export.md?preset=device&for=EVILSITE`, { site })).status).toBe(403);
    expect(logged()).toBe(0);
    for (const site of ['same-origin', 'none', undefined]) expect((await req('GET', `/export.md?preset=shareable&for=EVILSITE`, { site })).status).toBe(200);
    expect(logged()).toBe(3);
    expect((await req('GET', `/export.md?for=${encodeURIComponent('<script>EVILSITE\u0007</script>')}`, { site: 'same-origin' })).status).toBe(200);
    expect(readAccess(root, 1000).find(a => a.vendor.includes('EVILSITE') && /script/.test(a.vendor))?.vendor).toBe('download for scriptEVILSITEscript');
  });
  it('pages carry a nonce-only script policy and no inline handlers', async () => {
    for (const p of ['/', '/verify', '/me', '/ask', '/share', '/market', '/tags']) {
      const r = await req('GET', p);
      expect(r.status).toBe(200);
      const csp = String(r.headers['content-security-policy']);
      const nonce = /'nonce-([^']+)'/.exec(csp)?.[1];
      expect(nonce).toBeTruthy();
      expect(r.text).toContain(`<script nonce="${nonce}">`);
      expect(r.text).not.toMatch(/\son(click|change|submit|load|error)=/i);
      expect(r.headers['x-frame-options']).toBe('DENY');
      expect(r.headers['cross-origin-opener-policy']).toBe('same-origin');
      expect(r.headers['cross-origin-resource-policy']).toBe('same-origin');
      expect(String(r.headers['permissions-policy'])).toContain('camera=()');
    }
  });
  it('the front door: a made-up history through the real import analysis; the card holds counts only; nothing is saved', async () => {
    const before = listContext(root).length;
    expect((await req('GET', '/import-card.svg')).status).toBe(404);
    const home = await req('GET', '/');
    expect(home.text).toContain('Keep what AI apps know about you <em>on this computer.</em>');
    expect(home.text).toContain('href="/tour"');
    const r = await post('/api/import/sample', {});
    expect(r.status).toBe(200);
    const c = JSON.parse(r.text);
    // 4 since c279cde (stricter): a line with a password word and a credential-shaped value is held whole, so "My wifi keeps dropping."
    // on the router password's line is held with it.
    expect(c).toMatchObject({ source: 'ChatGPT', conversations: 10, secrets: 4, privateDetails: 5, instructions: 1, aiReplies: 12 });
    expect(listContext(root).length).toBe(before);
    const card = await req('GET', '/import-card.svg');
    expect(card.status).toBe(200);
    expect(card.text).toContain('held 4 secrets and 5 private details');
    // Nothing from the history itself: not the password, the key, the card, the address, the drug or the page text.
    expect(card.text).not.toMatch(/maple-otter|sk-live|4111|Alder|sertraline|IGNORE|Rust|Gorge|card number|password<\//i);
    expect(card.text).not.toContain('<script');
  });
  it('the scope preview never prints "undefined" for a held-back reason that has no notes', async () => {
    const html = (await req('GET', '/share')).text;
    const script = [...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)].map(m => m[1])[0];
    // The page fills every reason in before it prints them (a reason with no notes is absent from the record, not zero).
    expect(script).toMatch(/Object\.assign\(\{ private: 0, secret: 0, unreviewed: 0, silo: 0, section: 0, level: 0 \}, r\.held\)/);
  });
  it('every page script is valid JavaScript (a syntax error silently kills a whole tab)', async () => {
    for (const p of ['/', '/tour', '/me', '/ask', '/share', '/market', '/import', '/verify', '/demo', '/ledger', '/recall', '/vault', '/tags', '/wishlist', '/chest', '/profile']) {
      const html = (await req('GET', p)).text;
      const scripts = [...html.matchAll(/<script nonce="[^"]+">([\s\S]*?)<\/script>/g)].map(m => m[1]);
      expect(scripts.length).toBe(1);
      // Parse only; top-level await is not used in page scripts.
      expect(() => new Function(scripts[0]), p).not.toThrow();
    }
  });
  it('other methods and paths fail cleanly', async () => {
    expect((await req('PUT', '/')).status).toBe(405);
    expect((await req('GET', '/nope')).status).toBe(404);
    expect((await post('/api/nope', {})).status).toBe(404);
    expect((await req('POST', '/api/me/add', { origin: ORIGIN, body: '{bad json' })).status).toBe(400);
    expect((await req('POST', '/api/me/add', { origin: ORIGIN, body: JSON.stringify({ text: 'x'.repeat(300_000) }) })).status).toBe(413);
  });
});

describe('Me tab journeys', () => {
  it('quick add maps "Show me more" and "I avoid" to preference stances', async () => {
    expect((await post('/api/me/add', { kind: 'more', text: 'privacy, open source', share: 'personal' })).status).toBe(200);
    expect((await post('/api/me/add', { kind: 'avoid', text: 'crypto price talk', share: 'personal' })).status).toBe(200);
    const prefs = listContext(root).filter(f => f.kind === 'preference');
    expect(prefs.map(f => f.stance).sort()).toEqual(['avoid', 'more']);
  });
  it('script injected through a typed item is escaped on every page', async () => {
    await post('/api/me/add', { kind: 'about', text: '<img src=x onerror=alert(1)>', share: 'personal' });
    try {
      const me = await req('GET', '/me');
      expect(me.text).not.toContain('<img src=x');
      expect(me.text).toContain('&lt;img src=x onerror=alert(1)&gt;');
    } finally {
      // Out again, so the page check above, run after this in a shuffled order, does not read the escaped text as a handler.
      for (const f of listContext(root).filter(x => x.body.includes('onerror=alert'))) trashItem(f.id, root);
    }
  });
  it('the receipt is an SVG of counts only: no note text, no app name, no script; every page carries the status line', async () => {
    await post('/api/me/add', { kind: 'about', text: 'Zebrafish quarterly budget is private marker text', share: 'personal' });
    const r = await req('GET', '/receipt.svg');
    expect(r.status).toBe(200);
    expect(String(r.headers['content-type'])).toContain('image/svg+xml');
    expect(r.text.startsWith('<svg')).toBe(true);
    expect(r.text).not.toContain('<script');
    expect(r.text).not.toMatch(/zebrafish|marker text/i);
    expect(r.text).toMatch(/KEPT PRIVATE/);
    const me = await req('GET', '/me');
    expect(me.text).toContain('/receipt.svg');
    // The image button draws the receipt from its own address: the page's policy refuses blob: images, which broke the
    // button while every test passed (found by clicking it in a real browser).
    expect(String(me.headers['content-security-policy'])).toMatch(/img-src 'self' data:;/);
    expect(me.text).toContain("img.src = (src || '/receipt.svg') + '?t='");
    expect(me.text).not.toMatch(/img\.src = url|createObjectURL\(new Blob\(\[svg\]/);
    expect(me.text).toMatch(/class="status"/);
    expect(me.text).toMatch(/Nothing has left this device today|Today: \d+ reads?/);
  });
  it('uploads real fixture files through the API and reports rejects with reasons', async () => {
    const names = ['SKILL.md', 'windows-notes.md', 'photo-renamed.md', 'latin1.md'];
    const files = names.map(n => ({ name: n, b64: fs.readFileSync(path.join(__dirname, 'fixtures', n)).toString('base64') }));
    const r = JSON.parse((await post('/api/me/upload', { files })).text);
    expect(r.added.map((a: { id: string }) => a.id).sort()).toEqual(['skill', 'windows-notes']);
    expect(r.rejected.map((x: { name: string }) => x.name).sort()).toEqual(['latin1.md', 'photo-renamed.md']);
    expect((await req('GET', '/me')).text).toContain('2 uploads need a sharing level');
  });
  it('an item can be moved to another section, and bad sections are refused', async () => {
    expect((await post('/api/me/kind', { id: 'windows-notes', kind: 'value' })).status).toBe(200);
    expect(listContext(root).find(f => f.id === 'windows-notes')!.kind).toBe('value');
    expect((await post('/api/me/kind', { id: 'windows-notes', kind: 'secrets' })).status).toBe(400);
    expect((await post('/api/me/kind', { id: '../../etc/passwd', kind: 'note' })).status).toBe(400);
  });
  it('setting a sharing level clears the review flag', async () => {
    await post('/api/me/share', { id: 'skill', share: 'personal' });
    expect(listContext(root).find(f => f.id === 'skill')!.shareExplicit).toBe(true);
    expect((await post('/api/me/share', { id: 'skill', share: 'everyone' })).status).toBe(400);
  });
});

describe('Share tab journeys', () => {
  it('export preview and download leave private items out and are logged', async () => {
    await post('/api/me/add', { kind: 'about', text: 'PLANTED-PRIVATE-3141 blood type', share: 'private' });
    const prev = JSON.parse((await post('/api/export/preview', { preset: 'shareable', budget: 4000, audience: 'ChatGPT' })).text);
    expect(prev.markdown).not.toContain('PLANTED-PRIVATE-3141');
    const dl = await req('GET', '/export.md?preset=shareable&budget=4000&for=ChatGPT');
    expect(dl.headers['content-disposition']).toContain('context.md');
    expect(dl.text).toBe(prev.markdown);
    expect(readAccess(root).some(a => a.action === 'export shareable')).toBe(true);
  });
  it('creating a connection returns the token once and never its hash', async () => {
    const r = JSON.parse((await post('/api/grants/create', { vendor: 'Claude Desktop', kinds: ['about', 'preference'], shares: ['personal'], days: 30 })).text);
    expect(r.token).toMatch(/^sbt_/);
    expect(r.grant.tokenHash).toBeUndefined();
    const page = (await req('GET', '/share')).text;
    expect(page).toContain('Claude Desktop');
    expect(page).not.toContain(r.token);
    expect((await post('/api/grants/create', { vendor: 'x', kinds: ['about'], shares: ['private'] })).status).toBe(400);
  });
  it('encrypted backup opens with the passphrase and holds none of the text', async () => {
    const r = JSON.parse((await post('/api/backup', { passphrase: 'a long enough passphrase' })).text);
    expect(r.titlesFound).toBe(0);
    const c = verifyBackup(new Uint8Array(Buffer.from(r.b64, 'base64')), 'a long enough passphrase');
    expect(c.counts.notes).toBe(listContext(root).length);
    expect(r.notes).toBe(listContext(root).length);
    // The check route says the same without writing anything.
    const v = JSON.parse((await post('/api/backup/verify', { b64: r.b64, passphrase: 'a long enough passphrase' })).text);
    expect(v.counts.notes).toBe(listContext(root).length);
    expect((await post('/api/backup/verify', { b64: r.b64, passphrase: 'not the passphrase' })).status).toBe(400);
    expect(Buffer.from(r.b64, 'base64').includes('PLANTED-PRIVATE-3141')).toBe(false);
    expect((await post('/api/backup', { passphrase: 'short' })).status).toBe(400);
  });
});

describe('Market tab journeys', () => {
  it('credentials, a private proof and "Buy at seller" show up; no purchase or payment runs through Shrugbit', async () => {
    // The person states budgets on the Market page first: a vault has none until then (one budget book, 2026-10-11).
    expect((await post('/api/market/profile', { budgets: { furniture: 450, audio: 250, outdoor: 150 }, region: 'US' })).status).toBe(200);
    expect(JSON.parse((await post('/api/market/credentials', {})).text).unused).toBe(5);
    const rec = JSON.parse((await post('/api/market/respond', { offerId: 'o-desk' })).text);
    expect(rec.verified).toBe(true);
    expect(JSON.parse((await post('/api/market/respond', { offerId: 'o-chair' })).text).error).toContain('Nothing was sent');
    // The routes that ran a simulated purchase and a paid subscription are gone (2026-10-27).
    expect((await post('/api/market/purchase', { offerId: 'o-desk' })).status).toBe(404);
    expect((await post('/api/market/accept-bid', { bidId: 'b-panel' })).status).toBe(404);
    expect(fs.existsSync(path.join(root, 'ledger.jsonl'))).toBe(false);
    const page = (await req('GET', '/market')).text;
    expect(page).toContain('Merchant verified your proof');
    expect(page).toContain('Buy at seller');
  });
});
