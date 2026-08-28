#!/usr/bin/env node
/**
 * Verify every page the deployed sitemap advertises actually renders.
 *
 * Reads robots.txt and sitemap.xml from an ABSOLUTE --base-url, then requests
 * every URL the sitemap lists and reports anything that isn't 200. This is the
 * content QA step for 336 pages, where eyeballing does not scale.
 *
 * The absolute --base-url is deliberate, and the host is echoed in the output:
 * a relative-URL probe once "proved" a production credential from a staging tab
 * and nothing in its output contradicted the claim (see CLAUDE.md's corrections
 * list). Requiring the origin and printing it back makes that mistake visible.
 */

const args = process.argv.slice(2);
const baseUrl = args[args.indexOf("--base-url") + 1];

if (!args.includes("--base-url")) {
  console.error(
    "usage: npm run verify:pseo -- --base-url https://staging.quibo.co.uk",
  );
  process.exit(2);
}

// `startsWith("http")` is not enough: "http" and "http://" both pass it and then
// throw on `new URL`, before the host line is printed — and an unset env var in a
// CI job renders exactly as "http://". Parse it here so every malformed input
// exits the same documented way instead of a raw stack trace.
let origin;
let host;
try {
  const parsed = new URL(baseUrl);
  if (!parsed.host) throw new Error("no host");
  origin = parsed.origin;
  host = parsed.host;
} catch {
  console.error(
    "usage: npm run verify:pseo -- --base-url https://staging.quibo.co.uk",
  );
  process.exit(2);
}

console.log(`Probing host: ${host}`);

try {
  const robots = await fetch(`${origin}/robots.txt`);
  console.log(`\n--- robots.txt (${robots.status}) ---`);
  console.log((await robots.text()).trim());

  const sitemapRes = await fetch(`${origin}/sitemap.xml`);
  if (!sitemapRes.ok) {
    console.error(
      `\nsitemap.xml returned ${sitemapRes.status} — nothing to check`,
    );
    process.exit(1);
  }

  const xml = await sitemapRes.text();
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  console.log(`\nsitemap lists ${urls.length} URLs. Checking each…`);

  const failures = [];
  // Sequential on purpose: this points at a live Worker, and a burst of 336
  // parallel requests would measure our own rate limiting, not the pages.
  for (const url of urls) {
    const res = await fetch(url, { redirect: "manual" });
    if (res.status !== 200) failures.push(`${res.status}  ${url}`);
  }

  console.log(
    `\nHost ${host}: ${urls.length - failures.length}/${urls.length} returned 200`,
  );
  if (failures.length > 0) {
    console.error(`\n${failures.length} problem URLs:`);
    for (const line of failures) console.error(`  ${line}`);
    process.exit(1);
  }
  console.log("All sitemap URLs render.");
} catch (err) {
  console.error(`\nHost ${host}: fetch failed — ${err.message}`);
  process.exit(1);
}
