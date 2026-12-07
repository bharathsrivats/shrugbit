# Start here

Shrugbit is a vault on your Mac for what AI apps know about you. You write about yourself once. Each AI app you connect reads only the sentences you allow, and every read is written down.

**AI apps ask. Shrugbit answers or shrugs.**

Alpha, for the Mac. No outside security audit. Tested by the project, on simulated people.

## Install

You need three things first.

- **A Mac.**
- **Node.js 20.19 or newer.** In Terminal, `node -v` should print `v20.19` or higher. If not, install it from nodejs.org.
- **The Xcode command line tools, unless your Mac is Apple silicon with Node.js 22.** The installer checks its downloaded SQLite module against a recorded checksum only on that combination. Anywhere else it builds the module from source, which needs the tools: run `xcode-select --install`. With the tools, the installer also builds the Touch ID helper.
- **The Ollama app.** Download it from ollama.com and open it once, so its model server is running. Use the download, not Homebrew's build: in the project's testing, Homebrew's Ollama 0.40.21 answered with an error when asked to load the sorting model. Shrugbit never installs Ollama for you.

Then, in Terminal:

```
git clone https://github.com/bharathsrivats/shrugbit.git
cd shrugbit
sh install.sh
~/Shrugbit/bin/shrugbit models install
```

- `sh install.sh` builds Shrugbit into a `Shrugbit` folder in your home folder, writes the two launchers and the `shrugbit` command, and runs its own check. It never asks for a password and never changes your PATH or shell files.
- `shrugbit models install` lists the models it would download, with size and licence, and downloads only after you type yes; with nothing missing it says so. `shrugbit models install automatic-filing` asks for the four models the Automatic filing switch on the Tags page needs, also fetches mxbai-embed-large (used elsewhere), and prints the total download first. `shrugbit models status` lists every model. `~/Shrugbit/bin/shrugbit models status` shows what is installed.
- If something is missing, `~/Shrugbit/bin/shrugbit doctor` names it and prints the fix.

## Try the practice vault first

Double-click `Start Shrugbit demo.command` in the `Shrugbit` folder. Your browser opens on a practice vault with a simulated person and simulated apps. Nothing in it is yours. Do not put your own words into it.

In the practice vault, watch an app ask for something it may not have, and get the shrug.

## Your own vault

Page names below are the full names. In the simple view, Share is named Apps, Vault is named Settings and Iron Chest is named Chest.

1. **Open it.** Double-click `Start Shrugbit.command`.
2. **Turn on encryption** on the Vault page. Until you do, notes and logs are plain files readable by your Mac account. The Iron Chest opens only on an encrypted vault.
3. **Import.** On the Import page, drop in an export of an AI chat history, or your notes. Shrugbit keeps the words you wrote and shows a report before anything is saved.
4. **Answer what it asks.** Health, money, identity and beliefs start locked. A sentence the sorter is unsure of waits for you, and nothing is filed under an everyday tag without your tap: each filing Shrugbit would have made is a one-tap card on the Review page.
5. **Lock your secrets.** On the Iron Chest page, type the values that must never leave.
6. **Connect one app.** On the Share page, pick a starting point, check what the app would get, and connect. "See what it can't get" runs test reads through that app's own connection.

One control is always within reach: "Pause all apps and lock", one click from every page. It cuts every connected app at once and deletes nothing.

## Connect your apps

- **Cursor and Claude Desktop:** one command or link from the Share page, or `~/Shrugbit/bin/shrugbit connect Cursor`. Add `--dry-run` to see the change first, `--undo` to reverse it.
- **Other MCP clients on your Mac:** give the app the connector address `http://127.0.0.1:3457/mcp` and the key the Share page shows once.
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
