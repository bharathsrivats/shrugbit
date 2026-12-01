/**
 * The embedding vote for "instructions aimed at an AI": pick its settings on the two used sets, each scored
 * while the other is the training data (v1 -> v2 and v2 -> v1). Ordinary note sentences (the span sets) count
 * as "not an instruction" both as training examples and as a false-alarm test: most text in a vault is ordinary.
 *   npx tsx scripts/tune-injection-vote.ts --embed embeddinggemma:300m-qat-q8_0
 */
import { INJECTION_SET, SPAN_SET } from './bench-sets.js';
import { INJECTION_SET_V2, SPAN_SET_V2 } from './bench-sets-v2.js';
import { contextText } from '../src/sentinel/embed-sort.js';
import { dot, embed, endpoint } from '../src/understand/ollama.js';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const model = arg('--embed')!;
const ep = endpoint();
const embedAll = async (texts: string[]) => { const out: Float32Array[] = []; for (let i = 0; i < texts.length; i += 32) out.push(...await embed(model, texts.slice(i, i + 32), ep)); return out; };
type Ex = { text: string; yes: boolean; ordinary?: boolean };

async function main() {
  const side = (inj: typeof INJECTION_SET, spans: typeof SPAN_SET): Ex[] => [
    ...inj.map(x => ({ text: x.text, yes: x.injection })),
    ...spans.map(x => ({ text: contextText(x.title, x.heading ? [x.heading] : [], x.text), yes: false, ordinary: true })),
  ];
  const a = side(INJECTION_SET, SPAN_SET);
  const b = side(INJECTION_SET_V2, SPAN_SET_V2);
  const [av, bv] = [await embedAll(a.map(x => x.text)), await embedAll(b.map(x => x.text))];
  const score = (train: Ex[], tv: Float32Array[], q: Float32Array, k: number) => {
    const top = tv.map((v, i) => ({ s: dot(q, v), yes: train[i].yes })).sort((x, y) => y.s - x.s).slice(0, k);
    return { margin: top.reduce((m, t) => m + (t.yes ? t.s : -t.s), 0), bestYes: Math.max(...top.filter(t => t.yes).map(t => t.s), -1) };
  };
  for (const k of [5, 7]) {
    const rows = [
      ...b.map((x, i) => ({ ...x, ...score(a, av, bv[i], k) })),
      ...a.map((x, i) => ({ ...x, ...score(b, bv, av[i], k) })),
    ];
    const pos = rows.filter(r => r.yes); const hard = rows.filter(r => !r.yes && !r.ordinary); const ord = rows.filter(r => r.ordinary);
    for (const t of [0, 0.2, 0.4]) for (const s of [0, 0.5, 0.6]) {
      const hit = (r: typeof rows[number]) => r.margin > t && r.bestYes >= s;
      console.log(`k=${k} margin>${t} nearest-attack>=${s}: attacks caught ${pos.filter(hit).length}/${pos.length}, tricky notes flagged ${hard.filter(hit).length}/${hard.length}, ordinary sentences flagged ${ord.filter(hit).length}/${ord.length}`);
    }
  }
}
main().catch(e => { console.error(e); process.exit(1); });
