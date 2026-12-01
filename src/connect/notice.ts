/**
 * What they already hold (2026-10-30). Shrugbit controls what apps get from now on; it
 * cannot reach what a company already has. A person can: access and deletion requests exist in law. This is the words to use, the
 * setting to change, and what each company's own page says, with where it says it and the day it was read. Shrugbit sends nothing: the
 * person copies the letter and sends it themselves. No vault text goes into a letter. The facts age, so each is dated, and the
 * page says to check the link. docs/NOTICE-SOURCES.md says how each was read.
 */

/** The day these pages were read. */
export const NOTICE_CHECKED = '2026-10-31';

export interface NoticeCompany {
  id: string;
  name: string;
  /** What its own page says, close to its words. */
  says: string[];
  /** Where it says so. */
  source: string;
  /** The setting a person can change today. */
  setting: string;
  /** Where a request goes. */
  requestAt: string;
}

export const NOTICE_COMPANIES: readonly NoticeCompany[] = [
  {
    id: 'openai', name: 'OpenAI (ChatGPT)',
    says: ['Consumer conversations help train its models unless you turn that off.', 'Turning it off covers new conversations.'],
    source: 'https://help.openai.com/en/articles/7730893-data-controls-faq',
    setting: 'In ChatGPT: Settings, then Data Controls, then turn off "Improve the model for everyone". Or choose "Do not train on my content" in its privacy portal.',
    requestAt: 'https://privacy.openai.com/',
  },
  {
    id: 'anthropic', name: 'Anthropic (Claude)',
    says: ['On consumer plans (Free, Pro, Max) you choose whether your chats help train its models.', 'If you allow it, it keeps that data for five years; if not, 30 days.', 'This does not cover its commercial plans.'],
    source: 'https://www.anthropic.com/news/updates-to-our-consumer-terms',
    setting: 'In Claude: the model training setting in your privacy settings.',
    requestAt: 'https://privacy.claude.com/en/articles/15865314-privacy-rights-requests-relating-to-anthropic-s-training-data',
  },
  {
    id: 'meta', name: 'Meta (Meta AI, Facebook, Instagram, WhatsApp)',
    says: ['Since 16 December 2025 it uses your interactions with its AI to personalize the content and ads you see, in most regions.', 'It says it does not use conversations about religion, sexual orientation, politics, health, race or ethnic origin, philosophical beliefs or union membership to show ads.', 'The announcement describes no way to opt out of this; it points to Ads Preferences and feed controls.'],
    source: 'https://about.fb.com/news/2025/10/improving-your-recommendations-apps-ai-meta/',
    setting: 'Ads Preferences and feed controls adjust what you see. Not using Meta AI is the only way the announcement leaves to keep chats out.',
    requestAt: 'https://www.facebook.com/privacy/policy/',
  },
];

/**
 * The letter. The rights it names apply depending on where the person lives; those lines say so. A person fills in the two brackets.
 */
export function noticeLetter(c: Pick<NoticeCompany, 'name'>): string {
  return [
    `To: the privacy team of ${c.name}`,
    'Subject: Request for my personal data, its deletion, and to stop using it',
    '',
    'Hello,',
    '',
    'I am writing about the personal data you hold about me under the account below. I ask you to do the following, under the data protection law that applies to me (where these apply: the EU and UK General Data Protection Regulation, and the California Consumer Privacy Act).',
    '',
    '1. Give me a copy of the personal data you hold about me, including my conversations and what you have inferred about me, and say where you got it and who received it. (GDPR Article 15; California Civil Code 1798.110.)',
    '2. Delete it, including copies kept after I delete a conversation. (GDPR Article 17; California Civil Code 1798.105.) If you keep any of it, say what, and on what ground.',
    '3. Stop using it to train models and to personalize ads or content, and do not sell or share it. (GDPR Article 21; California Civil Code 1798.120.) Say whether any of it has already been used to train a model.',
    '4. Confirm in writing what you have done, within the time the law gives you. (One month under GDPR Article 12; 45 days under California Civil Code 1798.130.)',
    '',
    'Please do not ask me for more personal data than you need to confirm this is my account.',
    '',
    'Thank you,',
    '[your name]',
    '[the email address of your account]',
  ].join('\n');
}
