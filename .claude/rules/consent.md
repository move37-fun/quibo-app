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
banner) — one of **four** `useConsent` consumers, alongside
[components/consent/MetaPixel.tsx](../../components/consent/MetaPixel.tsx) (`analyticsGranted`),
[components/consent/CookieSettingsLink.tsx](../../components/consent/CookieSettingsLink.tsx)
(`openSettings`, the footer's reopen trigger), and
[components/Calculator.tsx](../../components/Calculator.tsx) (`analyticsGranted`, gating
the `Lead` pixel event). `analytics_ads` is opt-in, never pre-ticked, and defaults to NOT
granted.

**Consent is route-scoped, and the gate lives in the provider.** On the routes in
`CONSENT.INTERNAL_ROUTE_PREFIXES` (`/admin`, `/login`) the provider reports
`analyticsGranted: false` and `bannerOpen: false` and sets `suppressed`, whatever the
cookie says. Only `/admin` is unambiguously staff-only; `/login` is a shared sign-in page
for any role. **`/dashboard` came OUT of this list in Task 9**: it used to be here too,
suppressed only because it was then a staff-only placeholder behind `ADMIN_DASHBOARD_ENABLED`
(default false). It came out ahead of the **customer** dashboard landing, so there was never
a commit where a real customer sat on `/dashboard` with consent still suppressed. As of
Task 11, `app/dashboard/page.tsx` gates on its own `CUSTOMER_DASHBOARD_ENABLED`
(config/customer-dashboard.ts) and renders the real customer case overview — a real data
subject is now on `/dashboard` and gets the banner (and a working "Cookie settings" control)
like any other customer page. **Do not add a second route check in a consumer** — read
`suppressed` (to render nothing) or `analyticsGranted` (to stay off) and let the provider
decide. That is why `MetaPixel` contains no route logic. `CookieSettingsLink` is the one
consumer that does *not* read `suppressed`, and it now has **two** mounts, neither of
them suppressed: the site `Footer`, and
[app/dashboard/layout.tsx](../../app/dashboard/layout.tsx). The dashboard mount exists
because the banner rendering there was only half the promise — once dismissed there was
no way back to it without navigating out to the marketing site, and withdrawal has to be
as easy as consent. The whole site `Footer` is deliberately **not** used there (it carries
marketing navigation into a signed-in tax surface); the layout holds **two** controls and
nothing else — this one, and a **Sign out** form posting to `/auth/signout`, added 17 Aug
2026 for the same reason in a different register. The customer surface had no sign-out at
all (the app's only one is the admin sidebar's), which trapped a signed-in customer whose
email matched no case: that card's only link is `/#trades`, and the navbar's "Sign in"
redirects an authenticated visitor back to `/dashboard`. It sits on the shell rather than
on that card because a customer *with* a case had no exit either. If either mount ever
lands on `/admin` or `/login` — or if `/dashboard` is
ever put back on the prefix list — `CookieSettingsLink` becomes a silently dead button and
would then need the `suppressed` check; don't add it speculatively now, there's no such
mount to protect yet.

- **Why it exists, concretely.** The banner used to cover the admin dashboard — on
  `/admin/whatsapp` it hid several conversation rows. Worse, the cookie is `Path=/`, so a
  staff member who accepted analytics on the marketing site loaded `fbq` on `/admin` as
  well, and Meta's `PageView` carries the page URL: `/admin/leads/<uuid>` was being sent
  to Meta, disclosing which customer record a staff member opened. Staff are not the data
  subjects being asked to consent to marketing analytics on an internal tool.
- **The prefix list and the `middleware.ts` matcher deliberately diverge since Task 9.**
  The matcher is `/admin`, `/login`, `/dashboard`, `/api/admin` — it exists to refresh the
  Supabase session cookie, and `/dashboard` stays on it because a signed-in customer needs
  that refresh too. `CONSENT.INTERNAL_ROUTE_PREFIXES` is only `/admin`, `/login`: it exists
  to protect staff pages from marketing consent, and `/dashboard` has a real customer on it
  now, so it does not belong there. Before Task 9 the two lists were "roughly in step"
  (same three prefixes, `/api/admin` omitted here because it renders no client components,
  plus the matcher's `/login` matching only the exact path vs. this list's segment-aware
  `/login/*`); don't restore that symmetry by re-adding `/dashboard` here — the two lists
  now answer different questions on purpose. `/upload/[token]` (a subbie uploads CIS documents) and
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
  `fbq` stays resident in memory — but *we* fire no `PageView`, because the effect is
  gated. That's a narrower claim than "no admin URL is transmitted": once `fbevents.js` is
  resident, Meta's own automatic collection (button-click subscription, automatic advanced
  matching — both configured server-side in Events Manager) can send the current URL
  without any call from our code, and a gated `useEffect` cannot prevent that. The
  load-bearing mitigation **used to be** that the soft-navigation precondition did not
  exist: no public page contained a `<Link>` or `router.push` into `/admin` or `/login`
  (`/dashboard` dropped out of this concern in Task 9 — it is no longer suppressed, so a
  soft navigation there fires `PageView` normally, like any other customer page), so the
  only entry was a hard navigation
  ([app/auth/callback/route.ts](../../app/auth/callback/route.ts)'s redirect from an email
  link). **That is no longer true, and this bullet asserted it for three days after it
  stopped being true.** `components/site/Navbar.tsx` is shared chrome on every public page
  and has carried a client-side `<Link href="/login">` behind `CUSTOMER_DASHBOARD_ENABLED`
  since #302 (14 Aug 2026); corrected here 17 Aug. A visitor who granted consent and then
  clicks it soft-navigates into `/login` with `fbevents.js` resident, which is precisely
  the residency path the sentence above says cannot happen.
  - **What survives of the mitigation, and it is genuinely narrower:** the URL exposed
    this way is the static `/login`, which carries no record identifier. The fault this
    whole section exists for was `/admin/leads/<uuid>` telling Meta which customer a staff
    member had open, and **`/admin` still has no client-side link from any public page.**
    So the exposure is one fixed path rather than a customer id.
  - **Teardown is still not built.** That is a decision to take deliberately, not to
    infer from this correction; it matches the layer's existing revoke policy
    ("reload-to-clear; no runtime teardown") rather than inventing a second one.
  - **Before widening that link, price teardown first.** Pointing a signed-in visitor's
    "My account" straight at `/dashboard`, or adding a "Staff login" footer link, each
    enlarge what leaks. The 17 Aug session-aware label deliberately did **not** widen it:
    `AccountNavLink` changes only the wording and keeps the href at `/login`.
- **The choice is recorded server-side, and the rejection is the point.** `commit` in
  [lib/consent/context.tsx](../../lib/consent/context.tsx) — the single door `acceptAll`,
  `rejectAll` and `savePreferences` all pass through — fires a `consent_choice` analytics
  event (see [.claude/rules/analytics-events.md](analytics-events.md) for the payload).
  `quibo_consent` is client-only and never reaches us, so this row is the only record that
  a choice was made at all; without it the Pixel's coverage was unmeasurable in both
  directions. It can carry a "no" precisely because `/api/events` is **not** consent-gated,
  which a consent-gated tracker could never do. This is closer to a GDPR Art. 7(1)
  accountability record than to analytics: it stores **nothing** on the device and carries
  no identifier beyond the session id already on the row.
  - **It must not mint `qb_sid`.** `events.session_id` is `not null`, but the banner is
    usually answered on a landing page where no session exists, and
    `getOrCreateSessionId()` there would store a non-essential analytics cookie on the
    device of someone who may be rejecting analytics. `resolveEventSessionId`
    ([lib/session.ts](../../lib/session.ts)) reuses a real session when there is one and
    otherwise returns a **one-shot, never-persisted** id, flagged on the payload as
    `sessionKnown: false` so nobody joins or counts those rows. Tested in
    `lib/consent/context.test.tsx`, including that rejecting leaves no `qb_sid` behind.
  - **Coverage itself is measured elsewhere** — `lead_captured.consentAnalytics`, read from
    the same `analyticsGranted` that gates the `Lead` pixel event beside it. `consent_choice`
    answers "what do visitors choose"; that field answers "what fraction of real signups does
    Meta actually see", which is the question, and it is the only one of the two that also
    counts the visitor who never answers the banner.
- **Hard limits on pixel events** (also in `config/consent.ts`): `PageView` and `Lead`
  only — no `CompleteRegistration`/`Purchase`/custom events, and never any monetary or tax
  figure as an event parameter. Both are bare events.

## Traps

Moved out of CLAUDE.md's running corrections list so they load with the code they
concern rather than in every session. Same rules apply: append a new one here when it
belongs to this area.

- **Trusting the consent cookie's `Path=/` to mean "scoped to the marketing site"** — [lib/consent/cookie.ts](lib/consent/cookie.ts) writes `quibo_consent` with `Path=/`, i.e. domain-wide, for a choice ("load the Meta Pixel for marketing analytics") that is only meaningful on the public site. So a staff member who accepted analytics on quibo.co.uk carried that grant onto `/admin` too, and [components/consent/MetaPixel.tsx](components/consent/MetaPixel.tsx)'s `PageView` event transmits the current page URL — `/admin/leads/<uuid>` was reaching Meta, disclosing which customer record a staff member had open. Nothing rendered wrong and no test failed: the Pixel loaded exactly as coded, on exactly the routes the cookie covers. Nobody had caught this in a browser because the admin dashboard sits behind `ADMIN_DASHBOARD_ENABLED` (default false) and a magic link, so it's rarely opened outside a session already signed in. Fixed with a route gate in the **provider** ([lib/consent/context.tsx](lib/consent/context.tsx)), not in each consumer — there are **four** `useConsent` consumers (the banner, `MetaPixel`, `CookieSettingsLink`, and `Calculator`'s `Lead` event), and gating each one individually means a fifth consumer inherits the bug on day one. `/dashboard` was in the same suppression list too, but only because it was *then* a staff-only placeholder behind the same flag. Task 9 introduced the customer surface's own flag, `CUSTOMER_DASHBOARD_ENABLED`, and took `/dashboard` OUT of `CONSENT.INTERNAL_ROUTE_PREFIXES` ahead of the customer dashboard itself landing in Task 11 — so there was never a commit where a real customer sat on `/dashboard` with consent still suppressed. As of Task 11, `app/dashboard/page.tsx` gates on `CUSTOMER_DASHBOARD_ENABLED` (not `ADMIN_DASHBOARD_ENABLED`) and renders the real customer case overview, so a real data subject on `/dashboard` now gets the banner like any other customer page (tracked in [.claude/rules/consent.md](.claude/rules/consent.md)). Deeper root cause, recorded rather than fixed: the cookie is domain-wide for a decision only meaningful on the public site — a `Path`-scoped cookie would make this route gate unnecessary, but scoping an existing cookie raises its own migration questions (every stored choice, every write call site), so the derived route gate is the right fix **for now**, not a change to the cookie's scope.
