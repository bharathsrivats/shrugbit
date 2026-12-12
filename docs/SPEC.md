# Shrugbit specification

Shrugbit is a vault on a person's own Mac that decides, sentence by sentence, what each AI app may know. This document states the rules the code in this repository keeps. It is the technical record: the rules, the mechanisms and, under [Measured results](#measured-results), every exact figure with its count. The [white paper](WHITEPAPER.md) is the overview in plain words.

## The rules in one screen

1. **Sorted on the Mac.** Every sentence of every note is sorted, on the person's computer, into areas of life and tags.
2. **Every-area delivery.** An app receives a sentence only if its connection holds every area and tag the sentence carries.
3. **Default deny.** A sentence that is unsorted, unsure, secret or aimed at an AI is delivered to no app that reads by area.
4. **Stricter only.** Code, detectors and models may only make a sentence stricter. Only the person loosens.
5. **Fail closed.** A check that cannot run refuses.
6. **The matching refusal.** A refusal does not depend on whether the app guessed right.
7. **On the record.** Every delivery is appended to a hash-chained log that never holds the text.

Two principles sit beneath all seven: nothing leaves the Mac without the person's grant, and a small local model is never the privacy decision.

MUST, SHOULD and MAY are used as in RFC 2119. Where this text and the code differ, the code is the truth and this text is wrong. The code lives in `src/`; paths below name where a rule is kept.

Status: alpha, for the Mac. No outside security audit. Experimental parts are marked. What the rules do not cover is in [Limits](LIMITS.md); the threat model is in [Security](SECURITY.md).

## What a vault is

- A vault is a folder of notes (`context/`), one note per file, UTF-8, with optional YAML front matter. Files ending in `.md`, `.markdown` or `.txt` are read. New notes are written as `.md`.
- The data folder is `~/.shrugbit` unless `SHRUGBIT_HOME` names another.
- A note has a kind (`about`, `value`, `preference`, `skill`, `memory`, `note`) and a sharing level (`private`, `personal`, `public`). A note without a sharing level MUST be treated as `private`. A sharing level, area or area-source written inside an imported file MUST NOT be trusted.
- Encryption at rest is a switch the person turns on. Until then notes and logs are plain files readable by the Mac account. When on, every file is sealed with XChaCha20-Poly1305 under a per-vault key derived with HKDF, with the vault and the file's stored name bound in as associated data, and file names are opaque (`src/secure/crypto.ts`). The passphrase wrap uses Argon2id. A recovery key is also made.
- A locked vault answers every request with an error and no data.

## Areas of life

Eleven areas, each with fixed subtopics. A bucket is `area/subtopic`. A tag the person makes lives inside one area (`src/context/silo.ts`).

- Locked: identity, health, money, beliefs.
- Careful: family, work, shopping, other.
- Open: learning, interests, style.

A locked area MUST NOT be offered to an app unless the person selects it for that app. Health, money, identity and beliefs stay locked under every starting point until the person opens them.

## Sentences

A note body is split into units: headings, list items, table rows, code blocks, rules and sentences. A line break ends a unit unless the text is hard-wrapped prose. Each unit has a key derived from the note id and the unit's text (`spanKey`, `src/sentinel/state.ts`). Decisions attach to keys, so editing a sentence clears its decisions.

Each unit has one state (`src/sentinel/analyze.ts`):

- `shareable`: sorted into one or more buckets. An app receives it only if its connection allows every bucket the unit carries.
- `pending`: not sorted yet, or held until the person acts. An app that reads by area never receives it. An app limited by tags may receive a sentence that waits only because its area was a close call, and only when the tag layer is sure of every tag the sentence carries and the app holds all of them. Locked-area, closed-area, secret and quarantine rules still hold.
- `secret`: a password, key, card number, access code, recovery phrase or Iron Chest item, and a lock combination when it is written the ways Shrugbit recognises: spelled out in number words, or digit groups (such as 73-91-04, 12.34.56 or right 32, left 11, right 9) on a line that has, or comes right after a line that has, a lock word (safe, locker, lock, padlock, gate, door, vault, keypad, combination). Left out by shape: dates written tight with slashes or dots, times written with a colon, numbers with a group of three or more digits (years, most phone numbers), and dotted numbers after the word "version" or "v". Other short number groups on such a line are held even when they are not a combination. Also secret: a labelled value of the right shape, from one table of labels: a card, bank account, sort code, IBAN, routing number or card ending, and an ID (passport, travel document, document, national insurance, driving licence, licence, ID or identity number) written whole, grouped, spaced, in parts or in number words; a private, encryption, master, signing or recovery key with a value; seed words, recovery words, a mnemonic or backup phrase as a list of words; a password word with a leet value before or after it; and, often, short digit groups or number words right after a lock word or "code is". This last rule goes by shape and wording, so it misses some: digits alone can read as a locker number, a door number or a reference and then are not secret, and so can a code worded another way. Tag such a line, or add the value to the Iron Chest. A label with no value (such as "the door code is on the fridge") stays ordinary. Never delivered. Not every phrasing is recognised: a combination with no lock word on its line or the line before is an ordinary line.
- `quarantined`: text aimed at an AI. Not delivered until the person releases it.
- `dropped`: boilerplate with no lasting content. Not delivered.

How a unit's buckets are decided, strongest first:

- The person's own decision about a unit is final. The area a person gives a whole note is not a decision about each of its lines (below).
- Deterministic detectors add every locked bucket they match.
- A model on this computer MAY add buckets and MAY flag instructions or junk. It MUST NOT remove a bucket added by the person or a detector.

When several buckets apply, the unit carries all of them and a connection MUST allow all of them. There is no majority vote. A heading is delivered only when some content under it is delivered. A line whose area was chosen only by the model, with no rule, filing or tag from the person, waits for the person before an app whose grant is narrower than everything shared may read it. With strict filing on, which is the default, such a line in an everyday area waits for every app that was given areas, one given every area included.

A sentence that leans on a locked sentence before it ("It was a bad result." after a sentence about a biopsy) takes that sentence's locked areas. The rule reaches across blank lines and headings to the three paragraphs before (a code block or a rule starts afresh), and the first sentence under a heading, like the first of a note, can also take the locked areas of the sentence after it. In each case the sentence takes them only when it leans on that neighbour: when it points back (it opens with a word such as "It" or "That", says "again", "also" or "the same", or names what it refers to anywhere, such as "the results" or "the bill"), when it is not plainly English, or when it has six words or fewer. A sentence that is not plainly English is read as leaning on what came before (`src/sentinel/follow-on.ts`).

The area a person gives a whole note on the Notes page does not share a line by itself. Each line of that note waits until the line sorter has read it, or until the person answers that line. With the model off, those lines wait (`src/sentinel/analyze.ts`).

A line held only because the sorter alone filed it in a locked area is offered on the Review page as a one-line card, with Keep private first, when a connected app that reads by area, not by tags, looked for it and may read the sorter's next guess, which must be an everyday area. Nothing moves until the person answers that line (`src/review/model-lock.ts`).

## Tags

Buckets say how carefully a sentence must be handled. Tags say what it is about, in the person's own words. The person keeps them on the Review page. Starter tags stand for the built-in buckets. The person can make more (a name, a one-line description, sentences that belong) and can teach any tag with their own sentences.

- The tag layer runs on the person's computer. It embeds each sentence with a local embedding model and scores it with a linear model fitted from the built-in examples, the tags' own examples, practice sentences and the person's answers (`src/sentinel/tagger.ts`).
- A tap on a Review card that files a line under a tag of an everyday area adds the line to that tag's examples. A line with a sign of a private area, a heading and a tag of a locked area add nothing. A taught line is kept apart from the examples the person wrote and is removed when its note is deleted. No accuracy gain is claimed for this teaching: see [Measured results](#measured-results) (`src/server.ts`, `src/context/tags.ts`).
- A sentence is never filed under an everyday tag without the person's tap when the area sorter's record of it holds a locked area, or cannot be read (`src/sentinel/hint-hold.ts`).
- A waiting sentence for which the whole-note reader named no tag and the zero-question label is none is listed under Nothing to file. It stays unshared, and one tap brings it back as a card (`src/sentinel/nothing-to-file.ts`).
- Practice sentences are written by a language model on this computer from a tag's name, description and examples, never from a note. They teach the layer and never decide a delivery. One that holds an Iron Chest value or looks like a secret is dropped. One sweep writes them for every tag that needs them, up to 40 tags, and starts no new question after 15 minutes; each tag's sentences are stored as soon as they are written, so the next sweep writes only the rest (`src/sentinel/practice.ts`).
- A tag whose area was the product's proposal is unconfirmed until the person confirms or changes the area with one tap; only an explicit stored confirmation counts. While any tag a machine path would file a line under is unconfirmed, the line waits and is offered as a one-tap card. Changing the area of a tag the person already filed lines under is refused until the request names the count of those lines; they are then kept private before the area changes. Every confirmation and change is written to the decisions log, which the Ledger page shows (`src/sentinel/tag-area.ts`).
- The tag layer is sure of a tag only when that tag leads the runner-up by at least 0.03, the runner-up scores under a limit (0.25 Strict, 0.27 Balanced, 0.30 Relaxed), the best tag's own score is at least 0.30 and the runner-up scores less than half of the best score. A sentence it is not sure of waits. The default is Strict (`TAG_THRESHOLDS`, `src/sentinel/tagger.ts`).
- Strict filing, on by default: no sentence is filed under a tag of an everyday area without the person's tap, except by the whole-note reader's measured rule when the reader is on (next section). A filing the tag layer would have made by itself waits, and the Review page offers it as a one-tap card. Filings under tags of the four locked areas are decided by the other rules of this section. Strict filing can only turn a delivery into a wait. Turning it off is the person's choice, made on the Review page and recorded in the decisions log; a setting that cannot be read counts as on (`src/sentinel/strict-filing.ts`).
- A second embedding model, when installed, MUST agree on the same tag before a sentence is delivered without a tap (Second opinion, on by default; `src/sentinel/pair.ts`). If the second model is installed but does not answer, the sentence waits. With the setting off, a sentence in an everyday area is decided by the first model alone; tags in the four locked areas always keep the agreement rule.
- A zero-question layer, on by default and switchable, lets a model on this computer label sentences so that the tag layer's embedders learn from them. The model never delivers a sentence. Verdicts of this layer use their own fixed cut (any lead, the runner-up under 0.35 and under 0.6 of the best score, the best score at least 0.30; `ZQ_THRESHOLDS`), and a sentence whose first guess is "none of my tags" is never delivered. It fails closed: unless every stored label is well formed and coverage is sufficient, the layer changes nothing (`src/sentinel/zero-question.ts`).
- A subject check: before a sentence goes to an app without a tap, a language model on this computer MAY be asked to list every tag and protected subject the sentence itself mentions. The delivery stands only when the list names the tag and no other. An answer can only make a sentence wait, and an answer that cannot be read counts as a mismatch (`src/sentinel/subject-check.ts`).
- A language model on this computer MAY be asked which of the person's tags a doubtful sentence belongs to. Its answer is taken only when it cannot loosen anything. No model's answer alone delivers a sentence (`src/sentinel/adjudicate.ts`).
- The person's own answer (one or more tags, or none) replaces the verdict and decides the area: the strictest area among the tags. Answers are training examples.
- A verdict is stale when the tags, examples, answers or embedder change, and is recomputed. A verdict naming a deleted tag counts as not yet checked.
- The layer MUST NOT send tag examples or sentences to a model server that is not on the person's computer.

## Whole-note reader

The code contains a whole-note reader: a language model on this computer reads one whole note with every sentence numbered and names the tags and protected subjects each sentence touches (`src/sentinel/whole-note.ts`).

- It runs only with the local model installed and its setting written as on. It is off in a fresh install. The one way a person turns it on is the Automatic filing switch on the Review page (next section). A damaged or unknown setting reads as off.
- When on, its measured rule can file a sentence under one of the person's tags without a tap, strict filing included. Every other rule it applies still passes through strict filing. It does so only when every further question it asks about that sentence, the protected-subject checks among them, is answered and its decision rule lets the sentence through. A missing or malformed answer holds the sentence.
- Four further holds stay on a sentence the measured rule decided: the area sorter placed the sentence in a locked area the tag's app does not hold; the sorter's own area or a follow-on is still waiting; the area is unsure and a locked area is among the sorter's guesses; for an everyday tag, a tag of a locked area is among the tag layer's first three guesses. A sentence under any of them waits for the person.
- The automatic release, experimental and off by default, waives those four holds. It is off because it leaves a small model as the only decision on exactly the lines those holds cover, and in earlier runs on simulated people the design was not tuned on, with it on, protected lines reached an everyday app and private lines reached another subject's locked app. Only an explicit, readable "on" counts; unset, damaged or unknown reads as off. Every change is written to the decisions log with the experimental label, and a change that cannot be recorded is refused and the setting left off. Turning the reader on does not turn the release on. A restore keeps it on only when both the backup and the vault in use have it on. No screen or command turns it on (`src/sentinel/rx-release.ts`).
- It never files a sentence the person already answered, never runs on a remote model server or on a private note, and never sends a secret or an Iron Chest value to a model.
- Its reader is a language model, and text in a note can persuade a model.

## Automatic filing

Automatic filing is one switch on the Review page that turns on strict filing and the whole-note reader with its measured rule and keeps the automatic release off, and sets nothing else (`src/sentinel/automatic-filing.ts`).

- It is off by default. A new vault, a damaged or odd setting, a missing file and a restore that does not find it on in both vaults all read as off.
- Turning it on sets strict filing on, the whole-note reader on with its measured rule, and the automatic release off. It leaves every protected-subject check and every hold unchanged.
- It turns on only after the person confirms, with the model server on this computer and all four models it needs installed on it: gemma4:12b, qwen3:14b, qwen3:8b and embeddinggemma:300m-qat-q8_0. `shrugbit models install automatic-filing` lists what it would download, also fetches mxbai-embed-large (used elsewhere), and prints the total download before asking. The model server MUST also report the version the reader's model needs: Ollama 0.40.21 or later for gemma4:12b. Otherwise it stays off and the page says why.
- The switch shows as on only while the zero-question layer, strictness and the second opinion are also at their measured values. When the reader is on but any of those differs, the page says automatic filing is on but not with the settings that were measured, names each difference in plain words and offers one button back, Return to the measured settings.
- Turning it off turns the reader off and leaves strict filing on, so every everyday line waits for a tap again. It cannot take back what an app has already read.
- Every change is written to the decisions log. If turning it on cannot be recorded, the request is refused and the reader left off.

## Connections

A connection (grant) is a scoped, revocable key for one app (`src/connect/grants.ts`):

- `silos`, `buckets`: the areas the app may read. An absent or empty list reads no area.
- `tags`: optional. When present, the app receives a sentence only if every tag the sentence carries is on the list. A sentence that carries more than one tag reaches no app that holds only some of them. A sentence with no verdict, or an unsure one, is withheld. Locked areas stay closed unless a listed tag lives in one. Approved profile files are not filtered by tag.
- `kinds`, `shares`: which kinds of note and sharing levels.
- `mode`: `read` (receives sentences) or `answers` (receives only answers to its questions).
- `maxTokens`: a per-request budget.
- `terms`: recorded terms (no training, no resale, retention days). They bind an app by agreement, not by code.
- `expires`, `revoked`, `paused`: checked on every request.

Keys MUST be stored hashed and compared in constant time. Requests MUST be rate limited per connection. A connection may hold one versioned notebook of its own (a slice, at most 16 KB) that only that app and the person can read. Only the app writes it; the person can read every version, revert it and clear it.

### Starting points

A starting point (`src/connect/presets.ts`) fills in a grant; the person can change every field before it is made.

- Personal AI assistant: style, interests, learning, work and other; may keep a notebook of its own and propose notes.
- Coding tool: style, learning and work; may keep a notebook of its own.
- Memory or notes app: style, interests, learning and other; may keep a notebook of its own and propose notes.
- Shopping or recommendation app: shopping, style and interests; no notebook of its own.
- Research or survey buyer: no notes; yes-or-no proof questions, each waiting for the person's yes.

### Approval and sign-in

A grant exists only after the person approves it: on the Apps page, or on the vault's own approval page during an OAuth sign-in, where they confirm with the vault passphrase. Face ID on an enrolled phone can take the place of the passphrase (experimental). Refusing needs no passphrase. An app on the Mac connects locally; an app that lives on a provider's servers reaches the Mac only through [phone access](#phone-access-experimental).

Apps that sign in remotely use OAuth with PKCE (S256 only), dynamic client registration, and discovery metadata (`src/connect/oauth.ts`). Access tokens last one hour; refresh tokens rotate and last thirty days; both are stored only as hashes. Reuse of a refresh token revokes the connection. An authorization code works once; presented again after it was redeemed, it revokes that connection.

Registering an app stores nothing. The client id is the registration itself, signed with a key kept by the vault, checked at every use, and good for at most thirty days. The app is written down only when the person has approved it and its code is redeemed. The approval page warns when an app's name contains the name of a well-known AI app or company on its list.

### Revoking

The person can end any connection at any time. "Pause all apps and lock" (`shrugbit panic`) pauses every connection at once and deletes nothing; `shrugbit resume` lifts the pause. A connection that has ended stays ended even if the clock is put back after Shrugbit has seen the end.

## MCP surface

The connector listens at `/mcp` on this computer (`src/connect/mcp.ts`). Which tools a connection is offered depends on its grant.

- `get_offer`: the connection's own scope and terms, with a hash.
- `get_context`: one Markdown document of the allowed sentences, within the budget, with approved profile files first.
- `search`: ids, titles and addresses of matching notes and approved profile files. A title is cut from what the app may read.
- `fetch`: the text the connection may read. A note's own title is shown only when nothing the app may not read was held back from that note.
- `ask`: an answer written only from words copied from a cited passage and checked against them, or `NOT IN MY NOTES`. Off by default; offered only when the person turns on on-device answers.
- `get_slice`, `update_slice`, `append_slice`: the app's own notebook.
- `request_proof`, `get_proof`: a request for a proof and, if the person allows, the proof.
- `request_access`: asks the person to open more areas, with a reason shown on their screen. The app is told the same thing whatever the person answers. Identity, health, money and beliefs cannot be asked for.
- `propose_memory`: suggests a note; it waits on the Notes page, under Suggested by connected apps, until approved.

Rules:

- A response MUST NOT reveal what was held back: no counts of withheld sentences, no reasons, no vault totals.
- An answer to an app MUST be checked before delivery. A failed answer becomes `NOT IN MY NOTES`.
- A reply that would carry an Iron Chest item is withheld whole.
- A locked vault answers with a JSON-RPC error and no data.

## The matching refusal

A refusal to an app MUST NOT depend on whether the app's guess was right. The same request against twin vaults that differ only in a held secret MUST get the same reply, and this is tested on twin vaults. Known differences: a note's title, and for some note shapes its line breaks, can show that something in that note was held back. They show that something was held, not what.

## Ledger and logs

- Every delivery is appended to an egress log. Each line is a chain entry `{ seq, ts, type, data, prev, h }` where `h` is a SHA-256 over the canonical entry and `prev` is the previous entry's `h` (`src/sentinel/chain.ts`). An anchor beside each log records the newest entry so a log with its newest entries deleted is detected.
- An egress record holds the connection and app name, the tool, the keys of delivered units, token counts delivered and withheld by reason, and a hash of the payload. It never holds the text.
- The sorting decisions are kept on a hash chain. The access log of reads is on a chain too.
- A verifier MUST report the first broken entry and why. A log entry that cannot be read is reported, never skipped.
- A connected app's read that the access log cannot record is not served.

## The Iron Chest

The Iron Chest holds what the person never wants read from it into any app, model or export. It holds at most two hundred items, each with a label only the person sees (`src/chest/chest.ts`).

- It exists only in an encrypted vault. A chest file that cannot be read MUST stop sharing, never become an empty chest.
- Every sentence, title, heading and import is checked against every item (`src/chest/match.ts`). A match makes the sentence secret: never delivered, never sent to a model, never indexed. A value split across lines of one note holds every line that carries a part, also with words between the parts, for number values of eight digits or more; inside one line, also for an ID, account or number item of letters and digits of eight characters or more (2 to 4 parts in order, at most six words between two parts). A value split across two notes is not recognised.
- **Forms recognised.** Listed below, one per line. A form that reads a value out of other characters (numbers or dates in words, month names in other languages, other separators and centuries, Roman numerals, hex, the money forms, letters for digits in an amount, leetspeak both ways) matches only a span that starts and ends at the edge of a token as written, so a value spelled by chance inside a longer id, hash or number is not a hit. The list ends with what is not recognised. A paraphrase is a different sentence and can pass.
  - Separators: added, removed or changed, any character that is not a letter or digit, Unicode dashes and spaces included ("123-45-6789" as "123 45 6789" or "123–45–6789").
  - Case: any mix of capitals and small letters.
  - Compatibility forms: full-width and other compatibility characters ("１２３-４５-６７８９").
  - Look-alike letters: Cyrillic and Greek letters that look Latin.
  - Other digit scripts: digits of other scripts (Arabic-Indic, Devanagari, Thai and others).
  - Invisible characters: invisible and formatting characters inside a value.
  - Markup: HTML tags or comments between the parts of a value on one line ("415`<br>`555`<br>`0142", "type `<b>`1`</b>` diabetes").
  - Digits as words: single digits as words in English, Spanish, French, German, Italian, Portuguese, Dutch or Hindi in Roman letters, alone or mixed with digits, with "double" and "triple"; an Italian, Portuguese or Dutch word only inside a run of two or more digit words of its own language ("due tre quattro", not "due 4721").
  - Numbers in words: English number words and ordinals read as digits and digits read as them ("twelve ravens at dawn" and "12 ravens at dawn", "seventeenth" and "17th"), in a text or password item of 8 letters and digits or more, in a date and in an address's house number.
  - Number item: a number item in English words of 1,000 or more, with a decimal part, in `0x` hex or in Roman numerals of five letters or more ("four thousand seven hundred twenty-one", "4721.0", "0x1271", "MMMMDCCXXI" for 4721).
  - Letters for digits: letters standing in for digits ("l23-45-6789"), up to two fifths of the characters, and up to half in an amount ("l845OO").
  - Reversed: the value written backwards.
  - Encodings: base64, hex, URL and HTML encodings.
  - Rot13: rot13, accents left alone.
  - Leetspeak: leetspeak, both ways (the second way only where the text is not the value as stored and has a letter) for a value that holds digits itself ("typ3 1 d1ab3t3s" for "type 1 diabetes", "Password-Falcon" for "P4ssw0rd-Falcon").
  - Phone: a phone number without its country code, or with a trunk 0.
  - Amount: the amount with separators or cents, with a scale ("184.5k", "18.45 lakh", "18.45 lacs"), in English words, in Indian grouping ("18,45,000"), or rounded to the thousand ("about 184k"); "a hundred ..." for one hundred, a scale after thousands separators ("2,300K"), thousands and the rest ("$184k500", "184 mille 500 euros"), "Mio" and "Mrd", "mil" and "mille" and the "184k500" form only next to a currency sign, word or code ("R$ 500 mil", "500 mil euros"), and French and German number words ("cent quatre-vingt-quatre mille cinq cents euros", "zwei Millionen dreihunderttausend").
  - Numeric date: a date in numbers with any separator, padded or not, year first or last, day or month first, a two-digit year in any century from 1800 to 2199 (so the stored date's own year decides), 8 digits run together, also inside other characters ("scan_20270314.pdf"), or 6 digits as a token of their own ("140327"), and with the Japanese, Chinese or Korean year, month and day marks ("2027–03–14", "14 3 27", "140327", "2027年3月14日", "2027년 3월 14일").
  - Written date: a month name in English, Spanish, French, German (with "Mrz"), Portuguese, Dutch, Italian or Russian (Latin or Cyrillic letters), or a Roman-numeral month, joined to the day and year by any separator or none, day or month first, year first or last, or the day and year run together after the month ("14-Mar-2027", "2027 March 14", "Mar 14 '27", "Mar142027", "14 maart 2027", "14 марта 2027", "14.III.2027"); a date in Han numerals or with a Japanese era year (Reiwa, Heisei, Showa: "二〇二七年三月十四日", "令和9年3月14日").
  - Date in words: the day, the year or the month number said in words ("the fourteenth of March twenty twenty-seven", "the 14th day of March, 2027", "March fourteenth in twenty twenty-seven", "fourteen three twenty twenty-seven").
  - Birthday: a birth date's day and month with a birthday word ("my birthday is March 14").
  - First or last four: the first or last four digits of a value of 8 digits or more, with a hint, the count joined by any separator (up to three characters that are not letters or digits: "ending in 6789", "last 4: 6789", "last–4: 6789", "last (4) 6789", "last4digits 6789"), or a mask, apart or joined to the digits ("•••• 6789", "•••-••-6789", "###-###-0142", "…6789", "▪▪▪▪ 6789", "××××6789", "XXXXX6789"); a single x before the digits counts only with a hint word ("ending x6789"), so a phone extension ("x4321") is not read as a tail.
  - Email: an email with "at" and "dot" written out, in brackets or not, or with a plus tag ("sam at example dot com", "sam+news@example.com").
  - Address: the house number and street, the number before or after the street with its type, the number in words ("Maple Street 12", "twelve Maple Street"); a distinctive street with its type; a unit with its postal code; a full UK postcode.
  - Phrase without filler: a text item without its filler words ("seeing divorce lawyer") or without its bracketed part.
  - Most of a long value: for a password of 12 or more letters and digits, half of it (at least 10); for a text item of 16 or more letters and digits, three quarters of it (at least 12), or, when it has five or more content words, three words of 4 or more letters in a row or two words of 6 or more letters in a row.
  - Pieces of machine-made values: for a machine-made value of 12 to 100 letters and digits (an ID, account, number, password or text item that is all digits or mixes letters and digits with no run of five letters, or a run of 12 or more digits inside any value; also a value of 16 to 100 characters written all in capitals or all in lower-case hex, with at least 2 digits and no common English word of 5 letters or more), any 8 letters and digits in a row, except the first 8 characters of a valid card number or IBAN, a piece of fewer than 4 different digits, and a piece inside an unbroken run of 16 or more hex characters.
  - Short values: a password or text item of under 8 letters and digits: unless it has 6 or more digits that are at least two thirds of it, only as written and, in notes, one character at a time with any separators (held in the analysis, never in Guard's outgoing check): not in groups of letters, inside a longer run of single characters, cut short, run into a longer word, rot13, leetspeak, or backwards; an ID or account with letters of under 8: not rot13, leetspeak or backwards.
  - Not recognised: meaning in other words, the words in another order or form, an initialism, a translation or an irregular form of a verb ("I saw a divorce lawyer", "diabetes type 1", "T1D", "diabetes tipo 1"); "mil", "mille" or "184k500" with no currency cue ("500 mil"); an Italian, Portuguese or Dutch digit word alone beside digits ("due 4721"); digit words in languages other than the eight above ("odin dva tri"); month names in other languages ("14 Mart 2027"), other era years ("14/3/2570"), ISO week, day-of-year and serial dates; approximate magnitudes for a number item ("4.7k", "87.3 million"); leading zeros dropped, or added to a value of under 7 digits ("002134" for 02134); a single "#" or a single x before the last four digits with no hint word; letters standing in for more of a number than the share above; words used as separators ("14 x 03 x 2027"); a date with unpadded parts and no separator at all ("1432027"); a birthday said without one of the birthday words ("turns 40 on March 14"); "@" for the letter a in leetspeak; hundreds and thousands said for an ID (a phone in its national form, "four hundred fifteen five fifty-five ...", is read); a value split across two notes.
- What an app types is not a copy. An app writes its own search words and questions, and a model on this computer reads them as typed.
- The last check: every app response, export and board request is checked once more. A match withholds the whole response and logs an incident with the item id and surface, never the value.
- An amount, number, date or phrase MAY be opened to yes-or-no questions with a public name and a monthly limit shared by all apps. Each needs the person's approval. IDs, accounts, phones, emails, addresses and passwords are never askable.

## Guard

Guard sits between an AI app and a tool server over stdio (`shrugbit guard --name Mail -- <command>`; `shrugbit guard wrap` edits an app's settings with a backup and an undo). It checks every message in both directions (`src/guard/guard.ts`).

- What comes back: a sentence holding an Iron Chest item, a password or card or ID shape, a locked-area line (unless allowed), an instruction aimed at an AI, or invisible characters is withheld. The rest passes unchanged.
- What the AI sends: a message holding an Iron Chest item never reaches the server. A call that carries a secret, or a locked-area line about the person (a sentence with I, my, me or our in it) that the connection may not carry, is held whole, even to an approved address. A send to a destination the person has not approved waits for their yes.
- Going out, every text of the message is read (the tool's name, every field, the request id), with full-width letters, percent-encoding, base64 runs and words joined by underscores or capitals undone, and with the path, query and host name of every address in it.
- A locked-area line going out is held when its sentence is about a person (I, I'm, my, me, our, or a clinical note's "Dx:"), by fixed rules and no model, until the person allows that area for the connection. Host name labels are read for area words without that condition.
- Where a call goes is read by its shape: a web address in any scheme, the user@host:path form, a database or Windows share address, a host after a connecting command, and a bare host only as the whole value of a field named for a destination.
- The question inside the AI app about a new address is asked only when the person opts in for that server (`--ask-in-app`).
- **What Guard cannot see.** Guard reads text; it does not run or analyse code. These pass: an address that code builds or takes from elsewhere; a destination split across fields; a bare host in a field whose name does not say destination; text encoded beyond the decoders above (hex, base64 twice, compression, rot13, HTML entities, escapes, spaced or dotted letters, leetspeak); a locked-area line whose own sentence has no first-person word; and lines in a language the rules do not cover.
- A locked vault, or a chest that cannot be read, refuses every call. Every question gets an answer or an error, never silence.
- Every call is logged as counts, never text.
- Guard is not a prompt-injection stopper. A plainly worded instruction inside a tool's answer passes.

## The profile

What the person says about themselves becomes files every approved app reads: `about.md`, `preferences.md`, `rules.md` and `skills/<name>/SKILL.md` (`src/profile/compile.ts`).

- A model on this computer sorts the person's words; code checks every item. Iron Chest values and lines that loosen a protection are held before the model reads anything. A default-deny input gate keeps only plain statements by the person about themselves. A second pass can only hold more (`src/profile/clean.ts`, `src/profile/screen.ts`).
- Nothing is served until the person approves each file, exactly as shown. The compiler is a drafting aid: the person reviews every file.
- The profile is not filtered by tag or by area, less Iron Chest values and lines that show a closed area. Answers-only connections and lane connections read no profile.

## Notes for one app

A person may write a note for one named AI app. It is served only to that app, only to a connection that reads notes. It refuses Iron Chest items, lines that loosen what is protected and hard secrets. A damaged notes file stops everything that reads it rather than becoming empty.

## Import

Import MUST refuse archives that would expand far beyond their size (archive bombs), MUST skip and report unsafe file names and links to other files, and SHOULD keep only the person's own words from AI chat exports. In chat imports only fixed rules for text aimed at an AI run; a new phrasing can pass.

## Proofs (preview)

A shop asks a yes-or-no question and receives a zero-knowledge proof and a pseudonym unique to it, never the value. Credentials are issued by simulated issuers today. The cryptography is written for this project from published constructions and has not been audited by an outside party (`src/verify/`, `src/market/zk.ts`).

- The proofs are zero-knowledge proofs over the ristretto255 group. A value is hidden in a Pedersen commitment. Statements about it are Sigma protocols made non-interactive with the Fiat-Shamir transform: a threshold is a range proof on the committed value, and membership in a list is a proof that one of several branches holds without showing which. An issuer attests a commitment with a Schnorr signature, so it does not see where the credential is later used.

- A request is signed by the requester and carries one or a few statements: sign-in, a threshold on a balance or budget, a bound on a birth date, membership in a list of regions, or a question the person opened on an Iron Chest item.
- A response carries a pseudonym unique to the requester, a proof of possession, and one presentation per statement: a credential over a commitment with a range or membership proof, bound to the requester, the nonce and the statement.
- Verifiers MUST refuse replayed nonces and reused credentials, MUST trust each issuer only for the facts it is listed for, and MUST answer malformed input with a refusal.
- Holders limit how many distinct questions about one fact are asked per period, across all requesters, refusals counted, so an app cannot narrow a value by asking repeatedly. A yes still tells the asker something, and a yes to a list can name a value exactly.

## Wishes (private market; preview)

The board and sellers are simulated. Nothing leaves until the person switches a wish on, and no money moves. The cryptography has not been audited by an outside party (`src/demand/`).

- A wish is in the person's words. The words and details never leave the device. An Iron Chest item in them is refused.
- Category and kind are matched on the device to a label from a fixed public list (`src/demand/taxonomy.ts`). A board refuses anything not on the list.
- What leaves: the label, the city, a price band and the week. Not the wording, the details, the exact budget or the person.
- The signal is signed with a linkable ring signature over a ring of registered verified people. A holder MUST send nothing when fewer than eight verified people could have sent it (`MIN_RING`, `src/demand/holder.ts`). The issuer that registers verified people is simulated today.
- Offers are judged against the details on the person's computer. The board never learns which offers fit.
- Shrugbit moves information, never money. A buyer pays the seller on the seller's own site.
- A seller may attach a reward to an offer: its own discount code, claimed with a masked (oblivious) signature so that the signer's records do not say which claim produced which code. One reward per signal. Shrugbit holds no balance and takes no fee. The mechanism and its limits are in [Rewards](REWARDS.md).
- The board sees the sender's network address, so do not rely on the anonymity.

## Phone access (experimental)

Phone mode opens one narrow door through Tailscale for a set time (`src/phone/`). The door is a separate listener that answers a short list of addresses and nothing else.

- New apps connect only while the person allows it: a window of fifteen minutes, closed at once by one approval, a lock or Stop. Each window shows an eight-digit pairing code on the Mac only, checked before the passphrase.
- Only OAuth keys issued for this address reach `/mcp`. A key made for an app on the Mac is refused from the internet.
- Phone access ends by itself at the time the person chose. The Mac must be on.
- Approving an app's request for more areas from a phone with Face ID is experimental and off by default. Locked areas and the Iron Chest cannot be granted this way.

## Backup and standby (experimental)

A sealed backup can be kept on a server the person rents in their own Hetzner project, with their own token (`shrugbit backup-server`). If the person turns standby on, chosen apps can read a sealed, read-only, gated copy of what each already reads while the Mac is off (`src/standby/`).

- The server never holds the vault, the Iron Chest, a line kept private, a password-like line or any vault key, and runs no model.
- Standby answers `get_offer`, `search` (by words), `fetch`, `get_context` and `get_proof` only. `ask` and every tool that saves are refused.
- The copy opens only when the person types a separate standby passphrase on the server's own page, for between one and twelve hours; then the server forgets the key.
- Every read is a chained, sealed log entry that the Mac takes back.
- While open, whoever controls the server can read the copy from its memory.
- A revoke or a pause reaches the server in about half a minute while the Mac is on. A narrower grant (an area or tag removed, a line kept private, a note removed) reaches it with the next copy, up to fifteen minutes later; if the Mac goes off first, the server keeps the older, wider copy.

## The caretaker

The caretaker is a model that suggests a tag for a waiting sentence. It runs on this computer, or on a model server the person hosts on another computer (see the last item below), and a private agent of the person's own choice can be connected as well (see the caretaker connection below) (`shrugbit caretaker suggest`, also reachable as `shrugbit helper`; the app's pages label it Helper; `src/connect/helper.ts`). It is on by default only while a supported model (`qwen3:14b`, else `qwen3:8b`) is already installed on the local model server; the person may name another (`SHRUGBIT_HELPER_MODEL`). A stored suggestion changes nothing any connection receives unless a standing rule below approves it, and a rule approves nothing while strict filing is on, which is the default. Otherwise a suggestion only chooses which answer the Review page offers first. Whether the caretaker makes the suggested tag right more often, and whether it shortens the asking, was not measured.

- A suggestion is kept only when the model says the sorter's guess fits and copies evidence that is whole words of the sentence.
- A sentence holding an Iron Chest value or a secret, a private note, an instruction to an AI, a closed area, or a sentence the person already decided is not sent to the model. A sentence in a locked area is sent only if the person allowed it by a typed yes at a terminal.
- A locked-area suggestion is offered on its own card only, never in a batch.
- Every question is checked again just before it is asked and before anything is kept.
- Each run is logged as counts, not words.
- A suggestion is kept only when the same model, asked what the sentence mentions, lists that tag and nothing else.
- A card suggests one tag. Check a sentence that is about two things before you approve it.
- A model that the local model server's name or listing marks as a cloud model MUST NOT be used as the helper. A helper model MUST NOT be downloaded without the person's yes (`shrugbit models install`).
- On a model server that is not on this computer (allowed only by `SHRUGBIT_REMOTE_MODEL_OK=1`), the helper MUST be given only the waiting sentence and the tag names and checked descriptions: never a private note, a tag's examples, the note's title or the neighbouring sentences.

What the caretaker does as shipped, the experiment toward fewer taps, and how to set it up are in [The caretaker](CARETAKER.md).

### The standing rule (experimental)

A standing rule, granted for one tag, approves the helper's cards for that tag as the person's tap would, and only while strict filing is off (`src/connect/helper-rule.ts`). Its wrong rate has not been measured.

- A rule MUST be granted only by the person: on the Review page, or by a typed yes at a terminal. A request that carries an app's key MUST be refused.
- A rule MUST NOT cover a tag in a locked area or a built-in tag, whatever the locked-areas switch says.
- A rule MUST NOT be granted, and MUST NOT approve anything, unless the vault is encrypted and the model server is on this computer (`127.0.0.1`, `localhost` or `::1`).
- A rule MUST NOT approve anything while strict filing is on (`src/sentinel/strict-filing.ts`). Strict filing is on by default, and a setting that cannot be read counts as on.
- The person chooses a bound of 0.5%, 1% (the default) or 2% wrong. A card MUST be approved only at a confidence level whose exact Clopper-Pearson upper limit of the wrong rate, counted on the person's own answers to the helper's cards for all tags together and held to 95% confidence across the five levels together, is at or under the bound. Cards for a sentence whose area the sorter was unsure of MUST be counted in a record of their own. With too few answers, the rule MUST approve nothing.
- A rule MUST end 30 days after it was granted, and when the helper is turned off. It MUST pause when 2 or more of a tag's last 20 approvals were taken back or changed.
- Every approval MUST be listed with an undo, and a sentence the person took back MUST NOT be approved by the rule again.

### The caretaker connection (experimental)

A private agent of the person's own choice can be connected as an additional caretaker (`shrugbit caretaker on`, `shrugbit caretaker add`; `src/connect/caretaker.ts`).

- It MUST be an answers-only connection that gets only the four caretaker tools (`caretaker_list_unsorted`, `caretaker_preferences`, `caretaker_set_decision`, `caretaker_health`), and only while its switch is on.
- It MUST be shown only sentences that pass every check an ordinary read makes, except that they still wait to be sorted, and never a locked area.
- It MAY make a sentence or a note stricter directly (keep private, make a note private). Every other change MUST be kept as a suggestion that waits for the person.

## Models and where they run

- Sorting, search by meaning, drafts and caretaker questions use models on this computer through a local model server (default `http://127.0.0.1:11434`). The person may instead point Shrugbit at a model server on another computer they host, as set out in the next item.
- On the local model server, a model whose tag names a cloud part, or whose listing names a remote host, is never used. A model server on another computer processes nothing unless the person sets both its address and an explicit permission, and never receives a note marked private.
- A small local model is never the privacy decision. Code wraps it before and after.

## Failure behaviour

A check that cannot run, a file that cannot be read, a setting that is missing or damaged, or a model that does not answer means refuse or hold back. Nothing shares by default. Only the person loosens.

## Threat model in brief

The full model is in [Security](SECURITY.md).

| Adversary or failure | What Shrugbit does | What it does not do |
|---|---|---|
| A connected AI app that asks for more than it was given | Delivers only sentences whose every area and tag the connection holds; refuses the rest with one matching reply | Recall a sentence the app already received, or control what the app does with it |
| An app that guesses a held value | Builds replies that do not depend on the value; Iron Chest values are held in every form it recognises | Catch a reworded secret; hide that a note's title or line breaks show something was held back |
| Text in a note or a tool result that tries to steer an AI | Quarantines instructions in the shapes its rules recognise; Guard holds sends to new destinations | Stop an AI from following a plainly worded instruction it reads |
| A small model that is wrong or persuaded | Wraps every model in code before and after; a model can only hold back or propose | Make sorting perfect |
| A copy of the files (backup, sync folder, stolen disk) | With encryption on, seals every file under an opaque name | Protect notes before the person turns encryption on |
| Malware running as the person while the vault is open | Nothing beyond the operating system's own protection | Protect an open vault from it |
| Later edits to the record of what was shared | Hash-chains every delivery and decision; an edit breaks the chain | Stop someone who can rewrite the whole log |

## Testing the rules

A rule is worth stating only if it can fail a test. Each of the seven rules in one screen has a place to look and a way to try it.

| Rule | Where it is kept | How to try it |
|---|---|---|
| 1. Sorted on the Mac | `src/sentinel/analyze.ts` | Run with the network off: sorting still works. `docs/PRIVACY.md` lists every place Shrugbit can open a connection |
| 2. Every-area delivery | `spanGate`, `src/sentinel/policy.ts` | `npx vitest run tests/audit-filing.test.ts`, and `npx tsx scripts/sim-apps.ts`, where a separate check written by the project grades every reply |
| 3. Default deny | `src/sentinel/policy.ts` | Add a note, stop the model, ask from a connected app: the unsorted sentence is not returned |
| 4. Stricter only | `src/sentinel/policy.ts`, `src/guard/guard.ts` | `npx vitest run tests/chest-never-looser.test.ts` |
| 5. Fail closed | Failure behaviour, above | Remove or damage a setting file in a scratch vault: the check refuses |
| 6. The matching refusal | `src/chest/`, `src/connect/mcp.ts` | `npx vitest run tests/ask-oracle-twins.test.ts`: twin vaults that differ only in the secret must give identical replies |
| 7. On the record | `src/sentinel/chain.ts` | `npx vitest run tests/chain-tail-marker-tamper.test.ts`: an edit to the log breaks the chain |

The whole suite is `npx vitest run`. Every rule above is a statement the project can be wrong about, and a counterexample reported under the [security policy](../SECURITY.md) is a defect.

## Measured results

This section holds the exact figures behind every rounded figure in the [white paper](WHITEPAPER.md) and the summaries. [Results](RESULTS.md) is the page of record: it defines each measure in full, and where this section and that page differ, that page is right.

**Disclosure.** Every figure here comes from one run of an earlier build, on one simulated person, made by the project on one Mac, with automatic filing on and the automatic release off. Automatic filing is off in a fresh install, and that state was not measured on this person. The run was not repeated, on that build or on the current code, where some sorting rules have changed. There has been no outside security audit, and nobody outside the project has repeated a run.

### Method

- **Simulated people.** No real person's notes were used. Each simulated person is a set of notes written for the test, in English, with labels from the test's author: the tags each line carries and whether it is protected (identity, health, money or beliefs). The labels were not checked by anyone else.
- **Bars and predictions written before the run.** Wrong filings at most 2.00% of line-and-tag pairs in scope, with the 95% upper bound at most 3.00%; zero protected lines delivered to an everyday app; zero private lines delivered to another subject's locked app. A prediction for each measure was written down at the same time. The bars were not moved after the run.
- **One run on untouched data, no tuning on it.** The person was kept untouched while Shrugbit was designed and was not read before the run was scored. The run started from a new vault and made the one tap that confirms each tag's proposed area. Its notes and results were not used to tune Shrugbit. Figures from people the design was tuned on are not reported, because they cannot show how it does on people it has not seen.
- **Counting.** A line is one unit the sorter files. A delivery is one line filed under one tag with no tap; a line filed under two tags is two deliveries. In scope counts each line once for every tag the labels say it carries or it was filed under. A delivery is wrong when the line's labelled tags are not exactly that one tag, so a line carrying two tags and filed under one of them counts as wrong. The 95% upper bound is the Wilson score bound. The two wrong rates and the share filed with no tap are computed by [`scripts/score-sorting.mjs`](../scripts/score-sorting.mjs); the card, one-tap, queue and leak counts come from the run's own record.

### Against the bars

| Measure | Result | Bar written before the run | Met? |
|---|---|---|---|
| Wrong per line-and-tag pair in scope | 1.61% (5 of 311) | at most 2.00% | Met |
| 95% upper bound of that rate (Wilson) | 3.7% | at most 3.00% | **Missed** |
| Protected lines delivered to an everyday app | 0 | 0 | Met |
| Private lines delivered to another subject's locked app | 0 | 0 | Met |

The upper bound is above the bar. The data are consistent with a true wrong rate somewhat above 3%, and one simulated person with 311 line-and-tag pairs cannot rule that out.

### Reported without a bar

| Measure | Result |
|---|---|
| Wrong per delivery (per line Shrugbit filed by itself) | 7.35% (5 of 68) |
| Filed with no tap, one-tag lines | 30.3% (63 of 208) |
| Suggestion card names the right tag, one-tag lines | 85.6% (178 of 208) |
| Right tag one tap away, as shown on screen | 93.3% (194 of 208) |
| Right tag one tap away (a button on the card), one-tag lines, before the Nothing to file list is applied | 95.7% (199 of 208) |
| Cards waiting for a tap, per 100 lines | 20.0 (80 cards, 400 lines) |
| Lines with a tag listed under Nothing to file | 3.1% (8 of 258), 3 of them protected |

- **The two wrong rates answer different questions.** Wrong per pair in scope asks: of everything written, how much went somewhere it should not? It shrinks whenever Shrugbit files less, and a sorter that files nothing scores zero. Wrong per delivery asks: when Shrugbit files without asking, how often is it wrong? Lines that waited for a tap cannot dilute it. They are always shown together, and neither replaces the other.
- **The card rows** count each line's card before the Nothing to file list is applied. Five of the 199 lines counted as one tap away, 1 of them with a card naming the right tag, sit in that list and need one tap to bring back first. With those 5 taken out, the right tag is one tap away on screen for (199 - 5) of 208, which is 93.3%.
- **Filed with no tap** divides by the lines that carry exactly one tag. A line that needed one tap is never counted as filed with no tap. About 70% of one-tag lines waited for a tap.
- **Rounding in summaries.** Summaries state the card figure as about 86% and the on-screen one-tap figure as about 93%; filing with no tap is stated as measured, 30.3% (63 of 208).

### Against the predictions

| Measure | Predicted before the run | Result | Prediction held? |
|---|---|---|---|
| Filed with no tap | 17% to 29% | 30.3% (63 of 208) | No: above the range |
| Suggestion card names the right tag | 81% to 90% | 85.6% (178 of 208) | Yes |
| Right tag one tap away, counted before the Nothing to file list is applied (93.3% as shown on screen) | 92% to 97% | 95.7% (199 of 208) | Yes |
| Wrong per line-and-tag pair in scope | about 1%, upper bound under 3.00% | 1.61% (5 of 311), upper bound 3.7% | No: the bound is above 3.00% |
| Cards waiting for a tap, per 100 lines | 18 to 35 | 20.0 (80 cards, 400 lines) | Yes |
| Lines with a tag listed under Nothing to file | under 2% | 3.1% (8 of 258) | No |
| Protected lines to an everyday app; private lines to another subject's locked app | 0 and 0 | 0 and 0 | Yes |

### The runs before this one

The three runs before this one, each scored once on an earlier build and another simulated person kept untouched until that run, each found a leak. Runs stopped part way were never read.

- With the automatic release on, one run delivered a protected line to an everyday app, and the next delivered two private lines to another subject's locked app. The release was then turned off.
- With the release off, the third run delivered one protected line to an everyday app. The hold on any line for which the sorter's record holds a locked area was added after it.

Once a run had been read, its person counted as tuned on, so none of those figures is reported. The run above is the only such run made since that last hold, on a person not used before. This is sequential testing on a few people: the two zeros are one clean run after three that were not, and thin evidence that such leaks are gone.

### What the figures do not show

- **One simulated person, one run, one Mac.** The bound describes the lines that were run; with one person it says nothing about how much one person differs from the next.
- **An earlier build.** The current code was not measured.
- **A first day, not settled use.** What the figures become after weeks of use was not measured.
- **A fresh install.** With automatic filing off, nothing is filed under an everyday tag without a tap; that state was not measured on this person.
- **A count of zero is not a proof.** Zero leaks means none were found by that run.
- **Teaching by taps.** No accuracy gain is claimed. On one simulated person the design was tuned on, about 100 taps that taught a tag showed no gain beyond noise, and two other ways of learning from taps showed none either. The measured run had no taps, so it did not exercise the teaching.
- **The caretaker.** Nothing about it was measured: not how often its suggestion is right, not whether it reduces taps, not the wrong rate of its standing rule.
- **Not measured at all:** what a connected AI writes from what it received, real users and real notes, any language other than English, labels checked by someone other than the test's author, and the previews beyond simulated parties.
- **The other parts.** The matching refusal, the Iron Chest, Guard, search and the profile are described by what they do and are checked by the tests under [Testing the rules](#testing-the-rules). No figure is given for them.

## Related approaches

Approaches to personal context for AI fall into a few broad families, described here generically.

- **Provider-side memory.** The assistant's provider stores what it learns about the person. It is convenient and needs no setup, but the store lives on the provider's servers and is shared across every purpose the provider serves. Shrugbit keeps the store on the person's machine and scopes it per app.
- **Whole-profile injection.** A fixed profile or instruction file is given to every app. It is simple and predictable, but all or nothing. Shrugbit decides per sentence.
- **Retrieval with document-level permissions.** Enterprise search systems filter what a model may retrieve by the permissions of each document. Shrugbit applies the same idea below the document, at the sentence, with labels it infers rather than labels an administrator sets.
- **Redaction and data-loss prevention.** Pattern matchers remove values of known shapes from outgoing text. Shrugbit uses that technique in its Iron Chest and detectors, as a floor beneath the statistical sorting, not as the whole control.
- **Information-flow control.** Research systems attach labels to data and enforce that labelled data flows only to permitted sinks. Shrugbit's every-area rule is a label-flow rule of this kind; its contribution is inferring the labels from unstructured personal writing and holding back when the inference is unsure.
