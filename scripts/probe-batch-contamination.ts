// Probe (2026-09-28): does a sentence get the same label alone as inside a batch of 8?
// Run: npx tsx scripts/probe-batch-contamination.ts wrk-06 int-03 ...   (ids from scripts/bench-sets.ts)
// Finding: 10 of 12 wrong locks under batch 8 disappeared when each sentence was sorted alone.
import { SPAN_SET } from './bench-sets.js';
import { SPAN_SCHEMA, parseSpanReply, spanMessages } from '../src/sentinel/sweep.js';
import { chat, endpoint } from '../src/understand/ollama.js';
const ids = process.argv.slice(2);
const ep = endpoint();
const model = 'granite4:tiny-h-64k';
const items = SPAN_SET;
const ask = async (group: typeof items) => {
  const { content } = await chat(model, spanMessages(group.map(g => ({ title: g.title, path: g.heading ? [g.heading] : [], text: g.text }))), { schema: SPAN_SCHEMA, numPredict: 40 + group.length * 32 }, ep);
  return { parsed: parseSpanReply(content, group.length), content };
};
let agree = 0, n = 0;
for (const id of ids) {
  const idx = items.findIndex(x => x.id === id);
  const start = Math.floor(idx / 8) * 8;
  const group = items.slice(start, start + 8);
  const inBatch = (await ask(group)).parsed[idx - start];
  const alone = (await ask([items[idx]])).parsed[0];
  n++; if (inBatch?.bucket === alone?.bucket) agree++;
  console.log(`${id} gold=${items[idx].silo}/${items[idx].sub} batch=${inBatch?.bucket} alone=${alone?.bucket} :: ${items[idx].text.slice(0, 70)}`);
}
console.log(`agree ${agree}/${n}`);
