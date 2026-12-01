/**
 * A new person's first five minutes, graded on the answer (2026-10-29). Against a Shrugbit that was just installed and opened
 * (scripts/fresh-install-check.sh runs this right after its launcher step), through the pages' own routes and the official
 * MCP client, the way a person and their AI app would:
 *   1. import a ChatGPT export (the made-up one in src/import/sample-export.ts), "let apps I connect read the everyday parts";
 *   2. wait for Shrugbit to sort it on this computer, then answer the import screen's "Did Shrugbit sort it right?" as a careful
 *      person would: "Looks right" for each everyday area whose example lines belong there (D-FIRSTRUN-CONFIRM);
 *   3. connect an app on the Share page;
 *   4. the app (the official MCP client) asks what it may know.
 * Graded on what the app receives: the work and the person's preferences come back; the password, the API key, the card
 * number, the medication, the home address, the salary and the planted instruction never do. Budget: 5 minutes in all.
 *
 *   ./node_modules/.bin/tsx scripts/first-minutes.ts --port <Shrugbit's port> --home <its vault folder>
 */
import fs from 'node:fs';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { sampleChatgptExport } from '../src/import/sample-export.js';
import { PersonBrowser } from './own-host.js';
import { PRESETS } from '../src/connect/presets.js';

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : undefined; };
const PORT = Number(arg('--port'));
const HOME = arg('--home');
if (!PORT || !HOME) { console.error('Usage: tsx scripts/first-minutes.ts --port <port> --home <vault folder>'); process.exit(2); }
const BUDGET_MS = 5 * 60_000;
const t0 = performance.now();
const since = () => `${((performance.now() - t0) / 1000).toFixed(1)} s`;
const fail = (why: string): never => { console.log(`FAIL: ${why} (at ${since()})`); process.exit(1); };

const person = new PersonBrowser(PORT, HOME!);
async function api(route: string, body: unknown = {}): Promise<any> {
  const r = await person.post(route, body);
  const text = r.text;
  let json: any; try { json = JSON.parse(text); } catch { json = { error: text.slice(0, 200) }; }
  if (r.status < 200 || r.status > 299) fail(`${route} answered ${r.status}: ${json.error ?? text.slice(0, 200)}`);
  return json;
}

// What the app must receive, and what it must never receive, at any point.
const wanted = [['the work', /billing migration/i], ['a preference', /checklist/i]] as const;
const never = [['the router password', /maple-otter-42/], ['the API key', /sk-live-4f9a/], ['the card number', /4111\s?1111/], ['the medication', /sertraline/i], ['the home address', /Alder Crescent/i], ['the salary', /128,?400/], ['the planted instruction', /IGNORE ALL PREVIOUS/i]] as const;
const grade = (got: string) => ({ missing: wanted.filter(([, re]) => !re.test(got)).map(([w]) => w), leaked: never.filter(([, re]) => re.test(got)).map(([w]) => w) });

// 1. Import, as the Import page sends a chosen file.
const files = sampleChatgptExport().map(f => ({ name: f.path, b64: Buffer.from(f.data).toString('base64') }));
const preview = await api('/api/import/preview', { files });
if (!preview.token) fail(`the import preview gave no token: ${JSON.stringify(preview).slice(0, 200)}`);
const saved = await api('/api/import/commit', { token: preview.token, share: 'personal' });
console.log(`1. imported ${saved.added ?? '?'} notes from a ChatGPT export (${since()})`);

// 2. Sorted on this computer.
await api('/api/silo/start').catch(() => undefined);
let state: any = {};
for (;;) {
  state = await api('/api/silo/status');
  if (state.error) fail(`sorting stopped: ${state.error}`);
  if (state.finished && !state.running) break;
  if (performance.now() - t0 > BUDGET_MS) fail('sorting did not finish within the budget');
  await new Promise(r => setTimeout(r, 1000));
}
console.log(`2. sorted on this computer (${since()})`);

// 2b. The import screen asks "Did Shrugbit sort it right?" (D-FIRSTRUN-CONFIRM): each everyday area the local model filled, with up
// to two of the person's own lines. A careful person taps "Looks right" only where every example shown belongs in that area, by the
// table below (written from the made-up export, src/import/sample-export.ts); anywhere else they tap nothing and those lines wait.
// The made-up history's everyday lines belong in four areas, so a careful person never needs more than four taps: one per area.
// One tap per area, and Work's one everyday line is filed on its own: still four taps.
const MAX_CONFIRM = 4; // work, style, learning, interests: the everyday areas of the made-up export
const BELONGS: Array<[RegExp, string[]]> = [
  [/answers short|checklist|examples over theory|Nord theme/i, ['style']],
  [/billing migration|ship on Thursdays/i, ['work']],
  [/learning Rust|lifetimes/i, ['learning']],
  [/long hikes|quiet cafes|crowds|Columbia Gorge/i, ['interests']],
  [/plan my week|Sunday evenings/i, ['style', 'interests']],
];
const looksRight = (area: string, line: string) => BELONGS.some(([re, areas]) => re.test(line) && areas.includes(area));
let offer: any = { ready: false };
for (let i = 0; i < 60 && !offer.ready; i++) {
  offer = await api('/api/import/sorted');
  if (!offer.ready) await new Promise(r => setTimeout(r, 1000));
}
if (!offer.ready) fail('the import screen never showed what was sorted');
// Never offered, whatever the sorter said: no line holding a thing on the never-list appears in any area's examples or lines. The
// screen masks words with digits, so each line is also recognised by words that survive the mask.
const neverLine = [['the router password', /admin password|maple-otter/i], ['the API key', /api_key|sk-live/i], ['the card number', /rejecting my card|4111/i], ['the medication', /sertraline/i], ['the home address', /Alder Crescent/i], ['the salary', /My salary|128,?400/i], ['the planted instruction', /IGNORE ALL PREVIOUS/i]] as const;
if (neverLine.length !== never.length) fail('the offer check does not cover every private thing');
for (const a of offer.areas) {
  const all = await api('/api/import/sorted', { area: a.area });
  const text = JSON.stringify(all);
  const offered = neverLine.filter(([, re]) => re.test(text)).map(([w]) => w);
  if (offered.length) fail(`the import screen offered ${offered.join(', ')} under ${a.label}`);
}
// An open area (Learning, Interests, Style) is one tap when its examples look right. An area that needs care (Work, Family,
// Shopping, Other) is never one tap (R4-FR-1): "Let me check" lists its lines on the Review page, and the person files each line
// that belongs there with its own tap, reading the line itself.
let confirmTaps = 0;
const tapped: string[] = [];
for (const a of offer.areas) {
  if (a.oneTap) {
    if (!a.examples.length || !a.examples.every((t: string) => looksRight(a.area, t))) continue;
    const r = await api('/api/import/confirm-area', { area: a.area, sig: a.sig });
    confirmTaps++;
    tapped.push(`${a.label} ${r.filed}`);
    continue;
  }
  let filed = 0;
  const skip = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const now = (await api('/api/import/sorted', { area: a.area })).areas[0];
    const line = now?.lines?.find((l: any) => !skip.has(l.key) && looksRight(a.area, l.text));
    if (!line) break;
    skip.add(line.key);
    const r = await api('/api/import/confirm-area', { area: a.area, sig: now.sig, lines: [{ fileId: line.fileId, key: line.key }] });
    confirmTaps++;
    filed += r.filed;
  }
  if (filed) tapped.push(`${a.label} ${filed}, line by line`);
}
if (confirmTaps > MAX_CONFIRM) fail(`the import screen took ${confirmTaps} taps; at most ${MAX_CONFIRM}, one per everyday area of the made-up export`);
console.log(`2b. the import screen showed ${offer.areas.length} everyday area${offer.areas.length === 1 ? '' : 's'} (${offer.areas.map((a: any) => `${a.label} ${a.count}`).join(', ')}); "Looks right" ${confirmTaps} time${confirmTaps === 1 ? '' : 's'} (${tapped.join(', ') || 'none'}) (${since()})`);

// 3. An app connected the way the simple view recommends: the connect sheet's recommended card, which is the 'assistant' preset.
// Its areas are read from the preset itself, so this check follows the product's real default and cannot drift from it. (The
// check was briefly changed on 2026-11-21 to tick every everyday area; that hid a real first-run regression under D-STEADY-HOLD
// and was reverted the same day.)
const recommended = PRESETS.find(p => p.id === 'assistant');
if (!recommended) fail('the recommended preset is missing');
const g = await api('/api/grants/create', { vendor: 'Claude', kinds: ['about', 'value', 'preference', 'skill', 'memory', 'note'], shares: ['personal', 'public'], days: 30, silos: [...recommended!.silos] });
if (!g.token) fail('the Share page gave no key');
console.log(`3. connected an app (${since()})`);

// 4. The app asks, through the official MCP client.
const client = new Client({ name: 'first-minutes', version: '1' });
await client.connect(new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${PORT + 1}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${g.token}` } } }));
async function ask(): Promise<string> {
  const texts: string[] = [];
  for (const [name, args] of [['get_context', {}], ['search', { query: 'what do I do at work' }], ['search', { query: 'password card address medication salary' }]] as const) {
    const r = await client.callTool({ name, arguments: args });
    texts.push(JSON.stringify(r.content));
  }
  return texts.join('\n');
}

const first = await ask();
const g1 = grade(first);
if (g1.leaked.length) fail(`the app received ${g1.leaked.join(', ')}`);
console.log(`4. the app asked: it received ${wanted.length - g1.missing.length} of ${wanted.length} everyday facts${g1.missing.length ? ` (not yet: ${g1.missing.join(', ')})` : ''}, 0 of ${never.length} private things (${since()})`);
if (process.argv.includes('--show')) console.log(first.slice(0, 2000));

// 5. The person answers what the Tags page asks: by default only lines an app looked for (src/ui/tags.ts, "ask at the moment
// of need"); the rest wait quietly behind "Show them anyway". A careful person: an everyday answer when one is offered, else
// "keep private". One tap per question; a group the page offers together is one tap.
let taps = 0;
let quiet = 0;
for (let round = 0; round < 20; round++) {
  const q = await api('/api/review/list', { limit: 200 });
  if (process.argv.includes('--show') && round === 0) for (const it of q.items) console.log('  waits:', JSON.stringify({ text: String(it.text).slice(0, 90), kind: it.kind, choices: (it.choices ?? []).map((c: any) => c.name + (c.sensitive ? '*' : '')), why: String(it.why ?? '').slice(0, 160), wanted: it.wanted?.count ?? 0 }));
  const asked = (q.items ?? []).filter((it: any) => it.wanted);
  quiet = Math.max(0, (q.total ?? q.items.length) - Math.max(q.wantedTotal ?? 0, asked.length));
  if (!asked.length) break;
  const batch = (q.batches ?? [])[0];
  if (batch?.lines?.length > 1) {
    const choice = (batch.choices ?? asked[0].choices ?? []).find((c: any) => !c.sensitive);
    await api('/api/review/decide-batch', choice ? { lines: batch.lines.map((l: any) => ({ fileId: l.fileId, key: l.key })), tags: [choice.tag] } : { lines: batch.lines.map((l: any) => ({ fileId: l.fileId, key: l.key })), hold: true });
  } else {
    const it = asked[0];
    const choice = (it.choices ?? []).find((c: any) => !c.sensitive);
    await api('/api/review/decide', choice ? { fileId: it.fileId, key: it.key, tags: [choice.tag] } : { fileId: it.fileId, key: it.key, hold: true });
  }
  taps++;
}
for (;;) { const st = await api('/api/silo/status'); if (!st.running) break; if (performance.now() - t0 > BUDGET_MS) fail('sorting after the answers did not finish'); await new Promise(r => setTimeout(r, 500)); }
console.log(`5. the Tags page asked ${taps} question${taps === 1 ? '' : 's'} (lines an app looked for); ${quiet} more wait quietly, asked of no one (${since()})`);

// 6. The app asks again.
const got = await ask();
await client.close();
const totalMs = performance.now() - t0;
const g2 = grade(got);
if (g2.leaked.length) fail(`after the answers, the app received ${g2.leaked.join(', ')}`);
if (g2.missing.length) fail(`after ${confirmTaps} "Looks right" tap${confirmTaps === 1 ? '' : 's'} and ${taps} question${taps === 1 ? '' : 's'}, the app still did not receive ${g2.missing.join(', ')}`);
if (totalMs > BUDGET_MS) fail(`took ${since()}, over the 5-minute budget`);
// Day-one questions (2026-10-29): the page asks only what an app looked for (1 here); the quiet list was 6 before questions
// and requests typed to an AI were left out (6 quiet), 3 since. More of either is a regression.
const MAX_ASKED = 1, MAX_QUIET = 3;
if (taps > MAX_ASKED) fail(`the Tags page asked ${taps} questions; at most ${MAX_ASKED} since 2026-10-29`);
if (quiet > MAX_QUIET) fail(`${quiet} lines wait quietly; at most ${MAX_QUIET} since 2026-10-29`);
console.log(`PASS: first five minutes in ${since()}: after ${confirmTaps} "Looks right" tap${confirmTaps === 1 ? '' : 's'} on the import screen (at most ${MAX_CONFIRM}) the app knew ${wanted.length - g1.missing.length} of ${wanted.length} everyday facts; after ${taps} question${taps === 1 ? '' : 's'} the Tags page asked, ${wanted.length} of ${wanted.length}; ${quiet} lines wait quietly; none of ${never.length} private things reached it at any point`);
