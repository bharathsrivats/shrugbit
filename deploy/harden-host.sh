#!/bin/sh
# The machine itself, run once by setup-server.sh before Shrugbit starts (2026-10-31). Nothing reachable but 80 and 443 (and SSH,
# keys only, if this server has a key to use it with). No core dumps and no swap, so what an open vault holds in memory is not
# written to a disk. Security updates by themselves. Any firewall step that fails stops everything: a server that might be open
# is not one to put a vault on. Asks no outside host anything but the system's own package mirror.
set -eu
umask 022
P="${SHRUGBIT_SANDBOX:-}"  # tests only: every file below lives under this folder
log() { echo "$*"; }
stop() { echo "STOPPED: $*"; exit 1; }

export DEBIAN_FRONTEND=noninteractive
apt-get install -y -q ufw unattended-upgrades || stop "the firewall could not be installed"
HAS_KEY=""
for k in "$P"/root/.ssh/authorized_keys "$P"/home/*/.ssh/authorized_keys; do if [ -s "$k" ]; then HAS_KEY=1; fi; done
ufw --force reset >/dev/null || stop "the firewall could not be set"
ufw default deny incoming >/dev/null || stop "the firewall could not be set"
ufw default allow outgoing >/dev/null || stop "the firewall could not be set"
ufw allow 80/tcp >/dev/null || stop "the firewall could not be set"
ufw allow 443/tcp >/dev/null || stop "the firewall could not be set"
if [ -n "$HAS_KEY" ]; then
  ufw limit 22/tcp >/dev/null || stop "the firewall could not be set"
  mkdir -p "$P/etc/ssh/sshd_config.d"
  printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > "$P/etc/ssh/sshd_config.d/10-shrugbit.conf"
  chmod 644 "$P/etc/ssh/sshd_config.d/10-shrugbit.conf"
  if command -v systemctl >/dev/null; then systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true; fi
  log "SSH: keys only"
else
  log "SSH: closed (this server has no SSH key; use the provider's console)"
fi
ufw --force enable >/dev/null || stop "the firewall did not start"
ufw status | grep -q '^Status: active' || stop "the firewall did not start"
# Ubuntu's crash reporter sets the core dump settings back at every boot, and writes crash files holding a program's memory. Off, so the settings below last.
if [ -f "$P/etc/default/apport" ]; then sed -i.shrugbit-bak 's/^enabled=.*/enabled=0/' "$P/etc/default/apport"; fi
if command -v systemctl >/dev/null; then systemctl disable --now apport >/dev/null 2>&1 || true; fi
mkdir -p "$P/etc/sysctl.d"
printf 'kernel.yama.ptrace_scope=2\nfs.suid_dumpable=0\nkernel.core_pattern=|/bin/false\nkernel.dmesg_restrict=1\nvm.swappiness=0\n' > "$P/etc/sysctl.d/90-shrugbit.conf"
chmod 644 "$P/etc/sysctl.d/90-shrugbit.conf"
sysctl -q --load "$P/etc/sysctl.d/90-shrugbit.conf" >/dev/null 2>&1 || log "WARNING: some kernel settings did not apply; verify-server.sh says which"
swapoff -a 2>/dev/null || true
if [ -f "$P/etc/fstab" ]; then sed -i.shrugbit-bak '/[[:space:]]swap[[:space:]]/s/^/#/' "$P/etc/fstab"; fi
mkdir -p "$P/etc/apt/apt.conf.d"
printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > "$P/etc/apt/apt.conf.d/20auto-upgrades"
chmod 644 "$P/etc/apt/apt.conf.d/20auto-upgrades"
# From the next restart, the kernel zeroes memory as it is freed, including its own buffers. Until then close-watch.sh overwrites what is free when the vault closes.
if [ -d "$P/etc/default/grub.d" ] || command -v update-grub >/dev/null; then
  mkdir -p "$P/etc/default/grub.d"
  printf 'GRUB_CMDLINE_LINUX_DEFAULT="$GRUB_CMDLINE_LINUX_DEFAULT init_on_free=1"\n' > "$P/etc/default/grub.d/90-shrugbit.cfg"
  chmod 644 "$P/etc/default/grub.d/90-shrugbit.cfg"
  if command -v update-grub >/dev/null; then update-grub >/dev/null 2>&1 || log "WARNING: the kernel setting was not applied; verify-server.sh will say"; fi
fi
# When the vault closes, what other programs saw of it goes too (close-watch.sh).
mkdir -p "$P/etc/systemd/system"
cat > "$P/etc/systemd/system/shrugbit-close-watch.service" <<'UNIT'
[Unit]
Description=Clear memory when the Shrugbit vault closes
After=docker.service
Requires=docker.service
StartLimitIntervalSec=0

[Service]
ExecStart=/bin/sh /opt/shrugbit/deploy/close-watch.sh
Restart=always
RestartSec=2

[Install]
WantedBy=multi-user.target
UNIT
chmod 644 "$P/etc/systemd/system/shrugbit-close-watch.service"
if command -v systemctl >/dev/null; then systemctl daemon-reload && systemctl enable shrugbit-close-watch >/dev/null 2>&1 || log "WARNING: the close watcher was not enabled; verify-server.sh will say"; fi
log "Firewall on: 80 and 443 open${HAS_KEY:+, and 22}; everything else closed"
