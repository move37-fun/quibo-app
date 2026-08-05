# Keep the cookie banner and Meta Pixel off internal routes

**Date:** 2026-08-04
**Status:** approved
**Things task:** `WCxyp9fA8d31Cvo6ynpnBm` — "Stop the cookie-consent banner rendering over the admin dashboard"

## Context

The customer-facing cookie-consent banner renders on top of the internal admin
dashboard. On `/admin/whatsapp` it sits over the bottom-left of the conversation
list and hides several rows until dismissed. That is the reported symptom, and it
is a marketing-consent affordance being shown to staff on an internal tool:
staff are not the data subjects being asked to consent to Meta Pixel analytics on
an internal page.

Investigating it surfaced a second, more serious problem that the original task
only flagged as "worth confirming".

### The Meta Pixel loads on admin routes

`NEXT_PUBLIC_META_PIXEL_ID` holds a real 16-digit pixel ID in both `.env` and
`.env.production`, so the pixel is live in production.
[components/consent/MetaPixel.tsx](../../../components/consent/MetaPixel.tsx)
gates only on `analyticsGranted && PIXEL_ID`. There is no route check anywhere in
the consent layer.

Consent is stored in a first-party cookie at `Path=/`, so it is domain-wide. That
produces this sequence:

1. A staff member accepts analytics cookies on the public marketing site.
2. They later sign in to `/admin`.
3. `MetaPixel` sees `analyticsGranted === true`, injects the `fbq` bootstrap, and
   fires `PageView`.
4. Its effect re-fires `PageView` on every client navigation while consent holds.

Meta's `PageView` transmits the page URL. So `/admin/leads/<lead-uuid>` is sent to
Meta — an internal URL revealing that a staff member opened a specific customer
record. The lead UUID is opaque rather than directly identifying, but the event
still discloses internal application structure and per-record access, correlated
with the staff member's own Meta identity.

This is narrow: it requires prior consent on the same domain. It is not
theoretical, because the likeliest person to have accepted cookies on the
marketing site and then signed in to admin is whoever is developing both.

### Why it went unnoticed

The admin dashboard is behind `ADMIN_DASHBOARD_ENABLED` and needs a magic-link
sign-in, so nobody had been looking at it in a browser. The banner has presumably
been overlapping admin since it shipped.

## Root cause

Not "two components render in the wrong place". The cause is that **consent state
is treated as global when it is only meaningful on public routes**. Nothing in the
consent layer knows that some routes are internal, so every current *and future*
consumer of consent state inherits the defect. Gating the two existing components
individually would fix today's symptoms and leave the cause in place.

The fix therefore belongs at the source: the provider that owns consent state.

## Design

### Route list — `config/consent.ts`

Add to the `CONSENT` object:

```ts
/**
 * Routes where the consent layer does not apply: internal staff surfaces, not
 * public pages with data subjects on them. Deliberately mirrors the middleware
 * matcher (minus /api/admin, which never renders client components) — keep the
 * two in lockstep.
 */
INTERNAL_ROUTE_PREFIXES: ["/admin", "/login", "/dashboard"],
```

This file already declares itself "the single source of truth for the consent
layer" and instructs callers to change consent behaviour there rather than in the
components, so the list belongs here rather than in a new module.

`/api/admin` is excluded because it renders no client components. `/upload/[token]`
(CIS document upload) and `/connect/[token]` (the bank-feed handoff, dark by
default — `BANK_FEED_ENABLED` is false) are deliberately **not** internal — both
are public, token-gated customer routes with a real data subject on them, so
consent applies there normally.

### Pure matcher — `lib/consent/routes.ts` (new)

```ts
export function isInternalRoute(pathname: string): boolean
```

Segment-aware, not `startsWith`: a prefix matches when the path equals it or
continues with `/`. So `/admin`, `/admin/` and `/admin/leads/x` match, while
`/administrator` and a future `/admin-guide` marketing page do not. Naive prefix
matching would silently suppress consent on a public page.

Two edge cases, both decided deliberately:

- **Case-sensitive.** `/ADMIN` does not match, mirroring Next's own routing,
  where that path resolves to no route at all.
- **A falsy `pathname` returns `false`** (treated as public). This fails *open to
  the banner*, which is the safe direction: wrongly showing the banner on an
  internal page is the cosmetic bug this spec fixes, whereas wrongly suppressing
  it on a public page is a PECR compliance problem. The asymmetry decides it.

Pure and dependency-free so it is unit-testable without mocks, matching the
established `lib/admin/phone.ts` and `lib/admin/status.ts` pattern.

### Provider — `lib/consent/context.tsx`

`CookieConsentProvider` calls `usePathname()` and computes
`suppressed = isInternalRoute(pathname)`. When suppressed the context reports:

- `analyticsGranted: false` — the pixel gate every consumer already reads
- `bannerOpen: false` — no banner
- `suppressed: true` — new field, so the banner can unmount without knowing the
  route list

`suppressed` is added to `ConsentContextValue` with a docblock explaining that on
internal routes the reported `analyticsGranted` deliberately **diverges from the
stored cookie**: it answers "may analytics load *here*", not "what did the user
choose".

**The gate never writes the cookie.** It is computed per render from the pathname,
so a staff member's stored choice survives untouched and navigating back to a
public page restores normal behaviour. This is why the gate cannot live in the
provider's mount effect — that would fire once and miss every later navigation.

`usePathname()` in a component wrapping the whole tree is already proven safe in
this codebase: `MetaPixel` sits in the same root layout and already uses it. The
provider is already a client component, and its context value is already
memoised, so the added hook costs nothing meaningful.

### Banner — `components/blocks/cookie-consent.tsx`

Add `if (suppressed) return null;`.

**Placement matters.** The component calls `useConsent()` plus three
`React.useState` hooks and a `React.useEffect` before it returns any JSX. The
early return must go **after all of those**, immediately before the `return (`
— putting it at the top of the function would be a conditional return before
hooks and would violate the Rules of Hooks.

The component is deliberately kept mounted when closed (parked off-screen with
`pointer-events-none`) so reopening from the footer re-runs the slide-up
animation. That is right on public pages and wrong on internal ones, where it
leaves an invisible `Card` in the admin DOM. Unmounting is what actually clears
the conversation rows.

The existing effect still runs on internal routes, harmlessly: `bannerOpen` is
forced `false`, so it takes the `setIsOpen(false)` branch and schedules no
animation frame.

### Pixel — `components/consent/MetaPixel.tsx`

**No logic change.** It already returns `null` when `analyticsGranted` is false,
which the provider now guarantees on internal routes. Its docblock gains a line
recording that the route gate lives in the provider, so a future reader does not
add a redundant second check.

## Known limitation, accepted

A full page load of `/admin` — the normal path, since staff arrive via magic-link
sign-in — never loads the pixel at all.

A *soft* client navigation from a public page where consent was granted is
different: `MetaPixel` unmounts, but the `fbq` script already injected into the
document stays resident in memory. No admin URL is transmitted, because
`PageView` is fired only by `MetaPixel`'s effect and that effect is gated on
`analyticsGranted` — so the disclosure is closed. But `window.fbq` remains
defined.

No runtime teardown is being added. The consent layer already made exactly this
trade for revoke — its docblock states "on revoke the choice is persisted and the
pixel simply doesn't load on the next page load (reload-to-clear; no runtime
teardown)". Matching that established policy beats inventing a second one for a
case that transmits nothing. Recorded in the rule file as a known property.

## Behaviour

| Route | Stored choice | Banner | Pixel |
| --- | --- | --- | --- |
| `/` | none | shows | not loaded |
| `/` | accepted | hidden | loaded |
| `/` | rejected | hidden | not loaded |
| `/admin/*` | none | not rendered | not loaded |
| `/admin/*` | **accepted** | **not rendered** | **not loaded** ← the bug |
| `/login`, `/dashboard/*` | any | not rendered | not loaded |
| `/connect/<token>` | none | shows | not loaded |

## Tests

The consent module currently has **no test coverage at all**
(`lib/leads/consent-method.test.ts` is unrelated lead-provenance work). These are
its first tests.

| File | Covers |
| --- | --- |
| `lib/consent/routes.test.ts` | Pure, no mocks. `/admin`, `/admin/`, `/admin/leads/x`, `/login`, `/dashboard/x` → true. `/`, `/privacy`, `/cookie-policy`, `/connect/tok` → false. **`/administrator` and `/admin-guide` → false** — the prefix-confusion cases are the point. Plus the two decided edge cases: `/ADMIN` → false (case-sensitive) and `""` → false (fails open to the banner). |
| `lib/consent/context.test.tsx` | First provider test. Cookie pre-set to granted, `usePathname` mocked: on `/` → `analyticsGranted` true, `suppressed` false; on `/admin/leads/x` → `analyticsGranted` **false**, `suppressed` true. Plus: **the cookie is unchanged** after rendering on an internal route, pinning that the gate does not destroy the user's stored choice. |
| `components/blocks/cookie-consent.test.tsx` | No `dialog` role on `/admin`; present on `/`. |
| `components/consent/MetaPixel.test.tsx` | Returns `null` on `/admin` **with consent granted** — the regression guard for the privacy claim. Requires a minimal `next/script` mock, which is worth it for this specific assertion. |

Assertions use plain Vitest matchers. This repo has **no `@testing-library/jest-dom`**,
so `toBeNull()` / `toBe(null)` / `container.textContent`, never `toBeInTheDocument()`.

## Documentation

**`.claude/rules/consent.md` (new)** — the consent layer has no rule file. Scoped
via `paths` frontmatter to `config/consent.ts`, `lib/consent/**`,
`components/consent/**`, and `components/blocks/cookie-consent.tsx`, so it loads
automatically whenever someone edits those files. That auto-load is the mechanism
that prevents this regressing, which is why the invariant goes in a rule rather
than only in prose.

Contents: the layer map (config → cookie → provider → banner/pixel), the
route-scoped invariant and **why** it exists (the pixel-URL disclosure above), the
lockstep requirement with the middleware matcher, and the accepted
no-runtime-teardown limitation.

**`CLAUDE.md`** — one summary + pointer line. Every one of the nine existing rules
has one, so omitting it would leave the new rule undiscoverable from the top level
and break an established convention.

## Files

| File | Change |
| --- | --- |
| `config/consent.ts` | + `INTERNAL_ROUTE_PREFIXES` |
| `lib/consent/routes.ts` + `.test.ts` | new — pure segment-aware matcher (TDD) |
| `lib/consent/context.tsx` + `.test.tsx` | `usePathname`, force both flags off, expose `suppressed` |
| `components/blocks/cookie-consent.tsx` + `.test.tsx` | `if (suppressed) return null` |
| `components/consent/MetaPixel.tsx` + `.test.tsx` | docblock only; test is new |
| `vitest.config.ts` | + `test.env` pixel ID — see note below |
| `.claude/rules/consent.md` | new |
| `CLAUDE.md` | one pointer line |

`vitest.config.ts` needs one addition, found while planning: `MetaPixel` captures
`NEXT_PUBLIC_META_PIXEL_ID` at **module scope**, so it is fixed at import time and
`vi.stubEnv` cannot reach it. With no ID the component returns `null` on every
route and the route-gating test would pass vacuously. A dummy ID in `test.env`
keeps the gate exercisable. The alternative — moving the constant inside the
component — was rejected as an unnecessary change to production code.

Reused, not rebuilt: `useConsent()`, the existing `analyticsGranted` gate, and
the `config/consent.ts` single-source-of-truth pattern.

## Verification

1. `npm test` — new tests green, existing suite still green.
2. `npm run typecheck`, `npm run lint`, `npm run build`.
3. In-browser with `ADMIN_DASHBOARD_ENABLED=true`: **accept** cookies on `/`, then
   sign in to `/admin/whatsapp`. Confirm no banner over the conversation list and
   **no request to `connect.facebook.net`** in the network panel. Then return to
   `/` and confirm the banner behaves normally and the stored choice survived.
4. Branch → PR into `develop`. Title:
   `fix(consent): keep the cookie banner and Meta Pixel off internal routes`.

## Out of scope

- **Server-side pagination** (`6HQkinwzq4N3A5t33KUihr`) and **bulk actions**
  (`VXjDjRYWZibQJRRLzYSrgs`) — both correctly Someday; their volume triggers are
  unmet at ~23 leads.
- **`profiles.invited_by` unindexed FK** — the one genuine performance-advisor
  finding. Recorded on the Things project rather than expanded into this PR.
- **Runtime `fbq` teardown** — see Known limitation.

## Companion work this session

The WhatsApp backfill (`HzLuL9AP6EFJ6uATqtm5XH`) is blocked on
`TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN`, which are absent from `.dev.vars`
(the five `TWILIO` matches there are all inside a commented-out block). Once
supplied: `DRY_RUN=1 npm run backfill:whatsapp` to preview, then the real run.
Idempotent via upsert on the unique `twilio_sid`. Success criterion: the
`+447484333742` ("Andrew Bain") thread currently has `lead_id` null despite an
exact E.164 match, so afterwards it should be populated and the inbox should
render a name instead of a number. Separate concern from this design — no shared
files.

## Advisor triage — closing a project constraint

The Admin dashboard project notes carry a binding constraint: "the deferred
Supabase advisor triage (security and performance) must be done as part of this
work, not after it." Run against `quibo-test` (`jrfyfzmvrepjnlefimwm`),
read-only, on 2026-08-04:

- **Security:** 21 × `rls_enabled_no_policy` at INFO — this *is* the documented
  architecture (RLS on, no policies, service-role only), not a finding. Plus one
  WARN, `auth_leaked_password_protection` disabled, which is moot under
  magic-link auth since no passwords are used.
- **Performance:** all INFO. 15 × `unused_index` — unused because of low test
  volume, not candidates for removal. One `unindexed_foreign_keys` on
  `profiles.invited_by`, the single genuinely actionable item.

Nothing blocks the dashboard. The constraint can be considered satisfied, with
the `profiles.invited_by` index filed as its own small task.
