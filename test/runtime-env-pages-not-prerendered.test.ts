/**
 * A page that reads runtime env must not be prerendered.
 *
 * WHY. Worker vars (and secrets) live on the request context on Cloudflare —
 * they do not exist during `next build`. Every gate in config/ resolves its var
 * ONCE, at module import time, through readEnv: CUSTOMER_DASHBOARD_ENABLED,
 * PAPER_POST_FLOW_ENABLED, GOOGLE_AUTH_ENABLED, BILLING_ENABLED and the rest.
 * So a page Next PRERENDERS bakes every one of those flags as `false` into its
 * HTML permanently, and no later flip in wrangler.jsonc can change it. The
 * failure is silent, survives a deploy, and looks exactly like "the flag isn't
 * set" — the one thing an operator will check and find to be fine.
 *
 * WHAT IT ALREADY COST. quibo.co.uk shipped a homepage with no way into an
 * account: components/site/Navbar.tsx renders "Sign in" behind
 * CUSTOMER_DASHBOARD_ENABLED, the flag was set in both environments, and the
 * link still rendered as nothing on `/`, `/about`, `/contact`, `/privacy`,
 * `/terms` and `/cookie-policy` while `/plumber-tax-calculator` — rendered per
 * request — carried it correctly. Unit tests never saw it: they mock the flag,
 * which is precisely how they stayed green throughout.
 *
 * THE RULE. A page whose import graph reaches readEnv, and whose route path is
 * static, must declare `export const dynamic = "force-dynamic"`. Pages with a
 * dynamic segment (`[slug]`, `[token]`) are exempt for a real reason, not a
 * convenience: none declares generateStaticParams, so Next renders them on
 * demand where the vars are present — which is asserted below, not assumed.
 *
 * `revalidate` does NOT satisfy this rule. A static route with `revalidate` is
 * still prerendered at build and only refreshed in the background afterwards,
 * so it would serve the flagless HTML for the whole window after every deploy.
 *
 * SCOPE, stated honestly: the graph is connected enough that every page in this
 * app currently reaches readEnv, so in practice this asserts that no page is
 * prerendered. That is the correct posture here — the app has no static content
 * routes, and each of its pages sits behind or beside a gate. A genuinely
 * env-free page added later would be exempt automatically, by reaching no
 * readEnv call rather than by being special-cased.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const NAVBAR = "components/site/Navbar.tsx";
const SOURCE_EXTENSIONS = [".ts", ".tsx"];
/** The single accessor every gate in config/ goes through (lib/env.ts). */
const READ_ENV = /\breadEnv\s*\(/;

/** Every `app/**\/page.tsx`, skipping dot-directories (.claude/worktrees holds
 *  throwaway checkouts of this same tree). */
function pageFiles(dir: string): string[] {
  let found: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found = found.concat(pageFiles(path));
    } else if (entry === "page.tsx") {
      found.push(path);
    }
  }
  return found;
}

/** Resolve an import specifier to a repo-relative source file, or null for
 *  packages and assets. Handles the `@/` alias and relative paths, with the
 *  extension and `/index` fallbacks TypeScript applies. */
function resolveImport(fromFile: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) {
    base = specifier.slice(2);
  } else if (specifier.startsWith(".")) {
    base = join(fromFile, "..", specifier);
  } else {
    return null; // bare package specifier
  }
  for (const candidate of [
    ...SOURCE_EXTENSIONS.map((ext) => `${base}${ext}`),
    ...SOURCE_EXTENSIONS.map((ext) => join(base, `index${ext}`)),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

/** Walk a page's import graph, returning the first module satisfying `match`.
 *  Following imports rather than matching one line is the point: wrapping a gate
 *  (or the Navbar) in a new shared component cannot quietly escape the rule. */
function findInImportGraph(
  entry: string,
  match: RegExp | string,
): string | null {
  const seen = new Set<string>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    if (
      typeof match === "string"
        ? file === match
        : match.test(readFileSync(file, "utf8"))
    ) {
      return file;
    }
    for (const found of readFileSync(file, "utf8").matchAll(
      /from\s+["']([^"']+)["']/g,
    )) {
      const resolved = resolveImport(file, found[1]);
      if (resolved !== null && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return null;
}

const allPages = pageFiles("app");
/** A route path with no `[param]` segment is a candidate for build-time prerender. */
const isStaticRoute = (page: string) => !page.includes("[");
const declaresForceDynamic = (page: string) =>
  /export\s+const\s+dynamic\s*=\s*["']force-dynamic["']/.test(
    readFileSync(page, "utf8"),
  );

const envPages = allPages.filter(
  (p) => findInImportGraph(p, READ_ENV) !== null,
);
const navbarPages = allPages.filter(
  (p) => findInImportGraph(p, NAVBAR) !== null,
);

describe("pages that read runtime env are not prerendered", () => {
  it("opts every static-route env-reading page out of static prerendering", () => {
    const offenders = envPages
      .filter(isStaticRoute)
      .filter((page) => !declaresForceDynamic(page))
      // Name the gate each offender would have silently disabled, so the
      // failure explains itself instead of just listing paths.
      .map((page) => `${page} (reaches ${findInImportGraph(page, READ_ENV)})`);
    expect(offenders).toEqual([]);
  });

  it("keeps the marketing account door out of prerendered HTML", () => {
    // The concrete regression the rule above generalises. Kept named and
    // separate: if the general rule is ever relaxed, the customer-facing door
    // that actually broke still has to hold on its own.
    const offenders = navbarPages
      .filter(isStaticRoute)
      .filter((page) => !declaresForceDynamic(page));
    expect(offenders).toEqual([]);
  });

  it("keeps dynamic-route pages off generateStaticParams", () => {
    // Their exemption rests on being rendered on demand. Adding
    // generateStaticParams would prerender them at build and bake the flags as
    // false, reintroducing the bug through the one door the rule leaves open.
    const offenders = allPages
      .filter((page) => !isStaticRoute(page))
      .filter((page) =>
        readFileSync(page, "utf8").includes("generateStaticParams"),
      );
    expect(offenders).toEqual([]);
  });

  // Without these, a broken walker would make the assertions pass vacuously —
  // the failure mode being guarded against is precisely "renders as nothing".
  it("actually finds the pages it claims to check", () => {
    expect(existsSync(NAVBAR)).toBe(true);
    expect(allPages.length).toBeGreaterThanOrEqual(28);
    expect(envPages).toContain(join("app", "page.tsx"));
    expect(navbarPages).toContain(join("app", "page.tsx"));
    expect(envPages.filter(isStaticRoute).length).toBeGreaterThanOrEqual(20);
    expect(
      allPages.filter((p) => !isStaticRoute(p)).length,
    ).toBeGreaterThanOrEqual(3);
  });
});
