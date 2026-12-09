/**
 * The waiting sentences by suggestion, drawn in the browser from /api/review/grid: one column per suggested everyday tag
 * with its count, five of its lines to read first and a "Review N lines" button; the sentences that stay private by default, by area,
 * with no bulk path at all; and the sentences with no clear suggestion. Shown on the Import page after a save and on the Tags page.
 *
 * "Review N lines" opens every line of the column with a tick box, none ticked: the suggestions for waiting sentences are right only
 * 55% to 67% of the time on the development sets (BENCHMARKS section 55), so nothing is filed that the person did not tick.
 * "Approve ticked" sends only the ticked lines through /api/review/decide-batch in groups of 8 (the batch path's limit) with the
 * column's tag as `suggested`; the server files only lines whose suggestion is still that tag and skips the rest, which keep waiting.
 */
export const GRID_JS = `
let gridCols = [];
let gridBox = null;
let gridOpen = null;
async function drawGrid(boxId, opts) {
  gridBox = [boxId, opts];
  const box = document.getElementById(boxId);
  if (!box) return;
  let r;
  try { r = await api('/api/review/grid', {}); } catch (err) { box.innerHTML = ''; return; }
  gridCols = r.columns || [];
  gridOpen = null;
  const total = gridCols.reduce((n, c) => n + c.count, 0);
  // Lines still waiting for the sorting model are not in any column (walk 2026-11-27, D1): the empty words never claim all is sorted
  // while they wait; the server's one line says how many, that no app reads them, and what to do if no model can sort them. On the Tags page
  // Review below says it (where: 'below'), so it is not said twice.
  const waits = r.unsorted && (r.unsorted.count === null || r.unsorted.count > 0) && r.unsorted.line && !(opts && opts.where === 'below') ? '<p class="hint unsorted-line">' + esc(r.unsorted.line) + '</p>' : '';
  if (!total) { box.innerHTML = waits || (opts && opts.empty ? '<p class="hint">' + esc(opts.empty) + '</p>' : ''); return; }
  // Where the one-by-one questions are: below on the Tags page, a link from anywhere else.
  const where = opts && opts.where === 'below' ? 'below' : 'on the <a href="/tags"><span class="adv">Tags</span><span class="basic">Review</span> page</a>';
  const say = (c) => esc(c.name) + ' ' + c.count + (c.private ? ' kept private' : '');
  const head = '<p class="grid-sum"><b>' + gridCols.map(say).join(', ') + '</b></p>';
  const col = (c) => '<div class="grid-col' + (c.private ? ' grid-private' : '') + '" role="group" aria-label="' + esc(c.name + ', ' + c.count + ' waiting') + '">'
    + '<h3>' + esc(c.name) + ' <span class="pill ' + (c.private ? 'share-private' : 'pill-plain') + '">' + c.count + '</span></h3>'
    + '<p class="hint">' + (c.approve ? 'Shrugbit guesses ' + esc(c.name) + ' for ' + (c.count === 1 ? 'this line' : 'these ' + c.count + ' lines') + '. A few of them:'
      : c.private ? 'These stay private: a locked area or a close call into one. Only you can file them, one by one, ' + where + '.'
      : 'Shrugbit has no clear suggestion for these. Answer them one by one, ' + where + ', whenever you like.') + '</p>'
    + '<ul class="grid-sample">' + c.sample.map(t => '<li>' + esc(t) + '</li>').join('') + '</ul>'
    + (c.count > c.sample.length ? '<p class="hint">and ' + (c.count - c.sample.length) + ' more.</p>' : '')
    + '<div class="row">' + (c.approve
      ? '<button type="button" data-action="review-column" data-col="' + esc(c.id) + '">Review ' + c.count + (c.count === 1 ? ' line' : ' lines') + '</button>'
      : c.private ? '<span class="pill share-private">Keep private (default)</span>' : '') + '</div></div>';
  box.innerHTML = head + '<div class="grid">' + gridCols.map(col).join('') + '</div><div id="grid-review" class="grid-review" hidden></div>' + waits;
}
// The lines of one suggested tag, each with a tick box, none ticked: the person reads and ticks what belongs there.
handlers['review-column'] = (el) => {
  const c = gridCols.find(x => x.id === el.dataset.col);
  const panel = document.getElementById('grid-review');
  if (!c || !c.approve || !panel) return;
  gridOpen = c;
  panel.hidden = false;
  panel.innerHTML = '<h3 id="grid-review-head" tabindex="-1">Review: ' + esc(c.name) + ', ' + c.lines.length + (c.lines.length === 1 ? ' line' : ' lines') + '</h3>'
    + '<p class="notice">These are guesses: about 6 in 10 are right, so read before you approve. On test notes, 55% to 67% of them were right.</p>'
    + '<div class="row"><button type="button" data-action="grid-select-all">Select all</button><button type="button" class="link" data-action="grid-clear">Clear</button></div>'
    + '<div class="grid-lines">' + c.lines.map((l, i) => '<label class="check"><input type="checkbox" data-grid-line="' + esc(c.id) + '" value="' + i + '"> <span>' + esc(l.text) + ' <span class="hint">(' + esc(l.title) + ')</span></span></label>').join('') + '</div>'
    + '<div class="row"><button type="button" class="primary" id="grid-approve" data-action="approve-ticked" disabled>Approve ticked (0)</button><button type="button" class="link" data-action="grid-close">Close</button></div>'
    + '<p class="hint">Only the lines you tick are filed as ' + esc(c.name) + ', and an app you allowed ' + esc(c.name) + ' can then read them. Lines you leave unticked keep waiting, private as they are.</p>';
  const h = document.getElementById('grid-review-head');
  if (h) { h.focus(); if (h.scrollIntoView) h.scrollIntoView({ block: 'start' }); }
};
function gridTicked() { return [...document.querySelectorAll('input[data-grid-line]')].filter(i => i.checked && gridOpen && i.dataset.gridLine === gridOpen.id); }
function gridCount() {
  const b = document.getElementById('grid-approve');
  if (!b) return;
  const n = gridTicked().length;
  b.textContent = 'Approve ticked (' + n + ')';
  b.disabled = n === 0;
}
document.addEventListener('change', (e) => { if (e.target && e.target.dataset && e.target.dataset.gridLine !== undefined) gridCount(); });
handlers['grid-select-all'] = () => { for (const i of document.querySelectorAll('input[data-grid-line]')) i.checked = true; gridCount(); };
handlers['grid-clear'] = () => { for (const i of document.querySelectorAll('input[data-grid-line]')) i.checked = false; gridCount(); };
handlers['grid-close'] = () => { const p = document.getElementById('grid-review'); if (p) { p.hidden = true; p.innerHTML = ''; } gridOpen = null; };
handlers['approve-ticked'] = async (el) => {
  const c = gridOpen;
  if (!c) return;
  const lines = gridTicked().map(i => c.lines[Number(i.value)]).filter(Boolean).map(l => ({ fileId: l.fileId, key: l.key }));
  if (!lines.length) { toast('Tick the lines that belong in ' + c.name + ' first.', true); return; }
  el.disabled = true;
  let filed = 0, skipped = 0;
  try {
    for (let i = 0; i < lines.length; i += 8) {
      el.textContent = 'Approving ' + Math.min(i + 8, lines.length) + ' of ' + lines.length + '...';
      const r = await api('/api/review/decide-batch', { lines: lines.slice(i, i + 8), suggested: c.tag });
      filed += r.filed; skipped += r.skipped;
    }
    toast('Filed ' + filed + (filed === 1 ? ' line' : ' lines') + ' as ' + c.name + '.' + (skipped ? ' ' + skipped + ' changed meanwhile and still wait for you.' : ''));
  // The groups filed before a failure are said with the failure, never lost.
  } catch (err) { toast((filed || skipped ? 'Filed ' + filed + ' of ' + lines.length + ' lines before this stopped; the rest still wait for you. ' : '') + err.message, true); }
  if (typeof load === 'function') await load(); else if (gridBox) await drawGrid(gridBox[0], gridBox[1]);
};
`;

export const GRID_CSS = `
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: 0.8rem; margin: 0.6rem 0; }
.grid-col { border: 1px solid var(--border); border-radius: var(--radius-sm, 8px); padding: 0.6rem 0.8rem; background: var(--card2); min-width: 0; }
.grid-col h3 { margin: 0 0 0.3rem; }
.grid-sample { margin: 0.3rem 0; padding-left: 1.1rem; overflow-wrap: anywhere; }
.grid-sum { overflow-wrap: anywhere; }
.grid-review { border: 1px solid var(--border); border-radius: var(--radius-sm, 8px); padding: 0.6rem 0.8rem; margin: 0.6rem 0; }
.grid-review h3 { margin: 0 0 0.4rem; }
.grid-lines { display: grid; gap: 0.3rem; margin: 0.5rem 0; }
.grid-lines .check { display: flex; align-items: flex-start; gap: 0.5rem; overflow-wrap: anywhere; }
`;
