// Its checks, each fed an answer that breaks it, and what holds
// today on every page and call of a real server in this process. The gaps it found (nosniff and HSTS on the shortest
// refusals, a policy on the app endpoint) are fixed since 2026-10-27 (tests/headers-every-answer.test.ts); this file
// guards what is already in place so it cannot quietly go away.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { addItem } from '../src/context/vault.js';
import { createUiServer } from '../src/server.js';
import { readLocalKey, localCookieName } from '../src/secure/local-key.js';
import { openOnOwnHost, openOnPlainLocalhost, ownHostOf, ownOriginOf } from './helpers/own-host-open.js';
import { CHECKS, cookieProblems, evaluate, inlineHashes, isTemplate, routesFromSource, servedHtmlFiles, scriptProblem, staticPage, type Answer, type Target } from '../scripts/headers-audit.js';
import { freePort } from './helpers/ports.js';

const ROOT = path.join(__dirname, '..');
const page: Target = { label: 'a page', method: 'GET', path: '/me', personal: true };
const answer = (headers: Record<string, string | string[]>, body = '<p>x</p>', status = 200): Answer => ({ status, headers: headers as http.IncomingHttpHeaders, body: Buffer.from(body) });
const strong = {
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': "default-src 'none'; script-src 'nonce-abc'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store',
};

describe('each check catches the answer that breaks it', () => {
  it('a strong page passes every check', () => {
    const r = evaluate(page, answer(strong));
    for (const c of CHECKS) expect(['ok', '-']).toContain(r.verdicts[c].v);
  });
  const broken: Array<[string, Record<string, string | string[]>, typeof CHECKS[number]]> = [
    ['no policy', { ...strong, 'content-security-policy': '' }, 'csp'],
    ["'unsafe-inline' scripts", { ...strong, 'content-security-policy': "default-src 'none'; script-src 'unsafe-inline'; frame-ancestors 'none'" }, 'scripts'],
    ["'unsafe-eval'", { ...strong, 'content-security-policy': "script-src 'nonce-a' 'unsafe-eval'; frame-ancestors 'none'" }, 'scripts'],
    ['scripts from anywhere', { ...strong, 'content-security-policy': "script-src https:; frame-ancestors 'none'" }, 'scripts'],
    ['framing allowed', { ...strong, 'content-security-policy': "default-src 'none'; frame-ancestors 'self'" }, 'frames'],
    ['no nosniff', { ...strong, 'x-content-type-options': '' }, 'nosniff'],
    ['a referrer sent', { ...strong, 'referrer-policy': 'strict-origin' }, 'referrer'],
    ['cached', { ...strong, 'cache-control': 'private, max-age=60' }, 'nostore'],
    ['a server banner', { ...strong, server: 'Node.js/22.23.2' }, 'banner'],
    ['an X-Powered-By banner', { ...strong, 'x-powered-by': 'Express' }, 'banner'],
    ['a cookie scripts can read', { ...strong, 'set-cookie': ['k=v; SameSite=Lax; Path=/'] }, 'cookies'],
    ['a cookie without SameSite', { ...strong, 'set-cookie': ['k=v; HttpOnly; Path=/'] }, 'cookies'],
  ];
  for (const [name, headers, check] of broken) {
    it(`${name}: ${check} FAILS`, () => {
      const empty = Object.fromEntries(Object.entries(headers).filter(([, v]) => v !== ''));
      expect(evaluate(page, answer(empty)).verdicts[check].v).toBe('FAIL');
    });
  }
  it("'unsafe-inline' next to a nonce is ignored by browsers, so it passes", () => {
    expect(scriptProblem("script-src 'nonce-x' 'unsafe-inline'")).toBeNull();
  });
  it('in remote mode a cookie must be Secure, and every answer must carry HSTS of 180 days or more', () => {
    expect(cookieProblems('s=1; HttpOnly; SameSite=Strict', true)).toEqual(['s is not Secure']);
    expect(cookieProblems('s=1; HttpOnly; SameSite=Strict', false)).toEqual([]);
    const remote = { ...page, remote: true };
    expect(evaluate(remote, answer(strong)).verdicts.hsts.v).toBe('FAIL');
    expect(evaluate(remote, answer({ ...strong, 'strict-transport-security': 'max-age=3600' })).verdicts.hsts.v).toBe('FAIL');
    expect(evaluate(remote, answer({ ...strong, 'strict-transport-security': 'max-age=31536000' })).verdicts.hsts.v).toBe('ok');
    expect(evaluate(page, answer(strong)).verdicts.hsts.v).toBe('-');
  });
  it('a JSON answer without a policy is a gap (recommended), not a failure; without nosniff it fails', () => {
    const json = answer({ 'content-type': 'application/json', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store' }, '{}');
    const r = evaluate({ ...page, path: '/api/x' }, json);
    expect(r.verdicts.csp.v).toBe('gap');
    expect(r.verdicts.nosniff.v).toBe('ok');
    expect(evaluate(page, answer({ 'content-type': 'application/json' }, '{}')).verdicts.nosniff.v).toBe('FAIL');
  });
  it('a cookie value is never written into the report', () => {
    const r = evaluate(page, answer({ ...strong, 'set-cookie': ['shrugbit_local_1=0123456789abcdef; HttpOnly; SameSite=Lax'] }));
    expect(JSON.stringify(r)).not.toContain('0123456789abcdef');
  });
});

describe('static pages and the routes the audit reads from the source', () => {
  it('a static page: no meta policy fails; frame-ancestors and nosniff are left to the host; an artifact copy is the viewer\'s', () => {
    const none = staticPage(path.join(ROOT, 'site/x.html'), '<html><head></head><body><script>1</script></body></html>');
    expect(none.verdicts.csp.v).toBe('FAIL');
    expect(none.verdicts.scripts.v).toBe('FAIL');
    expect(none.verdicts.frames.v).toBe('gap');
    const xray = staticPage(path.join(ROOT, 'site/xray/index.html'), fs.readFileSync(path.join(ROOT, 'site/xray/index.html'), 'utf8'));
    expect(xray.verdicts.csp.v).toBe('ok');
    expect(xray.verdicts.scripts.v).toBe('ok');
    expect(xray.verdicts.referrer.v).toBe('ok');
    const art = staticPage(path.join(ROOT, 'site/xray/artifact.html'), '<script>1</script>');
    for (const c of CHECKS) expect(art.verdicts[c].v).toBe('-');
  });
  it('an unserved build template (a __CSP__ placeholder) is left out; a served page with a bad header still fails', () => {
    const files = servedHtmlFiles(path.join(ROOT, 'site')).map(f => path.relative(ROOT, f));
    expect(files).not.toContain('site/play/src/page.html');
    expect(files).toContain('site/play/index.html');
    expect(isTemplate(fs.readFileSync(path.join(ROOT, 'site/play/src/page.html'), 'utf8'))).toBe(true);
    expect(isTemplate(fs.readFileSync(path.join(ROOT, 'site/play/index.html'), 'utf8'))).toBe(false);
    const bad = staticPage(path.join(ROOT, 'site/play/index.html'), '<html><head><meta http-equiv="Content-Security-Policy" content="script-src \'unsafe-inline\'"></head><body></body></html>');
    expect(bad.verdicts.scripts.v).toBe('FAIL');
    expect(bad.verdicts.referrer.v).toBe('FAIL');
  });
  it('the script hash it computes is the one the X-ray page pins', () => {
    const html = fs.readFileSync(path.join(ROOT, 'site/xray/index.html'), 'utf8');
    const meta = /script-src ('sha256-[^']+')/.exec(html)![1];
    expect(inlineHashes(html).scripts).toEqual([meta]);
  });
  it('finds every API route, page and exact path in src/server.ts', () => {
    const src = fs.readFileSync(path.join(ROOT, 'src/server.ts'), 'utf8');
    const r = routesFromSource(src);
    expect(r.api.length).toBeGreaterThan(100);
    for (const p of ['/api/vault/unlock', '/api/panic', '/api/grants/create', '/api/backup']) expect(r.api).toContain(p);
    for (const p of ['/', '/me', '/share', '/export.md', '/receipt.svg', '/connect/shrugbit.mcpb']) expect(r.pages).toContain(p);
    for (const p of ['/open', '/setup', '/login', '/logout', '/api/selftest', '/correct', '/oauth/token', '/oauth/revoke', '/oauth/register']) expect(r.exact).toContain(p);
    expect(r.prefixes).toEqual(expect.arrayContaining(['/note/', '/slice/']));
    // Each name it found is really in the source as a route.
    for (const p of [...r.api, ...r.pages]) expect(src).toContain(`'${p}'`);
  });
});

describe('what holds today, on a real server with the browser key', () => {
  let server: http.Server;
  let port = 0;
  let root = '';
  let cookie = '';
  const ask = (method: string, p: string, headers: Record<string, string>, body?: string) => new Promise<Answer>((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, method, path: p, headers: { Host: ownHostOf(root, port), Cookie: cookie, ...headers } }, res => {
      const chunks: Buffer[] = []; res.on('data', c => chunks.push(c)); res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    r.on('error', reject);
    if (body) r.write(body);
    r.end();
  });
  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-enterprise-headers-'));
    addItem({ kind: 'note', text: 'Header test marker: the boat is called Wren.', share: 'personal' }, root);
    port = await freePort();
    server = createUiServer({ port, mcpPort: port + 1, root, localAuth: true });
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
    cookie = `${localCookieName(port)}=${readLocalKey(root)}`;
  });
  afterAll(() => { server?.close(); fs.rmSync(root, { recursive: true, force: true }); });

  it('every page: policy with a nonce, no framing, nosniff, no referrer, not cached, no banner', async () => {
    const { pages } = routesFromSource(fs.readFileSync(path.join(ROOT, 'src/server.ts'), 'utf8'));
    const failures: string[] = [];
    for (const p of pages.filter(x => x !== '/connect/shrugbit.mcpb')) {
      const a = await ask('GET', p, { Accept: 'text/html', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' });
      const r = evaluate({ label: p, method: 'GET', path: p, personal: !['/connect', '/start'].includes(p) }, a);
      for (const c of CHECKS) if (r.verdicts[c].v === 'FAIL' || r.verdicts[c].v === 'gap') failures.push(`${p} ${c}: ${r.verdicts[c].why}`);
    }
    expect(failures).toEqual([]);
  });
  it('API answers, accepted and refused: the same headers, never cached', async () => {
    for (const [p, body] of [['/api/me/add', JSON.stringify({ kind: 'note', text: 'Another line.', share: 'personal' })], ['/api/grants/create', '{}'], ['/api/no-such-call', '{}']]) {
      const a = await ask('POST', p, { Origin: ownOriginOf(root, port), 'Content-Type': 'application/json' }, body);
      const r = evaluate({ label: p, method: 'POST', path: p, personal: true }, a);
      for (const c of CHECKS) expect(['ok', '-'], `${p} ${c}: ${r.verdicts[c].why}`).toContain(r.verdicts[c].v);
    }
  });
  it('the key link sets an HttpOnly, SameSite cookie and is not cached', async () => {
    // The cookie is set on the own host only: there a 200 page; on plain localhost the same link gets no cookie.
    const o = await openOnOwnHost(port, root);
    const a: Answer = { status: o.status, headers: o.headers, body: Buffer.alloc(0) };
    expect(a.status).toBe(200);
    expect((await openOnPlainLocalhost(port, root)).cookie).toBe('');
    const r = evaluate({ label: '/open', method: 'GET', path: '/open', personal: true }, a);
    expect(r.verdicts.cookies.v).toBe('ok');
    expect(r.verdicts.nostore.v).toBe('ok');
  });
});
