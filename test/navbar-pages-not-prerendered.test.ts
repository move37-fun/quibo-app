/**
 * The Navbar's account link must survive to the browser.
 *
 * WHAT THIS CATCHES, and why the Navbar's own unit test cannot. The "Sign in"
 * link renders behind CUSTOMER_DASHBOARD_ENABLED, and config/customer-dashboard.ts
 * resolves that var ONCE, at module import time, via readEnv. On Cloudflare the
 * Worker vars live on the request context — they do not exist during
 * `next build`. So a page that Next PRERENDERS at build time bakes the flag as
 * `false` into its HTML permanently, and no amount of flipping the var in
 * wrangler.jsonc afterwards can change it. components/site/Navbar.test.tsx
 * mocks the flag, so it stays green throughout: that is exactly how quibo.co.uk
 * shipped a homepage with no way into an account while /plumber-tax-calculator,
 * rendered per request, carried the link correctly.
 *
 * THE RULE. A page that reaches the Navbar and has a STATIC route path must opt
 * out of static prerendering with `export const dynamic = "force-dynamic"`.
 * Pages with a dynamic segment (`[slug]`, `[token]`) are exempt for a real
 * reason, not a convenience: none of them declares generateStaticParams, so Next
 * renders them on demand, where the Worker vars are present — which is asserted
 * below rather than assumed.
 *
 * `revalidate` does NOT satisfy this rule. A static route with `revalidate` is
 * still prerendered at build and only refreshed in the background afterwards, so
 * it would serve the flagless HTML for the whole revalidation window after every
 * deploy.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const NAVBAR = "components/site/Navbar.tsx";
const SOURCE_EXTENSIONS = [".ts", ".tsx"];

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

/** Does this page render the Navbar, directly or through any wrapper?
 *  Walks the import graph rather than matching one import line, so wrapping the
 *  Navbar in a new shared shell cannot quietly escape the rule. */
function reachesNavbar(page: string): boolean {
  const seen = new Set<string>();
  const queue = [page];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    if (file === NAVBAR) return true;
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/from\s+["']([^"']+)["']/g)) {
      const resolved = resolveImport(file, match[1]);
      if (resolved !== null && !seen.has(resolved)) queue.push(resolved);
    }
  }
  return false;
}

const navbarPages = pageFiles("app").filter(reachesNavbar);
/** A route path with no `[param]` segment is a candidate for build-time prerender. */
const staticRoutePages = navbarPages.filter((page) => !page.includes("["));
const dynamicRoutePages = navbarPages.filter((page) => page.includes("["));

function declaresForceDynamic(page: string): boolean {
  return /export\s+const\s+dynamic\s*=\s*["']force-dynamic["']/.test(
    readFileSync(page, "utf8"),
  );
}

describe("pages rendering the Navbar are not prerendered", () => {
  it("opts every static-route Navbar page out of static prerendering", () => {
    const offenders = staticRoutePages.filter(
      (page) => !declaresForceDynamic(page),
    );
    expect(offenders).toEqual([]);
  });

  it("keeps dynamic-route Navbar pages off generateStaticParams", () => {
    // Their exemption above rests on being rendered on demand. Adding
    // generateStaticParams would prerender them at build and bake the flag as
    // false, reintroducing the bug through the one door the rule leaves open.
    const offenders = dynamicRoutePages.filter((page) =>
      readFileSync(page, "utf8").includes("generateStaticParams"),
    );
    expect(offenders).toEqual([]);
  });

  // Without these, a broken walker would make the assertions pass vacuously —
  // the failure mode being guarded against is precisely "renders as nothing".
  it("actually finds the Navbar pages it claims to check", () => {
    expect(existsSync(NAVBAR)).toBe(true);
    expect(navbarPages).toContain(join("app", "page.tsx"));
    expect(staticRoutePages.length).toBeGreaterThanOrEqual(7);
    expect(dynamicRoutePages.length).toBeGreaterThanOrEqual(3);
  });
});
