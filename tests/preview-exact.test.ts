// "The exact file it would get on its first call": the Apps page's preview must be byte-identical to the new connection's
// first get_context, including the profile the person approved, which comes first. In the walk-through on 2026-10-02 the
// preview left the profile out (138 tokens shown, 217 received).
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItem, listContext } from '../src/context/vault.js';
import { analyzeFile } from '../src/sentinel/analyze.js';
import { recordUser } from '../src/sentinel/state.js';
import { saveDraft, approveProfileFile } from '../src/profile/store.js';
import { previewScope } from '../src/connect/scope.js';
import { createGrant } from '../src/connect/grants.js';
import { handleMcp, resetRateLimits } from '../src/connect/mcp.js';
import { KINDS } from '../src/context/doc.js';
import type { Silo } from '../src/context/silo.js';

describe('the connection preview', () => {
  it('is the exact first file, profile included', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-preview-'));
    for (const [text, silo] of [['Is learning Italian for a trip to Bologna.', 'learning'], ['Has therapy on Thursdays.', 'health']] as Array<[string, Silo]>) {
      const n = addItem({ kind: 'about', text, share: 'personal' }, root);
      for (const s of analyzeFile(listContext(root).find(f => f.id === n.id)!, root).spans) recordUser(root, n.id, s.key, { silo, sub: silo === 'health' ? 'care' : 'languages' });
    }
    saveDraft({ files: { 'preferences.md': '# Preferences\n\n- Prefers bullet points.\n' }, flags: [], held: [], model: 'test', created: new Date().toISOString() }, root);
    approveProfileFile('preferences.md', root);
    const scope = { kinds: [...KINDS], shares: ['personal', 'public'] as Array<'personal' | 'public'>, silos: ['learning', 'style'] as Silo[], mode: 'read' as const };
    const pv = previewScope(listContext(root), scope, 'Claude', root);
    const { grant } = createGrant({ vendor: 'Claude', kinds: scope.kinds, shares: scope.shares, silos: scope.silos, mode: 'read' }, root);
    resetRateLimits();
    const r = await handleMcp({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_context', arguments: {} } }, { root, grant, surface: 'mcp-http' }) as { result: { content: Array<{ text: string }> } };
    expect(pv.markdown).toContain('Prefers bullet points');
    expect(pv.markdown).not.toContain('therapy');
    expect(r.result.content[0].text).toBe(pv.markdown);
  });
});
