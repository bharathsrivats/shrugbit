# Caretaker proxy measurement, written before any run (1 December 2026, evening UTC)

Question: if the owner's own model acted as the caretaker and proposed tags for the sentences that WAIT today, how many taps would the person
need, how many would be filed right, and how often would a proposal be wrong?

Data: tags-v9a (mostly English), a SPENT set: its labels have been read before, so this is development data, never a blind claim.
Sentences: exactly those the shipped two-model Strict rule leaves waiting (stored scores, tmp/v9-snap/probe-shipped-v9a.json, shipped.tags == []).
Proxy caretaker: granite4:tiny-h (the model used in the caretaker run of 30 November) through Ollama on this Mac, temperature 0, JSON answer,
one sentence at a time, the ten tag names and descriptions and nothing else. Second arm, only if it finishes: qwen3-vl:4b-4k.
Baseline: the embedder's first guess, when it is one of the ten tags (what the app suggests today).

Counts fixed now:
- exact: proposed set equals the truth set. wrong: proposes at least one tag that is not true. missed: proposes nothing where a tag is true.
- taps: proposals are shown as cards of up to 8 lines with the same proposed tag set (the app's own batch rule); one tap per card, plus one tap
  per wrong line taken out. A line with no proposal stays quietly waiting (0 taps, reaches no app).
- "if rubber-stamped": wrong lines that would be filed to an app by a person who accepts every card without reading.
- Nothing here loosens the product; the caretaker's proposals are suggestions the person accepts. No threshold decides success; numbers are reported as found.
Tue Dec  1 23:11:20 UTC 2026

Deviation, written before any model was run: "waiting" is the stored flag shipped.held (437 sentences), which reproduces the published figure of
section 59. The first draft used shipped.tags == [] and gave 503, because it also counted sentences the sorter settled as "no tag". Only the
baseline (no model) had been scored on the wrong definition; it is rescored.

Added 2026-12-02 00:10 UTC, before qwen3:8b ran: (1) qwen3:8b, same script and prompt, thinking off. (2) An "agreement" arm, chosen AFTER
seeing the granite numbers (so exploratory for granite): propose only when the model's tags include the sorter's own first guess, and then propose that
guess. For qwen3:8b this arm is fixed now, before its run, with the same counts.

## Second experiment, written before the run (2026-12-02 00:20 UTC): qwen3:8b with context engineering
Same 437 waiting sentences of v9a (development data, spent). Model: qwen3:8b (5.2 GB), thinking off, temperature 0, JSON enum answer, at most two tags,
empty list when unsure. Context given, all of it things the product holds about the person: each tag's name, description and the starter examples the person
wrote for it; the note's title; the sentence before and after in the same note. NOT given: the set's labelling rules or pair conventions (labeller contract,
not product data), any truth label, any other sentence. Arms, counted exactly as before (cards of 8, one tap per card + one per wrong line):
 A. model alone.
 B. agreement: propose the sorter's first guess only when A's tags include it.
 C. model-first: A's proposal, but only where the sorter has no tag guess of its own, else B.
Reported for every arm: proposed, right, exact, wrong, missed, cards, taps, left waiting. No bar decides success.

## Third experiment, written before the runs (2026-12-02 00:39 UTC): more models, prompts and combinations
Models: qwen3:8b and qwen3:14b (9.3 GB, the largest that fits this 16 GB Mac with other work closed). Prompts: P1 = the first system prompt of the second
experiment; P2 = the first paragraphs of Shrugbit's own published caretaker prompt (docs/steward-prompt.md: the role, "work for me", "only ever stricter",
follow preferences) followed by the same tag list, examples and context, and the same answer shape. P2 additionally asks for "sure": true or false.
Arms per run (all counted as before; positional scoring): A model alone; B model's tags include the sorter's first guess -> offer that guess;
D the sorter's first guess is not required: offer the model's tag when it is among the sorter's two best user tags; F = B and "sure" true (P2 only).
Cross-run arm E: B must hold for BOTH qwen3:8b and qwen3:14b (P1). Everything is on spent set v9a (development data). No bar decides success.
Runs, in order: 14b-P1, 8b-P2, 14b-P2. A run that does not finish is reported as unfinished.
Change at 00:43 UTC, before any result of this experiment was read: the owner asked for speed. Run 14b-P2 is dropped and reported as not run; the other runs stay.
