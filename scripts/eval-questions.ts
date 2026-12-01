/** Retrieval questions over the sample vault (src/sample.ts), shared by the evaluation and the embedder benchmark. */
export type Gold = Array<{ key: string; heading?: string }>;
export const queries: Array<{ q: string; gold: Gold; kind: 'paraphrase' | 'keyword' }> = [
  { q: 'How should replies be formatted for this person?', gold: [{ key: 'concise' }, { key: 'summary' }], kind: 'paraphrase' },
  { q: 'What does the person do in their spare time?', gold: [{ key: 'specs' }, { key: 'hiking' }, { key: 'rust' }], kind: 'paraphrase' },
  { q: 'Which industries interest them?', gold: [{ key: 'more' }, { key: 'job' }], kind: 'paraphrase' },
  { q: 'What kind of content should I never recommend?', gold: [{ key: 'avoid' }], kind: 'paraphrase' },
  { q: 'Where is the person based?', gold: [{ key: 'city' }], kind: 'paraphrase' },
  { q: 'What programming language are they studying?', gold: [{ key: 'rust' }], kind: 'paraphrase' },
  { q: 'How profitable is Nimbus?', gold: [{ key: 'memo', heading: 'Numbers' }], kind: 'paraphrase' },
  { q: 'What could go wrong with the Nimbus investment?', gold: [{ key: 'memo', heading: 'Risks' }], kind: 'paraphrase' },
  { q: 'Who leads Nimbus?', gold: [{ key: 'memo', heading: 'Management' }], kind: 'paraphrase' },
  { q: 'What did the team decide about prices?', gold: [{ key: 'sync', heading: 'Decisions' }], kind: 'paraphrase' },
  { q: 'What does Priya believe customers value?', gold: [{ key: 'sync', heading: "Priya's view" }], kind: 'paraphrase' },
  { q: 'Who is sending the competitor price table?', gold: [{ key: 'sync', heading: 'Follow-ups' }], kind: 'paraphrase' },
  { q: 'What text editor do they use?', gold: [{ key: 'editor' }], kind: 'paraphrase' },
  { q: 'Why did they quit social media?', gold: [{ key: 'rss' }], kind: 'paraphrase' },
  { q: 'What is their stance on data privacy?', gold: [{ key: 'privacy' }], kind: 'paraphrase' },
  { q: 'Which local model is quicker for labeling?', gold: [{ key: 'model' }], kind: 'paraphrase' },
  { q: 'Helix', gold: [{ key: 'editor' }], kind: 'keyword' },
  { q: 'metformin', gold: [{ key: 'meds' }], kind: 'keyword' },
  { q: 'NAND prices', gold: [{ key: 'memo', heading: 'Risks' }], kind: 'keyword' },
  { q: 'entry tier January', gold: [{ key: 'sync', heading: 'Decisions' }], kind: 'keyword' },
];

// Held out: written before the ablation ran; scored only for the chosen setup and the baselines.
export const heldOut: Array<{ q: string; gold: Gold; kind: 'paraphrase' | 'keyword' }> = [
  { q: 'Does this person like long meetings?', gold: [{ key: 'meetings' }], kind: 'paraphrase' },
  { q: 'What is their job?', gold: [{ key: 'job' }], kind: 'paraphrase' },
  { q: 'Which river gorge do they hike?', gold: [{ key: 'hiking' }], kind: 'keyword' },
  { q: 'What keyboard do they type on?', gold: [{ key: 'keyboard' }], kind: 'paraphrase' },
  { q: 'How fast is Nimbus growing?', gold: [{ key: 'memo', heading: 'Numbers' }], kind: 'paraphrase' },
  { q: "Who are Nimbus's customers?", gold: [{ key: 'memo', heading: 'Thesis' }], kind: 'paraphrase' },
  { q: 'Which topics should the feed show more of?', gold: [{ key: 'more' }], kind: 'paraphrase' },
  { q: "What is the person's view on explanations?", gold: [{ key: 'depth' }], kind: 'paraphrase' },
  { q: 'Who drafts the customer email?', gold: [{ key: 'sync', heading: 'Follow-ups' }], kind: 'paraphrase' },
  { q: 'What approvals are needed for large discounts?', gold: [{ key: 'sync', heading: 'Decisions' }], kind: 'paraphrase' },
  { q: 'When did the CFO join Nimbus?', gold: [{ key: 'memo', heading: 'Management' }], kind: 'paraphrase' },
  { q: "What is the person's medication?", gold: [{ key: 'meds' }], kind: 'paraphrase' },
];

