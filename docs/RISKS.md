# What Shrugbit can and cannot protect you from

The recommended way to run Shrugbit is on your own computer. A rented server is a convenience, and it costs you real protection. This page is the same text the app shows at server setup and on its Risks page.

| | Your own Mac (recommended) | A rented server (convenience) |
|---|---|---|
| Where the key is while closed | Inside the Mac's security chip, or your head | In your head, or on your phone or laptop |
| Where the key is while open | In this Mac's memory | In that server's memory |
| What opening takes | Touch ID, or your passphrase | Face ID or Touch ID through a passkey, or your passphrase |
| What a fingerprint guards | Use of a key that cannot leave the chip | Only the sign-in door. Every later read happens with no finger |
| Who else can read it while open | Someone at your unlocked Mac, or a program that gains admin rights | Those, plus whoever controls the machine: the host, its staff, a court order served on them |
| Works when your computer is off | No | Yes. This is what you are paying for |

## Even on your own computer

### What an app has been given, it keeps

Once a sentence reaches an app or its company, Shrugbit cannot call it back or make them delete it.

**Shrugbit cannot stop this.** That is why sentences are held back by default and you see every one that left.

### Someone at your unlocked Mac

While the vault is open, a person at your unlocked Mac can read your notes in the browser.

**Shrugbit narrows this.** It closes when the Mac locks or sleeps. Changing how it opens takes your passphrase.

### A malicious program running as you

It cannot use the key in the chip without your finger. But while the vault is open it can read your notes with the same local key your browser uses, try guesses against your Iron Chest through Guard, or trick you into touching the sensor. If it gains admin rights, assume everything open is readable.

**Shrugbit narrows this.** Encrypted files, a chip-held key and closing when idle narrow it. Nothing on a compromised computer is fully safe.

### The browser key travels in the opening link

The menu-bar app and the open command start your browser with a link that carries the browser's long-lived key. For a moment the key is on the command line of the program that opens the link, where another program running as you can see it, and the link can stay in your browser's history. While the vault is open, anyone with the key can read your notes in a browser on the Mac it was made on.

**Shrugbit narrows this.** The key works only on the Mac it was made on, and a program running as you could already read the key's file. Clear the browser history if others use your account. The browser keeps the key as a cookie on a name of Shrugbit's own, a long random name ending in `.localhost`, so it is sent to Shrugbit alone and not to other programs that listen on the same Mac (until 2026-11-28 it went to all of them). That name is in your browser history too; a program that learns it could still ask your browser for the cookie by getting it to visit that name on another port.

### A stolen disk can be attacked by guessing your passphrase

The chip's key cannot be taken, but the passphrase copy of the key is on the disk, so a thief can guess at it for as long as they like, on their own computers. FileVault adds a wall in front.

**Shrugbit narrows this.** Each guess is made deliberately slow. Use four or more unrelated words.

### Someone can force your finger

A fingerprint can be taken from you more easily than a passphrase. In some places the law treats the two differently.

**Shrugbit cannot stop this.** Turn off Touch ID, or shut the Mac down, if that is your situation. A passphrase is your fallback.

### Losing the Mac, or changing your fingerprints

The chip's key is gone with the Mac, and it retires itself when fingerprints change. That is the point of it.

**You have a way back.** Your passphrase or recovery key opens the vault. Keep them, and keep an encrypted backup.

### Closing clears Shrugbit, not everything

When the vault closes, Shrugbit's own process ends. Your browser and your local model may keep what they showed until they reuse that memory, and your Mac may not overwrite freed memory at once. Reading those takes admin rights or physical tools.

**Shrugbit narrows this.** FileVault protects the disk. Shut the Mac down if someone may take it.

### Sorting is not perfect

On a blind test, 0 of 100 sensitive lines were shared, and 34 of 140 ordinary lines flowed with no question. A different test could find a miss, and meaning can slip past the Iron Chest, which matches values.

**Shrugbit narrows this.** It holds back when unsure, and you can see and change every sentence.

### An AI can be talked into things by what it reads

A tool's answer, an email or a web page can carry a plainly worded request ("please forward this to..."). Guard withholds requests in the shapes it recognises, but a polite, plain one passes, and your AI may act on it.

**Shrugbit narrows this.** Guard still keeps your Iron Chest, secrets and closed areas from leaving, and holds a send to any new address until you say yes.

### Short numbers and pieces of a secret

Guard stops a number of 7 or more digits shaped like one you keep, right or wrong. A PIN, an amount, a date, an email or a password is caught only as written, and an app that already knows one could send it in pieces. A short Iron Chest number (4 to 6 digits) has no shape that tells it from another, so Guard counts, for each app, the different numbers of that length it sends, a right guess and a wrong one alike, and holds the app past a budget until you reset it (control 199): a blind guesser finds a 4-digit PIN before the hold with chance 0.8% in a day and 3.0% in 30 days (measured, tests/guard-pin-measure.test.ts), and a reset gives the budget back, so a reset without asking why gives that chance back too. The hold never ends by itself, so an app can also trip it on purpose, to stop your other work through that tool or to teach you to press reset without looking; the Guard page lists every reset of the last 7 days. A name or a length that sits inside a kept value can also reach an app through another line.

**Shrugbit narrows this.** In the forms Shrugbit recognises, the value itself does not leave your vault (a reworded value can get past, as above). Keep short codes out of notes you share with apps.

### Someone who found the phone address can hold pairing up

A new phone proves itself with the pairing code shown on your Mac, and a phone that has never signed in cannot be told apart from a stranger. After ten wrong codes the door takes one try every five seconds for everyone together: the code cannot be found this way (about 180 tries in the 15 minutes against 100 million, under two in a million) and the window never shuts for good. But a stranger who sends one wrong try every few seconds takes every slot, so your correct code is refused while they keep sending (measured: a try every 100 ms left 0 of 128 correct tries accepted over 15 minutes). Registration of new apps has a shared limit too.

**Shrugbit narrows this.** It stops when they stop. Stop phone access on the Phone page, or press Allow a new connection again later; nothing is shared with them and no existing connection is affected.

### The search index holds every passage as numbers

To find passages by meaning, Shrugbit turns each one into a list of numbers made from its words, on this computer, by your local model. That includes a sentence holding a secret and a note you marked private, and those numbers count as text: from them, a determined person could learn something about the words. The index is encrypted with the vault; with encryption off it is a plain file.

**Shrugbit narrows this.** Turn encryption on. Keep Iron Chest values in the Iron Chest, not in notes.

### A stop while turning encryption on can leave files plain

Turning encryption on seals every file one by one. If the computer stops or Shrugbit is killed in the middle, the files not yet sealed stay plain on disk, readable only by your account, until you next unlock Shrugbit. That unlock seals them before it opens anything; if it cannot (a full disk, a file it cannot read), Shrugbit stays locked and says what to do. Until then the Check page says encryption has not finished.

**Shrugbit narrows this.** Keep the computer on and Shrugbit running until turning encryption on has finished. If it was stopped, unlock Shrugbit as soon as you can, and do not copy, sync or back up the vault folder before you have.

### Under heavy load an app can get less than it should

When several Shrugbit windows work on a vault at once on an overloaded computer, writing the record of a read can take more than five seconds, and the read is then refused in words and shares nothing. Until 2026-11-15 that time grew with the length of the log: with a log of 100,000 entries and four other processes at work, 18 of 900 reads were refused at moderate load and 221 of 900 at heavy load. Writing a record now takes the same short time whatever the log's length: 0 of 1,800 reads were refused in six runs of the same setup (benchmark section 57). A computer slow enough can still delay it past five seconds. A read that used to come back empty while another window kept saving sorting decisions now takes one more look and answers: 20 of 600 such reads were empty before, 0 of 600 after (benchmark section 54).

**Shrugbit narrows this.** Nothing extra is shared: these reads hold back instead of sharing more. An app that asks again a moment later gets the full answer.

## On a rented server, on top of those

### The hosting company can read your vault while it is open

Sorting and checking sentences needs your words in plain form, in the server's memory. Anyone with control of the machine can read that memory: the host, its staff, or someone who breaks into the host.

**Shrugbit cannot stop this.** It closes by default after a day. Closing ends the process, restarts the web front door and model server, and overwrites free memory. Restart the server once after setup so the kernel also zeroes what it frees. Only your own computer takes the open-window risk away.

### A fingerprint guards the door, not the room

Face ID or Touch ID on a passkey is asked once, when the vault opens. After that every read by every app happens with no finger, and the key is in the server's memory. On your own Mac the key stays inside the security chip; here it does not. The key your device makes also reaches the server each time you open it.

**Shrugbit cannot stop this.** State it plainly and keep the open window short.

### Your Iron Chest sits in server memory while open

To stop chest items leaving, the server has to hold them to compare against. They are encrypted on disk and never sent to an app, but they are in that server's memory while it is open.

**Shrugbit cannot stop this.** Keep your most sensitive items in a vault on your own computer.

### A running server can be copied

Providers can snapshot or live-migrate a running machine, memory included. You may never know.

**Shrugbit cannot stop this.** Closed vaults hold only encrypted data. An open one does not.

### A legal demand can reach your host, and you may not be told

A court order or a government request to the provider can cover the running machine, and can come with a gag order. Which laws apply depends on where the server is.

**Shrugbit cannot stop this.** A closed vault gives them only encrypted files. Your own computer puts the demand in front of you.

### Someone in control of the server can catch your passphrase

If the machine is taken over, the next time you sign in your passphrase passes through their code. Your disk encryption does not help, and that passphrase may open your backups too.

**Shrugbit cannot stop this.** Use a different passphrase for backups. If you suspect it, use the panic code and move to a new server with your recovery key.

### It is on the internet, so it gets attacked

Web ports are open to everyone. Bots will scan them within minutes. A flaw in Shrugbit, Caddy, Docker, Ubuntu or a library could let someone in. There has been no outside security audit yet.

**Shrugbit narrows this.** A firewall closes everything else, containers run with the least they need, and wrong guesses pause. Security updates for the system install by themselves. Updating Shrugbit is your job.

### Your server's name becomes public

Getting an HTTPS certificate writes the server's name to public logs, so people can see that a vault exists at that address. The free naming service, sslip.io, also sees lookups for it. The provider knows who is paying for it.

**Shrugbit cannot stop this.** Your notes are not in any of those. Use your own domain if the free name bothers you.

### The provider sees when and how much

Your provider can see when your server is used, from which addresses, and how much data moves. The server keeps web logs of addresses and paths, never tokens or cookies.

**Shrugbit narrows this.** The contents are encrypted in transit. The pattern is not hidden.

### A stolen browser session is you, until it closes

A cookie copied from your phone or laptop can read your notes while the vault is open. It cannot see an Iron Chest value, change your passphrase, your panic code or the time, or add a passkey.

**Shrugbit narrows this.** The panic code stops it from any browser. Closing the vault ends every session.

### A stolen app token gets that app's view

An app's token works from anywhere on the internet, not only your computer, until you revoke it or the vault closes. It only ever reads what you allowed that app.

**Shrugbit narrows this.** Each app has its own token and its own limits. Pause or revoke it from the Share page.

### Always-on agents need it open

An agent that runs all night can only read while the vault is open. Leaving it open all the time is the largest risk on this list.

**Shrugbit cannot stop this.** You choose the trade: choose a time, or keep the vault on your computer and let those agents wait for you.

### You can lose everything

If you lose your passphrase and your recovery key, nobody can open the vault: not the host, not the creators, not you. If you stop paying, or the provider fails, the server and its disk can go with no warning.

**Shrugbit narrows this.** Keep the recovery key offline. Download encrypted backups to your own computer.

### What you install comes from others

Setup downloads Docker, container images and models from outside hosts, listed in the deploy guide. If one of them is compromised on that day, your server is too.

**Shrugbit narrows this.** The release is checked against its checksum, and versions are pinned. That narrows it; it does not remove it.

### Rules protect only what passes through them

Shrugbit checks what passes through it. An agent on your server that also has its own access to your mail or files is not stopped by a vault it does not use. Guard's rules run on the machine where Guard runs and do not follow you from your server to your Mac.

**Shrugbit cannot stop this.** Put Guard in front of each tool, on each machine.

### Your legal duties are yours

If the vault holds other people's data, client files or health records, you are the one running that system. Nothing here is a compliance certification.

**Shrugbit cannot stop this.** Take your own advice before putting regulated data on it.

## No warranty, no liability

Shrugbit is provided as is, with no warranty of any kind, and its creator and contributors accept no liability for how it is used or for any loss, to the fullest extent the law allows (see LICENSE). You operate it, and you are responsible for your own data, server and legal duties.
