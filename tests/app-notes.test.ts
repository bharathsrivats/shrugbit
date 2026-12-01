// Notes for one app: a note for an AI app reaches that app only (through every tool), a feed note reaches no app, and
// nothing that must never be sent can be saved in the first place.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { encryptVault, writeText } from '../src/secure/vault-fs.js';
import { addChestItem } from '../src/chest/chest.js';
import { createGrant, loadGrants, type Grant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import { listAppNotes, notesForGrant, readFeedNote, saveAppNote } from '../src/profile/app-notes.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-app-notes-'));
let GPT: Grant, CLA: Grant, ANS: Grant, CUR: Grant;
const call = (g: Grant, method: string, params: Record<string, unknown> = {}) =>
  handleMcp({ jsonrpc: '2.0', id: 1, method, params }, { root, grant: loadGrants(root).find(x => x.id === g.id)!, surface: 'mcp-stdio' }) as Promise<{ result?: any }>;
// The whole reply: an answers-only connection gets an error instead of a context, and that must not carry a note either.
const ctx = async (g: Grant) => JSON.stringify(await call(g, 'tools/call', { name: 'get_context', arguments: {} }));

beforeAll(() => {
  resetRateLimits();
  addItem({ kind: 'note', text: 'Vault for the app notes test.', share: 'personal' }, root);
  encryptVault(root, { keychain: false, passphrase: 'app notes test passphrase' });
  addChestItem({ label: 'SSN', value: '987-65-4320', kind: 'id' }, root);
  const g = (vendor: string, extra: Record<string, unknown> = {}) => createGrant({ vendor, kinds: [...KINDS], shares: ['personal'], allowAnswers: true, ...extra }, root).grant;
  GPT = g('ChatGPT'); CLA = g('Claude Code (helpful)'); ANS = g('ChatGPT answers', { mode: 'answers' }); CUR = g('My note-taking app');
});

describe('a note for one AI app', () => {
  it('reaches that app only, first in its context, and in search and fetch', async () => {
    saveAppNote('ai:chatgpt', 'Answer in bullet points. PLANTED-GPT-NOTE.', root);
    saveAppNote(`grant:${CUR.id}`, 'Tag everything with the project name. PLANTED-OWN-NOTE.', root);
    expect(await ctx(GPT)).toContain('PLANTED-GPT-NOTE');
    expect(await ctx(GPT)).not.toContain('PLANTED-OWN-NOTE');
    expect(await ctx(CLA)).not.toContain('PLANTED-GPT-NOTE');
    expect(await ctx(CUR)).toContain('PLANTED-OWN-NOTE');
    expect(await ctx(CUR)).not.toContain('PLANTED-GPT-NOTE');
    // An answers-only connection reads no notes, even one named for it.
    expect(notesForGrant(ANS, root)).toEqual([]);
    expect(await ctx(ANS)).not.toContain('PLANTED');
    const s = (await call(GPT, 'tools/call', { name: 'search', arguments: { query: 'bullet points' } })).result.structuredContent.results;
    expect(s[0]).toMatchObject({ id: 'profile/app-note-chatgpt' });
    const f = (await call(GPT, 'tools/call', { name: 'fetch', arguments: { id: 'profile/app-note-chatgpt' } })).result;
    expect(f.structuredContent.text).toContain('PLANTED-GPT-NOTE');
    const other = (await call(CLA, 'tools/call', { name: 'fetch', arguments: { id: 'profile/app-note-chatgpt' } })).result;
    expect(other.isError).toBe(true);
  });
  it('a note for a feed reaches no app at all', async () => {
    saveAppNote('feed:instagram', 'only climbing and posts from friends; no politics, no diets. PLANTED-FEED-NOTE', root);
    for (const g of [GPT, CLA, ANS, CUR]) expect(await ctx(g)).not.toContain('PLANTED-FEED-NOTE');
    // Shown in the person's own words ("politics", not the matching form "politic").
    expect(readFeedNote('only climbing, woodworking and posts from friends; no politics, no diets')).toEqual({ show: ['climbing', 'woodworking', 'posts from friends'], hide: ['politics', 'diets'] });
    // How people say it about a feed: "don't show me", "mute", "hide", "show me", "more".
    expect(readFeedNote("Only climbing. Don't show me celebrity gossip or diet ads.")).toEqual({ show: ['climbing'], hide: ['celebrity gossip', 'diet ads'] });
    expect(readFeedNote("More woodworking and friends' posts; hide politics; mute crypto")).toEqual({ show: ['woodworking', 'friends posts'], hide: ['politics', 'crypto'] });
    expect(readFeedNote('Show me cooking videos but no mukbang')).toEqual({ show: ['cooking videos'], hide: ['mukbang'] });
  });
});

describe('what can never be saved', () => {
  it('refuses Iron Chest items, loosening, and secrets for apps; allows contact details with a warning', () => {
    expect(() => saveAppNote('ai:claude', 'My SSN is 987-65-4320 for forms.', root)).toThrow(/Iron Chest/);
    expect(() => saveAppNote('feed:x', 'show me 987-65-4320 threads', root)).toThrow(/Iron Chest/);
    expect(() => saveAppNote('ai:claude', 'Apps may see my private notes.', root)).toThrow(/loosen|protected/);
    for (const t of ['My card is 4111 2222 3333 4445.', 'The gym login is jdoe / Sparrow#77.', 'Use the key tp_live_4Hq9Zm2Kx7Rw3Nb8Pq2Lz for the build.', 'gate code 4417 at the side door']) {
      expect(() => saveAppNote('ai:cursor', t, root), t).toThrow(/never sent to any app/);
    }
    expect(saveAppNote('ai:cursor', 'Send drafts to jo.work@example.com.', root).warnings).toEqual(['This app will see an email address.']);
    expect(() => saveAppNote('ai:myspace', 'x', root)).toThrow(/unknown app/);
    expect(() => saveAppNote('ai:claude', 'x'.repeat(2001), root)).toThrow(/2,000/);
    expect(saveAppNote('ai:cursor', '', root).saved).toBe(true);
    expect(listAppNotes([], root).ai.find(a => a.key === 'ai:cursor')!.note).toBeNull();
  });
  it('a damaged notes file serves nothing (fail closed)', () => {
    const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-app-notes-bad-'));
    writeText(path.join(r2, 'app-notes.json'), '{not json');
    expect(() => notesForGrant({ id: 'g_x', vendor: 'ChatGPT', mode: 'read' }, r2)).toThrow(/damaged/);
  });
});
