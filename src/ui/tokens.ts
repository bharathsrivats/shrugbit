/**
 * The palette as data (ruling of the Shrugbit thread): ink on paper, one accent for actions and links (the rail and the wells are ink in both themes, in the rail-, well- and gold- names), colour
 * otherwise means something: green = fine, nothing to do; amber = needs you or is waiting on you; red = stopped, refused or failed;
 * slate = for your information (something went out with your grant, or check first). One source, three readers:
 * layout.ts builds its:root blocks from these objects, the three share cards (receipt.ts) import DARK, and
 * tests/design-tokens.test.ts checks contrast on the objects themselves. Every text pair is 4.5:1 or more and every control
 * edge 3:1 or more, in both themes (tests/design-tokens.test.ts).
 */
export const LIGHT = {
  'bg': '#f5f0e6',
  'fg': '#17142e',
  'fg2': '#454160',
  'fg3': '#5a5672',
  'border': '#e2d9c6',
  'field-border': '#7e7a90',
  'card': '#fffdf8',
  'card2': '#efe8d9',
  'side': '#efe9dc',
  'danger': '#9b1c2c',
  'accent': '#241c5e',
  'accent-fg': '#ffffff',
  'accent-soft': '#e8e5f4',
  'accent-ink': '#3a2f96',
  'ok': '#17603f',
  'ok-bg': '#e1f0e6',
  'bad': '#9b1c2c',
  'bad-bg': '#f8e1e0',
  'warn-bg': '#f7e9c8',
  'warn': '#744800',
  'pub': '#2f5177',
  'pub-bg': '#e3ebf4',
  'per': '#5b3a93',
  'per-bg': '#ede6f7',
  'pri': '#3a3745',
  'pri-bg': '#e8e5e0',
  'receipt-bg': '#fefce8',
  'receipt-border': '#fde68a',
  'egress-bg': '#ecfdf5',
  'egress-border': '#a7f3d0',
  'deficit': '#fef2f2',
  'ring': '#3a4fc4',
  'gold': '#7a5a10',
  'gold-soft': '#f4e9cf',
  'gold-1': '#f0d894',
  'gold-2': '#c9a34e',
  'gold-3': '#8a6a1e',
  'rail-bg': '#15122e',
  'rail-bg2': '#211d47',
  'rail-edge': '#37315f',
  'rail-fg': '#f1ecdf',
  'rail-fg2': '#c5bfd3',
  'rail-fg3': '#a7a1bb',
  'rail-gold': '#dcb96a',
  'rail-ok': '#7fd6a3',
  'rail-warn': '#ecc063',
  'rail-ring': '#9aaefb',
  'well': '#17143a',
  'well-2': '#0f0d26',
  'well-fg': '#f4efe2',
  'well-fg2': '#c9c3d8',
  'well-fg3': '#a7a1bb',
  'well-gold': '#e2c27c',
  'well-ok': '#7fd6a3',
  'well-warn': '#ecc063',
  'well-pub': '#a6bde0',
  'well-bad': '#ff8f8f',
  'well-edge': '#3a3468',
  'hair': '#dccfb2',
} as const;

export const DARK = {
  'bg': '#0b0920',
  'fg': '#f1ecdf',
  'fg2': '#c3bdd0',
  'fg3': '#a59fb8',
  'border': '#2a2550',
  'field-border': '#807b98',
  'card': '#15122e',
  'card2': '#1d1a3c',
  'side': '#080618',
  'danger': '#c4313f',
  'accent': '#e2c27c',
  'accent-fg': '#15122e',
  'accent-soft': '#2b2540',
  'accent-ink': '#e2c27c',
  'ok': '#72d19a',
  'ok-bg': '#12271d',
  'bad': '#ff8f8f',
  'bad-bg': '#301419',
  'warn-bg': '#2c2210',
  'warn': '#e8b653',
  'pub': '#a6bde0',
  'pub-bg': '#1a2338',
  'per': '#c9b5f0',
  'per-bg': '#271d40',
  'pri': '#d6d3e0',
  'pri-bg': '#2a2838',
  'receipt-bg': '#1a1a0a',
  'receipt-border': '#854d0e',
  'egress-bg': '#0a1a0f',
  'egress-border': '#065f46',
  'deficit': '#1a0a0a',
  'ring': '#9aaefb',
  'gold': '#dcb96a',
  'gold-soft': '#2a2314',
  'gold-1': '#f0d894',
  'gold-2': '#c9a34e',
  'gold-3': '#8a6a1e',
  'rail-bg': '#080618',
  'rail-bg2': '#15122e',
  'rail-edge': '#2a2550',
  'rail-fg': '#f1ecdf',
  'rail-fg2': '#c5bfd3',
  'rail-fg3': '#a7a1bb',
  'rail-gold': '#dcb96a',
  'rail-ok': '#7fd6a3',
  'rail-warn': '#ecc063',
  'rail-ring': '#9aaefb',
  'well': '#060514',
  'well-2': '#04030e',
  'well-fg': '#f4efe2',
  'well-fg2': '#c9c3d8',
  'well-fg3': '#a7a1bb',
  'well-gold': '#e2c27c',
  'well-ok': '#7fd6a3',
  'well-warn': '#ecc063',
  'well-pub': '#a6bde0',
  'well-bad': '#ff8f8f',
  'well-edge': '#2a2550',
  'hair': '#3a3360',
} as const;

export type Palette = typeof LIGHT;

/** The custom-property lines of one theme, in the order written above. */
export function cssVars(p: Record<string, string>): string {
  return Object.entries(p).map(([k, v]) => `--${k}: ${v};`).join(' ');
}

/**
 * The type scale (T42): seven sizes in rem, so a person's own browser text size still scales every one, each with the line height
 * of its role (unitless). 16 for anything read as prose, 14 for anything operated or scanned (nav, buttons, fields, tables, chips),
 * 13 for hints, 12 for stamps, table heads, group labels and the footer, 20 and 28 for headings, 40 for the Start page's one line.
 */
export const TYPE = {
  12: { size: '0.75rem', line: 1.35 },
  13: { size: '0.8125rem', line: 1.35 },
  14: { size: '0.875rem', line: 1.5 },
  16: { size: '1rem', line: 1.5 },
  20: { size: '1.25rem', line: 1.2 },
  28: { size: '1.75rem', line: 1.2 },
  40: { size: '2.5rem', line: 1.1 },
} as const;

/** Four weights: 400 text; 500 nav and field labels; 600 buttons, h2, stamps and emphasis; 700 h1, the Start hero and the brand only. */
export const WEIGHTS = [400, 500, 600, 700] as const;

/** The custom properties of the scale: --t-N (size) and --lh-N (line height) for each step. */
export function typeVars(): string {
  return Object.entries(TYPE).map(([n, t]) => `--t-${n}: ${t.size}; --lh-${n}: ${t.line};`).join(' ');
}

/**
 * Shape. Four radii and three control heights, so every page draws the same
 * corners and the same buttons. sm: stamps, chips and small marks; md: buttons, fields, menus, the status line; lg: cards and sheets;
 * pill: one-line chips only (a box that can wrap never takes it). Heights: sm for a link-like button, md for every other button and
 * field (44 px, a full finger), lg for the one hero action of a page.
 */
export const RADIUS = { sm: '6px', md: '10px', lg: '14px', pill: '999px' } as const;
export const CONTROL = { sm: '2rem', md: '2.75rem', lg: '3rem' } as const;

/** The custom properties of the shape: --r-sm, --r-md, --r-lg, --r-pill and --control-sm, --control-md, --control-lg. */
export function shapeVars(): string {
  return [...Object.entries(RADIUS).map(([k, v]) => `--r-${k}: ${v};`), ...Object.entries(CONTROL).map(([k, v]) => `--control-${k}: ${v};`)].join(' ');
}
