/**
 * No PUBLIC page may client-side-navigate into a consent-suppressed route.
 *
 * WHY. `CONSENT.INTERNAL_ROUTE_PREFIXES` (`/admin`, `/login`) makes the consent
 * provider report `analyticsGranted: false`, so components/consent/MetaPixel.tsx
 * fires no `PageView` there. That gate stops OUR calls and nothing else. Once
 * `fbevents.js` has loaded on a public page where consent was granted, it stays
 * resident for the lifetime of the DOCUMENT — it has no uninstall API, and
 * deleting `window.fbq` would not remove the listeners it installed. Meta's own
 * automatic collection (button-click subscription, automatic advanced matching,
 * both configured server-side in Events Manager) can then keep transmitting the
 * current URL with no call from our code.
 *
 * A SOFT navigation keeps that document, so it carries the pixel across the
 * boundary. A DOCUMENT navigation (a plain `<a>`, or a typed URL, or the
 * /auth/callback redirect) does not: the browser discards the page and the
 * suppressed route starts with no pixel at all. So the invariant is about the
 * ELEMENT, not the href — `<Link>` and `router.push` are soft, `<a>` is not.
 *
 * WHAT IT ALREADY COST. components/site/Navbar.tsx shipped a `<Link
 * href="/login">` on every public page in #302 (14 Aug 2026), and
 * .claude/rules/consent.md went on asserting for three days that no such link
 * existed — the mitigation the whole "accepted limitation" rested on. The
 * exposure was not the static `/login` that correction settled for, either:
 * `/login` server-redirects through `signedInHomePath`, App Router follows that
 * redirect client-side, so for an ADMIN the residency landed on `/admin` and
 * persisted across every subsequent in-admin soft navigation — including
 * `/admin/leads/<uuid>`, the customer-record disclosure the route gate exists to
 * prevent. Nothing failed and no test caught it: the pixel behaved exactly as
 * coded.
 *
 * THE RULE. In a public source file, a `<Link>` whose href can be an internal
 * route is a failure. Internal surfaces are exempt — a soft navigation from
 * `/admin` to `/admin/leads` never crosses the boundary, because a document
 * navigation had to put the reader on `/admin` in the first place.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CONSENT } from "@/config/consent";

const ROOTS = ["app", "components"];

/**
 * Surfaces that are THEMSELVES internal, so a soft navigation from them stays
 * inside the boundary. `app/auth` is here because it is the callback route that
 * performs the original document-level redirect into a session.
 */
const INTERNAL_SOURCES = [
  join("app", "admin"),
  join("app", "login"),
  join("app", "auth"),
  join("components", "admin"),
];

function sourceFiles(dir: string): string[] {
  let found: string[] = [];
  for (const entry of readdirSync(dir)) {
    // Skip dot-directories: .claude/worktrees holds throwaway checkouts of this
    // same tree, which would otherwise be scanned twice.
    if (entry.startsWith(".") || entry === "node_modules") continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found = found.concat(sourceFiles(path));
    } else if (path.endsWith(".tsx") && !path.endsWith(".test.tsx")) {
      found.push(path);
    }
  }
  return found;
}

/** Every `<Link ...>` opening tag, including multiline ones. */
function linkTags(source: string): string[] {
  return source.match(/<Link\b[^>]*>/gs) ?? [];
}

/**
 * Does this `<Link>` tag point at `prefix`, however its href is quoted?
 *
 * ⚠️ THE CHARACTER CLASS IS THE POINT, and it used to be a bare `"` — so
 * `<Link href={`/upload/${token}/bank`}>` walked straight past this guard while
 * the `router.push` check below, which has always accepted all three quotes,
 * would have caught the same mistake written imperatively. The branch that split
 * /upload/[token] into two pages introduced the template-literal `/upload/...`
 * href idiom in several places, so the odds of one later being "tidied" into a
 * `<Link>` went up exactly while the guard could not see it.
 *
 * ONLY the quote character widens. What counts as an internal route is
 * untouched: this still looks for the same prefixes, still only inside a `<Link>`
 * opening tag, and still only where they open a quoted string.
 */
function pointsAt(tag: string, prefix: string): boolean {
  // The prefixes are plain path literals with no regex metacharacters, which is
  // the same assumption the router.push check below already makes.
  return new RegExp(`[\`"']${prefix}`).test(tag);
}

describe("no soft navigation from a public page into a suppressed route", () => {
  const publicFiles = ROOTS.flatMap(sourceFiles).filter(
    (f) => !INTERNAL_SOURCES.some((dir) => f.startsWith(dir)),
  );

  it("scans a meaningful number of public files", () => {
    // Guards the guard: a broken glob would make every assertion below vacuous.
    expect(publicFiles.length).toBeGreaterThan(20);
  });

  it.each(CONSENT.INTERNAL_ROUTE_PREFIXES)(
    "has no public <Link> pointing at %s",
    (prefix) => {
      const offenders = publicFiles.filter((file) =>
        linkTags(readFileSync(file, "utf8")).some((tag) =>
          pointsAt(tag, prefix),
        ),
      );

      // Use a plain <a> instead. `<Link>` keeps the document — and the pixel —
      // alive across the boundary.
      expect(offenders).toEqual([]);
    },
  );

  /**
   * ⛔ THE SAME MECHANISM, A SHARPER STAKE — finding 15.
   *
   * `CREDENTIAL_ROUTE_PREFIXES` (`/upload`, `/estimate`, `/connect`) makes the
   * provider report `analyticsGranted: false`, exactly as the internal list
   * does. And exactly as there, that gate stops OUR calls and nothing else: a
   * resident `fbevents.js` carried across the boundary by a SOFT navigation can
   * keep transmitting the current URL — which on these routes IS the
   * credential, a 90-day link into the subbie's own case.
   *
   * ⚠️ THIS PASSES ON DAY ONE, AND THAT IS THE POINT. It is a RATCHET, not a
   * bug fix: nothing links into a token route today, and the job of this test
   * is to fail the day something does. P4 adds a post-capture redirect to
   * `/upload/<token>` — it must be a DOCUMENT navigation
   * (`window.location.assign`, or a server redirect), never `router.push` or
   * `<Link>`, or it walks the pixel straight into the credential and silently
   * undoes the fix this test guards.
   */
  it.each(CONSENT.CREDENTIAL_ROUTE_PREFIXES)(
    "has no public <Link> pointing at %s",
    (prefix) => {
      const offenders = publicFiles.filter((file) =>
        linkTags(readFileSync(file, "utf8")).some((tag) =>
          pointsAt(tag, prefix),
        ),
      );

      // Use a plain <a>, or redirect server-side. `<Link>` keeps the document —
      // and the pixel — alive across the boundary.
      expect(offenders).toEqual([]);
    },
  );

  /**
   * ⛔ THE IMPERATIVE FORM OF THE SAME MISTAKE.
   *
   * `<Link>` is not the only soft navigation. `router.push` / `router.replace` keep the
   * document exactly as `<Link>` does, so a redirect written that way carries a resident
   * `fbevents.js` onto a URL that IS the credential — and none of the checks above would
   * notice, because there is no `<Link>` tag to find.
   *
   * This became load-bearing on 10 Sep 2026, when capture began redirecting to
   * `/upload/<token>`: that line is one keystroke from being "tidied" into
   * `router.push`, and the only visible consequence would be a token reaching Meta.
   * A component test cannot guard it — jsdom refuses to redefine `location` — so it is
   * guarded here, as source shape, where it is durable.
   */
  it.each(CONSENT.CREDENTIAL_ROUTE_PREFIXES)(
    "has no public router.push/replace into %s",
    (prefix) => {
      const offenders = publicFiles.filter((file) => {
        const source = readFileSync(file, "utf8");
        return new RegExp(`router\\.(push|replace)\\(\\s*[\`"']${prefix}`).test(
          source,
        );
      });

      // Use `window.location.assign`, or redirect server-side. Both discard the
      // document, and discarding the document is what discards the pixel.
      expect(offenders).toEqual([]);
    },
  );

  it("still routes the navbar's signed-in account link at /login", () => {
    // The fix must not have been "point it somewhere public". Deciding the role
    // in the browser is what /login's server-side redirect exists to avoid, so
    // the destination has to stay — only the element changes.
    const source = readFileSync(
      join("components", "site", "AccountNavLink.tsx"),
      "utf8",
    );
    expect(source).toContain('<a href="/login" />');
    expect(linkTags(source).some((tag) => pointsAt(tag, "/login"))).toBe(false);
  });
});
