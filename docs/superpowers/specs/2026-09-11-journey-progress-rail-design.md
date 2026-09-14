# Journey progress rail — design

**Date:** 2026-09-11
**Status:** design approved, implementation not started
**Things task:** "Show a train-map progress stepper across the whole customer journey" (`3qowFpodwmM9ai8aYLkQ42`, Quibo › Campaign 3 launch)

## Purpose

A subbie moving through the Quibo journey cannot see where they are or how much is
left. Gabriel, 2026-09-11: *"like a train station map, circles with a line through
them, just so people know how close they are. Make the task seem less daunting."*

This is the same friction James reported the same day, having uploaded twelve
statements and been unable to tell what happened next. **The existing
`CaseProgress` panel was already on that screen**, which is the strongest evidence
we have that it does not answer this question: it reports where *our* work stands,
not where the *subbie* is in a six-part journey.

## What this replaces

`components/upload/CaseProgress.tsx` draws three artefact-derived stage markers
(Your documents → Received → Checking) on `/upload/[token]` and, via
`DoneCaseProgress`, on the calculator's done screen. It was built for Aaron's
request of 3 July 2026.

**Gabriel's decision, 2026-09-11: one map, panel retired.** The rail becomes the
only progress indicator on any screen. The panel's reassurance copy is not lost;
it survives as the rail's caption (see *Copy* below), which was the condition
attached to retiring it.

`ParseProgressList` is untouched. The coarse panel goes; the per-file detail stays.

## Decisions taken

| Question | Decision | Decided by |
| --- | --- | --- |
| Relationship to `CaseProgress` | One map, panel retired | Gabriel |
| Station list | Gabriel's six, unchanged | Gabriel |
| First appearance | The very first calculator screen, before any engagement | Gabriel |
| Placement | In the page flow below the navbar, scrolls away, not pinned | Gabriel |
| Completion source | Artefacts, never the current URL | Claude |
| Clickable stations | No, not in v1 | Claude |

Two of those carry a cost Gabriel accepted knowingly and which should not be
quietly re-litigated later:

- **Screen one** puts six circles above a single-question form, which risks making
  a thirty-second task look like a six-part project at the exact conversion
  moment. Taken deliberately, because the reassurance only works if the shape is
  visible before the subbie commits.
- **Retiring the panel** removes a surface Aaron asked for. Mitigated by the
  caption, not by keeping the panel.

## The station model

Six stations. Each needs an artefact behind it or it will lie.

| Station | Label | Artefact | Table |
| --- | --- | --- | --- |
| `estimate` | Estimate | the lead row exists | `leads` |
| `cis_documents` | CIS documents | `submitted_at` **or** `statements_received_at` | `cis_documents` |
| `bank_documents` | Bank documents | batch count ≥ 1 | `bank_statement_uploads` |
| `ai_review` | AI review | parsed file count ≥ 1 | `parsed_statements` |
| `questions` | Questions | any answer row | `live_question_answers` |
| `form` | Form | a recorded declaration | `return_declarations` |

⚠️ **The CIS artefact needs both markers.** CIS documents arrive through two doors
and are marked by two columns: the in-flow calculator step stamps
`statements_received_at`, the tokenised identity-bearing submission stamps
`submitted_at`. `loadCaseArtefacts` already checks both. Checking only
`submitted_at` would tell a subbie who had just uploaded twelve statements that we
were still awaiting them.

### Four states, not three

```
done                    the station's own artefact exists
current                 the furthest point reached
upcoming                not yet reached
passed_without_sending  reached and moved past, artefact absent
```

The fourth state exists because **both document steps are skippable**. The obvious
implementation marks every station left of the current position as complete, which
would tell a subbie who skipped the CIS step that they had sent CIS statements.
Each station therefore reads its own artefact, and position is tracked separately.

The fourth state is also the fix for James's report: a hollow "CIS documents"
circle behind the current position is a visible reason to go back, where a solid
one is a dead end.

### Monotonicity

Every input only ever accumulates: a submission is claimed once, batches and
parsed rows are append-only, answers and declarations are append-only. So a subbie
who refreshes can never watch their rail run backwards. This is the same property
`caseStageFrom` holds today and the same reason both read counts rather than a
mutable status column.

⚠️ **Never derive a station from `leads.status`.** When the admin funnel was built,
all 23 quibo-test leads sat at `new` while five had uploaded statements and four
had declared. A status-derived rail would tell people who had done the work that
we had received nothing.

## Honesty constraints

Three rules, each of which prevents a rail that reconciles perfectly while lying.

**1. The `form` station can never honestly report "done".** Paper-post filing is
deliberately stateless: tax-identity PII passes through `prepare_return` and
nothing is persisted. The closest artefact is the declaration gate, which fires
immediately *before* the return is produced. So the station lights up when the
subbie reaches the form, and its caption says the return is ready to print and
post. **We will never know whether they posted it, and no copy may imply we do.**

**2. A failed artefact read renders nothing at all.** There are two different kinds
of "we know nothing" and they must not be collapsed:

- *Pre-capture*, there is genuinely no lead and nothing to know. The rail renders
  honestly from position alone.
- *Post-capture with a failed read*, we know something exists but cannot read it.
  The rail renders **nothing**, exactly as `DoneCaseProgress` does today.
  `loadCaseArtefacts` returns `null` rather than zeros for this reason: a zeroed
  set draws "we're waiting for your documents" at someone who uploaded last week.

**3. An unreachable station is absent, not greyed.** `form` is omitted entirely
when `PAPER_POST_FLOW_ENABLED` is off. A permanently grey circle for a station
nobody can reach reads as a broken product.

⚠️ **Corrected 14 Sep 2026: `expensesWereDefaulted` is NOT a second gate on the
Form station, and making it one was a defect.** It does guard the calculator's own
`declaration` and `prepare_return` blocks — but so does `SELF_REPORTED_FILING_OPEN`,
which is `false`, so that whole branch is dark for everyone and no conjunct copied
from it belongs on the rail. The rail describes the **six-station journey**, not the
calculator's closed filing branch, and the subbie does reach a prepared return by
the token and dashboard route. With the extra conjunct in place the default
calculator path drew **five** stations and `/upload/[token]`, one redirect later,
drew **six**: the map grew a stop mid-journey, on a feature whose whole purpose is
showing how close you are. `PAPER_POST_FLOW_ENABLED` is the only gate.

## Architecture

### The pure core

`lib/journey/stations.ts`, dependency-free and testable in isolation:

- `JourneyStation` — the six-value union, and `JOURNEY_STATIONS` as the ordered
  runtime list.
- `JourneyStationState` — the four-value union above.
- `JourneyStationCopy` / `JOURNEY_STATION_COPY` — a `Record` keyed on the station
  union, so adding a station without writing its copy is a **compile error** rather
  than a blank circle on a customer's screen. Same guard `CASE_STAGE_COPY` uses.
- `journeyStationsFrom(artefacts, position)` — the single derivation. Generalises
  `caseStageFrom` from three stages to six.

**`position` is supplied by the caller, not inferred inside the derivation**, because
the two feeders know it by different means. Two helpers live beside the derivation
so neither caller hand-rolls it:

- `positionFromArtefacts(artefacts)` — for server pages. The station *after* the
  furthest one with an artefact, or the furthest itself when the journey has run
  out of stations. This is the direct generalisation of `caseStageFrom`.
- `positionFromStep(step)` — for the calculator, mapping the twelve `CALC_STEPS`
  onto the six stations. `input` and `result` map to `estimate`; `capture` also maps
  to `estimate`, since capture is the end of the estimate rather than a station of
  its own; `cis` → `cis_documents`; `upload` → `bank_documents`; `done` →
  `ai_review`; `file_help`, `box_guide`, `declaration` and `prepare_return` →
  `form`.

⚠️ **`vat` and `region` map to no station.** They are out-of-scope gates, dead ends
rather than stops on the line, and `positionFromStep` returns `null` for both so the
rail does not render. A rail suggesting there is more to come is the opposite of what
those two screens say.

⚠️ **Where both feeders have an opinion, artefacts win.** On the calculator's done
screen a subbie may be at `ai_review` by step while artefacts place them further
along. Taking the further of the two preserves monotonicity; taking the step alone
would walk the rail backwards on a revisit.

### Two feeders, one component

`components/journey/JourneyRail.tsx` is presentational: no hooks, no data access,
no `server-only` in its graph, so both a Server Component page and the client
calculator can render it.

⚠️ **Its props must stay serialisable.** `test/no-function-props-from-server-components.test.ts`
(added by #542, 2026-09-11) scans `app/` for function props crossing the RSC
boundary. That test exists because passing a no-op `onDone` from a Server
Component 500'd the tokenised upload page for every captured subbie, with `tsc`,
the component tests and `next build` all green. This is also the mechanical reason
clickable stations are out of scope for v1: a handler on a rail rendered from
`/upload/[token]` would trip exactly that wall.

**Server pages** resolve artefacts and render directly.

**The calculator** is a client component. Pre-capture there is no lead, so the rail
runs on position alone; once a `leadId` exists it fetches. `DoneCaseProgress`
already implements this shape and is replaced by `components/journey/JourneyRailClient.tsx`,
which inherits its three deliberate properties:

- **Renders nothing on every failure** (rejected fetch, non-OK response, null
  state, an unknown station string this build has no copy for).
- **No loading state.** A skeleton that resolves to nothing is a flash of a promise
  we may not be able to keep.
- **One fetch on mount, never polled.** Nothing on those screens changes the
  coarse position while they are open.

### Data access

`loadCaseArtefacts` is **extended, not forked** — two further counted queries
(`live_question_answers`, `return_declarations`) added to the existing three. It
keeps its `head: true` counts-only property: no row, no file path, no customer
content. That matters because this feeds a page reachable from a link with no
account behind it, so the most it can ever disclose is "documents exist".

`app/api/case/progress/route.ts` returns the six station states instead of a
three-value stage. **No counts cross the wire**, preserving the existing rule.

### Relationship to `next-step.ts`

`lib/case-status/next-step.ts` already derives *where the customer goes next* from
artefacts, purely, for the back half of the journey. It exists because links used
to be a property of how you arrived rather than of the case.

**The rail must not become a third opinion about the journey.** It subsumes
`caseStageFrom` outright (which is deleted) and reads the same facts `nextStepFrom`
reads for its `questions` and `form` stations. `nextStepFrom` keeps answering a
different question — which link to show — and is not touched.

## Files

**New**

| File | Purpose |
| --- | --- |
| `lib/journey/stations.ts` | pure station model and derivation |
| `lib/journey/stations.test.ts` | its unit tests |
| `components/journey/JourneyRail.tsx` | presentational rail |
| `components/journey/JourneyRail.test.tsx` | render and accessibility tests |
| `components/journey/JourneyRailClient.tsx` | the calculator's feeder |

**Changed**

| File | Change |
| --- | --- |
| `lib/case-status/store.ts` | two further counted queries |
| `app/api/case/progress/route.ts` | returns six station states, still no counts |
| `app/upload/[token]/page.tsx` | `CaseProgress` → `JourneyRail` |
| `app/upload/[token]/questions/page.tsx` | add rail |
| `app/dashboard/questions/page.tsx` | add rail; repoint `CheckingNotice`'s `CASE_STAGE_COPY.checking` reuse |
| `app/estimate/[token]/page.tsx` | add rail |
| `components/Calculator.tsx` | rail above step content, all steps |

**Deleted**

| File | Note |
| --- | --- |
| `components/upload/CaseProgress.tsx` | and its tests |
| `components/calculator/DoneCaseProgress.tsx` | and its tests |
| `CaseStage` / `CASE_STAGES` / `caseStageFrom` / `CASE_STAGE_COPY` | superseded by the station model |

⚠️ **`nextStepLine` moves rather than dies.** It is the only thing that knows how to
append a turnaround to a caption *without* leaving a dangling "we'll be back to you
in ." when none is set, and that grammar rule must survive the move. It relocates to
`lib/journey/stations.ts` alongside the copy it serves.

`config/case-status.ts`'s `CASE_RESPONSE_TIME` survives unchanged, and so does the
decision behind it: it is `null`, and the caption states what happens next
**without a duration**. A made-up turnaround is a commitment we would breach on the
first busy week, made to someone who has just handed over their bank statements.
Only Aaron sets it, and the UI renders his phrase verbatim.

## Copy

Station captions carry over the retired panel's wording rather than inventing new
copy, so the two surfaces cannot drift:

- `ai_review` inherits `documents_received` / `checking`: *"They're safe with us
  and in the queue to be checked. You don't need to do anything else for now.
  We'll be in touch."*
- `cis_documents` / `bank_documents` inherit `awaiting_documents`.

⛔ **No em dashes.** Labels and captions are strings under `components/` and `lib/`,
squarely inside the scope of `npm run check:no-em-dash`
(`scripts/check-no-em-dash.mjs`), which is **its own CI step** because CI runs no
lint step. Replace with a colon, comma, semicolon, parentheses or a full stop;
never blanket-swap for a hyphen. The stage copy was rewritten this way in #543 and
the new captions must match.

British English throughout, per the repo's naming rule.

## Accessibility

Inherited from `CaseProgress`, where the rule is already stated: *a progress bar
nobody can read the stages of is decoration*.

- `aria-current="step"` carries the position, never colour alone.
- Labels are always rendered, at every breakpoint, not revealed on hover.
- The rail is an ordered list (`<ol>`), one `<li>` per station.
- The four states must be distinguishable without colour (fill, outline, and a
  hatched or dashed treatment for `passed_without_sending`).

## Testing

**Pure tests carry the weight** (`lib/journey/stations.test.ts`):

- Monotonicity holds **by construction**, so there is no test for it and there
  should not be one: every artefact the rail reads only ever accumulates (a
  submission is claimed once; batches, parsed rows, answers and declarations are
  all append-only), and `furthestPosition` takes the later of the two feeders.
  A test over "every artefact combination" would be asserting a property of the
  arithmetic rather than of any behaviour a change could break.
- A skipped CIS step renders `passed_without_sending`, never `done`.
- `form` is absent when `PAPER_POST_FLOW_ENABLED` is off. That is the **only**
  gate; see the correction under honesty rule 3.
- `null` artefacts produce no rail.
- Every station has copy (enforced by the `Record`, pinned by a test anyway).
- **The caption a real subbie reads on a real path**, station and sentence
  together, as a persona table. Added 14 Sep 2026: nothing previously asserted
  the sentence itself, and two false ones had reached customer-facing screens
  (a skipped-uploads subbie told their documents were "safe with us", and a
  single answered card captioned "your return is ready to check, print, sign and
  post").

**Component tests:** the four states render distinguishably, `aria-current` lands
on the current station, labels are always present.

Three repo traps apply during the work:

1. **`npm run check:no-em-dash`** gates the new copy and is a separate CI step.
2. **Grep the suite for the old copy before deleting `CaseProgress`.** Precedent:
   when the Base UI button role was fixed, 19 tests had absorbed the wrong role,
   four of them by asserting its absence.
3. **Read `numFailedTestSuites` from `--reporter=json`, not the printed pass
   count.** Deleting two components is precisely how a suite crashes on a dead
   import while the terminal summary still looks green.

Pre-PR: `npm test`, `npm run typecheck`, `npm run build`. `npm ci` first, in the
worktree.

## Non-goals

- **Clickable stations.** The calculator's steps are URL-driven through
  `clampStep`, which would silently redirect some taps to a station other than the
  one pressed. A rail that sends you somewhere you did not press is worse than one
  that does not respond. Revisit as a follow-up, noting the RSC constraint above.
- **A payment station.** The campaign 3 journey does reach payment (£49 under
  £999, £99 at or over), but Gabriel chose the six-station list, which ends at the
  form. Adding a fee station to the first screen a cold visitor sees is a pricing
  decision for Rich, not a UI decision.
- **Changing any step, route, guard or flag.** This is an orientation layer over
  the journey that exists.
- **Replacing `nextStepFrom`.** Different question, untouched.

## Open questions

None blocking. The `estimate` station's state on the input screen is settled by the
position mapping above: `positionFromStep("input")` returns `estimate`, and no lead
row exists yet, so it renders `current` rather than `done`. That is the honest
reading and needs no further decision unless it looks wrong on the real screen.
