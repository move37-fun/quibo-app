# Journey step tracking — design

**Date:** 15 September 2026
**Task:** Things `R8F4DLJx5PSK7hc4ArsEBe`, "Track how far each lead gets, step by step,
through the new flow" (project: Campaign 3 launch)
**Supersedes nothing.** Implements decision 8 of
[2026-09-03-campaign-3-full-build-design.md](2026-09-03-campaign-3-full-build-design.md).

---

## 1. The question this answers

Rich corrected the campaign's KPI on the 3 September call, after Gabriel proposed
document uploads as the measure:

> "Well, it's seeing how far they get. It's seeing how far we get on that journey...
> So we want to track them at each page if we can so we know where they finish up."
> — 00:58:13

The volume is deliberately tiny: roughly £100 of spend, one or two signups expected,
ads off once a couple convert. **The campaign cannot prove anything statistically.**
Its entire value is knowing which step loses people, which makes the instrumentation
the deliverable rather than a by-product. Every design choice below follows from that
one fact, and most of them are choices to do *less* than a normal analytics build,
because a rate computed over N=2 is worse than no rate at all.

---

## 2. What we found before designing

Four readings off **quibo-live** on 15 September 2026 shaped the design. They are
recorded here because three of them invalidate the obvious implementation.

### 2.1 The instrumentation window is still open

37 leads total, **newest captured 3 September**. Traffic since then runs 0–10 page
views a day. The ads are not delivering yet, so instrumentation can land *before* the
first campaign lead exists. This is the one thing the campaign-3 spec flagged as not
backfillable, and we still have it.

### 2.2 Session stitching is dead, so the obvious design is wrong

| Event | Rows (21d) | `sessionKnown` true | Carries `lead_id` |
| --- | --- | --- | --- |
| `page_view` | 1,449 | **23** (1.6%) | 0 |
| `consent_choice` | 124 | 103 | 0 |
| `calc_done` | 19 | **3** | 0 |
| `lead_captured` | 4 | **0** | 4 |

The analytics session id (`qb_asid`) exists only while analytics consent is granted,
and almost nobody grants it. **Joining pre-capture events to a lead by `session_id`
would work for nobody**: all four captured leads have `sessionKnown: false`. Any
design that reconstructs an individual's path from landing to capture is dead on
arrival, and not for a fixable reason.

### 2.3 The funnel therefore splits at capture, and each half already has its data

- **Before capture**, identity is impossible *and unnecessary*: aggregate counts by
  event type already give 1,449 views → 19 `calc_done` → 4 `lead_captured`.
- **After capture**, identity is certain and events are *unnecessary*:
  `positionFromArtifacts` derives the station from rows we already hold,
  retroactively, for every existing lead.

This is why the eight step-level events named in the campaign-3 scope line are mostly
redundant. Six of them restate an artefact we can already count.

### 2.4 The one real blind spot

**Artefacts only record what someone completed, never what they opened and
abandoned.** A subbie who opens their CIS page and uploads nothing is indistinguishable
from one who never clicked the link. That gap is precisely the drop-off signal Rich
asked for, and it is the only thing in this design that requires writing anything new.

### 2.5 The pre-capture denominator is contaminated and cannot be cleaned

Of those 1,449 page views, **1,114 landed on two days** (409 on 25 August, 705 on 26
August) against single digits on normal days. Something crawled us. `page_view`
carries no user agent, and `sessionKnown` is true on 23 rows, so crawler and human
cannot be separated after the fact. **The pre-capture band is directional only**, and
the UI must say so rather than imply that 19/1,449 is a real calculator conversion rate.

---

## 3. Decisions taken

### Decision 1 — the metric is *completed actions plus page reached*

Gabriel, 15 September. Not completed-actions-only (which has the 2.4 blind spot) and
not the eight events as written (which mostly duplicate artefacts).

### Decision 2 — the records live in the existing `events` table

Gabriel, 15 September, against a recommendation for a dedicated `journey_visits`
table. The advantages taken: no migration (and therefore no shared test-DB drift risk
days before a campaign), one table for the whole funnel and so one read path, full
visit history rather than an upserted summary, and nothing new to declare in the
privacy page.

⚠️ **The cost, recorded so it is a known consequence rather than a surprise:**
`events.lead_id` is `ON DELETE SET NULL`
([20260625130000_add_event_tracking.sql](../../../supabase/migrations/20260625130000_add_event_tracking.sql)),
and CLAUDE.md names `events` as one of the three tables that make deleting a lead
"report success while leaving data behind". Station rows will survive a lead deletion
as orphans. The erasure mechanism is still unbuilt; this adds one more thing for it to
handle.

**`lib/privacy/erasure-map.ts`'s `events` entry must be updated in this change.** It
currently reads *"Analytics rows survive with lead_id nulled. Payloads carry trade/town
and calculator figures, never identity."* Both sentences stop being accurate: these
rows are **not** analytics (no consent gate, no session, no `sessionKnown`), and while
a station name is not identity either, the entry's reasoning was written for a table
that held only anonymous browser telemetry. It must say the table now also carries
per-lead journey records written server-side, so the erasure work reads the truth when
it gets there.

---

## 4. Design

### 4.1 Write path — a second, explicitly named door

`track()` is **browser-only by construction**: `lib/analytics/track.ts` returns early
when `window` is undefined, so a server-side call is silently dropped. Any
server-recorded event bypasses it *necessarily*. Rather than smuggle that, add an
explicit second door:

```
lib/events/station-visit.ts
  recordStationVisit(leadId: string, station: JourneyStation): Promise<void>
```

writing through the **same** `EventStore.save()` that `/api/events` already uses, into
the **same** `events` table. Same store, same table, different door, documented as
such in the module header.

**Row shape:** `type: "station_viewed"`, `lead_id` set, `payload: { station }`. No
consent gate and no `sessionKnown` — this is not browser analytics, and stamping an
analytics field on it would invite exactly the wrong join.

⚠️ **`events.session_id` is `text not null` and these rows have no session.** Found
while planning, not while designing. Reading `qb_sid` is forbidden (it is the
functional cookie, held by anyone who captured a lead, so it would stitch journey
rows to someone who declined analytics), and widening the column is the migration
this design exists to avoid. So the rows carry a constant sentinel,
`STATION_VISIT_SESSION = "server:station-visit"`, which is safe because **nothing
reads `events.session_id`** anywhere in `lib`, `scripts` or `app` (verified 15 Sep
2026; every other `session_id` hit is `leads.session_id` or
`bank_statement_uploads.session_id`). The constant is exported so that if a reader
ever appears, it has one place to exclude on.

⚠️ **Why not a client component firing `track()`.** To attribute the visit it would
need the lead id in the browser, and **Stage 1 deliberately removed the lead id from
the browser** (see the rationale in `components/journey/JourneyRail.tsx`, which also
removed the `/upload/resume` POST that carried it). The token pages already resolve
`findLeadForUnexpiredToken(token)` server-side at render, so the id is in scope and
never has to leave the server.

⚠️ **Why a render-time write does not inflate the count.** `JourneyRail.tsx` mandates
**plain anchors, never `<Link>` or `router.push`**, enforced by
`test/no-soft-nav-into-internal-routes.test.ts`, because every `/upload` path is itself
a credential. With no `<Link>` pointing at a token page there is no App Router
prefetch, so a server render happens only when a subbie actually opens the page. **If
that ever changes, this design breaks silently** and phantom visits appear; the test
above is what holds it.

**Call sites** (each already holds a server-resolved lead id):

| Page | Station |
| --- | --- |
| `app/estimate/[token]/page.tsx` | `estimate` |
| `app/upload/[token]/page.tsx` | `cis_documents` |
| `app/upload/[token]/bank/page.tsx` | `bank_documents` |
| `app/upload/[token]/questions/page.tsx` | `questions` |
| `app/dashboard/questions/page.tsx` | `questions` |
| `app/dashboard/return/page.tsx` | `form` |

⚠️ `/upload/[token]/review` (station `ai_review`) is **designed in #556 but not built**.
When that page lands it gets a call too; until then `ai_review` is reachable as an
artefact (`parsedStatementCount > 0`) but never as a visit.

**Failure handling:** fire-and-forget, never awaited into the render path, never
throwing. A tracking failure must not break a subbie's upload page. This matches
`httpTracker`'s existing contract.

**Vocabulary:** add `station_viewed` to the `TrackEvent` union with a comment saying
which door fires it. `events.type` has **no CHECK constraint**, so this needs no
migration; the union entry is for keeping the vocabulary in one place.

### 4.2 Per-lead read — a Journey card on the admin lead detail page

Rendered above the existing artefact cards on `app/admin/leads/[id]/page.tsx`, showing
all six stations with three states:

- **completed** — from `loadCaseArtefacts(leadId)` + `positionFromArtifacts`, the
  *same* functions the customer rail uses, so admin and customer can never disagree
  about what we hold
- **reached** — a `station_viewed` row exists. Already fetched:
  `lib/admin/lead-detail.ts` filters events on `lead_id`
- **not reached** — neither

Reached-but-not-completed is the whole point: "opened the CIS page, sent nothing"
becomes visible for the first time.

This also repairs a real defect. The existing Events card renders bare `type` +
`created_at` with **no payload**, so six `station_viewed` rows would appear as six
identical lines. The Journey card is what makes them legible.

⚠️ Note the spelling asymmetry left by #555: the function is `loadCaseArtefacts`
(British) and its return type is `JourneyArtifacts` (American). Both are current; do
not "fix" either in this change.

### 4.3 Aggregate read — a Journey funnel card on `/admin`

**The existing `FunnelCard` is left alone.** The two answer different questions with
different denominators: the old one is a business view (how many leads become filed
returns and revenue, ending in Filed and Paid), the new one is a product view (which
step of the journey loses people). Two stages overlap, which would normally be drift,
but churning a tested component with an action-queue companion days before a campaign
is the wrong risk for tidiness. The overlap is noted in the new card's header.

**Two bands, deliberately scaled differently:**

1. **Before capture** — anonymous, from `events` by type over a stated window: page
   views → calculations → captures, with `calc_vat_gate` and `calc_region_gate` shown
   beside it as **side exits, not stages** (a refusal is not a drop-off). This band
   gets a percentage, because its N is in the hundreds. It also carries the §2.5
   caveat **on the card**, not buried in a doc.

2. **The six stations** — per lead, each with two numbers, **reached** and
   **completed**. **Counts only, no percentages.** At one or two signups a conversion
   rate is noise, and printing "50%" off a denominator of 2 is how a wrong number gets
   quoted in a meeting six weeks later. The per-lead card is the real instrument; this
   band exists to see the shape without opening each lead.

⚠️ #556 rejected a seventh customer-facing "Payment" station, on the grounds that
advertising a step before the subbie reaches it trades conversion for honesty. **That
objection does not apply here** — this is an admin surface, and authorised/paid counts
belong on it. Do not read this as contradicting #556.

---

## 5. Module boundaries

| Module | Purpose | Pure? |
| --- | --- | --- |
| `lib/events/station-visit.ts` | The write door | No (store) |
| `lib/journey/lead-journey.ts` | Resolve one lead's six stations | **Yes** |
| `lib/journey/funnel.ts` | Shape counts into bands for rendering | **Yes** |
| `lib/admin/lead-journey-source.ts` | Parse stations out of raw event rows | **Yes** |
| `lib/admin/journey-counts.ts` | Gather the counts | No (DB) |
| `components/admin/LeadJourneyCard.tsx` | Per-lead six stations | — |
| `components/admin/JourneyFunnelCard.tsx` | Aggregate two bands | — |

The pure/impure split follows `lib/admin/funnel.ts` + `lib/admin/overview.ts`, the
established pattern: gathering is impure and untested, shaping is pure and unit-tested.

## 6. Testing

- `lib/journey/funnel.ts` — unit tests on band shaping, including the N=0 and N=1 cases
  and the "no basis to compare" empty-denominator case that `funnel.ts` already models
- `lib/events/station-visit.ts` — writes the expected row; never throws on store failure
- Each page — wiring test that the call fires with the right station, following the
  `PageView` wiring tests in `components/pseo/TradeCalculatorPage.test.tsx`
- Cards — rendering tests for the three states and for the counts-only band

## 7. Out of scope, as decisions rather than oversights

- **No bot filtering.** We cannot separate crawler from human retroactively (§2.5) and
  guessing would make the number look trustworthy without making it true.
- **No change to `/api/events`.** It takes `leadId` straight from the request body with
  no validation, so browser-supplied lead attribution is spoofable. Our door does not
  use it, so this is not a regression, but it is worth knowing once a KPI leans on
  lead-attributed events.
- **No touching the existing `FunnelCard` or `leads.status`.**
- **No backfill.** `station_viewed` starts empty; the artefact half already works
  retroactively on all 37 existing leads.
- **No pre-capture identity.** Ruled out by §2.2, permanently, not pending.
