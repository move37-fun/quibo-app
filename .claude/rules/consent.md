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
- **DECIDED 24 Aug 2026: no runtime teardown. The boundary is closed at the entry
  point instead.** A full page load of `/admin` never loads the pixel. On a *soft*
  navigation from a public page where consent was granted, `fbq` stays resident in
  memory — and the honest claim stops well short of "no admin URL is transmitted":
  once `fbevents.js` is resident, Meta's own automatic collection (button-click
  subscription, automatic advanced matching — both configured server-side in Events
  Manager) can send the current URL without any call from our code, and a gated
  `useEffect` cannot prevent that.
  - **Why not teardown — it is unverifiable, which is the whole argument.**
    `fbevents.js` ships **no uninstall API**. Deleting `window.fbq`/`_fbq` does not
    remove the document-level listeners it already installed, so the "unload
    fbevents and clear its globals" option is best-effort mitigation we could never
    prove. Meta's supported knobs are real but do not close this either:
    `fbq('consent','revoke')` is documented **only before `init`**, with no
    statement that a mid-session call stops automatic collection, and
    `fbq('set','autoConfig',false,ID)` has to be set at init. So teardown means
    shipping privacy code whose effect we cannot assert in a test and cannot see in
    a browser. **Closing the boundary is assertable; teardown is not.** That is why
    the decision went this way, not cost.
  - **What we built instead (the minimum that removes the precondition).** Residency
    requires a *soft* navigation across the boundary — a document navigation
    discards the page and the pixel with it. So the only two client-side links from
    a public page into a suppressed route are now plain `<a>`s, not `<Link>`s:
    `AccountNavLink`'s signed-in "My account" (→ `/login`) and `/signup`'s "Already
    have an account?". The invariant this section *used to assert* is therefore now
    true **by construction**, and pinned by
    [test/no-soft-nav-into-internal-routes.test.ts](../../test/no-soft-nav-into-internal-routes.test.ts),
    which fails on any public `<Link>` into a `CONSENT.INTERNAL_ROUTE_PREFIXES`
    path. Nothing about the pixel changed; `MetaPixel` still contains no route
    logic. **Do not "tidy" either anchor back to `<Link>`.**
  - **⚠️ The 17 Aug correction understated the exposure — do not repeat its
    reassurance.** It said what leaked was the static `/login`, "which carries no
    record identifier", because `/admin` had no client-side link from any public
    page. Literally true and materially misleading: `/login` **server-redirects**
    through `signedInHomePath`, and App Router follows a server `redirect()`
    client-side, so for an **admin** the residency landed on **`/admin`** — one hop,
    no document load — and then persisted for that document across every subsequent
    in-admin soft navigation, `/admin/leads/<uuid>` included. That is precisely the
    original incident, reachable in two clicks. Absence of a `<Link href="/admin">`
    proved nothing, because nobody had to link to `/admin` to arrive there. **When
    checking this invariant, follow the redirects — the destination is what matters,
    not the href.**
  - **What genuinely shrank, and it is the other half of the story.** #302's link
    was retargeted to `/signup` for signed-out visitors (the funnel fix), and
    `/signup` is **public** and deliberately not suppressed. So the large majority
    of consenting visitors never touch a suppressed route at all, and the residual
    exposure was always staff-shaped: an **admin-role** user, signed in, on a
    marketing page, in a browser where they had granted analytics consent. Small
    population, but the harm is the exact one this whole section exists for — which
    is why it was closed rather than accepted.
  - **Revoke is still reload-to-clear.** Unchanged, and consistent: on revoke the
    choice is persisted and the pixel simply does not load on the next page load.
    The decision above is about crossing into a suppressed route, not about revoke.
  - **Before widening that link, re-price this.** Pointing "My account" straight at
    `/dashboard` is now the *safe* direction (it is public and unsuppressed), but
    adding a "Staff login" footer link, or any new public affordance reaching
    `/admin`, reintroduces the precondition — and the structural test only catches
    the `<Link>` form, not a `router.push` or a new server redirect. Check where the
    destination *ends up*.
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
  - **It stores nothing, and cannot.** `events.session_id` is `not null`, so the row needs
    an id — but the banner is usually answered by someone who may be *rejecting*
    analytics, so minting a cookie to satisfy a NOT NULL constraint would store exactly
    what they just refused. Since 24 Aug 2026 that is structural rather than careful:
    `track()` is the only door an id comes through, it resolves one per event from the
    consent choice standing at that moment, and without consent the id is generated for
    that POST alone and written nowhere. `sessionKnown: false` marks those rows so nobody
    joins or counts them.
  - ⚠️ **`resolveEventSessionId` carries its OWN route check, and must keep it.** `track()`
    does not go through the provider, so it cannot read `suppressed` — and `quibo_consent`
    is `Path=/`, so a staff member who accepted analytics on the marketing site carries
    that grant onto `/admin`. Without the check, the provider would report
    `analyticsGranted: false` on an internal route while `track()` minted `qb_asid` there
    anyway: the same domain-wide-cookie fault as the Pixel incident in the Traps below,
    in a second place. It reads `window.location.pathname` (current across soft
    navigations) through the same `isInternalRoute` the provider uses, so the two can
    never drift apart. **No `track()` call site exists on an internal route today** — this
    is the guard that keeps the first one from being a leak. Pinned by `lib/session.test.ts`.
  - **Ordering is the provider's job.** `commit` fires the event **after** `writeConsent`,
    so `track()` resolves against the choice just made — accepting is stitched from that
    row onwards, rejecting is not. Reversing those two lines would store an analytics
    cookie for someone who had just declined, and would be invisible in review. Pinned by
    `lib/consent/context.test.tsx` ("stores the choice before firing the event"); the id
    behaviour itself is pinned in `lib/analytics/track.test.ts`, which is where it lives.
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

- **Treating "is this a staff page?" as the whole of "may the Pixel run here?"** — the
  route gate covered `/admin` and `/login`, and the `PageView` payload carries the
  **full document URL**. But `/upload/<token>` and `/estimate/<token>` carry a live
  **90-day credential** that opens a subbie's own case — the same token, deliberately,
  so one revocation shuts both doors — and `/connect/<token>` carries the bank-feed
  link. None was on any list, so every subbie who accepted analytics handed Meta a
  working key to their own documents. Finding 15, 10 Sep 2026. The shape was already
  known here: the trap below records `/admin/leads/<uuid>` reaching Meta and was fixed
  by *adding a prefix*, which is exactly why the gap survived — the fix looked complete
  because the list looked complete. **Do instead:** treat *"is this URL a secret?"* as a
  **separate question** from *"is this a staff page?"*. `CREDENTIAL_ROUTE_PREFIXES`
  answers the first and suppresses **analytics only**, because the person on a token
  route is the **data subject** and must still get a banner — merging the two lists
  would trade a privacy bug for a PECR one. ⚠️ A new tokenised route must join that
  list; nothing derives it from the router.

- **Trusting the consent cookie's `Path=/` to mean "scoped to the marketing site"** — [lib/consent/cookie.ts](lib/consent/cookie.ts) writes `quibo_consent` with `Path=/`, i.e. domain-wide, for a choice ("load the Meta Pixel for marketing analytics") that is only meaningful on the public site. So a staff member who accepted analytics on quibo.co.uk carried that grant onto `/admin` too, and [components/consent/MetaPixel.tsx](components/consent/MetaPixel.tsx)'s `PageView` event transmits the current page URL — `/admin/leads/<uuid>` was reaching Meta, disclosing which customer record a staff member had open. Nothing rendered wrong and no test failed: the Pixel loaded exactly as coded, on exactly the routes the cookie covers. Nobody had caught this in a browser because the admin dashboard sits behind `ADMIN_DASHBOARD_ENABLED` (default false) and a magic link, so it's rarely opened outside a session already signed in. Fixed with a route gate in the **provider** ([lib/consent/context.tsx](lib/consent/context.tsx)), not in each consumer — there are **four** `useConsent` consumers (the banner, `MetaPixel`, `CookieSettingsLink`, and `Calculator`'s `Lead` event), and gating each one individually means a fifth consumer inherits the bug on day one. `/dashboard` was in the same suppression list too, but only because it was *then* a staff-only placeholder behind the same flag. Task 9 introduced the customer surface's own flag, `CUSTOMER_DASHBOARD_ENABLED`, and took `/dashboard` OUT of `CONSENT.INTERNAL_ROUTE_PREFIXES` ahead of the customer dashboard itself landing in Task 11 — so there was never a commit where a real customer sat on `/dashboard` with consent still suppressed. As of Task 11, `app/dashboard/page.tsx` gates on `CUSTOMER_DASHBOARD_ENABLED` (not `ADMIN_DASHBOARD_ENABLED`) and renders the real customer case overview, so a real data subject on `/dashboard` now gets the banner like any other customer page (tracked in [.claude/rules/consent.md](.claude/rules/consent.md)). Deeper root cause, recorded rather than fixed: the cookie is domain-wide for a decision only meaningful on the public site — a `Path`-scoped cookie would make this route gate unnecessary, but scoping an existing cookie raises its own migration questions (every stored choice, every write call site), so the derived route gate is the right fix **for now**, not a change to the cookie's scope.

- **Testing the pixel on staging — or running `npm run dev` with analytics accepted — and assuming it cannot reach production reporting** — until 2 Sep 2026 the id was a single **repo-level** Actions variable, so `next build` baked the *same* live dataset into **both** the staging and production workers, and `.env.development.example` / `.env.production.example` shipped it as a default too. Every internal click on staging with consent granted wrote a `PageView` into the one dataset the campaign is judged on, and nothing said so: the id is non-secret, sits in a committed example file, and reads as a harmless constant. Nothing renders wrong and no test fails — the pixel behaves exactly as coded, against the wrong dataset. The tell is in our own data: 36 of 76 `consent_choice` rows are `changed: true` re-decisions spread across only **6** distinct known sessions, which is a person toggling a banner, not a market. It is now resolved per-environment in [deploy.yml](../../.github/workflows/deploy.yml)'s `Resolve deploy target` step, alongside `supabase_ref`, and is **empty outside `main`**; `MetaPixel` returns `null` on a falsy id, so staging loads no facebook script and fires nothing. Three things follow. **Don't "fix" the empty `else` branch** — it is the safe default, and giving staging its own throwaway dataset means a new staging-scoped variable there, never the production id. **The committed examples are blank on purpose** — but an untracked `.env.development` / `.env.production` created before this change still holds the live id, so blank it by hand or your dev server keeps writing to production; `git grep <the production pixel id>` returning nothing only proves the *tracked* files are clean. And **the guard is pinned by test** ([components/consent/MetaPixel.test.tsx](../../components/consent/MetaPixel.test.tsx)), including a control case, because "absent id ⇒ renders nothing" is now the property the whole split rests on.


## Cookie consent summary (from CLAUDE.md)

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 to get it under the ~40,000-char size at
> which a single loaded memory file warns. CLAUDE.md keeps the current state and the warnings; the
> detail lives here and loads with the code it describes.

A first-party `quibo_consent` cookie drives an opt-in `analytics_ads` category that gates
the Meta Pixel; the same provider also **suppresses** the banner and the Pixel on
`/admin` and `/login`, so a staff member's marketing-site consent can't leak analytics onto
an internal page. `/dashboard` came OUT of this list in Task 9, ahead of the customer
dashboard itself landing in Task 11 — so there was never a commit where a real customer sat
on `/dashboard` with consent still suppressed. As of Task 11, `app/dashboard/page.tsx` gates
on its own `CUSTOMER_DASHBOARD_ENABLED` flag ([config/customer-dashboard.ts](config/customer-dashboard.ts))
and renders the real customer case overview, not the staff placeholder — a real data subject
is now on `/dashboard` and gets the banner like any other customer page.

> Full detail (flows, invariants, the route gate) → [.claude/rules/consent.md](.claude/rules/consent.md) — loaded automatically when you work in these files.
