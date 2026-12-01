/**
 * How big the X-ray page is, and how long it takes to read a made-up 5 MB ChatGPT export (conversations.json of 5 MB, in a
 * zip), running the page's own built script in Node (the same realm the tests use: no network, no Node APIs).
 *
 *   npx tsx scripts/bench-xray.ts [--mb 5] [--runs 5]
 *
 * Reports the first run (cold: the script's patterns compile on first use) apart from the median of the rest (warm), and
 * the app's own import report on the same zip for comparison. Node only: a browser's speed differs, measure it there too.
 */
import fs from 'node:fs';
import { prepareImport } from '../src/import/report.js';
import { loadXray, syntheticChatgptZip, XRAY_PAGE } from '../tests/helpers/xray-fixtures.js';

const arg = (name: string, dflt: number) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? Number(process.argv[i + 1]) : dflt;
};
const MB = arg('mb', 5);
const RUNS = Math.max(2, arg('runs', 5));

const html = fs.readFileSync(XRAY_PAGE, 'utf8');
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
const gz = (await import('node:zlib')).gzipSync(html).length;
const { zip, jsonBytes, conversations } = syntheticChatgptZip(MB * 1024 * 1024);

const X = loadXray(html);
const times: number[] = [];
let last = null as null | { sentences: number; counts: Record<string, number> };
for (let i = 0; i < RUNS; i++) {
  const t0 = performance.now();
  const out = await X.analyzeExport([X.bytesFile('export.zip', zip)], { pause: async () => {} });
  times.push(performance.now() - t0);
  if (!out.ok) throw new Error(out.error);
  last = { sentences: out.result.sentences, counts: out.result.counts };
}
// The app's report caches each note's analysis by content, so only its first run is comparable: later runs hit the cache.
const a0 = performance.now();
prepareImport({ zip });
const appFirstMs = performance.now() - a0;
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
console.log(JSON.stringify({
  page: { file: kb(Buffer.byteLength(html)), script: kb(Buffer.byteLength(script)), gzipped: kb(gz) },
  input: { conversationsJson: `${(jsonBytes / 1048576).toFixed(2)} MB`, zip: `${(zip.length / 1048576).toFixed(2)} MB`, conversations },
  xray: { coldMs: Math.round(times[0]), warmMedianMs: Math.round(median(times.slice(1))), runs: RUNS, sentences: last?.sentences, counts: last?.counts },
  appReportFirstRunMs: Math.round(appFirstMs),
  node: process.version,
}, null, 2));
