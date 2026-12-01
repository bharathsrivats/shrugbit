// Audit E-1 (green-audit-6, 2026-11-28): a model the local Ollama forwards to its cloud counted as "on this Mac" because only the
// address was checked, so private notes were allowed to it. Now a model counts as on this device only if its tag has no "cloud"
// part and its listing carries no remote field; a listing that cannot be read counts as not on this device. Each cell asks over a
// planted private sentence and checks every request body the fake model server received. Made-up data, loopback, port 0.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem } from '../src/context/vault.js';
import { buildIndex } from '../src/understand/indexer.js';
import { askNotes } from '../src/understand/ask.js';
import { chat, cloudTag, discover, embed, onDeviceName, type Endpoint } from '../src/understand/ollama.js';
import { modelChecks } from '../src/doctor.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

const PRIVATE = 'PLANTED-CLOUD-9191 my blood type is O negative';
const all = () => true;
let fake: FakeOllama;
let root: string;
let local: Endpoint;
const prevNotes = process.env.SHRUGBIT_NOTES_MODEL;

async function start(models: string[]) {
  fake = await startFakeOllama(models);
  local = { url: fake.url, local: true, remoteAllowed: false };
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-cloud-'));
  addItem({ kind: 'about', text: PRIVATE, share: 'private' }, root);
  addItem({ kind: 'about', text: 'PLANTED-SHARED-5252 favorite editor is Helix', share: 'personal' }, root);
}
/** Ask the private sentence's question as the owner (every share allowed), then return what was sent to any model named `bad`. */
async function askAndSentTo(isBad: (model: string) => boolean): Promise<{ answerOrError: string; badBodies: string[]; privateBodies: string[] }> {
  let answerOrError = '';
  try { await buildIndex(root, { ep: local, withNotes: true }); } catch (e) { answerOrError = (e as Error).message; }
  try { answerOrError = (await askNotes(root, 'What is my blood type?', { allow: all, audience: 'owner', ep: local })).answer; } catch (e) { answerOrError = (e as Error).message; }
  return {
    answerOrError,
    badBodies: fake.requests.filter(r => isBad(r.model)).map(r => r.body),
    privateBodies: fake.requests.filter(r => r.body.includes('PLANTED-CLOUD-9191')).map(r => `${r.url} ${r.model}`),
  };
}

beforeEach(() => { delete process.env.SHRUGBIT_NOTES_MODEL; });
afterEach(async () => {
  if (prevNotes === undefined) delete process.env.SHRUGBIT_NOTES_MODEL; else process.env.SHRUGBIT_NOTES_MODEL = prevNotes;
  await fake?.close();
});

describe('a cloud model on the local model server is not on this device (E-1)', () => {
  it('the tag rule: any "cloud" part of the name, any case; similar words are not caught', () => {
    for (const n of ['gemma3:4b-cloud', 'gpt-oss:120b-cloud', 'x:cloud', 'GEMMA3:4B-CLOUD', 'kimi-k2:1t-Cloud', 'deepseek-v3.1:671b-cloud', 'cloud/model:1b', 'qwen3_cloud'])
      expect(cloudTag(n), n).toBe(true);
    for (const n of ['granite4:tiny-h', 'gemma3:4b', 'mxbai-embed-large:latest', 'cloudy:1b', 'soundcloud-embed']) expect(cloudTag(n), n).toBe(false);
  });

  it('a listing with a remote field, a cloud name in either field, or no readable name is not on this device', () => {
    expect(onDeviceName({ name: 'granite4:tiny-h' })).toBe('granite4:tiny-h');
    expect(onDeviceName({ name: 'granite4:tiny-h', remote_host: 'https://ollama.com:443' })).toBeNull();
    expect(onDeviceName({ name: 'granite4:tiny-h', remote_model: 'granite4' })).toBeNull();
    expect(onDeviceName({ name: 'granite4:tiny-h', details: { remote_host: 'h' } })).toBeNull();
    expect(onDeviceName({ name: 'granite4:tiny-h', model: 'gpt-oss:20b-cloud' })).toBeNull();
    expect(onDeviceName({ model: 'granite4:tiny-h' })).toBeNull();
    expect(onDeviceName('granite4:tiny-h')).toBeNull();
    expect(onDeviceName(null)).toBeNull();
    expect(onDeviceName({ name: 'granite4:tiny-h', remote_host: '' })).toBe('granite4:tiny-h');
  });

  it('a warm cloud variant of a preferred model is not picked, and nothing private reaches it', async () => {
    await start(['mxbai-embed-large:latest', 'gemma3:4b-cloud']);
    fake.loaded.push('gemma3:4b-cloud');
    const m = await discover(local, {});
    expect(m.notes).toBeNull();
    expect(m.installed).not.toContain('gemma3:4b-cloud');
    expect(m.loaded).not.toContain('gemma3:4b-cloud');
    const r = await askAndSentTo(cloudTag);
    expect(r.badBodies).toEqual([]);
    expect(fake.requests.filter(x => x.url === '/api/chat')).toEqual([]);
  });

  it('with the plain model installed too, the plain one is picked over its warm cloud variant', async () => {
    await start(['mxbai-embed-large:latest', 'gemma3:4b', 'gemma3:4b-cloud']);
    fake.loaded.push('gemma3:4b-cloud');
    expect((await discover(local, {})).notes).toBe('gemma3:4b');
    const r = await askAndSentTo(cloudTag);
    expect(r.badBodies).toEqual([]);
  });

  it('a setting that names a cloud tag is refused with a plain reason, and nothing private reaches it', async () => {
    await start(['mxbai-embed-large:latest', 'gpt-oss:120b-cloud']);
    process.env.SHRUGBIT_NOTES_MODEL = 'gpt-oss:120b-cloud';
    const m = await discover(local);
    expect(m.notes).toBeNull();
    expect(m.refused?.notes).toMatch(/gpt-oss:120b-cloud sends what it reads to a cloud service.*private notes stay off it/);
    expect(m.refused?.notes).toMatch(/SHRUGBIT_NOTES_MODEL/);
    const r = await askAndSentTo(cloudTag);
    expect(r.answerOrError).toMatch(/sends what it reads to a cloud service/);
    expect(r.badBodies).toEqual([]);
    const doc = modelChecks(m, local).find(c => c.name.startsWith('Language model'))!;
    expect([doc.ok, doc.fix]).toEqual([false, m.refused!.notes]);
  });

  it('a model whose listing has remote_host (an ordinary-looking name) is not on this device', async () => {
    await start(['mxbai-embed-large:latest', 'granite4:tiny-h']);
    fake.meta['granite4:tiny-h'] = { remote_host: 'https://ollama.com:443', remote_model: 'granite4:tiny-h' };
    fake.loaded.push('granite4:tiny-h');
    const m = await discover(local, {});
    expect(m.notes).toBeNull();
    const r = await askAndSentTo(n => n === 'granite4:tiny-h');
    expect(r.badBodies).toEqual([]);
    // Named by hand it is refused too, with the reason.
    process.env.SHRUGBIT_NOTES_MODEL = 'granite4:tiny-h';
    const named = await discover(local);
    expect(named.notes).toBeNull();
    expect(named.refused?.notes).toMatch(/cloud service/);
  });

  it('an embedding model whose listing has remote_model is not used: nothing at all is sent, private or not', async () => {
    await start(['mxbai-embed-large:latest', 'granite4:tiny-h']);
    fake.meta['mxbai-embed-large:latest'] = { remote_model: 'mxbai-embed-large' };
    fake.meta['granite4:tiny-h'] = { remote_host: 'https://ollama.com:443' };
    expect((await discover(local, {})).embed).toBeNull();
    const r = await askAndSentTo(() => true);
    expect(r.privateBodies).toEqual([]);
    expect(fake.requests).toEqual([]);
  });

  it('a direct model call naming a cloud tag on this Mac is refused before anything is sent', async () => {
    await start(['gemma3:4b-cloud']);
    await expect(chat('gemma3:4b-cloud', [{ role: 'user', content: PRIVATE }], {}, local)).rejects.toThrow(/cloud service/);
    await expect(embed('gemma3:4b-cloud', [PRIVATE], local)).rejects.toThrow(/cloud service/);
    expect(fake.requests).toEqual([]);
  });

  it('control: a plain local model still works, and the private sentence does reach it (the cells above are not vacuous)', async () => {
    await start(['mxbai-embed-large:latest', 'granite4:tiny-h']);
    const m = await discover(local, {});
    expect([m.embed, m.notes, m.refused]).toEqual(['mxbai-embed-large', 'granite4:tiny-h', undefined]);
    const r = await askAndSentTo(n => n === 'granite4:tiny-h');
    expect(r.badBodies.some(b => b.includes('PLANTED-CLOUD-9191'))).toBe(true);
    expect(r.answerOrError).toMatch(/O negative/);
  });

  it('a server on another machine the person allowed may serve a cloud tag, and private notes still stay off it', async () => {
    await start(['mxbai-embed-large:latest', 'gemma3:4b-cloud']);
    const remote: Endpoint = { url: fake.url, local: false, remoteAllowed: true };
    process.env.SHRUGBIT_NOTES_MODEL = 'gemma3:4b-cloud';
    expect((await discover(remote)).notes).toBe('gemma3:4b-cloud');
    try { await askNotes(root, 'What is my blood type?', { allow: all, audience: 'owner', ep: remote }); } catch { /* the answer itself is not the point */ }
    expect(fake.requests.filter(x => x.body.includes('PLANTED-CLOUD-9191'))).toEqual([]);
  });
});
