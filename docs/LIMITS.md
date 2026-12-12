# Limits

Read this before you rely on Shrugbit. It lowers the risk of telling an AI app more than you meant to. It does not remove that risk.

## The three that matter most

- **Alpha, for the Mac, no outside security audit.** Every test so far was run by the project, including a separate review round by a reviewer who did not build it. Test people are simulated. Nobody outside the project has audited the code, the cryptography or the results.
- **The rule is exact; the sorting under it is statistical.** An app receives a sentence only if its connection holds every area and tag the sentence carries. That rule is code. Which area and tag a sentence carries is a judgement made by detectors and models, and a judgement can be wrong. A misfiled sentence goes where its wrong label allows. A reworded secret is a different sentence and can pass.
- **What you open goes to the app you opened it to.** Shrugbit decides what leaves your Mac. Once a sentence reaches an app, that app and the model behind it, wherever it runs, have it. Shrugbit cannot call it back. Recorded terms (no training, no resale) bind an app by agreement, not by code.

## Sorting and asking

- **It asks.** A sentence Shrugbit is unsure of waits for your tap, and a waiting sentence reaches no app that reads by area. With strict filing on, which is the default, nothing is filed under an everyday tag in a fresh install until you tap it. A sentence only the local model placed in an everyday area also waits, so an app you gave areas to does not read it until you file it.
- **A line that carries on from a private one can still be shared.** A sentence that leans on a locked sentence before it takes that sentence's locked areas in the common shapes. A line placed before the private one, more than three paragraphs after it, after a code block or a horizontal rule, in a table row, or worded like a topic of its own can be filed as everyday and reach an app that may not read that area. Write lines like that into the private sentence itself, or tag them yourself with a tag in a private area, such as Medical or Money. Your own tag decides a line's area: an everyday tag such as Family and friends shares the line with apps that read that tag, even a line Shrugbit had locked.
- **An ordinary line can be read as private.** The small local model can take a plain work sentence for a private subject, such as health, money or beliefs. We have seen this on a sentence about a billing project at work. The line stays closed to everyday apps. When a connected app that reads by area, and may read the sorter's next guess, looks for the line, and that next guess is an everyday area, the line comes to the Review page as a card of its own, with Keep private first, and stays closed until you answer it. There is no card when the next guess is another private area, when the app is limited by tags, when the line took its lock from a sentence before it, when a check named a protected subject in it, or when its note was placed by you, named private by its title, or holds a secret or a detector's lock anywhere.
- **Nothing to file can be wrong.** With automatic filing on, a waiting line in which Shrugbit finds none of your tags is listed under Nothing to file on the Review page; no app reads it, and one tap brings it back. A line that should carry a tag can be listed there.
- **It files only a part by itself.** In the measured run about 70% of one-tag lines waited for a tap. The share filed with no tap, and how often the one-tap suggestion is right, are in [Results](RESULTS.md); both were measured with automatic filing on. Automatic filing is a switch on the Review page, off in a fresh install, and it needs four models on your Mac and Ollama 0.40.21 or later.
- **The caretaker only suggests.** With strict filing on, which is the default, its suggestion fills the card and filing the line still takes your tap. It does not reduce taps today. Fewer taps is its experiment, with a much larger model that you host yourself, and nothing about it was measured: see [The caretaker](CARETAKER.md).
- **One bar was missed.** The wrong rate, 1.61% (5 of 311), met its bar of 2.00%, but its 95% upper bound, 3.7%, is above our bar of 3.00%. One simulated person is too few to show the true rate is under 3%.
- **The two zeros were seen once.** The three runs before the measured one, each on an earlier build and another simulated person the design had not been tuned on, each found a leak: with the automatic release on, a protected line reached an everyday app in one run and two private lines reached another subject's locked app in another; with it off, one protected line reached an everyday app in a third. Each was followed by a change. The run in [Results](RESULTS.md) is the only such run made since the hold on locked-area lines was added, so the zeros in it are thin evidence.
- **The figures are from an earlier build.** Some sorting rules have changed in the current code, and the run was not repeated on it.
- **The figures describe a first day.** The sorting run starts from a new vault. Settled use was not measured.
- **A new tag waits for its area.** When Shrugbit proposed a tag's area rather than you choosing it, the tag files nothing by itself until you confirm or change the area with one tap. Changing the area of a tag you already filed lines under keeps those lines private until you file each again.
- **The automatic release is off.** An optional setting lets a held line pass some extra holds and file with no tap. In earlier runs on people the design was not tuned on it let protected lines reach an everyday app and private lines reach another subject's locked app. It is off, labelled experimental, recorded whenever it changes, and has no switch on any screen. Turning automatic filing on keeps it off. Do not turn it on for notes that matter.
- **It asks more with more tags.** The more tags an app holds, and the closer your tags are to each other, the more sentences need your answer.
- **A caretaker card suggests one tag.** Check a sentence that is about two things before you approve it.
- **The caretaker's standing rule approves without your tap, and only with strict filing off.** It acts only if you turn strict filing off yourself, and that step also lets Shrugbit file other everyday lines it is sure about without your tap. The rule is experimental, its wrong rate is unmeasured, and a wrong approval reaches the apps you gave that tag before you see it. It is bounded by your own answers, ends after 30 days, and pauses itself after 2 take-backs in a tag's last 20 approvals: see [The caretaker](CARETAKER.md).
- **A small local model assists; it is never the decision.** Language models can be persuaded by text in a sentence. Code checks before and after them, and a model's answer can only hold a sentence back or propose a filing that every other check still has to pass.
- **English first.** Sorting and checks were built and tested for English. Other languages get partial protection.

## Refusals and secrets

- **An app's notebook is given back as written,** also after the same value goes into the Iron Chest. Emptying the notebook removes it.
- **A reworded copy of a private line is a new line,** and is sorted afresh.
- **A refusal hides what, and sometimes not whether.** The reply to a refused guess does not depend on the secret. A note's title and, for some note shapes, its line breaks can still show an app that something in that note was held back.
- **The Iron Chest matches values, not meaning.** It recognises a value in many spellings and encodings. It does not recognise a description of the value. Short values are recognised in fewer forms. A value split with words between its parts is recognised only within one note: for numbers of eight digits or more, and, inside one line, for IDs of letters and digits of eight characters or more. A translation, an initialism, an irregular verb form and dropped leading zeros are not recognised; the [specification](SPEC.md#the-iron-chest) has the full list.
- **A short number can be guessed slowly.** A PIN has no shape that tells it from any other number. Through a tool behind Guard, a guess can be told right from wrong. Guard counts guesses and holds the app past a budget, which slows a guesser and does not stop one.
- **Guard stops sends, not instructions.** It reads text and does not run code, so an address built by code or text it cannot decode can pass, as can a private line with no first-person word or in a language its rules do not cover. It holds what it recognises leaving through your tools and withholds instructions in the shapes it recognises. It does not stop an AI from following a plainly worded instruction it reads.

## Your Mac

- **Turning automatic filing off needs a writable vault folder.** If the setting cannot be saved, the window you used treats it as off and keeps trying. Another Shrugbit process, such as an app's connection, can still read it as on until the save succeeds, and for about a second after the folder can be written again. If you close Shrugbit first, it stays on.
- **Encryption is a switch you turn on.** Until you do, your notes and logs are plain files readable by your Mac account.
- **Malware running as you, while the vault is open, can read what Shrugbit can read.** Encryption protects copies of the files, not an open vault.
- **Anyone or anything that can write the vault's files can change filing rules, tags and settings by hand.** Shrugbit then follows the edited file, and the Ledger holds no record of the edit.
- **The logs show tampering; they do not prevent it.** The access log shows edits and deletions. It does not stop someone who can rewrite the whole log on your Mac.
- **Only the Mac is supported.** There is no Windows, Android or iOS app. The phone is a remote for the Mac.

## Experimental parts

- **On-device answers are off by default.** The Ask page shows matching notes. Your connected AI app writes its own answers from the notes you shared.
- **Phone access needs the Mac on.** Approval with Face ID is experimental.
- **Backup and standby are experimental.** They are tested mainly against stand-ins, not across a range of real servers. While a standby copy is open, whoever controls the server can read it from memory.
- **Proofs, the private market, rewards and paid questions are previews.** Issuers, boards and sellers are simulated, no money moves, the cryptography has not had an outside review, and the board sees your network address. The proofs are zero-knowledge proofs and the market's signals carry ring signatures, both written for this project from published constructions. Do not rely on any of them.

## Terms

- **Provided as is.** No support, no warranty, no promised fixes. Commercial use needs a written licence (see [LICENSE](../LICENSE) and [NOTICE](../NOTICE)).

Short answers to the first questions are in [Hard questions](FAQ.md). What was measured, and what was not, is in [Results](RESULTS.md). The full list of what Shrugbit does not protect is in [Security](SECURITY.md).
