# Document intake, AI review and confirmation: a redesign

**Date:** 2026-09-16
**Status:** design agreed in brainstorming, not yet planned
**Author:** Gabriel + Claude
**Supersedes nothing.** Builds on the stepped token journey shipped in #568/#569/#570.

---

## 1. Why this exists

A subbie uploads bank, card and CIS statements; the AI parses and categorises them;
the subbie reviews the result, corrects it, answers what no document can answer, and
authorises a return. That arc works today, and it is not good enough.

The complaint that started this, in Gabriel's words: *"if AI categorises 10 expenses as
'Tools and Utilities', users currently cannot edit a single expense within that group."*

That is not a UI oversight. It is the data model. The merchant group is both the
classification unit and the answer unit, so a single answer disposes of every payment in
the group. `components/dashboard/GroupLines.tsx` deliberately lets a subbie expand a
group and *look* at the ten payments, because Aaron made that a condition of approving
the group model on 7 Aug 2026, but it is documented as "presentational only, it computes
nothing and decides nothing". The screen shows you the mistake and denies you the fix,
which is worse than not showing it: it teaches the subbie the software is broken.

Three further problems follow from the same place:

- **Two rhythms on one screen.** `/upload/[token]/questions` renders `ExpenseFormPage`
  (the cards) and, below it, the older `LiveQuestionsFlow` runner for everything the
  cards cannot ask (turnover, CIS materials, disposal, most vehicle questions). Confirming
  what the AI got right is fast, bulk and low-attention. Answering what the AI cannot know
  is slow and thoughtful. They are bolted together and the seam shows.
- **The AI's work is invisible at the moment it matters most.** `ParseProgressList` is a
  widget under a dropzone. The period between "I sent my statements" and "here is what we
  found" is the point of highest anxiety and it is also the product's central claim.
- **No way to answer "what is left?" or "what did I change?"** once there are forty cards.

## 2. What already exists (verified against `develop` at `e765e0b`, 16 Sep 2026)

This section is load-bearing. An earlier draft of this design proposed an architecture
that had shipped four days before it was written.

| Shipped | Where |
| --- | --- |
| One route per journey step behind the token | `app/upload/[token]/{cis,bank,review,questions,return}` (#568) |
| Paying for and receiving a finished return on the link alone, no sign-in | #569, `ReturnCloseBody` + `AuthorizationFlow` reused from the dashboard |
| Those routes gated so the paid path cannot run in production | #570 |
| A token branch on `POST /api/dashboard/authorize` | `ownership: { kind: "token", token }`, `profile_id` NULL meaning "authorised by the holder of the link" |
| Expanding a merchant group to see its individual payments | `GroupLines.tsx`, read-only |
| Batched confirmation of high-confidence groups | `BatchSweep` |
| Per-payment "open the source statement" | `StatementOpener` + `POST /api/dashboard/documents/file-url` |

`TOKEN_JOURNEY_STEPPED` (`config/token-journey.ts`) is **default closed and on for
staging**. The single-page journey at `/upload/[token]` is what production serves and what
real customers are using. This design assumes the stepped world and should ship behind the
same flag until it replaces the single page.

**Six journey stations** (`lib/journey/stations.ts`): `estimate`, `cis_documents`,
`bank_documents`, `ai_review`, `questions`, `form`. Gabriel's three pages map onto them:

| This design | Stations | Routes today |
| --- | --- | --- |
| Page 1, upload | `cis_documents` + `bank_documents` | two routes, `/cis` and `/bank` |
| Page 2, parsing | `ai_review` | `/review`, but it also mounts a bank upload form |
| Page 3, review and close | `questions` + `form` | `/questions` and `/return` |

### Out of scope, and the one seam to respect

The calculator is out of scope. Since Stage 1 (14 Sep 2026) it ends at `capture` and has
no document steps of its own, so this design touches it only at one seam: capture provisions
the account and mints the token (`lib/leads/provision.ts`), and the token is what opens
every page below. A parallel workstream is changing the calculator. **Nothing in this
document asserts anything about calculator internals**, and any implementation plan derived
from it should re-read the calculator rather than trusting this paragraph.

---

## 3. The spine: one model change that makes everything else possible

### 3.1 The change

Introduce **one disposition row per parsed transaction per case**, and make it the only
thing that reaches a return.

```
transaction_dispositions
  id                 uuid pk
  lead_id            not null          -- artefacts written from a token belong to the LEAD
  profile_id         nullable          -- NULL = asserted by the token-holder, NEVER backfilled
  batch_id           not null          -- the statement batch the line came from
  line_key           not null          -- stable identity of one transaction (see 3.3)
  merchant_key       not null          -- denormalised, for filtering and bulk writes
  category           nullable          -- ExpenseCategoryId, or NULL for "not for the business"
  work_use_percent   not null          -- 0..100
  exclusion_reason   nullable          -- ExclusionReason when not claimed
  decided_by         not null          -- 'bulk' | 'line'
  rule_version       not null          -- EXPENSE_FORM_RULE_VERSION at time of writing
  decided_at         not null
```

`profile_id` nullable, never backfilled, matches the existing rule for
`live_question_answers.profile_id`: NULL means the token-holder asserted it, and the table
is append-only so the past is not rewritten.

### 3.2 What follows for free

- **Answering a group is a bulk write of N rows**, not a different kind of record.
  `decided_by` records which gesture produced the row so the UI can say "you set this one
  yourself" versus "this came from your Screwfix answer".

  ⚠️ **Three provenance states, two stored values, and the third is an absence.** The
  ledger shows "we suggested", "your Screwfix answer", or "you changed this". Only the last
  two are `decided_by` values (`'line'` and `'bulk'`); **"we suggested" is the case where
  there is no disposition row at all** and the display falls back to the group's proposal.
  Do not add an `'ai'` value to `decided_by` to make the three symmetrical. The asymmetry is
  the invariant in 3.4 doing its job: a row exists if and only if the customer decided, so a
  stored `'ai'` would be a row that must never reach a return sitting in the table whose
  entire meaning is "this reaches a return".
- **Every total is a sum over lines.** Drill-down from any figure to its constituents is
  free at every level, which is what Aaron's 10 Aug 2026 ruling asks for ("the customer must
  be able to see how each payment has been dealt with before authorising the total").
- **Editing one line rewrites one line.** Nothing else moves. This is the fix for the
  complaint that started this document.
- **`answer-scope.ts` and the whole stale-scope mechanism go.** That module exists solely
  because a second statement upload can widen an already-answered merchant group, making a
  stored group answer silently cover transactions the customer has never seen. With per-line
  dispositions a new upload adds lines *with no disposition row*, so they are outstanding by
  construction. The defect cannot occur, so the machinery that detects it is not needed. This
  design **removes** more mechanism than it adds.
- **The `Proposal` / `Confirmed` brand gets stronger and simpler.** See 3.4.

### 3.3 `line_key`

Bank lines carry no id (`GroupLines.tsx` notes this: the index is the only stable key
available today), and a merchant can legitimately bill the same amount on the same day
twice. So the key must be deterministic across re-parses *and* distinguish genuine
duplicates.

`lib/expense-form/scope.ts` already defines line identity, and it is **already correct on
the first half and deliberately insufficient on the second**:

```ts
lineKeys(lines) => lines.map(l => JSON.stringify([l.date, l.description, l.moneyOutPence]))
```

⛔ **Do not add `sourceFileIndex` to this.** An earlier draft of this spec did. Its own
docblock in `lib/expense-categorize/types.ts` says it is neither stable nor stored, and
`scope.ts` records the consequence: keying on it would make the same statement re-parsed in
a different file order produce a different identity for no real reason.

⚠️ **What it does need is an ordinal, and only for dispositions.** `lineKeys` feeds
`scopeDigest`, which hashes a **sorted set**, so two genuinely identical payments collapsing
to one key is harmless there. For a disposition it is not: two identical payments would
share one row and the subbie could not categorise them differently. So add a sibling in the
same module, leaving `lineKeys` untouched:

```
dispositionKey = JSON.stringify([date, description, moneyOutPence, ordinal])
```

where `ordinal` is the 0-based position among lines in the same **group** that are otherwise
identical. Group rather than batch, because the group is what the resolution reads and what a
re-parse reproduces.

**A re-parse of the same batch must reproduce the same keys**, or dispositions detach from
their lines. That is the single most important invariant in this section and it deserves a
test that parses a fixture twice and asserts key equality, plus one that asserts two
identical lines in one group get distinct keys.

**A re-parse of the same batch must reproduce the same keys**, or dispositions detach from
their lines. That is the single most important invariant in this section and it deserves a
test that parses a fixture twice and asserts key equality.

### 3.4 How proposals and dispositions relate

Keep `categorize_proposals` exactly as it is. It holds what the AI thinks, per group, and
it emits `Proposal` values. **Do not** have the AI write disposition rows.

Resolution for display is `disposition ?? group proposal`. Resolution for a **return** is
`disposition only`.

That gives one invariant, stronger and far easier to state than what holds today:

> **Only a line with a disposition row reaches a return.**

A line with no disposition is outstanding, by definition and with no derivation. The
header's "13 left" is a count of groups containing at least one such line. `needs_answer`
stops being a computed status and becomes the absence of a row.

### 3.5 What stays in `live_question_answers`

Everything case-level and per-vehicle: `turnover_declared`, `cis_materials_declared`,
`disposal_proceeds`, `disposal_asset_kind`, `use_of_home_months`, `use_of_home_hours`, and
the whole vehicle roster (`motor_method`, `vehicle_attribution`, `vehicle_acquisition`,
`vehicle_co2`, `vehicle_new_and_unused`, `vehicle_private_use`, `vehicle_finance_type`,
`vehicle_finance_owner_option`, `missing_vehicle_costs`). These have no group to go stale
against and are unaffected.

What migrates to dispositions is exactly the group-keyed set, which
`answer-scope.ts` already enumerates in one place as
`GROUP_SCOPED_QUESTION_ID_PREFIXES`: `confirm_batch:`, `confirm_group:`,
`group_work_amount:`, `apportionment:`, `deny_list_correction:`. Note the recorded
asymmetry there: `personal_spend:` is merchant-keyed but deliberately **not** in that list,
because adding it would change what already-stored answers mean. Under the new model
`personal_spend:` becomes a disposition with `category = NULL` like any other exclusion, so
that asymmetry resolves itself rather than needing its own decision.

### 3.6 Migration

`live_question_answers` is append-only, so nothing is deleted. A forward migration reads
the newest answer per group-keyed question id, expands it to one disposition row per line in
that group stamped `decided_by: 'bulk'`, and readers stop consulting the group-keyed kinds.
Cases mid-flight keep their answers and gain the ability to edit lines.

---

## 4. Page 1: "Send us your paperwork"

**One page, not two.** `/upload/[token]/cis` and `/upload/[token]/bank` merge into a single
upload station with three lanes: CIS statements, bank statements, card statements. Each lane
carries one sentence saying what it is for and why sending it is worth the subbie's time.

Merging two stations into one route means `JOURNEY_STATIONS` changes shape, and the rail,
`positionFromArtifacts`, `stepPathFor` and `redirectTargetForStep` all follow from it. That
is a deliberate, contained change in one module and it should be made there rather than
papered over with a redirect.

### 4.1 Coverage is the hero, not the file list

A twelve-month bar for the tax year, filled where we hold statements:

```
 Apr  May  Jun  Jul  Aug  Sep  Oct  Nov  Dec  Jan  Feb  Mar
 ███  ███  ███  ███  ███  ███  ░░░  ░░░  ░░░  ░░░  ░░░  ░░░
 April to September covered. October to March missing.
```

This is the most useful thing an upload page can say and today it says nothing. It is also
the honest prompt for more documents: a subbie who can see the gap sends the gap. Coverage is
derived from parsed statement date ranges, so it fills in behind the subbie as page 2 works.

### 4.2 The rest of the page

- **Per-file rows with real states**: queued, reading, read (412 payments, Mar to Sep),
  problem (page 3 unreadable, please re-send).
- **Photos are a first-class input.** Subbies photograph statements on a phone. Accept
  images, support multi-page capture, and say so out loud rather than implying PDF only.
- **An explicit "That's everything I've got" button.** Uploading is not a completion
  signal and never has been; this is. It is also the right place to say "you have nothing for
  October to March, are you sure?" before committing.
- "Nothing is lost if you stop. Come back to this link any time."

### 4.3 CIS keeps its own lane and its own truth

CIS documents are marked by **two** columns and the distinction survives this redesign
unchanged: the in-flow files-only upload stamps `cis_documents.statements_received_at` and
does not claim the token; the identity-bearing `POST /api/cis-documents/submit` stamps
`submitted_at` and spends it. Any "have they sent documents?" check on this page must
consider both, or a subbie who has just uploaded twelve statements is told we are still
waiting.

---

## 5. Page 2: "We're reading your statements"

The route exists (`/upload/[token]/review`). Today it mounts `StatementUploadForm` and
`ParseProgressList` together, so it is a hybrid: half upload page, half progress page. Page 1
takes the upload half. This page becomes a parsing destination and nothing else.

### 5.1 Three bands, in sequence

1. **Reading.** Per document: page x of y, payments found, date range covered.
2. **Checking it adds up.** Reconciliation per statement, stated plainly. A bank statement
   closes on `opening + in − out = closing`. A card statement closes on
   `previous + purchases − payments = new`. **The UI must say which it is applying**, because
   reading a card's two columns as a bank's is the error that balances perfectly while
   recording every fuel purchase as income. The `Reconciled<T>` brand and
   `ParsedCardTransaction`'s distinct field names are the structural defence; saying it on
   screen is the human one.
3. **Sorting.** A live counter as groups classify: "Materials 38 · Fuel 52 · Phone 12 ·
   Need your help 27."

### 5.2 It ends on one sentence and one button

> We read 412 payments across 9 statements. 27 things need a decision from you.
> **[ Start reviewing ]**

### 5.3 Two things the current widget does not do

- **Failure is first class.** A statement that will not reconcile is never a silent skip:
  *"Your February statement doesn't add up, we think a page is missing."* with
  **[Send the missing page]** and **[Carry on without it]**. Carrying on marks the affected
  lines **held**, not dropped. A dropped line is a wrong return that reconciles.
- **Leaveable.** "We'll text you when it's ready." Same link, same place. Parsing a year of
  PDFs is not instant and forcing a stare at a spinner is the wrong default. This reuses the
  SMS rail and should throttle on its own column, not one shared with another message kind.

### 5.4 Say that a computer read them

One line, plainly: a computer read these and you are about to check its work. It sets page 3
up correctly, and it is the honest posture given that categorisation emits proposals and
never claims.

---

## 6. Page 3: four beats on one route

A persistent header across all four beats:

```
Ready to claim £3,204  ·  Waiting on you £890  ·  13 left
```

**Two totals, never summed.** `ExpenseForm` already carries `draftTotalPence` and
`heldTotalPence` with no combined figure, for the same reason
`CapitalAllowanceComponents` carries two totals and no sum: a combined figure is the number
someone would put on a return, and it would be wrong while anything is held. Today that
refusal is invisible. Make it legible.

### 6.1 Beat A: Sweep

One decision per screen. Big targets, thumb zone, designed for a phone in a van.

```
┌────────────────────────────┐
│  14 of 27          ■■■■□□  │
│                            │
│  SCREWFIX 402              │
│  7 payments · £412.20      │
│  Mar 2025 – Jan 2026       │
│                            │
│  We think: Materials       │
│  "Builders' merchant."     │
│                            │
│  [ Yes, all for work ]     │
│  [ Only some of it   ]     │
│  [ Not for work      ]     │
│                            │
│  See the 7 payments ›      │
└────────────────────────────┘
```

- **"Only some of it"** reveals the linked amount-or-percentage pair. This already exists
  as `CardField.linkedShareTotalPence`, and its rule holds: one field with two ways in,
  never two fields. Whichever box is typed, the value posted is that field's own kind and the
  other box only displays what it implies.
- **Ordered by value, not alphabetically.** A subbie who quits halfway has answered what
  mattered. This is the cheapest single improvement in the document.
- **High-confidence groups batch**, which is what `BatchSweep` already does. Confidence
  chooses how a question is asked and never whether something is claimed, which is Aaron's
  position and stays true here.
- **"See the 7 payments"** opens the ledger filtered to this group, inline, every line
  editable. Answer the group or fix the lines, whichever the subbie prefers.
- **Undo bar, never a confirm dialog.**

### 6.2 Beat B: The ledger

This is the direct answer to the complaint.

Every parsed line in the case, one row: date, narrative, amount, category, work share, **who
decided it**, and a link to the source document.

- **Filter chips**: needs you / not claimed / by category / by month / by merchant / by
  document. Plus free-text search over the narrative.
- **Edit one line**: tap it, change its category, mark it not for the business, set its work
  share. Writes one disposition row. Nothing else moves.
- **Edit many**: tick several, then "Set all to…". One gesture, N rows, `decided_by: 'bulk'`.
- **Provenance is always on the row**, because that is what makes the total trustworthy:
  "Materials, we suggested" reads differently from "Materials, you said" and from "Not for
  work, you changed this".
- **Reachable from everywhere**: from a sweep card, from any category total on the confirm
  screen, from a search. One surface, many doors.
- Desktop gets a table, phone gets stacked rows, same data. The existing `GroupLines`
  layout lesson applies: the narrative column needs a minimum width and the row needs to wrap,
  or five columns crush the one column carrying the meaning.
- **Never as markup.** The narrative is raw bank text and is rendered as text, as it is today.

### 6.3 Beat C: The interview

Everything no document can answer: turnover, CIS materials, disposal, use of home, vehicles,
and "anything else you paid for in cash".

- One question per screen, "3 of 9".
- Every question keeps one or two sentences of help. `CardField.help` is non-optional on
  purpose, because Rich requires it; keep the type that way so an un-helped question is
  impossible rather than merely discouraged.
- **Vehicles get a sub-flow**: one screen per vehicle carrying all of that vehicle's
  questions, not one screen per fact across all vehicles. Vehicles are the most complex and
  most valuable thing here.
- This is a different rhythm from the sweep and deserves its own beat. It is also what
  removes the current design's clearest seam: the runner bolted under the cards. **The runner's
  content is not being deleted**, it is being given a proper home. Removing it without a
  replacement would strand every new lead on turnover, disposal and every vehicle question, a
  regression already caught once in review.

### 6.4 Beat D: Confirm

Category-first, which is a poor review surface and an excellent confirmation one.

```
┌────────────────────────────┐
│ Ready £3,204 · Held £890   │
├────────────────────────────┤
│ Materials      £1,204  38 ›│
│ Motor and fuel £1,488  52 ›│
│ Phone            £240  12 ›│
│ Clothing          £72   4 ›│
├────────────────────────────┤
│ Not claimed      £890  64 ›│
│   we left these out, and   │
│   why. change any of them. │
└────────────────────────────┘
```

- Every total drills into the ledger filtered to it.
- **The "not claimed" block gets equal prominence.** A subbie who can see £890 sitting
  there with reasons is a subbie who believes the £3,204. Held items are not a footnote.
- A car's capital allowance is displayed separately and never inside the expense total: it
  reaches box 24.1 or box 25, never box 20. `allowanceTreatment` and
  `CapitalAllowanceComponents` already enforce this; the confirm screen must not visually
  re-merge what the types keep apart.
- Then the declaration, then authorise.

---

## 7. The close: token all the way, with a code at the door

### 7.1 The decision

Gabriel's decision, 16 Sep 2026: the tokenised link carries a subbie all the way through
authorising and paying, with no sign-in. This is already what #569 built.

The residual risk is real and worth stating once, plainly. An SMS link can be forwarded,
logged, or read off a lock screen. `POST /api/dashboard/authorize` is simultaneously the
consent-to-file moment and the billing moment: it calls `chargeFilingFee`. So today, on
staging, possession of a link is sufficient to charge a card and commit a tax return, by a
party whose identity was never proved. `profile_id` NULL on that row records exactly this:
"authorised by the holder of the link".

### 7.2 The mitigation, agreed

**A one-time code at the authorise tap, and only there.** Proof of possession of the phone,
not an account. It costs one screen at the single irreversible billable moment, reuses the
SMS rail already built, and means a forwarded link cannot take money.

1. Confirm screen offers **[Send me a code]**.
2. `POST /api/upload/authorize-code` mints a 6-digit code, stores a **hash** and an expiry
   on the lead, and texts it to the mobile **already on the lead**.
3. Code screen: 6 digits, **10 minute expiry**, **5 attempts** then the code is burned and a
   new one must be requested.
4. `POST /api/dashboard/authorize` on the **token branch** requires `{ code }` and verifies
   it **first**. Order is: verify code, then outstanding-questions check (409), then snapshot,
   then charge. **A failed code must never reach `chargeFilingFee`.**
5. The **session branch is unchanged**. It is already authenticated, and customer MFA gates
   it when enabled.

### 7.3 Four rules this must not break

- **The mobile comes from the found lead, never from the request body.** This is the same
  rule that governs `lib/leads/return-link.ts`, and for the same reason: a body-supplied
  number would let anyone have a stranger's code texted to them.
- **Its own throttle column**, `last_authorize_code_sent_at`. Not shared with
  `last_return_link_sent_at` or `last_sign_in_link_sent_at`. Sharing one would let either
  message silently suppress the other, which is the documented reason the existing two are
  separate.

The route and column use American identifier spelling (`authorize`), following the codebase's
identifier rule. The British forms in the original agreed prose were corrected when Stage 5a
was implemented; customer-facing prose remains British English.
- **It is SMS, and a WhatsApp refusal must never block it.** The `whatsapp_opt_in` guard is
  WhatsApp-only. This is a transactional security message, not marketing.
- **No mobile on the lead means fall back to sign-in**, not to skipping the check. Mint a
  magic link to the address on the lead via the existing `/api/upload/sign-in-link`. The
  fallback is stricter than the happy path, which is the right direction.

### 7.4 An SMS receipt on every authorise

Regardless of door, token or session. It names the amount charged and gives a way to say
"this was not me". Cheap, and it turns an unauthorised authorisation from silent into
detectable. This is the part that makes 7.1's residual risk survivable rather than merely
accepted.

### 7.5 What does not change

The five stages in `ReturnCloseBody` are gates, not layout, and they stay gates: nobody who
has not authorised is shown the declaration, and nobody without a recorded declaration is
shown the form collecting a UTR, NI number, date of birth, address and bank details.
`PrepareReturnForm` hard-codes its four declaration confirmations to `true` on the strength of
being reachable only through `DeclarationGate`, and `/api/prepared-return` cannot catch a
breach of that, so mounting the form early produces a signed-looking return whose declaration
nobody made. The code screen is inserted **before** the authorise call, inside stage 2. It
adds a gate; it moves none.

---

## 8. Cross-cutting principles

1. **Every figure drills to the lines behind it, from every screen.**
2. **The line is the atom of truth. The group is the atom of the question.** Grouping stays,
   because it is what makes the AI affordable and consistent and it matches how apportionment
   is done by hand. It simply stops being where the answer lives.
3. **Provenance on every decision.** We suggested it, your bulk answer set it, or you set it.
4. **Never a combined total.**
5. **The AI's reason is one sentence, always visible, and correcting it never argues back.**
   A deny-list match shows the phrase that matched, because a customer who can see we objected
   to the words "payment on account" can tell us it was their builders' merchant, and one
   shown only "not allowable" cannot.
6. **Undo, not confirm dialogs.**
7. **Mobile first**: one hand, in a van, in daylight.
8. **Everything resumable from the same link**, and the link says where you are.

## 9. What this removes

Listed as consequences, not as extra scope:

- `lib/expense-form/answer-scope.ts` and the stale-scope suggestion machinery
  (`CardField.suggestion`, `scope.ts`'s digest comparison). Section 3.2 explains why the
  defect they exist to catch cannot occur under per-line dispositions.
- The runner bolted below the cards on `/questions`. Its content moves to beat C; none of it
  is lost.
- The second upload route, as `cis` and `bank` merge.
- `components/dashboard/ExpenseCardView.tsx` at 70KB, which is currently doing the work of
  the sweep card, the ledger row, the exclusion notice and the field renderer, and should be
  split along those lines.

## 10. Staging

Each stage is shippable on its own and ordered so the complaint is fixed first.

1. **Per-line dispositions and the ledger.** Fixes the Tools and Utilities case immediately
   and can ship under today's pages, before any layout changes. Includes the `line_key`
   stability test and the forward migration.
2. **Page 2 as a real parsing destination.** Move the upload form out, add the three bands,
   reconciliation-failure handling, and leave-and-get-texted.
3. **Beat A and beat C split apart.** Sweep replaces the cards; the interview gets its own
   beat and its vehicle sub-flow.
4. **Page 1 consolidation and the coverage bar.** Includes the `JOURNEY_STATIONS` change.
5. **Beat D and the close.** Confirm redesign, the SMS code at authorise, and the receipt.

The SMS code (stage 5) is the only item with a security argument for being pulled forward. It
is independent of stages 1 to 4 and can be built at any point; if the paid token path is
switched on in production before this design lands, **it should be built first**.

## 11. Open questions

- **Does `JOURNEY_STATIONS` keep six stations with two routes, or drop to five?** Merging
  `cis_documents` and `bank_documents` into one page argues for five, but the rail's four
  states exist partly so a *skipped* document step stays visibly recoverable, and merging
  loses the ability to say "you sent bank statements but skipped CIS". Recommendation: keep
  both stations in the model, render them as one rail entry with a two-part marker.
- **Does the coverage bar show before anything is parsed?** It can only be derived from parse
  output, so a subbie who has just uploaded sees an empty bar. Recommendation: show it only
  once at least one statement has parsed, and show the file list before that.
