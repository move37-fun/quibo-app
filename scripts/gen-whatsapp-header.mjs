#!/usr/bin/env node
/* eslint-disable no-console -- CLI script: console output is the interface. */
/**
 * Render the media header for the Facebook lead-form WhatsApp template to
 * public/whatsapp/what-to-send.png.
 *
 * WHY THIS IMAGE EXISTS. James Barlow asked for it in the 2026-08-28 call: subbies do
 * not know what a "CIS statement" or a "bank statement" looks like when it arrives as a
 * request, so the words alone leave them guessing at the one step that decides whether
 * we ever see a document. The first campaign produced 28 leads and ONE submission, and
 * the hand-off after the click is where it leaked. The header shows the two documents
 * rather than naming them.
 *
 * DELIBERATELY LOW ON DETAIL. WhatsApp renders a header image around 400px wide, so the
 * body text of either document is texture, not reading matter — only the two LABELS are
 * sized to survive that. Adding realistic small print would look diligent and be
 * invisible. Recognition is the whole job.
 *
 * FICTIONAL, AND MARKED AS SUCH. The contractor and subcontractor are the same invented
 * pair the specimen generators use (Harwood Construction Ltd paying R J Testworth, see
 * scripts/gen-cis-statements.mjs), so the three artefacts tell one consistent story. The
 * SPECIMEN watermark is not decoration: a picture of a CIS statement must never be
 * passable as a genuine HMRC document, and this one goes out to the public.
 *
 * 1200x628 is the 1.91:1 ratio WhatsApp crops image headers to; anything else gets
 * trimmed at the top and bottom, which is how the labels would be lost.
 *
 * ⚠️ THE URL IS BAKED INTO THE TEMPLATE AT APPROVAL TIME and templates cannot be
 * edited — changing this image's PATH means a new template and a new Content SID.
 * Overwriting the file at the SAME path is free. Keep the path stable.
 *
 * Usage: node scripts/gen-whatsapp-header.mjs  (or: npm run gen:whatsapp-header)
 */

import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const OUT = "public/whatsapp/what-to-send.png";
const WIDTH = 1200;
const HEIGHT = 628;

// Brand tokens — must match --background / --primary in app/globals.css.
const CREAM = "#FFF8F3";
const AMBER = "#F7B135";
const INK = "#1C1917";

/** One row of a fake bank statement. Amounts are texture, not arithmetic. */
const bankRows = [
  ["02 Apr", "HARWOOD CONSTRUCTION BACS", "2,800.00"],
  ["09 Apr", "TRAVIS PERKINS", "−184.60"],
  ["15 Apr", "SHELL FILLING STATION", "−72.40"],
  ["23 Apr", "SCREWFIX DIRECT", "−119.05"],
  ["30 Apr", "HARWOOD CONSTRUCTION BACS", "2,800.00"],
];

const html = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: ${WIDTH}px; height: ${HEIGHT}px; background: ${CREAM}; color: ${INK};
    font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    display: flex; flex-direction: column; align-items: center;
    justify-content: center; gap: 34px;
  }
  .row { display: flex; gap: 46px; align-items: flex-start; }
  .item { display: flex; flex-direction: column; align-items: center; gap: 18px; }

  /* The document itself. Slight rotation and a soft shadow read as a piece of
     paper rather than a screenshot, which is what people are being asked to find. */
  .doc {
    width: 380px; height: 338px; background: #fff; border-radius: 6px;
    box-shadow: 0 14px 34px rgba(28,25,23,.20); padding: 26px 24px;
    position: relative; overflow: hidden;
  }
  .doc.left  { transform: rotate(-2.2deg); }
  .doc.right { transform: rotate(2.2deg); }

  .brandbar { height: 8px; width: 96px; background: ${AMBER}; border-radius: 4px; }
  .doctitle { font-size: 19px; font-weight: 750; margin: 16px 0 3px; letter-spacing: -.2px; }
  .docsub { font-size: 13px; color: #78716C; margin-bottom: 18px; }

  .line { display: flex; justify-content: space-between; font-size: 14px;
          padding: 9px 0; border-bottom: 1px solid #F0EAE4; }
  .line .k { color: #57534E; }
  .line .v { font-variant-numeric: tabular-nums; font-weight: 620; }
  .line.total { border-bottom: none; border-top: 2px solid ${INK};
                margin-top: 8px; padding-top: 12px; font-size: 16px; }

  .tx { display: flex; justify-content: space-between; font-size: 12.5px;
        padding: 8px 0; border-bottom: 1px solid #F5F0EB; gap: 10px; }
  .tx .d { color: #A8A29E; width: 52px; flex: none; }
  .tx .m { color: #44403C; flex: 1; overflow: hidden; white-space: nowrap;
           text-overflow: ellipsis; }
  .tx .a { font-variant-numeric: tabular-nums; font-weight: 600; flex: none; }
  .tx .a.in { color: #15803D; }

  /* Watermark: unmissable at full size, still legible when WhatsApp shrinks it. */
  .wm {
    position: absolute; inset: 0; display: flex; align-items: center;
    justify-content: center; transform: rotate(-24deg);
    font-size: 58px; font-weight: 800; letter-spacing: 6px;
    color: rgba(247,177,53,.30); pointer-events: none;
  }

  .label { font-size: 30px; font-weight: 800; letter-spacing: -.4px; }
  .caption { font-size: 25px; font-weight: 650; color: #57534E; }
</style></head>
<body>
  <div class="row">
    <div class="item">
      <div class="doc left">
        <div class="brandbar"></div>
        <div class="doctitle">Payment &amp; Deduction Statement</div>
        <div class="docsub">Harwood Construction Ltd &nbsp;·&nbsp; R J Testworth</div>
        <div class="line"><span class="k">Gross amount paid</span><span class="v">£3,500.00</span></div>
        <div class="line"><span class="k">Less cost of materials</span><span class="v">£0.00</span></div>
        <div class="line"><span class="k">Amount liable to deduction</span><span class="v">£3,500.00</span></div>
        <div class="line"><span class="k">CIS deducted (20%)</span><span class="v">£700.00</span></div>
        <div class="line total"><span class="k">Net payment made</span><span class="v">£2,800.00</span></div>
        <div class="wm">SPECIMEN</div>
      </div>
      <div class="label">CIS statement</div>
    </div>

    <div class="item">
      <div class="doc right">
        <div class="brandbar"></div>
        <div class="doctitle">Current Account</div>
        <div class="docsub">Statement &nbsp;·&nbsp; 1 – 30 April</div>
        ${bankRows
          .map(
            ([d, m, a]) =>
              `<div class="tx"><span class="d">${d}</span><span class="m">${m}</span><span class="a${
                a.startsWith("−") ? "" : " in"
              }">${a}</span></div>`,
          )
          .join("")}
        <div class="wm">SPECIMEN</div>
      </div>
      <div class="label">Bank statement</div>
    </div>
  </div>

  <div class="caption">Send us these two — a photo is fine</div>
</body>
</html>`;

async function main() {
  await mkdir("public/whatsapp", { recursive: true });

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: WIDTH, height: HEIGHT },
      // 2x renders text crisply before WhatsApp's own downscale.
      deviceScaleFactor: 2,
    });
    await page.setContent(html, { waitUntil: "load" });
    await page.screenshot({ path: OUT, type: "png" });
  } finally {
    await browser.close();
  }

  console.log(`  ✓ wrote ${OUT} (${WIDTH}x${HEIGHT} @2x)`);
  console.log(
    "    Public URL after release: https://quibo.co.uk/whatsapp/what-to-send.png",
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
