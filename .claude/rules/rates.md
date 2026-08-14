---
paths:
  - "config/tax-rates.ts"
  - "config/trade-rates.ts"
  - "lib/engine/**"
---

# Tax figures and sign-off gates

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

Every number the engine uses comes from config, never from the engine itself, and each
figure's trustworthiness is recorded per-figure and per-year rather than globally.
Output remains an **estimate** and the UI must say so — that never depended on
sign-off.

## Traps

- **Making National Insurance or the personal allowance "region-aware" alongside the Scottish income tax bands** — adding `SCOTTISH_INCOME_TAX_BANDS` makes it look as though Scotland has its own version of every figure in the file. It does not: **only income tax on non-savings, non-dividend income is devolved.** Class 4 NIC and the £12,570 personal allowance are **reserved UK-wide**, so a Scottish subbie pays exactly the rates in `CLASS4_NIC_BANDS` on exactly those thresholds. Giving either a `TaxRegion` parameter would be inventing a tax that doesn't exist, and it would be invisible: the result still renders as a plausible refund, still rounds cleanly, and every existing test still passes because they all run one region. Note the personal allowance is doubly load-bearing here — `SCOTTISH_INCOME_TAX_BANDS` is expressed against taxable income by subtracting that very figure (`to` = upper gross bound − £12,570), so "devolving" it would silently shift all six Scottish band boundaries as well. `class4NicOn` therefore takes no region **on purpose**, and `calculator.test.ts` asserts both regions produce the same Class 4 figure at equal profit. Only ever region-switch through `incomeTaxBandsFor`.

- **Hardcoding `region === "scotland"` to decide whether we can serve someone** — there are two sanctioned region functions and they answer different questions. `incomeTaxBandsFor` picks a band table and **degrades** a closed gate to rUK so an internal caller always gets an answer; **`isSupportedTaxRegion`** is the predicate behind every customer-facing refusal (the calculator's `region` gate and the `POST /api/prepared-return` 400), and it exists so those surfaces can decline to answer instead. Both are derived from `SCOTTISH_RATES_SIGNED_OFF`, which is the point: a second constant, or an inline `=== "scotland"`, can drift out of step with the gate, and the drift is silent in the worst direction — refusing to estimate for a Scottish subbie while still handing them a prepared return computed on rUK bands, which reconciles against every other box on the form. Re-opening Scotland has to re-open both surfaces at once or neither.

- **Trusting a blanket sign-off claim instead of the figure's own status comment** — this entry used to say every figure in [config/tax-rates.ts](config/tax-rates.ts) was a `TODO(aaron)` placeholder. That stopped being true and the entry outlived it: there are now **zero** such markers on any figure in that file or anywhere in `config/`, the file states it is accountant-signed-off for **2025/26**, and `RATES_SIGNED_OFF`, `HMRC_BOXES_SIGNED_OFF` and `SA103S_PDF_LAYOUT_SIGNED_OFF` are all `true`. A stale warning is not harmless here — and the `grep` it points at is worse than empty: `TODO(aaron)` still returns **four** hits, all on customer-facing **regulated copy** ([app/about/page.tsx](../../app/about/page.tsx) 93/149/163, [app/contact/page.tsx](../../app/contact/page.tsx) 54) and none on a rate. So the grep reads as *confirmation* that the figures are unsigned when it is nothing of the kind, and it invites re-litigating figures Aaron has already confirmed. Sign-off is **per-figure and per-year**, never global: 2025/26 is confirmed, other tax years are **not** (only one year's figures exist, yet a subbie can claim four years back — see the historic-rates work), and individual rules are still open with Aaron (the SA100/SA103S rounding rule, the AIA/WDA asset treatment). Read the constant's own status comment. **Output stays an ESTIMATE either way** and the UI must say so — that never depended on sign-off.
