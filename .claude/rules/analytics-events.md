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
- **`lead_captured`** — fired on successful capture (payload: product, source, town, ref, selfDescribedTrade, taxYear, **region**, leadId).
- **`filing_route_chosen`** — fired when a subbie picks how to file a prepared return (payload: product, source, **town**, **route**). `route` is `"online"` | `"post"`. Carries **no figure of any kind** — the same rule as `prepared_return_opened`, and for a sharper reason here: this event fires on a screen that is showing the subbie their actual return figures, so it is the one place where copying a displayed value into a payload would look natural. Two properties a reader needs before treating the count as anything more than a click log: it measures **intent**, not delivery — `"post"` fires on click, before the PDF request resolves — and it is **deduplicated once per route per calculator session**, not per form attempt, so it counts subbies choosing a route rather than button presses. `route` is what tells us whether the online path is being taken, and therefore whether the November-to-January season opened without an HMRC integration.
- `town` is present only on a town-variant pSEO page (`/[slug]/[town]`); it is attribution only and is never a tax signal — Scottish taxpayer status comes from the subbie's answer, not the town.
- `?ref=` is read from the URL and threaded into `lead_captured` and the saved lead.

There is **no case-shaped record** aggregating a subcontractor's figures. The calculator inputs and the resulting range exist only as the JSON `payload` on the `calc_done` event row — the `leads` table stores contact/consent, not the computed figures.
