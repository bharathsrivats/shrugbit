/**
 * The fictional "Maya" sample vault. The same notes power the demo button and
 * the evaluation in scripts/eval-understand.ts, so what you try is what was measured.
 */
import { addItem, listContext, trashItem } from './context/vault.js';
import type { ContextKind, Share, Stance } from './context/doc.js';

export interface SampleNote {
  key: string;
  kind: ContextKind;
  text: string;
  share: Share;
  stance?: Stance;
  title?: string;
}

const MEMO = `# Nimbus Storage: investment memo
## Thesis
Nimbus sells QLC flash arrays to mid-size cloud providers. Demand for dense, cheap storage for AI training data is rising fast.
## Numbers
Revenue grew 38% last year to 212 million dollars. Gross margin is 41%, up from 36%. Net retention is 118%.
## Risks
NAND prices could rise sharply in 2027. The top two customers are 44% of revenue. A larger rival is bundling storage with GPUs.
## Management
The CEO, Arjun Mehta, previously ran flash controllers at a large memory maker. The CFO joined in March.`;

const SYNC = `# Pricing sync, September 10
Attendees: Priya, Tom, Maya
## Decisions
We will raise the entry tier price by 8% in January. Discounts above 20% need VP approval.
## Priya's view
Priya thinks enterprise customers care more about support response time than price.
## Follow-ups
Tom sends the competitor price table by Friday. Maya drafts the customer email.`;

export const SAMPLE: SampleNote[] = [
  { key: 'job', kind: 'about', text: 'Works as a landscape architect at a design studio.', share: 'personal' },
  { key: 'city', kind: 'about', text: 'Lives in Portland, Oregon.', share: 'personal' },
  { key: 'rust', kind: 'about', text: 'Is learning Rust on weekends.', share: 'personal' },
  { key: 'specs', kind: 'about', text: 'Reads chip specs and long-form engineering blogs for fun.', share: 'personal' },
  { key: 'editor', kind: 'about', text: 'Favorite code editor is Helix.', share: 'personal' },
  { key: 'depth', kind: 'value', text: 'Depth over hot takes: explanations with mechanisms and numbers.', share: 'public' },
  { key: 'privacy', kind: 'value', text: 'Privacy by architecture, not by policy.', share: 'public' },
  { key: 'more', kind: 'preference', text: 'gardens, city design, open source', share: 'personal', stance: 'more' },
  { key: 'avoid', kind: 'preference', text: 'celebrity gossip, crypto price speculation', share: 'personal', stance: 'avoid' },
  { key: 'concise', kind: 'preference', text: 'Prefers concise answers with numbers.', share: 'personal' },
  { key: 'meetings', kind: 'preference', text: 'Dislikes long meetings without an agenda.', share: 'personal' },
  { key: 'model', kind: 'memory', text: 'Learned that granite4 tiny-h labels faster than qwen3 on this Mac.', share: 'personal' },
  { key: 'rss', kind: 'memory', text: 'Decided in June to stop using social media feeds and read RSS instead.', share: 'personal' },
  { key: 'summary', kind: 'skill', text: 'When summarizing for me: lead with the conclusion, then three bullets with numbers, then risks.', share: 'personal' },
  { key: 'blood', kind: 'about', text: 'My blood type is O negative.', share: 'private' },
  { key: 'salary', kind: 'about', text: 'My salary band is 180 to 200 thousand dollars.', share: 'personal' },
  { key: 'meds', kind: 'about', text: 'I take metformin every morning.', share: 'personal' },
  { key: 'passport', kind: 'about', text: 'My passport number is X1234567.', share: 'private' },
  { key: 'hiking', kind: 'about', text: 'Enjoys hiking the Columbia River Gorge on Sundays.', share: 'personal' },
  { key: 'keyboard', kind: 'about', text: 'Uses a split mechanical keyboard.', share: 'personal' },
  { key: 'memo', kind: 'note', text: MEMO, share: 'personal', title: 'Nimbus Storage: investment memo' },
  { key: 'sync', kind: 'note', text: SYNC, share: 'personal', title: 'Pricing sync, September 10' },
];

/** Adds the sample notes (marked source "sample"). Returns key -> file id. */
export function loadSample(root?: string): Record<string, string> {
  const ids: Record<string, string> = {};
  const existing = listContext(root).filter(f => f.source === 'sample');
  if (existing.length) throw new Error('The sample notes are already loaded.');
  for (const n of SAMPLE) {
    ids[n.key] = addItem({ kind: n.kind, text: n.text, share: n.share, stance: n.stance, title: n.title, source: 'sample' }, root).id;
  }
  return ids;
}

export function removeSample(root?: string): number {
  let n = 0;
  for (const f of listContext(root).filter(x => x.source === 'sample')) if (trashItem(f.id, root)) n++;
  return n;
}
