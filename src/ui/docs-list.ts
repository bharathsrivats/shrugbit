/** The shipped documents the Docs page reads (src/ui/docs.ts), and which one each page's "Learn more" opens. Data only: no imports, so layout.ts can read it. */
export interface DocEntry { key: string; file: string; title: string; line: string }

/** The documents, in reading order. The key is the only thing the address may carry. */
export const DOCS: DocEntry[] = [
  { key: 'START-HERE', file: 'docs/START-HERE.md', title: 'Start here', line: 'The first ten minutes: what Shrugbit is and how to begin.' },
  { key: 'README', file: 'README.md', title: 'Read me', line: 'What it does, how to install it, and the measured results.' },
  { key: 'ONE-PAGER', file: 'docs/ONE-PAGER.md', title: 'One page', line: 'The whole product on a single page.' },
  { key: 'SECURITY', file: 'docs/SECURITY.md', title: 'Security', line: 'What Shrugbit protects, from whom, and what it does not.' },
  { key: 'PHONE', file: 'docs/PHONE.md', title: 'Phone', line: 'Reaching the vault on this Mac from your phone.' },
  { key: 'FOR-APP-MAKERS', file: 'docs/FOR-APP-MAKERS.md', title: 'For app makers', line: 'How an AI app connects and what it can read.' },
  { key: 'FOR-SHOPS', file: 'docs/FOR-SHOPS.md', title: 'For shops', line: 'Proofs and private offers, from the seller side.' },
  { key: 'REWARDS', file: 'docs/REWARDS.md', title: 'Rewards', line: 'How rewards work without knowing who you are.' },
  { key: 'WHITEPAPER', file: 'docs/WHITEPAPER.md', title: 'White paper', line: 'The design and the evidence, in full.' },
  { key: 'SPEC', file: 'docs/SPEC.md', title: 'Specification', line: 'The exact rules the code keeps.' },
];


/** Which document explains each page best: the "Learn more" link a page carries. */
export const LEARN: Record<string, string> = {
  start: 'START-HERE', me: 'START-HERE', import: 'START-HERE', profile: 'SPEC', tags: 'SPEC', guard: 'SECURITY', chest: 'SECURITY',
  vault: 'SECURITY', check: 'SECURITY', report: 'SECURITY', share: 'FOR-APP-MAKERS', ledger: 'SPEC', phone: 'PHONE', verify: 'WHITEPAPER',
  wishlist: 'REWARDS', market: 'FOR-SHOPS', ask: 'ONE-PAGER', demo: 'ONE-PAGER',
};

