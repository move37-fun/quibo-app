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
(default false). It came out because the **customer** dashboard is landing there on this
branch — **not** because that surface has shipped yet. As of Task 9,
`app/dashboard/page.tsx` still gates only on `ADMIN_DASHBOARD_ENABLED` and renders the staff
placeholder; the new `CUSTOMER_DASHBOARD_ENABLED` flag (config/customer-dashboard.ts)
defaults off and is not yet read by the page — wiring the page's own gate to it is Task 11's
job. Once that lands, a real data subject is on `/dashboard` and needs the banner (and a
working "Cookie settings" control) like any other customer page; the suppression was
removed now, ahead of that page gate, rather than in the same commit, so there's no window
where a real customer is present and consent is still suppressed. **Do not add a second
route check in a consumer** — read
`suppressed` (to render nothing) or `analyticsGranted` (to stay off) and let the provider
decide. That is why `MetaPixel` contains no route logic. `CookieSettingsLink` is the one
consumer that does *not* read `suppressed` — harmless because its only mount, the site
`Footer`, never appears in the `/admin` or `/login` trees (and now may legitimately mount
on `/dashboard`, which is no longer suppressed anyway). If `Footer` (or an equivalent)
ever mounts on `/admin` or `/login`, `CookieSettingsLink` would become a silently dead
button there — don't add that check speculatively now; there's no such mount to protect
yet.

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
  load-bearing mitigation is that the soft-navigation precondition doesn't currently
  exist: no public page contains a `<Link>` or `router.push` into `/admin` or `/login`
  (`/dashboard` dropped out of this concern in Task 9 — it is no longer suppressed, so a
  soft navigation there fires `PageView` normally, like any other customer page) — the
  Navbar and Footer carry no sign-in link, and the only entry is a hard
  navigation ([app/auth/callback/route.ts](../../app/auth/callback/route.ts)'s redirect
  from an email link). **Adding any client-side link from a public page into an internal
  route creates the residency path and would then require real teardown** — check for
  this before adding one (e.g. a future "Staff login" footer link would quietly delete the
  invariant this bullet relies on). This matches the layer's existing revoke policy
  ("reload-to-clear; no runtime teardown") rather than inventing a second one.
- **Hard limits on pixel events** (also in `config/consent.ts`): `PageView` and `Lead`
  only — no `CompleteRegistration`/`Purchase`/custom events, and never any monetary or tax
  figure as an event parameter. Both are bare events.
