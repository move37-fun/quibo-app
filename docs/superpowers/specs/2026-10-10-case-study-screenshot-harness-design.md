# Case-study screenshot harness

**Date:** 2026-10-10
**Status:** awaiting review
**Branch:** `chore/case-study-screenshot-harness` (off `develop`)

## Why

The Quibo case study on Notion carries five images, two of them captioned and one
of them mobile. The comparable Wandr page carries twelve, every one captioned and
grouped into titled sub-sections. The Quibo page is the weaker artifact despite
describing the larger product, and it is going into job applications.

Taking the screenshots by hand solves it once. The product changes weekly, so the
real requirement is a harness that can retake them in minutes.

## Success criteria

1. 15 to 18 desktop PNGs land in `~/Downloads/quibo-screenshots/`, retina quality,
   one fixed viewport, named so the Notion order is obvious.
2. The Notion page is restructured into captioned sub-sections. **Every image has
   its own caption.** No uncaptioned images survive, including the current five.
3. Re-running capture after a UI change takes under five minutes, needs no AI
   spend, and needs no manual step.
4. Nothing in the run can touch production data or send a real message.

## Architecture: two stages, split on cost

Seeding and capture have costs that differ by two orders of magnitude, so they are
two commands rather than one.

### Stage 1: `seed` (slow, rare)

Drives the real tokenised journey end to end against the staging database, using the
fixture PDFs, with the real Claude pipeline running. Roughly 24 to 36 document reads,
several minutes, real API spend.

Steps:
1. Create a lead, yielding the journey token.
2. Upload the CIS set (`quibo-test-cis-statements/`, 12 files).
3. Upload the bank set (`quibo-test-cases/A6-bank-12-files/`).
4. Upload the card set (`quibo-test-card-statements/`, 12 files).
5. Poll the database until parse and categorization reach a terminal state.
6. Answer the generated questions through the UI.
7. Pay with the Stripe test card, producing a paid return.
8. Seed a second, deliberately broken token using `quibo-test-cases/C4-gap-set`, so
   the rejection state can be photographed.
9. Create a confirmed customer auth user whose email matches the lead's. The
   dashboard resolves a case through `findAdoptableCases(profile.email)`
   (`lib/dashboard/documents.ts`), so matching the email is what makes the seeded
   case visible to a signed-in customer. The journey itself is deliberately
   no-sign-in, so without this step the dashboard screenshots would be empty.
10. Write `manifest.json`: tokens, lead ids, batch ids, customer email, run timestamp.

### Stage 2: `shoot` (fast, repeatable)

Reads `manifest.json`, restores sessions, walks a declarative shot list, writes PNGs.

Admin session is obtained without an inbox: mint a link with the service-role key via
`auth.admin.generateLink({ type: "magiclink" })`, then have the browser redeem it at
`/auth/callback?token_hash=…&type=magiclink`. That route accepts `token_hash` with no
PKCE verifier by design, because it exists so one admin can mint a link for another.
The resulting cookies are saved as a Playwright `storageState` and reused.

The shot list is the single file to edit when the app changes:

```ts
interface Shot {
  name: string;        // "12-journey-review"
  url: string;         // may interpolate manifest tokens
  session?: "anon" | "admin" | "customer";
  prepare?: (page: Page) => Promise<void>;  // fill a field, open a panel, wait
  fullPage?: boolean;
}
```

## Capture settings

- Viewport 1440x900, `deviceScaleFactor: 2`. Portfolio images need to survive a
  retina display; 1440 is the width the layout was designed against.
- `fullPage` only where the page genuinely exceeds the fold and the extra height
  reads well in Notion. Fixed-viewport shots elsewhere, because consistent framing
  is what makes a gallery look composed.
- Deterministic state before each shot: fonts loaded, no focus rings, animations
  settled.

## Shot list, grouped as the Notion sections will be

**The funnel** (anon, no seeding needed, nothing written to the database)
1. Landing page with the five-step tracker and the single question
2. Estimate result, the number that starts everything
3. Trade page for one trade
4. Town page, the local search surface

**The tokenised journey** (anon, needs the seeded token)
5. CIS upload step
6. Bank statement upload with the twelve-file set queued
7. Rejection state from the gap set, the reconciliation gate refusing bad input
8. AI review, proposals awaiting confirmation
9. Questions step, plain-language questions generated from the proposals
10. The close: refund, fixed fee, card capture
11. The finished return

**The customer dashboard** (customer session)
12. Case overview
13. Documents
14. Security, showing MFA

**The control room** (admin session)
15. Admin overview
16. Leads list
17. Lead detail with activity and answers
18. Bank statement batch with reconciliation
19. Audit log

Final count trims to 15 to 18 once the shots are seen; the list above is the
superset to choose from.

## Guards

These are failure-closed, not conventions.

- **Production refusal.** Both stages abort unless `SUPABASE_URL` resolves to the
  staging project ref. Production is `symmsokstcriudmhjdna`; staging is
  `jrfyfzmvrepjnlefimwm`. The check is on an allowlist of one, so a new unknown
  project also aborts.
- **No messages.** `TWILIO_ACCOUNT_SID` and `TWILIO_AUTH_TOKEN` are blanked for the
  seed run. `app/api/leads/from-lead-form/route.ts` sends on lead creation and the
  credentials in `.dev.vars` are live, so the code path is left intact and starved
  of credentials rather than worked around.
- **No live Stripe.** `STRIPE_READONLY_KEY` is an `rk_live_` key. Read-only, so it
  cannot charge, but the seed run must not read it either.
- Desktop only. No mobile viewport is captured.

## Why not the `/dev/*` preview routes

They render without the navbar, so they misrepresent the design. Rejected.

## Repeatability contract

| What changed | What to re-run | Cost |
| --- | --- | --- |
| Styling, copy, layout | `shoot` | ~3 min, no AI spend |
| A new screen worth showing | add a `Shot`, then `shoot` | ~3 min |
| The journey's steps or the schema | `seed`, then `shoot` | ~15 min, AI spend |

Both commands are npm scripts, so the chat transcript is not the record: the repo is.

## Notion update

- Restructure the walkthrough into the four sub-sections above, matching the Wandr
  page's shape.
- Every image is a **fresh upload** carrying its caption at creation. Notion will not
  accept a caption retrofitted onto an existing attachment block, so all five current
  images are replaced rather than edited.
- Captions follow the established voice: a bold lead sentence, then what the screen
  shows and why that decision was made.
- Editorial pass on the prose for a hiring reader, sharpening the opening so the
  contribution lands before the product explanation.
- No em dashes in captions or body copy.

## Non-goals

- Mobile screenshots.
- Screenshotting production.
- Any change to product code. The harness is additive: new scripts, new npm scripts.
