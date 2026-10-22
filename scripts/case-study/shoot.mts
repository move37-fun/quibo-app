/**
 * Stage 2: capture. Fast, repeatable, and free.
 *
 * Reads the manifest the seed stage wrote, opens one browser context per session kind,
 * and walks the shot list. Nothing here writes to the database or calls an AI, which is
 * the whole point of the split: re-taking every screenshot after a styling change costs
 * a few minutes and nothing else.
 *
 *   shoot.mts                 every shot
 *   shoot.mts --only admin    only shots whose name or section matches "admin"
 */
import { chmodSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { type BrowserContext, chromium } from "@playwright/test";
import {
  ADMIN_EMAIL,
  loadTestingTarget,
  PRIVATE_DIR,
} from "../browser-testing/config.mjs";
import { OUTPUT_DIR } from "./env.mjs";
import { dismissCookieBanner } from "./journey.mjs";
import { readManifest } from "./manifest.mjs";
import { ensureUser, signInAs } from "./session.mjs";
import { type SessionKind, SHOTS } from "./shots.mjs";

const env = loadTestingTarget();
const manifest = readManifest();
const mobile = process.argv.includes("--mobile");
// Mobile images never overwrite the desktop images used by the case study.
const outputDir = mobile ? join(OUTPUT_DIR, "mobile") : OUTPUT_DIR;
const failureDir = join(PRIVATE_DIR, "capture-failures");
// Traces retain authenticated requests; keep them apart from shareable portfolio images.
mkdirSync(failureDir, { recursive: true, mode: 0o700 });
chmodSync(failureDir, 0o700);

const onlyIndex = process.argv.indexOf("--only");
const only = onlyIndex === -1 ? null : process.argv[onlyIndex + 1];
const selected = only
  ? SHOTS.filter((s) => s.name.includes(only) || s.section === only)
  : SHOTS;

if (!selected.length) {
  throw new Error(`no shots match "${only}"`);
}

mkdirSync(outputDir, { recursive: true });

// On a full run, drop PNGs that no longer correspond to a shot. Renaming a shot otherwise
// leaves the old file behind, and a stale screenshot of a screen that no longer exists is
// worse than a missing one: it still looks like current evidence.
if (!only) {
  const expected = new Set(SHOTS.map((s) => `${s.name}.png`));
  for (const file of readdirSync(outputDir)) {
    if (file.endsWith(".png") && !expected.has(file)) {
      unlinkSync(join(outputDir, file));
      console.log(`  pruned stale ${file}`);
    }
  }
}

console.log(`${selected.length} shot(s) -> ${outputDir}`);

const browser = await chromium.launch({
  ...(process.env.BROWSER_CHANNEL === "msedge" ? { channel: "msedge" } : {}),
});

/**
 * One context per session kind, created on demand.
 *
 * Signing in is the slow part, so contexts are reused across every shot that needs the
 * same identity rather than re-minting a magic link per screenshot.
 */
const contexts = new Map<SessionKind, BrowserContext>();
async function contextFor(kind: SessionKind): Promise<BrowserContext> {
  const existing = contexts.get(kind);
  if (existing) return existing;

  const ctx = await browser.newContext({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 900 },
    deviceScaleFactor: 2, // portfolio images have to survive a retina display
    colorScheme: "light",
    reducedMotion: "reduce", // no half-played animations in a still
  });

  if (kind === "admin") await signInAs(ctx, ADMIN_EMAIL, env);
  if (kind === "customer") {
    await ensureUser(manifest.heroEmail, env);
    await signInAs(ctx, manifest.heroEmail, env);
  }

  contexts.set(kind, ctx);
  return ctx;
}

let failures = 0;
for (const shot of selected) {
  const ctx = await contextFor(shot.session);
  const page = await ctx.newPage();
  // Record after authentication; traces contain private test-page data and stay local.
  await ctx.tracing.start({ screenshots: true, snapshots: true });
  try {
    const destination = new URL(shot.url(manifest), env.baseUrl);
    const response = await page.goto(destination.href, {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
    if (
      !response?.ok() ||
      new URL(page.url()).pathname !== destination.pathname
    )
      throw new Error("Screenshot destination is unavailable or redirected.");
    await dismissCookieBanner(page);
    if (shot.prepare) await shot.prepare(page, manifest);

    // Hide the Next.js dev-tools badge. It renders into a <nextjs-portal> element fixed to
    // the corner of every page and would otherwise appear in every screenshot, sometimes
    // expanded into a red "1 Issue" pill. It exists only in dev, so hiding it makes the
    // capture match what a visitor sees rather than concealing anything real.
    await page.addStyleTag({
      content:
        "nextjs-portal, [data-nextjs-toast] { display: none !important; }",
    });

    // Let webfonts land before capturing: a shot taken mid-swap shows fallback metrics.
    await page.evaluate(() => document.fonts.ready);

    const path = join(outputDir, `${shot.name}.png`);
    const anchor = shot.clipTo
      ? page.getByText(shot.clipTo, { exact: false }).first()
      : null;
    // Mobile changes framing only: the expected content must still exist.
    if (anchor) await anchor.waitFor({ state: "visible", timeout: 15_000 });
    if (anchor && !mobile) {
      // Element screenshots scroll the target into view themselves and capture only its
      // box, so a region above the fold still yields a distinct, tightly framed image.
      // Walk up from the anchor to the first ancestor big enough to be the region, rather
      // than assuming a particular wrapper exists. Anchoring on [data-slot="card"] alone
      // captured a bare heading on pages that do not use a Card there.
      const region = await anchor.evaluateHandle((el) => {
        let node = el as HTMLElement;
        while (node.parentElement && node.parentElement.tagName !== "BODY") {
          const box = node.getBoundingClientRect();
          // Big enough to be a section, not so big it is the whole page.
          if (box.height >= 240 && box.width >= 620) return node;
          node = node.parentElement;
        }
        return node;
      });
      const element = region.asElement();
      await (element ?? anchor).screenshot({ path, animations: "disabled" });
    } else {
      await page.screenshot({
        path,
        fullPage: mobile || (shot.fullPage ?? false),
        animations: "disabled",
      });
    }
    await ctx.tracing.stop();
    console.log(`  ok   ${shot.name}`);
  } catch {
    failures += 1;
    await page
      .screenshot({
        path: join(failureDir, `${shot.name}.failed.png`),
        fullPage: true,
      })
      .catch(() => {});
    const tracePath = join(failureDir, `${shot.name}.trace.zip`);
    await ctx.tracing.stop({ path: tracePath });
    chmodSync(tracePath, 0o600);
    console.log(
      `  FAIL ${shot.name}: inspect private evidence in ${failureDir}`,
    );
  } finally {
    await page.close();
  }
}

await browser.close();
console.log(failures ? `\n${failures} shot(s) failed` : "\nall shots captured");
process.exit(failures ? 1 : 0);
