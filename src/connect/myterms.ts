/**
 * IEEE 7012-2025 ("MyTerms", published January 2026): the person, not the service, proffers the privacy agreement, chosen
 * from a neutral roster kept by Customer Commons. Shrugbit proffers one on every app connection and records that it did
 * (2026-10-21). Today AI apps cannot sign back, so Shrugbit says "proffered and recorded", never "signed".
 *
 * Codes and links are the roster's own (version 0.9, read 2026-10-21 at customercommons.org/myterms/agreements/); the plain
 * sentences here are Shrugbit's short summaries, and the linked pages hold the agreements themselves.
 */
export interface Agreement { code: string; version: string; url: string; plain: string }

export const MYTERMS: Record<'SD-BY' | 'PDC-INTENT', Agreement> = {
  'SD-BY': {
    code: 'SD-BY', version: '0.9', url: 'https://customercommons.org/myterm/SD-BY/0.9/',
    plain: 'use this data only to deliver your service to the person: no analytics, tracking or profiling by you or anyone else, and no sharing with anyone else',
  },
  'PDC-INTENT': {
    code: 'PDC-INTENT', version: '0.9', url: 'https://customercommons.org/myterm/PDC-INTENT/0.9/',
    plain: 'this data is offered for intent casting: to answer what the person wants, nothing more',
  },
};

/** The agreement an app connection is offered: service delivery only. Shrugbit's own data terms (no training, no resale) fit it. */
export const connectionAgreement = (): Agreement => MYTERMS['SD-BY'];

/** The sentence an app reads when it connects. */
export const proffer = (a: Agreement = connectionAgreement()) =>
  `The person connects on their own terms, under IEEE 7012 (MyTerms) agreement ${a.code} ${a.version} (${a.url}): ${a.plain}.`;
