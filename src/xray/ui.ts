/**
 * The X-ray page's controls. Text from an export is only ever put on the page with textContent, never parsed as HTML.
 * Nothing is stored (no cookies, no storage) and nothing is sent: the page's security policy blocks every connection.
 */
import { analyzeExport, CATEGORIES, CATEGORY_INFO, type CategoryId, type XrayFile, type XrayResult } from './analyze.js';
import { CARD_SIZE, cardFor, cardText, drawCard, fmt } from './card.js';

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  return el as T;
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function fromFile(f: File): XrayFile {
  return { name: f.webkitRelativePath || f.name, size: f.size, read: (a, b) => f.slice(a, b).arrayBuffer() };
}

export function startPage(): void {
  const status = $('status');
  const drop = $<HTMLButtonElement>('drop');
  const fileIn = $<HTMLInputElement>('file-in');
  const results = $('results');
  const cardImg = $<HTMLImageElement>('card-img');
  const countsText = $<HTMLTextAreaElement>('counts-text');
  const cardNote = $('card-note');
  let busy = false;
  let cardUrl: string | null = null;
  let current: XrayResult | null = null;

  const say = (text: string, bad = false) => {
    status.className = bad ? 'status bad' : 'status';
    status.replaceChildren(document.createTextNode(text));
  };
  say('');

  const net = $('netstate');
  // A security policy is in force only from the document's head. Inside a viewer that puts this page in its own body, the
  // page's policy is ignored and the viewer's applies, which may allow connections (found in a browser, 2026-10-21: a viewer
  // policy in the head first made this check claim a block that was not there). So the page claims that nothing can be
  // sent only when a policy in the head blocks every connection, and otherwise says only what its code does.
  const blocked = [...document.querySelectorAll('head > meta[http-equiv="Content-Security-Policy"]')]
    .some(m => /(?:^|;)\s*connect-src\s+'none'\s*(?:;|$)/.test(m.getAttribute('content') ?? ''));
  const showNet = () => {
    net.textContent = !navigator.onLine
      ? 'Your device is offline. Everything here still works.'
      : blocked
        ? 'Online or not, this page cannot send anything: its security rules block every connection.'
        : 'This page is shown inside a viewer, whose security rules apply here. The page itself sends nothing: it has no code that could.';
  };
  showNet();
  window.addEventListener('online', showNet);
  window.addEventListener('offline', showNet);

  // A file dropped outside the drop zone would make the browser open it in this tab: never let that happen.
  for (const t of ['dragover', 'drop']) window.addEventListener(t, e => e.preventDefault());
  const broke = () => { if (busy) say('Something went wrong on this page. Nothing was sent anywhere. Reload the page and try again.', true); };
  window.addEventListener('error', broke);
  window.addEventListener('unhandledrejection', broke);

  const clear = () => {
    if (cardUrl) URL.revokeObjectURL(cardUrl);
    cardUrl = null;
    current = null;
    cardImg.removeAttribute('src');
    results.hidden = true;
    $('cats').replaceChildren();
    $('notes').replaceChildren();
    countsText.hidden = true;
    countsText.value = '';
    cardNote.textContent = '';
    fileIn.value = '';
  };

  async function run(list: File[]): Promise<void> {
    if (busy) return;
    if (!list.length) { say('No file was dropped. Drop the .zip you downloaded, or press the box to choose it.', true); return; }
    busy = true;
    clear();
    drop.setAttribute('aria-busy', 'true');
    const name = list.length === 1 ? `"${list[0].name}"` : `${fmt(list.length)} files`;
    const bar = el('div', 'bar');
    const fill = el('span');
    bar.append(fill);
    const line = el('span', undefined, `Reading ${name} on this device...`);
    status.className = 'status';
    status.replaceChildren(line, bar);
    try {
      const out = await analyzeExport(list.map(fromFile), {
        progress: (done, total) => {
          line.textContent = `Sorting sentences on this device: ${fmt(done)} of ${fmt(total)} ${total === 1 ? 'document' : 'documents'}...`;
          fill.style.width = `${Math.round((100 * done) / Math.max(1, total))}%`;
        },
      });
      if (!out.ok) { say(out.error, true); return; }
      current = out.result;
      const took = out.result.ms < 1000 ? 'under a second' : `${(out.result.ms / 1000).toFixed(1)} seconds`;
      say(`Done in ${took}. Nothing left this device.`);
      await show(out.result);
    } catch {
      clear();
      say('Something went wrong while showing the result. Nothing was sent anywhere. Reload the page and try again.', true);
    } finally {
      busy = false;
      drop.removeAttribute('aria-busy');
    }
  }

  function exampleList(id: CategoryId, r: XrayResult): HTMLElement | null {
    const items = r.examples[id];
    if (!items.length) return null;
    // Shown masked: every detected part and every word with a number in it is dots until the person asks to see it.
    const ul = el('ul', 'examples');
    ul.setAttribute('aria-label', `Examples, masked: ${CATEGORY_INFO[id].label}`);
    for (const ex of items) {
      const li = el('li');
      const text = el('span', 'ex-text', ex.masked);
      const reveal = el('button', 'btn small', 'Reveal');
      reveal.type = 'button';
      reveal.setAttribute('aria-pressed', 'false');
      reveal.addEventListener('click', () => {
        const open = reveal.getAttribute('aria-pressed') !== 'true';
        text.textContent = open ? ex.text : ex.masked;
        text.classList.toggle('shown', open);
        reveal.textContent = open ? 'Hide' : 'Reveal';
        reveal.setAttribute('aria-pressed', String(open));
      });
      li.append(text, reveal);
      ul.append(li);
    }
    const box = ul;
    return box;
  }

  async function show(r: XrayResult): Promise<void> {
    $('results-title').textContent = `What your ${r.source} export holds`;
    const [one, many] = r.unit;
    $('summary').textContent = `${fmt(r.docs)} ${r.docs === 1 ? one : many} with words you wrote, ${fmt(r.sentences)} ${r.sentences === 1 ? 'sentence' : 'sentences'} in all.`
      + (r.aiReplies ? ` ${fmt(r.aiReplies)} AI ${r.aiReplies === 1 ? 'reply was' : 'replies were'} set aside: they are not your words.` : '')
      + ' Each sentence is counted once, under the strictest kind it holds.';
    const cats = $('cats');
    const max = Math.max(1, ...CATEGORIES.map(id => r.counts[id]));
    for (const id of CATEGORIES) {
      const n = r.counts[id];
      const li = el('li', id === 'instructions' ? 'cat instr' : 'cat');
      const head = el('div', 'cat-head');
      const bar = el('div', 'cat-bar');
      const fill = el('span');
      fill.style.width = `${n ? Math.max(1, Math.round((100 * n) / max)) : 0}%`;
      bar.append(fill);
      head.append(el('span', 'cat-label', CATEGORY_INFO[id].label), el('span', n ? 'cat-n' : 'cat-n zero', fmt(n)), el('span', 'cat-blurb', CATEGORY_INFO[id].blurb), bar);
      li.append(head);
      const ex = exampleList(id, r);
      if (ex) li.append(ex);
      cats.append(li);
    }
    const flagged = CATEGORIES.reduce((s, id) => s + r.counts[id], 0);
    $('rest').textContent = `The other ${fmt(Math.max(0, r.sentences - flagged))} sentences hold none of these by the rules this page runs. Shrugbit's local AI sorts them further once you keep your history in Shrugbit.`;
    const notes = $('notes');
    for (const n of r.notes) notes.append(el('li', undefined, n));
    $('notes-box').hidden = r.notes.length === 0;
    results.hidden = false;
    await makeCard(r);
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  async function makeCard(r: XrayResult): Promise<void> {
    const canvas = document.createElement('canvas');
    canvas.width = CARD_SIZE.width;
    canvas.height = CARD_SIZE.height;
    const g = canvas.getContext('2d');
    if (!g) return;
    drawCard(g, cardFor(r));
    const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/png'));
    if (!blob) return;
    cardUrl = URL.createObjectURL(blob);
    cardImg.src = cardUrl;
  }

  drop.addEventListener('click', () => { if (!busy) fileIn.click(); });
  fileIn.addEventListener('change', () => { void run([...(fileIn.files ?? [])]); });
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('over'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => {
    e.preventDefault();
    drop.classList.remove('over');
    const dt = e.dataTransfer;
    if (!dt) return;
    const folder = [...dt.items].some(i => i.kind === 'file' && (i.webkitGetAsEntry?.()?.isDirectory ?? false));
    if (folder) { say('That is a folder. Drop the .zip you downloaded, or the conversations.json inside the folder.', true); return; }
    void run([...dt.files]);
  });

  $('save-card').addEventListener('click', () => {
    if (!cardUrl) return;
    const a = document.createElement('a');
    a.href = cardUrl;
    a.download = 'my-ai-history-xray.png';
    a.click();
    // Some viewers block downloads without a word (an artifact viewer does, 2026-10-29): never leave the click silent.
    cardNote.textContent = 'If your browser saved it, it is in your downloads as my-ai-history-xray.png. Some viewers block downloads: then right-click or long-press the card above and choose Save image.';
  });
  $('copy-counts').addEventListener('click', async () => {
    if (!current) return;
    const text = cardText(cardFor(current));
    try {
      await navigator.clipboard.writeText(text);
      cardNote.textContent = 'The counts are copied. They hold no words from your export.';
    } catch {
      countsText.hidden = false;
      countsText.value = text;
      countsText.select();
      cardNote.textContent = 'This browser blocked copying: the counts are selected below, copy them with your keyboard.';
    }
  });
  $('again').addEventListener('click', () => {
    clear();
    say('');
    drop.focus();
    window.scrollTo({ top: drop.getBoundingClientRect().top + window.scrollY - 80, behavior: 'smooth' });
  });
}
