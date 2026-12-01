import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ruleSilos, mayAssign, siloRank, strictest, siloFromAnalystReason, detectRanges, SILOS, DEFAULT_SILOS, LOCKED_SILOS, type Silo, type SiloBy } from '../src/context/silo.js';
import { toContextFile } from '../src/context/doc.js';
import { addItem, importFiles, listContext, updateItem } from '../src/context/vault.js';

const withMeta = (shrugbit: Record<string, unknown>, body: string) =>
  `---\ntitle: T\nshrugbit:\n${Object.entries(shrugbit).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n---\n${body}`;

describe('detectors: what must lock', () => {
  const locks: Array<[string, Silo]> = [
    ['Email me at maya.k@example.com.', 'identity'],
    ['Call me on (415) 555-0134 after five.', 'identity'],
    ['SSN 123-45-6789', 'identity'],
    ['My passport number is X1234567.', 'identity'],
    ['Applied for a green card; the priority date is pending.', 'identity'],
    ['My H-1B is valid until 2027.', 'identity'],
    ['Password for the router is hunter2.', 'identity'],
    ['My date of birth is 3 March 1988.', 'identity'],
    ['The PERM was filed in March.', 'identity'],
    ['My home address is 1428 Elm Street, Portland.', 'identity'],
    ['Lives at 1428 Elm Street.', 'identity'],
    ['My blood type is O negative.', 'health'],
    ['I take metformin every morning.', 'health'],
    ['Allergic to peanuts.', 'health'],
    ['I was diagnosed with type 2 diabetes last spring.', 'health'],
    ['I see a therapist every other Thursday.', 'health'],
    ['My salary band is 180 to 200 thousand dollars.', 'money'],
    ['I pay 2,300 dollars rent every month.', 'money'],
    ['My credit score is 780.', 'money'],
    ['Routing number 021000021 for the account.', 'money'],
    ['IBAN GB82WEST12345698765432 for the refund.', 'money'],
  ];
  for (const [text, silo] of locks) {
    it(`${silo}: ${text.slice(0, 48)}`, () => expect(ruleSilos(text).silos).toContain(silo));
  }

  const secrets = [
    'The router password is hunter2',
    'my api key: abc123def456',
    'token sk-' + 'abcdefghijklmnopqrstuvwxyz123456',
    'AKIA' + 'ABCDEFGHIJKLMNOP is the deploy key',
    '-----BEGIN' + ' PRIVATE KEY-----\nMIIE',
    'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789',
    'card 4111 1111 1111 1111 exp 09/28',
  ];
  for (const text of secrets) {
    it(`secret: ${text.slice(0, 40).replace(/\n/g, ' ')}`, () => expect(ruleSilos(text).secret).toBe(true));
  }
});

describe('detectors: what must NOT lock (business text is not your life)', () => {
  const clean = [
    'The vendor contract is worth 2.4 million dollars over three years.',
    'Revenue grew 38% last year to 212 million dollars. Gross margin is 41%, up from 36%.',
    'The clinic chain we cover in the memo reported 12 percent margin growth.',
    'Discussed scheduling software for doctor appointments at the market review.',
    'Reads chip specs and long-form engineering blogs for fun.',
    'Prefers concise answers with numbers.',
    'Attendees: Priya, Tom, Maya. Tom sends the competitor price table by Friday.',
    'Order 4111111111111112 shipped on Monday.',
    'Learned that granite4 tiny-h labels faster than qwen3 on this Mac.',
    'We will raise the entry tier price by 8% in January.',
    "My wife's birthday is in March.",
  ];
  for (const text of clean) {
    it(`clean: ${text.slice(0, 52)}`, () => expect(ruleSilos(text)).toEqual({ silos: [], reasons: [], secret: false }));
  }
});

describe('posture and ordering', () => {
  it('four silos are locked, and connections default to the rest', () => {
    expect([...LOCKED_SILOS].sort()).toEqual(['beliefs', 'health', 'identity', 'money']);
    expect(DEFAULT_SILOS.some(s => LOCKED_SILOS.includes(s))).toBe(false);
    expect(DEFAULT_SILOS.length + LOCKED_SILOS.length).toBe(SILOS.length);
  });
  it('strictest picks the tightest posture', () => {
    expect(strictest(['style', 'work'])).toBe('work');
    expect(strictest(['work', 'health'])).toBe('health');
    expect(strictest([])).toBeNull();
  });
  it('analyst reasons map onto locked silos, unknown reasons lock as identity', () => {
    expect(siloFromAnalystReason('health')).toBe('health');
    expect(siloFromAnalystReason('salary')).toBe('money');
    expect(siloFromAnalystReason('something odd')).toBe('identity');
  });
});

describe('tighten-only: the model can never loosen, only you can', () => {
  it('first classification is allowed; a looser one later is not; a stricter one is', () => {
    expect(mayAssign({ silo: null, by: null }, 'style', 'model')).toBe(true);
    expect(mayAssign({ silo: 'work', by: 'model' }, 'style', 'model')).toBe(false);
    expect(mayAssign({ silo: 'style', by: 'model' }, 'work', 'model')).toBe(true);
    expect(mayAssign({ silo: 'health', by: 'model' }, 'interests', 'model')).toBe(false);
    expect(mayAssign({ silo: 'work', by: 'model' }, 'family', 'model')).toBe(false); // same posture: sticky
  });
  it('the model never overrides the user; the user can always set anything', () => {
    expect(mayAssign({ silo: 'style', by: 'user' }, 'health', 'model')).toBe(false);
    expect(mayAssign({ silo: 'health', by: 'model' }, 'style', 'user')).toBe(true);
    expect(mayAssign({ silo: 'health', by: 'user' }, 'style', 'user')).toBe(true);
  });
  it('property: 5,000 random suggestions never lower a model-chosen posture', () => {
    let seed = 12345;
    const rnd = (n: number) => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return seed % n; };
    for (let run = 0; run < 50; run++) {
      let cur: { silo: Silo | null; by: SiloBy | null } = { silo: null, by: null };
      for (let i = 0; i < 100; i++) {
        const suggested = SILOS[rnd(SILOS.length)];
        const by: SiloBy = rnd(10) === 0 ? 'user' : 'model';
        const before = cur;
        if (mayAssign(cur, suggested, by)) cur = { silo: suggested, by };
        if (by === 'model') {
          if (before.by === 'user') expect(cur).toEqual(before);
          if (before.by === 'model' && before.silo) expect(siloRank(cur.silo!)).toBeGreaterThanOrEqual(siloRank(before.silo));
        }
      }
    }
  });
});

describe('notes carry their silo, and the detectors tighten it at read time', () => {
  it('a stored silo is read; without silo_by it counts as model-chosen', () => {
    const f = toContextFile('a.md', withMeta({ silo: 'style', share: 'personal' }, 'Uses a split keyboard.'));
    expect([f.silo, f.siloBy, f.effectiveSilo]).toEqual(['style', 'model', 'style']);
  });
  it('a model-chosen open silo is tightened by what the detectors find in the text', () => {
    const f = toContextFile('a.md', withMeta({ silo: 'style', silo_by: 'model', share: 'personal' }, 'Email me at maya@example.com'));
    expect([f.silo, f.effectiveSilo, f.detected]).toEqual(['style', 'identity', 'identity']);
  });
  it('a silo the user chose is respected, but a secret stays a secret', () => {
    const f = toContextFile('a.md', withMeta({ silo: 'style', silo_by: 'user', share: 'personal' }, 'The router password is hunter2'));
    expect([f.effectiveSilo, f.secret]).toEqual(['style', true]);
  });
  it('unsorted notes count as other', () => {
    const f = toContextFile('a.md', 'Just a note.');
    expect([f.silo, f.effectiveSilo]).toEqual([null, 'other']);
  });
  it('a bogus silo value is ignored', () => {
    expect(toContextFile('a.md', withMeta({ silo: 'everything', share: 'personal' }, 'x')).silo).toBeNull();
  });
});

describe('vault: who may change a silo', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'shrugbit-silo-')); });
  const mk = (text = 'Reads chip specs for fun.') => addItem({ kind: 'about', text, share: 'personal' }, root).id;

  it('model tightens, refuses to loosen, and never overrides the user', () => {
    const id = mk();
    expect(updateItem(id, { silo: 'interests', siloBy: 'model', siloReason: 'hobby' }, root).silo).toBe('interests');
    expect(updateItem(id, { silo: 'work', siloBy: 'model' }, root).silo).toBe('work');
    expect(updateItem(id, { silo: 'interests', siloBy: 'model' }, root).silo).toBe('work');
    expect(updateItem(id, { silo: 'style', siloBy: 'user' }, root).silo).toBe('style');
    const after = updateItem(id, { silo: 'health', siloBy: 'model' }, root);
    expect([after.silo, after.siloBy]).toEqual(['style', 'user']);
  });
  it('a refused model request does not discard other changes in the same call', () => {
    const id = mk();
    updateItem(id, { silo: 'style', siloBy: 'user' }, root);
    const r = updateItem(id, { silo: 'health', siloBy: 'model', priority: 5 }, root);
    expect([r.silo, r.priority]).toEqual(['style', 5]);
  });
  it('only the user can clear a silo', () => {
    const id = mk();
    updateItem(id, { silo: 'work', siloBy: 'model' }, root);
    expect(() => updateItem(id, { silo: null, siloBy: 'model' }, root)).toThrow('only the user');
    expect(updateItem(id, { silo: null }, root).silo).toBeNull();
  });
  it('rejects unknown silos', () => {
    expect(() => updateItem(mk(), { silo: 'secrets' as never }, root)).toThrow('unknown silo');
  });
  it('an uploaded file cannot arrive pre-sorted into a looser silo', () => {
    const raw = withMeta({ silo: 'style', silo_by: 'user', share: 'public' }, 'Some pack note.');
    const r = importFiles([{ name: 'pack.md', data: new TextEncoder().encode(raw) }], {}, root);
    expect([r.added[0].silo, r.added[0].siloBy, r.added[0].share]).toEqual([null, null, 'private']);
    const trusted = importFiles([{ name: 'restore.md', data: new TextEncoder().encode(raw) }], { trustShare: true }, root);
    expect(trusted.added[0].silo).toBe('style');
  });
  it('the silo is stored in the note itself', () => {
    const id = mk();
    updateItem(id, { silo: 'interests', siloBy: 'model', siloReason: 'hobby' }, root);
    const raw = fs.readFileSync(path.join(root, 'context', `${id}.md`), 'utf8');
    expect(raw).toContain('silo: interests');
    expect(raw).toContain('silo_by: model');
    expect(listContext(root)[0].siloReason).toBe('hobby');
  });
});

// 2026-10-02, a real-life walk-through: AI memory lists are written in the third person ("Votes Green and volunteers
// for the local party."), and the special-category rules matched only "I ..." forms, so the line was filed as an
// ordinary interest. Precise third-person forms now lock; everyday lines with the same words stay open.
describe('special categories in the third person, as memory lists write them', () => {
  const beliefs = (t: string) => detectRanges(t).filter(d => d.silo === 'beliefs').map(d => d.sub);
  it('locks a party, a faith, an orientation or a union named in the third person', () => {
    for (const [t, sub] of [['Votes Green and volunteers for the local party.', 'politics'], ['Votes for the Greens.', 'politics'], ['Supports the Labour Party.', 'politics'], ['Campaigned for her local candidate last spring.', 'politics'],
      ['Is Catholic.', 'religion'], ['Is a practising Muslim and attends mosque on Fridays.', 'religion'], ['Identifies as bisexual.', 'sexuality'], ['Is a union member.', 'union']] as const) expect(beliefs(t), t).toContain(sub);
  });
  it('leaves everyday lines with the same words open', () => {
    for (const t of ['Supports Leeds United.', 'Votes on the design review every sprint.', 'Volunteers at the food bank on Saturdays.', 'Is a member of the running club.', 'The team voted for the green option in the vendor review.', 'Voted green on every budget line.', 'Is training for the York half marathon in May.'])
      expect(beliefs(t), t).toEqual([]);
  });
});

describe('ID documents are labelled as ID documents', () => {
  // The walk-through on 2026-10-02 showed "immigration status" next to a passport number. Locked either way.
  it('passport, licence and insurance numbers sit in identity/ids as an ID document; immigration papers stay immigration', () => {
    for (const t of ['My passport number is X1234567.', "My driver's license number is D1234567.", 'My national insurance number is QQ123456C.', 'Mein Reisepass läuft 2031 ab.', 'Mi pasaporte vence en 2030.']) {
      const r = ruleSilos(t);
      expect(r.silos, t).toEqual(['identity']);
      expect(r.reasons, t).not.toContain('immigration status');
      expect(r.reasons, t).toContain('ID document');
      expect(detectRanges(t).every(d => d.silo === 'identity' && d.sub === 'ids'), t).toBe(true);
    }
    for (const t of ['My residence permit expires in May.', 'My H-1B visa status changed.', 'The biometrics appointment is on Friday.']) {
      expect(ruleSilos(t).reasons, t).toContain('immigration status');
    }
  });
});
