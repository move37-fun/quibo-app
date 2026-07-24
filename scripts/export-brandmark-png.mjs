#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Rasterize the brand swirl (public/brandmark.svg — the portrait logo master) to a
 * PNG for use in emails, referenced at https://quibo.co.uk/brandmark-email.png.
 *
 * Email clients don't reliably render SVG or data-URI images (Gmail strips both), so
 * we ship a hosted PNG. Crucially the background is FLATTENED on the cream canvas
 * colour (#FFF8F3), not transparent: the logo renders on the email's cream header, and
 * Gmail composites transparent PNGs onto white — which showed as a white box on cream.
 * A solid cream background is opaque, so it blends seamlessly in every client.
 * Height 240 (~2x the ~48px display) keeps it crisp; width follows the source aspect.
 *
 * Usage: node scripts/export-brandmark-png.mjs  (or: npm run export:brandmark)
 */

import { readFileSync } from "node:fs";
import sharp from "sharp";

const SRC = "public/brandmark.svg";
const OUT = "public/brandmark-email.png";
// Cream canvas colour — must match --background in app/globals.css / SURFACE.canvas.
const CREAM = "#FFF8F3";

async function main() {
  const svg = readFileSync(SRC);
  // density 400 renders the SVG at high resolution before the downscale, avoiding
  // fuzzy edges on the gradient swirl.
  const info = await sharp(svg, { density: 400 })
    .resize({ height: 240 })
    .flatten({ background: CREAM })
    .png()
    .toFile(OUT);
  console.log(
    `  ✓ wrote ${OUT} (${info.width}x${info.height}, cream ${CREAM})`,
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
