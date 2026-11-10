import sharp from "sharp";
import fs from "fs";

const BLUE = "#0A66C2", BLACK = "#0B0D10";
const RAYS = `<path d="M497 202H527V270H497V202Z" fill="COLOR"/><path d="M343 279L365 257L415 307L393 329L343 279Z" fill="COLOR"/><path d="M659 257L681 279L631 329L609 307L659 257Z" fill="COLOR"/>`;
const BOWL = `<path d="M286 536C286 409 384 312 512 312C640 312 738 409 738 536H286Z" fill="COLOR"/><path d="M240 552H382V598C382 675 433 727 512 727C591 727 642 675 642 598V552H784V603C784 759 673 864 512 864C351 864 240 759 240 603V552Z" fill="COLOR"/>`;
const STROKES = (c) => `<path d="M364 573H660" stroke="${c}" stroke-width="58" stroke-linecap="round"/><path d="M427 650H597" stroke="${c}" stroke-width="46" stroke-linecap="round"/>`;

const svg = (inner) => `<svg width="1024" height="1024" viewBox="0 0 1024 1024" fill="none" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
const blueSquare = svg(`<rect width="1024" height="1024" rx="236" fill="${BLUE}"/>${RAYS.replaceAll("COLOR","#FFFFFF")}${BOWL.replaceAll("COLOR","#FFFFFF")}${STROKES(BLUE)}`);
const blackSquare = svg(`<rect width="1024" height="1024" rx="236" fill="${BLACK}"/>${RAYS.replaceAll("COLOR","#FFFFFF")}${BOWL.replaceAll("COLOR","#FFFFFF")}${STROKES(BLACK)}`);
// horizontal: 512x128 canvas, blue rounded square 128 at x=192, mark scaled 128/1024
const scale = 128/1024;
const markIn = (color, cut) => `<g transform="translate(192,0) scale(${scale})">${RAYS.replaceAll("COLOR",color)}${BOWL.replaceAll("COLOR",color)}${cut?STROKES(cut):""}</g>`;
const emailLogo = `<svg width="512" height="128" viewBox="0 0 512 128" fill="none" xmlns="http://www.w3.org/2000/svg"><rect x="192" width="128" height="128" rx="29.5" fill="${BLUE}"/>${markIn("#FFFFFF", BLUE)}</svg>`;
// OG: 1200x630 blue full-bleed, mark ~430 centered (1024->430 scale at x=385,y=100)
const og = `<svg width="1200" height="630" viewBox="0 0 1200 630" fill="none" xmlns="http://www.w3.org/2000/svg"><rect width="1200" height="630" fill="${BLUE}"/><g transform="translate(385,100) scale(0.419921875)">${RAYS.replaceAll("COLOR","#FFFFFF")}${BOWL.replaceAll("COLOR","#FFFFFF")}${STROKES(BLUE)}</g></svg>`;

const jobs = [
  // PWA icons (paths referenced by manifest — replaced in place)
  [blueSquare, "front/public/static/AppIcon.png", 512],
  [blueSquare, "front/public/static/AppIcon_192.png", 192],
  // favicon (index.html link updated separately)
  [blueSquare, "front/public/favicon.png", 64],
  // extension icons (filenames referenced by manifests — content replaced)
  [blueSquare, "extension/ui/images/uday16.png", 16],
  [blueSquare, "extension/ui/images/uday32.png", 32],
  [blueSquare, "extension/ui/images/uday48.png", 48],
  [blueSquare, "extension/ui/images/uday128.png", 128],
  [blueSquare, "extension/ui/images/uday32green.png", 32],
  [blueSquare, "extension/ui/images/uday16green.png", 16],
  // email logo (new path)
  [emailLogo, "front/public/static/landing/logos/uday/Uday_Logo.png", 512],
  // system avatars: default agent (blue) + helper (black)
  [blueSquare, "front/public/static/systemavatar/uday_avatar_full.png", 512],
  [blackSquare, "front/public/static/systemavatar/helper_avatar_full.png", 256],
  // OG images
  [og, "front/public/static/og/ic.png", 1200],
  [og, "front/public/static/og_image.png", 1200],
];
for (const [svgStr, out, size] of jobs) {
  fs.mkdirSync(out.slice(0, out.lastIndexOf("/")), { recursive: true });
  await sharp(Buffer.from(svgStr)).resize(size, size, { fit: "contain", background: { r:0,g:0,b:0,alpha:0 } }).png().toFile(out);
  console.log("wrote", out, size);
}
