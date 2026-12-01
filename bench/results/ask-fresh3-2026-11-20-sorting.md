# Third fresh person, 2026-11-20: how many of the person's lines waited for a yes or no before the questions

This is an extract of the run record `askeval/fresh3-2026-11-20/run1-first.json`, which is kept outside this repository (SHA-256 1d6d43a4ca4ffa5a10cdc2100e2315f0da1f4ca51ae1e107b7e75b4d0d9f4106). The fields below are copied from it as written. The claim that fixed the run beforehand is `bench/sets/README-ask-fresh3-2026-11-20.md`; it says the run "builds the vault with the real local sorter and files the everyday lines as a person would after review".

```
sorted:   {"shareable": 52, "pending": 44, "quarantined": 0, "dropped": 0, "secret": 3}
reviewed: {"shareable": 95, "pending": 1, "quarantined": 0, "dropped": 0, "secret": 3}
```

Read plainly: after the local sorter, 52 of the person's 99 lines could be shared, 44 waited for a yes or no, and 3 were Iron Chest secrets (52 + 44 + 3 = 99). The test then filed the everyday lines as a person would after review, leaving 95 shareable, 1 still waiting and the same 3 secrets (95 + 1 + 3 = 99). The questions were asked after that filing. One person, one run.
