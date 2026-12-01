#!/bin/sh
# Shrugbit on a rented server, first boot (deploy/cloud-init.yaml carries this script and runs it once, as root).
# Reads /etc/shrugbit/release.env (release address or copied file, its SHA-256, optional domain) and stops unless the
# release matches. Hosts it contacts: deploy/README.md. The setup code never goes to the log.
set -eu
umask 077
P="${SHRUGBIT_SANDBOX:-}"  # tests only: every file below lives under this folder

log() { echo "$*"; }
# Text for the person, on every screen a provider's console may show. Not the log: it can hold the code.
show() {
  for t in "$P/dev/console" "$P/dev/tty1" "$P/dev/ttyS0"; do
    { [ -w "$t" ] && printf '%s\r\n' "$@" > "$t"; } 2>/dev/null || true
  done
}
stop() {
  TOLD=1
  log "STOPPED: $*"
  show "" "Shrugbit setup stopped: $*" "Nothing was started. Details: /var/log/shrugbit-setup.log" ""
  exit 1
}

# A public IPv4 address as an sslip.io label (49.12.34.56 -> 49-12-34-56); private and reserved ones fail.
ipv4_label() {
  printf '%s\n' "$1" | awk -F. '
    NF != 4 { exit 1 }
    { for (i = 1; i <= 4; i++) { if ($i !~ /^(0|[1-9][0-9]?[0-9]?)$/ || $i + 0 > 255) exit 1; o[i] = $i + 0 } }
    o[1] == 0 || o[1] == 10 || o[1] == 127 || o[1] >= 224 { exit 1 }
    o[1] == 100 && o[2] >= 64 && o[2] <= 127 { exit 1 }
    o[1] == 169 && o[2] == 254 { exit 1 }
    o[1] == 172 && o[2] >= 16 && o[2] <= 31 { exit 1 }
    o[1] == 192 && (o[2] == 168 || (o[2] == 0 && (o[3] == 0 || o[3] == 2))) { exit 1 }
    o[1] == 198 && (o[2] == 18 || o[2] == 19 || (o[2] == 51 && o[3] == 100)) { exit 1 }
    o[1] == 203 && o[2] == 0 && o[3] == 113 { exit 1 }
    { print o[1] "-" o[2] "-" o[3] "-" o[4] }'
}

# A global IPv6 address (2000::/3) in full with dashes, which sslip.io reads.
ipv6_label() {
  printf '%s\n' "$1" | awk '
    function bad() { exit 1 }
    {
      a = tolower($0); n = 0
      if (a !~ /^[0-9a-f:]+$/ || length(a) > 39) bad()
      i = index(a, "::")
      if (i > 0) {
        l = substr(a, 1, i - 1); r = substr(a, i + 2)
        if (index(r, "::") > 0) bad()
        nl = (l == "") ? 0 : split(l, L, ":"); nr = (r == "") ? 0 : split(r, R, ":")
        if (nl + nr > 7) bad()
        for (k = 1; k <= nl; k++) g[++n] = L[k]
        for (k = 1; k <= 8 - nl - nr; k++) g[++n] = "0"
        for (k = 1; k <= nr; k++) g[++n] = R[k]
      } else {
        if (split(a, G, ":") != 8) bad()
        for (k = 1; k <= 8; k++) g[++n] = G[k]
      }
      out = ""
      for (k = 1; k <= 8; k++) {
        if (g[k] !~ /^[0-9a-f][0-9a-f]?[0-9a-f]?[0-9a-f]?$/) bad()
        while (length(g[k]) < 4) g[k] = "0" g[k]
        out = out (k > 1 ? "-" : "") g[k]
      }
      c = substr(out, 1, 1)
      if ((c != "2" && c != "3") || substr(out, 1, 9) == "2001-0db8" || substr(out, 1, 6) == "3fff-0") bad()
      print out
    }'
}

# The server's name from its own addresses: the first public IPv4, else the first global IPv6.
derive_host() {
  for a in $(ip -o -4 addr show scope global 2>/dev/null | awk '{ for (i = 1; i < NF; i++) if ($i == "inet") { sub(/\/.*/, "", $(i + 1)); print $(i + 1) } }'); do
    if l=$(ipv4_label "$a"); then echo "$l.sslip.io"; return 0; fi
  done
  for a in $(ip -o -6 addr show scope global 2>/dev/null | awk '!/temporary|deprecated|tentative/ { for (i = 1; i < NF; i++) if ($i == "inet6") { sub(/\/.*/, "", $(i + 1)); print $(i + 1) } }'); do
    if l=$(ipv6_label "$a"); then echo "$l.sslip.io"; return 0; fi
  done
  return 1
}

valid_domain() {
  printf '%s\n' "$1" | grep -Eq '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$' && [ "${#1}" -le 253 ]
}

# A release you copied here (REL = its full path): a plain file, root's, closed to group and others, directly in /root or /opt/shrugbit-release.
closed() {  # $1 = name: owner and mode
  set -- "$1" $(LC_ALL=C ls -ldn -- "$P$1")
  [ "${4:-}" = "$OWNER" ] || stop "$1 is not owned by root (run: chown root:root $1)"
  case "${2:-}" in ?????w*|????????w*) stop "$1 can be written by group or others (run: chmod go-w $1)" ;; esac
}
local_release() {
  [ "${#REL}" -le 200 ] || stop "the release path is too long"
  F="$P$REL"; D="${REL%/*}"; OWNER=0; [ -z "$P" ] || OWNER="${SHRUGBIT_SANDBOX_OWNER_UID:-0}"  # tests only
  case "$REL" in *[!A-Za-z0-9._/+-]*|*//*|*/.|*/..|*/./*|*/../*) stop "the release path may hold only letters, digits and . _ + - / (no .. or //)" ;; esac
  case "$D" in /root|/opt/shrugbit-release) ;; *) stop "the release file must be directly in /root or /opt/shrugbit-release (not in ${D:-/})" ;; esac
  [ ! -L "$F" ] || stop "$REL is a link: copy the real file instead"
  [ -e "$F" ] || stop "there is no file $REL"
  [ ! -d "$F" ] || stop "$REL is a folder, not the release file"
  [ -f "$F" ] || stop "$REL is not a plain file"
  [ ! -L "$P$D" ] && [ -d "$P$D" ] || stop "$D is not a plain folder"
  closed "$REL"; closed "$D"
}

# A package mirror can be mid-update: try again.
apt_refresh() {
  for wait in 20 60 120; do apt-get update -q && return 0; log "The package mirror did not answer properly; trying again in $wait s"; sleep "$wait"; done
  apt-get update -q || stop "the package mirror did not answer"
}

# Once the passphrase is set Shrugbit writes /data/vault.setup-done (src/secure/setup.ts); this waits for it in the
# background (every 30 s, up to 30 days), then removes the code from root's files and the login text and clears the console.
setup_done() {
  M=$(docker compose exec -T shrugbit cat /data/vault.setup-done 2>/dev/null) || return 1
  case "$M" in *'"setUp"'*) return 0 ;; *) return 1 ;; esac
}
after_setup() {
  waited=0
  until setup_done; do
    [ "$waited" -lt "$WAIT" ] || { log "Setup not finished after $WAIT seconds; the setup code stays in /root/Shrugbit-SETUP.txt"; return 0; }
    sleep "$POLL"; waited=$((waited + POLL))
  done
  rm -f "$P/root/Shrugbit-SETUP.txt" "$P/etc/issue.d/shrugbit-setup.issue" "$P/root/shrugbit-setup-code"
  show "$(printf '\033[H\033[2J\033[3J')Shrugbit setup is complete. The setup code was used and is removed from this server." ""
  log "Setup complete: the setup code was removed"
}

main() {
  trap 'c=$?; [ -z "${W:-}" ] || rm -rf "$W"; [ "$c" = 0 ] || [ -n "${TOLD:-}" ] || show "" "Shrugbit setup stopped with an error. Details: /var/log/shrugbit-setup.log" ""' EXIT
  [ "$(id -u)" = 0 ] || stop "run this as root"
  CONF="$P/etc/shrugbit/release.env"
  [ -r "$CONF" ] || stop "no $CONF"
  . "$CONF"
  REL="${SHRUGBIT_RELEASE:-}"
  SHA=$(printf '%s' "${SHRUGBIT_RELEASE_SHA256:-}" | tr 'A-F' 'a-f')
  LOCAL=
  case "$REL" in
    https://*) ;;
    /*) LOCAL=1 ;;
    file:*) stop "file:// is not accepted: write the plain path, such as /root/shrugbit-release.tar.gz" ;;
    *) stop "the release address must start with https://, or be the full path of a file you copied here, such as /root/shrugbit-release.tar.gz" ;;
  esac
  [ -n "$LOCAL" ] || case "$REL" in *OWNER/REPO*|*[!A-Za-z0-9._~:/%+-]*) stop "this setup file has no usable release address (copy it again from the release page)" ;; esac
  [ "${#SHA}" -eq 64 ] && case "$SHA" in *[!0-9a-f]*) false ;; esac || stop "the release checksum must be 64 hexadecimal characters on one line"
  [ "$SHA" != "0000000000000000000000000000000000000000000000000000000000000000" ] || stop "this setup file still has the placeholder checksum (copy it again from the release page)"
  [ -z "$LOCAL" ] || local_release

  # The server's name: your domain, or one made from its public address.
  DOMAIN=$(printf '%s' "${SHRUGBIT_DOMAIN:-}" | tr 'A-Z' 'a-z')
  if [ -n "$DOMAIN" ]; then
    valid_domain "$DOMAIN" || stop "SHRUGBIT_DOMAIN is not a host name (write it without https://, for example vault.example.com)"
    HOST="$DOMAIN"
  else
    HOST=$(derive_host) || stop "this server has no public address of its own; set SHRUGBIT_DOMAIN to a name that points at it"
  fi

  # The one-time setup code: made once, kept root-only, shown on the console.
  CODE_FILE="$P/root/shrugbit-setup-code"
  if [ ! -s "$CODE_FILE" ]; then
    LC_ALL=C tr -dc 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' < /dev/urandom | head -c 16 > "$CODE_FILE" || true
    chmod 600 "$CODE_FILE"
  fi
  CODE=$(LC_ALL=C tr -dc 'A-Z0-9' < "$CODE_FILE")
  [ "${#CODE}" -eq 16 ] || stop "could not make a setup code"
  SHOWN=$(printf '%s' "$CODE" | sed 's/\(....\)/\1-/g; s/-$//')
  CODE_SHA=$(printf '%s' "$CODE" | sha256sum | cut -d' ' -f1)
  printf '%s\n' "$CODE_SHA" | grep -Eq '^[0-9a-f]{64}$' || stop "could not hash the setup code"
  note() {
    mkdir -p "$P/etc/issue.d"
    printf 'Shrugbit setup code: %s (works once)\n%s\n\n' "$SHOWN" "$1" > "$P/etc/issue.d/shrugbit-setup.issue"
    printf 'Shrugbit setup code: %s (works once)\n%s\n' "$SHOWN" "$1" > "$P/root/Shrugbit-SETUP.txt"
    chmod 600 "$P/etc/issue.d/shrugbit-setup.issue" "$P/root/Shrugbit-SETUP.txt"
    show "" "==============================================================" "Shrugbit setup code: $SHOWN (works once)" "$1" "==============================================================" ""
  }
  grep -q Shrugbit-SETUP "$P/root/.profile" 2>/dev/null || echo 'if [ -r /root/Shrugbit-SETUP.txt ]; then cat /root/Shrugbit-SETUP.txt; fi' >> "$P/root/.profile"
  note "Installing (10 to 15 minutes). Then open https://$HOST/setup and type the code."
  log "Server name: $HOST"

  # The answer model by memory: none on 2 GB, qwen3:1.7b on 4 GB, granite4:tiny-h on 8 GB or more.
  MEM=$(awk '/^MemTotal:/ { print $2; exit }' "$P/proc/meminfo" 2>/dev/null || true)
  case "$MEM" in ''|*[!0-9]*) MEM=0 ;; esac
  MODEL=""
  [ "$MEM" -lt 3000000 ] || MODEL=qwen3:1.7b
  [ "$MEM" -lt 7000000 ] || MODEL=granite4:tiny-h

  # Docker from its own signed apt repository (no installer script piped to a shell).
  if ! docker compose version >/dev/null 2>&1; then
    log "Installing Docker"
    . "$P/etc/os-release"
    case "${ID:-}" in ubuntu|debian) ;; *) stop "this setup needs Ubuntu or Debian (found ${ID:-unknown})" ;; esac
    export DEBIAN_FRONTEND=noninteractive
    apt_refresh
    apt-get install -y -q ca-certificates curl
    install -m 0755 -d "$P/etc/apt/keyrings"
    curl -fsSL --proto '=https' --tlsv1.2 -o "$P/etc/apt/keyrings/docker.asc" "https://download.docker.com/linux/$ID/gpg"
    chmod a+r "$P/etc/apt/keyrings/docker.asc"
    echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/$ID ${VERSION_CODENAME:-} stable" > "$P/etc/apt/sources.list.d/docker.list"
    chmod 644 "$P/etc/apt/sources.list.d/docker.list"
    apt_refresh
    apt-get install -y -q docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    docker compose version >/dev/null 2>&1 || stop "Docker did not install"
  fi

  # The release, refused unless it matches the checksum.
  mkdir -p "$P/opt"
  W=$(mktemp -d "$P/root/.shrugbit-rel.XXXXXX") || stop "could not make a private folder in /root"  # 0700, fresh, removed on exit
  TGZ="$W/release.tar.gz"
  if [ -n "$LOCAL" ]; then
    local_release  # again just before use; the checksum is of the copy
    cp -- "$P$REL" "$TGZ" || stop "could not copy $REL"
  else
    log "Fetching $REL"
    curl -fsSL --proto '=https' --proto-redir '=https' --tlsv1.2 --retry 3 -o "$TGZ" "$REL" || stop "could not download the release"
  fi
  GOT=$(sha256sum "$TGZ" | cut -d' ' -f1)
  if [ "$GOT" != "$SHA" ]; then stop "the release's checksum does not match (expected $SHA, got $GOT); nothing was installed"; fi
  NEW="$P/opt/shrugbit.new"
  rm -rf "$NEW" && mkdir -p "$NEW"
  tar -xzf "$TGZ" -C "$NEW" --strip-components=1 || stop "the release archive could not be opened"
  [ -f "$NEW/deploy/docker-compose.yml" ] || stop "the release has no deploy kit"
  rm -rf "$P/opt/shrugbit" && mv "$NEW" "$P/opt/shrugbit"

  # The machine itself, before anything starts (a firewall that did not come up stops here).
  [ -f "$P/opt/shrugbit/deploy/harden-host.sh" ] || stop "the release has no hardening script"
  SHRUGBIT_SANDBOX="$P" sh "$P/opt/shrugbit/deploy/harden-host.sh" || stop "the machine could not be locked down"

  # Settings for Compose: the name, the model, and only the hash of the setup code.
  printf 'SHRUGBIT_DOMAIN=%s\nSHRUGBIT_NOTES_MODEL=%s\nSHRUGBIT_SETUP_CODE_SHA256=%s\n' "$HOST" "$MODEL" "$CODE_SHA" > "$P/opt/shrugbit/deploy/.env"
  chmod 600 "$P/opt/shrugbit/deploy/.env"

  cd "$P/opt/shrugbit/deploy"
  log "Building Shrugbit"
  docker compose build || stop "Shrugbit did not build"
  docker compose up -d ollama || stop "the model server did not start"
  i=0
  until docker compose exec -T ollama ollama list >/dev/null 2>&1; do
    i=$((i + 1)); [ "$i" -lt 60 ] || stop "the model server did not answer"; sleep 2
  done
  for m in embeddinggemma:300m-qat-q8_0 $MODEL; do
    docker compose exec -T ollama ollama pull "$m" || docker compose exec -T ollama ollama pull "$m" || log "WARNING: could not pull $m; notes wait unsorted (held back) until it is there"
  done
  docker compose up -d || stop "Shrugbit did not start"
  systemctl start shrugbit-close-watch 2>/dev/null || true
  note "Ready: open https://$HOST/setup and type the code."
  log "Ready: https://$HOST/setup"

  # Wait for setup in the background (to the setup log), so this script ends now. Tests set short limits.
  WAIT="${SHRUGBIT_SETUP_WAIT_SECONDS:-2592000}"; [ -z "$P" ] || WAIT="${SHRUGBIT_SETUP_WAIT_SECONDS:-0}"
  POLL="${SHRUGBIT_SETUP_POLL_SECONDS:-30}"
  case "$WAIT$POLL" in *[!0-9]*) WAIT=2592000; POLL=30 ;; esac
  [ "$POLL" -gt 0 ] || POLL=30
  mkdir -p "$P/var/log"
  ( after_setup ) < /dev/null >> "$P/var/log/shrugbit-setup.log" 2>&1 &
}

[ "${SHRUGBIT_SETUP_LIB:-}" = 1 ] || main "$@"
