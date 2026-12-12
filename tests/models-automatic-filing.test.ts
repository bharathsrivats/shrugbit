// Automatic filing needs gemma4:12b (the whole-note reader), qwen3:14b, qwen3:8b and the two embedders on this computer. `models install`
// must accept each of them (and the group name automatic-filing), show the total download before the typed yes, and count only what is
// missing. The model server is the stand-in (tests/helpers/fake-ollama.ts): nothing real is downloaded, Ollama is never run.
import { describe, it, expect, afterEach } from 'vitest';
import { AUTOMATIC_FILING_MODELS, MODELS, modelsInstall, modelsState, modelsStatusText, totalSize } from '../src/understand/models.js';
import { RULE_READERS } from '../src/sentinel/whole-note-config.js';
import { ZQ_MODELS } from '../src/sentinel/zero-question.js';
import { SUBJECT_CHECK_MODELS } from '../src/sentinel/subject-check.js';
import { SECOND_OPINION_MODELS } from '../src/sentinel/second-opinion.js';
import { startFakeOllama, type FakeOllama } from './helpers/fake-ollama.js';

let fake: FakeOllama | undefined;
afterEach(async () => { await fake?.close(); fake = undefined; });
const env = (url: string) => ({ PATH: '', SHRUGBIT_OLLAMA_APP_CHECK: 'off', SHRUGBIT_OLLAMA_URL: url }) as NodeJS.ProcessEnv;
const yes = async () => 'yes';

describe('models the automatic-filing mode needs', () => {
  it('the list covers what the measured settings use (reader of rule RX, subject check, second opinion, zero-question layer, both embedders)', () => {
    const used = new Set([...RULE_READERS.RX.map(r => r.model), SUBJECT_CHECK_MODELS[0], SECOND_OPINION_MODELS[0], ZQ_MODELS[0], 'embeddinggemma:300m-qat-q8_0', 'mxbai-embed-large']);
    expect([...AUTOMATIC_FILING_MODELS].sort()).toEqual([...used].sort());
    for (const n of AUTOMATIC_FILING_MODELS) expect(MODELS.some(m => m.name === n), n).toBe(true);
  });
  it('each one installs by name, one at a time', async () => {
    for (const name of AUTOMATIC_FILING_MODELS) {
      fake = await startFakeOllama([]);
      const r = await modelsInstall([name], { env: env(fake.url), tty: true, ask: yes });
      expect(r, name).toMatchObject({ ok: true, pulled: [name] });
      expect(fake.pulls).toEqual([name]);
      await fake.close(); fake = undefined;
    }
  });
  it('the group name installs the five, after showing the total, and counts only what is missing', async () => {
    fake = await startFakeOllama(['qwen3:8b']);
    const said: string[] = [];
    const r = await modelsInstall(['automatic-filing'], { env: env(fake.url), tty: true, ask: yes, say: l => said.push(l) });
    expect(r.ok).toBe(true);
    expect(fake.pulls.sort()).toEqual(AUTOMATIC_FILING_MODELS.filter(n => n !== 'qwen3:8b').sort());
    const total = said.find(l => l.startsWith('Total download:'));
    expect(total).toContain(totalSize(MODELS.filter(m => AUTOMATIC_FILING_MODELS.includes(m.name) && m.name !== 'qwen3:8b')));
    expect(total).toContain('about 18.0 GB');
    expect(said.join('\n')).toContain('gemma4:12b  about 7.7 GB  licence: Apache License 2.0');
  });
  it('status says what automatic filing needs, what is missing and the total', async () => {
    fake = await startFakeOllama(['embeddinggemma:300m-qat-q8_0']);
    const t = modelsStatusText(await modelsState(env(fake.url)));
    expect(t).toContain('gemma4:12b');
    expect(t).toContain('Missing here: mxbai-embed-large, gemma4:12b, qwen3:14b, qwen3:8b, about 22.9 GB in all');
    expect(t).toContain('shrugbit models install automatic-filing');
  });
  it('an unlisted name is still refused and nothing is pulled', async () => {
    fake = await startFakeOllama([]);
    const r = await modelsInstall(['gemma4:27b'], { env: env(fake.url), tty: true, ask: yes });
    expect(r.ok).toBe(false);
    expect(fake.pulls).toEqual([]);
  });
});
