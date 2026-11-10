import { addons } from "storybook/manager-api";
import { create } from "storybook/theming/create";

// Served from `.storybook/assets` via the `/brand` staticDir in main.ts.
const udayTheme = create({
  base: "light",
  brandTitle: "Uday Sparkle",
  brandUrl: "https://uday.prossimatech.com",
  brandImage: "/brand/uday.svg",
  brandTarget: "_self",
  // Geist is loaded in the manager via manager-head.html (the manager does
  // not load the preview's fonts.css).
  fontBase: "Geist, sans-serif",
  fontCode: "'Geist Mono', monospace",
});

addons.setConfig({ theme: udayTheme });
