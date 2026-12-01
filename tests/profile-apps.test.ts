// What an app gets from the approved profile through every tool, found by a live helpful agent (2026-09-29): search, fetch
// and ask saw only the notes, so an app that asked first was told "not in my notes" about facts get_context had given it.
// Reading apps now find, fetch and get answers from the profile; answers-only apps still get nothing from it.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault } from '../src/secure/vault-fs.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits, splitQuestion } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { SUBS } from '../src/context/silo.js';
import { analyzeVault } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { approveProfileFile, saveDraft } from '../src/profile/store.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';
import { setOnDeviceAnswers } from '../src/connect/answers-setting.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-profile-apps-'));
setOnDeviceAnswers(true, root); // the ask tool is offered only while the setting is on
const SEATS = 'I prefer window seats and morning flights.';
let fake: FakeOllama;
let R: Grant;
let A: Grant;
const prevUrl = process.env.SHRUGBIT_OLLAMA_URL;
const call = (g: Grant, method: string, params: Record<string, unknown> = {}) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any }>;
const tool = (g: Grant, name: string, args: Record<string, unknown> = {}) => call(g, 'tools/call', { name, arguments: args }).then(r => r.result);

beforeAll(async () => {
  resetRateLimits();
  fake = await startFakeOllama(['qwen3:1.7b']);
  process.env.SHRUGBIT_OLLAMA_URL = fake.url;
  addItem({ kind: 'note', text: 'Vault for the profile apps test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'profile apps test passphrase' });
  addItem({ kind: 'note', text: SEATS, share: 'personal' }, root);
  addItem({ kind: 'note', text: 'Our team ships on Thursdays after code review.', share: 'personal' }, root);
  for (const a of analyzeVault(root)) for (const s of a.spans) {
    if (s.text === SEATS) recordUser(root, a.file.id, s.key, { silo: 'style', sub: SUBS.style[0] });
    if (s.text.startsWith('Our team ships')) recordUser(root, a.file.id, s.key, { silo: 'work', sub: SUBS.work[0] });
  }
  saveDraft({ files: { 'about.md': `# About me\n\n- My sister Ana lives in Lisbon.\n- ${SEATS}\n`, 'preferences.md': '# Preferences\n\n- I prefer TypeScript over Python for side projects.\n' }, flags: [], held: [], model: 'test', created: new Date().toISOString() }, root);
  approveProfileFile('about.md', root);
  approveProfileFile('preferences.md', root);
  R = createGrant({ vendor: 'Reader app', kinds: [...KINDS], shares: ['personal'], silos: ['style', 'work'], allowAnswers: true }, root).grant;
  A = createGrant({ vendor: 'Answers app', kinds: [...KINDS], shares: ['personal'], silos: ['style', 'work'], mode: 'answers', allowAnswers: true }, root).grant;
}, 60_000);
afterAll(async () => {
  await fake?.close();
  if (prevUrl === undefined) delete process.env.SHRUGBIT_OLLAMA_URL; else process.env.SHRUGBIT_OLLAMA_URL = prevUrl;
});

describe('a reading app', () => {
  it('search finds the profile by its words and lists it first', async () => {
    const hit = await tool(R, 'search', { query: 'TypeScript side projects' });
    expect(hit.structuredContent.results[0]).toEqual({ id: 'profile/preferences.md', title: "The user's preferences (written by the user)", url: 'shrugbit://profile/preferences.md' });
    const all = await tool(R, 'search', { query: '' });
    expect(all.structuredContent.results.slice(0, 2).map((r: { id: string }) => r.id).sort()).toEqual(['profile/about.md', 'profile/preferences.md']);
    const none = await tool(R, 'search', { query: 'zeppelin' });
    expect(none.structuredContent.results.filter((r: { id: string }) => r.id.startsWith('profile/'))).toEqual([]);
  });
  it('fetch reads a profile file by that id; an unknown one is not found', async () => {
    const f = await tool(R, 'fetch', { id: 'profile/about.md' });
    expect(f.structuredContent.text).toContain('My sister Ana lives in Lisbon.');
    expect(f.structuredContent.metadata).toEqual({ kind: 'profile', written_by: 'the user' });
    expect((await tool(R, 'fetch', { id: 'profile/../../vault.md' })).isError).toBe(true);
  });
  it('ask answers from a profile line and cites the profile', async () => {
    const a = await tool(R, 'ask', { question: 'Where does my sister live?' });
    expect(a.structuredContent.notFound).toBe(false);
    expect(a.structuredContent.answer).toContain('Lisbon');
    expect(a.structuredContent.sources).toEqual([{ id: 'profile/about.md', title: 'About the user' }]);
  });
  it('get_context says what to follow, and does not repeat a note the profile already says', async () => {
    const text = (await tool(R, 'get_context')).content[0].text as string;
    expect(text).toContain('follow their rules and preferences');
    expect(text.split(SEATS).length - 1).toBe(1);
    expect(text).toContain('Our team ships on Thursdays');
  });
});

describe('questions with several parts', () => {
  it('are split at a second question or at "and" before a question word, and nowhere else', () => {
    // Later parts carry the first (2026-10-02): "their" points back, so it is what the part is about.
    expect(splitQuestion("What is the user's job, and on which day does their team ship?")).toEqual(["What is the user's job?", "on which day does their team ship? (About: What is the user's job?)"]);
    expect(splitQuestion('Where does my sister live? What do I code in?')).toEqual(['Where does my sister live?', 'What do I code in? (Asked together with: Where does my sister live?)']);
    expect(splitQuestion('Do I like tea and coffee?')).toEqual(['Do I like tea and coffee?']);
    expect(splitQuestion('What seats and flight times do I prefer?')).toEqual(['What seats and flight times do I prefer?']);
    expect(splitQuestion('Why? What?')).toEqual(['Why? What?']);
  });
  it('each part is answered on its own: one missing part no longer hides the other', async () => {
    const both = await tool(R, 'ask', { question: 'Where does my sister live, and which language do I prefer for side projects?' });
    expect(both.structuredContent.parts.length).toBe(2);
    expect(both.structuredContent.parts.every((p: { notFound: boolean }) => !p.notFound)).toBe(true);
    const half = await tool(R, 'ask', { question: 'Where does my sister live, and what race am I training for?' });
    expect(half.structuredContent.notFound).toBe(false);
    expect(half.structuredContent.parts[0].answer).toContain('Lisbon');
    expect(half.structuredContent.parts[1].notFound).toBe(true);
    // 2026-11-18: each part is named by its own question and the missing one is said plainly (was "2. NOT IN MY NOTES").
    expect(half.content[0].text).toMatch(/^1\. Where does my sister live\? .*Lisbon.*\n2\. what race am I training for\? Not known: NOT IN MY NOTES\.\nPart 2 could not be answered from the shared notes\.$/s);
  });
});

describe('an answers-only app', () => {
  it('reads no profile, and its answers do not use it either', async () => {
    const tools = (await call(A, 'tools/list')).result.tools.map((t: { name: string }) => t.name);
    expect(tools).not.toContain('search');
    expect(tools).not.toContain('fetch');
    const a = await tool(A, 'ask', { question: 'Where does my sister live?' });
    expect(a.structuredContent.notFound).toBe(true);
    expect(JSON.stringify(a)).not.toContain('Lisbon');
  });
});
