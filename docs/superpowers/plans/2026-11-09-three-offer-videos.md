# Three Offer Videos Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the supplied £49, £99, and £149 MP4s only in their corresponding offer flows, with separate future URL overrides in Quibo admin.

**Architecture:** Static Quibo assets provide the launch videos. A keyed settings table stores optional YouTube/Vimeo overrides; each paid route resolves its key. Trusted Meta ad configuration writes a presentation-only marketing offer to the lead, allowing the shared private Documents page to show the £99 video only to Ad1 leads.

**Tech Stack:** Next.js 16, React 19, TypeScript, Supabase, Cloudflare Workers static assets, Vitest, Edge DevTools.

**Spec:** `docs/superpowers/specs/2026-11-09-three-offer-videos-design.md`

## Global Constraints

- Keep the supplied MP4s unchanged: £49 `Quibo_49_explainer_v5.mp4`, £99 `Quibo_99_explainer_v3.mp4`, £149 `Quibo_149_explainer_v4.mp4`.
- Existing unknown-ad fallback, private-link access, payment terms, upload behavior, and the general journey walkthrough remain intact.
- Native local playback uses controls, no sound autoplay, a poster, and metadata-only preload. External overrides retain click-to-play and origin-only referrers.
- Use Quibo brand tokens and existing spacing. Do not show a photographer credit or placeholder provenance below a customer-facing hero.
- Source files and private tokens must not appear in analytics, logs, or video-provider referrers.

## Review Focus

- Missing Supabase settings row: show the bundled video; leave admin save unavailable if persistence is unavailable (Task 2 tests).
- An unknown Meta ad ID: keep the existing default message and no £99 presentation marker (Task 3 tests).
- A lead with no marker, an expired link, or a signed-in non-Ad1 case: no £99 offer video (Task 4 tests).
- One admin override change: the other two offers retain their previous settings (Task 2 tests).
- An external player on a private token page: referrer policy sends only the origin, never the token path (Task 1 test and browser check).

---

## File map

- `public/videos/`: immutable launch MP4 assets, one per offer.
- `lib/marketing/offer-video.ts`: offer keys, static paths, source resolution and safe external-URL parsing.
- `components/site/OfferHeroMedia.tsx`: native MP4 or click-to-play external player; reused on offer and Documents pages.
- `supabase/migrations/20261109*_offer_videos.sql`: keyed video settings plus nullable lead marketing-offer marker; preserve existing shared URL for both paid offers.
- `lib/marketing/offer-hero-video-store.ts`: keyed read/write; static fallback remains available if settings fail.
- `app/admin/offer-hero-video/page.tsx`, `components/admin/OfferHeroVideoForm.tsx`, `app/api/admin/offer-hero-video/route.ts`: three independent admin controls and audited writes.
- `lib/lead-form/ad-templates.ts`, `app/api/leads/from-lead-form/route.ts`, `lib/lead-form/intake.ts`, `lib/leads/store.ts`, `wrangler.jsonc`: trusted ad mapping to stored presentation offer.
- `app/cis-refund-upfront/{page.tsx,[token]/page.tsx}`, `app/cis-refund-guided/{page.tsx,[token]/page.tsx}`, `app/upload/[token]/{page.tsx,documents/page.tsx}`, `components/case-journey/CaseDocumentsPage.tsx`, `components/upload/CisStepBody.tsx`: route-specific video selection and placement.

### Task 1: Static videos and player

**Files:** Create `public/videos/quibo-49-explainer-v5.mp4`, `quibo-99-explainer-v3.mp4`, `quibo-149-explainer-v4.mp4`; create `lib/marketing/offer-video.ts` and test; modify `components/site/OfferHeroMedia.tsx` and test.

**Interfaces:** Produce `type MarketingOffer = "upfront_49" | "when_ready_99" | "guided_149"` and `offerVideoSource(offer: MarketingOffer, overrideUrl: string | null): {kind:"local";src:string}|{kind:"external";url:string;embedUrl:string}`. `OfferHeroMedia` accepts the resolved source and an offer-specific accessible label.

- [ ] Write tests for three exact static paths, local `<video controls preload="metadata">`, external click-to-play, and `referrerPolicy="strict-origin"`.
- [ ] Run focused Vitest; confirm failures describe missing source/player behavior.
- [ ] Copy each supplied MP4 byte-for-byte; implement source resolution and the dual player, retaining the current aspect ratio and poster.
- [ ] Run focused Vitest, typecheck and lint; check file hashes against Downloads; commit the task.

### Task 2: Keyed settings and admin

**Files:** Create a `20261109*_offer_videos.sql` migration; modify `lib/marketing/offer-hero-video-store.ts`, its tests, `app/api/admin/offer-hero-video/route.ts` and tests, `components/admin/OfferHeroVideoForm.tsx` and tests, `app/admin/offer-hero-video/page.tsx`.

**Interfaces:** Produce `loadOfferHeroVideo(offer: MarketingOffer): Promise<{url:string|null;available:boolean}>` and `saveOfferHeroVideo(offer: MarketingOffer,url:string|null,actorId:string): Promise<boolean>`. API `PUT` accepts `{offer,url}` and returns `{ok:true,offer,url}`. Null override means bundled MP4.

- [ ] Write failing tests for independent read/write, invalid offer/URL refusal, authenticated audit, missing settings, migration of existing shared URL and clearing to bundled fallback.
- [ ] Run focused Vitest; confirm failures.
- [ ] Add keyed settings migration and implement keyed store, route, and three-field admin form with preview; retain legacy singleton as migration source.
- [ ] Run focused tests, typecheck and lint; commit the task.

### Task 3: Trusted ad presentation marker

**Files:** Extend Task 2 migration if still uncommitted, otherwise add a separate additive migration; modify `lib/lead-form/ad-templates.ts`, `app/api/leads/from-lead-form/route.ts`, `lib/lead-form/intake.ts`, `lib/leads/store.ts`, `wrangler.jsonc` and focused tests.

**Interfaces:** `LeadFormIntakeInput.marketingOffer?: MarketingOffer`; `LeadStore.marketingOfferFor(leadId:string): Promise<MarketingOffer|null>`. The trusted `LEAD_FORM_AD_TEMPLATES` entries map Ad1 `52552654771940` to `when_ready_99`, Ad2 `52552670745940` to `upfront_49`, Ad3 `52552670745740` to `guided_149`; the existing paid `offer` values remain unchanged.

- [ ] Write failing route/intake/store tests for all three mappings, unknown/missing ad ID, duplicate intake, and the distinction between a presentation marker and billing cohort.
- [ ] Run focused Vitest; confirm failures.
- [ ] Add nullable `leads.marketing_offer`, extend the trusted schema and production/staging map, persist only selected mappings, and expose a narrow read method.
- [ ] Run focused tests, typecheck and lint; commit the task.

### Task 4: Route wiring and £99 Documents placement

**Files:** Modify four paid offer routes, `components/site/UpfrontOfferLandingPage.tsx`, both token Documents routes, `components/case-journey/CaseDocumentsPage.tsx`, `components/upload/CisStepBody.tsx`, and focused route/component tests.

**Interfaces:** The paid routes call `loadOfferHeroVideo` with their fixed offer keys. Token Documents pages resolve `marketingOfferFor(leadId)` server-side; `CisStepBody` accepts an optional £99 `offerVideoSource` and renders it between `JourneyStepHeader` and `ParseProgressList` only for a valid Ad1 case.

- [ ] Write failing tests that £49/£149 public/private routes get the matching source and £99 media appears for Ad1 in stepped/unstepped Documents but not for unknown, expired, or unrelated cases.
- [ ] Run focused Vitest; confirm failures.
- [ ] Wire the four offer routes and both Documents route shapes through the shared components. Keep the upload card, CTA, and general walkthrough functional.
- [ ] Run focused tests, typecheck and lint; commit the task.

### Task 5: Browser and deployment verification

**Files:** Update `docs/journey-video.md` or a focused offer-video runbook for the three admin controls; save desktop/mobile screenshots to a visible Downloads folder. No product flow changes.

- [ ] Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run preview` for the Cloudflare runtime; resolve concrete failures.
- [ ] Use the dedicated Edge testing profile to exercise each route at desktop and mobile widths, play all three files, inspect the £99 gate and the paid CTAs, and capture screenshots with verified full paths.
- [ ] Verify the deployed migration order, static asset delivery, and existing shared-URL preservation. Review the whole diff and commit the runbook.
- [ ] Prepare the branch for PR and production deployment through the repo's normal gates; do not claim live payment or live Meta submission was tested by the video QA.
