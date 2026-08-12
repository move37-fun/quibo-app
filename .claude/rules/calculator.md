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

The calculator is a single-pass estimate whose later steps assume things about **how
they were reached** — most importantly that `prepare_return` is only ever reached
through `DeclarationGate`'s `onConfirmed`. Any change that lets a step be entered
directly (a URL, a deep link, a restored session) has to be checked against those
assumptions, because none of them are enforced by the screen itself.

## Traps

- **Adding an out-of-scope gate as a bare early return in the component instead of an `EstimateOutcome` member** — there are now **two** gates, `vat` (at/above the VAT threshold) and `region` (main home in a region with no signed-off band table), and they are different screens with **opposite** messages: `vat` offers a human, `region` says we cannot help. Both therefore have to survive a reload, which is what forces them through the union: `estimateFrom` returns the `kind`, `clampStep` floors a stale `?step=` token to whichever gate the *rebuilt* figures actually justify, and only then does a component render. Short-circuiting in `onCalculate` alone would look identical on the happy path and then, on refresh, restore the **other** gate or an empty card — and the dangerous direction is showing "this one needs a human" to a subbie whose region we have declined, i.e. promising help that has already been ruled out. Two consequences worth knowing before touching this: the gates are mutually exclusive by construction (`estimateFrom` checks **region first**, so a Scottish subbie above £90k lands on `region`, and reversing those two lines silently re-introduces the false promise), and a token for one gate must never restore the other — `clampStep` sends **both** tokens to `floor` rather than honouring them, with tests for each direction. When you add a third gate, extend the union and add a fixture to `ALL_CONTEXTS` **plus** its `REACHABLE_STEPS` entry in [clamp-step.test.ts](lib/calculator/clamp-step.test.ts); the lookup throws on a missing entry rather than under-covering the restore ⊆ reachable property.

- **Making the calculator's step restorable from the URL without clamping `prepare_return` back to the declaration gate** — [PrepareReturnForm](components/file-help/PrepareReturnForm.tsx) hard-codes all four declaration confirmations to `true`, and says why in a comment: "the calculator only reaches this form via DeclarationGate's onConfirmed, which requires all four ticked." That invariant was true while `step` lived only in `useState`. Put the step in the URL and `?step=prepare_return` mounts the form directly, so the client asserts four statements the subbie never made — and [app/api/prepared-return/route.ts](app/api/prepared-return/route.ts), the "authoritative gate", can't catch it: it re-validates the declaration's *version and completeness*, which is all still perfectly satisfied by a hard-coded `true`. The output is a signed-looking return whose declaration nobody made, and nothing renders wrong. `clampStep` in [lib/calculator/resume.ts](lib/calculator/resume.ts) therefore NEVER returns `prepare_return` — a restore lands on `declaration` and asks again — with a test asserting that across every context. The general rule: before making any step deep-linkable, check what each screen assumes about *how it was reached*, because a URL satisfies none of it.
