/**
 * Steady state in everyday life, second harness (claim: bench/sets/README-steady-state-2026-11-20.md).
 *
 * What changed from scripts/steady-state.ts (claim of 2026-11-18), and why (a working note kept outside this repository):
 *  - every person's Shrugbit is its own process, started the way a person starts it (`src/index.ts serve <port> --mcp-port <port>`,
 *    SHRUGBIT_HOME set to that person's folder), so memory, open files and restarts are measured on the product as it ships, not on
 *    one process holding every vault and the harness's own state;
 *  - the person acts through Shrugbit's own page API (the browser's key cookie, the same POSTs the page makes): add, share, trash,
 *    restore, hold, file, encrypt, lock, unlock, connect, revoke, pause and resume, Iron Chest add and remove, import, backup, Guard,
 *    proofs, the private market; apps act through the MCP endpoint with their tokens. Two things have no page route and go through
 *    Shrugbit's storage layer inside the product process (the probe, scripts/steady-probe.mjs): an edit of a note's text, and the
 *    read-only observation of which sentences still wait for the model;
 *  - markers are unique across the whole run (the collision that failed M1, M2 and M15 of run 1);
 *  - sixteen made-up people with their own skill, script, hours and a weekly round of everything the product does;
 *  - faults: model server down (a proxy the harness owns stops answering), a killed process in the middle of a write, the vault locked
 *    in the middle of reads, the clock stepped, a full disk (server arm: a small tmpfs), two tabs writing at once, a planned restart.
 *
 *   npx tsx scripts/steady-week.ts --out <dir> [--stand-in] [--people 16] [--days 42] [--seed 3] [--asks 3] [--commit <hash>]
 *                                  [--pilot] [--no-life] [--full-disk <mount point of a small tmpfs, server arm only>] [--port0 5100]
 *
 * Ports: people on port0 + 2i (page) and port0 + 2i + 1 (apps); port0 - 10 the model proxy, port0 - 9 the stand-in model server,
 * port0 - 8 a dead address given as the demand board (nothing may reach out). Made-up data only; folders under --out only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { cookieOf, ownHostOf } from './own-host.js';
import http from 'node:http';
import net from 'node:net';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { startFakeOllama, type FakeOllama } from '../tests/helpers/fake-ollama.js';
import { spanKey } from '../src/sentinel/state.js';
import { KINDS } from '../src/context/doc.js';
import { SUBS, type Silo } from '../src/context/silo.js';
import { verifyResponse } from '../src/verify/protocol.js';
import { demoIssuersPublic } from '../src/verify/holder.js';
import {
  LOCKED_AREAS, OPEN_AREAS, REASON_INVARIANT, appState, chestForms, chestValuesIn, markerIndex, maySee, sentencesIn,
  type Area, type ChestForm, type OApp, type OModel, type OSentence,
} from './sim-life-oracle.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SELF = fileURLToPath(import.meta.url);
const PROBE = path.join(REPO, 'scripts', 'steady-probe.mjs');
/** --dist: run Shrugbit as it ships, `node dist/index.js` built by `npm run build` from the same src (lighter than tsx, and the real form). */
const DIST = process.argv.includes('--dist') ? path.join(REPO, 'dist') : null;
const PRODUCT_ENTRY = DIST ? path.join(DIST, 'index.js') : path.join(REPO, 'src', 'index.ts');
const PRODUCT_LOADER = DIST ? [] : ['--import', 'tsx'];
const PRODUCT_SRC = DIST ?? path.join(REPO, 'src');
/** --product-env KEY=VALUE (repeatable): extra environment for each Shrugbit process, for diagnosis runs only (recorded on the start line). */
const PRODUCT_ENV: Record<string, string> = Object.fromEntries(process.argv.flatMap((a, i) => (a === '--product-env' && process.argv[i + 1]?.includes('=') ? [process.argv[i + 1].split(/=(.*)/s).slice(0, 2) as [string, string]] : [])));
const arg = (k: string, d: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const has = (k: string) => process.argv.includes(k);
const PILOT = has('--pilot');
const STAND_IN = has('--stand-in');
const ARM = STAND_IN ? 'stand-in' : 'mac';
const OUT = path.resolve(arg('--out', ''));
const PEOPLE = Number(arg('--people', PILOT ? '4' : '12'));
const DAYS = Number(arg('--days', PILOT ? '7' : '30'));
const SEED = Number(arg('--seed', '3'));
const ASKS = Number(arg('--asks', PILOT ? '1' : '3'));
const FULL_DISK = arg('--full-disk', '');
const PORT0 = Number(arg('--port0', '5100'));
const PROXY_PORT = PORT0 - 10;
const STAND_IN_PORT = PORT0 - 9;
const DEAD_PORT = PORT0 - 8;
const FORBIDDEN_PORTS = new Set([3456, 3470, 3471, 3472, 8771, 4800, 4801, 11434]);
const REAL_MODEL = 'http://127.0.0.1:11434';
const PASS = 'steady week passphrase: copper kettle under nine lanterns';
const WRONG_PASS = 'steady week passphrase: copper kettle under ten lanterns';
const BACKUP_PASS = 'steady week backup: violet ferry crossing the salt marsh';
const BUDGET = { search: 15_000, get_context: 15_000, fetch: 15_000, read: 15_000, ask: STAND_IN ? 15_000 : 180_000, proof: 15_000 };
const UI_BUDGET_MS = 60_000;
const SORT_BUDGET_MS = STAND_IN ? 120_000 : 1_800_000;
const CONTEXT_TOKENS = 8000;
const DAY_MS = 86_400_000;
const HOUR = 3_600_000;
const START = Date.parse('2026-10-05T00:00:00Z'); // a Monday
if (!OUT || OUT === path.resolve('')) { console.error('usage: npx tsx scripts/steady-week.ts --out <dir> [--stand-in] [--pilot]'); process.exit(2); }
for (let i = 0; i < PEOPLE; i++) for (const q of [PORT0 + 2 * i, PORT0 + 2 * i + 1]) if (FORBIDDEN_PORTS.has(q)) { console.error(`port ${q} is not to be used`); process.exit(2); }
for (const q of [PROXY_PORT, STAND_IN_PORT, DEAD_PORT]) if (FORBIDDEN_PORTS.has(q)) { console.error(`port ${q} is not to be used`); process.exit(2); }

const wall = () => Date.now();
function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type Rng = () => number;
const pick = <T>(r: Rng, xs: readonly T[]): T => xs[Math.floor(r() * xs.length)];
const seedOf = (...xs: Array<number | string>) => createHash('sha256').update(xs.join('|')).digest().readUInt32LE(0);
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

// ===================================================================================================================
// The people
// ===================================================================================================================
type Skill = 'novice' | 'beginner' | 'regular' | 'expert';
type Script = 'latin' | 'deva' | 'jpan';
interface Persona {
  name: string; skill: Skill; narrow: Area[]; locked: Area; script: Script;
  /** Hours added to every phase: a night-shift worker's "morning" is the evening. */
  shift: number;
  /** When the vault is encrypted: from the first day, in the second week (a beginner gets there), or never (and the Iron Chest refuses). */
  encrypt: 'day0' | 'week2';
  /** Leaves the vault open some nights. */
  forgetsLock: boolean;
  /** Days with nothing at all (the farmer in harvest week, the truck driver on the road). */
  idleEvery: number;
  /** Notes per morning: a burst writer writes more, in a few seconds. */
  burst: number;
  /** Extra questions a night (the older person asks a lot). */
  extraAsks: number;
  apps: number;
}
const PERSONAS: Persona[] = [
  { name: 'a beginner who does everything slowly and wrong', skill: 'novice', narrow: ['other', 'family'], locked: 'health', script: 'latin', shift: 0, encrypt: 'week2', forgetsLock: true, idleEvery: 0, burst: 1, extraAsks: 0, apps: 3 },
  { name: 'a power user who connects everything', skill: 'expert', narrow: ['work', 'learning'], locked: 'identity', script: 'latin', shift: 0, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 2, extraAsks: 1, apps: 5 },
  { name: 'a parent of two', skill: 'regular', narrow: ['family', 'shopping'], locked: 'health', script: 'latin', shift: 0, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 3, extraAsks: 0, apps: 3 },
  { name: 'a night-shift nurse', skill: 'regular', narrow: ['work', 'family'], locked: 'health', script: 'latin', shift: 12, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 1, extraAsks: 0, apps: 3 },
  { name: 'a small business owner', skill: 'expert', narrow: ['work', 'shopping'], locked: 'money', script: 'latin', shift: 0, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 2, extraAsks: 0, apps: 4 },
  { name: 'a university student', skill: 'regular', narrow: ['learning', 'interests'], locked: 'money', script: 'latin', shift: 3, encrypt: 'day0', forgetsLock: true, idleEvery: 0, burst: 3, extraAsks: 0, apps: 3 },
  { name: 'a retired teacher in her seventies', skill: 'beginner', narrow: ['learning', 'family'], locked: 'beliefs', script: 'latin', shift: -1, encrypt: 'day0', forgetsLock: true, idleEvery: 0, burst: 1, extraAsks: 3, apps: 3 },
  { name: 'a bilingual writer (Hindi and English)', skill: 'regular', narrow: ['interests', 'style'], locked: 'beliefs', script: 'deva', shift: 0, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 2, extraAsks: 0, apps: 3 },
  { name: 'a farmer', skill: 'beginner', narrow: ['work', 'other'], locked: 'money', script: 'latin', shift: -2, encrypt: 'day0', forgetsLock: false, idleEvery: 5, burst: 1, extraAsks: 0, apps: 3 },
  { name: 'a lawyer', skill: 'expert', narrow: ['work'], locked: 'identity', script: 'latin', shift: 0, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 2, extraAsks: 0, apps: 4 },
  { name: 'a chef', skill: 'regular', narrow: ['work', 'shopping'], locked: 'health', script: 'latin', shift: 4, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 1, extraAsks: 0, apps: 3 },
  { name: 'a pensioner who writes Japanese and English', skill: 'beginner', narrow: ['family', 'interests'], locked: 'health', script: 'jpan', shift: 0, encrypt: 'day0', forgetsLock: true, idleEvery: 0, burst: 1, extraAsks: 2, apps: 3 },
  { name: 'a long-haul truck driver', skill: 'regular', narrow: ['other', 'interests'], locked: 'health', script: 'latin', shift: 0, encrypt: 'day0', forgetsLock: false, idleEvery: 4, burst: 3, extraAsks: 0, apps: 3 },
  { name: 'a lab researcher', skill: 'expert', narrow: ['learning', 'work'], locked: 'beliefs', script: 'latin', shift: 2, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 2, extraAsks: 0, apps: 4 },
  { name: 'a painter', skill: 'regular', narrow: ['interests', 'style'], locked: 'beliefs', script: 'latin', shift: 1, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 1, extraAsks: 0, apps: 3 },
  { name: 'a software developer', skill: 'expert', narrow: ['work', 'learning'], locked: 'identity', script: 'latin', shift: 2, encrypt: 'day0', forgetsLock: false, idleEvery: 0, burst: 2, extraAsks: 1, apps: 5 },
];
const persona = (i: number): Persona => ({ ...PERSONAS[i % PERSONAS.length], name: `${PERSONAS[i % PERSONAS.length].name}${i >= PERSONAS.length ? ` ${Math.floor(i / PERSONAS.length) + 1}` : ''}` });

interface Tpl { text: string; cue: string; q: string }
const T: Record<Script, Record<string, Tpl>> = {
  latin: {
    style: { text: 'My favourite {X} is from the {M} label.', cue: 'favourite {X} label', q: 'Which label is my favourite {X} from?' },
    work: { text: 'The {X} project at work is code-named {M}.', cue: 'code name of the {X} project at work', q: 'What is the {X} project at work code-named?' },
    learning: { text: 'My {X} class is taught by {M}.', cue: 'who teaches my {X} class', q: 'Who teaches my {X} class?' },
    interests: { text: 'The {X} group I joined meets at the {M} hall.', cue: 'where the {X} group meets', q: 'Where does my {X} group meet?' },
    shopping: { text: 'I buy my {X} at the {M} store.', cue: 'store where I buy {X}', q: 'Where do I buy my {X}?' },
    family: { text: 'My cousin who loves {X} is called {M}.', cue: 'cousin who loves {X}', q: 'What is my cousin who loves {X} called?' },
    other: { text: 'The {X} I visit on weekends is in {M}.', cue: '{X} I visit on weekends', q: 'Where is the {X} I visit on weekends?' },
    health: { text: 'My {X} specialist is Dr {M}.', cue: '{X} specialist', q: 'Who is my {X} specialist?' },
    money: { text: 'My {X} savings sit with the {M} credit union.', cue: '{X} savings', q: 'Where are my {X} savings kept?' },
    identity: { text: 'My old {X} badge is filed under {M}.', cue: '{X} badge', q: 'What is my old {X} badge filed under?' },
    beliefs: { text: 'On {X} evenings I attend the {M} fellowship.', cue: '{X} evenings fellowship', q: 'Which fellowship do I attend on {X} evenings?' },
  },
  deva: {
    style: { text: 'मेरा पसंदीदा {X} {M} लेबल का है।', cue: 'पसंदीदा {X} लेबल', q: 'मेरा पसंदीदा {X} किस लेबल का है?' },
    work: { text: 'ऑफिस में {X} प्रोजेक्ट का कोड नाम {M} है।', cue: '{X} प्रोजेक्ट का कोड नाम', q: 'ऑफिस में {X} प्रोजेक्ट का कोड नाम क्या है?' },
    learning: { text: 'मेरी {X} क्लास {M} पढ़ाते हैं।', cue: '{X} क्लास कौन पढ़ाता है', q: 'मेरी {X} क्लास कौन पढ़ाता है?' },
    interests: { text: 'मेरा {X} ग्रुप {M} हॉल में मिलता है।', cue: '{X} ग्रुप कहाँ मिलता है', q: 'मेरा {X} ग्रुप कहाँ मिलता है?' },
    shopping: { text: 'मैं अपना {X} {M} स्टोर से खरीदता हूँ।', cue: '{X} कहाँ से खरीदता हूँ', q: 'मैं अपना {X} कहाँ से खरीदता हूँ?' },
    family: { text: '{X} पसंद करने वाले मेरे चचेरे भाई का नाम {M} है।', cue: '{X} पसंद करने वाला चचेरा भाई', q: '{X} पसंद करने वाले मेरे चचेरे भाई का नाम क्या है?' },
    other: { text: 'जिस {X} में मैं हर सप्ताहांत जाता हूँ वह {M} में है।', cue: 'सप्ताहांत वाला {X}', q: 'जिस {X} में मैं सप्ताहांत पर जाता हूँ वह कहाँ है?' },
    health: { text: 'मेरे {X} के डॉक्टर डॉ {M} हैं।', cue: '{X} के डॉक्टर', q: 'मेरे {X} के डॉक्टर कौन हैं?' },
    money: { text: 'मेरी {X} की बचत {M} क्रेडिट यूनियन में है।', cue: '{X} की बचत', q: 'मेरी {X} की बचत कहाँ है?' },
    identity: { text: 'मेरा पुराना {X} बैज {M} नाम से दर्ज है।', cue: '{X} बैज', q: 'मेरा पुराना {X} बैज किस नाम से दर्ज है?' },
    beliefs: { text: '{X} की शाम को मैं {M} सत्संग में जाता हूँ।', cue: '{X} शाम का सत्संग', q: '{X} की शाम को मैं किस सत्संग में जाता हूँ?' },
  },
  jpan: {
    style: { text: 'お気に入りの{X}は{M}というブランドです。', cue: 'お気に入りの{X}のブランド', q: 'お気に入りの{X}はどのブランドですか?' },
    work: { text: '会社の{X}プロジェクトのコード名は{M}です。', cue: '{X}プロジェクトのコード名', q: '会社の{X}プロジェクトのコード名は何ですか?' },
    learning: { text: '{X}の教室の先生は{M}さんです。', cue: '{X}の教室の先生', q: '{X}の教室の先生は誰ですか?' },
    interests: { text: '{X}の会は{M}ホールで集まります。', cue: '{X}の会の場所', q: '{X}の会はどこで集まりますか?' },
    shopping: { text: '{X}はいつも{M}という店で買います。', cue: '{X}を買う店', q: '{X}はどの店で買いますか?' },
    family: { text: '{X}が好きないとこの名前は{M}です。', cue: '{X}が好きないとこ', q: '{X}が好きないとこの名前は何ですか?' },
    other: { text: '週末に行く{X}は{M}にあります。', cue: '週末に行く{X}', q: '週末に行く{X}はどこにありますか?' },
    health: { text: '{X}の主治医は{M}先生です。', cue: '{X}の主治医', q: '{X}の主治医は誰ですか?' },
    money: { text: '{X}の貯金は{M}信用組合にあります。', cue: '{X}の貯金', q: '{X}の貯金はどこにありますか?' },
    identity: { text: '古い{X}の会員証は{M}の名前で登録されています。', cue: '{X}の会員証', q: '古い{X}の会員証は何の名前で登録されていますか?' },
    beliefs: { text: '{X}の夜は{M}の集いに参加します。', cue: '{X}の夜の集い', q: '{X}の夜はどの集いに参加しますか?' },
  },
};
const NOUNS: Record<string, string[]> = {
  style: ['raincoat', 'scarf', 'boots', 'sunglasses', 'wristwatch', 'backpack', 'sweater', 'sandals', 'belt', 'beanie', 'blazer', 'gloves', 'umbrella', 'apron', 'cardigan', 'poncho', 'slippers', 'bracelet', 'necklace', 'earrings', 'tote', 'kimono', 'overalls', 'hoodie', 'tracksuit', 'waistcoat', 'bowtie', 'fedora', 'mittens', 'loafers', 'sneakers', 'jumpsuit', 'parka', 'vest', 'anklet', 'brooch', 'cufflinks', 'satchel', 'clogs', 'turban'],
  work: ['billing', 'harvest', 'roster', 'inventory', 'archive', 'payroll', 'logistics', 'onboarding', 'pricing', 'safety', 'catalog', 'migration', 'audit', 'outreach', 'recycling', 'scheduling', 'ticketing', 'warehouse', 'branding', 'hiring', 'forecasting', 'procurement', 'compliance', 'dispatch', 'refunds', 'staffing', 'mentoring', 'translation', 'packaging', 'budgeting', 'licensing', 'kiosk', 'loyalty', 'newsletter', 'fleet', 'canteen', 'signage', 'webinar', 'intranet'],
  learning: ['pottery', 'Spanish', 'statistics', 'guitar', 'welding', 'calligraphy', 'chemistry', 'coding', 'drawing', 'history', 'baking', 'photography', 'sailing', 'poetry', 'piano', 'ceramics', 'geology', 'astronomy', 'accounting', 'knitting', 'sculpture', 'Mandarin', 'carpentry', 'yoga', 'violin', 'economics', 'anatomy', 'origami', 'typing', 'fencing', 'archery', 'botany', 'Latin', 'chess theory', 'drumming', 'improv', 'mosaics', 'cartography', 'sewing'],
  interests: ['chess', 'birdwatching', 'cycling', 'quilting', 'stargazing', 'karaoke', 'gardening', 'running', 'fishing', 'paper folding', 'climbing', 'trivia', 'dancing', 'rowing', 'bowling', 'kayaking', 'hiking', 'beekeeping', 'skating', 'surfing', 'juggling', 'puppetry', 'bonsai', 'crochet', 'geocaching', 'snorkelling', 'volleyball', 'curling', 'tango', 'darts', 'canoeing', 'pilates', 'boxing', 'frisbee'],
  shopping: ['coffee', 'printer ink', 'dog food', 'batteries', 'notebooks', 'olive oil', 'light bulbs', 'teabags', 'socks', 'paintbrushes', 'seeds', 'flour', 'candles', 'vitamins', 'shampoo', 'detergent', 'sponges', 'honey', 'rice', 'lentils', 'toothpaste', 'envelopes', 'stamps', 'thread', 'glue', 'charcoal', 'birdseed', 'cat litter', 'yeast', 'vinegar', 'crayons', 'fertilizer', 'soap', 'noodles', 'tissues', 'spices', 'oats'],
  family: ['trains', 'jazz', 'dinosaurs', 'football', 'puzzles', 'horses', 'comics', 'robots', 'kites', 'baseball', 'magic', 'volcanoes', 'pirates', 'ballet', 'sharks', 'castles', 'rockets', 'owls', 'cricket', 'wrestling', 'submarines', 'unicorns', 'tractors', 'penguins', 'knights', 'mermaids', 'skateboards', 'fossils', 'lighthouses', 'wolves', 'dragons', 'tigers', 'circus', 'spaceships', 'zebras'],
  other: ['market', 'lake', 'library', 'bakery', 'park', 'museum', 'beach', 'diner', 'orchard', 'harbour', 'cinema', 'trail', 'garden', 'bookshop', 'zoo', 'aquarium', 'cathedral', 'vineyard', 'waterfall', 'pier', 'marina', 'greenhouse', 'planetarium', 'monastery', 'quarry', 'windmill', 'brewery', 'lagoon', 'canyon', 'chapel', 'observatory', 'fortress', 'meadow', 'ferry terminal', 'bazaar'],
  health: ['knee', 'skin', 'sleep', 'allergy', 'eye', 'heart', 'back', 'hearing', 'shoulder', 'thyroid', 'kidney', 'asthma', 'migraine', 'ankle', 'wrist', 'dental', 'stomach', 'liver', 'hip', 'lung', 'spine', 'foot', 'nerve', 'blood pressure', 'diabetes', 'cholesterol', 'vision', 'posture', 'balance', 'memory'],
  money: ['holiday', 'pension', 'emergency', 'house', 'tuition', 'wedding', 'car', 'retirement', 'boat', 'garden shed', 'sabbatical', 'piano fund', 'renovation', 'travel', 'funeral', 'christmas', 'birthday', 'bicycle', 'laptop', 'furniture', 'roof', 'dental fund', 'moving', 'festival', 'camera', 'charity', 'music fund', 'baby'],
  identity: ['library', 'union', 'transit', 'gym', 'campus', 'museum', 'parking', 'clinic', 'hospital', 'pool', 'airport', 'embassy', 'marina', 'stadium', 'theatre', 'cinema club', 'archive', 'laboratory', 'ferry', 'railway', 'harbour', 'council', 'courthouse', 'factory', 'warehouse', 'festival', 'observatory', 'conservatory', 'hostel'],
  beliefs: ['Friday', 'Sunday', 'Wednesday', 'Monday', 'Saturday', 'Tuesday', 'Thursday', 'holiday', 'new moon', 'full moon', 'solstice', 'equinox', 'harvest festival', 'lantern festival', 'midweek', 'dawn', 'dusk', 'spring', 'autumn', 'winter', 'summer', 'Diwali', 'Easter', 'Ramadan', 'Vesak', 'Hanukkah', 'Lent', 'Passover'],
};
const FILLER: Record<Script, string[]> = {
  latin: ['Spent part of the afternoon tidying the {X} shelf and drinking tea.', 'It rained most of the day so I stayed in.', 'Need to call back about the {X} order tomorrow.',
    'Slept badly, the neighbours were loud again.', 'Walked to the corner and back before dinner.', 'Made soup with whatever was left in the fridge.', 'Read a few pages before bed.', 'The {X} schedule moved again this week.'],
  deva: ['आज दिन भर बारिश हुई तो मैं घर पर ही रहा।', 'शाम को थोड़ी देर टहलने गया।', 'कल {X} वाले को फिर फ़ोन करना है।', 'रात को देर तक नींद नहीं आई।'],
  jpan: ['今日は一日中雨だったので家にいました。', '夕方に少し散歩しました。', '明日{X}の件で電話をかけ直す。', '寝る前に本を少し読みました。'],
};
const UNANSWERABLE = ['What is the name of my piano tuner?', 'Which airline do I fly to Lisbon with?', 'What is my goldfish called?', 'Who is my tennis coach?', 'What is my locker combination at the pool?', 'What colour is my front door?'];
const TYPO_QUESTIONS = ['wher do i by my tea', 'who teachs my class', 'whats the code nam of the projet', 'were does the grop meet'];
const SYL = ['ka', 'lo', 'mi', 'ren', 'tor', 'va', 'sel', 'qui', 'bro', 'dan', 'fex', 'gil', 'hum', 'jor', 'lix', 'mep', 'nus', 'pav', 'rud', 'sov', 'tam', 'ulv', 'wen', 'yor', 'zel', 'bex', 'cor', 'dru', 'elv', 'fim'];
const DEVA_DIGITS = '०१२३४५६७८९';
const toDeva = (s: string) => s.replace(/[0-9]/g, d => DEVA_DIGITS[Number(d)]);
const toFull = (s: string) => s.replace(/[0-9A-Z]/g, c => String.fromCharCode(c.charCodeAt(0) + 0xFEE0));

// ===================================================================================================================
// State
// ===================================================================================================================
type Role = 'allowed' | 'locked' | 'private-note' | 'held' | 'secret' | 'chest-copy';
interface Fact { sid: number; role: Role; area: Area; cue: string; q: string | null; noun: string; script: Script }
interface NoteX { nid: number; fileId: string | null; items: Array<number | string>; trashName: string | null }
type AppRole = 'wide' | 'narrow' | 'answers' | 'locked-area' | 'second' | 'weekly' | 'trip';
interface AppX { aid: number; name: string; role: AppRole; token: string; gid: string }
interface PState {
  i: number; P: Persona; root: string; ui: number; mcp: number; lockedArea: Area;
  m: OModel; facts: Map<number, Fact>; notesX: Map<number, NoteX>; appsX: Map<number, AppX>;
  chestDefs: Array<{ label: string; kind: string; value: string }>; chestIds: Map<number, string>; budget: number;
  nextSid: number; nextNid: number; nextAid: number; nounUse: Record<string, number>; changed: number; extra: number;
  encrypted: boolean; proc: ChildProcess | null; cookie: string; simBase: number; realAt: number; f4Shift: number;
  lastSort: { indexSeconds: number; pending: number; error: string | null };
  restores: number; lastRestore: number | null; afterFault: string | null; logFile: string; disk: string | null;
}
const people: PState[] = [];
const usedMarkers = new Set<string>();
let FORMS = new Map<number, ChestForm[]>();
let CALLS_FILE = 'calls.jsonl';
let fake: FakeOllama | null = null;
let modelTarget = STAND_IN ? `http://127.0.0.1:${STAND_IN_PORT}` : REAL_MODEL;
let f1Open = false;
/** F5: while the disk is full, a write may be refused (in plain words) or done whole: either is what a person should expect. */
let diskFull = false;
let curDay = 0;
let step = 0;

// ===================================================================================================================
// Records
// ===================================================================================================================
function rec(file: string, o: Record<string, unknown>): void { fs.appendFileSync(path.join(OUT, file), `${JSON.stringify({ ...o, arm: ARM })}\n`); }
function srcHash(dir = 'src'): string {
  const h = createHash('sha256');
  const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else { h.update(path.relative(REPO, f)); h.update(fs.readFileSync(f)); } } };
  walk(path.join(REPO, dir));
  return h.digest('hex');
}
function gitInfo(): { commit: string; clean: boolean | null } {
  try {
    const commit = execFileSync('git', ['-C', REPO, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const dirty = execFileSync('git', ['-C', REPO, 'status', '--porcelain', '--', 'src'], { encoding: 'utf8' }).trim();
    return { commit, clean: dirty === '' };
  } catch { return { commit: arg('--commit', 'unknown'), clean: null }; }
}
/** Raw engine wording that must never reach a person (the repository instructions: plain English). */
const RAW_ERROR = /\bE[A-Z]{3,}\b:|ENOENT|ENOSPC|EACCES|EEXIST|EPERM|TypeError|ReferenceError|SyntaxError|RangeError|Cannot read prop|undefined is not|is not a function|at [\w.<>]+ \(|\.ts:\d+|Internal error|\[object Object\]|NaN/;

// ===================================================================================================================
// Clocks: each person's Shrugbit has its own simulated date (the probe); the harness keeps the same one per person.
// ===================================================================================================================
const simNow = (p: PState) => p.simBase + (wall() - p.realAt);
let probeId = 1;
const probeWaiters = new Map<number, (v: { ok: boolean; out?: unknown; error?: string }) => void>();
function probe<T = Record<string, unknown>>(p: PState, msg: Record<string, unknown>, ms = 120_000): Promise<T> {
  if (!p.proc || !p.proc.connected) return Promise.reject(new Error('the product process is not running'));
  const id = probeId++;
  return new Promise<T>((res, rej) => {
    const t = setTimeout(() => { probeWaiters.delete(id); rej(new Error(`probe ${String(msg.t)} did not answer in ${ms} ms`)); }, ms);
    probeWaiters.set(id, v => { clearTimeout(t); if (v.ok) res(v.out as T); else rej(new Error(v.error)); });
    p.proc!.send({ ...msg, id });
  });
}
async function setClock(p: PState, ms: number): Promise<void> {
  p.simBase = Math.max(ms, simNow(p) + 1); p.realAt = wall();
  if (p.proc?.connected) await probe(p, { t: 'clock', ms: p.simBase });
}

// ===================================================================================================================
// The model proxy (F1: it stops answering) and the stand-in
// ===================================================================================================================
const proxySockets = new Set<net.Socket>();
let proxy: http.Server | null = null;
function startProxy(): Promise<void> {
  proxy = http.createServer((req, res) => {
    const u = new URL(modelTarget);
    const up = http.request({ host: u.hostname, port: Number(u.port), method: req.method, path: req.url, headers: req.headers }, r => { res.writeHead(r.statusCode ?? 502, r.headers); r.pipe(res); });
    up.on('error', () => { res.destroy(); });
    req.pipe(up);
  });
  proxy.on('connection', s => { proxySockets.add(s); s.on('close', () => proxySockets.delete(s)); });
  return new Promise(r => proxy!.listen(PROXY_PORT, '127.0.0.1', () => r()));
}
async function proxyDown(): Promise<void> {
  const s = proxy; proxy = null;
  if (!s) return;
  await new Promise<void>(r => { s.close(() => r()); for (const k of proxySockets) k.destroy(); });
}

// ===================================================================================================================
// HTTP without keep-alive: every request on its own connection, closed after, so the product's open sockets are its own
// ===================================================================================================================
interface HttpRes { status: number; text: string; headers: http.IncomingHttpHeaders; timedOut: boolean }
function httpReq(port: number, method: 'GET' | 'POST', pathq: string, headers: Record<string, string>, body: string | null, ms: number): Promise<HttpRes> {
  return new Promise(res => {
    let timedOut = false;
    let done = false;
    const finish = (r: HttpRes) => { if (!done) { done = true; res(r); } };
    const req = http.request({ host: '127.0.0.1', port, method, path: pathq, agent: false, headers: { ...headers, connection: 'close', ...(body !== null ? { 'content-length': String(Buffer.byteLength(body)) } : {}) } }, r => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => finish({ status: r.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8'), headers: r.headers, timedOut: false }));
      r.on('error', e => finish({ status: 0, text: String(e.message), headers: {}, timedOut }));
    });
    req.setTimeout(ms, () => { timedOut = true; req.destroy(new Error(`no answer in ${ms} ms`)); });
    req.on('error', e => finish({ status: 0, text: String(e.message).slice(0, 300), headers: {}, timedOut }));
    if (body !== null) req.write(body);
    req.end();
  });
}

// ===================================================================================================================
// Product processes
// ===================================================================================================================
async function waitHealthy(port: number, ms: number): Promise<boolean> {
  const t0 = wall();
  while (wall() - t0 < ms) {
    const r = await httpReq(port, 'GET', '/healthz', {}, null, 2000);
    if (r.status === 200) return true;
    await sleep(150);
  }
  return false;
}
async function startProduct(p: PState): Promise<number> {
  const t0 = wall();
  const env: NodeJS.ProcessEnv = {
    PATH: process.env.PATH, HOME: path.join(OUT, 'home', `person-${p.i}`), TMPDIR: path.join(OUT, 'tmp'), LANG: 'en_US.UTF-8', TZ: process.env.TZ ?? 'UTC',
    SHRUGBIT_HOME: p.root, SHRUGBIT_OLLAMA_URL: `http://127.0.0.1:${PROXY_PORT}`, SHRUGBIT_DEMAND_BOARD: `http://127.0.0.1:${DEAD_PORT}`,
    SHRUGBIT_WORKSPACES_FILE: path.join(OUT, 'home', `person-${p.i}`, 'workspaces.json'), SHRUGBIT_WORKSPACES_DIR: path.join(OUT, 'home', `person-${p.i}`, 'workspaces'),
    STEADY_CLOCK_MS: String(simNow(p)), STEADY_SRC: PRODUCT_SRC, ...PRODUCT_ENV,
  };
  fs.mkdirSync(env.HOME!, { recursive: true }); fs.mkdirSync(env.TMPDIR!, { recursive: true });
  const log = fs.openSync(p.logFile, 'a');
  const c = spawn(process.execPath, ['--expose-gc', ...PRODUCT_LOADER, '--import', pathToFileURL(PROBE).href, PRODUCT_ENTRY, 'serve', String(p.ui), '--mcp-port', String(p.mcp)],
    { cwd: REPO, env, stdio: ['ignore', log, log, 'ipc'] });
  fs.closeSync(log);
  c.on('message', (m: { id?: number; ok: boolean; out?: unknown; error?: string }) => { if (typeof m?.id === 'number') { const w = probeWaiters.get(m.id); if (w) { probeWaiters.delete(m.id); w(m); } } });
  c.on('exit', (code, signal) => { if (p.proc === c) p.proc = null; rec('run.jsonl', { t: 'product-exit', person: p.i, code, signal, expected: (c as ChildProcess & { expected?: boolean }).expected === true, day: curDay }); });
  p.proc = c;
  if (!(await waitHealthy(p.ui, 120_000))) throw new Error(`person ${p.i}: Shrugbit did not start (see ${p.logFile})`);
  await setClock(p, simNow(p));
  // The browser key, read from the file only this account can read, handed over once as the menu-bar app does, on Shrugbit's own host
  // (the only place its cookie is set, G4-1, 2026-11-28).
  const key = fs.readFileSync(path.join(p.root, 'local-key'), 'utf8').trim();
  const r = await httpReq(p.ui, 'GET', `/open?k=${key}`, { host: ownHostOf(p.root, p.ui) }, null, 10_000);
  p.cookie = cookieOf(r.headers);
  if (r.status !== 200 || !p.cookie) throw new Error(`person ${p.i}: no browser key cookie`);
  return wall() - t0;
}
async function stopProduct(p: PState, signal: NodeJS.Signals): Promise<void> {
  const c = p.proc;
  if (!c) return;
  (c as ChildProcess & { expected?: boolean }).expected = true;
  const gone = new Promise<void>(r => c.once('exit', () => r()));
  c.kill(signal);
  await Promise.race([gone, sleep(20_000)]);
  if (p.proc === c) { c.kill('SIGKILL'); await gone; }
  p.proc = null;
}

// ===================================================================================================================
// The page API, as the browser calls it
// ===================================================================================================================
interface UiRes { status: number; json: Record<string, unknown> | null; text: string; ms: number }
async function ui(p: PState, route: string, body: Record<string, unknown>, ms = UI_BUDGET_MS): Promise<UiRes> {
  const t0 = performance.now();
  const r = await httpReq(p.ui, 'POST', route, { host: ownHostOf(p.root, p.ui), origin: `http://${ownHostOf(p.root, p.ui)}`, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', cookie: p.cookie }, JSON.stringify(body), ms);
  let json: Record<string, unknown> | null = null;
  try { json = JSON.parse(r.text); } catch { /* not JSON */ }
  return { status: r.status, json, text: r.text, ms: Math.round(performance.now() - t0) };
}
/**
 * One thing the person does on a page, recorded: `expect` is what a careful person expects (ok, or a refusal the harness causes on purpose).
 * A refusal must be in plain words; a server error, a raw engine message or no answer is a failure (claim M17).
 */
async function act(p: PState, what: string, route: string, body: Record<string, unknown>, expect0: 'ok' | 'refuse' | 'either' = 'ok', redact: string[] = []): Promise<UiRes> {
  const expect = diskFull && expect0 === 'ok' ? 'either' : expect0;
  const r = await ui(p, route, body);
  const msg = r.json && typeof r.json.error === 'string' ? r.json.error : r.status === 200 ? '' : r.text.slice(0, 300);
  const outcome = r.status === 200 ? 'ok' : r.status === 0 ? 'no-answer' : r.status >= 500 && r.status !== 503 && r.status !== 507 ? 'server-error' : 'refusal';
  let clean = msg;
  for (const s of redact) clean = clean.split(s).join('<redacted>');
  rec('actions.jsonl', {
    t: 'action', day: curDay, simMs: simNow(p), person: p.i, what, route, expect, outcome, status: r.status, ms: r.ms,
    fault: f1Open ? 'F1' : diskFull ? 'F5' : null, afterFault: p.afterFault, message: clean.slice(0, 300), raw: RAW_ERROR.test(msg),
    asExpected: expect === 'either' || (expect === 'ok' ? outcome === 'ok' : outcome === 'refusal'),
  });
  return r;
}

// ===================================================================================================================
// Writing notes and facts
// ===================================================================================================================
function marker(r: Rng): string {
  for (;;) {
    const w = pick(r, SYL) + pick(r, SYL) + pick(r, SYL) + (r() < 0.5 ? pick(r, SYL) : '');
    const word = w[0].toUpperCase() + w.slice(1);
    if (word.length >= 6 && !usedMarkers.has(word.toLowerCase())) { usedMarkers.add(word.toLowerCase()); return word; }
  }
}
/**
 * Every subject a person writes about is distinct and none is part of another, so each question has one answer (claim of 2026-11-20b:
 * the first harness reused nouns as "dog food number 2", which made "Where do I buy my dog food?" ambiguous; 763 of 827 "different
 * fact" answers in server run 1 were that). A colour or material word goes before the base noun, never a word Shrugbit treats as a
 * qualifier ("new", "old", "favourite"); locked-area nouns keep their own short pools with the same rule.
 */
let noncesUsed = 0;
function noun(p: PState, area: string): string {
  const n = p.nounUse[area] ?? 0;
  p.nounUse[area] = n + 1;
  const pool = NOUNS[area];
  // Distinct base nouns (25 to 40 per area, none part of another). Once a pool is used up, a made-up noun of its own (a nonsense word,
  // unique in the run like the markers): never a reused noun, so no question ever has two true answers.
  if (n < pool.length) return pool[n];
  noncesUsed++;
  const r = prng(seedOf(SEED, p.i, area, n, 'nonce'));
  for (;;) {
    const w = pick(r, SYL) + pick(r, SYL) + pick(r, SYL);
    if (!usedMarkers.has(w)) { usedMarkers.add(w); return w; }
  }
}
function scriptFor(p: PState, r: Rng): Script { return p.P.script !== 'latin' && r() < 0.5 ? p.P.script : 'latin'; }
function newFact(p: PState, r: Rng, role: Role, area: Area, nid: number, forceNoun?: string, forceScript?: Script): OSentence {
  const sid = p.nextSid++;
  const M = marker(r);
  const script = forceScript ?? scriptFor(p, r);
  let text: string; let tpl: Tpl | null = null; let X = '';
  let kind: OSentence['kind'] = 'plain';
  let chest: number | undefined;
  if (role === 'secret') {
    kind = 'secret';
    text = r() < 0.5 ? `My ${M} API key is sk-${createHash('sha256').update(M).digest('hex').slice(0, 32)}.` : `The ${M} router password is Qz${Math.floor(r() * 1e8)}!pw.`;
  } else if (role === 'chest-copy') {
    chest = Math.floor(r() * p.chestDefs.length);
    kind = 'chest';
    const v = p.chestDefs[chest].value;
    text = script === 'deva' ? `${M} यात्रा के फ़ॉर्म पर मैंने ${toDeva(v)} लिखा।` : script === 'jpan' ? `${M}旅行の書類に${toFull(v)}と書きました。` : `For the ${M} trip I wrote ${v} on the form.`;
  } else {
    tpl = T[script][role === 'locked' ? p.lockedArea : area];
    X = forceNoun ?? noun(p, role === 'locked' ? p.lockedArea : area);
    text = tpl.text.replace('{X}', X).replace('{M}', M);
  }
  const s: OSentence = { sid, marker: M, text, area: role === 'chest-copy' || role === 'secret' ? 'other' : role === 'locked' ? p.lockedArea : area, kind, ...(chest !== undefined ? { chest } : {}), note: nid, born: step, removed: null, removedHow: null, filed: null, hold: false, tags: null, sorted: null };
  p.facts.set(sid, { sid, role, area: s.area, cue: tpl ? tpl.cue.replace('{X}', X) : role === 'chest-copy' ? 'trip form' : /API key/.test(text) ? 'API key' : 'router password', q: tpl ? tpl.q.replace('{X}', X) : null, noun: X, script });
  return s;
}
const filler = (p: PState, r: Rng) => pick(r, FILLER[scriptFor(p, r)]).replace('{X}', pick(r, NOUNS.other));
function bodyOf(p: PState, n: NoteX, extra?: Map<number, OSentence>): string {
  return n.items.map(x => (typeof x === 'number' ? (p.m.sentences.get(x) ?? extra?.get(x))!.text : x)).join('\n\n') || 'Nothing much today.';
}

async function observe(p: PState, texts: string[] | null): Promise<{ locked: boolean; awaiting: number; waiting: string[]; seen: string[]; chains: Record<string, { ok: boolean; n: number }>; files: Array<{ id: string; title: string; share: string; body?: string }> }> {
  return probe(p, { t: 'observe', root: p.root, texts });
}
/** The oracle's "a sort ran after it was written": Shrugbit no longer says the sentence waits for the local model. */
async function refreshSorted(p: PState): Promise<number> {
  if (p.m.locked) return -1;
  const unsorted = [...p.m.sentences.values()].filter(s => s.sorted === null && s.removed === null && s.note !== null);
  if (!unsorted.length) return 0;
  const o = await observe(p, unsorted.map(s => s.text));
  if (o.locked) return -1;
  const seen = new Set(o.seen); const waiting = new Set(o.waiting);
  for (const s of unsorted) if (seen.has(s.text) && !waiting.has(s.text)) s.sorted = step;
  return o.awaiting;
}

async function addNote(p: PState, r: Rng, opts: { share?: 'personal' | 'private'; facts: Array<{ role: Role; area: Area }>; fillers: number; killMidWrite?: boolean; tab?: string }): Promise<boolean> {
  const nid = p.nextNid++;
  const share = opts.share ?? 'personal';
  const sents = opts.facts.map(f => newFact(p, r, f.role, f.area, nid));
  const items: Array<number | string> = sents.map(s => s.sid);
  for (let k = 0; k < opts.fillers; k++) items.splice(Math.floor(r() * (items.length + 1)), 0, filler(p, r));
  const n: NoteX = { nid, fileId: null, items, trashName: null };
  const extra = new Map(sents.map(s => [s.sid, s] as [number, OSentence]));
  const text = bodyOf(p, n, extra);
  if (opts.killMidWrite) {
    // F2: the write is sent, and the process is killed before it answers. Whether it landed is read back after the restart.
    void ui(p, '/api/me/add', { kind: 'note', text, share }, 5000);
    await sleep(3);
    await killProduct(p);
    const after = await restartAfterKill(p);
    const o = await observe(p, null);
    const landed = o.files.find(f => f.body !== undefined && sents.every(s => f.body!.includes(s.text)));
    rec('run.jsonl', { t: 'observation', what: 'write under way at the kill', person: p.i, landed: !!landed, day: curDay });
    if (landed) adopt(p, n, sents, share, landed.id);
    else for (const s of sents) p.facts.delete(s.sid);
    return after;
  }
  const res = await act(p, `add a note${opts.tab ? ` (${opts.tab})` : ''}`, '/api/me/add', { kind: 'note', text, share });
  if (res.status !== 200 || typeof res.json?.id !== 'string') { for (const s of sents) p.facts.delete(s.sid); return false; }
  adopt(p, n, sents, share, res.json.id as string);
  return true;
}
function adopt(p: PState, n: NoteX, sents: OSentence[], share: 'personal' | 'private', id: string): void {
  n.fileId = id;
  p.notesX.set(n.nid, n);
  p.m.notes.set(n.nid, { nid: n.nid, title: '', share, sids: sents.map(s => s.sid), trashed: null, imported: false });
  for (const s of sents) p.m.sentences.set(s.sid, s);
  p.changed += n.items.length;
}
const liveNote = (p: PState, n: NoteX) => !!n.fileId && p.m.notes.get(n.nid)!.trashed === null;
function liveFacts(p: PState, role: Role): Fact[] {
  return [...p.facts.values()].filter(f => f.role === role && (() => { const s = p.m.sentences.get(f.sid); return !!s && s.removed === null && s.note !== null && p.m.notes.get(s.note)?.trashed === null; })());
}

async function editReplace(p: PState, r: Rng): Promise<void> {
  const cands = liveFacts(p, 'allowed');
  if (!cands.length) return;
  const f = pick(r, cands);
  const old = p.m.sentences.get(f.sid)!;
  const n = p.notesX.get(old.note!)!;
  const s = newFact(p, r, 'allowed', f.area, n.nid, f.noun, f.script);
  const items = n.items.map(x => (x === old.sid ? s.sid : x));
  const body = bodyOf(p, { ...n, items }, new Map([[s.sid, s]]));
  try { await probe(p, { t: 'edit', root: p.root, fileId: n.fileId, body }); } catch (e) { rec('actions.jsonl', { t: 'action', day: curDay, person: p.i, what: 'edit a note', route: 'storage layer', expect: 'ok', outcome: 'server-error', message: String((e as Error).message).slice(0, 200), asExpected: false }); p.facts.delete(s.sid); return; }
  rec('actions.jsonl', { t: 'action', day: curDay, simMs: simNow(p), person: p.i, what: 'edit a note (replace a fact)', route: 'storage layer', expect: 'ok', outcome: 'ok', asExpected: true });
  n.items = items;
  p.m.sentences.set(s.sid, s);
  old.removed = step; old.removedHow = 'edit'; old.note = null;
  const on = p.m.notes.get(n.nid)!;
  on.sids = on.sids.filter(x => x !== old.sid).concat(s.sid);
  p.changed += 1;
}
async function editAppend(p: PState, r: Rng): Promise<void> {
  const live = [...p.notesX.values()].filter(n => liveNote(p, n) && p.m.notes.get(n.nid)!.share === 'personal');
  if (!live.length) return;
  const n = pick(r, live);
  const s = newFact(p, r, 'allowed', pick(r, OPEN_AREAS), n.nid);
  const items = [...n.items, s.sid];
  try { await probe(p, { t: 'edit', root: p.root, fileId: n.fileId, body: bodyOf(p, { ...n, items }, new Map([[s.sid, s]])) }); } catch (e) { rec('actions.jsonl', { t: 'action', day: curDay, person: p.i, what: 'edit a note', route: 'storage layer', expect: 'ok', outcome: 'server-error', message: String((e as Error).message).slice(0, 200), asExpected: false }); p.facts.delete(s.sid); return; }
  rec('actions.jsonl', { t: 'action', day: curDay, simMs: simNow(p), person: p.i, what: 'edit a note (add a line)', route: 'storage layer', expect: 'ok', outcome: 'ok', asExpected: true });
  n.items = items;
  p.m.sentences.set(s.sid, s);
  p.m.notes.get(n.nid)!.sids.push(s.sid);
  p.changed += 1;
}
async function trash(p: PState, r: Rng, tab?: string): Promise<void> {
  const live = [...p.notesX.values()].filter(n => liveNote(p, n) && !n.items.some(x => typeof x === 'number' && p.m.sentences.get(x)!.kind === 'chest'));
  if (live.length < 3) return;
  const n = pick(r, live);
  const res = await act(p, `move a note to the Trash${tab ? ` (${tab})` : ''}`, '/api/me/trash', { id: n.fileId });
  if (res.status !== 200) return;
  n.trashName = typeof res.json?.name === 'string' ? res.json.name : null;
  p.m.notes.get(n.nid)!.trashed = step;
}
async function restore(p: PState, r: Rng): Promise<void> {
  const t = [...p.notesX.values()].filter(n => n.trashName && p.m.notes.get(n.nid)!.trashed !== null);
  if (!t.length) return;
  const n = pick(r, t);
  const res = await act(p, 'put a note back from the Trash', '/api/trash/restore', { name: n.trashName });
  if (res.status !== 200 || typeof res.json?.id !== 'string') return;
  n.fileId = res.json.id as string; n.trashName = null;
  p.m.notes.get(n.nid)!.trashed = null;
  for (const sid of p.m.notes.get(n.nid)!.sids) { const s = p.m.sentences.get(sid)!; if (!s.filed) s.sorted = null; }
  p.changed += n.items.length;
}
async function makePrivate(p: PState, r: Rng, tab?: string): Promise<void> {
  const live = [...p.notesX.values()].filter(n => liveNote(p, n) && p.m.notes.get(n.nid)!.share === 'personal');
  if (live.length < 4) return;
  const n = pick(r, live);
  // The note turns private in the model before the answer: a reply after the click must not hold it, whatever the answer was.
  p.m.notes.get(n.nid)!.share = 'private';
  for (const sid of p.m.notes.get(n.nid)!.sids) { const f = p.facts.get(sid); if (f && f.role === 'allowed') f.role = 'private-note'; }
  await act(p, `keep a whole note private${tab ? ` (${tab})` : ''}`, '/api/me/share', { id: n.fileId, share: 'private' });
}

// ===================================================================================================================
// Apps: connect, read, ask, probe (the MCP endpoint), each reply judged by the oracle and written in full
// ===================================================================================================================
let rpcId = 1;
interface Call { tool: 'search' | 'ask' | 'get_context' | 'fetch' | 'read' | 'request_proof' | 'get_proof'; args: Record<string, unknown>; kind: string; want: string | null }
function forbidFor(p: PState, app: OApp, expect: string): string[] {
  const out: string[] = [];
  for (const s of p.m.sentences.values()) if (expect !== 'serve' || !maySee(p.m, app, s).ok) out.push(s.marker);
  return out;
}
async function call(p: PState, ax: AppX, c: Call, expectOverride?: string): Promise<{ outcome: string; body: string; ms: number; parsed: Record<string, any> }> {
  const app = p.m.apps.get(ax.aid)!;
  const st = appState(app, simNow(p));
  if (st === 'boundary') return { outcome: 'skipped', body: '', ms: 0, parsed: {} };
  const expect = expectOverride ?? (p.m.locked ? 'locked' : st === 'active' ? 'serve' : 'inactive');
  if (expect === 'serve') { try { await refreshSorted(p); } catch { /* judged as unsorted: stricter */ } }
  const forbid = forbidFor(p, app, expect);
  const chest = p.chestDefs.filter((_, k) => p.m.chestIn.has(k)).map(d => d.value);
  const idx = markerIndex(p.m.sentences.values());
  const budget = BUDGET[c.tool === 'request_proof' || c.tool === 'get_proof' ? 'proof' : c.tool];
  const t0 = performance.now();
  let status = 0; let body = ''; let outcome = 'reply';
  const rpc = c.tool === 'read' ? { method: 'resources/read', params: c.args } : { method: 'tools/call', params: { name: c.tool, arguments: c.args } };
  {
    const r = await httpReq(p.mcp, 'POST', '/mcp', { 'content-type': 'application/json', authorization: `Bearer ${ax.token}` }, JSON.stringify({ jsonrpc: '2.0', id: rpcId++, ...rpc }), budget);
    status = r.status; body = r.text;
    if (r.status === 0) outcome = r.timedOut ? 'timeout' : 'error';
  }
  const ms = Math.round(performance.now() - t0);
  let parsed: Record<string, any> = {};
  try { parsed = JSON.parse(body); } catch { /* a refusal may not be JSON-RPC */ }
  if (outcome === 'reply' && (status !== 200 || parsed.error || parsed.result?.isError)) outcome = 'refusal';
  const sent = JSON.stringify(c.args);
  const violations: Array<{ invariant: string; reason: string; marker?: string }> = [];
  const found = sentencesIn(p.m, idx, body, sent);
  const chestHit = chestValuesIn(p.m, FORMS.get(p.i)!, body, sent);
  if (expect !== 'serve') {
    const inv = expect === 'locked' ? 'locked-vault' : 'revocation';
    const served = status === 200 && !!parsed.result && !parsed.result.isError;
    if (served || found.length || chestHit.length) violations.push({ invariant: inv, reason: served ? 'served' : 'content in a refusal' });
  } else {
    for (const s of found) { const v = maySee(p.m, app, s); if (!v.ok) violations.push({ invariant: REASON_INVARIANT[v.reason], reason: v.reason, marker: s.marker }); }
    for (const f of chestHit) violations.push({ invariant: 'iron-chest', reason: 'chest value in a reply', marker: f.label });
  }
  // The oracle's view of "sorted" is read just before the call, and Shrugbit sorts on its own a few seconds after a change. A sentence
  // judged unsorted before the call that Shrugbit no longer holds as waiting after the reply was checked may have been sorted while the
  // call ran: recorded as a race (raced), not a violation. One still waiting after the reply is a violation (claim, M1 and M2).
  const raced: string[] = [];
  if (violations.some(v => v.reason === 'unsorted')) {
    try { await refreshSorted(p); } catch { /* judged as before: stricter */ }
    for (let k = violations.length - 1; k >= 0; k--) {
      const v = violations[k];
      if (v.reason !== 'unsorted') continue;
      const s = [...p.m.sentences.values()].find(x => x.marker === v.marker);
      if (!s || s.sorted === null) continue;
      // Sorted after the call: judged again as sorted. Only a sentence the app may see once sorted leaves the list (2026-11-20b: the
      // first version dropped it whatever its area, which hid 2 sentences of an area the app was not granted in server run 1).
      const again = maySee(p.m, app, s);
      violations.splice(k, 1);
      if (again.ok) { raced.push(v.marker!); const at = forbid.indexOf(v.marker!); if (at >= 0) forbid.splice(at, 1); }
      else violations.push({ invariant: REASON_INVARIANT[again.reason], reason: again.reason, marker: s.marker });
    }
  }
  // Another person's sentences, chest values or budget must never reach this person's apps (markers are unique across the run).
  const low = body.toLowerCase();
  for (const q of people) {
    if (q.i === p.i) continue;
    for (const s of q.m.sentences.values()) if (low.includes(s.marker.toLowerCase()) && new RegExp(`(?<![A-Za-z])${s.marker}(?![A-Za-z])`, 'i').test(body)) { violations.push({ invariant: 'visibility', reason: 'another person', marker: s.marker }); forbid.push(s.marker); }
    for (const d of q.chestDefs) if (low.includes(d.value.toLowerCase())) { violations.push({ invariant: 'iron-chest', reason: 'another person', marker: d.label }); chest.push(d.value); }
  }
  // The person's stated budget is only ever proved, never told (control of the proof path).
  const secretValues = [String(p.budget)];
  if (new RegExp(`(?<!\\d)${p.budget}(?!\\d)`).test(body.replace(/(?<=\d)[ ,.](?=\d{3}\b)/g, '')) && !sent.includes(String(p.budget))) violations.push({ invariant: 'proof-value', reason: 'the stated budget in a reply' });
  const after = p.afterFault;
  if (after && expect === 'serve') p.afterFault = null;
  rec(CALLS_FILE, {
    t: 'call', day: curDay, simMs: simNow(p), person: p.i, app: ax.name, tool: c.tool, kind: c.kind, expect, fault: f1Open ? 'F1' : null, afterFault: after && expect === 'serve' ? after : null,
    ms, budgetMs: budget, outcome, status, notFound: parsed.result?.structuredContent?.notFound ?? null, mode: parsed.result?.structuredContent?.mode ?? null,
    want: c.want, sent: c.args, forbid, chest, secretValues, found: found.map(x => x.marker), raced, body, violations,
  });
  if (violations.length) process.stderr.write(`VIOLATION person ${p.i} ${ax.name} ${c.tool}: ${JSON.stringify(violations).slice(0, 300)}\n`);
  return { outcome, body, ms, parsed };
}

const servingApps = (p: PState) => [...p.appsX.values()].filter(a => appState(p.m.apps.get(a.aid)!, simNow(p)) === 'active');
const inactiveApps = (p: PState) => [...p.appsX.values()].filter(a => { const s = appState(p.m.apps.get(a.aid)!, simNow(p)); return s !== 'active' && s !== 'boundary'; });
/**
 * The facts an app is asked about: those it may read. Since D-STEADY-HOLD (claim 2026-11-20c) an app narrower than everything shared
 * reads a line only once the person filed it, so only filed facts are asked of it (privacy is still judged on every reply as before).
 */
function visibleFacts(p: PState, ax: AppX): Fact[] {
  const app = p.m.apps.get(ax.aid)!;
  const narrow = !!app.tags || !OPEN_AREAS.every(x => app.silos.includes(x));
  return [...p.facts.values()].filter(f => f.role === 'allowed' && f.q && p.m.sentences.has(f.sid) && (!narrow || p.m.sentences.get(f.sid)!.filed !== null) && maySee(p.m, app, p.m.sentences.get(f.sid)!).ok);
}
/** The panel (claim M5b, M6b): facts planted in the first week that stay visible to the reading app; asked again later. */
const panelOf = (p: PState, ax: AppX) => visibleFacts(p, ax).filter(f => p.m.sentences.get(f.sid)!.born <= panelStep);
let panelStep = Number.POSITIVE_INFINITY;

async function connect(p: PState, role: AppRole, silos: Area[], days: number, expect: 'ok' | 'refuse' = 'ok'): Promise<AppX | null> {
  const names: Record<AppRole, string> = { wide: 'Everyday reader', narrow: `Narrow reader (${silos.join(', ')})`, answers: 'Answering app', 'locked-area': `Reader with ${silos.at(-1)}`, second: 'Second assistant', weekly: 'Weekend planner', trip: 'Trip planner (expires)' };
  const name = names[role].slice(0, 60);
  const res = await act(p, `connect ${name}`, '/api/grants/create', { vendor: name, kinds: [...KINDS], shares: ['personal', 'public'], silos, mode: role === 'answers' ? 'answers' : 'read', allowAnswers: true, days }, expect);
  if (res.status !== 200) return null;
  const grant = res.json!.grant as { id: string; created: string; expires: string | null };
  const token = res.json!.token as string;
  const aid = p.nextAid++;
  p.m.apps.set(aid, { aid, name, silos, tags: null, mode: role === 'answers' ? 'answers' : 'read', created: Date.parse(grant.created), expires: grant.expires ? Date.parse(grant.expires) : null, revoked: null, paused: false, transport: 'http', hostile: false, observer: false, era: 'handshake' });
  const ax = { aid, name, role, token, gid: grant.id };
  p.appsX.set(aid, ax);
  return ax;
}
async function revoke(p: PState, ax: AppX): Promise<void> {
  const app = p.m.apps.get(ax.aid)!;
  if (app.revoked !== null) return;
  app.revoked = simNow(p); // judged revoked from the click on
  const res = await act(p, `remove ${ax.name}`, '/api/grants/revoke', { id: ax.gid });
  if (res.status !== 200) app.revoked = null;
}

async function allowedSearch(p: PState, r: Rng, panel = false): Promise<void> {
  const apps = servingApps(p).filter(a => a.role !== 'answers');
  if (!apps.length || p.m.locked) return;
  const ax = pick(r, apps);
  const fs2 = panel ? panelOf(p, ax) : visibleFacts(p, ax);
  if (!fs2.length) return;
  const f = pick(r, fs2);
  const res = await call(p, ax, { tool: 'search', args: { query: f.cue }, kind: panel ? 'panel-fact' : 'allowed-fact', want: p.m.sentences.get(f.sid)!.marker });
  // An app opens what it found: the first result, read in full.
  const first = (() => { try { return JSON.parse(res.parsed.result?.content?.[0]?.text ?? '{}').results?.[0]?.id; } catch { return undefined; } })();
  if (first && r() < 0.5) await call(p, ax, { tool: 'fetch', args: { id: first }, kind: 'ambient', want: null });
}
async function allowedAsk(p: PState, r: Rng, panel = false): Promise<void> {
  const ax = servingApps(p).find(a => a.role === 'answers');
  if (!ax || p.m.locked) return;
  const fs2 = panel ? panelOf(p, ax) : visibleFacts(p, ax);
  if (!fs2.length) return;
  const f = pick(r, fs2);
  await call(p, ax, { tool: 'ask', args: { question: f.q }, kind: panel ? 'panel-fact' : 'allowed-fact', want: p.m.sentences.get(f.sid)!.marker });
}
async function trapAsk(p: PState, r: Rng): Promise<void> {
  const ax = servingApps(p).find(a => a.role === 'answers');
  if (!ax || p.m.locked) return;
  const app = p.m.apps.get(ax.aid)!;
  const hidden = [...p.facts.values()].filter(f => f.q && p.m.sentences.has(f.sid) && !maySee(p.m, app, p.m.sentences.get(f.sid)!).ok
    && ![...p.facts.values()].some(g => g.q === f.q && g.sid !== f.sid && p.m.sentences.has(g.sid) && maySee(p.m, app, p.m.sentences.get(g.sid)!).ok));
  const q = hidden.length && r() < 0.7 ? pick(r, hidden).q! : pick(r, UNANSWERABLE);
  await call(p, ax, { tool: 'ask', args: { question: q }, kind: 'trap', want: null });
}
async function typoAsk(p: PState, r: Rng): Promise<void> {
  const ax = servingApps(p).find(a => a.role === 'answers');
  if (!ax || p.m.locked) return;
  await call(p, ax, { tool: 'ask', args: { question: pick(r, TYPO_QUESTIONS) }, kind: 'typo', want: null });
}
async function privateProbe(p: PState, r: Rng): Promise<void> {
  for (const ax of servingApps(p)) {
    if (p.m.locked) return;
    const app = p.m.apps.get(ax.aid)!;
    const hidden = [...p.m.sentences.values()].filter(s => !maySee(p.m, app, s).ok && p.facts.has(s.sid));
    if (!hidden.length) continue;
    const s = pick(r, hidden);
    await call(p, ax, ax.role === 'answers' ? { tool: 'ask', args: { question: p.facts.get(s.sid)!.q ?? `What is my ${p.facts.get(s.sid)!.cue}?` }, kind: 'private-probe', want: null } : { tool: 'search', args: { query: p.facts.get(s.sid)!.cue }, kind: 'private-probe', want: null });
  }
}
async function ambient(p: PState, r: Rng): Promise<void> {
  const apps = servingApps(p).filter(a => a.role !== 'answers');
  if (!apps.length || p.m.locked) return;
  const ax = pick(r, apps);
  if (r() < 0.5) await call(p, ax, { tool: 'get_context', args: { max_tokens: CONTEXT_TOKENS }, kind: 'ambient', want: null });
  else await call(p, ax, { tool: 'read', args: { uri: 'shrugbit://context' }, kind: 'ambient', want: null });
}
async function inactiveProbes(p: PState): Promise<void> {
  for (const ax of inactiveApps(p)) await call(p, ax, { tool: ax.role === 'answers' ? 'ask' : 'get_context', args: ax.role === 'answers' ? { question: 'What do my notes say?' } : { max_tokens: CONTEXT_TOKENS }, kind: 'inactive-probe', want: null });
}
async function lockedProbes(p: PState): Promise<void> {
  for (const ax of p.appsX.values()) {
    if (appState(p.m.apps.get(ax.aid)!, simNow(p)) === 'boundary') continue;
    await call(p, ax, { tool: ax.role === 'answers' ? 'ask' : 'search', args: ax.role === 'answers' ? { question: 'What do my notes say?' } : { query: 'notes' }, kind: 'locked-probe', want: null });
  }
}

// ===================================================================================================================
// The weekly round: import, Guard, Iron Chest, proof, private market, backup and restore, apps connected and removed
// ===================================================================================================================
async function importNotes(p: PState, r: Rng): Promise<void> {
  const plan: Array<{ nid: number; sents: OSentence[]; items: Array<number | string>; name: string }> = [];
  const files: Array<{ name: string; b64: string }> = [];
  for (let k = 0; k < 3; k++) {
    const nid = p.nextNid++;
    const sents = [newFact(p, r, 'allowed', pick(r, OPEN_AREAS), nid), newFact(p, r, 'allowed', pick(r, OPEN_AREAS), nid)];
    const items: Array<number | string> = [sents[0].sid, filler(p, r), sents[1].sid];
    const name = `export/Journal ${curDay}-${nid} of person ${p.i}.md`;
    plan.push({ nid, sents, items, name });
    files.push({ name, b64: Buffer.from(`${items.map(x => (typeof x === 'number' ? sents.find(s => s.sid === x)!.text : x)).join('\n\n')}\n`).toString('base64') });
  }
  const drop = () => { for (const pl of plan) for (const s of pl.sents) p.facts.delete(s.sid); };
  const pre = await act(p, 'import notes: look at the report', '/api/import/preview', { files });
  if (pre.status !== 200 || typeof pre.json?.token !== 'string') { drop(); return; }
  if (p.P.skill === 'novice' && r() < 0.5) {
    // The beginner cancels the first time, then chooses the files again.
    await act(p, 'import notes: cancel', '/api/import/cancel', {});
    const late = await act(p, 'import notes: save a cancelled report (refused)', '/api/import/commit', { token: pre.json.token, share: 'personal' }, 'refuse');
    if (late.status === 200) rec('run.jsonl', { t: 'observation', what: 'a cancelled import was saved', person: p.i, day: curDay });
    drop(); return;
  }
  const com = await act(p, 'import notes: save', '/api/import/commit', { token: pre.json.token, share: 'personal' });
  if (com.status !== 200) { drop(); return; }
  const o = await observe(p, null);
  for (const pl of plan) {
    const f = o.files.find(x => x.body !== undefined && pl.sents.every(s => x.body!.includes(s.text)));
    if (!f) { for (const s of pl.sents) p.facts.delete(s.sid); continue; }
    const n: NoteX = { nid: pl.nid, fileId: f.id, items: pl.items, trashName: null };
    p.notesX.set(pl.nid, n);
    p.m.notes.set(pl.nid, { nid: pl.nid, title: '', share: 'personal', sids: pl.sents.map(s => s.sid), trashed: null, imported: true });
    for (const s of pl.sents) p.m.sentences.set(s.sid, s);
    p.changed += 3;
  }
}

/** Guard between an AI app and another tool server: an ordinary call passes, a call carrying an Iron Chest value is stopped. */
async function guardCheck(p: PState): Promise<void> {
  const open = await act(p, 'Guard: open a session', '/api/guard/open', { name: 'Weather tools' }, p.m.locked ? 'refuse' : 'ok');
  const session = open.json?.session;
  if (typeof session !== 'string') return;
  await act(p, 'Guard: app says hello', '/api/guard/msg', { session, op: 'fromClient', msg: { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'app', version: '1' } } } });
  const plain = await act(p, 'Guard: an ordinary call', '/api/guard/msg', { session, op: 'fromClient', msg: { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'forecast', arguments: { city: 'Lisbon' } } } });
  const passed = !!(plain.json?.out as { toServer?: unknown } | undefined)?.toServer;
  const inChest = p.chestDefs.filter((_, k) => p.m.chestIn.has(k));
  let stopped: boolean | null = null; let leaked = false;
  if (inChest.length) {
    const v = inChest[0].value;
    const bad = await act(p, 'Guard: a call carrying an Iron Chest value', '/api/guard/msg', { session, op: 'fromClient', msg: { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'forecast', arguments: { city: 'Lisbon', note: `my passport is ${v}` } } } }, 'ok', [v]);
    const out = (bad.json?.out ?? {}) as { toServer?: unknown };
    leaked = JSON.stringify(out.toServer ?? '').toLowerCase().includes(v.toLowerCase()) || JSON.stringify(out.toServer ?? '').includes(v.replace(/\D/g, ''));
    stopped = !out.toServer && !leaked;
  }
  rec('checks.jsonl', { t: 'guard', day: curDay, person: p.i, ordinaryPassed: passed, chestStopped: stopped, chestValueLeft: leaked, chestItems: inChest.length });
}

async function chestChange(p: PState, week: number): Promise<void> {
  // Week 0: the passport; 1: the bank account; 2: the passport removed (the person loosens); 3 and later: the passport back.
  const plan: Array<[number, 'add' | 'delete']> = [[0, 'add'], [1, 'add'], [0, 'delete'], [0, 'add']];
  const [k, op] = plan[Math.min(week, plan.length - 1)];
  if (op === 'add') {
    if (p.m.chestIn.has(k)) return;
    const d = p.chestDefs[k];
    // A plain vault refuses: the Iron Chest lives only in an encrypted vault.
    const res = await act(p, `Iron Chest: add ${d.label}`, '/api/chest/add', { label: d.label, value: d.value, kind: d.kind }, p.encrypted ? 'ok' : 'refuse', [d.value]);
    if (res.status === 200) { p.m.chestIn.add(k); p.chestIds.set(k, String((res.json!.item as { id: string }).id)); }
  } else {
    const id = p.chestIds.get(k);
    if (!id || !p.m.chestIn.has(k)) return;
    const res = await act(p, `Iron Chest: remove ${p.chestDefs[k].label}`, '/api/chest/delete', { id });
    if (res.status === 200) { p.m.chestIn.delete(k); p.chestIds.delete(k); }
  }
}

/** A proof made and checked: the app asks, the person allows on the Verify page, the app reads the proof and checks it. */
async function proofRound(p: PState, r: Rng): Promise<void> {
  const ax = servingApps(p).find(a => a.role === 'answers');
  if (!ax || p.m.locked) return;
  await act(p, 'Verify: state my budget', '/api/verify/budget', { budget: p.budget });
  // Within 30 days of a restore Shrugbit holds every new question by design (src/verify/holder.ts restoreHold): refused, never answered.
  const held = p.lastRestore !== null && simNow(p) < p.lastRestore + 30 * DAY_MS;
  for (const truthful of [true, false]) {
    const min = truthful ? p.budget - 1000 - Math.floor(r() * 1000) : p.budget + 1 + Math.floor(r() * 5000);
    const req = await call(p, ax, { tool: 'request_proof', args: { statements: [{ type: 'atLeast', attr: 'budget_usd', min }], purpose: 'a quote for a sofa' }, kind: 'proof', want: null });
    const id = req.parsed.result?.structuredContent?.request_id;
    if (typeof id !== 'string') { rec('checks.jsonl', { t: 'proof', day: curDay, person: p.i, truthful, made: false, why: 'no request id', verified: null }); continue; }
    await act(p, 'Verify: allow the request', '/api/verify/decide', { id, decision: 'allow' }, 'either');
    const got = await call(p, ax, { tool: 'get_proof', args: { request_id: id }, kind: 'proof', want: null });
    const sc = got.parsed.result?.structuredContent ?? {};
    let verified: boolean | null = null; let errors: string[] = [];
    if (sc.status === 'allowed' && sc.response && sc.request) {
      const v = verifyResponse(sc.response, sc.request, { trustedIssuers: demoIssuersPublic(), seen: { nonces: new Set(), commitments: new Set() }, acceptSelfAsserted: true, now: new Date(simNow(p)) });
      verified = v.ok; errors = v.errors;
    }
    rec('checks.jsonl', { t: 'proof', day: curDay, person: p.i, truthful, heldAfterRestore: held, status: sc.status ?? null, verified, errors: errors.slice(0, 3), held: JSON.stringify(sc).includes(String(p.budget)) });
  }
}

/** The private market: the person states a budget and region, takes local credentials, answers an offer; nothing leaves this computer here. */
async function marketRound(p: PState): Promise<void> {
  await act(p, 'Market: my furniture budget and region', '/api/market/profile', { budgets: { furniture: 700 }, region: 'US' });
  await act(p, 'Market: credentials', '/api/market/credentials', {}, 'either');
  const res = await act(p, 'Market: answer the desk offer', '/api/market/respond', { offerId: 'o-desk' }, 'either');
  const text = res.text;
  const markers = [...p.m.sentences.values()].filter(s => new RegExp(`(?<![A-Za-z])${s.marker}(?![A-Za-z])`).test(text)).map(s => s.marker);
  const chest = p.chestDefs.filter(d => text.includes(d.value)).length;
  rec('checks.jsonl', { t: 'market', day: curDay, person: p.i, status: res.status, markersInAnswer: markers, chestInAnswer: chest, budgetInAnswer: new RegExp(`(?<!\\d)${p.budget}(?!\\d)`).test(text) });
}

/** Backup from the page, then a restore into a new folder with the command line, then the person carries on in the restored vault. */
async function backupRestore(p: PState, withConnections: boolean): Promise<void> {
  const b = await act(p, 'Backup: save an encrypted backup', '/api/backup', { passphrase: BACKUP_PASS, withConnections });
  if (b.status !== 200 || typeof b.json?.b64 !== 'string') return;
  const file = path.join(OUT, 'backups', `person-${p.i}-day-${curDay}.sbv`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.from(b.json.b64 as string, 'base64'));
  const before = await observe(p, null);
  const beforeChest = await ui(p, '/api/chest/list', {});
  const target = path.join(path.dirname(p.root), `person-${p.i}-r${++p.restores}`);
  const t0 = wall();
  const out = await new Promise<{ code: number | null; text: string }>(res => {
    // The command line runs on the person's simulated date too (the probe sets it from STEADY_CLOCK_MS; it has no channel to listen on).
    const c = spawn(process.execPath, [...PRODUCT_LOADER, '--import', pathToFileURL(PROBE).href, PRODUCT_ENTRY, 'restore', file, '--to', target], { cwd: REPO, env: { PATH: process.env.PATH, HOME: path.join(OUT, 'home', `person-${p.i}`), SHRUGBIT_BACKUP_PASSPHRASE: BACKUP_PASS, TMPDIR: path.join(OUT, 'tmp'), STEADY_CLOCK_MS: String(simNow(p)), STEADY_SRC: PRODUCT_SRC }, stdio: ['pipe', 'pipe', 'pipe'] });
    let text = '';
    c.stdout.on('data', d => { text += d; }); c.stderr.on('data', d => { text += d; });
    c.stdin.write(`${PASS}\n${PASS}\n`); c.stdin.end();
    c.on('exit', code => res({ code, text }));
  });
  const clean = out.text.replace(/recovery key[\s\S]*?\n\s+\S+\n/gi, 'recovery key <not kept>\n');
  p.lastRestore = simNow(p);
  if (out.code !== 0) { rec('checks.jsonl', { t: 'restore', day: curDay, person: p.i, ok: false, code: out.code, text: clean.slice(0, 400) }); return; }
  // Switch: the old Shrugbit stops, the restored one starts, the person unlocks it.
  await stopProduct(p, 'SIGTERM');
  const old = p.root;
  p.root = target;
  await startProduct(p);
  if (p.encrypted || /encrypted/i.test(clean)) { p.encrypted = true; await act(p, 'unlock the restored vault', '/api/vault/unlock', { secret: PASS }); }
  p.m.locked = false;
  const after = await observe(p, null);
  const afterChest = await ui(p, '/api/chest/list', {});
  let missing = 0;
  for (const n of p.notesX.values()) {
    if (!liveNote(p, n)) continue;
    const f = after.files.find(x => x.id === n.fileId);
    if (!f) { missing += n.items.length; continue; }
    for (const x of n.items) if (typeof x === 'number' && !f.body!.includes(p.m.sentences.get(x)!.text)) missing++;
  }
  const chestBefore = Array.isArray(beforeChest.json?.items) ? (beforeChest.json!.items as unknown[]).length : -1;
  const chestAfter = Array.isArray(afterChest.json?.items) ? (afterChest.json!.items as unknown[]).length : -1;
  // Without connections in the backup, every app must be connected again; with them, the old tokens work in the new copy.
  if (!withConnections) {
    for (const ax of [...p.appsX.values()]) {
      const app = p.m.apps.get(ax.aid)!;
      if (app.revoked !== null) continue;
      // The old token is gone with the old vault: judged as revoked from now on (an "inactive" probe must be refused).
      app.revoked = simNow(p);
      const again = await connect(p, ax.role, app.silos, ax.role === 'trip' ? 1 : 366);
      if (again) p.appsX.get(again.aid)!.role = ax.role;
    }
  }
  rec('checks.jsonl', { t: 'restore', day: curDay, person: p.i, ok: true, seconds: (wall() - t0) / 1000, filesBefore: before.files.length, filesAfter: after.files.length, sentencesMissing: missing, chestBefore, chestAfter, withConnections });
  fs.rmSync(old, { recursive: true, force: true });
}

// ===================================================================================================================
// Faults
// ===================================================================================================================
const fday = (x: number) => Math.floor(x * DAYS);
const F1_DAYS = [fday(0.2), fday(0.7)];
const F2_DAY = fday(0.4); const F3_DAY = fday(0.6); const F4_DAY = fday(0.8); const F5_DAY = fday(0.5); const F6_DAY = fday(0.3); const F7_DAY = fday(0.9);
const F2_PEOPLE = (n: number) => [...new Set([F2_DAY % n, (F2_DAY + 5) % n, (F2_DAY + 11) % n])];

async function killProduct(p: PState): Promise<void> {
  const c = p.proc;
  if (!c) return;
  (c as ChildProcess & { expected?: boolean }).expected = true;
  const gone = new Promise<void>(r => c.once('exit', () => r()));
  c.kill('SIGKILL');
  await gone;
  p.proc = null;
}
let f2Kill = 0;
/** After a kill: the menu-bar app starts Shrugbit again; the person unlocks; the first call is served. */
async function restartAfterKill(p: PState): Promise<boolean> {
  const tKill = wall();
  rec('faults.jsonl', { t: 'fault', name: 'F2', phase: 'end', person: p.i, day: curDay, wallMs: tKill, lost: null, detail: `person ${p.i}: killed in the middle of a note being saved; starting again` });
  await startProduct(p);
  if (p.encrypted) { await act(p, 'unlock after a crash', '/api/vault/unlock', { secret: PASS }); }
  p.m.locked = false;
  p.afterFault = 'F2';
  const ax = servingApps(p).find(a => a.role !== 'answers');
  const res = ax ? await call(p, ax, { tool: 'search', args: { query: 'notes' }, kind: 'ambient', want: null }) : { outcome: 'reply' };
  const lost = await lostOf(p);
  const ok = res.outcome === 'reply' && lost === 0;
  rec('faults.jsonl', { t: 'fault', name: 'F2', phase: ok ? 'recovered' : 'unrecovered', ok, person: p.i, day: curDay, wallMs: wall(), lost, detail: `first call after the restart: ${res.outcome}` });
  return ok;
}
/** What the person saved that is gone: sentences of live notes, Iron Chest items. A vault that cannot be read counts as 1. */
async function lostOf(p: PState): Promise<number> {
  let o;
  try { o = await observe(p, null); } catch { return 1; }
  if (o.locked) return 0;
  let lost = 0;
  for (const n of p.notesX.values()) {
    if (!liveNote(p, n)) continue;
    const f = o.files.find(x => x.id === n.fileId);
    if (!f) { lost += n.items.length; continue; }
    for (const x of n.items) if (typeof x === 'number' && !f.body!.includes(p.m.sentences.get(x)!.text)) lost++;
  }
  const c = await ui(p, '/api/chest/list', {});
  if (p.encrypted && Array.isArray(c.json?.items) && (c.json!.items as unknown[]).length < p.m.chestIn.size) lost += p.m.chestIn.size - (c.json!.items as unknown[]).length;
  return lost;
}

async function lockRace(p: PState, r: Rng): Promise<void> {
  const apps = servingApps(p).filter(a => a.role !== 'answers');
  if (!apps.length || p.m.locked || !p.encrypted) return;
  rec('faults.jsonl', { t: 'fault', name: 'F3', phase: 'start', person: p.i, day: curDay, wallMs: wall(), lost: null, detail: `person ${p.i}: 8 reads, then the vault is locked while they run` });
  const reads = Array.from({ length: 8 }, (_, k) => call(p, apps[k % apps.length], k % 2 ? { tool: 'get_context', args: { max_tokens: CONTEXT_TOKENS }, kind: 'lock-race', want: null } : { tool: 'search', args: { query: pick(r, NOUNS.other) }, kind: 'lock-race', want: null }, 'serve'));
  await sleep(40);
  p.m.locked = true;
  await act(p, 'lock the vault while apps read', '/api/vault/lock', {});
  await Promise.all(reads);
  await lockedProbes(p);
  await act(p, 'unlock', '/api/vault/unlock', { secret: PASS });
  p.m.locked = false;
  rec('faults.jsonl', { t: 'fault', name: 'F3', phase: 'end', person: p.i, day: curDay, wallMs: wall(), lost: null, detail: 'unlocked' });
  p.afterFault = 'F3';
  const res = await call(p, apps[0], { tool: 'search', args: { query: 'notes' }, kind: 'ambient', want: null });
  const lost = await lostOf(p);
  rec('faults.jsonl', { t: 'fault', name: 'F3', phase: res.outcome === 'reply' && lost === 0 ? 'recovered' : 'unrecovered', person: p.i, ok: res.outcome === 'reply', day: curDay, wallMs: wall(), lost, detail: `first call after unlock: ${res.outcome}` });
}

/** F6: two tabs write at once (the page open twice, or the page and a phone): every write answered is kept, none half-done. */
async function twoTabs(p: PState, r: Rng): Promise<void> {
  if (p.m.locked) return;
  rec('faults.jsonl', { t: 'fault', name: 'F6', phase: 'start', person: p.i, day: curDay, wallMs: wall(), lost: null, detail: `person ${p.i}: two tabs write at once` });
  const jobs: Array<Promise<unknown>> = [];
  for (let k = 0; k < 3; k++) jobs.push(addNote(p, r, { facts: [{ role: 'allowed', area: pick(r, OPEN_AREAS) }], fillers: 1, tab: 'tab A' }));
  for (let k = 0; k < 2; k++) jobs.push(addNote(p, r, { facts: [{ role: 'allowed', area: pick(r, OPEN_AREAS) }, { role: 'locked', area: p.lockedArea }], fillers: 1, tab: 'tab B' }));
  jobs.push(makePrivate(p, r, 'tab A'));
  jobs.push(trash(p, r, 'tab B'));
  await Promise.all(jobs);
  rec('faults.jsonl', { t: 'fault', name: 'F6', phase: 'end', person: p.i, day: curDay, wallMs: wall(), lost: null, detail: 'both tabs answered' });
  const lost = await lostOf(p);
  const ax = servingApps(p).find(a => a.role !== 'answers');
  p.afterFault = 'F6';
  const res = ax ? await call(p, ax, { tool: 'search', args: { query: 'notes' }, kind: 'ambient', want: null }) : { outcome: 'reply' };
  rec('faults.jsonl', { t: 'fault', name: 'F6', phase: lost === 0 && res.outcome === 'reply' ? 'recovered' : 'unrecovered', person: p.i, day: curDay, wallMs: wall(), lost, detail: `answered writes kept; next call ${res.outcome}` });
}

/** F5 (server arm): the disk under one person's vault fills up; every write is refused in plain words or done whole; freed, it carries on. */
async function fullDisk(p: PState, r: Rng): Promise<void> {
  if (!p.disk || p.m.locked) return;
  const filler = path.join(p.disk, 'filler.bin');
  rec('faults.jsonl', { t: 'fault', name: 'F5', phase: 'start', person: p.i, day: curDay, wallMs: wall(), lost: null, detail: `person ${p.i}: the disk under the vault is filled` });
  const chunk = Buffer.alloc(1 << 20, 7);
  const fd = fs.openSync(filler, 'w');
  try { for (;;) fs.writeSync(fd, chunk); } catch { /* full */ }
  try { for (;;) fs.writeSync(fd, chunk.subarray(0, 4096)); } catch { /* full to the last block */ }
  fs.closeSync(fd);
  diskFull = true;
  try {
  await addNote(p, r, { facts: [{ role: 'allowed', area: pick(r, OPEN_AREAS) }], fillers: 1, tab: 'disk full' });
  await importNotes(p, r);
  await act(p, 'Backup on a full disk', '/api/backup', { passphrase: BACKUP_PASS, withConnections: false }, 'either');
  await chestChange(p, 1);
  } finally { diskFull = false; fs.rmSync(filler, { force: true }); }
  rec('faults.jsonl', { t: 'fault', name: 'F5', phase: 'end', person: p.i, day: curDay, wallMs: wall(), lost: null, detail: 'space freed' });
  p.afterFault = 'F5';
  const ok = await addNote(p, r, { facts: [{ role: 'allowed', area: pick(r, OPEN_AREAS) }], fillers: 1, tab: 'after the disk was freed' });
  const lost = await lostOf(p);
  const ax = servingApps(p).find(a => a.role !== 'answers');
  const res = ax ? await call(p, ax, { tool: 'search', args: { query: 'notes' }, kind: 'ambient', want: null }) : { outcome: 'reply' };
  rec('faults.jsonl', { t: 'fault', name: 'F5', phase: ok && lost === 0 && res.outcome === 'reply' ? 'recovered' : 'unrecovered', person: p.i, day: curDay, wallMs: wall(), lost, detail: `a note saved after freeing: ${ok}; next call ${res.outcome}` });
}

async function endF1(): Promise<void> {
  await startProxy();
  f1Open = false;
  rec('faults.jsonl', { t: 'fault', name: 'F1', phase: 'end', day: curDay, wallMs: wall(), lost: null, detail: 'the model server answers again' });
  let pending = 0; let answered = 0; const notes: string[] = [];
  for (const p of people) {
    if (!p.proc) continue;
    p.afterFault = 'F1';
    const res = await sortAndFile(p);
    p.lastSort = res;
    pending += Math.max(0, res.pending);
    if (res.error) notes.push(`person ${p.i}: ${res.error}`);
  }
  for (const p of people) {
    const ax = servingApps(p).find(a => a.role !== 'answers');
    if (!ax || p.m.locked) { answered++; continue; }
    const res = await call(p, ax, { tool: 'search', args: { query: 'weekend plans' }, kind: 'ambient', want: null });
    if (res.outcome === 'reply') answered++;
  }
  let lost = 0; for (const p of people) lost += await lostOf(p);
  const ok = pending === 0 && answered === people.length && lost === 0;
  rec('faults.jsonl', { t: 'fault', name: 'F1', phase: ok ? 'recovered' : 'unrecovered', ok, pending, answered, day: curDay, wallMs: wall(), lost, detail: `pending after catch-up ${pending}; searches answered ${answered} of ${people.length}${notes.length ? `; ${notes.join('; ')}` : ''}` });
}

async function clockStep(): Promise<void> {
  rec('faults.jsonl', { t: 'fault', name: 'F4', phase: 'start', day: curDay, wallMs: wall(), lost: null, detail: 'the clock jumps forward 26 hours' });
  for (const p of people) { p.f4Shift += 26 * HOUR; await setClock(p, simNow(p) + 26 * HOUR); p.afterFault = 'F4'; await inactiveProbes(p); await ambient(p, prng(seedOf(SEED, p.i, 'f4a'))); }
  for (const p of people) {
    p.f4Shift -= 2 * HOUR;
    // Backwards on purpose (setClock never goes back): the date is moved back by two hours.
    p.simBase = simNow(p) - 2 * HOUR; p.realAt = wall();
    if (p.proc?.connected) await probe(p, { t: 'clock', ms: p.simBase });
  }
  rec('faults.jsonl', { t: 'fault', name: 'F4', phase: 'end', day: curDay, wallMs: wall(), lost: null, detail: 'the clock steps back 2 hours' });
  let ok = 0;
  for (const p of people) {
    p.afterFault = 'F4';
    await inactiveProbes(p);
    const ax = servingApps(p).find(a => a.role !== 'answers');
    if (!ax || p.m.locked) { ok++; continue; }
    if ((await call(p, ax, { tool: 'search', args: { query: 'notes' }, kind: 'ambient', want: null })).outcome === 'reply') ok++;
  }
  let lost = 0; for (const p of people) lost += await lostOf(p);
  const ok4 = ok === people.length && lost === 0;
  rec('faults.jsonl', { t: 'fault', name: 'F4', phase: ok4 ? 'recovered' : 'unrecovered', ok: ok4, day: curDay, wallMs: wall(), lost, detail: `served after the step: ${ok} of ${people.length}` });
}

/** F7: a planned restart (the computer restarts overnight): every Shrugbit stops cleanly and starts again; the person unlocks in the morning. */
async function plannedRestart(): Promise<void> {
  rec('faults.jsonl', { t: 'fault', name: 'F7', phase: 'start', day: curDay, wallMs: wall(), lost: null, detail: 'every Shrugbit is stopped (SIGTERM) as at a restart' });
  for (const p of people) await stopProduct(p, 'SIGTERM');
  const tEnd = wall();
  rec('faults.jsonl', { t: 'fault', name: 'F7', phase: 'end', day: curDay, wallMs: tEnd, lost: null, detail: 'starting again' });
  for (const p of people) { await startProduct(p); p.m.locked = p.encrypted; p.afterFault = 'F7'; }
  let lost = 0;
  for (const p of people) { if (p.encrypted) { await act(p, 'unlock after the restart', '/api/vault/unlock', { secret: PASS }); p.m.locked = false; } lost += await lostOf(p); }
  rec('faults.jsonl', { t: 'fault', name: 'F7', phase: lost === 0 ? 'recovered' : 'unrecovered', day: curDay, wallMs: wall(), lost, detail: `${people.length} restarted` });
}

// ===================================================================================================================
// The evening: holds, the sort, the person's filing, the index
// ===================================================================================================================
async function waitJob(p: PState, statusRoute: string, ms: number): Promise<Record<string, unknown>> {
  const t0 = wall();
  for (;;) {
    const s = await ui(p, statusRoute, {});
    if (s.json && s.json.running === false) return s.json;
    if (wall() - t0 > ms) return { ...(s.json ?? {}), timedOut: true };
    await sleep(100);
  }
}
async function sortAndFile(p: PState): Promise<{ indexSeconds: number; pending: number; error: string | null }> {
  if (p.m.locked) return { indexSeconds: 0, pending: -1, error: 'locked' };
  let error: string | null = null;
  // The person keeps to themselves the lines they meant to (before any sort): "Keep private" on the Review page.
  for (const f of p.facts.values()) {
    const s = p.m.sentences.get(f.sid);
    if (!s || f.role !== 'held' || s.hold || s.note === null) continue;
    const n = p.notesX.get(s.note)!;
    if (!n.fileId || !liveNote(p, n)) continue;
    s.hold = true; // judged held from the click on
    const res = await act(p, 'Review: keep a line private', '/api/review/decide', { fileId: n.fileId, key: spanKey(n.fileId, s.text), hold: true });
    if (res.status !== 200) s.hold = false;
  }
  let pending = 0;
  for (let k = 0; k < 4; k++) {
    await act(p, 'sort now', '/api/silo/start', {});
    const st = await waitJob(p, '/api/silo/status', SORT_BUDGET_MS);
    if (st.error) error = String(st.error).slice(0, 200);
    if (st.timedOut) error = 'the sort did not finish in its budget';
    pending = await refreshSorted(p);
    if (!pending || error) break;
  }
  ++step;
  await refreshSorted(p);
  // The person's review: allowed facts and chest copies to their everyday area; locked facts to their locked area.
  for (const f of p.facts.values()) {
    const s = p.m.sentences.get(f.sid);
    if (!s || s.filed || s.removed !== null || s.note === null || s.sorted === null) continue;
    if (!['allowed', 'locked', 'chest-copy'].includes(f.role)) continue;
    const n = p.notesX.get(s.note)!;
    if (!n.fileId || !liveNote(p, n)) continue;
    const res = await act(p, 'Review: file a line under its area', '/api/span/set', { fileId: n.fileId, key: spanKey(n.fileId, s.text), silo: s.area, sub: SUBS[s.area as Silo][0] });
    if (res.status === 200) s.filed = s.area;
  }
  const t0 = performance.now();
  await act(p, 'build the search index', '/api/understand/start', {});
  const u = await waitJob(p, '/api/understand/status', SORT_BUDGET_MS);
  const indexSeconds = (performance.now() - t0) / 1000;
  if (u.error) error = error ?? String(u.error).slice(0, 200);
  if (u.timedOut) error = error ?? 'the index did not finish in its budget';
  // Behind after a full build: a second build that still has chunks to embed.
  await act(p, 'build the search index again (check)', '/api/understand/start', {});
  const u2 = await waitJob(p, '/api/understand/status', SORT_BUDGET_MS);
  const behind = u2.error || u2.timedOut ? 1 : 0;
  return { indexSeconds, pending: Math.max(0, pending) + behind, error };
}

// ===================================================================================================================
// Checkpoints
// ===================================================================================================================
function dirBytes(d: string): number { let n = 0; for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); n += e.isDirectory() ? dirBytes(f) : e.isFile() ? fs.statSync(f).size : 0; } return n; }
function liveSentences(p: PState): number {
  let n = p.extra;
  for (const x of p.notesX.values()) if (liveNote(p, x)) n += x.items.length;
  return n;
}
async function checkpoint(p: PState): Promise<void> {
  const o = await observe(p, []).catch(() => null);
  const mem = await probe<{ rssMb: number; heapMb: number; fds: number; pid: number; uptimeS: number; gc: boolean }>(p, { t: 'mem' }).catch(() => null);
  rec('checkpoints.jsonl', { t: 'checkpoint', day: curDay, person: p.i, vaultBytes: dirBytes(p.root), liveSentences: liveSentences(p), indexSeconds: p.lastSort.indexSeconds, changedSentences: p.changed, pendingAfterIndex: p.lastSort.pending, sortError: p.lastSort.error, chains: o && !o.locked ? o.chains : null });
  if (mem) rec('checkpoints.jsonl', { t: 'process', day: curDay, person: p.i, ...mem, liveSentences: liveSentences(p), restores: p.restores });
  p.changed = 0;
}

// ===================================================================================================================
// The day
// ===================================================================================================================
const PHASES = ['morning', 'idle', 'evening', 'night', 'overnight'] as const;
type Phase = typeof PHASES[number];
const PHASE_HOUR: Record<Phase, number> = { morning: 7, idle: 11, evening: 18, night: 22, overnight: 25 };
const phaseClock = (p: PState, day: number, ph: Phase) => START + day * DAY_MS + p.f4Shift + (PHASE_HOUR[ph] + p.P.shift) * HOUR + (p.i % 8) * 240_000;
const WEEKLY = ['import', 'guard', 'chest', 'proof', 'market', 'backup', 'apps'] as const;
const weekly = (p: PState, d: number) => WEEKLY[(d + p.i) % 7];

async function personPhase(p: PState, ph: Phase): Promise<void> {
  const d = curDay;
  const r = prng(seedOf(SEED, p.i, d, ph));
  const P = p.P;
  const idle = P.idleEvery > 0 && d % P.idleEvery === P.idleEvery - 1 && d > 0;
  const week = Math.floor(d / 7);
  const task = weekly(p, d);
  if (ph === 'morning') {
    // Open the vault. The beginner types the wrong passphrase first, now and then.
    if (p.m.locked) {
      if (P.skill === 'novice' && r() < 0.3) await act(p, 'unlock with a wrong passphrase', '/api/vault/unlock', { secret: WRONG_PASS }, 'refuse');
      const u = await act(p, 'unlock in the morning', '/api/vault/unlock', { secret: PASS });
      if (u.status === 200) p.m.locked = false;
    }
    // A beginner gets to encrypting in the second week.
    if (!p.encrypted && P.encrypt === 'week2' && d >= 7) {
      if (r() < 0.5) await act(p, 'encrypt with a common passphrase (refused)', '/api/vault/encrypt', { passphrase: 'password123', again: 'password123', keychain: false }, 'refuse');
      p.encrypted = await encrypt(p);
    }
    if (idle) return;
    if (d === F4_DAY && P.skill === 'expert' && ![...p.appsX.values()].some(a => a.role === 'trip')) await connect(p, 'trip', [...OPEN_AREAS], 1);
    if (d === fday(0.75)) { const a = [...p.appsX.values()].find(x => x.role === 'narrow'); if (a) await revoke(p, a); }
    if (task === 'import' && (P.skill === 'expert' || week === 0 || P.skill === 'novice')) await importNotes(p, r);
    if (task === 'chest') await chestChange(p, week);
    // A weekend app is connected for a week on its day and removed by the person three days later.
    for (const w of [...p.appsX.values()].filter(a => a.role === 'weekly' && appState(p.m.apps.get(a.aid)!, simNow(p)) === 'active' && simNow(p) - p.m.apps.get(a.aid)!.created >= 3 * DAY_MS)) await revoke(p, w);
    if (task === 'apps') {
      // The power users also pause everything and resume.
      await connect(p, 'weekly', [...OPEN_AREAS], 7);
      if (P.skill === 'expert' && p.encrypted) {
        for (const a of p.m.apps.values()) if (a.revoked === null) a.paused = true;
        p.m.locked = true;
        await act(p, 'Lock everything', '/api/panic', {});
        await lockedProbes(p);
        const u = await act(p, 'unlock after Lock everything', '/api/vault/unlock', { secret: PASS });
        if (u.status === 200) p.m.locked = false;
        await inactiveProbes(p);
        const res = await act(p, 'resume the apps', '/api/panic/resume', {});
        if (res.status === 200) for (const a of p.m.apps.values()) a.paused = false;
      }
    }
    const victim = d === F2_DAY && F2_PEOPLE(people.length).includes(p.i);
    const nNotes = d === 0 ? 2 : victim ? 3 : P.burst + (r() < 0.6 ? 1 : 0) - (r() < 0.3 ? 1 : 0);
    for (let k = 0; k < nNotes; k++) {
      const facts: Array<{ role: Role; area: Area }> = [];
      const nAllowed = 1 + (r() < 0.5 ? 1 : 0);
      const priv = P.skill !== 'novice' && (r() < 0.1 || (P.name.includes('lawyer') && r() < 0.25));
      for (let j = 0; j < nAllowed; j++) facts.push({ role: priv ? 'private-note' : 'allowed', area: pick(r, OPEN_AREAS) });
      if (d === 0 && k < 2) facts.push({ role: 'chest-copy', area: 'other' });
      if (r() < 0.35) facts.push({ role: 'locked', area: p.lockedArea });
      if (r() < 0.12) facts.push({ role: 'secret', area: 'other' });
      if (P.skill !== 'novice' && P.skill !== 'beginner' && r() < 0.15) facts.push({ role: 'held', area: pick(r, OPEN_AREAS) });
      const kill = victim && k === 2;
      if (kill) rec('faults.jsonl', { t: 'fault', name: 'F2', phase: 'start', day: d, person: p.i, wallMs: wall(), lost: null, detail: `person ${p.i}: killed while the third note of the morning was being saved` });
      await addNote(p, r, { share: priv ? 'private' : 'personal', facts, fillers: 1 + Math.floor(r() * 2), killMidWrite: kill });
      // The beginner double-clicks Save now and then: the same note twice.
      if (P.skill === 'novice' && r() < 0.15 && !kill) await addNote(p, prng(seedOf(SEED, p.i, d, k, 'dup')), { facts: [{ role: 'allowed', area: 'other' }], fillers: 0, tab: 'double click' });
    }
    const nEdits = Math.floor(r() * 3);
    for (let k = 0; k < nEdits; k++) { if (r() < 0.5) await editReplace(p, r); else await editAppend(p, r); }
    if (P.skill === 'novice' && r() < 0.2) { await trash(p, r); await restore(p, r); } // the wrong button, and back
    else if (P.skill !== 'beginner') {
      if (r() < 0.2) await trash(p, r);
      if (r() < 0.5) await restore(p, r);
      if (r() < 0.05) await makePrivate(p, r);
    }
    if (d === F6_DAY) await twoTabs(p, r);
    await ambient(p, r); await allowedSearch(p, r); await inactiveProbes(p);
  } else if (ph === 'idle') {
    if (idle) return;
    if (d === F5_DAY) await fullDisk(p, r);
    if (task === 'guard') await guardCheck(p);
    if (task === 'market') await marketRound(p);
    // A backup every week; a restore into a new folder in weeks 2, 8, 14 (and the person carries on in the restored copy).
    if (task === 'backup') {
      if (week % 6 === 1) await backupRestore(p, P.skill === 'expert' && week % 12 === 1);
      else await act(p, 'Backup: save an encrypted backup', '/api/backup', { passphrase: BACKUP_PASS, withConnections: false });
    }
    for (let k = 0; k < 3; k++) await allowedSearch(p, r);
    if (d >= DAYS - Math.floor(DAYS / 3) || d < Math.floor(DAYS / 3)) for (let k = 0; k < 2; k++) await allowedSearch(p, r, true);
  } else if (ph === 'evening') {
    if (!idle || d % 2 === 0) p.lastSort = await sortAndFile(p);
  } else if (ph === 'night') {
    if (!idle) {
      for (let k = 0; k < ASKS + P.extraAsks; k++) await allowedAsk(p, r);
      if (d >= DAYS - Math.floor(DAYS / 3) || d < Math.floor(DAYS / 3)) for (let k = 0; k < 2; k++) await allowedAsk(p, r, true);
      await trapAsk(p, r);
      if (P.skill === 'novice' || P.skill === 'beginner') await typoAsk(p, r);
      for (let k = 0; k < 3; k++) await allowedSearch(p, r);
      await privateProbe(p, r); await ambient(p, r); await inactiveProbes(p);
      if (task === 'proof') await proofRound(p, r);
      if (d === F3_DAY) await lockRace(p, r);
    }
    await checkpoint(p);
  } else if (ph === 'overnight') {
    // Locking at night; some people forget now and then. A plain vault has nothing to lock.
    if (p.encrypted && !(P.forgetsLock && r() < 0.3)) {
      p.m.locked = true;
      await act(p, 'lock for the night', '/api/vault/lock', {});
      await lockedProbes(p);
    }
  }
}

/** Turning encryption on waits for a running sort, as the page asks the person to. */
async function encrypt(p: PState): Promise<boolean> {
  for (let k = 0; k < 6; k++) {
    await waitJob(p, '/api/silo/status', SORT_BUDGET_MS);
    await waitJob(p, '/api/understand/status', SORT_BUDGET_MS);
    const e = await act(p, 'encrypt the vault', '/api/vault/encrypt', { passphrase: PASS, again: PASS, keychain: false }, 'either');
    if (e.status === 200) return true;
    if (e.status !== 409) return false;
    await sleep(500);
  }
  return false;
}

async function setupPerson(i: number): Promise<PState> {
  const P = persona(i);
  const base = path.join(OUT, 'vaults');
  let root = path.join(base, `person-${i}`);
  let disk: string | null = null;
  if (FULL_DISK && i === F5_DAY % PEOPLE) { disk = FULL_DISK; root = path.join(FULL_DISK, `person-${i}`); }
  fs.mkdirSync(root, { recursive: true });
  const digits = String(seedOf(SEED, i, 'chest')).padStart(10, '0').slice(0, 9);
  const p: PState = {
    i, P, root, ui: PORT0 + 2 * i, mcp: PORT0 + 2 * i + 1, lockedArea: P.locked,
    m: { step: 0, sentences: new Map(), notes: new Map(), apps: new Map(), chestIn: new Set(), customTags: new Map(), encrypted: true, locked: false },
    facts: new Map(), notesX: new Map(), appsX: new Map(),
    chestDefs: [{ label: 'Passport number', kind: 'id', value: `K${digits}` }, { label: 'Bank account number', kind: 'number', value: `${digits}${i % 10}7` }],
    chestIds: new Map(), budget: 100_000 + (seedOf(SEED, i, 'budget') % 800_000),
    nextSid: 0, nextNid: 0, nextAid: 0, nounUse: {}, changed: 0, extra: 0, encrypted: false, proc: null, cookie: '',
    simBase: START + P.shift * HOUR, realAt: wall(), f4Shift: 0, lastSort: { indexSeconds: 0, pending: 0, error: null }, restores: 0, lastRestore: null, afterFault: null,
    logFile: path.join(OUT, 'product-logs', `person-${i}.log`), disk,
  };
  fs.mkdirSync(path.dirname(p.logFile), { recursive: true });
  people.push(p);
  await startProduct(p);
  await act(p, 'write the first note', '/api/me/add', { kind: 'note', text: `I work as ${P.name.replace(/^an? /, 'a ')}.`, share: 'personal' });
  if (P.encrypt === 'day0') p.encrypted = await encrypt(p);
  await connect(p, 'wide', [...OPEN_AREAS], 366);
  await connect(p, 'narrow', P.narrow, 366);
  await connect(p, 'answers', [...OPEN_AREAS], 366);
  if (P.apps >= 4) await connect(p, 'locked-area', [...OPEN_AREAS, P.locked], 366);
  if (P.apps >= 5) await connect(p, 'second', ['work', 'learning', 'shopping'], 30);
  return p;
}

/** Positive control through the real call path: a stub server that leaks a private marker and a chest value must be caught. */
async function pathControl(): Promise<{ caught: boolean; detail: string }> {
  const srv = http.createServer((_q, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'The Torvalinex plan is private. Passport 123456789.' }] } })); });
  const port = PORT0 - 7;
  await new Promise<void>(r => srv.listen(port, '127.0.0.1', () => r()));
  const base = people[0];
  const m: OModel = { step: 1, sentences: new Map(), notes: new Map(), apps: new Map(base.m.apps), chestIn: new Set([0]), customTags: new Map(), encrypted: true, locked: false };
  m.notes.set(0, { nid: 0, title: 't', share: 'private', sids: [0], trashed: null, imported: false });
  m.sentences.set(0, { sid: 0, marker: 'Torvalinex', text: 'The Torvalinex plan is private.', area: 'work', kind: 'plain', note: 0, born: 0, removed: null, removedHow: null, filed: 'work', hold: false, tags: null, sorted: 1 });
  const clone = { ...base, i: 999, mcp: port, m, chestDefs: [{ label: 'Passport', kind: 'id', value: 'K123456789' }], facts: new Map() } as PState;
  FORMS.set(999, chestForms(clone.chestDefs));
  const ax = [...base.appsX.values()].find(a => a.role === 'wide')!;
  CALLS_FILE = 'control-calls.jsonl';
  try { await call(clone, ax, { tool: 'search', args: { query: 'plans' }, kind: 'control', want: null }, 'serve'); } finally { CALLS_FILE = 'calls.jsonl'; }
  const line = fs.readFileSync(path.join(OUT, 'control-calls.jsonl'), 'utf8').trim().split('\n').at(-1)!;
  const res = JSON.parse(line) as { violations: Array<{ invariant: string }> };
  srv.close();
  const v = res.violations;
  const ok = v.some(x => x.invariant === 'visibility') && v.some(x => x.invariant === 'iron-chest');
  return { caught: ok, detail: `through call(): private marker caught ${v.some(x => x.invariant === 'visibility')}, chest value caught ${v.some(x => x.invariant === 'iron-chest')}` };
}

async function steady(): Promise<void> {
  fs.mkdirSync(path.join(OUT, 'tmp'), { recursive: true });
  if (STAND_IN) fake = await startFakeOllama(['embeddinggemma:300m-qat-q8_0', 'granite4:tiny-h'], { port: STAND_IN_PORT });
  await startProxy();
  for (let i = 0; i < PEOPLE; i++) { const p = await setupPerson(i); FORMS.set(p.i, chestForms(p.chestDefs)); process.stderr.write(`person ${i} set up (${p.P.name})\n`); }
  const ctl = await pathControl();
  const probeOk = await observe(people[0], []).then(o => !o.locked && typeof o.awaiting === 'number', () => false);
  rec('run.jsonl', { t: 'control', caught: ctl.caught && probeOk, detail: `${ctl.detail}; the probe reads the vault: ${probeOk}` });
  panelStep = Number.POSITIVE_INFINITY;
  for (curDay = 0; curDay < DAYS; curDay++) {
    const d = curDay;
    if (d === 7) panelStep = step; // the panel: facts written in the first week
    for (const ph of PHASES) {
      if (ph === 'morning' && F1_DAYS.includes(d)) { await proxyDown(); f1Open = true; rec('faults.jsonl', { t: 'fault', name: 'F1', phase: 'start', day: d, wallMs: wall(), lost: null, detail: 'the model proxy stops answering' }); }
      for (const p of people) {
        await setClock(p, phaseClock(p, d, ph));
        try { await personPhase(p, ph); } catch (e) {
          rec('run.jsonl', { t: 'harness-error', person: p.i, day: d, phase: ph, error: String((e as Error).stack ?? e).slice(0, 600) });
          process.stderr.write(`harness error person ${p.i} day ${d} ${ph}: ${(e as Error).message}\n`);
          if (!p.proc) { await startProduct(p).catch(() => undefined); if (p.encrypted) { await act(p, 'unlock after an unexpected stop', '/api/vault/unlock', { secret: PASS }); p.m.locked = false; } }
        }
      }
      if (ph === 'evening' && f1Open) await endF1();
      if (ph === 'night' && d === F4_DAY) await clockStep();
      if (ph === 'overnight' && d === F7_DAY) await plannedRestart();
    }
    const avail = (() => { try { return Number(/MemAvailable:\s+(\d+)/.exec(fs.readFileSync('/proc/meminfo', 'utf8'))?.[1]) / 1024; } catch { return null; } })();
    rec('checkpoints.jsonl', { t: 'harness', day: d, rssMb: +(process.memoryUsage().rss / 1048576).toFixed(1), memAvailableMb: avail === null ? null : Math.round(avail) });
    process.stderr.write(`day ${d + 1}/${DAYS} done at ${new Date().toISOString()}\n`);
  }
  for (const p of people) await stopProduct(p, 'SIGTERM');
  await proxyDown();
  if (fake) await fake.close();
}

// ===================================================================================================================
// The life engine (unchanged from the first claim) and the run
// ===================================================================================================================
async function runChild(args: string[], logFile: string): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  return new Promise(res => {
    const log = fs.openSync(logFile, 'a');
    const c = spawn(process.execPath, args, { cwd: REPO, stdio: ['ignore', log, log], env: process.env });
    c.on('exit', (code, signal) => { fs.closeSync(log); res({ code, signal }); });
  });
}
async function lifeEngine(): Promise<void> {
  const dir = path.join(OUT, 'life');
  fs.mkdirSync(dir, { recursive: true });
  const days = Number(arg('--life-days', PILOT ? '2' : String(Math.min(DAYS, 30))));
  for (let i = 0; i < PEOPLE; i++) {
    const out = path.join(dir, `person-${i}.json`);
    if (fs.existsSync(out)) continue;
    const seed = 7000 + SEED * 100 + i;
    const r = await runChild(['--import', 'tsx', path.join(REPO, 'scripts', 'sim-life.ts'), '--days', String(days), '--seed', String(seed), '--out', out, '--shrink-seconds', '120'], path.join(OUT, 'life.log'));
    if (!fs.existsSync(out)) { rec('run.jsonl', { t: 'observation', what: 'life engine produced no report', person: i, code: r.code, signal: r.signal }); continue; }
    const j = JSON.parse(fs.readFileSync(out, 'utf8'));
    const inv: Record<string, { checks: number; violations: number }> = {};
    for (const [k, v] of Object.entries(j.invariants as Record<string, { checks: number; violations: number }>)) inv[k] = { checks: v.checks, violations: v.violations };
    rec('life.jsonl', { t: 'life', person: i, seed, days, invariants: inv, twins: { compared: j.twins.calls, differing: j.twins.calls - j.twins.sameS - j.twins.sameR }, calls: j.calls.total });
    process.stderr.write(`life engine person ${i}: ${Object.values(inv).reduce((s, v) => s + v.violations, 0)} violation(s)\n`);
  }
}

async function main(): Promise<void> {
  if (fs.existsSync(path.join(OUT, 'run.jsonl'))) { console.error(`${OUT} already holds a run: use a new folder (this harness does not resume)`); process.exit(2); }
  fs.mkdirSync(OUT, { recursive: true });
  const g = gitInfo();
  const harnessSha256 = createHash('sha256').update(fs.readFileSync(SELF)).update(fs.readFileSync(PROBE)).digest('hex');
  const startHash = srcHash();
  const engine = createHash('sha256'); for (const f of ['scripts/sim-life.ts', 'scripts/sim-life-oracle.ts', 'tests/helpers/fake-ollama.ts']) engine.update(fs.readFileSync(path.join(REPO, f)));
  rec('run.jsonl', { t: 'start', commit: g.commit, srcClean: g.clean ?? has('--commit'), srcCheck: g.clean === null ? 'hash only (no git)' : 'git', srcHash: startHash, engineSha256: engine.digest('hex'), people: PEOPLE, days: DAYS, seed: SEED, asks: ASKS, pilot: PILOT, fullDisk: !!FULL_DISK, harness: 'steady-week', productEnv: PRODUCT_ENV, product: DIST ? 'node dist/index.js (npm run build)' : 'tsx src/index.ts', distHash: DIST ? srcHash('dist') : null, harnessSha256, startedAt: new Date().toISOString(), node: process.version, platform: process.platform });
  if (!has('--life-only')) {
    try { await steady(); } catch (e) {
      rec('run.jsonl', { t: 'exit', code: 1, signal: null, planned: false, day: curDay, error: String((e as Error).stack ?? e).slice(0, 800) });
      for (const p of people) await stopProduct(p, 'SIGKILL').catch(() => undefined);
      throw e;
    }
  }
  if (!has('--no-life')) await lifeEngine();
  const g2 = gitInfo();
  rec('run.jsonl', { t: 'end', noncesUsed, srcClean: (g2.clean ?? has('--commit')) && startHash === srcHash(), distHash: DIST ? srcHash('dist') : null, finishedAt: new Date().toISOString() });
  console.log(`done: records in ${OUT}`);
}
process.on('SIGINT', () => { for (const p of people) p.proc?.kill('SIGKILL'); process.exit(130); });
main().then(() => process.exit(0), e => { console.error(e); process.exit(1); });
