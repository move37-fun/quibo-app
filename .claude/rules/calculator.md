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
"vat" | "region" | "capture"` — but what used to sit past it did NOT all go to the same place, and
one piece did not go anywhere at all:
- the CIS/bank-statement uploads and the done screen moved behind the tokenised
  `/upload/[token]` link, which is **two document pages, not one**: bank statements on
  `/upload/[token]/bank` (#557, same day) and CIS on a route that depends on the flag
  below. ⚠️ **The CIS page's own route depends on `TOKEN_JOURNEY_STEPPED`**
  (`config/token-journey.ts`, default-closed, set on staging only — see
  [.claude/rules/document-intake.md](document-intake.md) for the full route table): with
  it off (production, and code by default) the CIS form is `/upload/[token]` itself; with
  it on (staging) `/upload/[token]` renders no form at all and redirects to whichever step
  the subbie's artefacts imply, with the CIS form at `/upload/[token]/cis` and a new
  AI-review step at `/upload/[token]/review`;
- `DeclarationGate`, `PrepareReturnForm` and `ReturnReadyView` moved behind
  `/dashboard/return`, a **session-gated** route (`requireCustomerSession`), not the token — see
  [components/dashboard/PreparedReturnFlow.tsx](../../components/dashboard/PreparedReturnFlow.tsx);
- `HmrcBoxGuide` (the box-by-box guide) was **deleted outright**. It lives nowhere; it did not
  move behind either surface.

A post-capture step is therefore UNREPRESENTABLE in the calculator's type system, not merely
unreachable: `parseStep` returns `null` for a hand-typed `?step=done` (or any other retired
token), and the caller falls back to `"input"`. Any change that lets a step be entered directly
(a URL, a deep link, a restored session) still has to be checked against what that step assumes
about how it was reached, because none of it is enforced by the screen itself — see the
out-of-scope-gate trap below, the one invariant this stage did NOT touch.

## Traps

- **Adding an out-of-scope gate as a bare early return in the component instead of an `EstimateOutcome` member** — there are **two** gates, `vat` (at/above the VAT threshold) and `region` (main home in a region with no signed-off band table), and they are different screens with **opposite** messages: `vat` offers a human, `region` says we cannot help. Both therefore have to survive a reload, which is what forces them through the union: `estimateFrom` returns the `kind`, `clampStep` floors a stale `?step=` token to whichever gate the *rebuilt* figures actually justify, and only then does a component render. Short-circuiting in `onCalculate` alone would look identical on the happy path and then, on refresh, restore the **other** gate or an empty card — and the dangerous direction is showing "this one needs a human" to a subbie whose region we have declined, i.e. promising help that has already been ruled out. Two consequences worth knowing before touching this: the gates are mutually exclusive by construction (`estimateFrom` checks **region first**, so a Scottish subbie above £90k lands on `region`, and reversing those two lines silently re-introduces the false promise), and a token for one gate must never restore the other — `clampStep` sends **both** tokens to `floor` rather than honouring them, with tests for each direction. When you add a third gate, extend the union and add a fixture to `ALL_CONTEXTS` **plus** its `REACHABLE_STEPS` entry in [clamp-step.test.ts](../../lib/calculator/clamp-step.test.ts); the lookup throws on a missing entry rather than under-covering the restore ⊆ reachable property.

- **Re-adding a step after `capture`** — the calculator ends at the estimate, and every screen past capture lives behind the upload token. A new post-capture step would be rebuildable from `sessionStorage` and a `?step=` parameter with no token anywhere, which is the exact leak Stage 1 closed. `RESUME_STORAGE_KEY` is versioned (`qb_calc_v3`, bumped from `v2` for exactly this reason) precisely so a shape change can't half-restore an older payload, and it now holds no lead handle at all. ⚠️ **UPDATE, 15 Sep 2026 (PR #563): `captured` is no longer written or read.** It used to be the reason a reload after a tokenless capture repainted the acknowledgement instead of resubmitting a blank form — that stopped being true when web capture deduplicated on 15 Sep 2026, which removed the field's whole reason for existing (re-submitting the same address now re-enters the dedupe branch and inserts nothing) and exposed that the screen it selected was the wrong one anyway: `CaptureAcknowledgement` says "we will be in touch shortly with a link", the no-token fallback's wording, which told a subbie whose capture had minted a perfectly good token that a link was still coming, on a screen with no link, no back and nothing to press. `captured` stays on the schema as an **optional** key so a session stored before this deploy still parses instead of being wiped mid-journey (the same `strictObject`-wipes-storage-on-any-parse-failure hazard as the `region` field above), but nothing writes it any more. **A cold reload now restores the capture FORM** — the recovery path: re-submitting the same address re-enters the dedupe branch and re-sends the journey link, exactly what the returning branch already relies on (it deliberately sets neither `captured` nor any stored state, so a reload there returns to the form on purpose — see `.claude/rules/lead-capture.md`). Do not reintroduce this flag to "remember" a capture; see the note on the `captured` field in `lib/calculator/resume.ts` for the full reasoning. `useStepUrl` lost its `canLeave` veto and pane plumbing along with `prepare_return` — every popstate now just re-reads the parameter and re-clamps it, because there is no longer an in-step pane to preserve or a PII form whose Back needs a prompt. **Do instead:** add a document/upload step to the tokenised journey under `/upload/[token]` (position derived from artefacts server-side); add a filing/identity step to the session-gated `/dashboard/return` instead — never to the calculator's own `Step` union.

- **Looking for the old resume/progress endpoints instead of the ones that replaced them** — `/api/case/progress`, `/api/upload/resume-target` and `/upload/resume` are all **deleted**, not merely dark: `JourneyRailClient` now draws the rail from `positionFromStep` alone, with no fetch. `/api/upload/parse-status` is the one surviving progress endpoint and is **token-only**: 400 on a body that isn't valid JSON, and `200 {ok:true,progress:null}` for every other non-distinguishing case (unknown/expired/revoked token, a parsed body with no usable token, a lead with no batches) — the same no-enumeration contract as `/api/upload/sign-in-link`.

## Result page and retired editing flow (20 Oct 2026)

The result has no editing action or optional figures form. New submissions collect
only monthly take-home pay; legacy submitted snapshots stay readable so an existing
result does not change on reload. `showAdvanced` is accepted only as an optional
legacy storage key and is never read or written by the calculator. `clampStep`
keeps an existing estimate on `result` when an old input entry is requested.
The rendered `data-calculator-step` drives the CSS rule that keeps only the header,
calculator and footer during `result` and `capture`, with no extra URL effect.
