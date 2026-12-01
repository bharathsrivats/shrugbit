/**
 * Starting points for a new connection. The engine suggests; you decide.
 *
 * One rule of thumb: an app that helps YOU with your own work (an assistant, a coding tool, a notes app) reads what it
 * needs for that; an app that profits from knowing you (shopping, research, personalization for sale) gets less, for a
 * shorter time, or answers only. (Until 2026-10-27 the second kind also carried a simulated price; Shrugbit moves no money.)
 */
import { DEFAULT_SILOS, type Silo } from '../context/silo.js';
import { KINDS, type ContextKind, type Share } from '../context/doc.js';
import type { GrantInput, GrantMode } from './grants.js';

export type PresetId = 'assistant' | 'coding' | 'memory' | 'shopping' | 'research';

export interface Preset {
  id: PresetId;
  label: string;
  example: string;
  blurb: string;
  /** Why it gets what it gets, in one plain sentence. */
  why: string;
  /** Offered on the approval page to an app that connects from its own servers (OAuth). A store or ad network is not: the person sets that scope by hand on the Share page. */
  remote: boolean;
  kinds: ContextKind[];
  shares: Share[];
  silos: Silo[];
  mode: GrantMode;
  allowSlice: boolean;
  allowAnswers: boolean;
  allowProposals: boolean;
  days: number;
  terms: { noTraining: boolean; noResale: boolean; retentionDays: number };
}

const ALL_KINDS: ContextKind[] = [...KINDS];
const SHARED: Share[] = ['personal', 'public'];

export const PRESETS: Preset[] = [
  {
    id: 'assistant', label: 'Personal AI assistant', example: 'Claude, ChatGPT, a local model',
    blurb: 'Knows how you like answers, what you follow, what you are learning and working on. Keeps its own notes about you.',
    why: 'It works for you, and you are not its product.',
    remote: true, kinds: ALL_KINDS, shares: SHARED, silos: ['style', 'interests', 'learning', 'work', 'other'],
    mode: 'read', allowSlice: true, allowAnswers: false, allowProposals: true, days: 90,
    terms: { noTraining: true, noResale: true, retentionDays: 30 },
  },
  {
    id: 'coding', label: 'Coding tool', example: 'Cursor, Claude Code, VS Code',
    blurb: 'Your tools, languages and habits. Nothing about your life outside work.',
    why: 'It helps you build, and it has no business reason to know more.',
    remote: true, kinds: ALL_KINDS, shares: SHARED, silos: ['style', 'learning', 'work'],
    mode: 'read', allowSlice: true, allowAnswers: false, allowProposals: false, days: 90,
    terms: { noTraining: true, noResale: true, retentionDays: 30 },
  },
  {
    id: 'memory', label: 'Memory or notes app', example: 'An app that remembers things for you',
    blurb: 'Reads your style and interests and keeps its own note that you can read and undo.',
    why: 'You are just sharing your own notes with a tool you chose.',
    remote: true, kinds: ALL_KINDS, shares: SHARED, silos: ['style', 'interests', 'learning', 'other'],
    mode: 'read', allowSlice: true, allowAnswers: false, allowProposals: true, days: 90,
    terms: { noTraining: true, noResale: true, retentionDays: 30 },
  },
  {
    id: 'shopping', label: 'Shopping or recommendation app', example: 'A store, a deal finder, an ad network',
    blurb: 'Your budgets, brands and tastes, so it can recommend better. It profits from knowing them.',
    why: 'It profits from knowing you, so it gets three areas, no notebook of its own, and a short connection.',
    remote: false, kinds: ALL_KINDS, shares: SHARED, silos: ['shopping', 'style', 'interests'],
    mode: 'read', allowSlice: false, allowAnswers: false, allowProposals: false, days: 30,
    terms: { noTraining: true, noResale: true, retentionDays: 7 },
  },
  {
    id: 'research', label: 'Research or survey buyer', example: 'A panel, an analyst, a market study',
    blurb: 'Never sees your notes. Asks yes-or-no proof questions about you, and you decide what it is told.',
    why: 'Your answers are its product, so it never sees a note and gets no written answers: it asks proof questions, and may ask you to open more areas. Each proof question waits for your yes, unless you gave it a standing answer for that question.',
    remote: true, kinds: ALL_KINDS, shares: SHARED, silos: ['work', 'learning', 'interests', 'style', 'other'],
    mode: 'answers', allowSlice: false, allowAnswers: false, allowProposals: false, days: 30,
    terms: { noTraining: true, noResale: true, retentionDays: 0 },
  },
];

/**
 * The starting point `shrugbit connect <app>` uses for each app whose settings file Shrugbit knows (guard/wrap.ts KNOWN_CONFIGS):
 * the same one the Share page's quick buttons use for that app (QUICK_APPS in ui/share.ts; a test keeps the two equal). Never wider.
 */
export const CONNECT_PRESET: Record<string, PresetId> = { 'Claude Desktop': 'assistant', Cursor: 'coding' };

export function getPreset(id: string): Preset | null {
  return PRESETS.find(p => p.id === id) ?? null;
}

/** A ready-to-create connection from a preset. Every field can be edited before it is created. */
export function presetInput(id: PresetId, vendor: string): GrantInput {
  const p = getPreset(id);
  if (!p) throw new Error('unknown preset');
  return {
    vendor, kinds: p.kinds, shares: p.shares, silos: p.silos, mode: p.mode, allowSlice: p.allowSlice, allowAnswers: p.allowAnswers,
    allowProposals: p.allowProposals, days: p.days, terms: p.terms, preset: p.id,
  };
}

export { DEFAULT_SILOS };
