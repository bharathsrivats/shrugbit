/**
 * The palette as data (2026-11-12, T42, ruling of the Shrugbit thread): ink on paper, one accent for actions and links (2026-11-27 lux pass: deep navy ink in light, warm gold in dark; gold also marks the brand and the current page), colour
 * otherwise means something: green = fine, nothing to do; amber = needs you or is waiting on you; red = stopped, refused or failed;
 * slate = for your information (something went out with your grant, or check first). One source, three readers:
 * layout.ts builds its :root blocks from these objects, the three share cards (receipt.ts) import DARK, and
 * tests/design-tokens.test.ts checks contrast on the objects themselves. Every text pair is 4.5:1 or more and every control
 * edge 3:1 or more, in both themes (tests/design-tokens.test.ts).
 */
export const LIGHT = {
  'bg': '#f7f5f0',
  'fg': '#141824',
  'fg2': '#454b5a',
  'fg3': '#5a5f6d',
  'border': '#e4dfd4',
  'field-border': '#7d8190',
  'card': '#ffffff',
  'card2': '#f1eee6',
  'side': '#f2efe8',
  'danger': '#a3261f',
  'accent': '#1b2a4e',
  'accent-fg': '#ffffff',
  'accent-soft': '#e7eaf2',
  'accent-ink': '#28407a',
  'ok': '#1d6a3b',
  'ok-bg': '#e3f0e6',
  'bad': '#a3261f',
  'bad-bg': '#f8e2de',
  'warn-bg': '#f6ebcf',
  'warn': '#774700',
  'pub': '#3d5871',
  'pub-bg': '#e5ebf1',
  'per': '#583e88',
  'per-bg': '#ede7f5',
  'pri': '#383b43',
  'pri-bg': '#e7e6e1',
  'receipt-bg': '#fefce8',
  'receipt-border': '#fde68a',
  'egress-bg': '#ecfdf5',
  'egress-border': '#a7f3d0',
  'deficit': '#fef2f2',
  'ring': '#3053b8',
  'gold': '#7b5a12',
  'gold-soft': '#f5ecd6',
} as const;

export const DARK = {
  'bg': '#0b1020',
  'fg': '#efebe2',
  'fg2': '#bdb8ae',
  'fg3': '#a29d93',
  'border': '#28304a',
  'field-border': '#7c7f8a',
  'card': '#131a2c',
  'card2': '#1b2338',
  'side': '#080c18',
  'danger': '#c9372c',
  'accent': '#e2c27c',
  'accent-fg': '#14161c',
  'accent-soft': '#2a2618',
  'accent-ink': '#e0c07a',
  'ok': '#6fcb8a',
  'ok-bg': '#13261a',
  'bad': '#ff8a80',
  'bad-bg': '#2e1613',
  'warn-bg': '#2a2211',
  'warn': '#e6b450',
  'pub': '#a3b7cd',
  'pub-bg': '#1b232d',
  'per': '#c3b1e8',
  'per-bg': '#251d36',
  'pri': '#d4d4da',
  'pri-bg': '#2a2a30',
  'receipt-bg': '#1a1a0a',
  'receipt-border': '#854d0e',
  'egress-bg': '#0a1a0f',
  'egress-border': '#065f46',
  'deficit': '#1a0a0a',
  'ring': '#8ea8f2',
  'gold': '#dcb96a',
  'gold-soft': '#262012',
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
 * Shape (2026-11-22, launch polish; UX audit 2026-11-21, section 3). Four radii and three control heights, so every page draws the same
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
