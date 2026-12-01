// Audit fixes of 2026-11-19, lane ask-search: what the Ask page tells the person, run with the page's own script on real answers.
//  ASK-04  with an allowed model server on another machine, the page never says "on this Mac" or "Nothing left this Mac".
//  ASK-05  an answer that failed the check against the notes is marked "not checked".
//  ASK-06  a question held because it holds an Iron Chest item says so, not "That is not in your notes".
//  D-ASK-A a sentence held for invisible characters stays held, and the page says so plainly when the answer is not found.
import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { buildIndex } from '../src/understand/indexer.js';
import { askNotes, type Answer } from '../src/understand/ask.js';
import { deviceScope } from '../src/understand/retrieve.js';
import { resetInteractive, type Endpoint } from '../src/understand/ollama.js';
import { renderAsk, type AskView } from '../src/ui/ask.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { runPage } from './helpers/page-vm.js';
import { keepEnv } from './helpers/env.js';

const restoreEnv = keepEnv(['SHRUGBIT_OLLAMA_URL', 'SHRUGBIT_ANSWER_MODE']);
let fake: FakeOllama;
let ep: Endpoint;
const roots: string[] = [];
const vault = (tag: string) => { const r = fs.mkdtempSync(path.join(os.tmpdir(), `fix-ask-page-${tag}-`)); roots.push(r); return r; };
const ask = (root: string, q: string): Promise<Answer> => { resetInteractive(); return askNotes(root, q, { allow: deviceScope(ep), audience: 'owner', ep }); };
const add = (root: string, text: string) => addItem({ kind: 'note', text, share: 'personal', created: '2026-11-01T09:00:00Z', now: '2026-11-01T09:00:00Z' }, root);
const view = (o: Partial<AskView> = {}): AskView => ({ reachable: true, endpointUrl: fake.url, endpointLocal: true, embedModel: 'mxbai-embed-large', notesModel: 'granite4:tiny-h', installed: [], loaded: [], chunks: 1, noted: 0, files: 1, lastRun: null, running: false, sampleLoaded: false, practice: false, sensitive: [], answersOn: true, ...o });
/** Presses Ask on the page with `answer` as the server's reply; returns the answer area and the text shown while waiting. */
async function press(v: AskView, answer: () => Promise<unknown>): Promise<{ out: string; waiting: string }> {
  let release: (x: unknown) => void = () => {};
  const held = new Promise(r => { release = r; });
  const pg = runPage(renderAsk(v, 'n0nce'), { api: async p => { if (p !== '/api/ask') return {}; await held; return JSON.parse(JSON.stringify(await answer())); } });
  const pressed = pg.el('ask').listeners.submit[0]({ preventDefault() {}, target: { q: { value: 'q' } } });
  await pg.settle();
  const waiting = String(pg.el('answer').innerHTML);
  release(undefined);
  await pressed;
  await pg.settle();
  return { out: String(pg.el('answer').innerHTML), waiting };
}

beforeAll(async () => {
  fake = await startFakeOllama();
  ep = { url: fake.url, local: true, remoteAllowed: false };
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  delete process.env.SHRUGBIT_ANSWER_MODE;
});
afterAll(async () => { await fake.close(); restoreEnv(); for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
afterEach(() => { fake.answer = undefined; delete process.env.SHRUGBIT_ANSWER_MODE; });

describe('ASK-04: where the model runs', () => {
  let root: string;
  beforeAll(async () => { root = vault('where'); add(root, 'Swim kit goes in the blue bag, Oskar has pool on Thursday at 8:15.'); await buildIndex(root, { ep }); });
  it('an allowed server on another machine: the page names it and never says "on this Mac"', async () => {
    const remote = view({ endpointLocal: false, endpointUrl: 'http://192.168.1.40:11434' });
    const html = renderAsk(remote, 'n0nce');
    expect(html).not.toContain('Nothing leaves this Mac');
    const { out, waiting } = await press(remote, () => ask(root, 'When does Oskar have pool?'));
    expect(out).toContain('8:15');
    expect(waiting).not.toContain('on this Mac');
    expect(waiting).toContain('192.168.1.40:11434');
    expect(out).not.toContain('Nothing left this Mac');
    expect(out).toContain('Sent to 192.168.1.40:11434');
  });
  it('the server on this Mac: the page says so, as before', async () => {
    const { out, waiting } = await press(view(), () => ask(root, 'When does Oskar have pool?'));
    expect(waiting).toContain('Thinking on this Mac');
    expect(out).toContain('Nothing left this Mac');
  });
  it('an address cannot close the page script', () => {
    const html = renderAsk(view({ endpointLocal: false, endpointUrl: 'http://evil</script><script>x()</script>:1' }), 'n0nce');
    expect(html.match(/<\/script>/g)?.length).toBe(1);
  });
});

describe('ASK-05: an answer that failed the check is marked', () => {
  it('free mode, an invented amount: the owner sees it marked "not checked"; a checked answer has no mark', async () => {
    const root = vault('unchecked');
    add(root, 'The plumber who fixed my kitchen sink is Mr Haverstock, he charged me forty pounds.');
    await buildIndex(root, { ep });
    process.env.SHRUGBIT_ANSWER_MODE = 'free';
    fake.answer = () => 'Mr Haverstock charged 73 pounds [1].';
    const bad = await ask(root, 'what is the name of the plumber who fixed my kitchen sink?');
    expect(bad.verification?.ok).toBe(false);
    const { out } = await press(view(), async () => bad);
    expect(out).toContain('73');
    expect(out).toMatch(/not checked/i);
    delete process.env.SHRUGBIT_ANSWER_MODE;
    fake.answer = undefined;
    const good = await ask(root, 'what is the name of the plumber who fixed my kitchen sink?');
    expect(good.verification?.ok).toBe(true);
    expect((await press(view(), async () => good)).out).not.toMatch(/not checked/i);
  });
});

describe('ASK-06: a question held for an Iron Chest item', () => {
  it('the page says why nothing was searched, never "not in your notes", and no empty "Answered by"', async () => {
    const cr = vault('chest');
    encryptVault(cr, { keychain: false, passphrase: 'fix ask page chest passphrase, long enough 2290' });
    addChestItem({ label: 'Card', kind: 'account', value: '4539578763621486' }, cr);
    add(cr, 'I owe Quillborne forty dollars for the concert tickets.');
    const n = fake.received.length;
    const { out } = await press(view(), () => ask(cr, 'my card is 4539578763621486, what do I owe Quillborne?'));
    expect(fake.received.length).toBe(n);
    expect(out).toContain('Iron Chest');
    expect(out).not.toContain('That is not in your notes');
    expect(out).not.toContain('Answered by  in');
    expect(out).not.toContain('4539578763621486');
  });
});

describe('D-ASK-A: a sentence with a right-to-left mark stays held, and the page says so', () => {
  it('nothing of the held sentence reaches the model; the page explains the miss', async () => {
    const root = vault('rlm');
    add(root, 'موعد زيارة الطبيب يوم الخميس الساعة ٣‏.');
    await buildIndex(root, { ep });
    const before = fake.received.length;
    const a = await ask(root, 'متى موعد زيارة الطبيب؟');
    expect(a.notFound).toBe(true);
    expect(fake.received.slice(before).join('\n')).not.toContain('الخميس');
    expect(a.heldHidden).toBe(1);
    const { out } = await press(view(), async () => a);
    expect(out).toContain('invisible characters');
    expect(out).toContain('release');
  });
  it('an app is never told a held sentence is there', async () => {
    const root = vault('rlm-app');
    add(root, 'موعد زيارة الطبيب يوم الخميس الساعة ٣‏.');
    await buildIndex(root, { ep });
    resetInteractive();
    const a = await askNotes(root, 'متى موعد زيارة الطبيب؟', { allow: deviceScope(ep), audience: 'app', ep });
    expect(a.heldHidden).toBeUndefined();
  });
});
