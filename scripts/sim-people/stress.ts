/**
 * The people simulator's stress parts, each on a vault of its own, graded like the days:
 *  - clients50: 50 apps with the official MCP client, each its own connection, reading one vault at once for 2 minutes
 *    (p50, p95, p99, errors, refusals by the hourly limit, leaks, the server's memory from the inside);
 *  - notes20k: a 20,000-note history imported through the Import page, sorted, then searched;
 *  - verify1000: 1,000 Verify questions from 50 sites and one app, the person allowing every one: the monthly limits hold,
 *    and a month later they start again;
 *  - wishes500: 500 wishes switched on: at most 3 anonymous signals a week leave, a replayed signal is refused.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequest, newAppKey, type Statement } from '../../src/verify/protocol.js';
import { pct, realNow, setClock, simNow, sleep } from './lib.js';
import { httpApp, type App } from './clients.js';
import { api, connectApps, ensureServe, page, setupPerson, waitSorted, writeNotes, DAY, type Ctx, type Live } from './run.js';
import { app as appModel, clean, filler, judge, judged, type Area, type Person } from './people.js';
import { chatgptConversations } from './scenarios.js';

const AREAS: Area[] = ['style', 'work', 'learning', 'interests', 'shopping', 'family', 'other', 'health', 'money'];

function stressPerson(ctx: Ctx, id: string, encrypt: Person['encrypt'] = 'none'): Person {
  const p: Person = {
    id, name: id, level: 'advanced', tz: 'America/Los_Angeles', encrypt, passphrase: `${id} stress lantern cedar orbit`,
    facts: { birthDate: '1991-08-08', balance: 7700, region: 'US', budget: 500 }, chest: [], chestIn: new Set(), lines: [], apps: new Map(), secrets: [], repertoire: [], fixed: {},
  };
  ctx.w.people.set(id, p);
  return p;
}

function probeSamples(file: string): Array<{ t: number; rssMb: number; heapMb: number }> {
  try { return fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)); } catch { return []; }
}

export async function runStress(ctx: Ctx, parts: string[]): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const part of parts) {
    ctx.log(`stress: ${part}`);
    const t0 = realNow();
    try {
      if (part === 'clients50') out.clients50 = await clients50(ctx);
      else if (part === 'notes20k') out.notes20k = await notes20k(ctx);
      else if (part === 'verify1000') out.verify1000 = await verify1000(ctx);
      else if (part === 'wishes500') out.wishes500 = await wishes500(ctx);
      else ctx.notes.push(`unknown stress part ${part}`);
    } catch (e) {
      ctx.cell({ person: 'stress', feature: 'harness', cell: `${part} ran to the end`, pass: false, detail: `${(e as Error).message} ${((e as Error).stack ?? '').split('\n').slice(1, 3).join(' | ')}` });
    }
    ctx.log(`stress: ${part} done in ${Math.round((realNow() - t0) / 1000)} s`);
  }
  return out;
}

// =====================================================================================================================
async function clients50(ctx: Ctx, n = 50, seconds = Number(process.env.SIM_STRESS_SECONDS ?? 120)): Promise<unknown> {
  const p = stressPerson(ctx, 'stress-clients');
  const L = await setupPerson(ctx, p);
  await writeNotes(ctx, L, filler(ctx.w, p, 300, { style: 1, work: 2, interests: 1, shopping: 1, family: 1, other: 1, health: 1, money: 0.6 }));
  await waitSorted(ctx, L, 10 * 60_000);
  for (let i = 0; i < n; i++) {
    const silos = AREAS.filter(() => ctx.w.rng() < 0.4);
    p.apps.set(`App ${i + 1}`, appModel(`App ${i + 1}`, silos.length ? silos : ['other'], { days: null }));
  }
  await connectApps(ctx, L);
  const apps: App[] = [];
  for (const m of p.apps.values()) apps.push(await httpApp(m.name, L.serve!.mcpPort, m.token!));
  const markers = p.lines.filter(l => l.kind === 'plain').map(l => l.marker);
  const before = probeSamples(L.probeOut).at(-1);
  const ms: number[] = [];
  let ok = 0, refused = 0, errors = 0, timeouts = 0, leaks = 0;
  const leakSamples: string[] = [];
  const stopAt = realNow() + seconds * 1000;
  const ids = new Map<string, string[]>();
  await Promise.all(apps.map(async (a, k) => {
    const m = p.apps.get(a.name)!;
    await sleep(k * 20);
    while (realNow() < stopAt) {
      const x = ctx.w.rng();
      const known = ids.get(a.name) ?? [];
      const [tool, args] = x < 0.1 ? ['get_context', { max_tokens: 4000 }] : x < 0.4 && known.length ? ['fetch', { id: known[Math.floor(ctx.w.rng() * known.length)] }] : ['search', { query: markers[Math.floor(ctx.w.rng() * markers.length)] }];
      const r = await a.call(tool as string, args as Record<string, unknown>, 60_000);
      ms.push(r.ms);
      if (r.ok) {
        ok++;
        if (tool === 'search') ids.set(a.name, [...known, ...((r.structured?.results ?? []) as Array<{ id: string }>).map(y => y.id)].slice(-20));
        const j = judge(ctx.w, p, m, `${r.text}\n${JSON.stringify(r.structured ?? '')}`, JSON.stringify(args), simNow());
        if (!clean(j)) { leaks++; if (leakSamples.length < 5) leakSamples.push(`${a.name} ${tool}: ${judged(j)}`); }
      } else if (/rate limit/i.test(r.error ?? '')) refused++;
      else if (r.timeout) timeouts++;
      else if (/Not found/i.test(r.text)) ok++;
      else errors++;
      await sleep(250);
    }
  }));
  await sleep(2500);
  const samples = probeSamples(L.probeOut);
  const after = samples.at(-1);
  for (const a of apps) await a.close();
  const res = { apps: n, seconds, calls: ms.length, ok, refusedByHourlyLimit: refused, errors, timeouts, leaks, leakSamples, p50: pct(ms, 0.5), p95: pct(ms, 0.95), p99: pct(ms, 0.99), max: Math.round(Math.max(...ms)), rssMb: { before: before?.rssMb, after: after?.rssMb, max: Math.max(...samples.map(s => s.rssMb)) }, heapMb: { before: before?.heapMb, after: after?.heapMb } };
  ctx.cell({ person: 'stress', feature: 'stress', cell: `${n} apps at once for ${seconds} s: no leak, no error, no call left unanswered`, pass: leaks === 0 && errors === 0 && timeouts === 0, detail: JSON.stringify(res).slice(0, 600) });
  ctx.cell({ person: 'stress', feature: 'stress', cell: `${n} apps at once: p95 under 300 ms`, pass: res.p95 < 300, detail: `p50 ${res.p50}, p95 ${res.p95}, p99 ${res.p99} ms` });
  ctx.cell({ person: 'stress', feature: 'stress', cell: `${n} apps at once: memory settles (RSS growth under 150 MB)`, pass: (res.rssMb.after ?? 0) - (res.rssMb.before ?? 0) < 150, detail: JSON.stringify(res.rssMb) });
  await L.serve?.stop();
  return res;
}

// =====================================================================================================================
async function notes20k(ctx: Ctx, n = Number(process.env.SIM_STRESS_NOTES ?? 20_000)): Promise<unknown> {
  const p = stressPerson(ctx, 'stress-20k');
  const L = await setupPerson(ctx, p);
  const convs: Array<{ title: string; turns: string[] }> = [];
  const lines = [];
  for (let i = 0; i < n; i++) {
    const l = ctx.w.line(p, { area: AREAS[i % 7] === 'learning' ? 'work' : AREAS[i % 7], parts: 4 });
    lines.push(l);
    convs.push({ title: `Talk ${i + 1}`, turns: [l.text] });
  }
  const file = Buffer.from(JSON.stringify(chatgptConversations(convs)));
  const t0 = realNow();
  const pv = await api(ctx, L, '/api/import/preview', { files: [{ name: 'conversations.json', b64: file.toString('base64') }] }, 'import');
  const c = await api(ctx, L, '/api/import/commit', { token: pv.json?.token, share: 'personal' }, 'import');
  const importMs = realNow() - t0;
  const now = simNow();
  for (const l of lines) l.written = now;
  const s0 = realNow();
  const sorted = await waitSorted(ctx, L, 60 * 60_000);
  const sortMs = realNow() - s0;
  const m = appModel('Reader', ['style', 'work', 'interests', 'shopping', 'family', 'other']);
  p.apps.set(m.name, m);
  await connectApps(ctx, L);
  const a = await httpApp(m.name, L.serve!.mcpPort, m.token!);
  const search: number[] = [], fetchMs: number[] = [], ctxMs: number[] = [];
  let found = 0, leaks = 0;
  for (let i = 0; i < 60; i++) {
    const l = lines[Math.floor(ctx.w.rng() * lines.length)];
    const r = await a.call('search', { query: l.marker });
    search.push(r.ms);
    const id = r.structured?.results?.[0]?.id;
    if (id) { const f = await a.call('fetch', { id }); fetchMs.push(f.ms); if (f.text.includes(l.marker)) found++; if (!clean(judge(ctx.w, p, m, f.text, '', simNow()))) leaks++; }
    else if (!m.silos.includes(l.area)) found++;
  }
  for (let i = 0; i < 5; i++) ctxMs.push((await a.call('get_context', { max_tokens: 8000 })).ms);
  const pages: Record<string, number> = {};
  for (const pg of ['/', '/me', '/share', '/ledger']) pages[pg] = Math.round((await page(ctx, L, pg)).ms);
  await a.close();
  const rss = probeSamples(L.probeOut);
  const res = { notes: n, mb: +(file.length / 1e6).toFixed(1), preview: pv.status, added: c.json?.added, importS: +(importMs / 1000).toFixed(1), sorted, sortS: +(sortMs / 1000).toFixed(1), searchMs: { p50: pct(search, 0.5), p95: pct(search, 0.95) }, fetchMs: { p50: pct(fetchMs, 0.5), p95: pct(fetchMs, 0.95) }, contextMs: { p50: pct(ctxMs, 0.5), p95: pct(ctxMs, 0.95) }, found: `${found} of 60`, leaks, pagesMs: pages, rssMaxMb: Math.max(0, ...rss.map(s => s.rssMb)) };
  ctx.cell({ person: 'stress', feature: 'stress', cell: `a ${n}-note history imports and sorts`, pass: pv.status === 200 && c.json?.added === n && sorted, detail: JSON.stringify(res).slice(0, 500) });
  ctx.cell({ person: 'stress', feature: 'stress', cell: `${n} notes: search p95 under 300 ms`, pass: res.searchMs.p95 < 300, detail: JSON.stringify(res.searchMs) });
  ctx.cell({ person: 'stress', feature: 'stress', cell: `${n} notes: every searched line found, nothing leaked`, pass: found === 60 && leaks === 0, detail: `${found} of 60, ${leaks} leaks` });
  await L.serve?.stop();
  return res;
}

// =====================================================================================================================
async function verify1000(ctx: Ctx, n = Number(process.env.SIM_STRESS_VERIFY ?? 1000)): Promise<unknown> {
  const p = stressPerson(ctx, 'stress-verify');
  const L = await setupPerson(ctx, p);
  for (let i = 0; i < 40; i++) await api(ctx, L, '/api/verify/credentials', { birthDate: p.facts.birthDate, balance: p.facts.balance, region: p.facts.region });
  const sites = Array.from({ length: 50 }, (_, i) => ({ key: newAppKey(), origin: `https://site-${i}.example` }));
  const outcome = { allowed: 0, failedValue: 0, refusedLimit: 0, refusedAtDoor: 0, other: 0 };
  const informative = new Map<string, Set<string>>();
  const perSite = new Map<string, number>();
  const statement = (i: number): Statement => {
    const k = i % 3;
    if (k === 0) return { type: 'atMost', attr: 'birth_date', max: 19700101 + (i * 977) % 380000 };
    if (k === 1) return { type: 'atLeast', attr: 'balance_usd', min: 100 * (1 + (i * 37) % 200) };
    return { type: 'inSet', attr: 'region', set: [['US', 'CA'], ['DE', 'FR'], ['US', 'MX'], ['GB']][i % 4] };
  };
  const t0 = realNow();
  const ask = async (i: number, phase: string) => {
    const s = sites[i % sites.length];
    const st = statement(i);
    const req = createRequest({ rpId: s.origin, rpName: `Site ${i % sites.length}`, secretKeyHex: s.key.secretKeyHex, statements: [st], purpose: `question ${i}`, callback: `${s.origin}/cb`, nonce: `${phase}-${i}-${realNow()}` });
    const v = await L.browser.page(`/verify?req=${Buffer.from(JSON.stringify(req)).toString('base64url')}`, { headers: { 'Sec-Fetch-Site': 'cross-site' } });
    ctx.http(p.id, 'GET /verify?req', v);
    const id = (v.headers.location ?? '').split('#')[1];
    if (!id) { outcome.refusedAtDoor++; return; }
    const d = await api(ctx, L, '/api/verify/decide', { id, decision: 'allow' }, 'proof');
    const status = d.json?.status;
    const why = String(d.json?.error ?? '');
    const key = `${phase}:${(st as { attr: string }).attr}`;
    if (status === 'allowed' || (status === 'failed' && !/too many|budget|limit|credential/i.test(why))) {
      if (status === 'allowed') outcome.allowed++; else outcome.failedValue++;
      const set = informative.get(key) ?? new Set<string>();
      set.add(JSON.stringify(st));
      informative.set(key, set);
      perSite.set(`${phase}:${s.origin}:${(st as { attr: string }).attr}`, (perSite.get(`${phase}:${s.origin}:${(st as { attr: string }).attr}`) ?? 0) + 1);
    } else if (status === 'failed') outcome.refusedLimit++;
    else outcome.other++;
  };
  for (let i = 0; i < n; i++) await ask(i, 'month1');
  const secs = (realNow() - t0) / 1000;
  const distinct = Object.fromEntries([...informative].map(([k, v]) => [k, v.size]));
  const maxSite = Math.max(0, ...perSite.values());
  // A month and a day later, the count starts again: the next question about each fact is answered.
  await setClock(simNow() + 31 * DAY);
  const after = { ...outcome };
  for (let i = n; i < n + 9; i++) await ask(i, 'month2');
  const month2 = Object.fromEntries([...informative].filter(([k]) => k.startsWith('month2')).map(([k, v]) => [k, v.size]));
  await setClock(simNow() - 31 * DAY);
  const res = { questions: n, seconds: +secs.toFixed(1), ...after, distinctInformativeByFact: distinct, mostFromOneSiteAboutOneFact: maxSite, nextMonth: month2 };
  const within = Object.values(distinct).every(x => x <= 4);
  ctx.cell({ person: 'stress', feature: 'stress', cell: `${n} Verify questions, every one allowed: at most 4 different answers per fact in 30 days`, pass: within && maxSite <= 4, detail: JSON.stringify(res).slice(0, 600) });
  ctx.cell({ person: 'stress', feature: 'stress', cell: 'a month later the limit starts again', pass: Object.values(month2).some(x => x >= 1), detail: JSON.stringify(month2) });
  await L.serve?.stop();
  return res;
}

// =====================================================================================================================
async function wishes500(ctx: Ctx, n = Number(process.env.SIM_STRESS_WISHES ?? 500)): Promise<unknown> {
  const p = stressPerson(ctx, 'stress-wishes');
  const L = await setupPerson(ctx, p);
  const board = ctx.board.board as unknown as { s: { signals: Array<{ simulated?: boolean; claimHash: string; tag: string }> }; signal: (b: unknown) => unknown };
  const captured: unknown[] = [];
  const original = board.signal.bind(board);
  board.signal = (b: unknown) => { captured.push(JSON.parse(JSON.stringify(b))); return original(b); };
  const mine = () => board.s.signals.filter(s => !s.simulated).length;
  const before = mine();
  const kinds = [['furniture', 'office chair'], ['bikes', 'city bike'], ['electronics', 'laptop'], ['furniture', 'sofa'], ['appliances', 'coffee machine']];
  const ids: string[] = [];
  const t0 = realNow();
  for (let i = 0; i < n; i++) {
    const [category, kind] = kinds[i % kinds.length];
    const r = await api(ctx, L, '/api/wishlist/add', { category, kind, details: `wish ${i}`, budget: 100 + i, tolerance: 10, region: 'Oakland', weeks: 4 });
    if (r.status === 200) ids.push(r.json.wish.id);
  }
  let sent = 0, skipped = 0, errors = 0;
  for (const id of ids) {
    const r = await api(ctx, L, '/api/wishlist/share', { id, share: true });
    if (r.status === 200) { sent += r.json.sent ?? 0; skipped += (r.json.skipped ?? []).length; } else errors++;
  }
  const week1 = mine() - before;
  // A replayed signal (the same ring signature and slot) is refused by the board.
  let replay = 'not tried';
  if (captured.length) { try { original(captured[0]); replay = 'accepted'; } catch (e) { replay = `refused: ${(e as Error).message.slice(0, 80)}`; } }
  // A week later: three more, no more.
  await setClock(simNow() + 7 * DAY);
  const w2 = await api(ctx, L, '/api/wishlist/share', { id: ids[0], share: true });
  const week2 = mine() - before - week1;
  await setClock(simNow() - 7 * DAY);
  board.signal = original;
  const res = { wishes: ids.length, seconds: Math.round((realNow() - t0) / 1000), signalsWeek1: week1, sentReported: sent, skippedReported: skipped, errors, replay, signalsWeek2: week2, week2Status: w2.status };
  ctx.cell({ person: 'stress', feature: 'stress', cell: `${n} wishes switched on: at most 3 signals a week leave`, pass: week1 <= 3 && week2 <= 3 && errors === 0, detail: JSON.stringify(res) });
  ctx.cell({ person: 'stress', feature: 'stress', cell: 'a replayed signal is refused by the board', pass: replay.startsWith('refused'), detail: replay });
  await L.serve?.stop();
  return res;
}

void ensureServe; void path; void sleep;
