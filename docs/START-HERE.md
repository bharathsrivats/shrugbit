# Start here

Shrugbit is a vault on your Mac for what AI apps know about you. You write about yourself once. Each AI app you connect reads only the sentences you allow, and every read is written down.

It has five parts. Three work today: the vault and gate, the Iron Chest, and Guard. Two are previews on simulated parties, with no money moving. Zero-knowledge proofs let you prove a fact, such as being over 21, without revealing it. The private market with rewards inverts the usual economy: you are rewarded for signalling what you want, instead of being tracked so that someone can guess it. The cryptography in both has not had an outside review. The caretaker, a model that suggests tags for the lines that wait for you, is experimental. The previews are worth a look: see [For shops](FOR-SHOPS.md) and [Rewards](REWARDS.md).

**AI apps ask. Shrugbit answers or shrugs. ¯\\\_(ツ)\_/¯**

Alpha, for the Mac. No outside security audit. Tested by the project, on simulated people.

## Install

There is no signed Mac download yet, so today Shrugbit installs from source. You need these first.

- **A Mac.**
- **Node.js 20.19 or newer.** In Terminal, `node -v` should print `v20.19` or higher. If not, install it from nodejs.org.
- **The Xcode command line tools, unless your Mac is Apple silicon with Node.js 22.** The installer checks its downloaded SQLite module against a recorded checksum only on that combination. Anywhere else it builds the module from source, which needs the tools: run `xcode-select --install`. With the tools, the installer also builds the Touch ID helper.
- **The Ollama app.** Download it from ollama.com and open it once, so its model server is running. Use the download, not Homebrew's build: in the project's testing, Homebrew's Ollama failed to load the sorting model. Shrugbit never installs Ollama for you.

Then, in Terminal:

```
git clone https://github.com/bharathsrivats/shrugbit.git
cd shrugbit
sh install.sh
~/Shrugbit/bin/shrugbit models install
```

- `sh install.sh` builds Shrugbit into a `Shrugbit` folder in your home folder, writes the two launchers and the `shrugbit` command, and runs its own check. It never asks for a password and never changes your PATH or shell files.
- `shrugbit models install` lists the models it would download, with size and licence, and downloads only after you type yes; with nothing missing it says so. The first download is about 1 GB, as Ollama lists the sizes. `~/Shrugbit/bin/shrugbit models status` lists every model and shows which are installed.
- If something is missing, `~/Shrugbit/bin/shrugbit doctor` names it and prints the fix.

## Try the practice vault first

Double-click `Start Shrugbit demo.command` in the `Shrugbit` folder. Your browser opens on a practice vault with a simulated person and simulated apps. Nothing in it is yours. Do not put your own words into it.

In the practice vault, watch an app ask for something it may not have, and get the shrug. ¯\\\_(ツ)\_/¯

## Your own vault

The sidebar lists Notes, Guard, Chest, Proofs, Market, Ask and Apps, with Settings below. Each of those names is the same with Advanced features on or off. Review and Import open from More on the Notes page; turning on Advanced features, at the foot of any page, lists every page, Ledger included. The Review page holds your tags, the cards that wait for your tap, and the Automatic filing switch. "Iron Chest" is the name of the feature the Chest page holds.

1. **Open it.** Double-click `Start Shrugbit.command`.
2. **Turn on encryption** on the Settings page. Until you do, notes and logs are plain files readable by your Mac account. The Iron Chest opens only on an encrypted vault.
3. **Import.** On the Import page, drop in an export of an AI chat history, or your notes. Shrugbit keeps the words you wrote and shows a report before anything is saved.
4. **Answer what it asks.** Health, money, identity and beliefs start locked. A sentence the sorter is unsure of waits for you, and nothing is filed under an everyday tag without your tap: each filing Shrugbit would have made is a one-tap card on the Review page.
5. **Lock your secrets.** On the Chest page, type the values that must never leave.
6. **Connect one app.** On the Apps page, pick a starting point, check what the app would get, and connect. "See what it can't get" runs test reads through that app's own connection.
7. **Decide about automatic filing.** It is off, so every everyday line waits for your tap. Turned on, with one switch on the Review page, Shrugbit files the lines its checks are sure about without asking, and the apps you connected can read them. It needs four more models (`~/Shrugbit/bin/shrugbit models install automatic-filing`, about 22 GB as Ollama lists the sizes) and Ollama 0.40.21 or later. What it did in the one measured run, wrong filings included, is in [Results](RESULTS.md). Read that first.

One control is always within reach: the Lock button, one click from every page (labelled "Pause all apps and lock" with Advanced features on). It pauses every connected app at once and deletes nothing.

## Connect your apps

- **Cursor and Claude Desktop:** one command or link from the Apps page, or `~/Shrugbit/bin/shrugbit connect Cursor`. Add `--dry-run` to see the change first, `--undo` to reverse it.
- **Other MCP clients on your Mac:** give the app the connector address `http://127.0.0.1:3457/mcp` and the key the Apps page shows once.
- **ChatGPT and the Claude app on a phone:** these connect from their own servers and need phone access. See [Phone](PHONE.md).

## Check it yourself

- `~/Shrugbit/bin/shrugbit selftest`, or the page "Check Shrugbit yourself", runs checks on your own computer. They send nothing anywhere and change nothing in the vault.
- The Ledger page shows what left your computer and what each app read.
- [`scripts/score-sorting.mjs`](../scripts/score-sorting.mjs) is the script that scores a sorting run into the wrong rates in [Results](RESULTS.md). Read it, or run it on a file of your own.

## More

- [Hard questions](FAQ.md): what leaves the Mac, what happens when the model is off, what the wrong rate means.
- [One page](ONE-PAGER.md): how it works.
- [Specification](SPEC.md): the rules the code keeps.
- [Security](SECURITY.md), [Privacy](PRIVACY.md) and [Limits](LIMITS.md): read these before relying on it.
- [Results](RESULTS.md): what was measured, and what was not.
