// qwen3:4b returns its reasoning instead of an answer on the Ollama measured on 2026-11-20 (a working note kept outside this repository).
// A Mac with it and no granite must not be given it as the notes model; naming it by hand still works.
import { describe, it, expect, afterAll } from 'vitest';
import { discover } from '../src/understand/ollama.js';
import { startFakeOllama } from './helpers/fake-ollama.js';

const closed: Array<() => Promise<void>> = [];
afterAll(async () => { for (const c of closed) await c(); });
const notesFor = async (models: string[], env: NodeJS.ProcessEnv = {}) => {
  const fake = await startFakeOllama(models);
  closed.push(() => fake.close());
  return (await discover({ url: fake.url, local: true, remoteAllowed: false }, { ...process.env, SHRUGBIT_NOTES_MODEL: '', ...env })).notes;
};

describe('which model reads the notes', () => {
  it('qwen3:4b alone is never chosen', async () => { expect(await notesFor(['qwen3:4b'])).toBeNull(); });
  it('with granite, granite is chosen; with qwen3:4b and another listed model, the other one is', async () => {
    expect(await notesFor(['qwen3:4b', 'granite4:tiny-h'])).toBe('granite4:tiny-h');
    expect(await notesFor(['qwen3:4b', 'llama3.2:3b'])).toBe('llama3.2:3b');
    expect(await notesFor(['qwen3:4b', 'qwen3:8b'])).toBe('qwen3:8b');
  });
  it('a person who names it by hand still gets it', async () => { expect(await notesFor(['qwen3:4b'], { SHRUGBIT_NOTES_MODEL: 'qwen3:4b' })).toBe('qwen3:4b'); });
});
