#!/bin/sh
# Double-click to try the Shrugbit demo on a Mac: a simulated person's vault, shown in your browser, nothing typed and no port number.
# It works from the folder it sits in (it moves there first), so it can be double-clicked wherever the release was unpacked.
# What it needs: Node.js 20.19 or newer, and a release that "sh install.sh" has set up. If either is missing it says so in plain words
# and waits for Return, never closing the window on a failure nobody saw. It starts "shrugbit demo" through this folder's own
# entry point (dist/index.js), which finds free ports itself and opens the browser through the link that carries the browser key.
# Anything typed after the file name is passed on to the demo (for example --print, to print the link and open nothing).
case "$0" in */*) HERE="${0%/*}" ;; *) HERE="." ;; esac
cd "$HERE" || { printf 'Could not open the folder this file sits in.\n'; exit 1; }

stop_here() {
  printf '\n%s\n\nPress Return to close this window.\n' "$1"
  read -r _ || true
  exit 1
}

# Node.js: the one on the path, else the places the usual installers put it. SHRUGBIT_NODE_DIRS replaces that second list.
NODE="$(command -v node 2>/dev/null || true)"
if [ -z "$NODE" ]; then
  for d in ${SHRUGBIT_NODE_DIRS-"$HOME/.local/bin /opt/homebrew/bin /usr/local/bin"}; do
    [ -x "$d/node" ] && { NODE="$d/node"; break; }
  done
fi
[ -n "$NODE" ] || stop_here "Shrugbit needs Node.js (version 20.19 or newer) and this Mac does not have it.
Install it from https://nodejs.org, then double-click this file again."
NODE_VER="$("$NODE" -p 'process.versions.node' 2>/dev/null || true)"
case "$NODE_VER" in [0-9]*.[0-9]*) ;; *) NODE_VER="0.0.0" ;; esac
NODE_MAJOR="${NODE_VER%%.*}"; NODE_MINOR="${NODE_VER#*.}"; NODE_MINOR="${NODE_MINOR%%.*}"
{ [ "$NODE_MAJOR" -gt 20 ] || { [ "$NODE_MAJOR" -eq 20 ] && [ "$NODE_MINOR" -ge 19 ]; }; } || stop_here "The Node.js on this Mac (version $NODE_VER) is too old for Shrugbit (it needs version 20.19 or newer).
Install the current version from https://nodejs.org, then double-click this file again."

[ -f dist/index.js ] && [ -d node_modules ] || stop_here "This copy of Shrugbit has not been set up yet, so there is nothing to start.
If you have already run sh install.sh, double-click the file of this name in the install folder it named at the end (usually the Shrugbit folder in your home folder).
Otherwise open Terminal in this folder, run: sh install.sh   and then double-click that file."

# Where this Node has the flag, no signal from another program can open a debugger into a process holding an open vault.
HARDEN="$("$NODE" -p 'const [a, b] = process.versions.node.split(".").map(Number); a > 23 || (a === 23 && b >= 7) || (a === 22 && b >= 14) ? "--disable-sigusr1" : ""' 2>/dev/null || true)"

printf 'Shrugbit demo: a simulated person and four simulated apps, running only on this computer. Your browser opens by itself.\n'
printf 'To stop it, press Control-C in this window (or close the window). Nothing in it is real.\n\n'
# exec: Control-C reaches the demo itself, which stops its servers and removes its temporary folder; closing the window ends it too.
exec "$NODE" $HARDEN dist/index.js demo "$@"
