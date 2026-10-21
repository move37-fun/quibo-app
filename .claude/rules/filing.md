---
paths:
  - "lib/filing/**"
  - "app/api/prepared-return/**"
  - "public/hmrc/**"
---

# HMRC filing figures and retained SA100/SA103S generation

## Post-payment additional pages question

Both case journeys ask the shared `AdditionalPagesQuestion` after successful payment.
Neither answer is preselected before the first saved response. `ReturnCloseBody`
restores the saved answer and opens the guide only after an acknowledged No,
with no pending write or load, and never requests PDF bytes after charging. Yes hides the guide and filing
actions and shows the warning and contact form inline, with private supporting PDFs.
These files belong to support enquiries, not the statement-processing pipeline.
Apply `20261020180000_contact_support_documents.sql` before accepting support attachments.
Staff open them from Contact enquiries through the existing audited file access route.
The inline form, support dialog and contact page all reuse `ContactForm` and its
optional PDF uploader. General enquiries need no payment or case proof; their
private files use an `enquiries/` prefix. Link a case only after verifying supplied
`CaseOwnership`, including session MFA. Never infer ownership from an email or
form-supplied lead id. The scope question uses standard circular radios.

Apply `20261021120000_return_scope_answers.sql` before deploying the scope writer.
Every accepted change appends to `return_scope_answers`, independently of the paid
revision/calculation stores. The server verifies case or receipt access and binds
the evidence to the purchased authorization and tax year. Never write these events
to `question_submissions`: its revision guards and source counters affect figures.
Each event has a retry-stable UUID, server timestamp and ordering sequence. Replies
return the current scoped head, not just the replayed event. The UI serializes
changes, locks the guide during pending/failed saves, and keeps an unacknowledged
answer/UUID/version in session storage under a hashed proof key. No bearer token is
stored there; the temporary entry is removed after acknowledgement. Keep older
wording in `RETURN_SCOPE_QUESTION_VERSIONS` when introducing a new question version.
Admin lead Answers shows the newest 100 history records, including reversals.

## Saved calculation breakdown (October 2026)

Apply `20261008130000_return_calculation_breakdown.sql` before deploying the breakdown writer. New authorizations save a version-1 `calculation_breakdown` containing the exact Form-page explanation. Preflight and authorization fingerprint the same detail before charging; paid downloads and paid-page explanations use the saved rows, never later document inputs.

Historical SQL-null records keep their existing digest and artifact binding. Recovery prints their saved totals and explicitly says item-level working was not saved; never backfill append-only evidence from live documents. Malformed present detail refuses recovery. On the previous schema, only the specific missing-column error permits a historical read fallback; new purchases cannot save until the migration is applied.

The records appendix uses measured wrapping, continuation headers and page numbers after the official forms. It includes work-use adjustments, excluded amounts, category totals, rounding and tax working. Source details explain category totals and must never be added again.

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

The paper-post flow prints a real HMRC return that a subbie signs and posts, so a
wrong figure here is not a rendering bug — it is a wrong tax return that looks
perfectly filled in. Everything in [lib/filing/](../../lib/filing/) is pure and
deterministic: same input, same bytes, no `Date.now()`. The traps below are the ways
that has already been broken, each of which rendered correctly and passed its tests.

Two are mechanically enforced — [lib/filing/sa103s-pdf.test.ts](../../lib/filing/sa103s-pdf.test.ts)
re-derives every printed `£` from the template and asserts it falls outside every
configured pound cell, and the short-form turnover ceiling is a 400 in
[app/api/prepared-return/route.ts](../../app/api/prepared-return/route.ts).

## Online filing handoff (20 October 2026)

The customer deliverable is the paid **illustrated online filing guide**, with saved figures beside the matching HMRC steps. The separate filing table was removed. `ReturnCloseBody` mounts `PaidFilingGuide`, which requests `format=boxes` only after successful payment. The figures use the immutable purchased authorisation or selected published revision. Never fall back to later live answers. Derived profits are comparison-only; only input amounts have copy controls.

Receipt URLs at `/api/paid-return/[token]` redirect to `/upload/receipt/[token]`, which rechecks the read-only paid receipt capability for the exact original purchase. Keep this route under `/upload` so analytics remains suppressed. It must retain no-referrer/noindex metadata and dynamic private delivery. A receipt is never authority to edit or charge. Draft revisions do not produce guides.

`config/online-filing-steps.ts` describes the supported 2025/26 simplified cash-basis route. The 17 screenshots in `public/hmrc/online-filing/` come from HMRC's July 2026 teaching videos, with source timestamps and SHA-256 hashes in `docs/evidence/hmrc-online-filing-screenshots.json`. They are genuine 2025/26 examples, not live account screenshots. Keep the example disclaimer and source attribution visible; customer amounts come from the saved handover, never the images. Archived years and filed amendments must not receive first-time 2025/26 submission instructions.

PDF generation, private preflight/artifact binding and historical PDF API formats are retained infrastructure. The legacy `onlineFilingPdf` delivery wrapper still updates obsolete cover instructions when a historical PDF API is requested. Do not delete this code or rewrite stored purchase evidence merely because the customer UI no longer requests PDF bytes.

Customer copy must describe the guide, including payment controls, recovery, calculation explanations, terms and receipts. Historical explanation strings are translated for display without rewriting the stored evidence. New receipts require `META_WHATSAPP_PAYMENT_GUIDE_TEMPLATE` or `WHATSAPP_PAYMENT_GUIDE_TEMPLATE_SID`; old table and PDF template configuration must not send. The submission script prepares `payment_confirmation_guide_v3`. Its approval and environment configuration are release prerequisites.

HMRC still lists paper filing generally: 2025/26 standard paper deadline 31 October 2026 and online deadline 31 January 2027. That does not establish acceptance of Quibo's retained generated PDF. The customer guide uses HMRC's online entry service.

## Traps

- **Reading live case readiness after a return has been authorized** — later uploads or removed documents can block a paid download or change its displayed refund. Both Form doors must use the immutable authorization for recovery, refund and calculation rows.

- **Returning a clean case-owned PDF before successful payment** — removing the preview UI does not close direct API requests. Keep every document format behind verified ownership, successful payment and the artifact digest; preflight returns only artifact identifiers. The customer Form requires all four declarations before payment, but collects no identity or tax questions. New packs leave those fields blank for completion after download.

- **Showing an expense as £0.00 beside only its original statement amount** — that shows arithmetic without the decision, so a customer cannot tell whether they marked it personal, selected no work payments, supplied 100% private use, or hit a specific exclusion. Use the confirmed claim basis or `AppliedAnswers.excluded.reason` for the explanation; never infer a personal or ineligible classification from a zero amount alone. Group the displayed claims by their effective category, sum in pence, and distinguish the exact total from box 20's whole-pound rounding.

- **Fetching public PDF templates through the Cloudflare `ASSETS` binding in `next dev`** — the binding can return 500 even when Next serves the same `/hmrc/*.pdf` files with 200, so the Form step says it cannot produce a preview. On loopback in development, fetch the templates from Next's public-file route; keep the `ASSETS` path for deployed requests. Verify with a real preview POST, since route tests with mocked template bytes cannot detect this adapter failure.

- **Letting the paper-post flow generate a return for whatever tax year reached it** — `TAX_YEAR_OPTIONS` lists four years (a subbie can claim four years back), but `public/hmrc/` holds **one** form year and `SA103S_BOX_MAP` is signed off for that year only. ⚠️ **The calculator no longer offers the choice** — that selector was removed on 2026-09-02, so the list is now only a validator for an API body or a restored session, and a back-year reaches the route only by API. That narrows the *route in*; it does not soften the guard, because the four-year window is still what the product pitches. The old route checked `taxYear` was merely *non-empty*, so a 2022/23 claim printed onto the **2025-26 SA100/SA103S** — a wrong-year return that looks perfectly filled in, posted to HMRC by someone who believes it's right. Nothing catches this: the figures are valid, the PDF renders, the tests were green. There's also a notation trap — the config and the lead carry `"2025/26"` while `SA_PDF_TEMPLATE_VERSION` is `"2025-26"`, so a naive `===` rejects the *supported* year. Normalise the separator, then reject anything that isn't the template year (the route now 400s, and `PrepareReturnForm` explains it before the subbie fills anything in).

- **Building any part of the generated PDF with `PDF.create()`** — a fresh LibPDF document is stamped with a wall-clock `/CreationDate`, `/ModDate` **and a random `/ID`**, and `PDF.merge` carries the first source's metadata through. So adding a cover sheet that way makes the output non-deterministic (the byte-equality test fails, intermittently and confusingly) *and* smuggles a clock into `lib/filing/`, whose whole contract is "no `Date.now()`, same input same output". Add pages to a **loaded template** instead (`doc.addPage({ insertAt: 0 })`) — it inherits the template's fixed metadata.

- **Counting the leftmost cell of an HMRC money comb as a whole-pound digit cell** — the row's first 13.7pt cell holds the **pre-printed `£`**, inset ~3.7pt from its left edge, i.e. exactly where `HMRC_CELL_DIGIT_DX` puts *our* digits. Nothing looks wrong for a realistic figure, because right-alignment fills from the right: a 5-digit turnover in a 6-cell list leaves the `£` cell empty and the output is byte-identical either way. It only bites at the top of the range, where the extra cell lets `placeCombChars` accept one digit too many and print it **on top of the `£`** instead of throwing — so the failure mode is a silently defaced figure on a posted return, not an error. HMRC's own sizing is the tell: box 9 (turnover) has **one fewer** pound cell than boxes 20/21/25/28/31/38 (5 vs 6, so £99,999 max), matching the form's printed "turnover was below £90,000". List only the pound cells in `cellXs`, and note the corollary — box 9's 5 cells mean the short form genuinely cannot hold ≥£100k, which is why [app/api/prepared-return/route.ts](app/api/prepared-return/route.ts) now 400s at `SA103S_SHORT_FORM_TURNOVER_LIMIT` (a ≥£90k subbie needs SA103F, and we were handing them a convincingly-filled *wrong form*). A test in [lib/filing/sa103s-pdf.test.ts](lib/filing/sa103s-pdf.test.ts) re-derives every printed `£` from the template and asserts it falls outside every configured pound cell.

- **Assuming SA103S box 28/31 still collapse to "= box 21"** — they no longer do, and this entry used to warn that they would stop being true "later"; later has arrived. The form's real sums are `box 28 = box 21 + box 26 + box 27 − (boxes 22 to 25.2)` and `box 31 = box 28 + box 30 − box 29`. Of those terms, **TWO** are now genuinely populated — box 25 and box 24.1. Aaron's cash-basis ruling (7 Aug 2026) put a car's capital allowance in box 25, so `SA103S_CASH_BASIS_EMPTY_BOXES` — the constant that forces boxes empty on this route — dropped box 25 while keeping the rest of the block on it (boxes 8, 23, 24, 25.1, 25.2, 26). On 18 Aug 2026 he added box **24.1**, the 100% zero-emission car allowance: "box 24.1 for the 100% zero-emission car allowance; box 25 for the normal writing-down allowances on cars." Box 24.1 was never ON that list — it was an unconsidered blank rather than a deliberate one — but the list's own prose quoted him as saying "boxes 23 to 25.2 … stay empty", which textually included it, so read the list and not the prose. The remaining terms in the two formulas — boxes 22, 27, 29 and 30 — are empty for a related but distinct reason: `SA103S_BOX_MAP` simply never lists them, so nothing writes them, on this simplified route; they were never named on `SA103S_CASH_BASIS_EMPTY_BOXES` the way the six cash-basis boxes are. `computeSa103sBoxes` ([config/hmrc-boxes.ts](../../config/hmrc-boxes.ts)) implements the real formula rather than the old shortcut, and it now subtracts **both** allowance boxes: `box28 = box21 − (box24_1 ?? 0) − (box25 ?? 0)`. Subtracting only box 25 was the live bug this trap predicted in advance — "boxes 22 to 25.2" INCLUDES 24.1, so omitting it over-states profit by the whole zero-emission allowance while still reconciling against box 21. Each allowance box is `null` (not `0`) when there is no car or its allowance is withheld. Boxes 28 and 31 keep the form's "complete **if positive**" rule: `null` when box 21 isn't a profit, so `prepareSa103sReturn` drops the cells entirely and the filler's "absent ⇒ skip" branch leaves them untouched — writing a `0` there would be a positive assertion the subbie never made. **The trap survives, narrowed to the eight boxes still empty**: populate box 22, 23, 24, 25.1, 25.2, 26, 27 or 29 — not box 24.1 or box 25, which are now handled, and not box 30, on which see the next entry — and it reproduces exactly the same failure: a wrong figure that still reconciles against box 21, with nothing on the page or in the tests to reveal it.

- **Reading "other business income" as one box** — SA103S has **two**, with near-identical labels and different arithmetic, and picking the wrong one produces a return whose tax is *correct* while its composition is wrong. **Box 10** ("Any other business income not included in box 9") sits in the income section and is a term in box 21: the form prints `box 21 = box 9 + box 10 − box 20`. **Box 30** ("Any other business income not included in box 9 **or box 10**") sits in the taxable-profits section and is added *after* box 28. Aaron ruled on 18 Aug 2026 that disposal proceeds of previously-expensed kit go to "other business income rather than turnover" — naming the concept, not the number — and **confirmed the number itself on 21 Aug 2026**: "Box 10 is correct if on a cash basis." Everyone here is on the cash basis, so box 30 is ruled out and this is settled rather than shipped-pending. His confirmation added the **car carve-out**: cars are dealt with through the capital allowances, so their proceeds must NOT reach box 10 at all — see `disposalPlacement`, and note a **van is ordinary kit** under the cash basis, not part of the exception. Two further hazards here: filling box 10 while leaving `box21 = box9 − box20` understates profit by exactly the proceeds and every figure below follows it consistently; and **box 10.1** (trading income allowance, the row directly beneath box 10, with four pound cells rather than five) puts box 28 on the form's *alternative* formula when completed, so a figure landing there rewrites the sum rather than merely sitting in the wrong cell. We never populate 10.1, and the branch is named in `computeSa103sBoxes` so its absence is a decision rather than an oversight. Note the error that produced this entry: both the code comment and the email that asked Aaron said "box 15/16" — those are **expense** boxes on the short form. Read the numbers off `public/hmrc/SA103S-2026.pdf`, never from memory.

- **Answering SA103S 5Q/6Q with a default instead of asking** — the form prints "you must put 'X' in one box" against each, so leaving them blank is an incomplete return *and* pre-selecting "No" states on a signed return that the business traded the whole year. Most subbies do, which is exactly what makes the default tempting and wrong: for anyone who started or ceased mid-year it is a false declaration that renders correctly and passes every test. `FilingTradingPeriod` is therefore a **required** field (an omission is a compile error), the route rejects anything that isn't a strict boolean, and the UI ships with nothing pre-selected.

- **Relaxing the tax-year check for the ONLINE handover because it needs no PDF template** — `?format=boxes` returns box numbers and figures, not a filled form, so the guard's stated reason ("`public/hmrc/` holds one form year") reads as though it cannot apply. It still does, for a different reason: `SA103S_BOX_MAP` is signed off for that year only and [config/tax-rates.ts](../../config/tax-rates.ts) holds one year's bands, while `TAX_YEAR_OPTIONS` still lists four. A 2022/23 handover would be right-looking numbers off the wrong table, typed by the subbie into a real return, with nothing on screen to reveal it — and unlike the paper route there is no wrong-year form to notice. The branch therefore sits AFTER every existing check in [app/api/prepared-return/route.ts](../../app/api/prepared-return/route.ts), and `describe.each(["pdf", "boxes"])` in its test asserts both formats refuse identically. Rich's own scope note is the general rule: the constraint is the taxpayer's circumstances, not the medium.

- **Asserting a filled SA100 AcroForm value by reading the page back with `extractText()`** — once `form.flatten()` runs, a field's value lives in a Form **XObject** appearance stream that `extractText()` does not recurse into, so it can't even see the UTR. The assertion doesn't fail loudly; it just never finds the text, which reads as "the fill is broken" when the fill is fine (the literal *is* in the saved bytes). Assert the composed value via a pure exported helper (`issueAddressValue`) instead. Related: when drift-proofing comb coordinates, match cells at the **expected** bottom edge derived from the config, never "the nearest matching row" — a single-cell tick's x is shared by every question on the page, so nearest-match silently snaps to a neighbouring row and the check passes no matter what the coordinate says.


## Paper-post filing summary (from CLAUDE.md)

> Moved out of [CLAUDE.md](../../CLAUDE.md) on 7 Sep 2026 to get it under the ~40,000-char size at
> which a single loaded memory file warns. CLAUDE.md keeps the current state and the warnings; the
> detail lives here and loads with the code it describes.

`components/upload/ReturnCloseBody.tsx` offers the calculated refund, £99 fee, three-month fee-refund policy and paid download. It collects no tax or identity questions. `POST /api/prepared-return` prepares the financial figures on the **official** forms: `?format=pdf` gives **11 pages** (cover sheet + SA100 TR1–TR8 + SA103S SES1–2), which the subbie checks, **signs and posts themselves**. Software-not-agent — Quibo prepares the figures, the subbie files. Case-owned Form flows stage a private 30-day PDF before charging and serve it after a successful payment. Personal details, trading answers and signatures remain blank for the customer to complete. The anonymous printed-form route remains stateless and fully validated.

⚠️ **TWO ROUTES, ONE FORM BODY.** `/dashboard/return?case=…` and `/upload/[token]/return` both mount `ReturnCloseBody` with a verified `CaseOwnership` proof. `PreparedReturnFlow` remains in the tree but has no route mounter. The signed-in branch requires the customer session and MFA; the private-link branch requires `TOKEN_JOURNEY_STEPPED` and an unexpired token. Both preflight and store the same exact PDF before authorisation and payment, and both serve it only after payment entitlement is ready. Legacy `authorizedCase` / `authorisedCase` body keys remain accepted for an already-loaded dashboard tab.


**Box 10 is carried through the authorised snapshot.** Disposal proceeds belong in `return_authorizations.box10`, the private preflight and the prepared SA103S. Keep both ownership paths and the PDF appendix reading the same stored figure.


`PAPER_POST_FLOW_ENABLED` ([config/paper-post.ts](config/paper-post.ts)) is env-driven and **default-closed** (unset ⇒ `/dashboard/return` 404s and the route itself 404s) — but it is **`true` on BOTH staging and production** following Aaron's sign-off on **24 Jul 2026**. Treat this as **live, not pending**. The customer close mounts `DeclarationGate` and records the customer's four confirmations before payment; this does not sign or submit the physical return, which the customer completes and signs after download. The SA103S coordinate overlay ships to customers too (`SA103S_PDF_LAYOUT_SIGNED_OFF`, `true` since 3 Aug 2026); the optional SA110 tax-calculation pages do **not** (`SA110_BOXES_SIGNED_OFF` is `false`, so the output stays 11 pages — 13 if that gate ever opens).

It **REFUSES rather than mis-files.** Each of these is a 400, never a best-effort return: a tax year that isn't the single form year committed to `public/hmrc/` (while `TAX_YEAR_OPTIONS` still lists four, though no selector offers them since 2026-09-02), turnover at or above `SA103S_SHORT_FORM_TURNOVER_LIMIT` (£90k — that subbie needs SA103F, and box 9 physically holds five digits), and an unsupported region via `isSupportedTaxRegion`. A wrong figure here is not a rendering bug; it is a wrong tax return that looks perfectly filled in.

> Full detail, and the traps that have each already produced a convincing wrong return → [.claude/rules/filing.md](.claude/rules/filing.md).

## Local review of the paid Form

- **Treating the incoming local URL as the template loader's request origin** — Next dev rewrites it to its wildcard bind address (`0.0.0.0`), so a loopback-only loader falls through to Wrangler's failing ASSETS proxy and blocks payment. **Do instead:** resolve that bind address to `127.0.0.1` in development only; production and nonlocal hosts must keep using ASSETS. Verify the actual browser payment and PDF download before claiming the paid flow works.

Run `npm run dev -- --port 3043` in the calculator-flow worktree, then open `/dev/return-preview`. The development-only fixture uses fabricated figures, intercepts authorization, blocks real billing requests and downloads a generated example pack. Production responds 404 for the fixture and its PDF route. The retired customer preview endpoint responds 410.

## Return-type support (7 October 2026)

TR2 answers no longer reject preparation. The supplied pack contains SA100 and SA103S; customers obtain, complete and include any additional schedules before filing. All asked questions still require truthful answers. Refusal tracking and its admin view are retired; independent tax-year, region, turnover and input-validation gates remain.

- **Using the current creation-year gate for a purchased archive download** — advancing the template year would reject a still-owned stored PDF before reading it. **Do instead:** resolve published ownership in archive mode and retain its signed-off assets; new calculations still use the current-year gate. Keep retained layouts and financial maps when adding another year.

## Branded rendering profiles

Case-owned initial and revision PDFs now use `renderPreparedPack`, with `GOTENBERG_PDF_PAGES_ENABLED` default false. The flag selects **new preparations only**. `prepared_return_rendering_profiles` records immutable recipe identity independently of 30-day artifacts; the atomic stage RPC inserts both rows. Recovery resolves the original purchase/revision profile and only accepts replacements with its lead, digest, original id and profile. A ready original remains downloadable during registry/renderer outages. Genuine historical absence stays legacy; a failed registry read never does. Anonymous printed forms retain the legacy API. Deployment/rollback and measured evidence: [PDF rendering runbook](../../docs/gotenberg-pdf-rendering.md).

- **Assuming enabled background printing recreates the prototype’s fills** — the renderer prints only backgrounds declared in the production template. **Do instead:** preserve notice/formula/table-heading fills and verify actual rendered pixels alongside text and pagination.
