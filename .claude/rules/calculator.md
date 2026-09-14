---
paths:
  - "components/Calculator.tsx"
  - "lib/calculator/**"
  - "components/file-help/**"
---

# The calculator flow and step restoration

> Deep-reference detail moved out of [CLAUDE.md](../../CLAUDE.md) to keep it lean.
> Paths below are relative to this file (`.claude/rules/`), i.e. `../../` is the repo root.
> **Scoped:** the `paths` frontmatter means this file loads only when Claude works with the
> matching files, instead of in every session.

The calculator is a single-pass estimate that ends at `capture`. Stage 1 (14 Sep 2026) narrowed
`Step` ([lib/calculator/steps.ts](../../lib/calculator/steps.ts)) to exactly `"input" | "result" |
"vat" | "region" | "capture"` — everything that used to sit past it (the CIS/bank-statement
uploads, the done screen, file-help, the box guide, the declaration gate and the paper-post form)
now lives ONLY behind the tokenised `/upload/[token]` link. A post-capture step is therefore
UNREPRESENTABLE in the type system, not merely unreachable: `parseStep` returns `null` for a
hand-typed `?step=done` (or any other retired token), and the caller falls back to `"input"`. Any
change that lets a step be entered directly (a URL, a deep link, a restored session) still has to
be checked against what that step assumes about how it was reached, because none of it is
enforced by the screen itself — see the out-of-scope-gate trap below, the one invariant this
stage did NOT touch.

## Traps

- **Adding an out-of-scope gate as a bare early return in the component instead of an `EstimateOutcome` member** — there are **two** gates, `vat` (at/above the VAT threshold) and `region` (main home in a region with no signed-off band table), and they are different screens with **opposite** messages: `vat` offers a human, `region` says we cannot help. Both therefore have to survive a reload, which is what forces them through the union: `estimateFrom` returns the `kind`, `clampStep` floors a stale `?step=` token to whichever gate the *rebuilt* figures actually justify, and only then does a component render. Short-circuiting in `onCalculate` alone would look identical on the happy path and then, on refresh, restore the **other** gate or an empty card — and the dangerous direction is showing "this one needs a human" to a subbie whose region we have declined, i.e. promising help that has already been ruled out. Two consequences worth knowing before touching this: the gates are mutually exclusive by construction (`estimateFrom` checks **region first**, so a Scottish subbie above £90k lands on `region`, and reversing those two lines silently re-introduces the false promise), and a token for one gate must never restore the other — `clampStep` sends **both** tokens to `floor` rather than honouring them, with tests for each direction. When you add a third gate, extend the union and add a fixture to `ALL_CONTEXTS` **plus** its `REACHABLE_STEPS` entry in [clamp-step.test.ts](../../lib/calculator/clamp-step.test.ts); the lookup throws on a missing entry rather than under-covering the restore ⊆ reachable property.

- **Re-adding a step after `capture`** — the calculator ends at the estimate, and every screen past capture lives behind the upload token. A new post-capture step would be rebuildable from `sessionStorage` and a `?step=` parameter with no token anywhere, which is the exact leak Stage 1 closed. `RESUME_STORAGE_KEY` is versioned (`qb_calc_v3`, bumped from `v2` for exactly this reason) precisely so a shape change can't half-restore an older payload, and it now holds no lead handle at all — only `captured` survives, so a reload after a tokenless capture repaints the acknowledgement rather than resubmitting a blank form (`/api/leads` still has no dedupe). `useStepUrl` lost its `canLeave` veto and pane plumbing along with `prepare_return` — every popstate now just re-reads the parameter and re-clamps it, because there is no longer an in-step pane to preserve or a PII form whose Back needs a prompt. **Do instead:** add the step to the tokenised journey under `/upload/[token]`, where position is derived from artefacts server-side, not to the calculator's own `Step` union.
