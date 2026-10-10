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
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type BrowserContext, chromium } from "@playwright/test";
import { loadEnv, OUTPUT_DIR } from "./env.mts";
import { dismissCookieBanner } from "./journey.mts";
import { readManifest } from "./manifest.mts";
import { SHOTS, type SessionKind } from "./shots.mts";
import { ensureUser, signInAs } from "./session.mts";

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

    // Let webfonts land before capturing: a shot taken mid-swap shows fallback metrics.
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);

    const path = join(OUTPUT_DIR, `${shot.name}.png`);
    await page.screenshot({ path, fullPage: shot.fullPage ?? false });
    console.log(`  ok   ${shot.name}`);
  } catch (err) {
    failures += 1;
    console.log(`  FAIL ${shot.name}: ${(err as Error).message.split("\n")[0]}`);
  } finally {
    await page.close();
  }
}

await browser.close();
console.log(failures ? `\n${failures} shot(s) failed` : "\nall shots captured");
process.exit(failures ? 1 : 0);
