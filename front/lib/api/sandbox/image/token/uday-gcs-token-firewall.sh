#!/bin/bash
set -euo pipefail

# Keep the root-owned token broker inaccessible to the untrusted workload uid even when
# dev-unrestricted egress tears down the regular uday-egress nftables table. The lock and
# existence checks make concurrent lifecycle/mount setup calls converge without a gap.
/usr/bin/install -d -o root -g root -m 700 /run/uday-gcs
exec 9>/run/uday-gcs/firewall.lock
/usr/bin/flock -x 9

if ! /usr/sbin/nft list table ip uday-gcs-token >/dev/null 2>&1; then
  /usr/sbin/nft add table ip uday-gcs-token
fi
if ! /usr/sbin/nft list chain ip uday-gcs-token filter_output >/dev/null 2>&1; then
  /usr/sbin/nft add chain ip uday-gcs-token filter_output '{ type filter hook output priority 0 ; policy accept ; }'
fi
rules="$(/usr/sbin/nft list chain ip uday-gcs-token filter_output 2>/dev/null || true)"
if ! /usr/bin/grep -Fq 'meta skuid 1003 ip daddr 127.0.0.0/8 tcp dport 987 drop' <<<"$rules"; then
  /usr/sbin/nft add rule ip uday-gcs-token filter_output meta skuid 1003 ip daddr 127.0.0.0/8 tcp dport 987 drop
fi
