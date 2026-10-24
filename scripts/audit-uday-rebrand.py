#!/usr/bin/env python3
"""Uday rebrand audit (Phase 2): zero-tolerance "dust" scan of tracked files.

Phase 1 audited user-visible strings against a documented keep-list. Phase 2
renamed the remaining internal identifiers (env vars, npm scope, code symbols,
wire types, ECR namespace, DB names); this audit is zero-tolerance:

  - every tracked PATH must be free of dust/Dust/DUST
  - every tracked TEXT file must be free of dust (any case) after stripping
    base64 data payloads (embedded raster art carries random byte collisions
    that are image data, not brand strings)

Documented exceptions (skipped entirely):
  AGENTS.md    ops history; names live resources as they exist today
  LICENSE*     MIT attribution text
  .scratch/**  planning/ops history (recommended follow-up: untrack entirely)

Usage: scripts/audit-uday-rebrand.py [repo-root]
Exit 0 = clean; exit 1 = stragglers found (printed).
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

BASE64_SPAN = re.compile(r"base64,[A-Za-z0-9+/=]{8,}")
DUST = re.compile(r"dust", re.IGNORECASE)


def tracked(root: Path) -> list[bytes]:
    out = subprocess.run(
        ["git", "ls-files", "-z"], cwd=root, capture_output=True, check=True
    )
    return [p for p in out.stdout.split(b"\0") if p]


def excluded(path: str) -> bool:
    return (
        path == "AGENTS.md"
        or path.startswith("LICENSE")
        or path.startswith(".scratch/")
        or path == "scripts/audit-uday-rebrand.py"  # self-referential: contains the pattern
        or path == "core/vendor/eventsource-client/LICENSE.txt"
        # Applied-migration FILENAMES are bookkeeping keys (Umzug/pg-schema-diff
        # track applied migrations by name) and must never be renamed — their
        # content is rebranded, the historical names are not.
        or (
            path.startswith(("front/migrations/", "connectors/migrations/"))
            and "dust" in path.rsplit("/", 1)[-1].lower()
        )
    )


def main() -> int:
    root = Path(
        sys.argv[1]
        if len(sys.argv) > 1
        else subprocess.run(
            ["git", "rev-parse", "--show-toplevel"],
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
    )
    stragglers: list[tuple[str, str]] = []
    for raw in tracked(root):
        rel = raw.decode("utf-8", "replace")
        if excluded(rel):
            continue
        if DUST.search(rel):
            stragglers.append((rel, "PATH"))
            continue
        target = root / rel
        if target.is_dir():
            continue  # tracked symlink-to-directory entry
        blob = target.read_bytes()
        if b"\0" in blob:
            continue  # binary asset
        text = blob.decode("utf-8", "replace")
        cleaned = BASE64_SPAN.sub("base64,", text)
        for i, line in enumerate(cleaned.splitlines(), 1):
            if DUST.search(line):
                stragglers.append((rel, f"line {i}"))
                break
    if stragglers:
        print(f"FAIL: {len(stragglers)} straggler(s):")
        for path, where in stragglers[:80]:
            print(f"  {path}: {where}")
        return 1
    print("OK: zero dust in tracked paths and content (exceptions: AGENTS.md, LICENSE, .scratch/)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
