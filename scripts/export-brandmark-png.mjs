#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Rasterize the square brand swirl (app/icon.svg) to a PNG for use in emails.
 *
 * Email clients don't reliably render SVG or data-URI images (Gmail strips both),
 * so branded auth emails reference a hosted PNG at https://quibo.co.uk/brandmark-email.png.
 * app/icon.svg is the square-viewBox version of the mark (public/brandmark.svg is
 * portrait and would letterbox). Output has a transparent (RGBA) background — the logo
 * renders on the cream canvas above the white card, so a solid fill would show as a box.
 * Transparent PNGs render fine in email <img> tags across Gmail/Apple Mail/Outlook.
 * 240px = 2x the 48px display size for crisp rendering on retina displays.
 *
 * Usage: node scripts/export-brandmark-png.mjs  (or: npm run export:brandmark)
 */

import { readFileSync } from "node:fs";
import sharp from "sharp";

const SRC = "app/icon.svg";
const OUT = "public/brandmark-email.png";

async function main() {
  const svg = readFileSync(SRC);
  // density 400 renders the SVG at high resolution before the downscale, avoiding
  // fuzzy edges on the gradient swirl. Transparent background (RGBA) — the logo sits
  // on the cream canvas above the white card, so a solid fill would show as a box.
  await sharp(svg, { density: 400 })
    .resize(240, 240, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toFile(OUT);
  console.log(`  ✓ wrote ${OUT} (240x240, transparent)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
