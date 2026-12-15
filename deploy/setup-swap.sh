#!/usr/bin/env bash
# Create a 2G swapfile and set swappiness. Idempotent; run as root.
set -euo pipefail

SWAPFILE=/swapfile

if swapon --show=NAME --noheadings | grep -qx "$SWAPFILE"; then
  echo "$SWAPFILE already active; nothing to do."
  exit 0
fi

if [ ! -f "$SWAPFILE" ]; then
  fallocate -l 2G "$SWAPFILE"
fi
chmod 600 "$SWAPFILE"
mkswap "$SWAPFILE"
swapon "$SWAPFILE"

grep -qE "^$SWAPFILE[[:space:]]" /etc/fstab || \
  echo "$SWAPFILE none swap sw 0 0" >> /etc/fstab

echo "vm.swappiness=10" > /etc/sysctl.d/99-swap.conf
sysctl -p /etc/sysctl.d/99-swap.conf

echo "Swap enabled:"
swapon --show
