/**
 * Builds app-press-kit.zip from the contents of public/press/ (logos, screenshots, overview.txt).
 * Output goes to scripts/out/ so the zip is not bundled into the web deploy. Upload the zip
 * to Supabase Storage (press-kit bucket) and set EXPO_PUBLIC_PRESS_KIT_URL in env.
 *
 * Usage: node scripts/build-press-kit-zip.js
 */
const archiver = require("archiver");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PRESS_DIR = path.join(ROOT, "public", "press");
const OUT_DIR = path.join(__dirname, "out");
const ZIP_PATH = path.join(OUT_DIR, "app-press-kit.zip");

function main() {
  if (!fs.existsSync(PRESS_DIR)) {
    console.warn("build-press-kit-zip: public/press/ not found, skipping.");
    process.exit(0);
    return;
  }

  const files = fs.readdirSync(PRESS_DIR);
  if (files.length === 0) {
    console.warn("build-press-kit-zip: public/press/ is empty, skipping.");
    process.exit(0);
    return;
  }

  if (!fs.existsSync(OUT_DIR)) {
    fs.mkdirSync(OUT_DIR, { recursive: true });
  }

  const output = fs.createWriteStream(ZIP_PATH);
  const archive = archiver("zip", { zlib: { level: 9 } });

  output.on("close", () => {
    console.log(
      "build-press-kit-zip: created scripts/out/app-press-kit.zip (" +
        Math.round(archive.pointer() / 1024) +
        " KB). Upload to Supabase Storage press-kit bucket.",
    );
  });

  archive.on("error", (err) => {
    console.error("build-press-kit-zip error:", err);
    process.exit(1);
  });

  archive.pipe(output);
  // Add directory contents with paths relative to press/; exclude .DS_Store.
  archive.glob("**/*", {
    cwd: PRESS_DIR,
    ignore: [".DS_Store", "**/.DS_Store"],
  });
  archive.finalize();
}

main();
