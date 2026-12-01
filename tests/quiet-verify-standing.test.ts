// Standing answers in Verify (2026-10-28): once the person gave an asker the same answer to the same question, the next card
// offers "and from now on"; from then on that question from that asker is answered the same way without a card. It still
// counts against the monthly privacy budget and the asker's limit, and the card comes back when either is reached, when a
// credential is missing, when the question changes shape, or when the site's key changed. Only the person makes or stops one.
import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import http from 'node:http';
import { ageAtLeast, createRequest, newAppKey, statementKey, verifyResponse, type Statement } from '../src/verify/protocol.js';
import { appRequest, assess, decide, demoIssuersPublic, getDemoCredentials, loadWallet, questionShape, ruleOffer, stopRule, submitRequest, walletSummary } from '../src/verify/holder.js';
import { createUiServer } from '../src/server.js';

const roots: string[] = [];
const servers: http.Server[] = [];
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-quiet-verify-')); roots.push(r); return r; };
afterAll(() => { for (const s of servers) s.close(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });

const DAY = 86_400_000;
const T0 = Date.parse('2026-11-02T15:00:00Z');
const at = (d: number) => new Date(T0 + d * DAY);
const shop = newAppKey();
const ask = (root: string, d: number, st: Statement[], key = shop, site = 'https://shop.example', via?: string) =>
  submitRequest(root, createRequest({ rpId: site, rpName: 'Maple & Pine', secretKeyHex: key.secretKeyHex, statements: st, purpose: 'Age check', callback: `${site}/verified`, now: at(d) }), via ? 'app' : 'web', via, at(d));
const age21 = (d: number) => [ageAtLeast(21, at(d))];
const wallet = (root: string) => { getDemoCredentials(root, { birthDate: '1988-04-12', balance: 9000, region: 'US' }, 12, at(0)); return root; };

describe('the shape of a question', () => {
  it('today\'s age check is "age:N", as is yesterday\'s (asked just before midnight); a cutoff moved to narrow a birth date is itself', () => {
    const d = at(3);
    expect(questionShape(age21(3), d)).toBe('age:21');
    expect(questionShape([ageAtLeast(21, new Date(d.getTime() - DAY))], d)).toBe('age:21');
    expect(questionShape([ageAtLeast(25, d)], d)).toBe('age:25');
    const moved = { type: 'atMost', attr: 'birth_date', max: (ageAtLeast(21, d) as { max: number }).max - 3 } as Statement;
    expect(questionShape([moved], d)).toBe(statementKey(moved));
    expect(questionShape([{ type: 'inSet', attr: 'region', set: ['US', 'CA'] }, { type: 'signin' }], d)).toBe('inSet:region:CA,US|signin');
  });
});

describe('a standing answer', () => {
  it('is offered only the second time, made only when offered, and then answers the same question with no card, with a proof the site accepts', () => {
    const root = wallet(tmp());
    const first = ask(root, 0, age21(0));
    expect(ruleOffer(root, first.id)).toBe(false);
    // "Always" asked for the first time: not offered, so not made.
    expect(decide(root, first.id, 'allow', at(0), { always: true }).ruleMade).toBeUndefined();
    const second = ask(root, 7, age21(7));
    expect(second.status).toBe('pending');
    expect(ruleOffer(root, second.id)).toBe(true);
    expect(ruleOffer(root, second.id, 'deny')).toBe(false);
    const made = decide(root, second.id, 'allow', at(7), { always: true });
    expect(made.status).toBe('allowed');
    expect(made.ruleMade).toMatch(/^r_[0-9a-f]{12}$/);
    const third = ask(root, 14, age21(14));
    expect(third.status).toBe('allowed');
    expect(third.answeredBy).toBe(made.ruleMade);
    const req = third.request;
    const check = verifyResponse(third.response!, req, { trustedIssuers: demoIssuersPublic(), seen: { nonces: new Set(), commitments: new Set() }, now: at(14) });
    expect(check.ok).toBe(true);
    // Logged like any answer (it counts), marked as the standing answer's.
    const last = loadWallet(root).log.at(-1)!;
    expect(last).toMatchObject({ decision: 'allow', rule: made.ruleMade, shape: 'age:21' });
    expect(walletSummary(root, at(14)).rules[0]).toMatchObject({ id: made.ruleMade, uses: 1, decision: 'allow', shape: 'age:21', text: 'Age is 21 or older' });
  });
  it('a question of another shape from the same site still asks: another age, a narrowing cutoff, one statement more', () => {
    const root = wallet(tmp());
    decide(root, ask(root, 0, age21(0)).id, 'allow', at(0));
    decide(root, ask(root, 1, age21(1)).id, 'allow', at(1), { always: true });
    expect(ask(root, 2, [ageAtLeast(25, at(2))]).status).toBe('pending');
    const narrowing = { type: 'atMost', attr: 'birth_date', max: (ageAtLeast(21, at(3)) as { max: number }).max - 200 } as Statement;
    expect(ask(root, 3, [narrowing]).status).toBe('pending');
    expect(ask(root, 4, [...age21(4), { type: 'inSet', attr: 'region', set: ['US'] }]).status).toBe('pending');
    expect(ask(root, 5, age21(5)).status).toBe('allowed');
  });
  it('a site whose key changed, or another site, or the same site through a connected app, still asks', () => {
    const root = wallet(tmp());
    decide(root, ask(root, 0, age21(0)).id, 'allow', at(0));
    decide(root, ask(root, 1, age21(1)).id, 'allow', at(1), { always: true });
    const impostor = ask(root, 2, age21(2), newAppKey());
    expect(impostor.keyNote).toBe('KEY CHANGED');
    expect(impostor.status).toBe('pending');
    expect(ask(root, 2, age21(2), newAppKey(), 'https://other.example').status).toBe('pending');
    expect(ask(root, 2, age21(2), shop, 'https://shop.example', 'g_0123456789ab').status).toBe('pending');
  });
  it('the card comes back when the month\'s limit for the fact is reached, though the question is the same', () => {
    const root = wallet(tmp());
    const bal = (min: number): Statement[] => [{ type: 'atLeast', attr: 'balance_usd', min }];
    decide(root, ask(root, 0, bal(2000)).id, 'allow', at(0));
    decide(root, ask(root, 1, bal(2000)).id, 'allow', at(1), { always: true });
    // Four more different questions about the balance this month, from other sites, refused by the person: the month is full.
    for (const [i, min] of [3000, 4000, 5000, 6000].entries()) decide(root, ask(root, 2, bal(min), newAppKey(), `https://site${i}.example`).id, 'deny', at(2));
    const again = ask(root, 3, bal(2000));
    expect(again.status).toBe('pending');
    expect(again.answeredBy).toBeUndefined();
    expect(assess(root, again, at(3)).overBudget).toEqual(['balance_usd']);
  });
  it('the card comes back when no credential is left to prove it with', () => {
    const root = tmp();
    getDemoCredentials(root, { birthDate: '1988-04-12' }, 2, at(0));
    decide(root, ask(root, 0, age21(0)).id, 'allow', at(0));
    decide(root, ask(root, 1, age21(1)).id, 'allow', at(1), { always: true });
    expect(ask(root, 2, age21(2)).status).toBe('pending');
  });
  it('a standing refusal: the second "deny" may make one; then the question is refused with no card, and nothing is sent', () => {
    const root = wallet(tmp());
    decide(root, ask(root, 0, age21(0)).id, 'deny', at(0));
    const second = ask(root, 1, age21(1));
    expect(ruleOffer(root, second.id, 'deny')).toBe(true);
    expect(ruleOffer(root, second.id, 'allow')).toBe(false);
    const made = decide(root, second.id, 'deny', at(1), { always: true });
    const third = ask(root, 2, age21(2));
    expect(third.status).toBe('denied');
    expect(third.answeredBy).toBe(made.ruleMade);
    expect(third.response).toBeUndefined();
  });
  it('a connected app\'s own question, and a site\'s question it passes on: each its own standing answer', () => {
    const root = wallet(tmp());
    const g = { id: 'g_0123456789ab', vendor: 'Meta Muse' };
    const region: Statement[] = [{ type: 'inSet', attr: 'region', set: ['US', 'CA'] }];
    decide(root, appRequest(root, g, region, 'Deals', at(0)).id, 'allow', at(0));
    decide(root, appRequest(root, g, region, 'Deals', at(1)).id, 'allow', at(1), { always: true });
    expect(appRequest(root, g, region, 'Deals', at(2)).status).toBe('allowed');
    // Another app asking the same: its own card.
    expect(appRequest(root, { id: 'g_ba9876543210', vendor: 'OpenAI dots' }, region, 'Deals', at(2)).status).toBe('pending');
  });
  it('stopped by the person: the next question asks again', () => {
    const root = wallet(tmp());
    decide(root, ask(root, 0, age21(0)).id, 'allow', at(0));
    const made = decide(root, ask(root, 1, age21(1)).id, 'allow', at(1), { always: true });
    expect(stopRule(root, made.ruleMade!)).toBe(true);
    expect(stopRule(root, made.ruleMade!)).toBe(false);
    expect(ask(root, 2, age21(2)).status).toBe('pending');
  });
});

describe('through the server, as a shop sends the person', () => {
  let root = '';
  let port = 0;
  const get = (p: string) => new Promise<{ status: number; location: string | null; text: string }>((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p, agent: false, headers: { Host: `localhost:${port}`, Accept: 'text/html', Referer: 'https://shop.example/checkout', 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'cross-site' } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, location: (res.headers.location as string) ?? null, text: t }));
    }).on('error', reject);
  });
  const post = (p: string, body: unknown) => new Promise<{ status: number; json: any }>((resolve, reject) => {
    const data = JSON.stringify(body);
    const r = http.request({ host: '127.0.0.1', port, method: 'POST', path: p, agent: false, headers: { Host: `localhost:${port}`, Origin: `http://localhost:${port}`, 'Content-Type': 'application/json', 'Content-Length': String(Buffer.byteLength(data)) } }, res => {
      let t = ''; res.setEncoding('utf8'); res.on('data', c => { t += c; }); res.on('end', () => resolve({ status: res.statusCode ?? 0, json: JSON.parse(t || '{}') }));
    });
    r.on('error', reject); r.write(data); r.end();
  });
  const link = (st: Statement[]) => `/verify?req=${Buffer.from(JSON.stringify(createRequest({ rpId: 'https://shop.example', rpName: 'Maple & Pine', secretKeyHex: shop.secretKeyHex, statements: st, purpose: 'Age check', callback: 'https://shop.example/verified' }))).toString('base64url')}`;
  beforeAll(async () => {
    root = wallet(tmp());
    port = await new Promise<number>(res => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const p = (s.address() as net.AddressInfo).port; s.close(() => res(p)); }); });
    const server = createUiServer({ port, mcpPort: port + 1, root });
    servers.push(server);
    await new Promise<void>(r => server.listen(port, '127.0.0.1', () => r()));
  });
  it('the first two times a card (the second offers "from now on"); then answered for the person, who is taken back with the proof', async () => {
    const one = await get(link([ageAtLeast(21)]));
    const id1 = /#(v_[0-9a-f]{16})$/.exec(one.location ?? '')![1];
    const page1 = await get('/verify');
    expect(page1.text).not.toContain('data-action="allow-always"');
    expect((await post('/api/verify/decide', { id: id1, decision: 'allow' })).json.status).toBe('allowed');
    const two = await get(link([ageAtLeast(21)]));
    const id2 = /#(v_[0-9a-f]{16})$/.exec(two.location ?? '')![1];
    const page2 = await get('/verify');
    expect(page2.text).toContain(`data-action="allow-always" data-id="${id2}"`);
    expect(page2.text).toContain('Allow, and answer this for Maple &amp; Pine from now on');
    const d2 = (await post('/api/verify/decide', { id: id2, decision: 'allow', always: true })).json;
    expect(d2.rule).toMatch(/^r_/);
    const three = await get(link([ageAtLeast(21)]));
    expect(three.location).toMatch(/^\/verify\?answered=v_[0-9a-f]{16}$/);
    const id3 = three.location!.split('=')[1];
    const page3 = await get(three.location!);
    expect(page3.text).toContain('Answered for you');
    expect(page3.text).toContain('Standing answers');
    const proof = (await post('/api/verify/answered', { id: id3 })).json;
    expect(proof.callback).toBe('https://shop.example/verified');
    expect(proof.response.requestHash).toBeDefined();
    // Only a question a standing answer allowed: a card the person answered is not handed out here.
    expect((await post('/api/verify/answered', { id: id2 })).status).toBe(404);
    expect((await post('/api/verify/rule-stop', { id: d2.rule })).status).toBe(200);
    expect((await get(link([ageAtLeast(21)]))).location).toMatch(/^\/verify#v_/);
  });
});
