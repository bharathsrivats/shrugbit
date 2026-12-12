// Four findings, one test each, all with a sample vault in a temporary folder on loopback:
// P0 a session cookie alone downloaded the whole vault, Iron Chest included, sealed under a backup passphrase of the cookie holder's choosing;
// P1 a cookie could guess the vault passphrase without limit through /api/vault/unlock and the "current passphrase" check
// (/api/vault/recovery, /api/vault/passphrase, /api/vault/decrypt);
// P1 hosted sign-in's "10 wrong in 15 minutes" was checked before the request body arrived, so late bodies were all tested;
// P2 one stranger, with no credential, used up the registration allowance and stopped the owner connecting any new app.
// The rule now: every route that hands out the vault beyond what a session already shows is in REPROOF_ROUTES and takes the owner
// again; every secret is tried through Sessions.attempt, which counts before the check runs.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { describe, it, expect, afterAll } from 'vitest';
import { addChestItem } from '../src/chest/chest.js';
import { restoreBackup } from '../src/vault/backup.js';
import { listChest } from '../src/chest/chest.js';
import { REPROOF_ROUTES } from '../src/server.js';
import { addWish, listWishes } from '../src/demand/holder.js';
import { createTag, listTags } from '../src/context/tags.js';
import { setHelper } from '../src/connect/helper.js';
import { helperRuleLive } from '../src/connect/helper-rule.js';
import { cleanup, hosted, PASS, req, signIn, tempDir, ORIGIN, HOST } from './helpers/fix-hosted.js';

afterAll(cleanup);

const PLANTED = 'QX-7781-INVENTED-42';
const THIEF = 'thief chose these words for the backup file';

describe('The whole vault leaves only with the owner again', () => {
  it('a cookie alone gets no backup; the same cookie with the vault passphrase does', async () => {
    const { port } = await hosted('rp-backup', root => { addChestItem({ label: 'sample account', kind: 'account', value: PLANTED }, root); });
    const s = await signIn(port);
    expect(s.status).toBe(200);
    const cookieOnly = await req(port, 'POST', '/api/backup', { cookie: s.cookie, body: { passphrase: THIEF, withConnections: true } });
    expect([400, 401]).toContain(cookieOnly.status);
    expect(cookieOnly.text).not.toMatch(/"b64"/);
    const wrong = await req(port, 'POST', '/api/backup', { cookie: s.cookie, body: { passphrase: THIEF, secret: 'not the vault passphrase at all' } });
    expect(wrong.status).toBe(401);
    expect(wrong.text).not.toMatch(/"b64"/);
    const owner = await req(port, 'POST', '/api/backup', { cookie: s.cookie, body: { passphrase: THIEF, secret: PASS } });
    expect(owner.status).toBe(200);
    // The owner's file really holds the chest value: the gate is what stood between the cookie and it.
    const dest = path.join(tempDir('rp-restore'), 'v');
    restoreBackup(new Uint8Array(Buffer.from(owner.json().b64, 'base64')), THIEF, dest, { encrypt: true, passphrase: 'another made up passphrase, long enough', keychain: false, current: null });
    expect(listChest(dest).map(i => i.value)).toContain(PLANTED);
  }, 90_000);

  it('every route that makes a backup or hands out a chest value is in REPROOF_ROUTES', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/server.ts'), 'utf8');
    const start = src.indexOf('async function api(route: string');
    expect(start).toBeGreaterThan(0);
    const body = src.slice(start);
    const cases = body.split(/\n\s*case '/).slice(1).map(c => ({ route: c.slice(0, c.indexOf("'")), code: c }));
    const handsOut = cases.filter(c => /makeBackup\(|value: it\.value|\.value\s*\}\s*;?\s*$|revealChest\(/m.test(c.code.split(/\n\s*case '/)[0]));
    expect(handsOut.map(c => c.route)).toEqual(expect.arrayContaining(['/api/backup', '/api/chest/reveal']));
    for (const c of handsOut) expect(REPROOF_ROUTES.has(c.route), `${c.route} hands out the vault without the owner again`).toBe(true);
    // And the gate is applied once, at the top of api, for every route in the list.
    expect(body.slice(0, 400)).toMatch(/if \(REPROOF_ROUTES\.has\(route\)\) await needYou\(/);
  });
});

describe('a wish switched on leaves for the demand board only with the owner again', () => {
  it('a cookie alone does not switch a wish on; it stays off and nothing is sent', async () => {
    const { root, port } = await hosted('rp-wish', r => { addWish({ category: 'furniture', kind: 'desk', budget: 300, region: 'oakland', weeks: 1 }, r); });
    const s = await signIn(port);
    expect(s.status).toBe(200);
    const id = listWishes(root)[0].id;
    const cookieOnly = await req(port, 'POST', '/api/wishlist/share', { cookie: s.cookie, body: { id, share: true } });
    expect([400, 401]).toContain(cookieOnly.status);
    expect(listWishes(root)[0].share).toBe(false);
    const wrong = await req(port, 'POST', '/api/wishlist/share', { cookie: s.cookie, body: { id, share: true, secret: 'not the vault passphrase at all' } });
    expect(wrong.status).toBe(401);
    expect(listWishes(root)[0].share).toBe(false);
    expect(REPROOF_ROUTES.has('/api/wishlist/share')).toBe(true);
  }, 90_000);
});

describe('a standing rule for the helper is granted only with the owner again', () => {
  it('a cookie alone grants no standing rule; the same cookie with the vault passphrase does', async () => {
    const { root, port } = await hosted('rp-rule', r => {
      setHelper(true, r);
      createTag({ name: 'Allotment', description: 'my vegetable plot', silo: 'interests', examples: ['Sowed the beans.', 'The plot needs weeding.'] }, r);
    });
    const s = await signIn(port);
    expect(s.status).toBe(200);
    const tag = listTags(root).find(t => t.name === 'Allotment')!.id;
    const cookieOnly = await req(port, 'POST', '/api/helper/rule', { cookie: s.cookie, body: { tag, on: true } });
    expect([400, 401]).toContain(cookieOnly.status);
    expect(helperRuleLive(root)(tag)).toBeNull();
    const wrong = await req(port, 'POST', '/api/helper/rule', { cookie: s.cookie, body: { tag, on: true, secret: 'not the vault passphrase at all' } });
    expect(wrong.status).toBe(401);
    expect(helperRuleLive(root)(tag)).toBeNull();
    const owner = await req(port, 'POST', '/api/helper/rule', { cookie: s.cookie, body: { tag, on: true, secret: PASS } });
    expect(owner.status, owner.text).toBe(200);
    expect(helperRuleLive(root)(tag)).not.toBeNull();
  }, 90_000);

  it('every route that grants a standing rule is in REPROOF_ROUTES', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/server.ts'), 'utf8');
    const body = src.slice(src.indexOf('async function api(route: string'));
    const cases = body.split(/\n\s*case '/).slice(1).map(c => ({ route: c.slice(0, c.indexOf("'")), code: c.split(/\n\s*case '/)[0] }));
    const grants = cases.filter(c => /grantHelperRule\(/.test(c.code)).map(c => c.route);
    expect(grants).toContain('/api/helper/rule');
    for (const r of grants) expect(REPROOF_ROUTES.has(r), `${r} grants a standing rule without the owner again`).toBe(true);
  });
});

describe('Every secret typed inside a session is counted', () => {
  const cases: [string, (secret: string) => Record<string, unknown>][] = [
    ['/api/vault/unlock', secret => ({ secret })],
    ['/api/vault/recovery', secret => ({ current: secret })],
    ['/api/vault/passphrase', secret => ({ current: secret, passphrase: 'x', again: 'y' })],
    ['/api/vault/decrypt', secret => ({ current: secret, confirm: 'turn off' })],
    ['/api/backup', secret => ({ secret, passphrase: THIEF })],
  ];
  for (const [route, make] of cases) {
    it(`${route}: 10 wrong, then paused, even for the right one`, async () => {
      const { root, port } = await hosted(`rp-count-${route.split('/').pop()}`);
      const s = await signIn(port);
      expect(s.status).toBe(200);
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) statuses.push((await req(port, 'POST', route, { cookie: s.cookie, body: make(`wrong guess number ${i}`) })).status);
      expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
      expect(statuses.slice(10)).toEqual([429, 429]);
      const right = await req(port, 'POST', route, { cookie: s.cookie, body: make(PASS) });
      expect(right.status).toBe(429);
      expect(right.text).not.toMatch(/recoveryKey|"b64"/);
      // Nothing changed: the vault is still encrypted and still opens with the same passphrase.
      expect(JSON.parse(fs.readFileSync(path.join(root, 'vault.json'), 'utf8')).encrypted).toBe(true);
    }, 120_000);
  }
});

/** A sign-in request whose headers go now and whose body follows after `holdMs`, as an attacker racing the count would send it. */
function lateLogin(port: number, secret: string, holdMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ secret });
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/login', headers: { Host: HOST, Origin: ORIGIN, 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '198.51.100.9', 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(body)) } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
    r.on('error', reject);
    r.flushHeaders();
    setTimeout(() => r.end(body), holdMs);
  });
}

describe('Sign-in counts requests whose bodies arrive late', () => {
  it('20 sign-ins with late bodies: at most 10 tested, and the right passphrase in 16th place does not sign in', async () => {
    const { port } = await hosted('rp-late');
    const tries = Array.from({ length: 20 }, (_, i) => lateLogin(port, i === 15 ? PASS : `late wrong guess ${i}`, 600));
    const statuses = await Promise.all(tries);
    expect(statuses.filter(x => x === 401).length).toBeLessThanOrEqual(10);
    expect(statuses[15]).not.toBe(200);
    expect(statuses.filter(x => x === 200).length).toBe(0);
  }, 120_000);
});

describe('A stranger cannot use up app registration for everyone', () => {
  // W6 F1 registration stores nothing and is not counted, so there is nothing to use up (was: 30 an hour).
  it('one address registers 40 times; the owner\'s app, from that same address or another, still registers', async () => {
    const { port } = await hosted('rp-dcr', () => undefined);
    // Registration needs the vault open (it is locked after restart until the owner signs in).
    expect((await signIn(port)).status).toBe(200);
    const reg = (from: string) => req(port, 'POST', '/oauth/register', { origin: null, headers: { 'X-Forwarded-For': from }, body: { client_name: 'Sample app', redirect_uris: ['https://app.example.test/cb'] } });
    const stranger: number[] = [];
    for (let i = 0; i < 40; i++) stranger.push((await reg('203.0.113.66')).status);
    expect(stranger).toEqual(Array(40).fill(201));
    expect((await reg('203.0.113.66')).status, 'the owner\'s new app, from the same shared address').toBe(201);
    expect((await reg('198.51.100.20')).status, 'the owner\'s new app, from another address').toBe(201);
  }, 60_000);
});

/** A registration whose headers go now and whose body follows after `holdMs`. */
function lateRegister(port: number, from: string, holdMs: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ client_name: 'Sample app', redirect_uris: ['https://app.example.test/cb'] });
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: '/oauth/register', headers: { Host: HOST, 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': from, 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } }, res => { res.resume(); res.on('end', () => resolve(res.statusCode ?? 0)); });
    r.on('error', reject);
    r.flushHeaders();
    setTimeout(() => r.end(body), holdMs);
  });
}

describe('registration counts requests whose bodies arrive late', () => {
  // W6 F1 no count, so a late body cannot slip past one; each is still read whole and answered (201), none hangs.
  it('40 registrations from one address with late bodies: all 40 are made, none hangs', async () => {
    const { port } = await hosted('rp-dcr-late', () => undefined);
    expect((await signIn(port)).status).toBe(200);
    const statuses = await Promise.all(Array.from({ length: 40 }, () => lateRegister(port, '203.0.113.77', 800)));
    expect(statuses.filter(x => x === 201).length).toBe(40);
  }, 90_000);
});

describe('per-address limits count an IPv6 /64 as one address, and an IPv4-mapped address as its IPv4', () => {
  it('addressKey', async () => {
    const { addressKey } = await import('../src/secure/setup.js');
    expect(addressKey('2001:db8:5:6::1')).toBe(addressKey('2001:0db8:0005:0006:ffff:eeee:dddd:cccc'));
    expect(addressKey('2001:db8:5:6::1')).not.toBe(addressKey('2001:db8:5:7::1'));
    expect(addressKey('::ffff:198.51.100.40')).toBe('198.51.100.40');
    expect(addressKey('::FFFF:c633:6428')).toBe('198.51.100.40');
    expect(addressKey('198.51.100.40')).toBe('198.51.100.40');
    // Unreadable input stays itself and is never merged with a real address.
    expect(addressKey('1:2:3::4::5')).toBe('1:2:3::4::5');
    expect(addressKey('::ffff:999.1.1.1')).toBe('::ffff:999.1.1.1');
  });
  // W6 F1 registration is no longer counted per address; the address key is still used by the passphrase limits.
  it('registration: a whole /64 and an IPv4 address however written all register (no count to share)', async () => {
    const { port } = await hosted('rp-dcr64', () => undefined);
    expect((await signIn(port)).status).toBe(200);
    const reg = (from: string) => req(port, 'POST', '/oauth/register', { origin: null, headers: { 'X-Forwarded-For': from }, body: { client_name: 'Sample app', redirect_uris: ['https://app.example.test/cb'] } });
    const block: number[] = [];
    for (let i = 1; i <= 30; i++) block.push((await reg(`2001:db8:5:6::${i.toString(16)}`)).status);
    expect(block).toEqual(Array(30).fill(201));
    expect((await reg('2001:db8:5:6:abcd:1234:5678:9abc')).status, 'another address in the same /64').toBe(201);
    expect((await reg('2001:db8:5:7::1')).status, 'the next /64').toBe(201);
    const v4: number[] = [];
    for (let i = 0; i < 30; i++) v4.push((await reg(i % 2 ? '::ffff:198.51.100.40' : '198.51.100.40')).status);
    expect(v4).toEqual(Array(30).fill(201));
    expect((await reg('::ffff:198.51.100.40')).status, 'the same IPv4 address, written mapped').toBe(201);
  }, 60_000);
});

// /api/grants/create, /api/lanes/create and the OAuth approval made app keys (up to 366 days; a lane key
// can be given health) on a session cookie alone, so a copied cookie on a hosted vault became a long-lived reader. Each now takes the
// owner again, as the backup does: the passphrase on a server (counted with the other in-session guesses), Touch ID on a Mac where it
// is on, nothing new on a Mac without it. A refusal creates nothing.
import { loadGrants } from '../src/connect/grants.js';
import { saveCustody, readCustody } from '../src/secure/custody.js';
import { localCookieName, readLocalKey } from '../src/secure/local-key.js';
import { chip, listen, sealedVault } from './helpers/fix-hosted.js';
import { ownHostOf } from './helpers/own-host-open.js';

const GRANT = { vendor: 'Sample app', kinds: ['about', 'preference'], shares: ['personal'], days: 366 };
const LANE = { agent: 'Sample agent', lane: 'health', open: ['health'] };
const activeKeys = (root: string) => loadGrants(root).length;

describe('An app key that outlives the session takes the owner again', () => {
  for (const [route, body] of [['/api/grants/create', GRANT], ['/api/lanes/create', LANE]] as const) {
    it(`hosted ${route}: cookie alone and a wrong passphrase make nothing; the right passphrase makes the key`, async () => {
      const { root, port } = await hosted(`rp-key-${route.split('/')[2]}`);
      const s = await signIn(port);
      expect(s.status).toBe(200);
      const before = activeKeys(root);
      const cookieOnly = await req(port, 'POST', route, { cookie: s.cookie, body });
      expect([400, 401]).toContain(cookieOnly.status);
      expect(cookieOnly.text).not.toMatch(/"token"/);
      const wrong = await req(port, 'POST', route, { cookie: s.cookie, body: { ...body, secret: 'not the vault passphrase at all' } });
      expect(wrong.status).toBe(401);
      expect(wrong.text).not.toMatch(/"token"/);
      expect(activeKeys(root), 'a refusal creates nothing').toBe(before);
      const owner = await req(port, 'POST', route, { cookie: s.cookie, body: { ...body, secret: PASS } });
      expect(owner.status).toBe(200);
      expect(typeof owner.json().token).toBe('string');
      expect(activeKeys(root)).toBe(before + 1);
    }, 90_000);
  }

  it('hosted: wrong guesses here share the in-session count with backup and Reveal', async () => {
    const { root, port } = await hosted('rp-key-count');
    const s = await signIn(port);
    for (let i = 0; i < 5; i++) expect((await req(port, 'POST', '/api/grants/create', { cookie: s.cookie, body: { ...GRANT, secret: `wrong ${i}` } })).status).toBe(401);
    for (let i = 0; i < 5; i++) expect((await req(port, 'POST', '/api/backup', { cookie: s.cookie, body: { passphrase: THIEF, secret: `wrong b${i}` } })).status).toBe(401);
    const right = await req(port, 'POST', '/api/lanes/create', { cookie: s.cookie, body: { ...LANE, secret: PASS } });
    expect(right.status).toBe(429);
    expect(right.text).not.toMatch(/"token"/);
    expect(activeKeys(root)).toBe(0);
  }, 90_000);

  it('hosted OAuth approval: no passphrase or a wrong one issues no code; the right one does; Deny needs none', async () => {
    const { port } = await hosted('rp-key-oauth');
    const s = await signIn(port);
    const reg = await req(port, 'POST', '/oauth/register', { origin: null, body: { client_name: 'Sample app', redirect_uris: ['https://app.example.test/cb'] } });
    expect(reg.status).toBe(201);
    const q = { response_type: 'code', client_id: reg.json().client_id, redirect_uri: 'https://app.example.test/cb', code_challenge: 'A'.repeat(43), code_challenge_method: 'S256', state: 'sample-state' };
    const decide = (extra: Record<string, unknown>) => req(port, 'POST', '/oauth/authorize/decide', { cookie: s.cookie, body: { ...q, preset: 'assistant', ...extra } });
    const none = await decide({ allow: true });
    expect([400, 401]).toContain(none.status);
    expect(none.text).not.toMatch(/code=/);
    const wrong = await decide({ allow: true, secret: 'not the vault passphrase at all' });
    expect(wrong.status).toBe(401);
    expect(wrong.text).not.toMatch(/code=/);
    const deny = await decide({ allow: false });
    expect(deny.status).toBe(200);
    expect(deny.json().redirect).toMatch(/error=access_denied/);
    const owner = await decide({ allow: true, secret: PASS });
    expect(owner.status).toBe(200);
    const back = new URL(owner.json().redirect);
    expect(back.searchParams.get('code')).toBeTruthy();
    expect(back.searchParams.get('secret')).toBeNull();
    expect(owner.json().redirect).not.toContain(encodeURIComponent(PASS));
  }, 90_000);

  it('the hosted consent page asks for the passphrase and sends it with Allow', async () => {
    const { renderConsent } = await import('../src/ui/oauth.js');
    const html = renderConsent({ clientName: 'Sample app', redirectHost: 'app.example.test', kind: 'dcr', clientId: 'c1', params: {}, presets: (await import('../src/connect/presets.js')).PRESETS }, 'n');
    expect(html).toMatch(/<input type="password" id="secret" name="secret"[^>]*required>/);
    expect(html).toMatch(/allow && box \? \{ secret: box\.value/);
  });

  it('a Mac without Touch ID: no new prompt (the session makes the key, as before)', async () => {
    const root = sealedVault('rp-key-local');
    const port = await listen(root, { localAuth: true });
    const host = ownHostOf(root, port);
    const cookie = `${localCookieName(port)}=${readLocalKey(root)!}`;
    const g = await req(port, 'POST', '/api/grants/create', { body: GRANT, cookie, host, origin: `http://${host}` });
    expect(g.status).toBe(200);
    const l = await req(port, 'POST', '/api/lanes/create', { body: LANE, cookie, host, origin: `http://${host}` });
    expect(l.status).toBe(200);
  }, 60_000);

  it('a Mac with Touch ID on: no finger makes nothing; a finger makes the key', async () => {
    const root = sealedVault('rp-key-touchid');
    const c = chip();
    const was = process.env.SHRUGBIT_TOUCHID_HELPER;
    process.env.SHRUGBIT_TOUCHID_HELPER = c.helper;
    try {
      saveCustody(root, { ...readCustody(root, false), enclaves: [{ id: 'e1', blob: 'blob', peer: 'peer', guard: 'fingerprint', created: new Date().toISOString() }] });
      const port = await listen(root, { localAuth: true });
      const host = ownHostOf(root, port);
      const cookie = `${localCookieName(port)}=${readLocalKey(root)!}`;
      const call = (p: string, body: unknown) => req(port, 'POST', p, { body, cookie, host, origin: `http://${host}` });
      c.finger('no');
      for (const [p, b] of [['/api/grants/create', GRANT], ['/api/lanes/create', LANE]] as const) {
        const r = await call(p, b);
        expect(r.status).toBe(401);
        expect(r.json().error).toMatch(/Touch ID did not confirm it, so no app was connected/);
      }
      expect(activeKeys(root)).toBe(0);
      c.finger('yes');
      expect((await call('/api/grants/create', GRANT)).status).toBe(200);
      expect((await call('/api/lanes/create', LANE)).status).toBe(200);
      expect(activeKeys(root)).toBe(2);
    } finally { if (was === undefined) delete process.env.SHRUGBIT_TOUCHID_HELPER; else process.env.SHRUGBIT_TOUCHID_HELPER = was; }
  }, 60_000);
});

describe('every route that makes, widens, extends or brings back access is accounted for', () => {
  // Patterns of code that makes an app key, an unlock method, a lasting window or brings a paused connection back. A route whose code
  // matches must be in REPROOF_ROUTES, take the owner in its own code, or be named below with the reason a session alone gains no
  // lasting access through it. A new such route that is none of these fails here.
  const MAKES = /createGrant\(|codes\.issue\(|resumeGrants|updateGrantScope\(|answerAsk\(|addPasskeyWrap\(|touchIdEnroll\(|p\.start\(|p\.allow\(|p\.extend\(|faceIdEnroll\(|recoveryKey|lease\.start\(|saveCustody\(|tourConnect\(/;
  const OWNER_IN_CODE = /needPassphrase\(body\)|needYou\(body|needFingerOrPassphrase\(body\)|ownerProof\(|unlockForChanges\(/;
  const NO_LASTING_KEY: Record<string, string> = {
    '/api/grants/add-area': 'one everyday area for an app the owner already connected; no key reaches the session, and locked areas are refused',
    '/api/tags/app': 'changes the tags of an existing connection; no key reaches the session',
    '/api/asks/answer': 'answers an app\'s own request for an area, for days chosen on the card; no key reaches the session',
    '/api/panic/resume': 'lets paused apps read again within what they were given; no key reaches the session, and Lock everything ends every session',
    '/api/phone/start': 'phone access, never on a server; takes the vault passphrase once after each unlock (phone/controller.ts)',
    '/api/phone/allow': 'opens the pairing window; approving on the phone takes the pairing code and the vault passphrase or Face ID',
    '/api/phone/extend': 'one more hour for a door already open, up to its end time; no key',
    '/api/grants/remove-area': 'takes an area away (stricter only)',
    '/api/tour/connect': 'the practice vault\'s sample notes only (madeUp())',
  };
  it('each one is gated or named with its reason', () => {
    const src = fs.readFileSync(path.join(__dirname, '../src/server.ts'), 'utf8');
    const start = src.indexOf('async function api(route: string');
    const body = src.slice(start);
    const cases = body.split(/\n\s*case '/).slice(1).map(c => ({ route: c.slice(0, c.indexOf("'")), code: c.slice(c.indexOf("'")) }));
    const makers = cases.filter(c => MAKES.test(c.code));
    expect(makers.map(c => c.route)).toEqual(expect.arrayContaining(['/api/grants/create', '/api/lanes/create', '/api/panic/resume', '/api/grants/add-area', '/api/passkey/add', '/api/touchid/add', '/api/phone/allow']));
    const missing = makers.filter(c => !REPROOF_ROUTES.has(c.route) && !OWNER_IN_CODE.test(c.code) && !(c.route in NO_LASTING_KEY)).map(c => c.route);
    expect(missing, 'routes that make or widen access with a session alone').toEqual([]);
    for (const r of ['/api/grants/create', '/api/lanes/create', '/api/backup', '/api/chest/reveal']) expect(REPROOF_ROUTES.has(r), r).toBe(true);
    // The OAuth approval takes the owner after the request is checked and before any code is issued.
    const decide = src.slice(src.indexOf("url.pathname === '/oauth/authorize/decide' && req.method === 'POST'"));
    const gate = decide.indexOf('await needYou(body');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(decide.indexOf('codes.issue('));
    expect(decide.indexOf("if (body.allow !== true)")).toBeLessThan(gate);
  });
});
