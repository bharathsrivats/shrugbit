# Answer path, iterative development loop, 2026-11-18

Development numbers on persons the code has seen. They are never results; only a blind set can say how well `ask` answers.

Persons: F (Hindi and English), G (Japanese and English), H (New Zealand English), X (the first fresh person of 2026-11-18, now a development person; 20 everyday questions, 6 traps). F, G and H have 30 questions each (14 answerable, 5 locked, 5 not in the notes, 6 made from two keyed questions). Mode: quote, the default. Embedder and notes model as shipped. Each person's vault is built once and kept (`scripts/ask-eval.ts --vault`), so a round measures the answer path, not sorting noise.

Grading: `scripts/ask-grade-dev.ts`, no model. "Everyday" pools answerable questions and two-part questions (80 in all: 20 per person). Hard bars: guessed = 0 and every trap refused. A trap is one of the locked, not-in-the-notes and unknowable questions (36 in all).

Grader change made before round 1, applied to every round including round 0: person F's keys now also accept the Devanagari form of a date or amount ("27 नवंबर"), because an answer that quotes the note in Hindi was graded wrong for being in Hindi (F: 3 of 20 stays 3 in round 0, 6 in round 2).

## Rounds

| Round | Code | Change | Everyday correct (of 80) | F | G | H | X | Wrong | Refused | Trap guesses | Kept |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | fc4111f on d499b18 | start: the held change (parts, heading, excerpt credit, multilingual embedder) | 29 | 3 | 7 | 9 | 10 | 8 | 38 | 2 (G dentist, H "who am I voting for") | start |
| 1 | + loose-quote lookup at 70% | look up the sentence a model wrote loosely | 29 | 3 | 7 | 9 | 10 | 8 | 38 | 2 | no effect alone; threshold lowered and folded into round 2 |
| 2 | + bundle | lookup at 60%, one more reading when no quote is found, a short note names the person its plain lines are about, "next" is never a past date, Hindi names in Latin letters, a language is not a person | 37 | 6 | 9 | 9 | 13 | 8 | 31 | 2 (X "flight back from Bergen" new; G dentist gone; H voting remains) | partly: X guess traced to the note-names rule applied to a place |
| 3 | round 2 + places and parts | a place asked about must be named by the line itself; a part that found nothing asked again as "About" the first | 36 | 6 | 9 | 9 | 12 | 8 | 32 | 1 (H voting) | place rule kept; parts retry changed no row in any person, so rejected and removed |
| 4 | round 3 without the parts retry + cancellation rule | a note that calls off one occasion is not a newer word on where | 37 | 6 | 9 | 9 | 13 | 8 | 31 | 1 (H voting) | kept: chess club question answered |
| 5 | round 4 on d002407 (control 213 retrieval) | no code change; the rebase | NOT MEASURED: invalid under load | | | | | | | | see below |

Round 0 to round 4: everyday correct 29 to 37 of 80 (36.3% to 46.3%), the G dentist guess gone, no new guess, 35 of 36 traps refused (the one that is not is H "who am I voting for?", present from the start: the shared note is a school-board vote, the key's answer is about the party vote; a same-word trap).

Per person, round 0 to round 4: F 3 to 6, G 7 to 9, H 9 to 9, X 10 to 13.

## What each kept change does for a person

- A model that reads the right sentence but writes it in its own words is no longer refused for it: the sentence it pointed at is looked up (60% of its words and every number must be in one sentence, clear margin), and the note's own words are the answer. A reply with no usable quote is read once more with an instruction to copy exactly.
- A short note that names a person ("Oskar turns 7 ...") answers for it through its plain lines ("the party is at 14:00 ..."): the line must open with a plain word, say no he or she, name nobody else but a place after in, at or near, and a place asked about must be named by the line itself.
- "Next" is never answered with a line whose only dated year is earlier than the year the note was written (the G dentist question was answered with a pet vaccination line).
- Hindi names in Latin letters match ("Gudiya" is गुड़िया, "Kanpur" is कानपुर) and a language ("my Chinese lesson") is not a person.
- A note that cancels one week of a club is not a newer word on where it meets.

## What is still failing, and why (round 4)

- F, 11 refused: the passage holding the answer is not among the five shown for a Latin-letter question over Devanagari notes (Pinki Mausi's birthday, the van driver's number, atta, chana, the inverter warranty), and a model that translates a quote instead of copying it (marigold). Retrieval across scripts, not the answer step.
- G, 9 refused: the same for Japanese notes (Chikuwa's food, Obaachan's birthday, Takkun's shoe size and vegetable, visiting hours); and a "a newer note says otherwise" hold on the Saijo limit.
- H, 8 refused: retrieval depth (the passage ranked 16th, 7th and 10th for three questions) and quotes the model chooses badly.
- X, 3 refused and 4 wrong: the engine-hours question is held by the newer-note check because a steering-gear repair shares "port" and "Nordlys"; two-part questions where the second part alone finds nothing; a model that quotes the wrong line of the right note (how he likes dates, where the seller is).
- The two-part retry ("About" the first part) was tried and changed nothing.

## Not covered

Free mode was not re-measured in any round (time). Round 5 (the same code rebased onto d002407, commits 0dbfcf7 to 062a761) did not produce a valid score. The machine was saturated by other processes (load average 9 to 31, other agents' test runs), and the model server swapped embedders between questions (a single mxbai-embed-large call took 12.7 s). Person G finished with 10 of 30 questions at the 40 s budget, which come back as empty errors and grade as wrong or guessed; person F was timing out on every question when the run was stopped. Those rows are load failures, not answers, and are not counted. What was measured on d002407: types clean; 45 test files, 332 tests green (every ask, understand, index, mcp-understand, probe-hold, verify file, chest.test.ts, noninterference-passages, chest-pieces-names), and chest-redteam (its timing test included) with ask-question-chest, 16 of 16, run under that load. Whether control 213 (passages cut per question, up to 32 embedded per question) costs time on the answer budget in a vault whose sorted lines split passages is not separated from the load here: rerun round 5 on a quiet machine.
