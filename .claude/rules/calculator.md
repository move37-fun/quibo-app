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

- **Making the calculator's step restorable from the URL without clamping `prepare_return` back to the declaration gate** — [PrepareReturnForm](components/file-help/PrepareReturnForm.tsx) hard-codes all four declaration confirmations to `true`, and says why in a comment: "the calculator only reaches this form via DeclarationGate's onConfirmed, which requires all four ticked." That invariant was true while `step` lived only in `useState`. Put the step in the URL and `?step=prepare_return` mounts the form directly, so the client asserts four statements the subbie never made — and [app/api/prepared-return/route.ts](app/api/prepared-return/route.ts), the "authoritative gate", can't catch it: it re-validates the declaration's *version and completeness*, which is all still perfectly satisfied by a hard-coded `true`. The output is a signed-looking return whose declaration nobody made, and nothing renders wrong. `clampStep` in [lib/calculator/resume.ts](lib/calculator/resume.ts) therefore NEVER returns `prepare_return` — a restore lands on `declaration` and asks again — with a test asserting that across every context. The general rule: before making any step deep-linkable, check what each screen assumes about *how it was reached*, because a URL satisfies none of it.
