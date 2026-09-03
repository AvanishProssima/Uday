# R5 (P3) — poke relocate_user's region labels miss ap-southeast-2 (missed consumer)

**Finding (Spec axis, missing):** the PR body's consumer classification says
"poke/regions.ts display switches" — done — but the sweep missed one
consumer of region display strings:
`front/lib/api/poke/plugins/global/relocate_user.ts:36-38` builds its
`newRegion` enum labels with its own ternary:

  `region === "us-central1" ? "US (us-central1)" : "Europe (europe-west1)"`

The enum VALUES are total (`mapToEnumValues(SUPPORTED_REGIONS, ...)`), but
under the flip `ap-southeast-2` renders as **"Europe (europe-west1)"** in
the poke action dropdown — a mislabel on an engineering-only tool, cosmetic
severity, but exactly the missed-consumer class the ~55-file sweep exists
for. The final raw `us-central1` ternary in poke.

**Fix (GEN1 — reuse the canonical display map):** `getRegionDisplay` from
`@app/lib/poke/regions` is the single source the PR introduced and every
other poke surface already uses (PokeRegionDropdown, PokeNavbar,
DashboardPage, WorkspacePage, and the sibling plugin
`create_workspace.ts` — proving the import path works from
`front/lib/api/poke/plugins/global/`). Replace the ternary:

  `label: getRegionDisplay(region)`

Labels become 🇪🇺 EU / 🇺🇸 US / 🇦🇺 AU — consistent with the rest of poke;
enum values untouched.

**Verification:** tsgo green; biome clean; `grep -rn '"us-central1"'
front/lib/api/poke` → 0 non-test hits after the fix (the ternary was the
last).
