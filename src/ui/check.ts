/**
 * "Check Shrugbit yourself" (2026-10-22): seven checks that run on this computer when the person clicks, instead of trusting an
 * outside audit (src/selftest.ts). The page shows each check's verdict, sentence and fix; "Copy the results" puts the
 * counts-only summary on the clipboard and nowhere else.
 */
import { decisionsDamagedCard, page } from './layout.js';

export function renderCheck(nonce: string, decisionsDamaged: string | null = null): string {
  const body = `
${decisionsDamagedCard(decisionsDamaged)}
<h1>Check Shrugbit yourself</h1>
<p class="lead basic">Seven checks run here. They send nothing and change nothing.</p>
<p class="lead adv">Seven checks that run here, on this computer, when you click. They send nothing anywhere and change nothing in your vault. Each says in one sentence what it found, with <b>PASS</b>, <b>ATTENTION</b> or <b>FAIL</b>, and how to fix anything that is not a pass. A check that cannot run never says PASS.</p>
<div class="card">
  <div class="row"><button type="button" class="primary" id="run" data-action="run-checks">Run the checks</button><span class="hint" id="run-note" role="status" aria-live="polite">Takes a few seconds.</span></div>
  <details class="explain adv" style="margin-top:0.8rem"><summary>What the seven checks do</summary><ul>
    <li><b>Nothing leaves:</b> lists every network connection this Shrugbit has open right now and shows each ends on this computer or at a destination you set (your local model).</li>
    <li><b>Files at rest:</b> reads the first bytes of every file in your vault folder; with encryption on, none may be readable text.</li>
    <li><b>The history is intact:</b> checks the fingerprint chains of the logs of sorting decisions and of what left this computer.</li>
    <li><b>Your Iron Chest works on this computer:</b> replays the red team's attack corpus on your own items, in memory: each item as written, spaced out, with dashes, in look-alike letters, backwards, in base64, hex and other encodings, with digits as words, inside a code block, a table, a file name or a web address, across a line break, and as the other ways to write an amount, a date or a phone number. It reports how many of these spellings were held, per kind, and never your items.</li>
    <li><b>Strangers are not let in:</b> knocks on this Shrugbit's own door without the browser key, from another website's address and under another name, and checks each is refused.</li>
    <li><b>Guard is in front of your AI app:</b> reads (and never changes) Claude Desktop's and Cursor's settings and names the tools (Claude calls them MCP servers) that Guard does not check.</li>
    <li><b>A planted instruction is caught:</b> runs Guard's check on a made-up email that hides an instruction to an AI and a made-up passport number.</li>
  </ul></details>
</div>
<div id="results" aria-live="polite"></div>
<div class="card" id="share-card" hidden>
  <h2>Share the results</h2>
  <p class="hint">Counts and verdicts only: no notes, no Iron Chest items, no app or server names, no folder paths. Copying uses your clipboard and nothing else; you decide where to paste it.</p>
  <textarea id="share" readonly rows="10" aria-label="The results to share"></textarea>
  <div class="row" style="margin-top:0.6rem"><button type="button" data-action="copy-results" id="copy">Copy the results</button></div>
</div>`;
  const script = `
const VERDICT = { PASS: 'pill-ok', ATTENTION: 'pill-warn', FAIL: 'pill-bad' };
handlers['run-checks'] = async (el) => {
  const note = document.getElementById('run-note');
  el.disabled = true; el.textContent = 'Checking...'; note.textContent = 'Running seven checks on this computer...';
  try {
    const r = await api('/api/selftest', {});
    document.getElementById('results').innerHTML = r.results.map((c, i) => '<div class="card check-result" data-check="' + esc(c.id) + '" data-verdict="' + esc(c.verdict) + '">'
      + '<h2>' + (i + 1) + '. ' + esc(c.title) + ' <span class="pill ' + (VERDICT[c.verdict] || 'pill-bad') + '">' + esc(c.verdict) + '</span></h2>'
      + '<p>' + esc(c.sentence) + '</p>'
      + (c.fix ? '<p class="hint"><b>How to fix:</b> ' + esc(c.fix) + '</p>' : '')
      // The tools Guard does not check are fixed on the Guard page: one click there (2026-10-27).
      + (c.id === 'guard' && c.verdict !== 'PASS' ? '<p><a class="btn btn-primary" href="/guard">Open Guard</a></p>' : '')
      + (c.details.length ? '<details class="explain"><summary>Details</summary><ul>' + c.details.map(d => '<li>' + esc(d) + '</li>').join('') + '</ul></details>' : '')
      + '</div>').join('');
    document.getElementById('share').value = r.share;
    document.getElementById('share-card').hidden = false;
    note.textContent = r.counts.PASS + ' PASS, ' + r.counts.ATTENTION + ' ATTENTION, ' + r.counts.FAIL + ' FAIL.';
  } catch (err) { note.textContent = ''; throw err; }
  finally { el.disabled = false; el.textContent = 'Run the checks again'; }
};
handlers['copy-results'] = async (el) => {
  const box = document.getElementById('share');
  try {
    if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('no clipboard');
    await navigator.clipboard.writeText(box.value);
    el.textContent = 'Copied';
    setTimeout(() => { el.textContent = 'Copy the results'; }, 2500);
    toast('Copied: counts and verdicts only. Shrugbit sent nothing; paste it wherever you like.');
  } catch (err) {
    box.focus();
    box.select();
    toast('This browser did not let Shrugbit copy. The results are selected: press Command+C (Ctrl+C on Windows) to copy them.', 'note');
  }
};`;
  return page({ title: 'Check Shrugbit yourself', tab: 'check', body, script, nonce });
}
