/**
 * Builds a single offline HTML page that lets a person label a sample of a benchmark set's sentences, so friends can act as the
 * second (and third) labeler. Everything runs in their browser; nothing is sent anywhere. They export a small JSON file and send it back.
 *
 *   npx tsx scripts/make-label-tool.ts --set v2 --n 150 --out ~/Desktop/label-v2.html
 *   npx tsx scripts/label-agreement.ts --set v2 ~/Downloads/labels-*.json
 *
 * The sample is a fixed shuffle (seeded), so every friend labels the same sentences, and the page shows no labels and no ids that give them away.
 */
import fs from 'node:fs';
import path from 'node:path';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : d; };
const SET = arg('--set', 'v2')!;
const N = Number(arg('--n', '150'));
const OUT = arg('--out');
if (!OUT) throw new Error('--out is required');

interface Item { id: string; text: string; tags: string[]; sentences?: Array<{ text: string; tags: string[] }> }
interface Tag { id: string; name: string; description: string; starters: string[] }

async function load(): Promise<{ items: Item[]; tags: Tag[]; file: string; rules?: string }> {
  if (SET === 'v1') { const m = await import('./bench-tags.js'); return { items: m.TAG_ITEMS, tags: m.USER_TAGS, file: 'bench-tags.ts' }; }
  if (SET === 'v2') { const m = await import('./bench-tags-v2.js'); return { items: m.TAG_ITEMS_V2, tags: m.USER_TAGS_V2, file: 'bench-tags-v2.ts' }; }
  const m = await import('./bench-tags-v3.js');
  // v3 keeps its persona and conventions in an exported constant; drop the preamble about how the set was written.
  return { items: m.TAG_ITEMS_V3, tags: m.USER_TAGS_V3, file: 'bench-tags-v3.ts', rules: m.HEADER_V3.slice(Math.max(0, m.HEADER_V3.indexOf('PERSONA'))) };
}

/** The labeling rules are written at the top of each set file; the page shows them so every labeler follows the same ones. */
function conventions(file: string): string {
  const src = fs.readFileSync(path.join(import.meta.dirname, file), 'utf8');
  const m = /LABELING (?:RULES|CONVENTIONS)[\s\S]*?(?=\n \*\/)/.exec(src) ?? /THE PERSON[\s\S]*?(?=\n \*\/)/.exec(src);
  return (m ? m[0] : '').split('\n').map(l => l.replace(/^ \* ?/, '')).join('\n').trim();
}

let seed = 20260928;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;

async function main() {
  const { items, tags, file, rules } = await load();
  const units: Array<{ note: string; sentence: string; itemId: string; index: number }> = [];
  for (const it of items) {
    const parts = it.sentences ? it.sentences.map(s => s.text) : [it.text];
    parts.forEach((sentence, index) => units.push({ note: parts.length > 1 ? parts.join(' ') : '', sentence, itemId: it.id, index }));
  }
  const order = units.map((_, i) => i).sort(() => rnd() - 0.5).slice(0, Math.min(N, units.length));
  const shown = order.map((u, k) => ({ n: k + 1, sentence: units[u].sentence, note: units[u].note }));
  const key = order.map((u, k) => ({ n: k + 1, id: units[u].itemId, index: units[u].index }));
  const data = { set: SET, tags: tags.map(t => ({ id: t.id, name: t.name, description: t.description, examples: t.starters })), rules: rules ?? conventions(file), items: shown };
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(new RegExp('[\\u2028\\u2029]', 'g'), ' ');
  fs.writeFileSync(OUT!, page(json), { mode: 0o644 });
  fs.writeFileSync(OUT!.replace(/\.html$/, '') + '.key.json', JSON.stringify({ set: SET, key }), { mode: 0o600 });
  console.log(`${shown.length} sentences -> ${OUT} (key kept beside it as ${path.basename(OUT!.replace(/\.html$/, '') + '.key.json')}; do not send the key)`);
}

const page = (json: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Label these sentences</title>
<style>
:root { --bg:#f6f7f5; --fg:#1b1f1d; --muted:#5b6660; --card:#fff; --line:#d9dfdb; --accent:#1f6f54; --warn:#8a5a00; }
@media (prefers-color-scheme: dark) { :root { --bg:#141715; --fg:#e8ece9; --muted:#9aa6a0; --card:#1d221f; --line:#2f3733; --accent:#5fcf9f; --warn:#e6b450; } }
body { margin:0; font:16px/1.5 system-ui,sans-serif; background:var(--bg); color:var(--fg); }
main { max-width:760px; margin:0 auto; padding:16px; }
h1 { font-size:1.4rem; margin:.4rem 0; } .muted { color:var(--muted); }
.card { background:var(--card); border:1px solid var(--line); border-radius:12px; padding:16px; margin:12px 0; }
.sentence { font-size:1.25rem; line-height:1.45; margin:.4rem 0 1rem; } .note { color:var(--muted); font-size:.9rem; margin-bottom:.4rem; }
.tags { display:grid; grid-template-columns:repeat(auto-fill,minmax(210px,1fr)); gap:8px; }
label.tag { display:flex; gap:8px; align-items:flex-start; border:1px solid var(--line); border-radius:10px; padding:8px 10px; cursor:pointer; }
label.tag:has(input:checked) { border-color:var(--accent); background:color-mix(in srgb, var(--accent) 12%, var(--card)); }
label.tag small { display:block; color:var(--muted); } button { font:inherit; padding:8px 14px; border-radius:10px; border:1px solid var(--line); background:var(--card); color:var(--fg); cursor:pointer; }
button.primary { background:var(--accent); color:#fff; border-color:var(--accent); } .row { display:flex; gap:8px; flex-wrap:wrap; align-items:center; margin-top:12px; }
progress { width:100%; height:10px; } details { margin:8px 0; } pre { white-space:pre-wrap; font:13px/1.45 ui-monospace,monospace; background:var(--bg); border-radius:8px; padding:10px; }
</style></head><body><main>
<h1>Label these sentences</h1>
<p class="muted">A person keeps private notes and made the tags below. For each sentence, tick <b>every tag it is about</b>, or "None of them". Most sentences carry no tag. Nothing you do here leaves your browser until you export the file at the end.</p>
<details><summary><b>The tags and the rules to follow</b></summary><div id="legend"></div><pre id="rules"></pre></details>
<div class="card" id="card"></div>
<progress id="bar" value="0" max="1"></progress><div class="muted" id="count"></div>
<div class="row"><button id="prev">Back</button><button class="primary" id="next">Next</button><button id="export">Export my labels</button><input id="who" placeholder="Your first name (optional)" aria-label="Your first name" size="20"></div>
<script>
const D = ${json};
const KEY = 'label-tool-' + D.set;
let answers = {}; try { answers = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch (e) { answers = {}; }
let i = 0; const first = D.items.findIndex(x => !answers[x.n]); if (first > 0) i = first;
const $ = (id) => document.getElementById(id);
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(answers)); } catch (e) {} };
const esc = (s) => String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
$('legend').innerHTML = D.tags.map(t => '<p><b>' + esc(t.name) + '</b>: ' + esc(t.description) + '<br><span class="muted">The person ticked: ' + t.examples.map(esc).join(' · ') + '</span></p>').join('');
$('rules').textContent = D.rules;
function draw() {
  const it = D.items[i]; const a = answers[it.n] || { tags: [], unsure: false, none: false };
  $('card').innerHTML = (it.note ? '<div class="note">From a longer note: ' + esc(it.note) + '</div>' : '') + '<div class="sentence">' + esc(it.sentence) + '</div><div class="tags">'
    + D.tags.map((t, k) => '<label class="tag"><input type="checkbox" data-tag="' + esc(t.id) + '"' + (a.tags.includes(t.id) ? ' checked' : '') + '><span><b>' + (k + 1) + '. ' + esc(t.name) + '</b><small>' + esc(t.description) + '</small></span></label>').join('')
    + '<label class="tag"><input type="checkbox" id="none"' + (a.none ? ' checked' : '') + '><span><b>0. None of them</b></span></label></div>'
    + '<div class="row"><label><input type="checkbox" id="unsure"' + (a.unsure ? ' checked' : '') + '> I am torn on this one</label></div>';
  $('bar').max = D.items.length; $('bar').value = Object.keys(answers).length;
  $('count').textContent = 'Sentence ' + (i + 1) + ' of ' + D.items.length + ' · ' + Object.keys(answers).length + ' answered';
  $('card').querySelectorAll('input').forEach(el => el.addEventListener('change', read));
}
function read() {
  const it = D.items[i]; const tags = [...$('card').querySelectorAll('input[data-tag]:checked')].map(e => e.dataset.tag);
  const none = $('none').checked;
  if (none && tags.length) { $('none').checked = false; }
  if (tags.length && $('none').checked) return;
  if (!tags.length && !none) { delete answers[it.n]; } else { answers[it.n] = { tags, none: none && !tags.length, unsure: $('unsure').checked }; }
  save(); $('bar').value = Object.keys(answers).length; $('count').textContent = 'Sentence ' + (i + 1) + ' of ' + D.items.length + ' · ' + Object.keys(answers).length + ' answered';
}
$('next').onclick = () => { if (i < D.items.length - 1) { i++; draw(); } else { alert('That was the last one. Use "Export my labels" and send the file back.'); } };
$('prev').onclick = () => { if (i > 0) { i--; draw(); } };
document.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT' && e.target.type === 'text') return;
  if (e.key === 'ArrowRight' || e.key === 'Enter') { $('next').click(); return; } if (e.key === 'ArrowLeft') { $('prev').click(); return; }
  const n = Number(e.key); if (Number.isInteger(n) && n >= 0 && n <= D.tags.length) { const box = n === 0 ? $('none') : $('card').querySelectorAll('input[data-tag]')[n - 1]; if (box) { box.checked = !box.checked; read(); } }
});
$('export').onclick = () => {
  const done = Object.keys(answers).length;
  if (done < D.items.length && !confirm('You have answered ' + done + ' of ' + D.items.length + '. Export anyway?')) return;
  const out = { set: D.set, labeler: $('who').value.trim().slice(0, 40), labels: D.items.filter(x => answers[x.n]).map(x => ({ n: x.n, tags: answers[x.n].tags, unsure: !!answers[x.n].unsure })) };
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 1)], { type: 'application/json' }));
  a.download = 'labels-' + (out.labeler || 'friend').toLowerCase().replace(/[^a-z0-9]+/g, '-') + '.json'; a.click();
};
draw();
</script></main></body></html>`;

main().catch(e => { console.error(e); process.exit(1); });
