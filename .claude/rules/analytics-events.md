---
paths:
  - "lib/analytics/**"
  - "app/api/events/**"
---

# Analytics & Events

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.

All analytics flow through one abstraction: [lib/analytics/track.ts](../../lib/analytics/track.ts) `track(event, payload, context)`. The default tracker POSTs each event (fire-and-forget) to [app/api/events/route.ts](../../app/api/events/route.ts), which persists it to the server-only `events` table via the `EventStore`. To swap providers (PostHog, GA4, …) implement the `Tracker` interface and call `setTracker()` once at bootstrap — no call sites change.

## Events and their payloads

- **`calc_done`** — fired when a result range is shown (payload: product, source, **town**, total, cisDeducted, materials, expenses, low/central/high, noRefundDue, expensesWereDefaulted, cisWasDefaulted, **region**). `region` is `"rest_of_uk"` | `"scotland"` and is read off `estimate.breakdown.region`, not the component's state, so it can never disagree with the figures alongside it — it names the income tax band table that produced them.
- **`calc_vat_gate`** — fired when the £90k VAT gate blocks a calculation, instead of `calc_done` (payload: product, source, **town**, total). Surfaces the out-of-scope, likely-VAT-registered segment that never reaches a result. Carries no `region`: the engine never ran, so no band table was chosen.
- **`calc_region_gate`** — fired when the region gate blocks a calculation, instead of `calc_done` (payload: product, source, **town**, **region**, total). The subbie's main home is in a region we hold no signed-off band table for (Scotland today — see `isSupportedTaxRegion`), so the engine never ran. UNLIKE `calc_vat_gate` this DOES carry `region`, and for the opposite reason: the region is not an output of a band-table choice but the input that caused the refusal, read off the `EstimateOutcome` rather than component state so it cannot disagree with the screen shown. This is the **only** trace a gated subbie leaves — they never reach `calc_done` and never reach capture, so no `leads` row is written either. Without it, demand for a market we have declined would be invisible, which is exactly the number anyone revisiting that decision would want. `total` is carried for the same reason: it sizes the refused demand.
- **`lead_captured`** — fired on successful capture (payload: product, source, town, ref, selfDescribedTrade, taxYear, **region**, **consentAnalytics**, leadId). `consentAnalytics` is whether the Meta Pixel was allowed to see this signup — see the note under `consent_choice` below, since it, not that event, is what makes the Pixel's coverage knowable.
- **`filing_route_chosen`** — fired when a subbie picks how to file a prepared return (payload: product, source, **town**, **route**). `route` is `"online"` | `"post"`. Carries **no figure of any kind** — the same rule as `prepared_return_opened`, and for a sharper reason here: this event fires on a screen that is showing the subbie their actual return figures, so it is the one place where copying a displayed value into a payload would look natural. Two properties a reader needs before treating the count as anything more than a click log: it measures **intent**, not delivery — `"post"` fires on click, before the PDF request resolves — and it is **deduplicated once per route per calculator session**, not per form attempt, so it counts subbies choosing a route rather than button presses. `route` is what tells us whether the online path is being taken, and therefore whether the November-to-January season opened without an HMRC integration.
- **`consent_choice`** — fired once when the cookie banner is **answered** (payload: `granted`, `category`, `version`, `changed`, `sessionKnown`). Carries no product/source/town and no figure: the choice and nothing else. Fired from `commit` in [lib/consent/context.tsx](../../lib/consent/context.tsx), the single door `acceptAll`/`rejectAll`/`savePreferences` all pass through, so a future fourth way to decide inherits it. It exists because `quibo_consent` is a **client-only cookie that never reaches us** — without this row the Meta Pixel's coverage is unmeasurable in both directions. It can record the **rejection** only because `/api/events` is not itself consent-gated; a consent-gated tracker can by construction never see a "no".
  - **`changed`** is true when a stored choice already existed — someone re-opened the banner from the footer's Cookie settings and decided again. **Count first decisions only**, or one person appears as several.
  - **`sessionKnown`** is stamped on **every** event, not just this one, by `track()` itself — see the note below the list.
  - ⚠️ **These counts are NOT the Pixel's coverage.** They give the accept rate among people who *answered the banner*, which is a different population from people who *signed up*, and they cannot see the third group at all: a visitor who never answers gets no Pixel and no `consent_choice` row. Coverage per real signup is **`lead_captured.consentAnalytics`** — that field counts all three groups correctly, at the moment that matters.
- `consentAnalytics` on **`lead_captured`** is the same `analyticsGranted` that gates the `Lead` pixel event fired beside it in [CaptureStep.tsx](../../components/calculator/steps/CaptureStep.tsx), read once so the two can never disagree and the metric can never describe a different population than the one reported to Meta. The share of captures carrying `true` **is** the share Meta sees — the number previously guessed at as "20–40%".
- `town` is present only on a town-variant pSEO page (`/[slug]/[town]`); it is attribution only and is never a tax signal — Scottish taxpayer status comes from the subbie's answer, not the town.
- `?ref=` is read from the URL and threaded into `lead_captured` and the saved lead.

## `sessionKnown`, and the two session cookies behind it

⚠️ **`session_id` on the `events` table is NOT a visitor id, and most rows cannot be joined.** Since 24 Aug 2026 there are **two** browser session cookies with different lifetimes and different law, and `track()` — the one door — resolves the analytics one per event and stamps `sessionKnown` from the same resolution, so the flag and the id can never disagree.

| Cookie | What it is | When it is set |
| --- | --- | --- |
| `qb_sid` | **Functional, strictly necessary.** Binds a captured lead to this browser so the bank-statement upload can prove ownership (door 1 in [lib/bank-statements/store.ts](../../lib/bank-statements/store.ts), against `leads.session_id`). | At **capture**, by `CaptureStep` — never on page load. |
| `qb_asid` | **Analytics, consented.** Stitches a visitor's events into one session. | Only while `analytics_ads` consent is granted. |

- **`sessionKnown: true`** ⇒ the id is `qb_asid` and joins to the rest of that visit.
- **`sessionKnown: false`** ⇒ the id was generated for that single POST and written nowhere. It exists only because `events.session_id` is `not null`. **Count these rows, never join them, never read them as distinct visitors** — doing so over-counts badly, because without consent every event gets a fresh id.
- ⚠️ **`track()` MUST NOT be given `qb_sid` as a fallback**, and `TrackContext` has no `sessionId` field precisely so a call site cannot try. A subbie who captured a lead holds that cookie, and stitching their events by it would be measuring someone who declined analytics, while looking identical to consented traffic in the table. Pinned by `lib/session.test.ts` and `lib/analytics/track.test.ts`.
- **Consent is read per event, not per mount**, so someone who accepts or withdraws mid-visit is honoured from their next event with no remount.

There is **no case-shaped record** aggregating a subcontractor's figures. The calculator inputs and the resulting range exist only as the JSON `payload` on the `calc_done` event row — the `leads` table stores contact/consent, not the computed figures.
