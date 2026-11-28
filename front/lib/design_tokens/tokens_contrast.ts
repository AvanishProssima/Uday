import fs from "fs";

// Contrast checks over the design tokens (sparkle/src/styles/tokens.css).
// The tokens file is the single source of truth for every colour in the
// product, so the relationships that keep text readable — a label on its
// action fill, text on its surface — are asserted from it rather than
// eyeballed (see tokens_contrast.test.ts). Pure string and colour maths,
// no DOM.

export type DesignTokenTheme = "light" | "dark";

export type DesignTokens = Record<DesignTokenTheme, Map<string, string>>;

// Channels in the 0..1 range.
type Rgb = { r: number; g: number; b: number };

// Token names are matched without the `--color-` prefix.
const DECLARATION = /--([a-z0-9-]+)\s*:\s*([^;]+);/g;
const REFERENCE = /^var\(--color-([a-z0-9-]+)\)$/;

/** Parses the `:root` (light) and `.dark` custom properties of the tokens stylesheet. */
export function loadDesignTokens(tokensFilePath: string): DesignTokens {
  const css = fs
    .readFileSync(tokensFilePath, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "");
  return { light: parseBlock(css, ":root"), dark: parseBlock(css, ".dark") };
}

/**
 * The `blue` table of sparkle's parallel colour table
 * (sparkle/src/lib/colors.ts). A few components that cannot use CSS custom
 * properties (spinner lottie colours, injected gradient styles) read their
 * blues from there, so the table must stay in lockstep with the token ramp —
 * see tokens_contrast.test.ts.
 */
export function loadSparkleBlueTable(
  colorsFilePath: string
): Map<string, string> {
  const source = fs.readFileSync(colorsFilePath, "utf8");
  const blueBlock = /blue:\s*\{([\s\S]*?)\}/.exec(source)?.[1];
  if (blueBlock === undefined) {
    throw new Error(
      "design tokens: no `blue` table in sparkle/src/lib/colors.ts"
    );
  }
  const table = new Map<string, string>();
  for (const match of blueBlock.matchAll(/(\d+):\s*"([^"]+)"/g)) {
    const [, step, value] = match;
    if (step && value) {
      table.set(step, value);
    }
  }
  if (table.size === 0) {
    throw new Error(
      "design tokens: `blue` table in sparkle/src/lib/colors.ts is empty"
    );
  }
  return table;
}

/** WCAG contrast ratio of a `--color-` token used as text on another used as its surface. */
export function contrastRatio(
  tokens: DesignTokens,
  theme: DesignTokenTheme,
  foreground: string,
  background: string
): number {
  return ratio(
    parseColor(resolveToken(tokens, theme, foreground)),
    parseColor(resolveToken(tokens, theme, background))
  );
}

/** WCAG contrast ratio of white text on a `--color-` token used as a fill. */
export function contrastWithWhite(
  tokens: DesignTokens,
  theme: DesignTokenTheme,
  fill: string
): number {
  return ratio(
    { r: 1, g: 1, b: 1 },
    parseColor(resolveToken(tokens, theme, fill))
  );
}

function parseBlock(css: string, selector: string): Map<string, string> {
  const open = css.indexOf(`${selector} {`);
  if (open === -1) {
    throw new Error(`design tokens: no "${selector}" block`);
  }
  let depth = 0;
  let end = -1;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") {
      depth++;
    } else if (css[i] === "}" && --depth === 0) {
      end = i;
      break;
    }
  }
  const declarations = new Map<string, string>();
  for (const match of css.slice(open, end).matchAll(DECLARATION)) {
    const [, name, value] = match;
    if (name && value) {
      declarations.set(name.replace(/^color-/, ""), value.trim());
    }
  }
  return declarations;
}

function resolveToken(
  tokens: DesignTokens,
  theme: DesignTokenTheme,
  name: string,
  trail: string[] = []
): string {
  // the dark theme only overrides what it changes; the rest comes from :root
  const value = tokens[theme].get(name) ?? tokens.light.get(name);
  if (value === undefined) {
    throw new Error(
      `design tokens: unknown --color-${name} in the ${theme} theme`
    );
  }
  const referenced = REFERENCE.exec(value)?.[1];
  if (referenced === undefined) {
    return value;
  }
  if (trail.includes(referenced)) {
    throw new Error(`design tokens: cycle through --color-${name}`);
  }
  return resolveToken(tokens, theme, referenced, [...trail, name]);
}

// Supported: #rgb, #rrggbb, rgb()/rgba() (opaque only), oklch().
function parseColor(value: string): Rgb {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim())?.[1];
  if (hex) {
    const full = hex.length === 3 ? [...hex].map((c) => c + c).join("") : hex;
    const channel = (at: number) => parseInt(full.slice(at, at + 2), 16) / 255;
    return { r: channel(0), g: channel(2), b: channel(4) };
  }
  const rgb =
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/.exec(
      value.trim()
    );
  if (rgb) {
    if (rgb[4] !== undefined && Number(rgb[4]) !== 1) {
      throw new Error(
        `design tokens: ${value} is translucent, not a solid colour`
      );
    }
    const channel = (at: number) => Number(rgb[at]) / 255;
    return { r: channel(1), g: channel(2), b: channel(3) };
  }
  const oklch = /^oklch\(\s*([\d.]+)%\s+([\d.]+)\s+([\d.]+)\s*\)$/.exec(
    value.trim()
  );
  if (oklch) {
    return oklchToRgb(
      Number(oklch[1]) / 100,
      Number(oklch[2]),
      Number(oklch[3])
    );
  }
  throw new Error(`design tokens: unsupported colour ${value}`);
}

// OKLCH -> (clamped) sRGB. The OKLab -> linear sRGB matrix yields linear
// light, which must be gamma-encoded before it is a display colour.
function oklchToRgb(
  lightness: number,
  chroma: number,
  hueDegrees: number
): Rgb {
  const hue = (hueDegrees * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const encode = (linear: number) => {
    const clamped = Math.min(1, Math.max(0, linear));
    return clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * clamped ** (1 / 2.4) - 0.055;
  };
  return {
    r: encode(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    g: encode(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    b: encode(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  };
}

function luminance({ r, g, b }: Rgb): number {
  const linear = (c: number) =>
    c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

function ratio(first: Rgb, second: Rgb): number {
  const [lighter, darker] = [luminance(first), luminance(second)].sort(
    (x, y) => y - x
  );
  return (lighter + 0.05) / (darker + 0.05);
}
