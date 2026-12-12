// Needed words: a rule is skipped on a text only where it cannot match, because a group or run of plain
// words that every match of it holds does not occur there (src/context/silo.ts neededWords). Simulated text only.
import { describe, expect, it } from 'vitest';
import { detectorRulesForSpeedTest, neededWords } from '../src/context/silo.js';

const rules = detectorRulesForSpeedTest();
const plain = (a: string) => a.replace(/\[([^\]\\])[^\]]*\]/g, '$1').replace(/\\b|\(\?:|[()?]/g, '').replace(/[^\p{L}\p{N} '’-]/gu, '').trim();
const words = [...new Set(rules.flatMap(r => (r.need ? r.need.source.split('|').map(plain).filter(w => w.length >= 2) : [])))];
const texts = words.flatMap(w => [w, `my ${w} is 5000 dollars a month`, `I’m seeing the ${w} since May.`, `Our ${w}: hunter2x9`, `**${w}**\nand I'm fine`]);

describe('needed words', () => {
  it('most rules get one, every first-person rule among them', () => {
    expect(rules.filter(r => r.need).length).toBeGreaterThan(100);
    const firstPerson = rules.filter(r => r.re.source.startsWith('\\b(?:my|i|'));
    expect(firstPerson.length).toBeGreaterThan(10);
    expect(firstPerson.every(r => r.need)).toBe(true);
  });

  it('wherever a rule matches a text, its needed words occur in that text', () => {
    expect(texts.length).toBeGreaterThan(2000);
    let matched = 0;
    for (const r of rules) {
      if (!r.need) continue;
      const re = new RegExp(r.re.source, r.re.flags.replace('g', ''));
      for (const t of texts) if (re.test(t)) { matched++; expect(r.need.test(t), `${r.reason}: ${t}`).toBe(true); }
    }
    expect(matched).toBeGreaterThan(500);
  });

  it('takes whole groups and plain runs only, and none from a rule it cannot read', () => {
    expect(neededWords(String.raw`\b(?:my|i)\b[^.]{0,60}\b(?:salary|income)\b`, 'gi')!.source).toBe('(?:salary|income)');
    expect(neededWords(String.raw`\blandlord\b[^.]{0,9}\d|\bmy rent\b`, 'gi')!.source).toBe('(?:landlord)|(?:my rent)');
    expect(neededWords(String.raw`\b(?:ab|cd)\b|xyz`, 'g')).toBeNull();
    expect(neededWords(String.raw`(?:sal\w*ary)`, 'g')).toBeNull();
    expect(neededWords(String.raw`(?:disabilit\w*|clinic)`, 'gi')!.source).toBe(String.raw`(?:disabilit\w*|clinic)`);
    expect(neededWords(String.raw`(?:rent(?!\s+(?:or|a)\b)|loans?)`, 'gi')!.source).toBe(String.raw`(?:rent(?!\s+(?:or|a)\b)|loans?)`);
    expect(neededWords(String.raw`(abc)\1`, 'g')).toBeNull();
    expect(neededWords(String.raw`(?:salary)?income`, 'g')!.source).toBe('(?:income)');
  });

  it('each test reads a long hostile text in one pass', () => {
    const fill = (u: string) => u.repeat(Math.ceil(100_000 / u.length)).slice(0, 100_000);
    const inputs = ['a', '1', ' ', 'my my ', 'I’m fine “ok” ', 'mеtf ', 'password is the passcode ', 'aaaa-bbbb ', '\n'].map(fill);
    for (const r of rules) {
      if (!r.need) continue;
      for (const t of inputs) { const t0 = performance.now(); r.need.test(t); expect(performance.now() - t0, r.reason).toBeLessThan(1000); }
    }
  });
});
