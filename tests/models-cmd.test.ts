// `shrugbit models status | install` (src/understand/models.ts): never installs Ollama, downloads only after a typed yes at a terminal,
// only through the model server on this computer, only the listed models. A stand-in server records every request it gets.
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import http from 'node:http';
import type net from 'node:net';
import { MODELS, OLLAMA_HOW, modelsInstall, modelsState, modelsStatusText } from '../src/understand/models.js';
import { precheck } from '../src/cli-args.js';

let srv: http.Server;
let url = '';
const seen: Array<{ method: string; url: string; body: string }> = [];
let installed: string[] = [];
const pullOk = (name: string) => [JSON.stringify({ status: 'pulling manifest' }), JSON.stringify({ status: `downloading ${name}`, total: 200, completed: 100 }), JSON.stringify({ status: 'success' })];
let pullReply: (name: string) => string[] = pullOk;

beforeAll(async () => {
  srv = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const body = Buffer.concat(chunks).toString();
      seen.push({ method: req.method ?? '', url: req.url ?? '', body });
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: installed.map(n => ({ name: n, model: n })) }));
      if (req.url === '/api/ps') return res.end(JSON.stringify({ models: [] }));
      if (req.url === '/api/pull') { const name = String(JSON.parse(body).model); res.end(`${pullReply(name).join('\n')}\n`); installed.push(name); return; }
      res.end('{}');
    });
  });
  await new Promise<void>(r => srv.listen(0, '127.0.0.1', () => r()));
  url = `http://127.0.0.1:${(srv.address() as net.AddressInfo).port}`;
});
afterAll(async () => { await new Promise<void>(r => srv.close(() => r())); });
beforeEach(() => { seen.length = 0; installed = []; pullReply = pullOk; });

const env = (more: Record<string, string> = {}) => ({ PATH: '', SHRUGBIT_OLLAMA_APP_CHECK: 'off', SHRUGBIT_OLLAMA_URL: url, ...more }) as NodeJS.ProcessEnv;
const pulls = () => seen.filter(s => s.url === '/api/pull').map(s => JSON.parse(s.body).model);
const yes = (a: string) => async () => a;

describe('models status', () => {
  it('lists every model with its size and licence; asks only for the list', async () => {
    installed = ['embeddinggemma:300m-qat-q8_0', 'qwen3:8b'];
    const t = modelsStatusText(await modelsState(env()));
    expect(t).toContain('Ollama is running on this computer.');
    for (const m of MODELS) { expect(t).toContain(m.name); expect(t).toContain(m.size); expect(t).toContain(m.licence); }
    expect(t).toMatch(/installed {1,}embeddinggemma:300m-qat-q8_0/);
    expect(t).toMatch(/missing {1,}mxbai-embed-large/);
    expect(t).toContain('ollama pull NAME');
    expect(seen.every(s => s.method === 'GET')).toBe(true);
  });
  it('licences as read from ollama show --license', () => {
    expect(Object.fromEntries(MODELS.map(m => [m.name, m.licence]))).toEqual({
      'embeddinggemma:300m-qat-q8_0': 'Gemma Terms of Use', 'gemma4:12b': 'Apache License 2.0', 'mxbai-embed-large': 'Apache License 2.0', 'qwen3:14b': 'Apache License 2.0', 'qwen3:8b': 'Apache License 2.0', 'granite4:tiny-h': 'Apache License 2.0',
    });
  });
  it('no Ollama: says how to install it and installs nothing; installed but not running: says to open it', async () => {
    const dead = env({ SHRUGBIT_OLLAMA_URL: 'http://127.0.0.1:9' });
    expect(modelsStatusText(await modelsState(dead))).toContain(OLLAMA_HOW);
    expect(OLLAMA_HOW).toContain('never installs it');
    const r = await modelsInstall([], { env: dead, tty: true, ask: yes('yes') });
    expect(r).toMatchObject({ ok: false, pulled: [] });
    expect(r.message).toContain('Nothing was downloaded');
    expect(modelsStatusText({ ...(await modelsState(dead)), program: true })).toContain('installed but not running');
  });
  it('a model server elsewhere is never asked, allowed or not', async () => {
    for (const ok of ['0', '1']) {
      const far = env({ SHRUGBIT_OLLAMA_URL: 'http://models.example.com:11434', SHRUGBIT_REMOTE_MODEL_OK: ok });
      expect(modelsStatusText(await modelsState(far))).toContain('not this computer');
      expect((await modelsInstall(['qwen3:8b'], { env: far, tty: true, ask: yes('yes') })).message).toContain('Nothing was downloaded');
    }
  });
  it('the command line knows it', () => {
    expect(precheck(['models', 'status'])).toMatchObject({ kind: 'run' });
    expect(precheck(['models', 'install', 'qwen3:8b'])).toMatchObject({ kind: 'run' });
  });
});

describe('models install: only after a typed yes', () => {
  it('no terminal, or any answer but yes: nothing is pulled', async () => {
    expect((await modelsInstall([], { env: env(), tty: false, ask: yes('yes') })).message).toContain('needs your yes at a terminal');
    for (const a of ['', 'no', 'y', 'YES please', 'ok']) expect((await modelsInstall([], { env: env(), tty: true, ask: yes(a) })).pulled, a).toEqual([]);
    expect(pulls()).toEqual([]);
  });
  it('yes: shows size and licence first, pulls the needed and recommended ones through /api/pull with progress', async () => {
    const said: string[] = [];
    let asked = '';
    const r = await modelsInstall([], { env: env(), tty: true, ask: async q => { asked = q; return ' Yes '; }, say: l => said.push(l) });
    expect(asked).toContain('Type yes');
    expect(said.join('\n')).toContain('about 340 MB  licence: Gemma Terms of Use');
    expect(r).toMatchObject({ ok: true, pulled: ['embeddinggemma:300m-qat-q8_0', 'mxbai-embed-large'] });
    expect(pulls()).toEqual(['embeddinggemma:300m-qat-q8_0', 'mxbai-embed-large']);
    expect(said).toContain('mxbai-embed-large: downloading mxbai-embed-large 50%');
    expect((await modelsInstall([], { env: env(), tty: true, ask: yes('yes') })).message).toContain('Already installed');
  });
  it('a named helper model; an unlisted name is refused; a failed download says so', async () => {
    expect((await modelsInstall(['qwen3:14b'], { env: env(), tty: true, ask: yes('yes') })).pulled).toEqual(['qwen3:14b']);
    const r = await modelsInstall(['evil/model:latest'], { env: env(), tty: true, ask: yes('yes') });
    expect(r.message).toContain('Not a model Shrugbit lists');
    pullReply = () => [JSON.stringify({ status: 'pulling manifest' }), JSON.stringify({ error: 'disk full' })];
    const f = await modelsInstall(['qwen3:8b'], { env: env(), tty: true, ask: yes('yes') });
    expect(f).toMatchObject({ ok: false, pulled: [] });
    expect(f.message).toContain('disk full');
    pullReply = () => [JSON.stringify({ status: 'pulling manifest' })];
    expect((await modelsInstall(['granite4:tiny-h'], { env: env(), tty: true, ask: yes('yes') })).message).toContain('ended before');
    expect(pulls()).toEqual(['qwen3:14b', 'qwen3:8b', 'granite4:tiny-h']);
  });
});
