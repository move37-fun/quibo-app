# Internal-Route Consent Gate Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the cookie-consent banner and the Meta Pixel from operating on internal staff routes (`/admin`, `/login`, `/dashboard`), so the banner no longer covers the admin dashboard and admin URLs are never transmitted to Meta.

**Architecture:** One pure, unit-tested route matcher reads a prefix list from `config/consent.ts`. `CookieConsentProvider` calls `usePathname()` and, on an internal route, reports `analyticsGranted: false` and `bannerOpen: false` while exposing a new `suppressed` flag. Both existing consumers then do the right thing: the banner returns `null` on `suppressed`, and `MetaPixel` needs no logic change because it already gates on `analyticsGranted`. The gate is recomputed every render and never writes the cookie, so a staff member's stored choice survives.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest 3, `@testing-library/react` 16, jsdom 29, Biome.

## Global Constraints

- **`environment: "node"` is the Vitest default** in `vitest.config.ts`. Every component/provider test file MUST start with the pragma `// @vitest-environment jsdom` on line 1.
- **There is NO `@testing-library/jest-dom`.** Use plain Vitest matchers: `toBe`, `toBeNull`, `toBeTruthy`, `toMatchObject`, `container.innerHTML`. Never `toBeInTheDocument()` / `toBeEmptyDOMElement()`.
- **Route prefixes are `["/admin", "/login", "/dashboard"]`** — exactly these three, mirroring the `middleware.ts` matcher minus `/api/admin`.
- **The gate must never write or clear the consent cookie.** It is derived per render from the pathname only.
- **Matching is segment-aware and case-sensitive.** `/admin` and `/admin/leads/x` match; `/administrator`, `/admin-guide`, `/ADMIN` do not.
- **A falsy pathname returns `false`** (treated as public), because wrongly hiding the banner on a public page is a PECR compliance problem while wrongly showing it on an internal page is only cosmetic.
- **Tests live beside their source** (`lib/consent/routes.test.ts`, not a `tests/` tree) and use **relative imports** for the module under test, matching `lib/admin/*.test.ts`.
- **Commit style:** Conventional Commits. Never commit to `develop`/`main` — a PreToolUse hook blocks it. Work stays on `fix/consent-internal-routes`.
- **No green, no commit:** the task's tests must pass before its commit step.

---

## Prerequisite: worktree dependencies

This worktree has **no `node_modules`** of its own, and `vitest.config.ts` documents the failure mode: React resolves to `null` and component tests die with `Cannot read properties of null (reading 'useContext')`, which reads like a bug in our code rather than a missing install.

- [ ] **Step 1: Confirm dependencies are installed**

Run: `ls node_modules/.bin/vitest`
Expected: the path prints. If it does not, run `npm ci` (takes several minutes; ~1.1G) and then re-check.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `config/consent.ts` | Declares `INTERNAL_ROUTE_PREFIXES`. Already the single source of truth for the consent layer; holds data, no logic. |
| `lib/consent/routes.ts` | The one pure predicate `isInternalRoute(pathname)`. No React, no DOM — unit-testable without mocks. |
| `lib/consent/context.tsx` | Owns consent state and now the route gate. The only place that knows consent is route-scoped. |
| `components/blocks/cookie-consent.tsx` | Renders the banner. Learns nothing about routes — reads `suppressed`. |
| `components/consent/MetaPixel.tsx` | Renders the pixel. No logic change; docblock records where the route gate lives. |
| `vitest.config.ts` | Gains a test-env pixel ID so the pixel's gate is testable at all. |
| `.claude/rules/consent.md` | New. Auto-loads on consent-file edits via `paths` frontmatter. |
| `CLAUDE.md` | One summary + pointer line, matching all nine existing rules. |

---

### Task 1: Pure route matcher

**Files:**
- Modify: `config/consent.ts` (add `INTERNAL_ROUTE_PREFIXES` inside the `CONSENT` object)
- Create: `lib/consent/routes.ts`
- Test: `lib/consent/routes.test.ts`

**Interfaces:**
- Consumes: `CONSENT` from `@/config/consent`.
- Produces: `isInternalRoute(pathname: string): boolean`, imported by Task 2 as `@/lib/consent/routes`.

- [ ] **Step 1: Write the failing test**

Create `lib/consent/routes.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { isInternalRoute } from "./routes";

describe("isInternalRoute", () => {
  it("matches the internal roots and their descendants", () => {
    expect(isInternalRoute("/admin")).toBe(true);
    expect(isInternalRoute("/admin/")).toBe(true);
    expect(isInternalRoute("/admin/leads/abc-123")).toBe(true);
    expect(isInternalRoute("/login")).toBe(true);
    expect(isInternalRoute("/dashboard")).toBe(true);
    expect(isInternalRoute("/dashboard/anything")).toBe(true);
  });

  it("leaves public routes alone", () => {
    expect(isInternalRoute("/")).toBe(false);
    expect(isInternalRoute("/privacy")).toBe(false);
    expect(isInternalRoute("/cookie-policy")).toBe(false);
    // A public, token-gated customer route has a real data subject on it —
    // consent applies. (/connect is the bank-feed handoff, not document upload.)
    expect(isInternalRoute("/connect/tok123")).toBe(false);
  });

  // A bare startsWith() would match these and silently suppress the banner on a
  // public page, which is the compliance-shaped direction of this bug.
  it("does not match paths that merely share a prefix", () => {
    expect(isInternalRoute("/administrator")).toBe(false);
    expect(isInternalRoute("/admin-guide")).toBe(false);
    expect(isInternalRoute("/logins")).toBe(false);
  });

  it("is case-sensitive, like Next's own routing", () => {
    expect(isInternalRoute("/ADMIN")).toBe(false);
  });

  // Fails open to the banner: a missing pathname must not suppress consent.
  it("treats a falsy pathname as public", () => {
    expect(isInternalRoute("")).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npx vitest run lib/consent/routes.test.ts`
Expected: FAIL — cannot resolve `./routes`.

- [ ] **Step 3: Add the prefix list to `config/consent.ts`**

Insert inside the `CONSENT` object, immediately after the `VERSION: 1,` line:

```ts
  /**
   * Routes where the consent layer does not apply: internal staff surfaces
   * rather than public pages with a data subject on them. On these paths the
   * banner never renders and analytics is never granted, whatever the stored
   * cookie says.
   *
   * Deliberately mirrors the `middleware.ts` matcher, minus `/api/admin` (which
   * renders no client components) — keep the two in lockstep.
   */
  INTERNAL_ROUTE_PREFIXES: ["/admin", "/login", "/dashboard"],
```

- [ ] **Step 4: Write the matcher**

Create `lib/consent/routes.ts`:

```ts
/**
 * Which routes the consent layer applies to.
 *
 * Kept separate from lib/consent/context.tsx so the rule is pure and testable
 * without React or a DOM, matching lib/admin/phone.ts and lib/admin/status.ts.
 */

import { CONSENT } from "@/config/consent";

/**
 * Whether `pathname` is an internal staff route, where the consent layer does
 * not apply.
 *
 * Segment-aware rather than a bare `startsWith`: a prefix matches only when the
 * path equals it or continues with `/`. Naive prefix matching would also swallow
 * a future public page such as `/admin-guide` and suppress its banner — a PECR
 * problem, not a cosmetic one.
 *
 * Case-sensitive, mirroring Next's routing, where `/ADMIN` resolves to no route.
 * A falsy pathname returns false (treated as public) for the same asymmetry:
 * wrongly showing the banner on an internal page is the cosmetic bug this fixes,
 * whereas wrongly hiding it on a public page breaks consent collection.
 */
export function isInternalRoute(pathname: string): boolean {
  if (!pathname) return false;
  return CONSENT.INTERNAL_ROUTE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
```

- [ ] **Step 5: Run the test and verify it passes**

Run: `npx vitest run lib/consent/routes.test.ts`
Expected: PASS, 5 tests.

- [ ] **Step 6: Prove the test can fail**

Temporarily change the matcher body to `return CONSENT.INTERNAL_ROUTE_PREFIXES.some((prefix) => pathname.startsWith(prefix));` and re-run.
Expected: the "does not match paths that merely share a prefix" test FAILS. Restore the correct implementation and confirm green again. This proves the segment-awareness assertion is load-bearing rather than vacuous.

- [ ] **Step 7: Commit**

```bash
git add config/consent.ts lib/consent/routes.ts lib/consent/routes.test.ts
git commit -m "feat(consent): add a pure internal-route matcher"
```

---

### Task 2: Gate the provider

**Files:**
- Modify: `lib/consent/context.tsx`
- Test: `lib/consent/context.test.tsx` (new — the consent module's first provider test)

**Interfaces:**
- Consumes: `isInternalRoute` from `@/lib/consent/routes` (Task 1).
- Produces: `ConsentContextValue` gains `suppressed: boolean`. `analyticsGranted` and `bannerOpen` are now `false` whenever `suppressed` is true. Task 3 reads `suppressed`; Task 4 relies on `analyticsGranted`.

- [ ] **Step 1: Write the failing test**

Create `lib/consent/context.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * The consent module's first tests. What matters here is that the route gate
 * changes what the context REPORTS without touching what the user CHOSE — the
 * stored cookie has to survive a trip through /admin.
 */

import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT } from "@/config/consent";
import { CookieConsentProvider, useConsent } from "./context";

// usePathname is the only router API the provider touches.
const mocks = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));

/** Write a valid, current-version "analytics granted" cookie. */
function grantConsentCookie() {
  const value = { v: CONSENT.VERSION, analytics_ads: true, ts: 0 };
  document.cookie = `${CONSENT.COOKIE_NAME}=${encodeURIComponent(
    JSON.stringify(value),
  )}; Path=/`;
}

function Probe() {
  const { analyticsGranted, suppressed, bannerOpen, decided } = useConsent();
  return (
    <span data-testid="probe">
      {JSON.stringify({ analyticsGranted, suppressed, bannerOpen, decided })}
    </span>
  );
}

function renderProbe() {
  render(
    <CookieConsentProvider>
      <Probe />
    </CookieConsentProvider>,
  );
  return JSON.parse(screen.getByTestId("probe").textContent ?? "{}") as {
    analyticsGranted: boolean;
    suppressed: boolean;
    bannerOpen: boolean;
    decided: boolean;
  };
}

describe("CookieConsentProvider route gating", () => {
  beforeEach(() => {
    mocks.pathname = "/";
    grantConsentCookie();
  });

  afterEach(() => {
    document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
  });

  it("honours a granted choice on a public route", () => {
    expect(renderProbe()).toMatchObject({
      analyticsGranted: true,
      suppressed: false,
    });
  });

  it("reports analytics as not granted on an internal route", () => {
    mocks.pathname = "/admin/leads/abc-123";
    expect(renderProbe()).toMatchObject({
      analyticsGranted: false,
      suppressed: true,
      bannerOpen: false,
    });
  });

  it("still reports a choice as decided on an internal route", () => {
    mocks.pathname = "/admin";
    // `decided` answers "has the user chosen", which the route doesn't change.
    expect(renderProbe()).toMatchObject({ decided: true, suppressed: true });
  });

  it("leaves the stored choice untouched on an internal route", () => {
    mocks.pathname = "/admin";
    renderProbe();
    // The gate must be derived, never destructive — returning to a public page
    // has to restore the user's real preference.
    expect(decodeURIComponent(document.cookie)).toContain(
      '"analytics_ads":true',
    );
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npx vitest run lib/consent/context.test.tsx`
Expected: FAIL — the internal-route tests report `analyticsGranted: true` and `suppressed: undefined`, because no gate exists yet.

- [ ] **Step 3: Add the gate to the provider**

In `lib/consent/context.tsx`, add these two imports at the top of the import block:

```tsx
import { usePathname } from "next/navigation";
import { isInternalRoute } from "@/lib/consent/routes";
```

Add the field to the interface, after the `bannerOpen` entry:

```tsx
  /**
   * True on internal staff routes, where the consent layer does not apply.
   * When set, `analyticsGranted` and `bannerOpen` are both forced false
   * regardless of the stored cookie: this answers "may analytics load *here*",
   * not "what did the user choose". Consumers that render consent UI should
   * return null on it.
   */
  suppressed: boolean;
```

Inside `CookieConsentProvider`, after the three `useState` calls and before the `useEffect`:

```tsx
  // Derived every render from the live pathname and never persisted. The stored
  // choice must survive a visit to /admin, and the gate must re-evaluate on
  // client navigation — doing this inside the mount effect would fire once and
  // then miss every later navigation.
  const pathname = usePathname();
  const suppressed = isInternalRoute(pathname);
```

Replace the `useMemo` value with:

```tsx
  const value = React.useMemo<ConsentContextValue>(
    () => ({
      decided,
      // Both forced off on internal routes. `analyticsGranted` is the gate every
      // consumer already reads, which is why MetaPixel needs no route check.
      analyticsGranted: analyticsGranted && !suppressed,
      bannerOpen: bannerOpen && !suppressed,
      suppressed,
      acceptAll: () => commit(true),
      rejectAll: () => commit(false),
      savePreferences: (analyticsAds: boolean) => commit(analyticsAds),
      openSettings: () => setBannerOpen(true),
      closeBanner: () => setBannerOpen(false),
    }),
    [decided, analyticsGranted, bannerOpen, suppressed, commit],
  );
```

Also update the provider's file docblock: after the existing sentence about `decided`, add — `The provider is additionally route-aware: on internal staff routes (see lib/consent/routes.ts) it reports analytics as not granted and keeps the banner closed, without altering the stored cookie.`

- [ ] **Step 4: Run the test and verify it passes**

Run: `npx vitest run lib/consent/context.test.tsx`
Expected: PASS, 4 tests.

- [ ] **Step 5: Confirm nothing else regressed**

Run: `npx vitest run lib/consent`
Expected: PASS — Task 1's 5 tests plus these 4.

- [ ] **Step 6: Commit**

```bash
git add lib/consent/context.tsx lib/consent/context.test.tsx
git commit -m "fix(consent): never grant analytics on internal staff routes"
```

---

### Task 3: Unmount the banner on internal routes

**Files:**
- Modify: `components/blocks/cookie-consent.tsx`
- Test: `components/blocks/cookie-consent.test.tsx` (new)

**Interfaces:**
- Consumes: `suppressed` from `useConsent()` (Task 2).
- Produces: nothing consumed by later tasks.

- [ ] **Step 1: Write the failing test**

Create `components/blocks/cookie-consent.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * The banner used to render on every route, so it sat on top of the admin
 * dashboard — on /admin/whatsapp it covered several conversation rows. It is
 * deliberately kept mounted when closed (parked off-screen so reopening
 * re-animates), which is why "closed" is not good enough here: on an internal
 * route it must not be in the DOM at all.
 */

import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT } from "@/config/consent";
import { CookieConsentProvider } from "@/lib/consent/context";
import { CookieConsent } from "./cookie-consent";

const mocks = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));

function renderBanner() {
  return render(
    <CookieConsentProvider>
      <CookieConsent />
    </CookieConsentProvider>,
  );
}

describe("CookieConsent", () => {
  beforeEach(() => {
    mocks.pathname = "/";
    // No stored choice ⇒ an undecided visitor, so the banner wants to open.
    document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
  });

  afterEach(() => {
    document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
  });

  it("shows for an undecided visitor on a public route", async () => {
    renderBanner();
    // isOpen is set inside a requestAnimationFrame, so this must await. Until
    // then the dialog carries aria-hidden and findByRole ignores it.
    expect(await screen.findByRole("dialog")).toBeTruthy();
  });

  it("renders nothing at all on an internal route", () => {
    mocks.pathname = "/admin/whatsapp";
    const { container } = renderBanner();
    // Not merely closed — absent. A parked-off-screen Card would still be DOM
    // inside the admin shell.
    expect(container.innerHTML).toBe("");
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npx vitest run components/blocks/cookie-consent.test.tsx`
Expected: the internal-route test FAILS — `container.innerHTML` holds the parked banner markup, because the component does not yet read `suppressed`.

- [ ] **Step 3: Read `suppressed` and return null**

In `components/blocks/cookie-consent.tsx`, add `suppressed` to the destructured `useConsent()` call:

```tsx
  const {
    bannerOpen,
    analyticsGranted,
    acceptAll,
    rejectAll,
    savePreferences,
    suppressed,
  } = useConsent();
```

Then, **after the `React.useEffect` block and immediately before the `return (`**, insert:

```tsx
  // Internal staff route: render nothing. This sits AFTER every hook on
  // purpose — an early return above them would be a conditional hook call.
  // The effect above still runs and harmlessly takes its setIsOpen(false)
  // branch, since the provider forces bannerOpen false when suppressed.
  if (suppressed) return null;
```

Update the component's file docblock: after the existing paragraph about consent logic, add — `The banner is route-scoped: it renders nothing on internal staff routes (the provider's suppressed flag), because staff are not the data subjects being asked to consent to marketing analytics.`

- [ ] **Step 4: Run the test and verify it passes**

Run: `npx vitest run components/blocks/cookie-consent.test.tsx`
Expected: PASS, 2 tests.

- [ ] **Step 5: Commit**

```bash
git add components/blocks/cookie-consent.tsx components/blocks/cookie-consent.test.tsx
git commit -m "fix(consent): stop the banner rendering over internal routes"
```

---

### Task 4: Pin that the Meta Pixel never loads on internal routes

This is the regression guard for the privacy half of the change: a staff member who had accepted analytics on the public site was loading `fbq` on `/admin` and firing `PageView`, which transmits the page URL — so `/admin/leads/<uuid>` reached Meta.

**Files:**
- Modify: `vitest.config.ts` (add a test-env pixel ID)
- Modify: `components/consent/MetaPixel.tsx` (**docblock only — no logic change**)
- Test: `components/consent/MetaPixel.test.tsx` (new)

**Interfaces:**
- Consumes: `analyticsGranted` from `useConsent()` (Task 2).
- Produces: nothing.

- [ ] **Step 1: Make the pixel gate testable**

`MetaPixel` reads `const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID;` at **module scope**, so it is captured at import time and `vi.stubEnv` cannot reach it afterwards. With no ID the component returns `null` on every route and the test below would pass vacuously.

In `vitest.config.ts`, inside the `test` block, add:

```ts
    // MetaPixel captures NEXT_PUBLIC_META_PIXEL_ID at module scope, so it must be
    // present before import or the component returns null on every route and its
    // route-gating test would pass without testing anything. A dummy ID keeps the
    // gate exercisable; no test performs a real network call.
    env: { NEXT_PUBLIC_META_PIXEL_ID: "0000000000000000" },
```

- [ ] **Step 2: Write the failing test**

Create `components/consent/MetaPixel.test.tsx`:

```tsx
// @vitest-environment jsdom

/**
 * Guards the privacy property, not just the render: consent is a domain-wide
 * cookie, so a staff member who accepted analytics on the marketing site was
 * loading the pixel on /admin too. Meta's PageView carries the page URL, which
 * means /admin/leads/<uuid> — an internal record view — reached Meta.
 *
 * The public-route case is the control. Without it a null-on-/admin assertion
 * would pass even if the component were broken into never rendering.
 */

import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CONSENT } from "@/config/consent";
import { CookieConsentProvider } from "@/lib/consent/context";
import { MetaPixel } from "./MetaPixel";

const mocks = vi.hoisted(() => ({ pathname: "/" }));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
}));

// A div, not a real <script>: we only need to detect that the pixel bootstrap
// was rendered, and jsdom need not execute anything.
vi.mock("next/script", () => ({
  default: ({ id }: { id?: string }) => (
    <div data-testid={id ?? "next-script"} />
  ),
}));

function grantConsentCookie() {
  const value = { v: CONSENT.VERSION, analytics_ads: true, ts: 0 };
  document.cookie = `${CONSENT.COOKIE_NAME}=${encodeURIComponent(
    JSON.stringify(value),
  )}; Path=/`;
}

function renderPixel() {
  return render(
    <CookieConsentProvider>
      <MetaPixel />
    </CookieConsentProvider>,
  );
}

describe("MetaPixel", () => {
  beforeEach(() => {
    mocks.pathname = "/";
    grantConsentCookie();
  });

  afterEach(() => {
    document.cookie = `${CONSENT.COOKIE_NAME}=; Path=/; Max-Age=0`;
  });

  it("loads on a public route once analytics is granted", () => {
    renderPixel();
    expect(screen.getByTestId("meta-pixel-base")).toBeTruthy();
  });

  it("does not load on an internal route even with consent granted", () => {
    mocks.pathname = "/admin/leads/abc-123";
    const { container } = renderPixel();
    expect(screen.queryByTestId("meta-pixel-base")).toBeNull();
    // Nothing at all, including the <noscript> beacon img.
    expect(container.innerHTML).toBe("");
  });
});
```

- [ ] **Step 3: Run the test and verify the right half fails**

Run: `npx vitest run components/consent/MetaPixel.test.tsx`
Expected: BOTH tests pass **only if** Task 2 is already committed. Confirm the guard is real by temporarily reverting the provider's `analyticsGranted: analyticsGranted && !suppressed` to `analyticsGranted`, re-running, and seeing the internal-route test FAIL. Restore it and confirm green. Record both outcomes in the task report.

- [ ] **Step 4: Record the reasoning in the component docblock**

In `components/consent/MetaPixel.tsx`, append to the existing docblock, before the closing `*/`:

```
 * There is deliberately NO route check here. The provider forces
 * `analyticsGranted` false on internal staff routes (lib/consent/routes.ts), so
 * this component is already correct on /admin — a second check would duplicate
 * the route list. Note the pixel is not torn down on a soft navigation away from
 * a public page: `fbq` stays resident, but no PageView fires because the effect
 * is gated, so no admin URL is transmitted. Same reload-to-clear policy as revoke.
```

- [ ] **Step 5: Run the full suite**

Run: `npm test`
Expected: PASS — every pre-existing test plus the new ones. The new `vitest.config.ts` `env` entry now applies to all tests; confirm nothing that renders a consent-aware tree changed behaviour.

- [ ] **Step 6: Commit**

```bash
git add vitest.config.ts components/consent/MetaPixel.tsx components/consent/MetaPixel.test.tsx
git commit -m "test(consent): pin that the Meta Pixel never loads on internal routes"
```

---

### Task 5: Record the invariant

**Files:**
- Create: `.claude/rules/consent.md`
- Modify: `CLAUDE.md` (one summary + pointer line)

**Interfaces:** none — documentation only.

- [ ] **Step 1: Write the rule file**

Create `.claude/rules/consent.md`. Copy the frontmatter shape from `.claude/rules/analytics-events.md` (a `paths` list, then the two `>` note lines):

```markdown
---
paths:
  - "config/consent.ts"
  - "lib/consent/**"
  - "components/consent/**"
  - "components/blocks/cookie-consent.tsx"
---

# Cookie consent & the Meta Pixel

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

**The layer:** [config/consent.ts](../../config/consent.ts) holds every constant and
copy string (cookie name, 182-day expiry, schema `VERSION`, the two permitted pixel
events, the internal-route list) → [lib/consent/cookie.ts](../../lib/consent/cookie.ts)
reads/writes the first-party `quibo_consent` cookie, the defensible PECR artifact →
[lib/consent/context.tsx](../../lib/consent/context.tsx) is the single provider, mounted
in [app/layout.tsx](../../app/layout.tsx) around the whole tree →
[components/blocks/cookie-consent.tsx](../../components/blocks/cookie-consent.tsx) (the
banner) and [components/consent/MetaPixel.tsx](../../components/consent/MetaPixel.tsx)
both read it. `analytics_ads` is opt-in, never pre-ticked, and defaults to NOT granted.

**Consent is route-scoped, and the gate lives in the provider.** On the internal staff
routes in `CONSENT.INTERNAL_ROUTE_PREFIXES` (`/admin`, `/login`, `/dashboard`) the
provider reports `analyticsGranted: false` and `bannerOpen: false` and sets `suppressed`,
whatever the cookie says. **Do not add a second route check in a consumer** — read
`suppressed` (to render nothing) or `analyticsGranted` (to stay off) and let the provider
decide. That is why `MetaPixel` contains no route logic.

- **Why it exists, concretely.** The banner used to cover the admin dashboard — on
  `/admin/whatsapp` it hid several conversation rows. Worse, the cookie is `Path=/`, so a
  staff member who accepted analytics on the marketing site loaded `fbq` on `/admin` as
  well, and Meta's `PageView` carries the page URL: `/admin/leads/<uuid>` was being sent
  to Meta, disclosing which customer record a staff member opened. Staff are not the data
  subjects being asked to consent to marketing analytics on an internal tool.
- **Keep the prefix list in lockstep with the `middleware.ts` matcher** (which is
  `/admin`, `/login`, `/dashboard`, `/api/admin`). `/api/admin` is omitted here because it
  renders no client components. `/upload/[token]` (a subbie uploads CIS documents) and
  `/connect/[token]` (the bank-feed handoff, currently dark — `BANK_FEED_ENABLED`
  defaults false) are deliberately **public**, not internal — a real data subject is
  present at each, so consent applies normally.
- **The matcher is segment-aware and case-sensitive** ([lib/consent/routes.ts](../../lib/consent/routes.ts),
  pure + tested). A bare `startsWith` would swallow a future `/admin-guide` marketing page
  and suppress its banner. A falsy pathname is treated as **public**: wrongly showing the
  banner on an internal page is cosmetic, wrongly hiding it on a public page breaks
  consent collection, so it fails open to the banner.
- **The gate never writes the cookie.** It is derived per render from `usePathname()`, so
  a staff member's stored choice survives a visit to `/admin` and is restored on the way
  out. Putting it in the mount effect would fire once and miss every later navigation.
- **Known limitation, accepted: no runtime teardown.** A full page load of `/admin` never
  loads the pixel. On a *soft* navigation from a public page where consent was granted,
  `fbq` stays resident in memory — but no `PageView` fires, because the effect is gated,
  so no admin URL is transmitted. This matches the layer's existing revoke policy
  ("reload-to-clear; no runtime teardown") rather than inventing a second one.
- **Hard limits on pixel events** (also in `config/consent.ts`): `PageView` and `Lead`
  only — no `CompleteRegistration`/`Purchase`/custom events, and never any monetary or tax
  figure as an event parameter. Both are bare events.
```

- [ ] **Step 2: Add the CLAUDE.md pointer**

Every one of the nine existing rules has a summary + pointer line, so the new one needs
one too or it is undiscoverable from the top level.

Anchor: `CLAUDE.md` currently carries the lead-capture pointer at **line 167**, whose text
begins `> Full detail (flows, endpoints, stores, invariants) → [.claude/rules/lead-capture.md]`.
Insert the new pointer as its own blockquote **immediately after that line** (line numbers
may have shifted — match on the text, not the number):

```markdown
> Cookie consent + the Meta Pixel (the `quibo_consent` cookie, the opt-in analytics
> category, and the **route gate that keeps both off `/admin`, `/login` and
> `/dashboard`**) → [.claude/rules/consent.md](.claude/rules/consent.md) — loaded
> automatically when you work in these files.
```

- [ ] **Step 3: Verify the docs are accurate**

Re-read the rule file against the code you actually wrote. Confirm every path resolves,
the prefix list matches `config/consent.ts` exactly, and no claim overstates what shipped
(in particular the teardown limitation, which must not be described as a full fix).

Run: `npx vitest run lib/consent components/consent components/blocks/cookie-consent.test.tsx`
Expected: PASS — 11 tests across the four files.

- [ ] **Step 4: Commit**

```bash
git add .claude/rules/consent.md CLAUDE.md
git commit -m "docs(consent): record the route-scoped consent invariant"
```

---

## Final Verification

- [ ] **Step 1: Full gates**

```bash
npm test
npm run typecheck
npm run lint
npm run build
```

All four must pass. `npm run lint` is Biome — `next lint` no longer exists in Next 16.

- [ ] **Step 2: Manual browser check**

With `ADMIN_DASHBOARD_ENABLED="true"` in `.dev.vars`, run `npm run dev`, then:

1. On `/`, **Accept** cookies. Confirm in DevTools → Network that `connect.facebook.net` is requested.
2. Sign in and open `/admin/whatsapp`. Confirm **no banner** anywhere near the conversation list, and **no `connect.facebook.net` request** on a hard reload of that URL.
3. Navigate back to `/`. Confirm the banner stays hidden (the choice survived) and the pixel loads again.

Step 3 is the one that catches a destructive gate — if the cookie were being cleared, the banner would reappear.

- [ ] **Step 3: Open the PR**

Branch is `fix/consent-internal-routes`. PR into `develop`. Title — this becomes the squashed commit message, so it must be a Conventional Commit:

```
fix(consent): keep the cookie banner and Meta Pixel off internal routes
```

Body should state both halves: the banner no longer covers the admin dashboard, and admin URLs are no longer transmitted to Meta when a staff member has consented on the public site.

---

## Out of Scope

- Runtime `fbq` teardown — see the accepted limitation.
- Server-side pagination and bulk actions (Things `6HQkinwzq4N3A5t33KUihr`, `VXjDjRYWZibQJRRLzYSrgs`) — both correctly Someday.
- The `profiles.invited_by` unindexed FK from the performance advisor — recorded on the Things project, not this PR.
