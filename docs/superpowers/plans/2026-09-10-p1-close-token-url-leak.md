# P1 — Close the token-in-URL leak: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stop the Meta Pixel firing on routes whose URL path is itself a credential, so a subbie's 90-day upload token stops being transmitted to Meta — while leaving the cookie banner working on those pages.

**Architecture:** A second route predicate beside `isInternalRoute`. The consent **provider** already forces `analyticsGranted` false on internal routes, and `MetaPixel` deliberately carries no route check of its own; we keep that shape and add one more gate in the same place. The difference is that the new predicate suppresses **analytics only**, never the banner — a subbie is a data subject and must still be able to choose.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Vitest, Biome.

**Spec:** [docs/superpowers/specs/2026-09-10-grouped-document-progress-design.md](../specs/2026-09-10-grouped-document-progress-design.md) — sub-project P1.

## Global Constraints

- **British English** in all prose, comments, commit messages and PR text (`organise`, `behaviour`, `analyse`). Never respell an external identifier.
- **Never commit to `develop` or `main`.** Branch → PR → squash-merge. A PreToolUse hook enforces it.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit.
- **`npm run lint`**, never `next lint` (removed in Next 16).
- One pre-existing `noUnusedImports` warning in `lib/bank-statements/pipeline.ts` is expected and is not yours.
- ⛔ **Do not add a route check to `components/consent/MetaPixel.tsx`.** Its module doc states there is deliberately none, because the provider owns the route list. A second list is the bug this design avoids.
- ⛔ **`bannerOpen` must NOT be gated on the new predicate.** Suppressing the banner is correct for staff (*"staff are not the data subjects"*) and wrong for a subbie.

## Why this blocks everything else

After P4, **every** captured lead lands on `/upload/<token>` rather than only the WhatsApp/lead-form path. Shipping P4 before P1 multiplies the exposure at exactly the wrong moment. P1 must merge first.

## File Structure

| File | Responsibility |
| --- | --- |
| `config/consent.ts` | Add `CREDENTIAL_ROUTE_PREFIXES` beside the existing internal list |
| `lib/consent/routes.ts` | Add `isCredentialBearingRoute`; factor the shared segment-aware matcher |
| `lib/consent/context.tsx` | Derive `analyticsSuppressed`; gate `analyticsGranted` on it, leave `bannerOpen` alone |
| `lib/consent/routes.test.ts` | Predicate behaviour, including the near-miss paths |
| `lib/consent/context.test.tsx` | The asymmetry: analytics off, banner on |
| `test/no-soft-nav-into-internal-routes.test.ts` | Extend the ratchet to credential routes |
| `components/consent/MetaPixel.tsx` | **Doc only** — record that a second predicate now feeds the same gate |

---

### Task 1: The predicate

**Files:**
- Modify: `config/consent.ts`
- Modify: `lib/consent/routes.ts`
- Test: `lib/consent/routes.test.ts`

**Interfaces:**
- Consumes: `CONSENT.INTERNAL_ROUTE_PREFIXES` (existing).
- Produces: `CONSENT.CREDENTIAL_ROUTE_PREFIXES: readonly string[]` and `isCredentialBearingRoute(pathname: string | null | undefined): boolean`. Task 2 and Task 3 both consume these exact names.

- [ ] **Step 1: Write the failing test**

Append to `lib/consent/routes.test.ts`:

```ts
describe("isCredentialBearingRoute", () => {
  it("matches the token routes and their children", () => {
    expect(isCredentialBearingRoute("/upload")).toBe(true);
    expect(isCredentialBearingRoute("/upload/tok_abcdef")).toBe(true);
    expect(isCredentialBearingRoute("/estimate/tok_abcdef")).toBe(true);
  });

  it("is segment-aware, so a public near-miss keeps its analytics", () => {
    // A bare startsWith would swallow these and silently switch the pixel off
    // on a marketing page — the same trap isInternalRoute documents.
    expect(isCredentialBearingRoute("/uploads-guide")).toBe(false);
    expect(isCredentialBearingRoute("/estimates-explained")).toBe(false);
  });

  it("does not claim the internal routes", () => {
    // The two lists answer different questions and must not be merged: one
    // suppresses the banner too, the other must never do so.
    expect(isCredentialBearingRoute("/admin")).toBe(false);
    expect(isCredentialBearingRoute("/login")).toBe(false);
  });

  it("fails open on an absent pathname, like isInternalRoute", () => {
    expect(isCredentialBearingRoute(null)).toBe(false);
    expect(isCredentialBearingRoute(undefined)).toBe(false);
    expect(isCredentialBearingRoute("")).toBe(false);
  });
});
```

Add `isCredentialBearingRoute` to the existing import at the top of that file.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/consent/routes.test.ts`
Expected: FAIL — `isCredentialBearingRoute is not a function` (or a typecheck error from the import).

- [ ] **Step 3: Add the prefix list**

In `config/consent.ts`, directly beneath `INTERNAL_ROUTE_PREFIXES`:

```ts
  /**
   * Routes whose PATH IS ITSELF A SECRET.
   *
   * `/upload/<token>` and `/estimate/<token>` carry the SAME 90-day upload
   * token (one token deliberately, so revoking it closes both doors), and the
   * Meta Pixel's PageView payload includes the full document URL. So a subbie
   * who granted analytics was handing Meta a live credential that opens their
   * own case — finding 15, 10 Sep 2026.
   *
   * ⚠️ SEPARATE FROM INTERNAL_ROUTE_PREFIXES ON PURPOSE, and the two must never
   * be merged. That list suppresses the consent BANNER as well, which is right
   * for staff — "staff are not the data subjects" — and wrong here: a subbie on
   * their own upload page IS the data subject and must still be able to choose.
   * This list suppresses ANALYTICS ONLY.
   */
  CREDENTIAL_ROUTE_PREFIXES: ["/upload", "/estimate"],
```

- [ ] **Step 4: Add the predicate**

Rewrite the body of `lib/consent/routes.ts` so both predicates share one matcher:

```ts
/**
 * Segment-aware prefix match: a prefix matches only when the path equals it or
 * continues with `/`. Shared by both predicates so they cannot drift apart in
 * matching behaviour while differing — correctly — in what they suppress.
 */
function matchesPrefix(
  pathname: string,
  prefixes: readonly string[],
): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}
```

Keep `isInternalRoute`'s existing doc comment and make its body:

```ts
export function isInternalRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return matchesPrefix(pathname, CONSENT.INTERNAL_ROUTE_PREFIXES);
}
```

Then add:

```ts
/**
 * Whether `pathname` is a route whose URL carries a credential, where the Meta
 * Pixel must not run because its PageView payload includes the full URL.
 *
 * ⚠️ ANALYTICS ONLY. Unlike `isInternalRoute`, this must NOT suppress the
 * consent banner: the visitor here is the data subject, and hiding their choice
 * would be a PECR problem rather than the cosmetic one the internal list solves.
 * See lib/consent/context.tsx, which keeps `bannerOpen` on `isInternalRoute`.
 *
 * Same fail-open contract as `isInternalRoute` for a falsy pathname.
 */
export function isCredentialBearingRoute(
  pathname: string | null | undefined,
): boolean {
  if (!pathname) return false;
  return matchesPrefix(pathname, CONSENT.CREDENTIAL_ROUTE_PREFIXES);
}
```

- [ ] **Step 5: Run the tests and watch them pass**

Run: `npx vitest run lib/consent/routes.test.ts`
Expected: PASS, including the pre-existing `isInternalRoute` cases — the refactor must not change them.

- [ ] **Step 6: Commit**

```bash
git add config/consent.ts lib/consent/routes.ts lib/consent/routes.test.ts
git commit -m "feat(consent): add a credential-bearing route predicate"
```

---

### Task 2: Gate analytics on it, and only analytics

**Files:**
- Modify: `lib/consent/context.tsx`
- Test: `lib/consent/context.test.tsx`

**Interfaces:**
- Consumes: `isCredentialBearingRoute` from Task 1.
- Produces: no new exported surface. `ConsentContextValue.suppressed` keeps its exact current meaning — banner-and-analytics, internal routes only — because `components/blocks/cookie-consent.tsx` returns null on it.

- [ ] **Step 1: Write the failing test**

Append to `lib/consent/context.test.tsx`, following the file's existing pathname-mocking pattern:

```ts
it("withholds analytics on a token route but still offers the banner", async () => {
  // THE WHOLE POINT OF P1. The pixel must not run where the URL is a
  // credential, but the person reading that page is the data subject and must
  // still get a choice — so this asymmetry is the feature, not an oversight.
  setPathname("/upload/tok_abcdef");

  const { result } = renderConsent();

  await waitFor(() => expect(result.current.bannerOpen).toBe(true));
  expect(result.current.analyticsGranted).toBe(false);
  expect(result.current.suppressed).toBe(false);
});

it("still suppresses both on an internal route", async () => {
  setPathname("/admin/leads");

  const { result } = renderConsent();

  await waitFor(() => expect(result.current.suppressed).toBe(true));
  expect(result.current.bannerOpen).toBe(false);
  expect(result.current.analyticsGranted).toBe(false);
});
```

⚠️ Match the helper names this file already uses (`setPathname` / `renderConsent` are illustrative). Read the top of `lib/consent/context.test.tsx` and reuse its existing harness rather than introducing a second one.

- [ ] **Step 2: Run it and watch it fail**

Run: `npx vitest run lib/consent/context.test.tsx`
Expected: FAIL on the first test — `analyticsGranted` is `true` on `/upload/tok_abcdef` once consent is granted, because nothing suppresses it yet.

- [ ] **Step 3: Derive the second flag**

In `lib/consent/context.tsx`, beneath `const suppressed = isInternalRoute(pathname);`:

```ts
  // Analytics is ALSO withheld where the URL itself is a credential. Kept as a
  // SEPARATE derivation rather than folded into `suppressed`, because
  // `suppressed` is consumed by the banner (components/blocks/cookie-consent.tsx
  // returns null on it) and a subbie must still be offered a choice on their own
  // upload page. Merging the two would silently stop collecting consent from
  // every customer who lands on a token link.
  const analyticsSuppressed =
    suppressed || isCredentialBearingRoute(pathname);
```

Update the import on the same line as `isInternalRoute`.

- [ ] **Step 4: Use it in the memo**

Change the two lines inside `React.useMemo`:

```ts
      // Analytics answers "may the pixel load HERE", which is a wider question
      // than "is this a staff page" — see analyticsSuppressed above.
      analyticsGranted: analyticsGranted && !analyticsSuppressed,
      bannerOpen: bannerOpen && !suppressed,
```

and add `analyticsSuppressed` to the dependency array:

```ts
    [decided, analyticsGranted, bannerOpen, suppressed, analyticsSuppressed, commit],
```

- [ ] **Step 5: Run the tests and watch them pass**

Run: `npx vitest run lib/consent/context.test.tsx`
Expected: PASS, with every pre-existing case still green.

- [ ] **Step 6: Commit**

```bash
git add lib/consent/context.tsx lib/consent/context.test.tsx
git commit -m "fix(consent): withhold the pixel on credential-bearing routes"
```

---

### Task 3: Extend the soft-navigation ratchet

**Files:**
- Modify: `test/no-soft-nav-into-internal-routes.test.ts`

**Interfaces:**
- Consumes: `CONSENT.CREDENTIAL_ROUTE_PREFIXES` from Task 1.
- Produces: nothing consumed later. This is the guard that keeps **P4** honest.

⚠️ **This is the task that stops P1 being undone by P4.** `fbevents.js` has no uninstall API, so once it has loaded on a public page it stays resident for the life of the **document**. A soft navigation (`<Link>`, `router.push`) keeps that document, carrying the pixel across the boundary — Meta's automatic collection can then transmit the token URL with no call from our code. Only a **document** navigation (a plain `<a>`, a typed URL, or a server redirect) discards it. P4's post-capture redirect must therefore be a document navigation, and this test is what will catch it if someone reaches for `router.push`.

- [ ] **Step 1: Write the failing test**

In `test/no-soft-nav-into-internal-routes.test.ts`, after the existing `it.each(CONSENT.INTERNAL_ROUTE_PREFIXES)` block:

```ts
  it.each(CONSENT.CREDENTIAL_ROUTE_PREFIXES)(
    "has no public <Link> pointing at %s",
    (prefix) => {
      // Same mechanism as the internal routes above, different stake: a soft
      // navigation into /upload/<token> keeps a resident fbevents.js alive on a
      // page whose URL IS the credential. Use a plain <a>, or a server redirect.
      const offenders = publicFiles.filter((file) =>
        linkTags(readFileSync(file, "utf8")).some((tag) =>
          tag.includes(`"${prefix}`),
        ),
      );

      expect(offenders).toEqual([]);
    },
  );
```

- [ ] **Step 2: Run it**

Run: `npx vitest run test/no-soft-nav-into-internal-routes.test.ts`
Expected: **PASS immediately.** There are no such links today — verified 10 Sep 2026, the only match repo-wide is a plain `<a>` inside `components/ui/button.test.tsx`.

⚠️ A test that passes on first run is normally a smell. It is correct here because this is a **ratchet**, not a bug fix: its job is to fail the day P4 adds the redirect the wrong way. Do not "strengthen" it by making it fail now.

- [ ] **Step 3: Update the module doc**

The file's header explains the rule in terms of `INTERNAL_ROUTE_PREFIXES` only. Add beneath the existing `THE RULE.` paragraph:

```
 * TWO LISTS, ONE RULE. `CREDENTIAL_ROUTE_PREFIXES` (`/upload`, `/estimate`)
 * joins this guard for the same mechanical reason and a sharper stake: those
 * paths ARE the credential, so a resident pixel carried across the boundary
 * transmits a live 90-day token that opens the subbie's case. The consent
 * provider withholds analytics there (lib/consent/context.tsx) but, exactly as
 * for /admin, that gate stops OUR calls and nothing else.
```

- [ ] **Step 4: Run the full file again**

Run: `npx vitest run test/no-soft-nav-into-internal-routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add test/no-soft-nav-into-internal-routes.test.ts
git commit -m "test(consent): ratchet the soft-nav guard onto credential routes"
```

---

### Task 4: Correct the docs that now describe the old shape

**Files:**
- Modify: `components/consent/MetaPixel.tsx` (comment only)
- Modify: `.claude/rules/consent.md`

**Interfaces:** none. Documentation only — but the MetaPixel comment currently tells a future reader something that has become half-true, which is how the original leak survived review.

- [ ] **Step 1: Correct the MetaPixel module doc**

Replace the paragraph beginning *"There is deliberately NO route check here."* with:

```
 * There is deliberately NO route check here, and there are now TWO route lists
 * feeding the one gate this component reads. The provider forces
 * `analyticsGranted` false on internal staff routes AND on credential-bearing
 * routes (`/upload`, `/estimate`, whose URL is itself a token) — see
 * lib/consent/routes.ts. Both arrive through `analyticsGranted`, so this
 * component stays correct on all of them; adding a check here would duplicate
 * a list that is now longer and easier to get wrong.
```

- [ ] **Step 2: Record the finding in the consent rule**

In `.claude/rules/consent.md`, add to its corrections/traps section:

```markdown
- **Assuming the route gate covers every page where a URL is sensitive** — it
  covered `/admin` and `/login` only, while `/upload/<token>` and
  `/estimate/<token>` put a live 90-day credential in the URL the Pixel reports.
  The Pixel's own test comments showed the authors were alert to this shape for
  `/admin/leads/<uuid>`, so the gap was a missing entry, not a missing idea.
  **Do instead:** treat "is this URL a secret?" as a separate question from "is
  this a staff page?" — `CREDENTIAL_ROUTE_PREFIXES` answers the first and
  suppresses analytics only, because a customer must still get a banner.
```

- [ ] **Step 3: Verify the docs claim nothing false**

Run: `npx vitest run test/no-soft-nav-into-internal-routes.test.ts lib/consent/`
Expected: PASS. Re-read the MetaPixel paragraph against `lib/consent/context.tsx` and confirm it describes what the code now does.

- [ ] **Step 4: Commit**

```bash
git add components/consent/MetaPixel.tsx .claude/rules/consent.md
git commit -m "docs(consent): record the second route list and finding 15"
```

---

### Task 5: Ship it

**Files:** none — verification and PR.

- [ ] **Step 1: Full gauntlet**

```bash
npm run typecheck
npm run lint
npm run build
npx vitest run --reporter=json --outputFile=/tmp/p1-vitest.json
```

⚠️ Read `numFailedTestSuites` from that JSON, not the printed pass count: a suite that crashes on import registers **zero** tests and a green-looking summary hides it.

- [ ] **Step 2: Confirm the behaviour by hand**

On staging after deploy, with analytics **accepted**: open a marketing page and confirm `fbevents.js` loads; then open `/upload/<token>` **in a new tab** (a typed URL, not a click) and confirm no pixel request goes out and the cookie banner still appears for an undecided visitor.

⚠️ A new tab matters: clicking through would keep the document and prove nothing, which is the very failure mode Task 3 guards.

- [ ] **Step 3: Open the PR**

Title: `fix(consent): stop sending the upload token to Meta`

Body must state: what leaked and for how long; that `/estimate` carries the **same** token so both routes are covered; that the banner deliberately still renders on those pages; and that `/upload` and `/estimate` are **post-capture** pages, so no acquisition metric loses coverage.

- [ ] **Step 4: Flag the open question, do not decide it alone**

The spec leaves open whether `/cookie-policy` gains a line. Its published promise covers *income, CIS deductions and refund estimates* — a token is none of those, so the leak did not falsify it. Recommend a **factual addition**, not a correction notice, and put that recommendation in the PR for Gabriel rather than editing the page in this PR.

---

## Self-Review

**Spec coverage.** P1's section names: a separate predicate (Task 1), analytics-only suppression with the banner intact (Task 2), `/estimate` covered as the same token (Task 1), the cookie-policy question raised not answered (Task 5 Step 4), and its three tests — pixel absent with consent granted, banner present, predicates asserted separately (Tasks 1–2). The soft-navigation interaction is not in the spec's P1 section and **is** covered here (Task 3), because it is what makes the fix hold once P4 lands; the spec is updated to match.

**Placeholders.** None. Every step names a file and shows the code, except Task 2 Step 1, which deliberately defers to the existing test harness rather than inventing a second one — the file is read first, and that is an instruction, not a gap.

**Type consistency.** `isCredentialBearingRoute(pathname: string | null | undefined): boolean` and `CONSENT.CREDENTIAL_ROUTE_PREFIXES` are used with those exact names in Tasks 1, 2 and 3. `analyticsSuppressed` is local to `context.tsx` and exported nowhere. `suppressed` keeps its existing exported meaning, which Task 2's interface block states explicitly because `cookie-consent.tsx` depends on it.
