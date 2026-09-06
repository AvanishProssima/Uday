import sharp from "sharp";
import fs from "fs";
const svg = fs.readFileSync("front/public/static/landing/logos/uday/Uday_LogoSquare.svg");
await sharp(svg).resize(96, 96).png().toFile("front/public/static/landing/logos/uday/Uday_LogoSquare.png");
console.log("icon png written");
