# Box-by-box online filing handover — design

**Date:** 2026-08-12
**Things task:** "Build the box-by-box handover so subbies file their own return online" (`ScMakr2HeeZyctCfdxM94C`, project *Self-filing engine*, approved by Rich 2026-08-11 14:32)
**Status:** design approved, ready for an implementation plan

## Why

The customer's finished figures are presented box by box, labelled with their HMRC box
numbers, so they type them into their own HMRC account at
<https://www.gov.uk/log-in-file-self-assessment-tax-return>. Every one of those numbers is
already computed for the paper pack, so this is a presentation job.

It matters more than it looks because **it removes the 31 October cliff**. Paper is the only
route the product supports today, so the whole marketing plan was shaped around the paper
deadline. Online filing runs to **31 January**, so if the customer files online themselves
using our figures, the November-to-January self-assessment season opens with no HMRC
integration in existence. It also protects the property the product depends on: the customer
files, so Quibo stays software rather than an agent — the same property Aaron and Plaid are
both weighing.

Rich's scope reminder is the binding constraint on the whole design:

> the figures presented must be the same ones the paper pack would carry, from the same
> computation — not a second implementation that can drift. Where the paper route refuses to
> proceed (wrong tax year, turnover at or above the SA103S short-form limit, a Yes to any
> blocking TR2 question) this route must refuse identically, because the constraint is the
> taxpayer's circumstances rather than the medium. And it must not present itself as filing:
> we produce figures, the customer submits them.

## What already exists

Verified by grep rather than taken from the docs:

- **`HmrcBoxGuide`** ([components/file-help/HmrcBoxGuide.tsx](../../../components/file-help/HmrcBoxGuide.tsx)) **is mounted** at [Calculator.tsx:529](../../../components/Calculator.tsx) — box numbers from `SA103S_BOX_MAP`, one copy button per box. It is fed by the **estimate**, so boxes 20/21 are withheld under Aaron's trade-average rule and typed in by hand, and it enforces none of the paper route's refusals. It is not the handover and is not being replaced.
- **`renderPreparedReturnHtml`** ([lib/filing/sa103s-return.ts:587](../../../lib/filing/sa103s-return.ts)) already renders a box/label/figure table from real `prepareSa103sReturn` output, but it is framed as a print-and-post aid and nothing customer-facing calls it — the form requests `?format=pdf`.
- The paper pack is reachable **only** from the calculator flow ([Calculator.tsx:502](../../../components/Calculator.tsx)). Nothing admin- or dashboard-side prepares a return for a lead.
- `/dashboard/questions` holds better figures (recompute over confirmed claims, a real box 20) but no box numbers, no TR2 or trading-period answers, and no authorise step.

## Decisions taken

| Decision | Choice | Reason |
| --- | --- | --- |
| Host flow | The calculator paper-post flow, as a third output beside the PDF | Everything needed is already collected and validated there (TR2, trading dates, tax year, declaration) and the refusals already fire, so `prepareSa103sReturn` is reused untouched — days, as Rich framed it |
| Contents | Figures **plus** the business details the online journey asks for; no identity | Completes the self-employment section in one pass without re-asking anything, and keeps PII off the screen since they are logged in to HMRC |
| Artifact | A choice of route, then an on-screen box list with copy buttons | Copy-to-clipboard is the actual interaction while they type into HMRC; nothing new is generated server-side and the stateless no-PII-at-rest property is untouched |
| Gate | Rides `PAPER_POST_FLOW_ENABLED`; **no new flag** | The route presents the same figures from the same computation, adds no PII and no new regulated figure, and one flag already governs "prepare my return". **Consequence, accepted deliberately:** that flag is already on in staging *and* production, so there is no staging-only window — this reaches real customers the moment it merges, which is why the tests and copy review below are the only thing in front of them |
| Analytics | In scope — a new event when a route is chosen | It is the metric that says whether the November-to-January season actually opened |

## Architecture

One new pure module, one new response format on the existing route. No second computation.

```
PrepareReturnForm  ──POST /api/prepared-return?format=boxes──▶  route
  (fields unchanged)                                             │ all existing validation
                                                                 │ prepareSa103sReturn()  ← same call
                                                                 ▼
                                              lib/filing/online-handover.ts  (NEW, pure)
                                                onlineHandoverFrom(prepared) → ordered rows
                                                                 │  JSON { ok, handover }
                                                                 ▼
                                        "Your return is ready" screen  (NEW)
                                          ├─ File online myself → box rows + copy buttons
                                          └─ Post it instead    → re-POST ?format=pdf  (existing)
```

`prepareSa103sReturn` is not modified. The new module reads its output, so the figures are the
paper pack's figures **by construction rather than by discipline** — the property Rich asked
for cannot be broken by editing one of two implementations, because there is only one.

### New module — `lib/filing/online-handover.ts`

Pure, no clock, no network, unit-tested, in the same style as the rest of `lib/filing/`.

```ts
/** What the subbie does with a row's value in the online journey. */
type HandoverAction =
  | { kind: "copy"; copyValue: string }   // money — bare digits, no £ or commas
  | { kind: "type"; display: string }     // a date, shown as DD MM YYYY across three inputs
  | { kind: "answer"; display: string }   // Yes / No, or "leave unticked"
  | { kind: "blank" };                    // the form only wants it if positive

interface HandoverRow {
  /** SA103S box number as printed on the form, e.g. "20", "5Q". */
  box: string;
  /** The form's own printed label. */
  label: string;
  /** Plain-English help, as SA103S_BOX_MAP already carries for the figure boxes. */
  hint?: string;
  action: HandoverAction;
}

interface OnlineHandover {
  taxYear: string;
  business: readonly HandoverRow[];
  figures: readonly HandoverRow[];
}

export function onlineHandoverFrom(prepared: PreparedReturn): OnlineHandover;
```

The return type is an **allow-list built field by field**, never a spread of `prepared`. That
is what stops a later change to `PreparedSa100` from quietly adding a UTR, a NI number or a
sort code to a payload the browser receives.

### Rows

| Group | Rows | Source |
| --- | --- | --- |
| Your business | box 1 description, box 2 business postcode, 5Q started (+ box 5 date on a Yes), 6Q ceased (+ box 6 date on a Yes), box 7 accounting date, box 8 "leave unticked" | `prepared.sa100`, `SA103S_CASH_BASIS_EMPTY_BOXES` |
| Your figures | boxes 9, 20, 21, 28, 31, 38 | `prepared.sa103s` (already in the box map's reading order) |

The six figure rows keep coming from `SA103S_BOX_MAP` via `prepared.sa103s`, so their box
numbers, labels and order stay owned by [config/hmrc-boxes.ts](../../../config/hmrc-boxes.ts).

The six business rows need a structured home, because their box numbers exist today only as
prose in [config/hmrc-pdf-layout.ts](../../../config/hmrc-pdf-layout.ts)'s field comments.
Add a `SA103S_DETAIL_BOX_MAP` beside `SA103S_BOX_MAP` in `config/hmrc-boxes.ts`, with labels
quoted from the form's own printed wording — which those same comments already reproduce
verbatim, so the source is checkable rather than remembered.

**No new Aaron sign-off is required for those six**, and the spec should say why in the config
comment so nobody re-opens it: he reviewed every one of them on the generated PDF on 5 Aug
2026 — 5Q/6Q "working correctly, ticks are in the right boxes", box 7 filled automatically as
05/04/2026 on his own instruction, box 2 added at his request, and box 8 left unticked as the
form-level consequence of his cash-basis ruling of 7 Aug. `SA103S_PDF_LAYOUT_SIGNED_OFF` is
`true`, so those box numbers are already asserted on a return a subbie signs and posts.

### The handwritten branch

`PreparedSa100` is a union, and its `handwritten` member carries **none** of the business
fields — no business postcode, no trading period, no accounting date — because 5Q/6Q are
questions only the subbie can answer and box 7's date is derived from 6Q, so an ops route that
never asked them cannot print either.

`onlineHandoverFrom` must therefore **omit the whole business group on that branch**, not
render its rows empty. A "box 5Q — Did this business start after 5 April 2025?" label above a
blank answer reads as though the handover lost their details, when in fact those answers were
never collected; and inventing a No would assert on a signed return that the business traded
the whole year. This is the same reasoning `renderPreparedReturnHtml` already applies when it
drops the identity rows wholesale rather than rendering them blank.

The customer-facing route always sets `identifiers: "printed"`, so this branch is unreachable
from `/api/prepared-return` today. It is handled because the type permits it, which is what
keeps the module honest if the ops path ever reaches it — not because the flow can produce it.

### Three rules that are load-bearing, not cosmetic

1. **Copy buttons only on money rows.** A date spans three inputs in the online journey and a
   tick is not text, so a clipboard string for either fits no field — a trap, not a
   convenience. Money copies bare (`42000`), exactly as `HmrcBoxGuide` already does, because
   HMRC's boxes want a number and not a `£…` string.
2. **An absent box 28/31 renders "leave this blank", never `0`.** `prepared.sa103s` already
   omits them when the net profit is not positive, because the form says to complete them only
   if it is. A `0` would be a positive assertion the subbie never made — the same reasoning as
   `computeSa103sBoxes` returning `null`, and the same distinction `HmrcBoxGuide` draws
   between `onlyIfPositive` and `needsRealExpenses`.
3. **No identity rows and no SA110 tax figure.** Identity because they are logged in to their
   own HMRC account, so a UTR row is noise. The tax figure because
   `SA110_BOXES_SIGNED_OFF` is `false`: HMRC computes and displays the tax itself online, and
   volunteering our own number from outside the signed-off surface invites "yours doesn't
   match theirs" with nothing to stand behind it.

## Data flow, and the submit change

Today, submitting the form **is** the PDF download. It becomes: submit → the server validates
everything → the ready screen, carrying the box rows, with the PDF one click away.

The reason is honesty rather than polish. The route is the authoritative gate, so a
"ready, pick a route" screen rendered before the server had answered would promise a return
the server then refuses — a blocking TR2 answer, turnover at or above the short-form limit, a
net loss. Validating up front means every refusal surfaces **before** any promise, and the
online route, the one with the later deadline, then needs no second request. Choosing the
paper route re-POSTs with `?format=pdf`, which is how it already worked.

The payload builder is extracted from `onSubmit` into one pure function so the two requests
cannot drift in what they send.

Nothing is persisted, in either mode. The flow stays stateless and the personal details are
discarded when the request ends, exactly as the route's header promises.

## Refusals — identical, including the one that will look relaxable

Nothing new. Same route, same checks, all ahead of the format branch: tax year,
`SA103S_SHORT_FORM_TURNOVER_LIMIT`, net loss, blocking TR2, declaration version and
completeness, unsupported region, UTR/NI validity.

**The trap to write into the code:** the online route needs no PDF template, so the tax-year
check looks like something that could be relaxed for it. It cannot be. `SA103S_BOX_MAP` is
signed off for 2025/26 only and `config/tax-rates.ts` holds one year, while `TAX_YEAR_OPTIONS`
offers four — so a 2022/23 online handover would be right-looking numbers off the wrong
table, with nothing on screen to reveal it. Rich's own note covers the general case: the
constraint is the taxpayer's circumstances, not the medium.

The form's existing pre-submit year guard stays as it is. Its stated reason ("those are the
forms we hold") is now only half the reason, so its copy should also name the figures, not
just the templates.

## Copy

- The online card names **31 January**; the paper card names **31 October**.
- The screen states plainly that Quibo does not file for you — we produce the figures, the
  customer submits them.
- The link is <https://www.gov.uk/log-in-file-self-assessment-tax-return>, from Rich's brief.
- One honest warning with **no fabricated figure**: they need an HMRC online account, and
  setting one up is not instant, so they should not leave it to the last week. We do not have
  a verified activation lead time, so the copy must not state one.

## Analytics

Add one event to the `TrackEvent` union in
[lib/analytics/track.ts](../../../lib/analytics/track.ts):

```
| "filing_route_chosen"   // payload: product, source, town, route: "online" | "post"
```

It follows `prepared_return_opened`'s established rule exactly: **a bare event — trade and
town only, never a monetary, tax or personal figure.** No allow-list change is needed
server-side ([app/api/events/route.ts](../../../app/api/events/route.ts) validates only that
`type` and `sessionId` are non-empty), and no migration — `events` already stores an arbitrary
JSON payload.

`route` is the point of the event: it is what tells us whether the online path is being taken
and therefore whether the November-to-January season opened, which is the whole business case
in the Things brief.

## Testing

- **Pure module** (`lib/filing/online-handover.test.ts`): row order; box numbers; money copy
  values are bare digits; an absent box 28/31 becomes the blank instruction rather than `0`;
  a Yes to 5Q/6Q surfaces the box 5/6 date row and a No omits it; box 8 always renders the
  "leave unticked" instruction. Plus a **serialisation guard** asserting that a handover built
  from a fully-populated `PreparedReturn` contains no name, UTR, NI number, address or sort
  code anywhere in its JSON — the regression test for the allow-list.
- **Route** (`app/api/prepared-return/route.test.ts`): parameterise the existing refusal tests
  over both `pdf` and `boxes`, so the two formats cannot diverge in what they refuse. This is
  the mechanical enforcement of Rich's "must refuse identically".
- **Component** (`PrepareReturnForm.test.tsx` and the new screen's test): both routes render
  after a successful submit; a copy button appears on money rows and on no other row; each
  card names its own deadline; a server refusal renders the message and offers neither route.

Because the feature rides `PAPER_POST_FLOW_ENABLED` and that flag is already on in production,
these tests and the copy review are the only gate in front of real subbies.

## Out of scope

- **The dashboard mount.** `/dashboard/questions` has the categorised, confirmed box 20 and
  reaches the imported First-20 cohort who never ran the calculator, but it collects none of
  the TR2, trading-period or business-description answers and would need the paper route's
  refusals wired in. It is the natural follow-up, and the pure module is shaped so recompute's
  boxes can feed it without a second implementation.
- **The HMRC submission integration.** Explicitly the "as we scale" half, being specced for an
  outside contractor — see the Things task "Spec the HMRC online-submission integration for an
  outside contractor" (`VKrub11PBTVPiZbwnoFeR`). Nothing here creates an HMRC dependency.
- **Retiring the paper route.** Some subbies have no Government Gateway account; the PDF stays.
- **A printable one-page sheet.** Considered and dropped: it would put a second format of the
  same figures in circulation to keep aligned, for a screen they will be reading beside the
  HMRC form anyway.
