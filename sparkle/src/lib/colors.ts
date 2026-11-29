// Custom color definitions
export const customColors = {
  gray: {
    950: "#111418",
    900: "#1C222D",
    800: "#2A3241",
    700: "#364153",
    600: "#545D6C",
    500: "#7B818D",
    400: "#969CA5",
    300: "#B2B6BD",
    200: "#D3D5D9",
    150: "#DFE0E2",
    100: "#EEEEEF",
    50: "#F7F7F7",
  },
  golden: {
    950: "#331606",
    900: "#713912",
    800: "#B76020",
    700: "#E38122",
    600: "#F09517",
    500: "#FFAA0D",
    400: "#FFBE2C",
    300: "#FFD046",
    200: "#FFE262",
    100: "#FFEFA8",
    50: "#FFFAE0",
  },
  blue: {
    950: "#0a2547",
    900: "#0c3866",
    800: "#0b437c",
    700: "#0a4e99",
    600: "#0a5ab0",
    500: "#0b66c3",
    400: "#1173d8",
    300: "#7fb6f0",
    200: "#b4d5f8",
    100: "#d9eafc",
    50: "#eef6ff",
  },
  green: {
    950: "#04140A",
    900: "#0A361A",
    800: "#105B2B",
    700: "#277644",
    600: "#418B5C",
    500: "#6AA668",
    400: "#91C174",
    300: "#BCDE81",
    200: "#E2F78C",
    100: "#F0FBBD",
    50: "#FEFFF0",
  },
  rose: {
    950: "#220A04",
    900: "#571609",
    800: "#8C230D",
    700: "#B22E13",
    600: "#C93913",
    500: "#E14322",
    400: "#ED756C",
    300: "#F8A6B4",
    200: "#FFC3DF",
    100: "#FFDCEC",
    50: "#FFF1F7",
  },
} as const;

export type Rgb = { r: number; g: number; b: number };

let sharedCanvasContext: CanvasRenderingContext2D | null | undefined;

// Let the browser normalize any CSS color syntax, including OKLCH, to sRGB.
export function cssColorToRgb(color: string): Rgb | null {
  if (typeof document === "undefined" || !color) {
    return null;
  }
  if (sharedCanvasContext === undefined) {
    sharedCanvasContext = document.createElement("canvas").getContext("2d");
  }
  if (!sharedCanvasContext) {
    return null;
  }
  sharedCanvasContext.clearRect(0, 0, 1, 1);
  sharedCanvasContext.fillStyle = "#000";
  sharedCanvasContext.fillStyle = color;
  sharedCanvasContext.fillRect(0, 0, 1, 1);
  const [r, g, b] = sharedCanvasContext.getImageData(0, 0, 1, 1).data;
  return { r, g, b };
}

export function cssColorToHex(color: string): string {
  const rgb = cssColorToRgb(color);
  if (!rgb) {
    throw new Error("CSS color conversion requires a browser canvas.");
  }
  return `#${[rgb.r, rgb.g, rgb.b]
    .map((channel) => channel.toString(16).padStart(2, "0"))
    .join("")}`;
}
