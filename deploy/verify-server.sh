#!/bin/sh
# Run this ON the server after setup, then paste its output back. It changes nothing; it checks that the vault is
# reachable only through HTTPS, that the local services are not on the internet, and that apps are asked to sign in.
#
#   sh /opt/shrugbit/deploy/verify-server.sh [vault.yourname.com]
#
# Without a name it checks the one in /opt/shrugbit/deploy/.env (the one-paste setup writes it there). It asks no outside
# service anything: only this server's own address and name. Every line is PASS or FAIL with what was seen; the last
# line counts them.
set -u
DOMAIN="${1:-$(sed -n 's/^SHRUGBIT_DOMAIN=//p' /opt/shrugbit/deploy/.env 2>/dev/null | head -1)}"
[ -n "$DOMAIN" ] || { echo "usage: verify-server.sh <your domain>"; exit 2; }
PASS=0; FAIL=0
ok() { PASS=$((PASS + 1)); echo "PASS  $1"; }
bad() { FAIL=$((FAIL + 1)); echo "FAIL  $1"; }

# 1. What listens, and where: Shrugbit (3456, 3457) and Ollama (11434) on 127.0.0.1 only; Caddy on 80 and 443.
LISTEN="$(ss -ltnH 2>/dev/null | awk '{print $4}')"
for p in 3456 3457 11434; do
  addrs="$(printf '%s\n' "$LISTEN" | grep -E "[:.]$p\$" | sed -E "s/[:.]$p\$//" | sort -u)"
  if [ -z "$addrs" ]; then bad "port $p: nothing listening (is the service running?)"
  elif printf '%s\n' "$addrs" | grep -qvE '^(127\.0\.0\.1|\[::1\]|::1)$'; then bad "port $p listens on: $(echo $addrs) (must be 127.0.0.1 only)"
  else ok "port $p only on this machine ($(echo $addrs))"; fi
done
for p in 80 443; do printf '%s\n' "$LISTEN" | grep -qE "[:.]$p\$" && ok "port $p open for Caddy" || bad "port $p: Caddy is not listening"; done

# 2. HTTPS with a certificate the world trusts (curl refuses an invalid one).
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "https://$DOMAIN/")"
case "$CODE" in 200|303) ok "https://$DOMAIN/ answers $CODE with a valid certificate" ;; *) bad "https://$DOMAIN/ answered '$CODE' (no answer or an invalid certificate)" ;; esac
curl -sI --max-time 15 "https://$DOMAIN/" | grep -qi '^strict-transport-security' && ok "HSTS header present" || bad "no HSTS header"
CODE="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "http://$DOMAIN/")"
case "$CODE" in 301|308) ok "plain http redirects to https ($CODE)" ;; *) bad "plain http answered $CODE (expected a redirect)" ;; esac

# 3. Apps must sign in: /mcp without a token is refused and points at the sign-in metadata.
HDR="$(curl -s -D - -o /dev/null --max-time 15 -X POST -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' "https://$DOMAIN/mcp")"
# A closed vault answers 503 and nothing else; that is also a refusal.
if printf '%s' "$HDR" | head -1 | grep -q ' 503'; then ok "/mcp without a token: 503, the vault is closed"; else
printf '%s' "$HDR" | head -1 | grep -q ' 401' && ok "/mcp without a token: 401" || bad "/mcp without a token: $(printf '%s' "$HDR" | head -1)"
printf '%s' "$HDR" | grep -qi '^www-authenticate: *bearer.*resource_metadata' && ok "401 names the sign-in metadata" || bad "401 lacks WWW-Authenticate with resource_metadata"
fi
curl -s --max-time 15 "https://$DOMAIN/.well-known/oauth-protected-resource" | grep -q '"authorization_servers"' && ok "OAuth protected-resource metadata published" || bad "no OAuth protected-resource metadata"
curl -s --max-time 15 "https://$DOMAIN/.well-known/oauth-authorization-server" | grep -q '"code_challenge_methods_supported"' && ok "OAuth authorization-server metadata published" || bad "no OAuth authorization-server metadata"

# 4. The local services do not answer on any of this server's own addresses (read from its network settings).
ADDRS="$(ip -o -4 addr show scope global 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "inet") { sub(/\/.*/, "", $(i + 1)); print $(i + 1) } }')"
if [ -n "$ADDRS" ]; then
  for a in $ADDRS; do
    for p in 3456 3457 11434; do curl -s -o /dev/null --max-time 4 "http://$a:$p/" && bad "port $p answers on $a" || ok "port $p closed on $a"; done
  done
else bad "could not read this server's addresses"; fi

# 5. The containers are up and restart on their own.
if command -v docker >/dev/null; then
  for s in shrugbit caddy ollama; do
    st="$(docker compose -f /opt/shrugbit/deploy/docker-compose.yml ps --format '{{.Service}} {{.State}}' 2>/dev/null | awk -v s="$s" '$1==s{print $2}')"
    [ "$st" = "running" ] && ok "container $s running" || bad "container $s: ${st:-missing}"
  done
fi

# 6. The machine: firewall on and closed by default, no swap, no core dumps, no one tracing processes.
if command -v ufw >/dev/null; then
  UFW="$(ufw status verbose 2>/dev/null)"
  printf '%s\n' "$UFW" | grep -q '^Status: active' && ok "firewall on" || bad "firewall is not on"
  printf '%s\n' "$UFW" | grep -q 'deny (incoming)' && ok "firewall closes everything by default" || bad "firewall does not close incoming by default"
  OPEN="$(printf '%s\n' "$UFW" | awk '/(ALLOW|LIMIT) IN/ { print $1 }' | sed 's/ (v6)//' | sort -u | tr '\n' ' ')"
  case "$OPEN" in "22/tcp 443/tcp 80/tcp "|"443/tcp 80/tcp ") ok "firewall opens only: $OPEN" ;; *) bad "firewall opens: $OPEN" ;; esac
else bad "no firewall installed"; fi
[ -z "$(swapon --noheadings 2>/dev/null)" ] && ok "no swap: an open vault's memory is not written to disk" || bad "swap is on"
[ "$(sysctl -n kernel.yama.ptrace_scope 2>/dev/null)" -ge 2 ] 2>/dev/null && ok "process tracing limited to root" || bad "process tracing is not limited"
[ "$(sysctl -n fs.suid_dumpable 2>/dev/null)" = 0 ] && ok "no core dumps from privileged programs" || bad "fs.suid_dumpable is not 0"
case "$(sysctl -n kernel.core_pattern 2>/dev/null)" in '|/bin/false') ok "core dumps go nowhere" ;; *) bad "core dumps have a destination" ;; esac
grep -q 'init_on_free=1' /proc/cmdline 2>/dev/null && ok "freed memory is zeroed by the kernel" || echo "NOTE  freed memory is zeroed by the kernel only after the next restart of this server"
if [ -r /etc/ssh/sshd_config.d/10-shrugbit.conf ]; then
  command -v sshd >/dev/null && [ "$(sshd -T 2>/dev/null | awk '$1=="passwordauthentication"{print $2}')" = no ] && ok "SSH passwords off" || bad "SSH passwords are not off"
fi

# 7. The containers: least privilege, and the vault's closes for real.
if command -v docker >/dev/null; then
  for s in shrugbit caddy ollama; do
    id="$(docker compose -f /opt/shrugbit/deploy/docker-compose.yml ps -q "$s" 2>/dev/null)"
    [ -n "$id" ] || { bad "container $s missing"; continue; }
    v="$(docker inspect -f '{{.HostConfig.CapDrop}} {{.HostConfig.SecurityOpt}} {{.HostConfig.PidsLimit}}' "$id" 2>/dev/null)"
    case "$v" in *ALL*no-new-privileges*) ok "$s: no extra powers ($v)" ;; *) bad "$s: $v" ;; esac
    case "$s" in shrugbit|caddy)
      [ "$(docker inspect -f '{{.HostConfig.ReadonlyRootfs}}' "$id" 2>/dev/null)" = true ] && ok "$s: read-only filesystem" || bad "$s: filesystem can be written" ;;
    esac
  done
  id="$(docker compose -f /opt/shrugbit/deploy/docker-compose.yml ps -q shrugbit 2>/dev/null)"
  docker inspect -f '{{range .Config.Env}}{{println .}}{{end}}' "$id" 2>/dev/null | grep -q '^SHRUGBIT_HARD_LOCK=1$' && ok "closing the vault ends the process" || bad "hard lock is off"
  [ "$(docker exec "$id" id -u 2>/dev/null)" != 0 ] && ok "Shrugbit does not run as root" || bad "Shrugbit runs as root"
  [ "$(systemctl is-active shrugbit-close-watch 2>/dev/null)" = active ] && ok "closing the vault clears what other programs saw" || bad "the close watcher is not running"
  docker exec "$id" sh -c 'test -e /data/vault.key || test -e /data/vault/key' 2>/dev/null && bad "a key file sits beside the vault" || ok "no key file beside the vault"
fi

echo
echo "$PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
