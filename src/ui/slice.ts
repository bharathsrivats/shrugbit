import type { SliceState, SliceVersion } from '../connect/slices.js';
import { esc, page, when } from './layout.js';

export interface SliceView {
  grant: { id: string; vendor: string; active: boolean };
  current: SliceState | null;
  /** Its saved text does not match its record: nothing from it is shown or shared, and the owner can remove it. */
  damaged?: boolean;
  versions: SliceVersion[];
  /** First characters of recent versions, so you can see what a restore would bring back. */
  previews: Record<number, string>;
  /** Versions whose text was deleted when the notebook was emptied: nothing to restore. */
  gone?: number[];
}

export function renderSlice(v: SliceView, nonce: string): string {
  const cur = v.current;
  const lines = (cur?.content ?? '').split('\n').filter(l => l.trim());
  const versionRows = v.versions.map(x => `<tr>
    <td>v${x.v}</td><td class="muted">${when(x.ts, false)}</td>
    <td>${x.by === 'app' ? esc(v.grant.vendor) : 'you'}</td><td>${esc(x.action)}</td><td>${x.bytes} bytes</td>
    <td>${cur && cur.version === x.v ? '<span class="pill pill-ok">current</span>' : v.gone?.includes(x.v) ? '<span class="muted">text deleted</span>' : `<button class="link" data-action="restore" data-v="${x.v}">Restore</button>`}
      ${v.previews[x.v] ? `<details><summary class="muted">preview</summary><pre class="box">${esc(v.previews[x.v])}</pre></details>` : ''}</td>
  </tr>`).join('');

  const body = `
<p><a href="/share">&larr; Share</a></p>
<h1>The notebook ${esc(v.grant.vendor)} keeps about you</h1>
<p class="lead basic">Only ${esc(v.grant.vendor)} and you can see this.</p>
<p class="lead adv">Only ${esc(v.grant.vendor)} and you can see this. It is not part of your notes, it is never shown to other apps, and it is not searched or used to answer questions. It reaches your own notes only if you copy lines over yourself.</p>
${v.grant.active ? '' : `<div class="notice">This connection is not active, so the app cannot read or change this. ${cur || v.damaged ? 'Its notebook is kept here for you to read or empty; pressing Revoke deletes a notebook, a connection that ended by itself keeps it.' : 'There is no notebook here.'}</div>`}

${v.damaged ? `<div class="notice">This notebook is damaged: its saved text does not match its record, so nothing from it is shown here or given to ${esc(v.grant.vendor)}. Restore the slices folder from a backup, or remove it. <button type="button" class="link" data-action="remove">Remove this damaged notebook</button></div>` : ''}
<section class="card">
  <h2>${cur ? `Current version (v${cur.version}, ${cur.bytes} bytes, ${cur.updated ? when(cur.updated, false) : ''})` : 'Nothing written yet'}</h2>
  ${lines.length ? `<form id="promote">
    <p class="hint">Tick the lines you want to keep and copy them into your own notes.</p>
    ${lines.map((l, i) => `<label class="check" style="display:block;margin:0.2rem 0"><input type="checkbox" name="line" value="${esc(l)}" data-i="${i}"> <span class="line-text">${esc(l)}</span></label>`).join('')}
    <div class="row" style="margin-top:0.6rem">
      <select name="share" aria-label="Sharing level for the copied notes"><option value="personal" selected>Copy as personal notes</option><option value="private">Copy as private notes</option></select>
      <button type="submit">Copy ticked lines into my notes</button>
      <button type="button" class="link" data-action="clear">Empty this notebook</button>
    </div>
  </form>` : '<p class="muted">Empty.</p>'}
</section>

<section class="card">
  <h2>History</h2>
  <p class="hint adv">Every change is a version. Restoring one makes it the newest version. Emptying the notebook deletes the text of every version.</p>
  ${versionRows ? `<div class="table-wrap"><table><thead><tr><th>Version</th><th>When</th><th>By</th><th>What</th><th>Size</th><th></th></tr></thead><tbody>${versionRows}</tbody></table></div>` : '<p class="muted">No history yet.</p>'}
</section>`;

  const script = `
const GRANT = ${JSON.stringify(v.grant.id)};
handlers.restore = async (el) => { await api('/api/slice/revert', { grantId: GRANT, version: Number(el.dataset.v) }); location.reload(); };
handlers.remove = async () => { if (!(await askFirst('Remove this damaged notebook? Its versions go too, and it cannot be restored here.', 'Remove it'))) return; await api('/api/slice/remove', { grantId: GRANT }); location.reload(); };
handlers.clear = async () => { if (!(await askFirst('Empty this notebook? The text of every version is deleted and cannot be restored.', 'Empty it'))) return; await api('/api/slice/clear', { grantId: GRANT }); location.reload(); };
const promote = document.getElementById('promote');
if (promote) promote.addEventListener('submit', async (e) => {
  e.preventDefault();
  const lines = [...promote.querySelectorAll('input[name=line]:checked')].map(x => x.value);
  try {
    const r = await api('/api/slice/promote', { grantId: GRANT, lines, share: promote.share.value });
    toast('Copied ' + r.added + ' line' + (r.added === 1 ? '' : 's') + ' into your notes');
  } catch (err) { toast(err.message, true); }
});
`;
  return page({ title: 'Slice', tab: 'share', body, script, nonce });
}
