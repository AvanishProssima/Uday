#!/usr/bin/env python3
"""Uday rebrand audit (Phase 2): zero-tolerance "dust" scan of tracked files.

Phase 1 audited user-visible strings against a documented keep-list. Phase 2
renamed the remaining internal identifiers (env vars, npm scope, code symbols,
wire types, ECR namespace, DB names); this audit is zero-tolerance:

  - every tracked PATH must be free of dust/Dust/DUST
  - every tracked TEXT file must be free of dust (any case) after stripping
    base64 data payloads (embedded raster art carries random byte collisions
    that are image data, not brand strings)

Documented exceptions, each with its reason: excluded() for whole files and
paths, ALLOWED_LITERALS for exact strings allowed in exactly one file. The
list has grown well past the three original entries (dated compat artifacts,
self-referential files, documents about the upstream project), so those two
are the source of truth, not this docstring.

Skipped entirely since the first audit:
  AGENTS.md    ops history; names live resources as they exist today
  LICENSE*     MIT attribution text
  .scratch/**  planning/ops history (recommended follow-up: untrack entirely)

Usage: scripts/audit-uday-rebrand.py [repo-root]
Exit 0 = clean; exit 1 = stragglers found (printed).

This audit gates CI (.github/workflows/brand-audit.yml), so it must exit 0
on a healthy tree: every deliberate mention needs an entry in excluded() or
ALLOWED_LITERALS, with its reason — and the inverse holds too: an entry whose
literal no longer occurs in its file fails as stale, so a dead allowance
cannot linger unnoticed (e.g. after the cutover removes the dust/* repos).
"""
from __future__ import annotations

import re
import subprocess
import sys
from pathlib import Path

BASE64_SPAN = re.compile(r"base64,[A-Za-z0-9+/=]{8,}")
DUST = re.compile(r"dust", re.IGNORECASE)
# The English word family inDUSTRy contains the byte sequence; strip it
# before matching so correctly-spelled prose/paths are not stragglers. (The
# rebrand must never rename this family — the round-1 review repaired it to
# its correct spelling on purpose.)
INDUSTRY_FAMILY = re.compile(r"industr\w*", re.IGNORECASE)

# Exact strings allowed in exactly one file each. Scoped to the literal on
# purpose: a whole-file exemption for a prompt the model reads, or for the
# Terraform file that holds most of production's env config, would also hide
# a reference introduced anywhere else in that file.
ALLOWED_LITERALS: dict[str, tuple[str, ...]] = {
    # THE ONE SANCTIONED MENTION: the @help prompt's non-affiliation rule
    # names the competitor product once, deliberately (brand-guard allowlist,
    # #412). Reword that sentence and this audit fails until the entry is
    # updated on purpose.
    "front/lib/api/assistant/global_agents/configurations/helper_prompt.ts": (
        "(such as Dust)",
    ),
    # LEGACY COMPAT: our own pre-rebrand ECR repositories, still pulled by
    # live task definitions — not the upstream company. UDAY_REBRAND_CUTOVER.md
    # step 9 removes the repos and, with them, these strings and this entry.
    "infra/aws/ecs_app.tf": ('"dust/${basename(repo)}"', "dust/*"),
}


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
        # Rebrand compat window: the populate script emits pre-rebrand DUST_*
        # secret-key aliases so pre-rebrand task defs keep launching until the
        # cutover completes. REMOVE together with add_legacy_aliases() (see
        # infra/aws/scripts/populate_d2_secrets.sh) per UDAY_REBRAND_CUTOVER.md
        # step 9, then remove this exception.
        or path == "infra/aws/scripts/populate_d2_secrets.sh"
        # Dated compat artifacts, per UDAY_REBRAND_CUTOVER.md: the guarded
        # migrations carry the dust_project→uday_project value backfills and
        # the wire-type backfill script carries the vnd.dust search patterns
        # it exists to rewrite. Both stay until the cutover completes; the
        # backfill script can then be deleted outright.
        or path
        in {
            "front/migrations/post-deploy/20261023000000_rename_rebrand_legacy_identifiers.sql",
            "connectors/migrations/post-deploy/20261023000000_rename_rebrand_legacy_identifiers.sql",
            "front/scripts/backfill_uday_wire_types.ts",
        }
        # Personal identities that happen to contain the byte sequence —
        # not the brand; renaming would falsify real people's handles.
        or path in {".authors", "marketing/components/home/content/shared/team.ts"}
        # LEGACY COMPAT: ecr.tf keeps the pre-rebrand dust/* namespace in TF
        # so live task defs keep their pull source until the cutover completes
        # (UDAY_REBRAND_CUTOVER.md step 9 removes the repos + this exception).
        or path == "infra/aws/ecr.tf"
        # NOTE: .github/ is NOT excluded — CI config is audited like any other
        # path. It used to be skipped because four workflows pointed at an
        # external organization's Docker action, CODEOWNERS named that
        # organization's review teams, and two files linked its Notion pages;
        # all three are gone (the action is vendored under
        # .github/actions/postgresql), so a reference to that organization
        # reintroduced in CI config now fails this audit.
        # HOST-LEVEL paths: start-local.sh navigates this machine's actual
        # home directory (~/dust) and its systemd units — out of rebrand
        # scope until the homedir itself is renamed (UDAY_REBRAND_CUTOVER.md
        # does not cover host naming).
        or path == "start-local.sh"
        or path == "core/vendor/eventsource-client/LICENSE.txt"
        # Applied-migration FILENAMES are bookkeeping keys (Umzug/pg-schema-diff
        # track applied migrations by name) and must never be renamed — their
        # content is rebranded, the historical names are not.
        or (
            path.startswith(("front/migrations/", "connectors/migrations/"))
            and "dust" in path.rsplit("/", 1)[-1].lower()
        )
        # SELF-REFERENTIAL rebrand documentation: the icon guard records the
        # artwork-swap history (the 2026-11-25 dust.tt → self-hosted URL heal
        # can't be described without naming what was healed from) and its
        # tests name the removal legs — branding_guard precedent, cited in
        # that file's own header.
        or path in {
            "front/lib/static_assets/icon_guard.ts",
            "front/lib/static_assets/icon_guard.test.ts",
        }
        # SELF-REFERENTIAL tripwire: the brand guard must spell the pattern it
        # exists to detect, and its tests feed it sample violations.
        or path in {
            "front/lib/api/assistant/branding_guard.ts",
            "front/lib/api/assistant/branding_guard.test.ts",
        }
        # Change reports are engineering documents about work derived from the
        # upstream project: naming it is their subject matter, not residue.
        or path.startswith("change-reports/")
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
    stale: list[tuple[str, str]] = []
    for raw in tracked(root):
        rel = raw.decode("utf-8", "replace")
        if excluded(rel):
            continue
        if DUST.search(INDUSTRY_FAMILY.sub("", rel)):
            stragglers.append((rel, "PATH"))
            continue
        target = root / rel
        if target.is_dir():
            continue  # tracked symlink-to-directory entry
        blob = target.read_bytes()
        if b"\0" in blob:
            continue  # binary asset
        text = blob.decode("utf-8", "replace")
        for allowed in ALLOWED_LITERALS.get(rel, ()):
            if allowed in text:
                text = text.replace(allowed, "")
            else:
                stale.append((rel, allowed))
        cleaned = BASE64_SPAN.sub("base64,", INDUSTRY_FAMILY.sub("", text))
        for i, line in enumerate(cleaned.splitlines(), 1):
            if DUST.search(line):
                stragglers.append((rel, f"line {i}"))
                break
    if stragglers:
        print(f"FAIL: {len(stragglers)} straggler(s):")
        for path, where in stragglers[:80]:
            print(f"  {path}: {where}")
        return 1
    if stale:
        print(f"FAIL: {len(stale)} stale ALLOWED_LITERALS entry/entries (literal no longer present — remove the entry):")
        for path, allowed in stale:
            print(f"  {path}: {allowed!r}")
        return 1
    print("OK: zero dust in tracked paths and content (documented exceptions only)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
