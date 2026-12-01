// The Ledger showed the Iron Chest's check of app questions as "chest-question entry", the entry's internal type name
// (seen in the launch screenshots, 30 November 2026). It is said in words, and a hit or a skipped check stands out.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { renderLedger, type LedgerView } from '../src/ui/ledger.js';
import { summarize } from '../src/sentinel/analyze.js';

const entry = (seq: number, data: unknown) => ({ seq, ts: '2026-11-30T12:00:00.000Z', type: 'chest-question', data, prev: '', h: 'a'.repeat(64) });

function view(egress: unknown[]): LedgerView {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-ledger-chest-'));
  try {
    const ok = { entries: 0, ok: true, reason: null };
    return { summary: summarize([]), buckets: [], apps: [], egress: egress as LedgerView['egress'], chains: { decisions: ok, egress: ok } };
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

describe('the Ledger says what the Iron Chest check found', () => {
  it('a clean check, a hit and a skipped check are each said in words, in both views', () => {
    const html = renderLedger(view([
      entry(3, { checked: 2, found: [] }),
      entry(2, { checked: 1, found: [{ asker: 'Example App', items: ['Alarm code'] }] }),
      entry(1, { checked: 0, found: [], unchecked: 1, why: 'the queue was full' }),
    ]), 'n');
    expect(html).not.toContain('chest-question');
    expect(html.match(/2 app questions checked: no locked item found/g)).toHaveLength(2);
    expect(html).toContain('<span class="bad">1 app question checked: 1 held a locked item (from Example App)</span>');
    expect(html).toContain('<span class="bad">1 app question was not checked against the Chest</span>');
    expect(html).not.toContain('Alarm code');
  });
  it('a question the Iron Chest could not check is said as that, never as a hit (referee, 30 November 2026)', () => {
    const marker = '(the Iron Chest could not be read)';
    expect(fs.readFileSync(path.resolve(__dirname, '../src/chest/chest.ts'), 'utf8')).toContain(`return ['${marker}']`);
    const html = renderLedger(view([entry(1, { checked: 2, found: [{ asker: 'Example App', items: [marker] }] })]), 'n');
    expect(html).toContain('<span class="bad">2 app questions checked: 1 could not be checked because the Iron Chest could not be read</span>');
    expect(html).not.toContain('held a locked item');
  });
  it('says when the page covers only the newest rows of a longer record (the simple view shows fewer still, so it does not say "showing")', () => {
    const v = view([entry(9, { checked: 1, found: [] })]);
    v.chains.egress = { entries: 12, ok: true, reason: null, held: 2 };
    expect(renderLedger(v, 'n')).toContain('This page covers the newest 1 of 10 entries; the older ones stay in the record.');
    v.chains.egress = { entries: 3, ok: true, reason: null, held: 2 };
    expect(renderLedger(v, 'n')).not.toContain('This page covers the newest');
  });
});
