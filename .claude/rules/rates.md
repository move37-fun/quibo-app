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

- **Trusting a blanket sign-off claim instead of the figure's own status comment** — this entry used to say every figure in [config/tax-rates.ts](config/tax-rates.ts) was a `TODO(aaron)` placeholder. That stopped being true and the entry outlived it: there are now **zero** such markers, the file states it is accountant-signed-off for **2025/26**, and `RATES_SIGNED_OFF`, `HMRC_BOXES_SIGNED_OFF` and `SA103S_PDF_LAYOUT_SIGNED_OFF` are all `true`. A stale warning is not harmless here — it points a session at a `grep` that returns nothing, which reads as "the file is broken" rather than "the doc is wrong", and it invites re-litigating figures Aaron has already confirmed. Sign-off is **per-figure and per-year**, never global: 2025/26 is confirmed, other tax years are **not** (only one year's figures exist, yet a subbie can claim four years back — see the historic-rates work), and individual rules are still open with Aaron (the SA100/SA103S rounding rule, the AIA/WDA asset treatment). Read the constant's own status comment. **Output stays an ESTIMATE either way** and the UI must say so — that never depended on sign-off.
