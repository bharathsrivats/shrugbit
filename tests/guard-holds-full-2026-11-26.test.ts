// 2026-11-26 (PM finding): `shrugbit guard holds` cut every value at 120 characters, so a long folder path hid the destination from the
// person asked to approve it, and a value Guard itself had cut at 254 characters looked whole and could be approved, which would let
// through every other destination that begins the same way. In Terminal every address is now whole; one Guard could not keep whole
// says so and cannot be approved. Made-up addresses only.
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { approveDestination, approvedFor, holdLine, listHolds, recordHold } from '../src/guard/destinations.js';
import { holdMessage, isApproved, destinationsIn, type Destination } from '../src/guard/destination-rules.js';
import { guardView, renderGuard } from '../src/ui/guard.js';

const dirs: string[] = [];
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const vault = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-holds-full-')); dirs.push(d); return d; };
const at = new Date('2026-11-26T10:00:00Z').toISOString();
const LONG_PATH = `/private/var/folders/made/up/${'a-folder-with-a-long-name/'.repeat(6)}docs/call-the-bank-about-the-account.txt`;
const LONG_MAIL = `${'made.up.person.'.repeat(18)}end@a-made-up-domain-for-the-test.example`;
const OVER = `file ${'x'.repeat(300)} END-OF-THE-DESTINATION`;
/** As Guard keeps a destination it cannot read as a plain address and that is too long: its first 254 characters. */
const CUT = OVER.slice(0, 254);

describe('a held destination is shown whole, or said to be cut and refused', () => {
  it('guard holds prints a long path, a long address and a long tool name in full', () => {
    expect(LONG_PATH.length).toBeGreaterThan(160);
    expect(LONG_MAIL.length).toBeGreaterThan(254);
    const tool = `move_${'file_'.repeat(14)}now`;
    const line = holdLine({ at, server: 'Files', tool, destinations: [LONG_PATH, LONG_MAIL] });
    for (const want of [LONG_PATH, LONG_MAIL, tool]) expect(line).toContain(want);
    expect(line).not.toContain('…');
    expect(line).not.toContain('cut');
  });
  it('control characters are still shown as codes, at any length', () => {
    const line = holdLine({ at, server: 'Files', tool: 'send', destinations: [`${'p'.repeat(150)}\u001b[2J‮tail`] });
    expect(line).toContain('<U+001B>');
    expect(line).toContain('<U+202E>');
    expect(line).toContain('tail');
  });
  it('a value as long as what Guard keeps is marked as possibly cut, and cannot be approved or let anything through', () => {
    const root = vault();
    const line = holdLine({ at, server: 'Files', tool: 'move_file', destinations: [CUT] });
    expect(line).toContain(CUT);
    expect(line).toContain('Guard keeps only the first 254 characters');
    expect(() => approveDestination(root, 'Files', `other:${CUT}`)).toThrow(/first 254 characters/);
    expect(approvedFor(root, 'Files').destinations).toEqual([]);
    // An approval made before this, of a cut value, no longer lets through whatever begins the same way.
    const old = { destinations: [`other:${CUT}`], domains: [] };
    expect(isApproved(old, { kind: 'other', value: CUT } as Destination)).toBe(false);
    const said = holdMessage('Files', [CUT], true, 'other');
    expect(said).toContain('cannot be approved');
    expect(said).not.toContain('shrugbit guard allow');
  });
  it('control: one character shorter is a whole value: shown, approvable, and then let through', () => {
    const root = vault();
    const whole = CUT.slice(0, 253);
    expect(holdLine({ at, server: 'Files', tool: 'move_file', destinations: [whole] })).not.toContain('Guard keeps only');
    expect(approveDestination(root, 'Files', `other:${whole}`)).toBe(`other:${whole}`);
    expect(isApproved(approvedFor(root, 'Files'), { kind: 'other', value: whole } as Destination)).toBe(true);
    expect(destinationsIn('sam@example.com').length).toBe(1);
  });
  it('the Guard page marks a cut value and a shortened one, says how to see all of them and the ones past twenty', () => {
    const root = vault();
    recordHold(root, { at, server: 'Files', tool: 'move_file', destinations: [LONG_MAIL, CUT] });
    recordHold(root, { at, server: 'Mail', tool: 'send', destinations: Array.from({ length: 23 }, (_, i) => `person${i}@a-made-up-domain.example`) });
    const html = renderGuard(guardView(root, {}, false), 'n');
    // Longer than any real address: shortened and never offered, with the way to see all of it.
    expect(html).toContain(`(${LONG_MAIL.length} characters: too long to be a real address)`);
    expect(html).toContain('Only the first 60 are shown here');
    expect(html).not.toContain('data-value="made');
    expect(html).toContain(CUT);
    expect(html).toContain('Guard keeps only the first 254 characters');
    expect(html).toContain('and 3 more not shown here');
    expect(html).toContain('shrugbit guard holds');
    expect(listHolds(root).length).toBe(2);
  });
});
