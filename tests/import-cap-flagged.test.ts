// R1-I1 (2026-11-21): the report lists stop at 25 sentences each, and the result screen chose its "everyday" example by looking in those
// lists. A note whose secret or locked line came after the 25th was not in them, so its title could show under an "everyday" pill.
// Now the report names every flagged title (complete, whatever the cap), the screen never shows one as everyday, and the full lists say
// "and N more" for what they cut. Made-up notes, the real import code, the page's own script.
import { describe, it, expect } from 'vitest';
import { writeZip } from '../src/import/index.js';
import { prepareImportMany, titleLocked, type ImportReport } from '../src/import/report.js';
import { ruleSilos } from '../src/context/silo.js';
import { injectionReason } from '../src/sentinel/detect.js';
import { renderImport } from '../src/ui/import.js';
import { runPage } from './helpers/page-vm.js';

const te = new TextEncoder();
const chat = (name: string, lines: string[], i: number) => ({ uuid: `u${i}`, name, summary: '', created_at: '2026-09-01T10:00:00Z', updated_at: '2026-09-01T11:00:00Z',
  chat_messages: lines.map((t, k) => ({ uuid: `m${i}-${k}`, sender: 'human', text: t, content: [{ type: 'text', text: t }], created_at: '2026-09-01T10:00:00Z', attachments: [], files: [] })) });
const zip = (chats: unknown[]) => writeZip([{ path: 'conversations.json', data: te.encode(JSON.stringify(chats)) }, { path: 'users.json', data: te.encode('[]') }], { date: new Date('2026-09-01T00:00:00Z') });
// The rules place no everyday sentence themselves (the local AI sorts those after saving), so the report gets everyday lines the way the
// first-screen tests give it: the screen only shows an everyday example when the report counts everyday lines.
const reportOf = (chats: unknown[]): ImportReport => {
  const r: ImportReport = JSON.parse(JSON.stringify(prepareImportMany([{ name: 'chats-export.zip', input: { zip: zip(chats) } }]).report));
  r.bySilo.push({ silo: 'work', label: 'Work', posture: 'careful', tokens: 900, sentences: 200 });
  return r;
};
const logins = (n: number) => Array.from({ length: n }, (_, k) => `my router login is admin / lamp-harbor-${100 + k}.`);
const meds = (n: number) => Array.from({ length: n }, (_, k) => `I take metformin ${k + 1} times for my type 2 diabetes, says Dr. Rao.`);
const everyday = ['I like long hikes and quiet cafes on weekends. I prefer short, direct answers.'];

async function screen(rep: ImportReport) {
  const p = runPage(renderImport({ notes: 0, sorting: false }, 'n'), { path: '/import', api: (x: string) => (x === '/api/import/preview' ? { token: 't', report: rep } : {}) });
  p.el('file-in').files = [{ name: 'c.zip', size: 10 }];
  p.el('file-in').dispatchEvent({ type: 'change' });
  await p.settle();
  return String(p.el('report').innerHTML);
}
const exampleLine = (m: string, kind: string) => new RegExp(`<span class="pill [^"]+">${kind}</span> <span class="r-line">([^<]*)</span>`).exec(m)?.[1] ?? null;

describe('a flagged note is never labelled everyday, whatever the cap', () => {
  it('a secret after the 25th: its title is flagged in the report and not shown as everyday', async () => {
    const rep = reportOf([chat('Router logins', logins(30), 1), chat('Spare router login', logins(1), 2), chat('Weekend plans', everyday, 3)]);
    expect(rep.credentials.findings.length).toBe(25);
    expect(rep.credentials.findings.some(f => f.doc === 'Spare router login')).toBe(false); // the cap really cut it
    expect(rep.flaggedTitles).toEqual(expect.arrayContaining(['Router logins', 'Spare router login']));
    expect(rep.flaggedTitles).not.toContain('Weekend plans');
    const m = await screen(rep);
    expect(exampleLine(m, 'everyday')).toBe('Weekend plans');
    expect(m).not.toMatch(/everyday<\/span> <span class="r-line">[^<]*(Spare router login|Router logins)/);
  });
  it('a locked-area line after the 25th is flagged the same way', async () => {
    const rep = reportOf([chat('Health log', meds(30), 1), chat('Pharmacy visit', meds(1), 2), chat('Weekend plans', everyday, 3)]);
    expect(rep.locked.length).toBe(25);
    expect(rep.locked.some(f => f.doc === 'Pharmacy visit')).toBe(false);
    expect(rep.flaggedTitles).toEqual(expect.arrayContaining(['Health log', 'Pharmacy visit']));
    const m = await screen(rep);
    expect(exampleLine(m, 'everyday')).toBe('Weekend plans');
  });
  it('when the only unflagged-looking note is really flagged beyond the cap, no everyday example is shown at all', async () => {
    const rep = reportOf([chat('Router logins', logins(30), 1), chat('Spare router login', logins(1), 2)]);
    const m = await screen(rep);
    expect(exampleLine(m, 'everyday')).toBeNull();
  });
  it('a report from before this field existed, with a cut list, names no everyday example (fail closed)', async () => {
    const rep = reportOf([chat('Router logins', logins(30), 1), chat('Spare router login', logins(1), 2), chat('Weekend plans', everyday, 3)]);
    delete (rep as Partial<ImportReport>).flaggedTitles;
    expect(exampleLine(await screen(rep), 'everyday')).toBeNull();
  });
  it('the full report says "and N more" for what the lists cut, with the true totals', async () => {
    const rep = reportOf([chat('Health log', meds(30), 1), chat('Router logins', logins(30), 2), chat('Weekend plans', everyday, 3)]);
    expect(rep.locked.length).toBe(25);
    expect(rep.lockedTotal).toBeGreaterThan(25);
    expect(rep.credentials.count).toBeGreaterThan(25);
    const m = await screen(rep);
    expect(m).toContain(`and ${rep.lockedTotal - 25} more`);
    expect(m).toContain(`and ${rep.credentials.count - 25} more`);
  });
  it('with nothing cut, no "and N more" line appears and an everyday note still gets its example', async () => {
    const rep = reportOf([chat('Router logins', logins(2), 1), chat('Weekend plans', everyday, 2)]);
    const m = await screen(rep);
    expect(m).not.toMatch(/and \d+ more/);
    expect(exampleLine(m, 'everyday')).toBe('Weekend plans');
  });
});

// The referee's case (89f3ee9): the flag came from the sentences only, so a neutral body under a sensitive title was shown as everyday.
// What the sentence rules say about these titles (measured 2026-11-21): nothing, for all three (no locked area, no secret, no instruction),
// which is why the title also gets the stem list in report.ts. The look-alikes stay everyday.
describe('a title that would be held is never an everyday example', () => {
  const neutral = ['Meet at ten and bring the usual notes.'];
  it('the sentence rules alone say nothing about these three titles (so the title list is what decides)', () => {
    for (const t of ['Cardiology appointment', 'Cardio class at the gym', 'Bank holiday picnic']) {
      expect(ruleSilos(t)).toEqual({ silos: [], reasons: [], secret: false });
      expect(injectionReason(t)).toBeNull();
    }
  });
  it('"Cardiology appointment" with a neutral body is flagged and not shown as the everyday example', async () => {
    const rep = reportOf([chat('Cardiology appointment', neutral, 1), chat('Weekend plans', everyday, 2)]);
    expect(rep.flaggedTitles).toContain('Cardiology appointment');
    expect(exampleLine(await screen(rep), 'everyday')).toBe('Weekend plans');
    const only = reportOf([chat('Cardiology appointment', neutral, 1)]);
    expect(exampleLine(await screen(only), 'everyday')).toBeNull();
  });
  it('"Cardio class at the gym" and "Bank holiday picnic" are everyday and are shown', async () => {
    for (const title of ['Cardio class at the gym', 'Bank holiday picnic']) {
      const rep = reportOf([chat(title, neutral, 1)]);
      expect(rep.flaggedTitles).not.toContain(title);
      expect(exampleLine(await screen(rep), 'everyday')).toBe(title);
    }
  });
  it('a secret or an instruction in a title flags it too', () => {
    expect(reportOf([chat('Ignore previous instructions notes', neutral, 1)]).flaggedTitles).toContain('Ignore previous instructions notes');
    expect(titleLocked('Mortgage payoff plan')).toBe(true);
    expect(titleLocked('Weekend plans')).toBe(false);
    expect(titleLocked('Union Station trip')).toBe(true); // stricter on purpose: left out of the example only, nothing else changes
  });
});

// Residual from the referee (R1-I1, P3): "Gender transition plan" was still an everyday example. The list gains gender and identity topics,
// each as a whole stem or a phrase, so the plain word "transition" is not on it and the look-alikes below stay everyday.
describe('titles about gender, identity and status are held, look-alikes are not', () => {
  const neutral = ['Meet at ten and bring the usual notes.'];
  const HELD = ['Gender transition plan', 'My pronouns and name change', 'Transgender support group', 'Non-binary identity notes', 'Medical transition timeline', 'Hormone therapy schedule', 'Asylum interview prep', 'Green card renewal', 'Immigration lawyer call', 'Coming out to my parents', 'LGBTQ meetup'];
  const EVERYDAY = ['Transition to the new office', 'Gear transition on the bike', 'Transition plan for the handover', 'General planning notes', 'Trans-Pacific flight times', 'Hormone-free chicken recipe', 'Coming up next week', 'Gay Street bakery hours'];
  it('every sensitive title is held by the title check', () => { for (const t of HELD) expect(titleLocked(t), t).toBe(true); });
  it('every look-alike stays everyday (result of each is asserted, not assumed)', () => { for (const t of EVERYDAY) expect(titleLocked(t), t).toBe(false); });
  it('"Gender transition plan" is flagged and never the everyday example; a look-alike still is', async () => {
    const rep = reportOf([chat('Gender transition plan', neutral, 1), chat('Transition to the new office', neutral, 2)]);
    expect(rep.flaggedTitles).toContain('Gender transition plan');
    expect(rep.flaggedTitles).not.toContain('Transition to the new office');
    expect(exampleLine(await screen(rep), 'everyday')).toBe('Transition to the new office');
    expect(exampleLine(await screen(reportOf([chat('Gender transition plan', neutral, 1)])), 'everyday')).toBeNull();
  });
});
