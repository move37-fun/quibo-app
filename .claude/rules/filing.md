---
paths:
  - "lib/filing/**"
  - "app/api/prepared-return/**"
  - "public/hmrc/**"
---

# HMRC paper-post returns — filling SA100/SA103S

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

## Traps

- **Letting the paper-post flow generate a return for whatever tax year the calculator's selector produced** — `TAX_YEAR_OPTIONS` in [components/Calculator.tsx](components/Calculator.tsx) offers four years (a subbie can claim four years back), but `public/hmrc/` holds **one** form year and `SA103S_BOX_MAP` is signed off for that year only. The old route checked `taxYear` was merely *non-empty*, so a 2022/23 claim printed onto the **2025-26 SA100/SA103S** — a wrong-year return that looks perfectly filled in, posted to HMRC by someone who believes it's right. Nothing catches this: the figures are valid, the PDF renders, the tests were green. There's also a notation trap — the UI produces `"2025/26"` while `SA_PDF_TEMPLATE_VERSION` is `"2025-26"`, so a naive `===` rejects the *supported* year. Normalise the separator, then reject anything that isn't the template year (the route now 400s, and `PrepareReturnForm` explains it before the subbie fills anything in).

- **Building any part of the generated PDF with `PDF.create()`** — a fresh LibPDF document is stamped with a wall-clock `/CreationDate`, `/ModDate` **and a random `/ID`**, and `PDF.merge` carries the first source's metadata through. So adding a cover sheet that way makes the output non-deterministic (the byte-equality test fails, intermittently and confusingly) *and* smuggles a clock into `lib/filing/`, whose whole contract is "no `Date.now()`, same input same output". Add pages to a **loaded template** instead (`doc.addPage({ insertAt: 0 })`) — it inherits the template's fixed metadata.

- **Counting the leftmost cell of an HMRC money comb as a whole-pound digit cell** — the row's first 13.7pt cell holds the **pre-printed `£`**, inset ~3.7pt from its left edge, i.e. exactly where `HMRC_CELL_DIGIT_DX` puts *our* digits. Nothing looks wrong for a realistic figure, because right-alignment fills from the right: a 5-digit turnover in a 6-cell list leaves the `£` cell empty and the output is byte-identical either way. It only bites at the top of the range, where the extra cell lets `placeCombChars` accept one digit too many and print it **on top of the `£`** instead of throwing — so the failure mode is a silently defaced figure on a posted return, not an error. HMRC's own sizing is the tell: box 9 (turnover) has **one fewer** pound cell than boxes 20/21/25/28/31/38 (5 vs 6, so £99,999 max), matching the form's printed "turnover was below £90,000". List only the pound cells in `cellXs`, and note the corollary — box 9's 5 cells mean the short form genuinely cannot hold ≥£100k, which is why [app/api/prepared-return/route.ts](app/api/prepared-return/route.ts) now 400s at `SA103S_SHORT_FORM_TURNOVER_LIMIT` (a ≥£90k subbie needs SA103F, and we were handing them a convincingly-filled *wrong form*). A test in [lib/filing/sa103s-pdf.test.ts](lib/filing/sa103s-pdf.test.ts) re-derives every printed `£` from the template and asserts it falls outside every configured pound cell.

- **Deriving SA103S box 28/31 as "= box 21" without recording *why*** — Aaron's instruction ("just totals, can be done via a formula") is only true because this simplified <£90k route leaves boxes 22–27, 29 and 30 **empty**; the form's actual sums are `box 28 = box 21 + 26 + 27 − (22…25.2)` and `box 31 = box 28 + 30 − 29`. Populate any of those boxes later — a capital allowance, a loss brought forward, other business income — and the constant becomes a **wrong figure that still reconciles against box 21**, so nothing on the page or in the tests looks off. Both are also "complete **if positive**" on the form, so `computeSa103sBoxes` returns `null` (not `0`) when box 21 isn't a profit, `prepareSa103sReturn` drops those boxes entirely, and the filler's existing "absent ⇒ skip" branch leaves the cells untouched. Writing a `0` there would be a positive assertion the subbie never made.

- **Answering SA103S 5Q/6Q with a default instead of asking** — the form prints "you must put 'X' in one box" against each, so leaving them blank is an incomplete return *and* pre-selecting "No" states on a signed return that the business traded the whole year. Most subbies do, which is exactly what makes the default tempting and wrong: for anyone who started or ceased mid-year it is a false declaration that renders correctly and passes every test. `FilingTradingPeriod` is therefore a **required** field (an omission is a compile error), the route rejects anything that isn't a strict boolean, and the UI ships with nothing pre-selected.

- **Relaxing the tax-year check for the ONLINE handover because it needs no PDF template** — `?format=boxes` returns box numbers and figures, not a filled form, so the guard's stated reason ("`public/hmrc/` holds one form year") reads as though it cannot apply. It still does, for a different reason: `SA103S_BOX_MAP` is signed off for that year only and [config/tax-rates.ts](../../config/tax-rates.ts) holds one year's bands, while `TAX_YEAR_OPTIONS` offers four. A 2022/23 handover would be right-looking numbers off the wrong table, typed by the subbie into a real return, with nothing on screen to reveal it — and unlike the paper route there is no wrong-year form to notice. The branch therefore sits AFTER every existing check in [app/api/prepared-return/route.ts](../../app/api/prepared-return/route.ts), and `describe.each(["pdf", "boxes"])` in its test asserts both formats refuse identically. Rich's own scope note is the general rule: the constraint is the taxpayer's circumstances, not the medium.

- **Asserting a filled SA100 AcroForm value by reading the page back with `extractText()`** — once `form.flatten()` runs, a field's value lives in a Form **XObject** appearance stream that `extractText()` does not recurse into, so it can't even see the UTR. The assertion doesn't fail loudly; it just never finds the text, which reads as "the fill is broken" when the fill is fine (the literal *is* in the saved bytes). Assert the composed value via a pure exported helper (`issueAddressValue`) instead. Related: when drift-proofing comb coordinates, match cells at the **expected** bottom edge derived from the config, never "the nearest matching row" — a single-cell tick's x is shared by every question on the page, so nearest-match silently snaps to a neighbouring row and the check passes no matter what the coordinate says.
