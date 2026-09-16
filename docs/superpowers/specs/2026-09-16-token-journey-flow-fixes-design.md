# Token journey flow fixes, and the questions page rethink

**Date:** 2026-09-16
**Status:** design, approved in brainstorming
**Source:** Gabriel's staging walkthrough of the stepped token journey, 16 Sep 2026

---

## 1. What this is

Gabriel walked the stepped tokenised journey on staging (`TOKEN_JOURNEY_STEPPED`
on, Stages 3 and 4, PRs #568 / #569 / #570) and reported roughly fifteen
defects and improvements across four surfaces: the CIS step, the bank step, the
AI review step and the questions step.

Every report reproduces in the code on `origin/develop` at `e765e0b`, and each
traces to a single cause. One of them turned out to sit on top of a live
correctness defect in the pipeline that nobody reported, which is described in
section 3 and which this work fixes first.

**Delivery is two PRs**, agreed in brainstorming:

- **PR 1, the journey.** The batch merge (section 3), then the nine UI fixes in
  section 4. Unblocking bug work, shippable on its own.
- **PR 2, the questions page.** The card and section redesign in section 5.

---

## 2. What is NOT in scope

- No change to the flag. `TOKEN_JOURNEY_STEPPED` stays staging-only and
  default-closed; this work makes the stepped journey correct, it does not
  switch it on for production.
- No change to what a claim IS. Nothing here alters allowability, a category, a
  rate, a box mapping or the second check.
- No new upload door. The per-family "add more" control in section 4.8 posts to
  the routes that already exist, through the ownership proof that already
  exists.
- No change to the calculator. Stage 1 ended it at capture and that stands.

---

## 3. The batch merge (PR 1, first)

### 3.1 The defect

Three places agree on a "newest batch only" rule:

- `lib/live-questions/case-proposals.ts`, `loadCaseProposals`, rule 1: *"NEWEST
  batch only (`listBatchIdsForLead()[0]`). A re-upload supersedes an earlier
  attempt, so proposals are never merged across batches."*
- `app/api/upload/parse-status/route.ts`: the same rule, for the watched list.
- `lib/bank-statements/pipeline.ts`: categorising an older batch is refused,
  `409 batch_superseded`.

That rule was right when one batch meant "this subbie's statements". It stopped
being right on 11 September 2026, when Rich asked for several accounts to stack
on one form. `components/bank-statements/StatementUploadForm.tsx` states the
consequence in its own module doc:

> ⚠️ ONE ACCOUNT IS STILL ONE BATCH AND ONE POST. The wire did not change, and
> must not.

It must not, and for a good reason: a batch carries a single `accountLabel` and
period, and `MAX_STATEMENT_TOTAL_MB` (90MB) is sized to keep ONE request under
Cloudflare's body cap. So a submit naming three accounts fires three POSTs and
creates three batches, sequentially.

**Only the last of them is ever categorised, asked about, or shown.** The other
accounts are stored, parsed, disclosed to the processor and charged for, and
then never reach the questions page.

The pipeline's own rationale for the supersede rule describes this harm
exactly, having been written about a different cause:

> The admin sees a success report while the customer's dashboard says "we're
> still reading your statements" forever, and that spend is then never asked
> about: an invisible under-claim behind two healthy-looking surfaces.

This is live on production for the token door, which has carried the
multi-account form and the credit-card zone since 10 to 11 September 2026.

It is also the direct blocker for section 4.8: a per-family "add more files"
button creates a new batch on every use, so shipping it over this rule would
fire the defect deliberately, every time a subbie used the feature.

### 3.2 The fix

Merge a lead's batches into one customer-facing set of proposals, rather than
taking the newest.

`loadCaseProposals` changes from "read `listBatchIdsForLead()[0]`" to "read
every batch id, resolve each, and merge". `parse-status` follows, so the review
list reports every batch's files rather than the newest batch's.

### 3.3 The dedupe rule, which is the careful part

> **AMENDED 16 Sep 2026, during implementation.** This section originally
> specified deduping by **account label**: two batches were the same account when
> their `accountLabel` matched after normalising, and within one label only the
> newest survived. **That design is unbuildable and was not built.** The label is
> optional in the form (`AccountBlock`: "Which account? (optional)"), so it can
> be absent; and `readBatch` selects `id, lead_id, uploaded_at, files` and does
> not select `account_label` at all, so it is not even reachable from
> `loadCaseProposals` without widening that query. The rule below is what ships.
> (An earlier draft of this amendment also argued the label is "usually NULL".
> Nobody had checked, and a re-count on quibo-live found both live rows carrying
> one. The two structural reasons above need no such claim.)

A merge must not turn a genuine re-upload into double-counted spend. An
overstated refund is a worse failure than the under-claim being fixed, so the
rule defaults to the conservative side.

**The unit of identity is the PAYMENT, not the batch and not the account.**
`dedupeCandidateLines` keys a line on its date, its narrative normalised for
whitespace and case only, and its exact pence. First occurrence wins, and the
caller passes batches newest first.

Consequences, deliberate:

- A subbie re-sending the same statement after a failed parse has its payments
  counted once, which is what the supersede rule used to achieve by dropping the
  whole batch.
- A subbie sending two accounts gets both, which is the fix.
- Two genuinely distinct payments of the same amount, on the same day, at the
  same merchant, across two accounts collapse into one. A real loss, and the
  right direction: the subbie sees every payment behind a group before answering
  (`GroupLines`), so an absence is visible and correctable, whereas a phantom
  duplicate is invisible and lands on a return.
- ⛔ **One over-claim is left open, knowingly.** Re-uploading the same period as
  a DIFFERENTLY FORMATTED export (a re-issued PDF, a second parse wording a line
  differently) counts every payment in it twice, because the narratives differ so
  the lines do not collapse. The newest-batch-only rule prevented this by
  construction and the merge gives it up. Widening the key is not the answer: date
  plus pence alone would collapse distinct payments on an ordinary case to prevent
  an unusual one. The fix, when wanted, is a cross-batch period-overlap check
  (`period_start` / `period_end` are on the batch rows). **Re-read this before
  §4.8's "add more" controls ship**, because they make re-sending common.
- ⚠️ **Only the newest CONTRIBUTING batch keeps its `sourceFileIndex`.** An index
  addresses one batch's file list, and the returned `batchId` names the batch the
  opener resolves against, so an index carried over from another batch would open
  a different document and present it as the source of a payment. Every other
  batch's lines carry null, which `GroupLines` already renders as no link.
- Two batches that reconcile separately stay separately reconciled. The
  `Reconciled<T>` brand is per batch and this merge does not weaken it: it
  merges proposals that are already branded, it does not combine unreconciled
  transactions into a new whole.

### 3.4 What must not change

> **AMENDED 16 Sep 2026.** This section originally said `409 batch_superseded`
> stays. **It was removed instead**, and had to be: its whole rationale was that
> `loadCaseProposals` reads the newest batch only, which §3.2 deletes. Worse, it
> had become the bug. Every batch insert kicks off its own pipeline and
> categorisation lands long after parsing, so on a multi-account submit the first
> account always reached the categorise step with the second already newest and
> was refused every time, leaving its spend as groups with no proposals behind
> them: visible to the subbie and impossible to ask about. Merging the read
> without lifting the write would have delivered a fix that does not fix.

- `unavailable` is still never folded into `none`. If ANY batch read fails, the
  merged result is `unavailable`: a partial merge that silently drops an
  unreadable batch would under-claim in exactly the way this section exists to
  stop.
- **A batch that is not ready is never silently skipped either**, which the
  original draft of this plan got wrong. `incomplete` (still parsing) holds the
  WHOLE case, because it is going to become usable and answering without it hands
  back a figure missing a bank account that the subbie can authorise and be
  charged for. `unchained` (permanently unusable) contributes no lines but has
  every family it holds named on `blockedFamilies`, so the figure declares what it
  leaves out rather than quietly shrinking.
- **Each batch is assessed on its OWN chain.** `assessBatchForGrouping` chains a
  document family as one run, and two accounts overlap in period by construction,
  so assessing a concatenation produces a chain that can never join. Both merged
  surfaces (`loadCaseProposals`, `buildMergedParseProgress`) assess per batch.
- No figure is recomputed here. This changes which proposals reach the surface,
  never what a proposal says.

---

## 4. PR 1, the journey fixes

### 4.1 The CIS "Statements received" interstitial

**Report:** after submitting CIS statements, a screen says "Statements
received. They're with us securely. Next, we'll ask for your bank statements."
It should not exist.

**Cause:** `CisStatementUploadForm` renders its `sent` panel when it has no
`onDone`, and the stepped CIS page passes none. The form's own comment states
the intended rule: *"ADVANCING IS THE CONFIRMATION... where there is a next
step, moving to it already tells the subbie the statements arrived."* The
stepped journey gave the CIS step a real next step and nobody revisited it.

**Fix:** on the stepped CIS step, a successful submit navigates to
`/upload/<token>/bank`. The `sent` panel stays in the component for the
flag-off index page, which still has no next step.

Because the page is a Server Component and cannot pass a function
(masked React error #441, which this repo has already been bitten by), the
navigation target is passed as a **string prop** (`doneHref`), and the form does
the `window.location.assign` itself. A document navigation, never a soft one:
`/upload` paths are credentials.

### 4.2 The skip button surviving a submit

**Report:** "I have no CIS statements" still shows after submitting them, and
still shows on returning to the CIS step later.

**Cause:** `CisSkipButton` is a **sibling** of the form in `CisStepBody`, inside
the `status === "valid"` branch. It is outside the form's `sent` state, so the
form swapping to its panel leaves the button untouched; and nothing consults
whether statements have actually arrived.

**Fix:** `CisStepBody` takes what it already has in the caller (`artifacts`) and
withholds the skip control once `cisDocumentsReceived` is true. 4.1 removes the
first symptom by navigating away, and this removes the second, which is the one
that survives a reload.

The control keeps recording `cis_skipped_at` when it IS shown. That marker is
what lets the rail draw `passed_without_sending`, and it is not an arrival
marker.

### 4.3 The rail highlighting the wrong station

**Report:** going CIS to Bank and back to CIS leaves the rail highlighting Bank
Documents while standing on CIS. Other stations should stay clickable, but the
active state must follow the current step.

**Cause:** every station page passes ONE value as `position`:

```ts
furthestPosition("cis_documents", positionFromArtifacts(artifacts))
```

and `journeyStationsFrom` uses that single value for two different jobs: which
station is `current`, and which stations are behind (done or
passed_without_sending) versus ahead (upcoming). Standing on a step behind your
furthest artefact therefore lights the wrong station.

**Fix:** split the two jobs at the one place that answers them.
`journeyStationsFrom` gains a `here` option:

- `current` is `here` when given, else `position` (so the calculator's rail,
  which has no page of its own, is unchanged).
- `done` / `passed_without_sending` / `upcoming` keep coming from `position`,
  so the rail is still monotone by construction and never walks backwards.
- `navFor` keeps withholding the self-link for `here`, which it already does.

A station between `here` and the furthest position is behind the furthest, so
it resolves to `done` or `passed_without_sending` as it should. Each station
page then passes `here` explicitly and keeps passing the `furthestPosition(...)`
it already computes as `position`.

### 4.4 The collapsible arrow that does nothing

**Report:** clicking the arrow opens the section but nothing else happens; there
is no visible interaction. Use the shadcn Collapsible.

**Cause:** it already IS the shadcn Collapsible. The chevron carries
`data-[panel-open]:rotate-180`, but Base UI stamps `data-panel-open` on the
**trigger**, not on the icon inside it, so the selector never matches and the
arrow never turns. The section opens and the affordance stays frozen, which
reads as "nothing happened".

**Fix:** `group` on the trigger, `group-data-[panel-open]:rotate-180` on the
icon.

**And DRY it, which is Gabriel's actual ask.** The same trigger-plus-chevron
shape is currently hand-written in four places with three different
affordances: `DocumentFamilyGroup` (chevron, broken rotation),
`ExpenseFormPage`'s held-card trigger (hover and focus ring, no chevron) and its
excluded trigger (underline, no chevron), and `GroupLines` (underline, no
chevron). Extract **one** `components/ui/collapsible-section.tsx` carrying the
trigger styling, the working chevron and the count, and mount it at all four
sites. PR 2 then gets the questions-page collapsing for free, with an icon that
matches the review page, which is the consistency Gabriel asked for.

### 4.5 No way from the bank step to the review step

**Report:** after submitting bank documents the only action is "Add another
account"; reaching AI review needs a page reload.

**Cause:** `StatementUploadForm`'s `sent` panel renders "Continue" only when it
has an `onDone`, and the bank page (a Server Component) passes none. So the
panel's only control is `addAnother`.

**Fix:** the same `doneHref` string prop as 4.1. The panel renders a primary
"Next: see what we found" pointing at `/upload/<token>/review`, keeping "Add
another account" as the secondary action.

**This is also the page-title bug.** Reloading after a submit re-served the
BANK page, which is legitimate under the step guard's behind-is-served rule, so
the heading said "Send us your bank statements" while the rail had already moved
to AI review. Nothing was wrong with the title; the subbie was on the wrong
page, because there was no control to take them to the right one. Giving the
panel its Next removes the cause, and no title logic changes.

### 4.6 Next and Check again are different heights

**Cause:** Next is `<Button>`; Check again is a hand-rolled `<button>` with
`px-3 py-2`.

**Fix:** `<Button variant="outline">`. Same size scale, so they match by
construction rather than by tuned padding.
`components/ui/size-scale.test.tsx` pins the scale itself, and
`test/customer-flow-size-scale.test.ts` exists to stop exactly this: a
hand-rolled control in the customer flow carrying its own className instead of
the shared component. The raw `<button>` escaped it only because its string
happened to use neither of the two patterns that test bans.

### 4.7 No loader while the payments are being sorted

**Report:** with Next disabled and a static line of text, it looks like nothing
is happening.

**Fix:** `<Spinner>` beside the "Sorting the payments we found into
categories…" line, which renders only in the `running` state. Next stays
disabled until `categorised === "done"`, which is correct and unchanged.

Note the existing rule this does NOT break: `⛔ NO PERCENTAGE, NO PROGRESS BAR,
NO SPINNER-AS-PROGRESS`. A spinner that says "something is running" is not a
spinner that claims a fraction of the work is done. The per-file rows still
carry the real state.

### 4.8 The bottom upload form becomes per-family "add more"

**Report:** remove the "Send us your statements" section at the bottom of the AI
review page (the statements are already sent), and put a small button under each
collapsible group instead: one under Bank statements, one under Credit card
statements. It opens a popover like the upload form, and new files are reviewed
by the AI with the same animation.

**Fix:** `DocumentFamilyGroup` gains an optional footer slot. Under the bank and
card groups it renders an "Add more" button opening a shadcn Popover containing
a compact form: one drop zone scoped to that family, the consent tick, Send.
The whole `StatementUploadForm` comes off the bottom of the review page.

- The popover form posts to `/api/bank-statements/submit-by-token`, the same
  route the bank step uses, with the same ownership proof and the same consent
  wording. No new door, no new validation path.
- The drop zone is scoped: the bank group's popover sends `files`, the card
  group's sends `cardFiles`. The zone a file lands in IS its source type, which
  is the existing rule.
- After a successful send the review list restarts its poll (the existing
  `restartRef` handle, which already resets the ceiling and ticks immediately),
  so the new files appear as `waiting` and animate exactly like the originals.
  No new animation and no second progress mechanism.
- **This is only correct on top of section 3.** Each send creates a new batch;
  without the merge the new batch would supersede everything already reviewed.

The CIS group gets no "add more": its files go to a different route with
different semantics, the CIS step itself is repeatable and reachable from the
rail, and adding a third door here would be the second way to do one thing.

On a narrow viewport a popover holding a drop zone is cramped. If it reads badly
on a phone in testing, the same form moves into a `Sheet` with no change to the
form itself. Noting the fallback rather than building both.

---

## 5. PR 2, the questions page

### 5.1 Answered cards stop moving

**Report:** answering a card makes it jump (to the top if claimed, to the
bottom's excluded list if marked not for work). It feels like the group
disappears. Keep everything where it is, with a tag or a checkmark separating
answered from unanswered.

**Cause:** `ExpenseFormPage` buckets cards by `card.status`, which is DERIVED
from the answer. Answering re-derives the status, which moves the card to a
different bucket, which renders in a different place on the page.

**Fix:** one ordered list, stable across answers. A card's position is fixed by
its identity, not by its status. Status drives **presentation** only:

- **Unanswered:** expanded, as now.
- **Answered:** collapsed to one line, in place:
  `✓ Screwfix   £412 all for work ▾`, reopenable to change the answer.
- **Excluded ("none for work"):** the same collapsed line, worded as left out,
  still in place. It stops being moved into the bottom collapsible list.
- **Held:** collapsed line reading that we are checking it.

The existing section groupings become **headings over a stable order** rather
than buckets that reshuffle. Sorting happens once, on load, not on answer.

⚠️ The two totals stay two totals. `draftTotalPence` still counts only
`ready_for_draft`, `heldTotalPence` still counts held, and there is still no
combined figure. Collapsing a card changes where a figure is drawn, never which
total it lands in.

### 5.2 Sections collapse too

**Report:** so many cards that both cards and sections should collapse, to give
an overview of what still needs doing.

**Fix:** each section header becomes the shared `CollapsibleSection` from
section 4.4, carrying an answered-of-total count ("Your questions, 3 of 11
done"). Sections with outstanding work start open; fully answered sections and
the excluded section start closed.

This was in Gabriel's written brief. The multiple-choice answer picked the
card-collapsing option whose label did not mention sections, so it is called out
here explicitly rather than assumed either way.

### 5.3 "Not sure yet" is removed where it does nothing

**Report:** what is the purpose of "Not sure yet"? Nothing changes in the UI.

**Cause:** `choiceAnswerDraft` (`components/dashboard/ExpenseCardView.tsx`)
returns `null` for `not_sure`, so picking it saves nothing, the card keeps
badging "Needs your answer", and it keeps counting in "{n} things to check".

**Fix:** remove the option from the five card choice lists where it is a no-op:
`toolsBusinessUse`, `qualifyingClothing`, `accountancyService`, `overnightWork`,
`phoneBusinessUse`.

This continues a decision `lib/expense-form/copy.ts` has already taken once. The
blank "Choose, or leave for checking" row was removed from these lists for
precisely this reason: *"it rendered as a fifth radio that saved nothing... so a
customer who picked it was told 'leave for checking' while the card went on
badging 'Needs your answer'."* `not_sure` is that same defect wearing a
different label.

⛔ **TWO `not_sure` VALUES ARE REAL ANSWERS AND MUST SURVIVE.** They read
identically to the five above and deleting them would delete a stored answer:

- `CHOICE_OPTIONS.vehicleArrangement`'s `other_or_not_sure` ("Another
  arrangement / not sure"). It SAVES, mapping to `not_sure` at
  `ExpenseCardView.tsx`, and routes to the owner-option follow-up that can still
  resolve the allowance. The file carries an explicit ⛔ against removing it.
- The runner's `vehicle_finance_type` `not_sure` ("I'm not sure"). It is a
  stored `financeType`, read by `financeTypeAllowsAllowance` and by
  `app/api/dashboard/answers/route.ts`, and it holds a car's capital allowance
  for human review. Its own card copy tells the subbie to say so rather than
  guess.

No migration: the removed options never wrote a row, so no stored answer refers
to them.

### 5.4 "Anything else" saves visibly

**Report:** after typing into the "Anything else" section there is no button to
add and display the entry, and no way to edit or delete it later. It feels like
nothing is saved.

**Fix:** the card gains an explicit Add control, and added items render as rows
beneath it with edit and delete. The saved state becomes visible, which is the
complaint.

### 5.5 Confirm answers moves to the bottom and acts

**Report:** the car method card and the CIS materials question sit BELOW the
"Confirm answers" button, and pressing Confirm appears to do nothing while a
small "Next" underneath actually moves you on.

**Cause:** the page renders `ExpenseFormPage` (whose last element is the Confirm
block) and THEN `LiveQuestionsFlow`, the runner carrying turnover, CIS
materials, disposal and the vehicle questions, with its own Next. Two primary
actions, in the wrong order, on one page.

**Fix:**

- The Confirm block moves out of `ExpenseFormPage` to the page's last position,
  below the runner. Nothing renders under it.
- Confirm becomes the single action. Everything answered: it moves the subbie
  on. Anything outstanding: it says what is left and moves focus there, which is
  what it already does today, just where it can be seen.
- The runner's own Next goes.

⚠️ Confirm still FILES NOTHING and confirms no claim. `FORM_COPY` is regulated
copy and this changes placement and behaviour, never the claim a press makes.

### 5.6 Not in PR 2

Folding the runner's questions into the card list was offered and not chosen.
The runner stays a runner: it asks what the cards cannot (turnover, CIS
materials, disposal, and every vehicle-detail kind beyond
`vehicle_private_use`), and its remainder is derived by walking the cards' own
field ids. Removing it would strand every brand-new lead on those questions.

---

## 6. Testing

Both PRs are TDD, per the repo's normal workflow. The tests that matter, beyond
the per-fix unit tests:

- **The merge (3.2, 3.3).** Two batches: both sets of proposals reach the
  surface, grouped in ONE call so a merchant in both is one card. The same
  statement in both: its payments counted once, through the real
  `dedupeCandidateLines`. Any unreadable batch: the whole read is `unavailable`,
  never a partial merge. Any batch still `incomplete`: the whole case holds. A
  batch that can never chain: it contributes nothing and its families are named
  on `blockedFamilies`. Each batch assessed on its OWN chain, since a
  concatenation of two accounts can never join.
- **The rail (4.3).** Standing on CIS with bank artefacts present marks CIS
  current and Bank done, and Bank still carries a link. The calculator's rail,
  which passes no `here`, is unchanged.
- **The skip control (4.2).** Absent once `cisDocumentsReceived`, present
  before, on a fresh load rather than only after a submit.
- **The chevron (4.4).** Assert the rotation class resolves against the
  trigger's `data-panel-open`, at the shared component, so the four call sites
  cannot regress separately.
- **No function props from Server Components.** `test/no-function-props-from-
  server-components.test.ts` already guards the `doneHref` decisions in 4.1 and
  4.5; both are strings for that reason.
- **No soft navigation into credential routes.** `test/no-soft-nav-into-
  internal-routes.test.ts` guards every new navigation added here.
- **`not_sure` (5.3).** Assert the two surviving values still save, which is the
  regression that would otherwise be invisible.

Plus the repo gauntlet before each PR: `npm test`, `npm run typecheck`, `npm run
build`, `npm run check:american-identifiers`, `npm run check:no-em-dash`, and
`npm run preview` if anything the Cloudflare runtime sees is touched.

---

## 7. Open, and deliberately left open

- **The cross-batch period overlap** (section 3.3). Line-level dedupe catches an
  identical re-send and not the same period re-sent as a differently formatted
  export, which over-states. The fix is a period-overlap check across batches,
  using the `period_start` / `period_end` already on the batch rows;
  `readBatch` would have to select them. Re-read before section 4.8 ships.
  (This bullet used to propose deduping on a parsed sort code and account
  number, as a better version of the account-label rule that section 3.3's
  amendment replaced. Line identity needs no account key at all, so that
  refinement is moot rather than pending.)
- **Whether the stepped journey goes to production** is not this work's call.
- **A popover on a narrow viewport** (4.8) may want to be a Sheet. Decided in
  testing, not now.
