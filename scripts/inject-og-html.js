/**
 * Injects Open Graph and Twitter meta tags into built HTML files under dist/.
 * Ensures crawlers (Facebook, WhatsApp, etc.) see link previews even if the
 * Expo static export did not include +html.tsx in the initial document.
 *
 * Run after: npm run build (expo export --platform web)
 */
const fs = require("fs");
const path = require("path");

const DIST = path.join(__dirname, "..", "dist");
const BASE_URL = process.env.EXPO_PUBLIC_APP_URL || "https://taxback.app";
const OG_IMAGE = `${BASE_URL}/og.png`;
const TITLE = "Tax Back";
const DESCRIPTION =
  "Tax Back — Expo, React Native, TypeScript, Supabase, and Material Design 3.";
const FB_APP_ID = process.env.EXPO_PUBLIC_FB_APP_ID || "";

const OG_BLOCK = [
  `<title>${TITLE}</title>`,
  `<meta name="description" content="${DESCRIPTION}">`,
  `<meta property="og:title" content="${TITLE}">`,
  `<meta property="og:description" content="${DESCRIPTION}">`,
  `<meta property="og:image" content="${OG_IMAGE}">`,
  `<meta property="og:url" content="${BASE_URL}">`,
  `<meta property="og:type" content="website">`,
  ...(FB_APP_ID ? [`<meta property="fb:app_id" content="${FB_APP_ID}">`] : []),
  `<meta name="twitter:card" content="summary_large_image">`,
  `<meta name="twitter:image" content="${OG_IMAGE}">`,
].join("");

function findIndexHtmlFiles(dir, files = []) {
  if (!fs.existsSync(dir)) return files;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) findIndexHtmlFiles(full, files);
    else if (e.name === "index.html") files.push(full);
  }
  return files;
}

function injectOg(html) {
  if (html.includes("og:image")) return html;
  return html.replace("<head>", `<head>${OG_BLOCK}`);
}

function main() {
  const files = findIndexHtmlFiles(DIST);
  if (files.length === 0) {
    console.warn("inject-og-html: no index.html under dist/");
    return;
  }
  for (const file of files) {
    let html = fs.readFileSync(file, "utf8");
    const updated = injectOg(html);
    if (updated !== html) {
      fs.writeFileSync(file, updated);
      console.log(
        "inject-og-html: injected OG meta into",
        path.relative(DIST, file),
      );
    }
  }
}

main();
