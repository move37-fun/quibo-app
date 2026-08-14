# Acting on Aaron's 5 August replies — design

**Date:** 2026-08-06
**Status:** approved, ready for implementation planning
**Source:** two Gmail threads, both answered by Aaron on 5 Aug 2026

- *"RE: The expense category list I need from you — for the automatic categoriser"* (Aaron, 20:21)
- *"RE: Updated PDF generator — Andrew Bain's return, plus two things I need from you"* (Aaron, 22:32)

---

## 1. What Aaron actually said

### 1.1 The categoriser thread (20:21)

Three sentences, quoted in full because every one of them is a decision:

> Agree with all.
>
> Use of home is based per hours as you suggested so go with that.
>
> Never allowable list is correct, however for assets we need to remember to claim capital
> allowances.

This resolves the two questions put to him on 5 Aug and adds one caveat we did not ask for.

### 1.2 The PDF thread (22:32)

**Confirmed, no action:**

- Boxes 28 and 31 — "both correct at £31,776, and the formula logic you've described is right
  for this simplified route." He re-ran the calculation and agrees the Class 4 and overpayment
  figures to the penny.
- Boxes 5Q and 6Q — "working correctly, ticks are in the right boxes."
- The TR1 "HM Revenue and Customs office address" block — "your wording is fine, keep it." His
  own copy was blank only because that block is pre-printed on HMRC-issued forms.

**Answered:**

- SES 1 box 7 — "fill it automatically as 05/04/2026 … no need to ask the subcontractor. One
  wrinkle: if 6Q is ever answered 'Yes', box 7 should show the final date of trading (the box 6
  date) instead of 5 April."

**Raised by him:**

- TR2 — only question 2 is answered; tick "No" on Q1 and Q3–Q9.
- Taxpayer identifiers — "there's no UTR, NI number, date of birth or address anywhere."
- Repayment details — "boxes 4 to 8 on TR6 are blank."
- SES 1 box 2 (business postcode) — "please add that as a question too."
- SA110 — "HMRC do the calculation for paper returns received by 31 October, so it isn't needed,
  but I think we should include?"

**Not answered, and easy to miss:** the section headed *"Andrew's figures"* still contains the
unfilled drafting placeholder —

> [confirm here once you've checked against his CIS statements and records — e.g. "I've checked
> against Andrew's CIS statements and records and can confirm £37,956 turnover, £6,180 expenses
> and £7,592 CIS deducted are right."]

So **Andrew's figures have not been confirmed.** The reply reads as a confirmation and is not
one. This must be chased before that return is treated as verified.

---

## 2. Two of his three "fixes" are already built

Before planning any work, the generated PDF at `develop` (commit `f096447`) was produced from
`SAMPLE_RETURN_INPUT` with Andrew's figures and the pages were read directly.

**TR 1 prints, today:** UTR `1234567890`; NINO `QQ123456C`; date of birth `07 03 1985` in its
comb; and the Issue address block carrying the name *and* all four address lines
("Sample Subbie / 1 Example Street / Newcastle / NE1 1AA"). **SES 1 prints** the name and the
full UTR comb `1 2 3 4 5 6 7 8 9 0`.

**TR 6 prints, today:** box 4 "Example Bank plc", box 5 "Sample Subbie", box 6 sort code
`00 44 55`, box 7 account number `01234567`. Box 8 is *"Building society reference number"* and
is correctly blank for a bank account. `PrepareReturnForm` already collects all four values
(optional by design), and `FilingPersonalDetails` already makes `utr`, `nino`, `dateOfBirth` and
`address` **required** — an omission is a compile error and a 400 at the route.

**Conclusion: items 2 and 3 of Aaron's list are not code gaps.** No change is planned for
either.

**Most likely cause of the false alarm**, recorded so it is not re-investigated: the review
appears to have been run over *extracted text*. Two mechanisms defeat that, both already known
in this repo:

1. The SA100 values live in AcroForm fields that are filled then `flatten()`ed, so their value
   becomes a Form **XObject** appearance stream. `extractText()` does not recurse into it. This
   exact trap is already recorded in CLAUDE.md's corrections list.
2. Every comb field is drawn per-cell, one `drawText` per character, so a UTR or a date of birth
   extracts as scattered single glyphs rather than a readable string.

The reply also still carries an unfilled drafting placeholder, which is consistent with a
machine-assisted read of the file.

**What genuinely is missing**, confirmed on the rendered page: SES 1 box 2 blank, SES 1 box 7
blank, and on TR 2 only question 2 ticked — Q1 and Q3–Q9 all blank.

---

## 3. Decisions taken

Four decisions were put to Gabriel with recommendations; all four were decided against the
recommendation. They are recorded here with the reasoning that was raised, so the trade-off is
visible to whoever reads this next — not to reopen them.

| # | Decision | Chosen | Concern raised |
|---|---|---|---|
| 1 | TR2 unanswered questions | Blanket "No" on Q1 and Q3–Q9, literally as Aaron instructed | Asserts eight answers the subbie never gave. False for any subbie with a PAYE job alongside CIS work, who also needs SA102 pages we do not produce. Same shape as the 5Q/6Q trap in CLAUDE.md. |
| 2 | SA110 | Build the page | Not required for a paper return filed by 31 Oct; a page we compute can disagree with HMRC's own calculation and create a query. New template, new measured layout. |
| 3 | `EXPENSE_TAXONOMY_SIGNED_OFF` | Flip to `true` | Use-of-home band figures are gov.uk-sourced, not Aaron-confirmed; the capital route is unbuilt. |
| 4 | Use-of-home bands | Put the gov.uk figures straight into config | Places a regulated figure in code ahead of Aaron's explicit confirmation of the numbers. |

**Mitigations carried into the design** (these do not alter the decisions):

- The TR2 ticks carry Aaron's instruction verbatim as their provenance comment — it is his lane
  and his sign-off, and the code must say so rather than appear to be our own choice.
- The cover sheet gains an explicit line telling the subbie we answered "No" to every TR2
  question except Self-employment, so a pre-filled answer is something they are told to check.
- Aaron is still asked to confirm the use-of-home figures, and the config records them as
  gov.uk-sourced with his *method* confirmed and his *figures* pending.

---

## 4. Workstream A — expense taxonomy

Files: `config/expense-categories.ts`, `config/expense-categories.test.ts`,
`lib/expense-categorise/categorise.ts` + tests, `test/expense-categorise-wiring-gate.test.ts`,
`CLAUDE.md`, `.claude/rules/document-intake.md`.

### 4.1 The deny list cannot be seven substrings

`NEVER_ALLOWABLE` entries are lowercase **substrings** matched case-insensitively against the
normalised merchant key and each line's description. That mechanism only fits some of Aaron's
seven confirmed items, and pretending otherwise would produce a backstop that looks complete and
is not.

- `"fine"` as a substring matches "Fine Foods" and "Finelines". Short generic words must not be
  used; entries have to be specific multi-word strings.
- "Ordinary clothing that isn't protective", "food and drink that isn't genuinely work-related"
  and "anything capital" are **not narrative strings at all**. They are judgements about what a
  transaction *was for*, which no substring can decide.

So the seven items split three ways.

**(a) Into `NEVER_ALLOWABLE`** — the machine-checkable subset only. `matchNeverAllowable` does
`text.includes(entry)` against the normalised merchant key and every line description, so each
entry is chosen for **precision over coverage**:

```
fines and penalties      "parking fine", "penalty charge notice", "fixed penalty",
                         "late filing penalty", "speeding fine", "congestion charge penalty"
own drawings or wages    "owner drawings", "proprietor drawings"
personal tax and NI      "hmrc self assessment", "payment on account",
                         "national insurance", "class 2 nic", "class 4 nic"
```

Three deliberate choices in that list:

- `"congestion charge penalty"`, not `"congestion charge"` — the charge itself is allowable
  travel. Denying the base charge would under-claim on a legitimate expense.
- `"owner drawings"` / `"proprietor drawings"`, not `"drawings"` — a construction subbie
  plausibly pays "Technical Drawings Ltd", and a bare `"drawings"` entry would deny a genuine
  supplier invoice. Coverage is weaker as a result; that is the correct trade.
- No `"fine"`, no `"pcn"`. Both match ordinary merchant names ("Fine Foods") and would fire
  constantly.

The direction of error matters: a false positive here **under-claims**, which is the safe
direction but is still a wrong return, so precision is the governing criterion. The list is
additive — new entries need only the same precision test.

One of Aaron's seven items is not reachable by any mechanism here, and must not be pretended
otherwise. **Client entertaining** cannot be told from allowable subsistence by narrative — a
restaurant line is either, depending on who was at the table — so it stays a confirmation
question, and `travel_and_subsistence` already forces one. It is called out here because it is
the one item on Aaron's list with no mechanism behind it at all, which the code comment must say
plainly rather than imply the deny list covers it.

**(b) As category rules** — ordinary clothing and non-business food stay inside
`protective_clothing` and `travel_and_subsistence`. Both categories already force customer
confirmation of anything read off a statement, which is the control Aaron himself named
("if ai pulls it from bank statements we should be getting them to confirm anyway"). Their
`rule` text records his wording; no new mechanism.

**(c) As a route, not a denial** — capital items. This is the direct consequence of his caveat:

> however for assets we need to remember to claim capital allowances

Denying capital spend outright would silently discard a legitimate AIA/WDA claim — the exact
mirror image of over-claiming, and just as invisible.

Capital items therefore get a **fourth variant on `ProposalOutcome`** in
`lib/expense-categorise/types.ts`, alongside `proposed`, `unplaceable` and `never_allowable`:

```ts
| { kind: "capital_item"; reason: string }
```

Adding a variant to that discriminated union is the point — every consumer that switches on
`kind` becomes a compile error until it decides what to do with a capital item, which is how this
repo already forces `Reconciled<T>` and `Proposal`/`Confirmed` decisions. It must **not** reuse
`unplaceable`: that means "the classifier could not tell", whereas this means "we know what it is
and it belongs in a different relief". Collapsing the two would lose exactly the information the
AIA/WDA route needs.

**It is declared but deliberately unconstructible in this library**, exactly as `Confirmed`
already is in the same file. That is not an omission. The classifier is **amount-blind by
design** — `renderGroupsForPrompt` sends the merchant key, one example narrative and a
transaction count, and never an amount — and capital-versus-revenue turns largely on amount (a
£30 drill is revenue, a £3,000 mini-digger is not). Any threshold would be a new regulated figure
Aaron has not given, so inventing one here would be exactly the thing this repo's sign-off gates
exist to prevent.

The constructor is therefore owned by the AIA/WDA engine work — the open Things task *"Build
Aaron's AIA/WDA asset-treatment rule into the engine"*, which carries its own traps (no AIA on
cars, and the £12,570 floor cap). Declaring the variant still earns its place: it records Aaron's
caveat in the type system, and every consumer that switches on `kind` is a compile error until it
decides what a capital item means. This library continues to emit `Proposal` values only and
never constructs `Confirmed`.

### 4.2 Use of home

Aaron confirmed the **method** — HMRC's hours-banded simplified expenses — and supplied no
figures. Sourced from
[gov.uk simplified expenses: working from home](https://www.gov.uk/simpler-income-tax-simplified-expenses/working-from-home)
(retrieved 2026-08-06):

| Hours of business use per month | Flat rate per month |
| --- | --- |
| 25 to 50 | £10 |
| 51 to 100 | £18 |
| 101 and more | £26 |

Two conditions that come with the table and must be encoded, not just noted:

1. **Minimum 25 hours a month.** "You can only use simplified expenses if you work for 25 hours
   or more a month from home." Below that there is no flat-rate claim at all — so the bands are
   not a continuous function and a naive lookup that returns £10 for 10 hours would over-claim.
2. **The flat rate excludes telephone and internet.** Those are claimed separately on their
   business-use proportion. We have a distinct `phone_and_internet` category, so the two do not
   collide — but suppressing phone/internet when the use-of-home flat rate is in play would be
   an easy, invisible under-claim. A test asserts they remain independently claimable.

`weCalculate` on `use_of_home` flips `false` → `true`, with a comment drawing the line Aaron
actually drew. He refused to *apportion household bills* ("We don't want to get involved in
calculating this"); applying HMRC's published table to an hours figure the customer declares is a
different act. We still never apportion bills. A new `needsCustomerHours` flag records that the
hours themselves must be asked for — no bank line reveals them, so this is a live-questions
input, not something derivable from a statement.

The existing test *"marks use of home as one we never calculate"* is rewritten rather than
deleted, so the change of meaning is explicit in the test name and comment.

### 4.3 The sign-off flag

`EXPENSE_TAXONOMY_SIGNED_OFF` flips `false` → `true`.

Verified safe in CI: `test/expense-categorise-wiring-gate.test.ts` computes its offender list to
`[]` when the flag is true, so flipping makes that gate stand down without requiring the library
to be wired — which remains blocked on unrelated work. `config/expense-categories.test.ts` needs
two changes: the assertion that the gate "is closed" inverts, and the load-bearing assertion
that it "cannot be open while the never-allowable list is empty" stays exactly as written — it
keeps working in the new state and must not be touched.

Documentation that becomes false the moment this lands, and must change in the same PR:

- `CLAUDE.md` — "The never-allowable deny list is **empty pending Aaron**, so there is currently
  no backstop against a fine or client entertaining", and the `EXPENSE_TAXONOMY_SIGNED_OFF`
  (default **false**) claim.
- `.claude/rules/document-intake.md` — the ⛔ block asserting the list is empty.
- The header comment in `config/expense-categories.ts` describing the two-step go-live.

---

## 5. Workstream B — SA103S boxes 7 and 2

Files: `config/hmrc-pdf-layout.ts`, `config/hmrc-boxes.ts`, `lib/filing/sa103s-return.ts`,
`lib/filing/sa103s-pdf.ts`, `app/api/prepared-return/route.ts`,
`components/file-help/PrepareReturnForm.tsx`, `lib/filing/sample-return.ts`, tests.

### 5.1 Box 7 — date the books are made up to

**Derived, never asked**, per Aaron. A pure function takes the trading period and the tax-year
end and returns the date:

- 6Q "No" (the common whole-year case) → the tax year end, **read from `SA103S_TAX_YEAR_END`**,
  not written as a literal. The form year and this date must not be able to drift apart.
- 6Q "Yes" → the box 6 final date of trading. This is Aaron's wrinkle, and it is the whole
  reason the value is a function rather than a constant. Printing 5 April for a business that
  ceased in November is a wrong date on a signed return, and it renders perfectly.

Drawn into a new measured comb on SES 1.

### 5.2 Box 2 — postcode of the business address

A new question, per Aaron. Prefilled from the correspondence postcode and editable, because for
most subbies the two are the same and prefilling avoids friction — but it is a real field they
confirm, not a silent copy. Required, since the form prints the box and HMRC expects it.

Threaded the full width: `FilingPersonalDetails` → route validation → `PreparedSa100` →
`drawTextField`/comb on SES 1 → `SAMPLE_RETURN_INPUT`.

### 5.3 Resolve both `TODO(aaron)` blocks

Exactly two remain in the codebase and Aaron's reply answers both:

- `config/hmrc-boxes.ts` (box 7, and the office-address cross-reference) — replaced with his
  answer and its date as provenance.
- `config/hmrc-pdf-layout.ts` (`HMRC_OFFICE_ADDRESS`, "CONFIRM OR REMOVE") — **no code change**;
  the comment is rewritten to record that he confirmed the wording on 5 Aug 2026 and why his own
  copy was blank (pre-printed on HMRC-issued forms).

---

## 6. Workstream C — TR2 "No" ticks

Files: `config/hmrc-pdf-layout.ts`, `lib/filing/sa103s-pdf.ts`, `lib/filing/sa103s-return.ts`
(`POST_CHECKLIST`), tests.

Eight new single-cell ticks: Q1, Q3, Q4, Q5, Q6, Q7, Q8, Q9 — all "No".

**Coordinates are measured, never estimated.** The existing layout comment records that TR2's
answer cells sit on a shared grid — `Yes / No / Number` at x 89.4 / 140.4 / 210.7 — with only
the row's y differing, and question 2's measured cell bottom at 461.9. The right-hand column
(Q7–Q9) has its own x grid and must be measured separately rather than assumed. Each row's y
comes out of the page's own vector cell rectangles, and
`lib/filing/sa103s-pdf.test.ts` re-derives every one of them from the committed template at CI
time, which is what makes a coordinate typo fail the build instead of printing an X into a
neighbouring question.

**Drift-proofing caveat, already recorded in CLAUDE.md and directly relevant here:** match cells
at the *expected* bottom edge derived from the config, never "the nearest matching row". A
single-cell tick's x is shared by every question on this page, so a nearest-match check would
snap to a neighbouring row and pass regardless of what the coordinate says. This is the one page
in the whole form where that mistake is most available.

**Provenance.** The constants carry Aaron's instruction verbatim, attributed and dated, together
with the fact that it is a blanket answer rather than a per-subbie one. A future reader must be
able to see that this is his call, not ours.

**Cover sheet.** `POST_CHECKLIST` gains a line to the effect that we have answered "No" to every
TR2 question except Self-employment and the subbie should check that is right for them. This is
the only place the subbie is told, since on-screen copy is gone once the tab closes and HMRC's
own guidance sheet is deliberately dropped from the PDF.

**Deliberately left alone.** Below Q9 the page carries a further question — *"Do you need to get
and fill in separate supplementary pages?"* Aaron said "Q1 and Q3 to 9" and did not mention it.
It is left untouched and put to him, rather than answered by inference. Answering it wrongly in
either direction is a statement about the completeness of the return.

---

## 7. Workstream D — SA110 tax calculation summary

Files: `public/hmrc/SA110-2026.pdf` + `public/hmrc/README.md`, `config/hmrc-pdf-layout.ts`,
a new SA110 box map in config, `lib/filing/load-templates.ts`, `lib/filing/sa103s-pdf.ts`,
`lib/filing/sa103s-return.ts`, `app/api/prepared-return/route.ts`, tests, `CLAUDE.md`, and the
`paper-post-pdf-status` memory.

### 7.1 Template

Committed byte-for-byte from gov.uk under the same Crown copyright / OGL v3.0 provenance as the
other two, with a new README row:

- Form: <https://assets.publishing.service.gov.uk/media/69c4fc1123fcbcd838a6f6e8/SA110-2026.pdf>
- Notes: <https://assets.publishing.service.gov.uk/media/69c4fc274a06660f0854422a/SA110-Notes-2026.pdf>

### 7.2 The figures are already provably correct

Checked against Aaron's own numbers before committing to the build. For Andrew's £31,776 profit
on 2025/26 figures:

- Class 4 NIC: `(31,776 − 12,570) × 6% = £1,152.36` — matches Aaron exactly.
- Income tax: `(31,776 − 12,570) × 20% = £3,841.20`.
- Overpayment: `7,592 − (3,841.20 + 1,152.36) = £2,598.44` — matches Aaron exactly.

Both reproduce from the existing engine helpers `incomeTaxOn` and `class4NicOn`
(`lib/engine/calculator.ts`), which return **unrounded** values; the engine's `roundPounds` is
applied only when assembling its own output object. So SA110 must read those helpers directly at
full precision — SA110 boxes carry pence, unlike the whole-pound SA103S combs. Routing SA110
through the rounded output would lose the pence that make these figures match.

**Interaction to flag, not resolve here:** the SA100/SA103S rounding rule is still an open Aaron
question (Things: *"Get Aaron's sign-off on the paper-post rounding rule"*). SA110 carrying pence
is unaffected by it, but the two must not be conflated when that question is answered.

### 7.3 Box selection is regulated content

Which SA110 boxes we populate is a tax judgement, not a coding choice, so it follows the
established discipline: derive the minimal box set for a CIS-only case from the template and the
official notes, hold it in config as the single source of truth, measure every coordinate from
the template, and put the selection to Aaron for sign-off. No box is filled on inference.

Also to verify against the notes rather than assumed: whether including SA110 requires any
corresponding signal elsewhere on the return, given TR6's own guidance says "If you want to
calculate your tax, ask us for the 'Tax calculation summary' pages".

### 7.4 Output shape changes

The combined PDF goes from **11 pages to 13** (cover sheet + TR1–TR8 + SES1–2 + TC1–2). The
page-count assertion in `lib/filing/sa103s-pdf.test.ts`, the description in `CLAUDE.md`, and the
`paper-post-pdf-status` memory note (which records 11) all state the old number and must move
together. Determinism is non-negotiable: the third document is merged the same way, and the
existing byte-equality test must still pass — no `PDF.create()` anywhere near it, per the
recorded `/CreationDate` trap.

---

## 8. Sequencing

`A` is independent — it touches `config/expense-categories.ts`, `lib/expense-categorise/` and
docs.

`B`, `C` and `D` all touch `config/hmrc-pdf-layout.ts`, `lib/filing/sa103s-pdf.ts` and
`lib/filing/sa103s-return.ts`. They **cannot** run in parallel; each must branch off `develop`
only after the previous one has merged.

```
A (taxonomy) → B (SES1 boxes 7 + 2) → C (TR2 ticks) → D (SA110)
```

`CLAUDE.md` is touched by both A and D, which the ordering also handles. Each PR is a
Conventional-Commit title (it becomes the squashed commit), and each runs the full pre-PR gate —
`npm test`, `npm run typecheck`, `npm run build` — before opening. Between PRs, `fetch --prune`
and confirm the previous branch is gone before cutting the next: PRs here are merged within
minutes and the remote branch auto-deletes, so pushing to a stale branch silently re-creates it
instead of updating the PR.

---

## 9. Back to Aaron (not code)

Six items, to be sent as one reply per thread rather than six emails:

1. **Andrew's figures are still unconfirmed** — his placeholder is unfilled. Nothing should treat
   that return as verified until he answers.
2. **The identifiers and repayment boxes are filled** — with a freshly generated PDF attached and
   a note to open it in a viewer rather than extracting text, explaining why a text read shows
   them as blank.
3. **SA110** — confirm the box set once derived.
4. **Use of home** — confirm £10 / £18 / £26 and the 25-hour monthly minimum, since the figures
   are gov.uk-sourced and his sign-off is what carries them.
5. **TR2** — confirm the blanket "No" knowing a subbie with a PAYE job would need SA102 pages we
   do not produce, and answer the tenth "separate supplementary pages" question.
6. **Capital items route to capital allowances**, per his caveat — confirm that flagging them for
   the questions step is what he means, rather than excluding them.

## 10. Things

- **Close** *"Get Aaron's sign-off on the never-allowable expense list"* — the sign-off is
  obtained; file the wiring work separately.
- **Close** *"Confirm with Aaron the boxes our generated HMRC return leaves blank"* — both
  remaining `TODO(aaron)` items are answered.
- **Re-scope** *"Confirm with Aaron which use-of-home flat rate applies to sole traders"* —
  record his hours-banded answer and the gov.uk bands; keep it open pending his confirmation of
  the figures.
- **Annotate** *"Build Aaron's AIA/WDA asset-treatment rule into the engine"* — add his 5 Aug
  capital-allowances reminder as fresh provenance and the link to the `capital_item` route.
- **File** four: the taxonomy wiring, SES 1 boxes 7 + 2, the TR2 ticks, and the SA110 build.
