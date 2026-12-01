#!/bin/sh
# When the vault closes, Shrugbit's process ends and Docker starts it again, locked. Two other programs saw plain text go past: Caddy, which decrypts every
# request, and the model server. A drill on 2026-10-31 found a passphrase and notes still in Caddy's memory after a close, and notes in freed memory. So they
# start again too, and then free memory is overwritten: the kernel zeroes a page when it hands it out, so asking for all of it wipes what was left there.
set -u
cd /opt/shrugbit/deploy || exit 1
docker events --filter type=container --filter event=start --filter label=com.docker.compose.service=shrugbit --format '{{.Action}}' | while read -r _; do
  docker compose restart caddy ollama >/dev/null 2>&1 || echo "could not restart Caddy and the model server"
  sync
  echo 3 > /proc/sys/vm/drop_caches 2>/dev/null || true
  # Leave 64 MB so nothing else on the machine is pushed out. Each page touched once is a page zeroed.
  python3 -c "
import mmap
avail = next(int(l.split()[1]) for l in open('/proc/meminfo') if l.startswith('MemAvailable')) * 1024
n = max(0, avail - 64 * 1024 * 1024)
if n:
    m = mmap.mmap(-1, n)
    for i in range(0, n, 4096): m[i] = 1
    m.close()
" || echo "could not overwrite free memory"
done
