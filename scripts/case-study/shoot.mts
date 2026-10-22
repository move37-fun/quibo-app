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
import { mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import { type BrowserContext, chromium } from "@playwright/test";
import { loadEnv, OUTPUT_DIR } from "./env.mjs";
import { dismissCookieBanner } from "./journey.mjs";
import { readManifest } from "./manifest.mjs";
import { ensureUser, signInAs } from "./session.mjs";
import { type SessionKind, SHOTS } from "./shots.mjs";

const env = loadEnv();
const manifest = readManifest();

const onlyIndex = process.argv.indexOf("--only");
const only = onlyIndex === -1 ? null : process.argv[onlyIndex + 1];
const selected = only
  ? SHOTS.filter((s) => s.name.includes(only) || s.section === only)
  : SHOTS;

if (!selected.length) {
  throw new Error(`no shots match "${only}"`);
}

mkdirSync(OUTPUT_DIR, { recursive: true });

// On a full run, drop PNGs that no longer correspond to a shot. Renaming a shot otherwise
// leaves the old file behind, and a stale screenshot of a screen that no longer exists is
// worse than a missing one: it still looks like current evidence.
if (!only) {
  const expected = new Set(SHOTS.map((s) => `${s.name}.png`));
  for (const file of readdirSync(OUTPUT_DIR)) {
    if (file.endsWith(".png") && !expected.has(file)) {
      unlinkSync(join(OUTPUT_DIR, file));
      console.log(`  pruned stale ${file}`);
    }
  }
}

console.log(`${selected.length} shot(s) -> ${OUTPUT_DIR}`);

const browser = await chromium.launch();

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
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2, // portfolio images have to survive a retina display
    colorScheme: "light",
    reducedMotion: "reduce", // no half-played animations in a still
  });

  if (kind === "admin") await signInAs(ctx, manifest.adminEmail, env);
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
  try {
    await page.goto(`${env.baseUrl}${shot.url(manifest)}`, {
      waitUntil: "networkidle",
      timeout: 60_000,
    });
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
    await page.waitForTimeout(500);

    const path = join(OUTPUT_DIR, `${shot.name}.png`);
    if (shot.clipTo) {
      // Element screenshots scroll the target into view themselves and capture only its
      // box, so a region above the fold still yields a distinct, tightly framed image.
      const anchor = page.getByText(shot.clipTo, { exact: false }).first();
      await anchor.waitFor({ state: "visible", timeout: 15_000 });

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
      await (element ?? anchor).screenshot({ path });
    } else {
      await page.screenshot({ path, fullPage: shot.fullPage ?? false });
    }
    console.log(`  ok   ${shot.name}`);
  } catch (err) {
    failures += 1;
    console.log(
      `  FAIL ${shot.name}: ${(err as Error).message.split("\n")[0]}`,
    );
  } finally {
    await page.close();
  }
}

await browser.close();
console.log(failures ? `\n${failures} shot(s) failed` : "\nall shots captured");
process.exit(failures ? 1 : 0);
