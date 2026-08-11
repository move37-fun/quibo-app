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
- **`lead_captured`** — fired on successful capture (payload: product, source, town, ref, selfDescribedTrade, taxYear, **region**, leadId).
- `town` is present only on a town-variant pSEO page (`/[slug]/[town]`); it is attribution only and is never a tax signal — Scottish taxpayer status comes from the subbie's answer, not the town.
- `?ref=` is read from the URL and threaded into `lead_captured` and the saved lead.

There is **no case-shaped record** aggregating a subcontractor's figures. The calculator inputs and the resulting range exist only as the JSON `payload` on the `calc_done` event row — the `leads` table stores contact/consent, not the computed figures.
