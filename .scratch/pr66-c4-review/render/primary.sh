#!/bin/bash
# Phase C4 — Qdrant node bootstrap (primary). Rendered per-node by
# qdrant.tf (templatefile); replaces the instance on change
# (user_data_replace_on_change) — pinned IPs + retained EBS volumes keep the
# cluster re-formable. Idempotent: safe across reboots and re-attachments.
#
# FAIL-CLOSED ON THE DATA VOLUME: the aws_volume_attachment is a separate
# post-instance resource, so this script can run BEFORE the gp3 volume is
# attached. Qdrant must never start on the disposable 8-GB root disk — the
# script refuses to install/start anything Qdrant-related until findmnt proves
# the EXPECTED volume (matched by EBS volume ID -> NVMe serial) is mounted at
# /qdrant/storage, and the systemd unit re-checks the mount before every
# start (RequiresMountsFor + ExecStartPre findmnt).
#
# Plain $VAR and $(...) stay literal (HCL templates only touch the
# dollar-brace form); the placeholders in that form are Terraform-injected:
# role, api_key, qdrant_image, qdrant_uri, qdrant_bootstrap, volume_id,
# tls_ca_pem, tls_cert_pem, tls_key_pem.
set -euxo pipefail

# ---------------------------------------------------------------------------
# (1) Docker engine from the AL2023 repos — installed FIRST so that a failed
# volume gate (below) still leaves a debuggable node (SSM in, rerun this
# script after fixing the attachment) without redoing the dnf work.
# ---------------------------------------------------------------------------
dnf install -y docker
systemctl enable --now docker

# ---------------------------------------------------------------------------
# (2) Data volume: find the EXACT expected EBS volume, format once, mount by
# LABEL, then hard-gate on findmnt.
#
# Identity, not structure: Nitro NVMe device names are not stable
# (docs.aws.amazon.com/ebs/latest/userguide/identify-nvme-ebs-device.html),
# so the disk is identified by its NVMe serial number, which AWS sets to the
# EBS volume ID with the hyphen removed ("vol-0abc..." -> serial "vol0abc...").
# A RE-ATTACHED volume (post instance replacement) is therefore recognised by
# its volume ID, and a volume that belongs to a different resource can never
# be picked up. Waits up to ~7.5 min: the attachment resource is created
# after the instance and can race cloud-init.
# ---------------------------------------------------------------------------
expected_serial="$(printf '%s' 'vol-0primary0000000001' | tr -d '[:space:]-' | tr '[:upper:]' '[:lower:]')"

nvme_serial() {
  # lsblk SERIAL is the AWS-documented read; /sys fallback covers odd udev states.
  # ($$-prefixed braces below are HCL-escaped bash parameter expansion.)
  local s
  s="$(lsblk -nrpo SERIAL "$1" 2>/dev/null || true)"
  if [ -z "$s" ] && [ -r "/sys/block/${1##*/}/serial" ]; then
    s="$(cat "/sys/block/${1##*/}/serial")"
  fi
  printf '%s' "$s" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]'
}

DATA_DEV=""
for _try in $(seq 1 90); do
  for d in /dev/nvme*n1; do
    [ -b "$d" ] || continue
    if [ "$(nvme_serial "$d")" = "$expected_serial" ]; then
      DATA_DEV="$d"
      break
    fi
  done
  [ -n "$DATA_DEV" ] && break
  sleep 5
done

if [ -z "$DATA_DEV" ]; then
  echo "C4-BOOTSTRAP-FATAL: expected EBS volume vol-0primary0000000001 (serial ${expected_serial}) not attached after ~450s; refusing to configure or start Qdrant on the root disk. Fix the attachment and rerun: sudo bash /var/lib/cloud/instance/user-data.txt" >&2
  exit 1
fi

# Format ONCE: only when the device carries no filesystem (blkid empty). A
# re-attached volume keeps its XFS and its LABEL — never re-formatted.
if ! blkid "$DATA_DEV" | grep -q TYPE=; then
  mkfs.xfs -L qdrant-storage "$DATA_DEV"
fi

mkdir -p /qdrant/storage
if ! grep -q '^LABEL=qdrant-storage' /etc/fstab; then
  echo 'LABEL=qdrant-storage /qdrant/storage xfs defaults,nofail 0 2' >> /etc/fstab
fi
mount -L qdrant-storage /qdrant/storage || true
if ! findmnt /qdrant/storage >/dev/null 2>&1; then
  mount -a || true
fi
if ! findmnt /qdrant/storage >/dev/null 2>&1; then
  echo "C4-BOOTSTRAP-FATAL: /qdrant/storage (volume vol-0primary0000000001 on ${DATA_DEV}) did not mount; refusing to start Qdrant. Inspect: lsblk, blkid ${DATA_DEV}, findmnt /qdrant/storage" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# (3) Secrets: API key + TLS material (0600, root-only) — consumed via
# docker --env-file and the read-only /qdrant/tls mount. The API key is
# TF-injected (TF_VAR_qdrant_api_key) and the TLS keys are TF-generated;
# all of it is therefore also present in user_data / tfstate — see the
# qdrant.tf header disclosure + README C4 rotation path.
#
# TLS EVERYWHERE, from boot (epic #1 gate):
#   - QDRANT__SERVICE__ENABLE_TLS       -> https on REST 6333 + gRPC 6334
#   - QDRANT__CLUSTER__P2P__ENABLE_TLS  -> TLS on the 6335 peer channel
#   - QDRANT__SERVICE__ENFORCE_INTERNAL_AUTH -> api-key verified on p2p too
#   - QDRANT__TLS__{CERT,KEY,CA_CERT}   -> per-node leaf + internal CA
# ENFORCE_INTERNAL_AUTH is safe to set at CREATION on a fresh cluster (the
# "enable after a rolling upgrade" caveat applies to existing clusters only).
#
# ROTATION CONSTRAINT (single key, no dual-key window): Qdrant v1.18.3 has
# NO alt/secondary api key (config.yaml exposes only api_key /
# read_only_api_key / jwt_rbac / enforce_internal_auth), and peers forward
# the REGULAR api key on internal requests. With internal auth enforced, a
# mixed-key cluster (one node new, one old) REJECTS each other's internal
# traffic. Therefore api-key and CA rotations are NOT one-node-at-a-time
# operations: run them as a full-cluster restart (both nodes, seconds
# apart) and expect Raft writes to stall for that brief window (2-node
# quorum = both). Leaf-cert rotation signed by the SAME CA stays staged-
# safe (peers verify against the unchanged ca.pem). See README C4.
# ---------------------------------------------------------------------------
install -d -m 0750 -o root -g root /etc/qdrant
install -d -m 0750 -o root -g root /etc/qdrant/tls
cat > /etc/qdrant/qdrant.env <<'ENVEOF'
QDRANT__SERVICE__API_KEY=REDACTEDKEY
QDRANT__SERVICE__ENABLE_TLS=true
QDRANT__SERVICE__ENFORCE_INTERNAL_AUTH=true
QDRANT__CLUSTER__P2P__ENABLE_TLS=true
QDRANT__TLS__CERT=/qdrant/tls/cert.pem
QDRANT__TLS__KEY=/qdrant/tls/key.pem
QDRANT__TLS__CA_CERT=/qdrant/tls/ca.pem
ENVEOF
chown root:root /etc/qdrant/qdrant.env
chmod 0600 /etc/qdrant/qdrant.env

cat > /etc/qdrant/tls/ca.pem <<'CAEOF'
CAPEM
CAEOF
cat > /etc/qdrant/tls/cert.pem <<'CERTEOF'
CERTPEM
CERTEOF
cat > /etc/qdrant/tls/key.pem <<'KEYEOF'
KEYPEM
KEYEOF
chown root:root /etc/qdrant/tls/*.pem
chmod 0644 /etc/qdrant/tls/ca.pem /etc/qdrant/tls/cert.pem
chmod 0600 /etc/qdrant/tls/key.pem

# ---------------------------------------------------------------------------
# (4) systemd unit running the container in the FOREGROUND (Restart=always
# recovers from image-pull failures through the NAT and from crashes).
# Host networking: dedicated one-container node, advertised gossip URI = the
# pinned host IP, no docker-bridge DNAT in the Raft path; the SG gates the
# ports. --ulimit mirrors the compose nofile 64000; ./qdrant --uri/--bootstrap
# mirror the compose cluster flags.
#
# MOUNT GUARDS (fail-closed, belt and braces beyond the script gate above):
#   - RequiresMountsFor=/qdrant/storage orders the unit after the mount unit
#     (fstab-generated) and fails activation if the mount is down — a reboot
#     into a missing volume leaves Qdrant inactive, never on the root disk.
#   - ExecStartPre findmnt is the final check at every (re)start: if
#     /qdrant/storage is not a mountpoint, the start aborts.
# ---------------------------------------------------------------------------
cat > /etc/systemd/system/qdrant.service <<UNITEOF
[Unit]
Description=Qdrant vector database node (primary, Phase C4)
Requires=docker.service
RequiresMountsFor=/qdrant/storage
After=docker.service network-online.target
Wants=network-online.target

[Service]
Restart=always
RestartSec=5
ExecStartPre=/usr/bin/findmnt /qdrant/storage
ExecStartPre=-/usr/bin/docker rm -f qdrant
ExecStart=/usr/bin/docker run --name qdrant \
  --network host \
  --ulimit nofile=64000:64000 \
  --env-file /etc/qdrant/qdrant.env \
  -e QDRANT__CLUSTER__ENABLED=true \
  -v /qdrant/storage:/qdrant/storage \
  -v /etc/qdrant/tls:/qdrant/tls:ro \
  qdrant/qdrant:v1.18.3 \
  ./qdrant  --uri https://10.42.32.100:6335
ExecStop=/usr/bin/docker stop -t 30 qdrant
TimeoutStartSec=0

[Install]
WantedBy=multi-user.target
UNITEOF

systemctl daemon-reload
systemctl enable qdrant
# start (not --now) then tolerate an initial pull failure: the unit's
# Restart=always keeps retrying, so a flaky first pull self-heals. (If the
# volume vanished between the gate above and this point, the unit's own
# RequiresMountsFor/ExecStartPre guards keep it inactive instead.)
systemctl restart qdrant || true

echo "C4-BOOTSTRAP-DONE (primary, volume vol-0primary0000000001 on ${DATA_DEV})" >&2
