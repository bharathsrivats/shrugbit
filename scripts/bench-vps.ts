/**
 * What a cheap cloud server (no GPU, 2 or 4 cores) can run, measured by holding Ollama to the CPU with a fixed number of
 * threads (num_gpu 0, num_thread N) on this computer. It times the jobs Shrugbit gives a model, with the product's own prompts:
 *  - embeddings (sorting, tags, search): sentences a second;
 *  - the tag and area adjudicators: seconds a sentence, first call (instructions read) and later calls (instructions cached);
 *  - an answer to an app (five excerpts and a question);
 *  - a profile (long output): tokens a second.
 * Speed only: which answers are right is measured by the benchmark harnesses. Numbers on a busy computer are slower than
 * on an idle server; the load average is printed with every run.
 *
 *   npx tsx scripts/bench-vps.ts --threads 4 --embed embeddinggemma:300m-qat-q8_0 --llm granite4:tiny-h [--llm qwen3:1.7b] [--n 12]
 */
import os from 'node:os';
import { chat, embed, endpoint } from '../src/understand/ollama.js';
import { SILOS, SILO_INFO } from '../src/context/silo.js';

const args = process.argv.slice(2);
const all = (k: string) => args.flatMap((a, i) => (a === k ? [args[i + 1]] : []));
const one = (k: string, d: string) => all(k)[0] ?? d;
const THREADS = Number(one('--threads', '4'));
const N = Number(one('--n', '12'));
const EMBED = one('--embed', 'embeddinggemma:300m-qat-q8_0');
const LLMS = all('--llm');
const ep = endpoint();
const run = { num_gpu: 0, num_thread: THREADS };
const load = () => os.loadavg()[0].toFixed(1);

const SENTENCES = [
  'Our team ships on Thursdays after code review.', 'I prefer window seats and morning flights.', 'Back to the clinic on the 14th for the follow-up scan.',
  'Paid the plumber 180 for the kitchen sink.', 'My sister Ana lives in Lisbon and we talk on Sundays.', 'I am learning Rust on weekends.',
  'The vet bill for the dog blew the monthly budget.', 'Walked the dog and fed the cat before work.', 'Grandma asked how the puppy is doing.',
  'Renewed my residence permit appointment for March.', 'Keep answers short, conclusion first.', 'Training for a half marathon in March.',
];

async function timeEmbed() {
  const texts = Array.from({ length: 128 }, (_, i) => `${SENTENCES[i % SENTENCES.length]} (${i})`);
  await embed(EMBED, texts.slice(0, 4), ep, run); // load
  const t0 = performance.now();
  for (let i = 0; i < texts.length; i += 32) await embed(EMBED, texts.slice(i, i + 32), ep, run);
  const s = (performance.now() - t0) / 1000;
  console.log(`embed ${EMBED}, CPU ${THREADS} threads: ${(texts.length / s).toFixed(1)} sentences/s (${((s / texts.length) * 1000).toFixed(0)} ms each), load ${load()}`);
}

const TAGS = '- Pets: my dog and cat (for example "Fed the dog."; "The cat is sick.")\n- Budget: spending and bills (for example "Paid the rent."; "Over budget this month.")\n- Relatives: parents, grandparents, cousins (for example "Called my mom."; "Grandpa visited.")\n- Fitness: running, gym, training plans\n- Home: repairs, the flat, furniture\n- Work: my job, my team, meetings\n- Health: doctors, conditions, medication\n- Faith: church, prayer, holidays';
const TAG_SYSTEM = "You sort one sentence from a person's private notes into the person's own tags. Pick the one tag the sentence is mainly about, or \"None of these\" if it is about none of them. Most sentences have one tag or none. Add a tag under \"also\" only if the sentence is just as clearly about that subject too; a passing word is not enough.";
const AREA_LINES = SILOS.map(s => `- ${SILO_INFO[s].label}: ${SILO_INFO[s].blurb}`).join('\n');

async function timed(label: string, f: (s: string) => Promise<{ content: string }>) {
  const ms: number[] = [];
  let bad = 0;
  for (const s of SENTENCES.slice(0, N)) {
    const t0 = performance.now();
    try { const r = await f(s); JSON.parse(r.content); } catch { bad++; }
    ms.push(performance.now() - t0);
  }
  const warm = ms.slice(1).sort((a, b) => a - b);
  console.log(`  ${label}: first ${(ms[0] / 1000).toFixed(1)} s, then median ${(warm[Math.floor(warm.length / 2)] / 1000).toFixed(1)} s (p90 ${(warm[Math.floor(warm.length * 0.9)] / 1000).toFixed(1)} s)${bad ? `, ${bad} unusable` : ''}, load ${load()}`);
}

async function timeLlm(model: string) {
  console.log(`\n${model}, CPU ${THREADS} threads`);
  await chat(model, [{ role: 'user', content: 'Reply with: ok' }], { numPredict: 2, run, timeoutMs: 600_000 }, ep); // load into memory
  const ps = await (await fetch(`${ep.url}/api/ps`)).json() as { models: Array<{ name: string; size: number }> };
  const mem = ps.models.find(m => m.name.startsWith(model.split(':')[0]))?.size;
  if (mem) console.log(`  memory in use: ${(mem / 1e9).toFixed(1)} GB`);
  const tagSchema = { type: 'object', properties: { primary: { type: 'string', enum: ['Pets', 'Budget', 'Relatives', 'Fitness', 'Home', 'Work', 'Health', 'Faith', 'None of these'] }, also: { type: 'array', items: { type: 'string' }, maxItems: 2 } }, required: ['primary', 'also'] };
  await timed('tag adjudicator', s => chat(model, [{ role: 'system', content: TAG_SYSTEM }, { role: 'user', content: `Tags:\n${TAGS}\n\nNote title: Notes\nSentence before: (none)\nSentence: ${s}\n\nAnswer as JSON: {"primary": one tag name or "None of these", "also": []}.` }], { schema: tagSchema, numPredict: 40, run, timeoutMs: 600_000 }, ep));
  const areaSchema = { type: 'object', properties: { area: { type: 'string', enum: SILOS.map(x => SILO_INFO[x].label) } }, required: ['area'] };
  await timed('area adjudicator', s => chat(model, [{ role: 'system', content: "You sort one sentence from a person's private notes into the one area of their life it is about." }, { role: 'user', content: `Areas:\n${AREA_LINES}\n\nNote title: Notes\nSentence before: (none)\nSentence: ${s}\n\nAnswer as JSON: {"area": one area name}.` }], { schema: areaSchema, numPredict: 24, run, timeoutMs: 600_000 }, ep));
  // An answer to an app: five excerpts of about 60 words each and a question.
  const excerpts = SENTENCES.slice(0, 5).map((s, i) => `[${i + 1}] (Notes > Week ${i + 1})\n${s} ${'The rest of the note is ordinary detail about the week, the plans and the people involved. '.repeat(3)}`).join('\n\n');
  const t0 = performance.now();
  const a = await chat(model, [{ role: 'system', content: 'Answer only from the excerpts. Cite them like [1]. If the answer is not there, say NOT IN MY NOTES.' }, { role: 'user', content: `Excerpts:\n${excerpts}\n\nQuestion: What day does the team ship?` }], { numPredict: 120, run, timeoutMs: 600_000 }, ep);
  console.log(`  answer to an app: ${((performance.now() - t0) / 1000).toFixed(1)} s (${a.content.slice(0, 60).replace(/\s+/g, ' ')}...), load ${load()}`);
  // Long output (a profile): tokens a second, from Ollama's own counters.
  const r = await fetch(`${ep.url}/api/chat`, { method: 'POST', body: JSON.stringify({ model, stream: false, ...(/^qwen3/.test(model) ? { think: false } : {}), messages: [{ role: 'user', content: 'Write twelve short bullet points of advice for a new product manager.' }], options: { temperature: 0, seed: 7, num_predict: 300, ...run } }) });
  const j = await r.json() as { eval_count?: number; eval_duration?: number; prompt_eval_count?: number; prompt_eval_duration?: number };
  if (j.eval_count && j.eval_duration) console.log(`  long output: ${(j.eval_count / (j.eval_duration / 1e9)).toFixed(1)} tokens/s writing, ${j.prompt_eval_count && j.prompt_eval_duration ? (j.prompt_eval_count / (j.prompt_eval_duration / 1e9)).toFixed(0) : '?'} tokens/s reading, load ${load()}`);
}

async function main() {
  console.log(`simulated server: CPU only, ${THREADS} threads; this computer's load average ${load()} (an idle server would be faster)`);
  await timeEmbed();
  for (const m of LLMS) await timeLlm(m);
}
main().catch(e => { console.error(e); process.exit(1); });
