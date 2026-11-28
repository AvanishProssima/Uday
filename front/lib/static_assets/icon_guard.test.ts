import {
  DROID_AVATAR_FILES,
  SPIRIT_AVATAR_FILES,
} from "@app/components/agent_builder/settings/avatar_picker/types";
import {
  findUpstreamArtwork,
  PROTECTED_ICON_ASSETS,
  verifyProtectedAssets,
} from "@app/lib/static_assets/icon_guard";
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

const TEST_DIR: string =
  typeof import.meta.dirname === "string"
    ? import.meta.dirname
    : path.dirname(decodeURIComponent(new URL(import.meta.url).pathname));
const FRONT_ROOT = path.resolve(TEST_DIR, "..", "..");
const FRONT_PUBLIC = path.join(FRONT_ROOT, "public");
const REPO_ROOT = path.resolve(FRONT_ROOT, "..");
const MARKETING_PUBLIC = path.join(REPO_ROOT, "marketing", "public");

describe("icon guard — user-visible artwork layer (dust removal, icons leg)", () => {
  it("every pinned icon/avatar asset exists with the pinned bytes (front public root)", () => {
    const violations = verifyProtectedAssets(FRONT_PUBLIC);
    expect(
      violations.map((v) => `${v.path} ${v.kind}`),
      "icon/avatar artwork changed or missing — if intentional, regenerate " +
        "the pins in the same change (see icon_guard.ts header)"
    ).toEqual([]);
  });

  it("the marketing public mirror serves the same pinned artwork", () => {
    const violations = verifyProtectedAssets(MARKETING_PUBLIC).filter(
      (v) => v.kind === "changed" || !v.path.startsWith("favicon")
    );
    expect(
      violations.map((v) => `${v.path} ${v.kind}`),
      "marketing/public icon copy drifted from front/public — resync it"
    ).toEqual([]);
  });

  it("no file under either public root carries known upstream artwork bytes", () => {
    const hits = [
      ...findUpstreamArtwork(FRONT_PUBLIC),
      ...findUpstreamArtwork(MARKETING_PUBLIC),
    ];
    expect(
      hits.map((h) => h.path),
      "known upstream (Dust) artwork bytes found under a served public root"
    ).toEqual([]);
  });

  it("the avatar picker catalog matches the files on disk", () => {
    const missing = [
      ...DROID_AVATAR_FILES.map((f) => `static/droidavatar/${f}`),
      ...SPIRIT_AVATAR_FILES.map((f) => `static/spiritavatar/${f}`),
    ].filter((rel) => !fs.existsSync(path.join(FRONT_PUBLIC, rel)));
    expect(missing).toEqual([]);
    // every shipped avatar file is pinned
    const pinned = new Set(PROTECTED_ICON_ASSETS.map((p) => p.path));
    const unpinned = [
      ...fs
        .readdirSync(path.join(FRONT_PUBLIC, "static", "droidavatar"))
        .map((f) => `static/droidavatar/${f}`),
      ...fs
        .readdirSync(path.join(FRONT_PUBLIC, "static", "spiritavatar"))
        .map((f) => `static/spiritavatar/${f}`),
    ].filter((rel) => !pinned.has(rel));
    expect(unpinned).toEqual([]);
  });
});
