# T2 — Fail-closed exact-volume bootstrap (F2, Standards P1 · Spec P1)

Blocked by: none.

## Problem
`aws_volume_attachment` is a post-instance resource → user_data can run before
attachment. Current script: structural disk discovery (first non-root
unpartitioned NVMe — unsafe, Nitro enumeration unstable), 60s wait, then WARN and
start Qdrant anyway on the 8-GB root disk. Collections would silently vanish on
replacement.

## Fix
- qdrant.tf: pass per-node `volume_id` into templatefile.
- Template: wait (~7.5 min) for the block device whose NVMe serial ==
  `vol` + volume-id-with-hyphens-removed (AWS-documented mapping, read via
  `lsblk -nrpo SERIAL`, case-insensitive).
- Found: `mkfs.xfs -L qdrant-storage` only if `blkid` shows no TYPE; fstab LABEL
  line; mount; HARD GATE `findmnt /qdrant/storage` else exit 1.
- Not found: `C4-BOOTSTRAP-FATAL` → exit 1 (no env file, no unit, no start —
  Qdrant inactive). Docker install moved BEFORE the gate so an SSM rerun
  completes quickly.
- systemd unit: `RequiresMountsFor=/qdrant/storage` ([Unit]) +
  `ExecStartPre=/usr/bin/findmnt /qdrant/storage` (first ExecStartPre).

## DoD
- Both renders pass `bash -n` (+ shellcheck if available).
- Reviewer proof (boot/reboot/replacement) documented as apply-gated DoD steps.
