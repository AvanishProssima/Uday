import {
  contrastRatio,
  contrastWithWhite,
  type DesignTokenTheme,
  loadDesignTokens,
  loadSparkleBlueTable,
} from "@app/lib/design_tokens/tokens_contrast";
import path from "path";
import { describe, expect, it } from "vitest";

// import.meta.dirname (typed by @types/node) is shimmed by vitest to the
// real filesystem path in every test environment (node and jsdom).
const TEST_DIR: string =
  typeof import.meta.dirname === "string"
    ? import.meta.dirname
    : path.dirname(decodeURIComponent(new URL(import.meta.url).pathname));
const REPO_ROOT = path.resolve(TEST_DIR, "..", "..", "..");
const TOKENS_FILE = path.join(
  REPO_ROOT,
  "sparkle",
  "src",
  "styles",
  "tokens.css"
);

// WCAG 2.1 level AA for normal-size text.
const AA_NORMAL_TEXT = 4.5;

const tokens = loadDesignTokens(TOKENS_FILE);

// Token on token: text colour on the surface it is used on.
const textOnSurface: Array<{
  theme: DesignTokenTheme;
  text: string;
  surface: string;
}> = [
  // primary text
  { theme: "light", text: "foreground", surface: "background" },
  { theme: "light", text: "foreground", surface: "panel-background" },
  { theme: "light", text: "foreground", surface: "app-background" },
  { theme: "dark", text: "foreground", surface: "background" },
  { theme: "dark", text: "foreground", surface: "panel-background" },
  { theme: "dark", text: "foreground", surface: "app-background" },
  { theme: "dark", text: "foreground", surface: "muted-background" },
  { theme: "dark", text: "foreground", surface: "modal-background" },
  // secondary text
  { theme: "light", text: "muted-foreground", surface: "background" },
  { theme: "light", text: "muted-foreground", surface: "panel-background" },
  { theme: "light", text: "muted-foreground", surface: "muted-background" },
  { theme: "dark", text: "muted-foreground", surface: "background" },
  { theme: "dark", text: "muted-foreground", surface: "panel-background" },
  { theme: "dark", text: "muted-foreground", surface: "muted-background" },
  { theme: "dark", text: "muted-foreground", surface: "modal-background" },
  // links and accent text
  { theme: "light", text: "highlight-500", surface: "background" },
  { theme: "light", text: "highlight-500", surface: "panel-background" },
  { theme: "light", text: "highlight-500", surface: "muted-background" },
  { theme: "dark", text: "highlight-500", surface: "background" },
  { theme: "dark", text: "highlight-500", surface: "panel-background" },
  { theme: "dark", text: "highlight-500", surface: "muted-background" },
  { theme: "dark", text: "highlight-500", surface: "modal-background" },
];

// The accent steps that carry a white label: the highlight Button and
// Counter gradient stops, and the step badge.
const actionFills: Array<{ theme: DesignTokenTheme; fill: string }> = [
  { theme: "light", fill: "highlight-400" },
  { theme: "light", fill: "highlight-500" },
  { theme: "dark", fill: "blue-600" },
  { theme: "dark", fill: "blue-700" },
];

describe("design tokens — text contrast (WCAG AA)", () => {
  it.each(textOnSurface)("$theme: `$text` on `$surface`", ({
    theme,
    text,
    surface,
  }) => {
    expect(contrastRatio(tokens, theme, text, surface)).toBeGreaterThanOrEqual(
      AA_NORMAL_TEXT
    );
  });

  it.each(actionFills)("$theme: a white label on `$fill`", ({
    theme,
    fill,
  }) => {
    expect(contrastWithWhite(tokens, theme, fill)).toBeGreaterThanOrEqual(
      AA_NORMAL_TEXT
    );
  });

  it("reads the same colours a browser renders (known values)", () => {
    // hex, alias chain and oklch all resolve to the same blue and white.
    expect(contrastWithWhite(tokens, "light", "highlight-500")).toBeCloseTo(
      5.67,
      2
    );
    expect(
      contrastRatio(tokens, "light", "foreground", "background")
    ).toBeGreaterThan(15);
  });

  it("sparkle's parallel colour table matches the token ramp it mirrors", () => {
    // A few components cannot use CSS custom properties (spinner lottie
    // colours, injected gradient styles) and read their blues from
    // sparkle/src/lib/colors.ts instead. That table is the light-theme ramp
    // by definition, so every step must equal the token it mirrors.
    const blueTable = loadSparkleBlueTable(
      path.join(REPO_ROOT, "sparkle", "src", "lib", "colors.ts")
    );
    expect(blueTable.size).toBeGreaterThan(0);
    for (const [step, value] of blueTable) {
      expect(`${step} ${value}`).toBe(
        `${step} ${tokens.light.get(`blue-${step}`)}`
      );
    }
  });
});
