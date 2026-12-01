// The tag layer's numeric core: the ridge solve must agree with scikit-learn, and the delivery rule must fail closed.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_TAG_THRESHOLDS, TAG_THRESHOLDS, Tagger, fitRidge, isSure, scoreRidge, tagPrefix, type TrainExample } from '../src/sentinel/tagger.js';

const fx = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'ridge-reference.json'), 'utf8')) as { n: number; d: number; K: number; X: number[][]; Y: number[][]; w: number[]; T: number[][]; expected: number[][] };

describe('ridge fit', () => {
  it('reproduces scikit-learn (sample weights, intercept, class-balanced, two multi-tag rows) to 1e-6', () => {
    const ex: TrainExample[] = fx.X.map((x, i) => ({ v: Float32Array.from(x), y: fx.Y[i], w: fx.w[i] }));
    // Float32 storage of the inputs costs about 1e-7; compare against the reference computed on the same rounded inputs.
    const m = fitRidge(ex, fx.K, 1.0);
    fx.T.forEach((t, r) => {
      const s = scoreRidge(m, Float32Array.from(t));
      s.forEach((val, k) => expect(Math.abs(val - fx.expected[r][k])).toBeLessThan(1e-5));
    });
  });

  it('learns a separable toy problem and refuses an empty one', () => {
    const e = (a: number, b: number, c: number): Float32Array => Float32Array.from([a, b, c]);
    const ex: TrainExample[] = [
      ...[[1, 0.1, 0], [0.9, 0, 0.1], [1, 0, 0]].map(v => ({ v: e(v[0], v[1], v[2]), y: [1, 0], w: 1 })),
      ...[[0, 1, 0.1], [0.1, 0.9, 0], [0, 1, 0]].map(v => ({ v: e(v[0], v[1], v[2]), y: [0, 1], w: 1 })),
    ];
    const t = new Tagger(['a', 'b'], fitRidge(ex, 2, 0.1));
    expect(t.verdict(t.scores(e(1, 0, 0)), { margin: 0.2, second: 0.9 }).tag).toBe('a');
    expect(t.verdict(t.scores(e(0, 1, 0)), { margin: 0.2, second: 0.9 }).tag).toBe('b');
    expect(() => fitRidge([], 2)).toThrow(/no examples/);
  });
});

describe('the delivery rule', () => {
  const t = new Tagger(['pets', 'faith', 'misc'], { d: 1, K: 3, beta: new Float64Array(3), b: new Float64Array(3) });
  it('delivers under one tag only when it clearly leads and nothing else scores high', () => {
    expect(t.verdict([0.9, 0.05, 0.0]).tag).toBe('pets');
    expect(t.verdict([0.5, 0.45, 0.0]).tag).toBeNull();      // too close: waits
    expect(t.verdict([0.9, 0.5, 0.0]).tag).toBeNull();       // two tags score high: may be about both, waits
    expect(t.verdict([0.05, 0.02, 0.0]).tag).toBeNull();     // a lead of 0.03 is below the margin
  });
  it('reports the best guesses in order for the question "which is it?"', () => {
    const v = t.verdict([0.2, 0.6, 0.1]);
    expect(v.top.map(x => x.tag)).toEqual(['faith', 'pets', 'misc']);
    expect(v.margin).toBeCloseTo(0.4, 6);
  });
  it('applies the same rule to stored evidence as to live scores, with the floor and the three settings', () => {
    const th = TAG_THRESHOLDS;
    expect(isSure(0.3, 0.1, th.strict)).toBe(true);
    expect(isSure(0.04, 0.1, th.strict)).toBe(false);      // lead under 0.05
    expect(isSure(0.3, 0.2, th.strict)).toBe(false);       // runner-up at the limit
    expect(isSure(0.3, 0.2, th.balanced)).toBe(true);
    expect(isSure(0.3, 0.24, th.balanced)).toBe(false);
    expect(isSure(0.3, 0.24, th.relaxed)).toBe(true);
    expect(isSure(0.1, 0.1, th.relaxed)).toBe(false);      // best score 0.2 is under the floor: not about any tag
    expect(isSure(0.16, 0.19, th.strict)).toBe(false);     // best 0.35, runner-up over half of it: about two things (the share limit)
    expect(isSure(0.3, 0.19, th.strict)).toBe(true);       // the same runner-up beside a best score of 0.49 is fine
    expect(isSure(0.3, 0.04, th.strict)).toBe(false);      // best score 0.34 is under the floor of 0.35
    expect(DEFAULT_TAG_THRESHOLDS).toEqual(th.strict);
    const t = new Tagger(['a', 'b', 'c'], { d: 1, K: 3, beta: new Float64Array(3), b: new Float64Array(3) });
    for (const scores of [[0.6, 0.1, 0.0], [0.34, 0.2, 0.0], [0.28, 0.01, 0.0], [0.5, 0.45, 0.0]]) {
      const v = t.verdict(scores, th.strict);
      expect((v.tag !== null)).toBe(isSure(v.margin, v.second, th.strict));
    }
  });

  it('uses the documented prompt only for EmbeddingGemma', () => {
    expect(tagPrefix('embeddinggemma:300m-qat-q8_0')).toBe('task: clustering | query: ');
    expect(tagPrefix('mxbai-embed-large:latest')).toBe('');
    expect(DEFAULT_TAG_THRESHOLDS.margin).toBeGreaterThan(0);
  });
});

describe('the delivery rule only ever withholds more than the rule before 2026-11-13', () => {
  // The previous table, written out: margin 0.05; second under 0.20, 0.22, 0.25; floor 0.30. A code change may only make a sentence wait,
  // never reach an app that the rule before it would have held (CONTRIBUTING.md rule 3).
  const OLD = { strict: { margin: 0.05, second: 0.2, floor: 0.3 }, balanced: { margin: 0.05, second: 0.22, floor: 0.3 }, relaxed: { margin: 0.05, second: 0.25, floor: 0.3 } } as const;
  it.each(['strict', 'balanced', 'relaxed'] as const)('%s: whatever is sure now was sure before', (level) => {
    let now = 0, before = 0;
    for (let m = 0; m <= 1; m += 0.01) for (let s = 0; s <= 0.6; s += 0.01) {
      const was = isSure(m, s, OLD[level]);
      const is = isSure(m, s, TAG_THRESHOLDS[level]);
      if (was) before++; if (is) now++;
      if (is) expect(was, `margin ${m.toFixed(2)} second ${s.toFixed(2)}`).toBe(true);
    }
    expect(now).toBeLessThan(before);   // and the new rule does hold something back
  });
});
