#!/usr/bin/env node
// Draws the five figures of the README (docs/figures/readme-*.svg) in one house style, light and dark, with no outside asset.
// One source for the palette, the frame, the margins and the words. Every figure claims only what the README beside it claims.
// Usage: node scripts/build-readme-figures.mjs   (tests/readme-figures.test.ts holds the committed files to this output)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const WIDTH = 760;
/** The clear margin: nothing but the background and its frame is drawn closer to an edge than this. */
export const MARGIN = 24;

const LIGHT = { bg: '#fbfaf6', frame: '#ddd3bb', card: '#ffffff', edge: '#d3dae5', ink: '#101828', soft: '#4a5568', gold: '#7a5c14', rule: '#b59340', zone: '#f3eee0', navy: '#0f2747', navyEdge: '#0f2747', on: '#ffffff', on2: '#d5dff0', teal: '#0a6e73', tealBg: '#e9f5f4', heldBg: '#eef1f7', held: '#0f2747' };
const DARK = { bg: '#0d1522', frame: '#43392a', card: '#152033', edge: '#314361', ink: '#e8edf5', soft: '#a9b5c8', gold: '#dcc079', rule: '#a88d49', zone: '#171d26', navy: '#1b3560', navyEdge: '#5a79ac', on: '#ffffff', on2: '#d5dff0', teal: '#62cfc5', tealBg: '#0f2a2d', heldBg: '#172440', held: '#c4d5f5' };

const css = (c) => [
  `.bg{fill:${c.bg};stroke:${c.frame}}.card{fill:${c.card};stroke:${c.edge}}.zone{fill:${c.zone};stroke:${c.rule};stroke-dasharray:2 4}`,
  `.t{fill:${c.ink}}.s{fill:${c.soft}}.k{fill:${c.gold}}.rule{stroke:${c.rule};fill:none}.dot{fill:${c.rule}}`,
  `.navy{fill:${c.navy};stroke:${c.navyEdge}}.on{fill:${c.on}}.on2{fill:${c.on2}}`,
  `.ok{fill:${c.tealBg};stroke:${c.teal}}.okt{fill:${c.teal}}.oks{stroke:${c.teal};fill:none;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}`,
  `.held{fill:${c.heldBg};stroke:${c.held}}.heldt{fill:${c.held}}.helds{stroke:${c.held};fill:none;stroke-width:2.2;stroke-linecap:round}`,
  `.ln{stroke:${c.soft};fill:none;stroke-width:1.5}.ar{fill:${c.soft}}.card.dash{stroke:${c.soft};stroke-dasharray:5 4}.gold{fill:#dcc079;letter-spacing:.16em}`,
].join('');
const STYLE = `${css(LIGHT)}\ntext{font-family:-apple-system,"Segoe UI",Helvetica,Arial,sans-serif}.d{font-family:"New York","Iowan Old Style",Charter,Georgia,serif}.k{letter-spacing:.09em}\n@media (prefers-color-scheme:dark){${css(DARK)}}`;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const text = (x, y, words, cls, size, o = {}) => `<text x="${x}" y="${y}" class="${cls}" font-size="${size}"${o.weight ? ` font-weight="${o.weight}"` : ''}${o.middle ? ' text-anchor="middle"' : ''}>${esc(words)}</text>`;
const rect = (x, y, w, h, cls, r = 10) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" class="${cls}"/>`;
/** A straight connector with its head at (x2, y2). */
const arrow = (x1, y1, x2, y2) => {
  const a = Math.atan2(y2 - y1, x2 - x1), p = (d, s) => `${(x2 - d * Math.cos(a) - s * Math.sin(a)).toFixed(1)} ${(y2 - d * Math.sin(a) + s * Math.cos(a)).toFixed(1)}`;
  return `<path d="M${x1} ${y1}L${p(7, 0)}" class="ln"/><path d="M${x2} ${y2}L${p(9, 4.5)}L${p(9, -4.5)}z" class="ar"/>`;
};
/** The label every figure but the first opens with, and its short gold rule. */
const heading = (words) => `${text(MARGIN, 40, words, 'k', 11.5, { weight: 700 })}<path d="M${MARGIN} 52h36" class="rule" stroke-width="2"/>`;

function svg(height, title, desc, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${height}" viewBox="0 0 ${WIDTH} ${height}" role="img" aria-labelledby="t d">
<title id="t">${esc(title)}</title>
<desc id="d">${esc(desc)}</desc>
<style>
${STYLE}
</style>
<rect x="0.5" y="0.5" width="${WIDTH - 1}" height="${height - 1}" rx="16" class="bg"/>
${body.join('\n')}
</svg>
`;
}


/** An engraved rosette of woven concentric rings, same construction as sealRosette in src/ui/seal.ts: closed curves r = R + amp*sin(n*t+ph)*cos(k*t+ph/2). Three bands, thin lines, no random. */
export function rosette(cx, cy, scale = 1, color = '#c9a94f', opacity = 1, width = 0.5) {
  const bands = [[140, 16, 22, 10], [96, 11, 12, 8], [60, 9, 9, 7]];
  const out = [];
  for (const [R, amp, n, m] of bands) {
    for (let j = 0; j < m; j++) {
      const ph = (j * 2 * Math.PI) / m;
      let d = '';
      for (let k = 0; k <= 240; k++) {
        const t = (k * Math.PI * 2) / 240;
        const r = (R + amp * Math.sin(n * t + ph) * Math.cos((n > 6 ? 3 : 2) * t + ph / 2)) * scale;
        d += `${k ? 'L' : 'M'}${(cx + r * Math.cos(t)).toFixed(1)} ${(cy + r * Math.sin(t)).toFixed(1)}`;
      }
      out.push(`<path d="${d}Z"/>`);
    }
  }
  for (const R of [118, 78]) out.push(`<circle cx="${cx}" cy="${cy}" r="${R * scale}"/>`);
  return `<g fill="none" stroke="${color}" stroke-width="${width}" stroke-opacity="${opacity}">${out.join('')}</g>`;
}

function hero() {
  const gx = 172, gy = 116, tx = 290;
  return svg(232, 'Shrugbit', 'Your AI should know you. You decide how much.', [
    rect(10, 10, 740, 212, 'navy', 11),
    rosette(gx, gy, 0.54, '#c9a94f', 0.85, 0.45),
    `<circle cx="${gx}" cy="${gy}" r="31" fill="#0f2747" stroke="#c9a94f" stroke-opacity=".8" stroke-width=".8"/>`,
    `<rect x="${gx - 12}" y="${gy - 19}" width="24" height="24" rx="7" fill="none" stroke="#dcc079" stroke-width="1.6"/>`,
    `<circle cx="${gx}" cy="${gy - 10.5}" r="3.6" fill="#dcc079"/><path d="M${gx - 2} ${gy - 8}h4l1.3 7h-6.6z" fill="#dcc079"/>`,
    `<rect x="${MARGIN}" y="${MARGIN}" width="712" height="184" rx="6" fill="none" stroke="#c9a94f" stroke-opacity=".75"/>`,
    `<text x="${tx}" y="104" class="on d" font-size="52" font-weight="500">Shrugbit</text>`,
    `<path d="M${tx} 120h56" stroke="#c9a94f"/><path d="M${tx + 64} 115l5 5-5 5-5-5z" fill="#c9a94f"/>`,
    `<text x="${tx}" y="150" class="on d" font-size="18">Your AI should know you. You decide how much.</text>`,
    `<text x="${tx}" y="176" class="gold" font-size="10.5" font-weight="600">AI APPS ASK. SHRUGBIT ANSWERS OR SHRUGS.</text>`,
  ]);
}

function flow() {
  const steps = [
    [40, 'Your notes', 'imports and', 'what you write'],
    [224, 'Sorted', 'sentence by sentence,', 'into areas of life'],
    [408, 'The gate', 'the areas', 'you allow'],
    [592, 'Your AI app', 'writes its', 'own answer'],
  ];
  const body = [heading('HOW IT WORKS'), rect(MARGIN, 70, 544, 164, 'zone', 12)];
  steps.forEach(([x, name, a, b], i) => {
    const dark = i === 2, w = i === 3 ? 144 : 144;
    body.push(rect(x, 88, w, 104, dark ? 'navy' : 'card'));
    body.push(text(x + w / 2, 122, name, dark ? 'on d' : 't d', 16, { weight: 700, middle: true }));
    body.push(text(x + w / 2, 149, a, dark ? 'on2' : 's', 12.5, { middle: true }), text(x + w / 2, 167, b, dark ? 'on2' : 's', 12.5, { middle: true }));
    if (i < 3) body.push(arrow(x + w + 6, 140, steps[i + 1][0] - 6, 140));
  });
  body.push(text(296, 217, 'ON YOUR MAC', 'k', 11, { weight: 700, middle: true }));
  body.push(text(664, 212, 'What it was given', 's', 12, { middle: true }), text(664, 229, 'is then its to use', 's', 12, { middle: true }));
  body.push(text(380, 268, 'Reads, downloads and many refusals by an app are written down. One button pauses all apps.', 't', 13, { middle: true }));
  return svg(292, 'How it works', 'Your notes are sorted on your Mac, a gate applies the areas you allow, and the connected app writes its own answer. Reads and many refusals are written to a log.', body);
}

function sees() {
  const column = (x, ok, title, rows) => {
    const out = [rect(x, 70, 348, 226, ok ? 'ok' : 'held', 12), text(x + 22, 104, title, `${ok ? 'okt' : 'heldt'} d`, 18, { weight: 700 })];
    rows.forEach(([head, sub], i) => {
      const y = 140 + i * 54;
      out.push(ok ? `<path d="M${x + 23} ${y - 5}l4 4 8-9" class="oks"/>` : `<path d="M${x + 23} ${y - 5}h12" class="helds"/>`);
      out.push(text(x + 48, y, head, 't', 13.5, { weight: 600 }), text(x + 48, y + 19, sub, 's', 12.5));
    });
    return out.join('');
  };
  return svg(344, 'What a connected app can and cannot see', 'An app can see sentences whose areas are all allowed to it. Locked areas it was not given, Iron Chest values in recognised forms and unsorted sentences are held back. Sorting can be wrong and a reworded secret can pass.', [
    heading('WHAT A CONNECTED APP RECEIVES'),
    column(MARGIN, true, 'An app can see', [['Sentences in areas you allowed', 'all areas a sentence touches must be allowed'], ['Your note for that app', 'written by you'], ['Notes for its question', 'from the areas it was given']]),
    column(388, false, 'Held back from it', [['Areas you did not allow', 'health, money, identity, beliefs start locked'], ['Iron Chest values', 'in the forms Shrugbit recognises'], ['Sentences not yet sorted', 'held until sorted']]),
    text(380, 322, 'Limits: sorting can be wrong, and a reworded secret is a different sentence and can pass.', 's', 12.5, { middle: true }),
  ]);
}

function example() {
  const row = (y, label, q1, q2, cls, head, a1, a2) => [
    rect(MARGIN, y, 258, 92, 'card'), text(40, y + 26, label, 's', 12), text(40, y + 53, q1, 't d', 16, { weight: 700 }), text(40, y + 74, q2, 't d', 16, { weight: 700 }),
    arrow(288, y + 46, 312, y + 46),
    rect(318, y, 418, 92, cls), text(336, y + 26, head, cls === 'ok' ? 'okt' : 'heldt', 13, { weight: 700 }), text(336, y + 53, a1, 't', 14.5), text(336, y + 74, a2, 't', 14.5),
  ].join('');
  return svg(322, 'A recorded run: an everyday question and a locked one', 'For a simulated matatu driver, a search for who takes over as conductor on Thursdays returns the Route 36 note first. A search about money owed to her savings group returns other notes but not the note about that debt, because money is a locked area.', [
    heading('A RECORDED RUN ON A SIMULATED PERSON'),
    row(70, 'Question 1, everyday', '"Who takes over as', 'conductor on Thursdays?"', 'ok', 'First result: the note "Route 36"', '"Dennis is conductor Mon to Wed and Fri,', 'Thursday its Kiptoo the relief."'),
    row(174, 'Question 2, locked (money)', '"How much do I still', 'owe the sacco?"', 'held', 'The debt note was not returned', 'Money is a locked area, so that note is not among', 'the results. Same for all four such questions.'),
    text(380, 298, 'Development data, not an accuracy result.', 's', 12.5, { middle: true }),
  ]);
}

function ecosystem() {
  const body = [heading('WHERE IT SITS')];
  body.push(rect(MARGIN, 150, 122, 128, 'card'), text(85, 186, 'You', 't d', 18, { weight: 700, middle: true }));
  ['your notes,', 'your yes', 'and your no'].forEach((l, i) => body.push(text(85, 214 + i * 19, l, 's', 12.5, { middle: true })));
  body.push(arrow(152, 214, 180, 214));
  body.push(rect(186, 70, 236, 288, 'navy', 12), text(304, 108, 'Shrugbit', 'on d', 22, { weight: 700, middle: true }), text(304, 130, 'on your Mac', 'on2', 12.5, { middle: true }));
  body.push('<path d="M274 148h60" stroke="#c9a94f"/>');
  ['The gate decides reads', 'The Iron Chest holds back', 'Guard checks tool sends', 'The log records reads', 'One button pauses apps'].forEach((l, i) => body.push(text(304, 180 + i * 36, l, 'on', 14, { middle: true })));
  const target = (y, cls, name, a, b) => [rect(526, y, 210, 88, cls), text(631, y + 30, name, 't d', 15, { weight: 700, middle: true }), text(631, y + 53, a, 's', 12.5, { middle: true }), text(631, y + 71, b, 's', 12.5, { middle: true })].join('');
  body.push(target(70, 'card', 'AI apps and agents', 'assistants, coding tools', 'over a standard door'));
  body.push(target(170, 'card', 'Your other tools', 'a send to a new', 'address waits for you'));
  body.push(target(270, 'card dash', 'Shops and services', 'a proof, not the value', 'preview, simulated'));
  body.push(arrow(428, 114, 520, 114), text(474, 104, 'notes', 't', 12.5, { weight: 600, middle: true }));
  body.push(arrow(428, 214, 520, 214), text(474, 204, 'sends', 't', 12.5, { weight: 600, middle: true }));
  body.push(arrow(428, 314, 520, 314), text(474, 304, 'yes or no', 't', 12.5, { weight: 600, middle: true }));
  body.push(text(380, 386, 'Dashed box: preview. An optional sealed backup on a server you rent is not shown.', 's', 12.5, { middle: true }));
  return svg(410, 'Where Shrugbit sits among people, apps, agents, tools and shops', 'You and your notes are on the left. Shrugbit, on your Mac, is the gate. To the right, AI apps and agents receive allowed notes, your other tools receive sends that Guard checks, and shops receive yes-or-no proofs, a preview.', body);
}

export const FIGURES = { hero, flow, sees, example, ecosystem };

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const [name, draw] of Object.entries(FIGURES)) fs.writeFileSync(path.join(ROOT, `docs/figures/readme-${name}.svg`), draw());
  console.log(`${Object.keys(FIGURES).length} figures written to docs/figures`);
}
