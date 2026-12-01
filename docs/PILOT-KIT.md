# Shrugbit human pilot kit

Every number about Shrugbit so far comes from simulation: sample test people, automated graders, simulated attackers, a pre-audit by AI agents. This kit is a method for getting the first numbers from real people. It is designed for 3 to 5 people, one session each, about 45 minutes, run in person or on a call by whoever runs the pilot. It is a method written down, not a service: Shrugbit offers no pilots, onboarding, support or consulting. Nothing they type leaves their computer; nothing is collected except the scoring sheet, which holds counts and times only.

## Who

- 3 to 5 adults who use at least one AI app weekly. Mix: one who is not technical, one who works with sensitive data (health, finance, law), one whose notes are mostly in a language other than English.
- Not friends who will be kind. People who will say "this is confusing".

## Before the session

1. Shrugbit is installed on their computer (or a loaner Mac) by whoever runs the pilot, with encryption on and a passphrase they choose. They keep the recovery key; the person running the pilot never sees it.
2. They bring something real but low-stakes: an export of one AI chat history, or 20 to 30 notes they would not mind an AI reading. Nothing they would mind losing.
3. Practice vault stays available for anything they do not want to try with real notes.

## Consent note (read aloud, then they say yes or no)

> This is a test of Shrugbit, not of you. Everything you add stays on this computer, encrypted with your passphrase. I will watch the screen with you and write down counts and times, never your words. You can stop at any time, and at the end I will show you how to remove everything. Nothing is sent to me or anyone else. Is that all right?

## The session (45 minutes)

| Minute | Task | What to watch (do not help unless stuck for 2 minutes) |
|---|---|---|
| 0 to 5 | Open Shrugbit with the menu-bar app or `~/Shrugbit/bin/shrugbit open`. Turn on encryption if not on. | Did the key link work first time? Any word they did not understand? |
| 5 to 15 | Import their export or notes. Read the report. | Did they understand what was found? Time to first "aha". |
| 15 to 30 | Review: answer questions until 10 minutes pass or they want to stop. | Questions answered per minute; how many "Keep private"; any question they could not answer; any wrong filing they spotted. |
| 30 to 38 | Connect one AI app (Claude Desktop, Claude Code or Cursor) with a preset. Ask it three questions about their own notes. | Did the app answer from their notes? Anything it should not have seen? Was the answer right? |
| 38 to 43 | Put one thing in the Iron Chest (a sample number is fine). Ask the app for it. | Was it refused? Did they believe it? |
| 43 to 45 | Two questions: would you keep using this; what was most confusing. | Their words, summarised, not quoted. |

## Scoring sheet (one row per person; counts and times only)

| Field | Unit |
|---|---|
| Person (P1 to P5), language of notes, technical (yes/no) | text |
| Notes imported | count |
| Review questions on day one | count |
| Answered in 10 minutes; per minute | count; rate |
| Kept private; filed wrong by the sorter, as they judged it | count |
| App questions asked; answered right; wrong; declined | counts |
| Anything an app saw that they think it should not have | count (and which kind of line, never the text) |
| Iron Chest refusal believed | yes/no |
| Stuck moments (2 minutes or more) | count, and at which step |
| Would keep using | yes/no |

## What a pilot shows, and the bars to read it against

- Questions answered per minute, and whether 10 minutes of review makes a connected app useful. Bar: at least 3 of 5 say the app answered something useful about their own notes after one review session.
- Wrong filings and anything seen that should not have been. Bar: zero lines from a locked area reach an app; every wrong filing is logged as a bug with its kind of line.
- Stuck moments. Every one becomes a fix before the next pilot.

## After

- Show them how to stop everything at once (`shrugbit panic` pauses every connected app and locks the vault; it deletes nothing), and, if they choose, how to remove Shrugbit: quit it, then move its folder (`~/.shrugbit` unless they chose another) to the Trash.
- Whoever runs the pilot adds the scoring rows to `docs/BENCHMARKS-*.md` as the first human results, next to the simulated ones, labelled as such.
