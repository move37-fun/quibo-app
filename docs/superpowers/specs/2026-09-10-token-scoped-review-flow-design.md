# Token-scoped review flow — design

**Status:** design agreed, not built. Three sub-projects, each needing its own plan and PR.
**Decided by:** Gabriel, 9–10 Sep 2026, while running the staging document-intake test session.
⛔ **One item is Rich's and is NOT settled here** — see [Open decisions](#open-decisions).

## Why

The calculator's exact-figure entry is **secondary**. The main goal is that a subbie **uploads
their documents**; Quibo parses and categorises them with AI, shows the result back, and the subbie
reviews and verifies it. Gabriel, 10 Sep 2026:

> While users can enter exact numbers if they want, the main goal is for them to upload their
> documents. We will parse and categorise everything, then show it to them … through the calculator
> flow using the tokenised link. They should understand that AI will parse and categorise their
> information. This makes the process easy: they upload their documents, review the results, and
> verify everything. AND that's the MAIN selling point of Quibo.

**That maps onto an invariant this codebase already enforces, which is the strongest evidence it is
the right shape.** Categorisation emits `Proposal` values and **never** a claim; only the
live-questions step produces `Confirmed`. So *"review the results"* is reading Proposals and
*"verify everything"* is producing Confirmed — two acts the type system already keeps apart. An
AI-suggested category **cannot** reach a tax return unconfirmed. That is not a caveat to the
selling point; it is the defensible form of it: *AI does the work, you approve it, nothing reaches
your return until you say so.*

## What is wrong today

1. **The journey demands an email round-trip it does not need.** A web-captured subbie has a 90-day
   upload token **minted for them and never shown to them** — it is WhatsApp-delivered on the
   lead-form path only. Their only route back is a sign-in link, and the done-screen button that
   offers it **disappears on reload**, because the token it needs is held in memory (`resume.ts`
   deliberately excludes it from `sessionStorage` as a credential).
2. **Auth email is a bottleneck, not a safeguard.** It is capped at a measured **30/hour
   project-wide, shared with staff `/login`**, so a busy hour of captures would lock staff out and
   a link minted at capture would be dead within the hour.
3. **The pipeline stops rather than retrying, and nothing surfaces that.** Observed on staging,
   9 Sep 2026: batch `d9649dea`, **14 of 24 files parsed, every one reconciled, then silence** — 14
   steps `succeeded`, zero claimed, nothing new. Not a cap (27/batch, 3 batches/lead/day,
   300/day — this was 14 steps, 1 batch) and not a parse failure. A dropped hop ends the run
   permanently, by design.
4. **The consent moment never mentions AI.** The tick box says only *"so we can store and check
   your statements."* The privacy page **does** disclose Anthropic as an active sub-processor with
   purpose, location and transfer mechanism, self-correcting on `AI_PARSE_ENABLED`, with a CI gate
   (`test/subprocessors-gate.test.ts`) forcing that status the moment a transport exists. The
   register is sound; the screen where consent is given is silent.

⚠️ **(4) is where the commercial and the compliance answer coincide.** Saying *"AI reads these and
suggests categories — you check them"* at the upload moment both sells the product and closes the
disclosure gap. One edit, both wins.

## Decisions taken

| Question | Decision |
| --- | --- |
| How to deliver "no sign-in, no email link" | **Token in the URL**, extended to cover the questions |
| Mint a session at capture? | **No** — see [Rejected](#rejected-and-why) |
| What the subbie reviews | **The question cards, unchanged.** Not a line-level table |
| Stalled files under a watched list | **Add bounded retry first**, then build the list |
| What wakes a stalled pipeline | **Resume-on-poll + a cron backstop**, one shared resume function |
| Where sign-in remains required | **Authorise only** |

⚠️ **Consequence of choosing the cards over a line-level table:** the subbie never sees the
underlying transactions, so the *"AI did this for you"* transparency has to be carried by
**sub-project B** (files read, transactions found, merchants grouped) **and the upload copy** —
not by a review surface. B is therefore not a progress widget; it is where the selling point lands.
Design it that way deliberately.

## Decomposition: B1 → A → B2 → C

Three sub-projects, because they fail independently and one is a behaviour change to a system built
not to behave that way.

| # | Sub-project | Depends on | Why separate |
| --- | --- | --- | --- |
| **B1** | `CaseProgress` on the done screen | nothing | Mounts a component that already exists. Ships today if you want it |
| **A** | Bounded retry | nothing | Changes a deliberately-no-retry pipeline. Fixes (3) for **all** customers, watched or not |
| **B2** | The watched per-file list | **A** | New surface over existing state. A watched row that can stall forever breaks a promise |
| **C** | Questions on the token surface | nothing | Independent of the others. Carries the compliance surface |

**Order: B1 → A → B2 → C.** C is technically parallelisable — it touches different code — but it
holds the PII and gate-position questions and should not compete for review attention with a
pipeline change.

⚠️ **B1 is separated out deliberately.** It is the one piece with no dependency, no new state and
no decision attached, and it addresses the complaint that started this — a subbie who has just
uploaded is told nothing. Do not let it wait behind a pipeline change.

---

## Sub-project A — bounded retry

**One function, `resumeBatch(batchId)`, with two callers.** It reads derived state through the same
`nextStep` logic the runner already uses, and if there is outstanding work with **no live claim**,
it re-dispatches from the current hop.

**Safety comes entirely from machinery that already exists:**

- the **partial unique index on live claims** makes double-dispatch impossible
- `PIPELINE_LEASE_TTL_MS` (600 000 ms) makes a crashed step reclaimable after 10 minutes
- `MAX_PIPELINE_STEPS_PER_BATCH` (27) bounds the total, and is checked **before any read**

**Callers, and the order matters:**

1. **Cron backstop — ships WITH A, as its only caller.** A scheduled sweep for stalled batches.
   **This is the half that fixes the production case**, where nobody is watching, so A is worth
   shipping on its own even if B never followed.
2. **Resume-on-poll — wired when B lands, not before.** B's status endpoint calls the same
   `resumeBatch`; the viewer becomes the trigger and it costs nothing while someone is watching.

⚠️ **Do not build (2) inside A.** A's caller would be an endpoint that does not exist yet, which
would make A depend on B while B depends on A. `resumeBatch` is written and tested in A with the
cron as its caller; B adds a second call site and nothing else.

⚠️ **It retries DISPATCH GAPS, never a failed parse.** A file with a terminal outcome is never
re-run: a password-protected PDF fails identically every time, and re-running it spends an
`claude-opus-5` call at effort `high` to learn nothing. This distinction is the whole reason retry
can be added safely to a system whose author deliberately excluded it — the original rule was right
about *parses* and over-broad about *transport*.

**Error handling:** the three existing reasons (`kickoff_failed`, `kickoff_threw`,
`hop_not_scheduled`) keep alerting ops via `notifyOpsPipelineStalled`. A resume that finds nothing
to do is a **no-op, not an error**. ⚠️ Check `OPS_ALERT_NUMBER` is set per environment — unset,
those alerts are a silent no-op and a `console.error` is the only trace.

**Tests:**

| Case | Expected |
| --- | --- |
| Live claim present | No dispatch |
| Lease expired | Dispatches |
| At the hop ceiling | Stops and alerts, no dispatch |
| Every file terminal | No-op |
| A file `failed` and others `unparsed` | Dispatches the unparsed, never the failed |
| Two concurrent resumes | One dispatch (the index proves it) |

---

## Sub-projects B1 and B2 — case progress, then the watched per-file list

A polling read over **`ParseFileView`** (`lib/admin/parse-view.ts`), which is **already client-safe**
— `no_file | unparsed | reconciled | failed` — and currently admin-only. Per-file rows, plus a
header carrying the selling point in real figures: files read, transactions found, merchants
grouped.

**New:** a token-authenticated status endpoint and the list component. **Not** new state.

**Error handling:**

- a **stalled** row says something true and A's resume is already working on it
- a **terminally failed** file says so and offers a **re-upload**, not a retry — the retry would
  fail the same way
- ⚠️ **No fake progress.** A file is unparsed or parsed; there is no percentage to invent, and
  inventing one would promise precision the pipeline cannot report

⛔ **Do NOT build a "keep this tab open" warning or a decorative spinner.** The pipeline is entirely
server-side: `kickOffStatementPipeline` is **awaited inside the upload route** — *"Awaited so the
Worker isn't torn down mid-request… a bare fire-and-forget fetch can be discarded before it is even
dispatched"* — and every later hop is a server-to-server POST carrying a `hop` counter. Closing the
tab changes nothing. A warning would state a dependency that does not exist.

**B splits in two, and only the second half depends on A:**

- **B1 — mount the existing `CaseProgress` on the calculator's done screen.** Today it shows no
  case progress at all, despite that component existing and already being mounted on
  `/upload/[token]` and `/dashboard/questions`. It is the coarse three-stage indicator, not the
  per-file list, so **it depends on nothing and can ship before A** — the smallest honest version
  of this whole idea, and a fix for a subbie who has just uploaded 24 files and is told nothing.
- **B2 — the per-file list**, on the token surface. **Needs A**, because a watched row that can
  stall forever is a promise we break.

⚠️ **Keep the three-stage coarseness in B1.** *"Every one has to be backed by an artefact we can
point at, and a stage we cannot evidence is a stage we would end up guessing"*, and it is monotone
by construction so a refresh can never appear to go backwards. B2 adds per-file detail; it does not
make the stages finer.

---

## Sub-project C — questions on the token surface

**The precedent:** `bank_statement_uploads` already accepts **three ownership proofs** for one
operation — calculator session, token, and dashboard session — behind one shared store function and
one exhaustive switch. C follows that road rather than inventing one.

**Design:**

- `POST /api/dashboard/answers` takes an **ownership discriminant**
  (`{kind:"session"}` | `{kind:"token", token}`) instead of assuming a session.
- ⚠️ **The lead id is resolved SERVER-SIDE** via `findLeadForUnexpiredToken` and **never** read
  from the request body — the same rule that keeps `leads.consent_method` server-determined, and
  the only thing standing between the answers route and case enumeration.
- A token route renders `ExpenseFormPage` plus the runner remainder, **unchanged**. The four card
  statuses, the two totals and the deliberate absence of a combined total all stay as they are.
- **Upload copy gains the AI disclosure**, per (4) above.

**What does not change:** `applyAnswers` still produces `Confirmed` only from a real answer; the
work-use/private-use conversion still happens once, server-side, with `isValidAnswer` refusing both
draft kinds; staleness still filters the same four question-id prefixes.

**Boundary — authorise stays session-gated.** `POST /api/dashboard/authorise` approves a real tax
figure and fires a charge. Doing that on a never-verified email is a different order of risk from
uploading a PDF. So the no-email-link goal is met for **capture → upload → parse → review →
verify**, and exactly one sign-in remains, at the point money moves.

---

## Rejected, and why

⛔ **Minting a session at capture.** Asked for, and refused on evidence rather than caution.
`.claude/rules/lead-capture.md`:

> **NO SESSION IS MINTED** — a session granted on a merely typed address would **open an existing
> subbie's claim to anyone who knows their email**. `email_confirm: true` … suppresses confirmation
> mail only; the address is still **never verified** until someone clicks a sign-in link.

And `lib/live-questions/adopt.ts`, because case-binding is by *magic-link-verified* email match:

> one mistyped address at the calculator, a real address belonging to someone else, and that person
> … is shown **a stranger's name, phone, figures and bank statements**.

So "sign them in straight away" means: type anyone's email, get a session, adopt their case. **The
token achieves the same user-visible outcome without that** — it is unguessable, where an email
address is guessable. If this is ever revisited, it needs Rich's name on it and its own risk
assessment; it is not an implementation detail.

⛔ **A line-level review table on the token surface.** Considered and declined (Gabriel, 10 Sep
2026) in favour of the cards. Revisit only with the transparency consequence above in hand.

⛔ **Replacing the self-invocation chain with Cloudflare Queues.** The most robust answer to dropped
hops, and out of scope: it replaces the pipeline's transport, so every lease and hop invariant
would need re-proving. Worth reconsidering if dropped hops recur after A.

## Risks

| Risk | Mitigation |
| --- | --- |
| **The token becomes a broader credential.** Today it grants write (upload) plus coarse status; C makes it grant **read of merchant-level spending** for **90 days**, and a URL survives browser history, screenshots and forwarded messages | Precedent exists — `/estimate/[token]` already gates a money figure behind this same token, chosen so figures are not in the URL but *are* reachable without an account. **Decide explicitly whether 90 days is still right for a surface showing spending detail** |
| Retry masks a real defect | Retry is **dispatch-only** and bounded by the hop ceiling; every dispatch failure still alerts ops, so a recurring gap stays visible instead of being silently papered over |
| AI disclosure overstates or understates | The privacy page's Anthropic entry is **flag-driven** and self-corrects; the new upload copy must be equally precise — it describes what happens *when the subbie uploads*, not a general claim |
| Watched waiting sets an expectation we cannot meet | No timeframe is promised anywhere, because `CASE_RESPONSE_TIME` is null until Aaron sets one. B must not introduce one |

## Open decisions

⛔ **For Rich — does C ship before or after the campaign?** `docs/signup-gate-position.md` freezes
the gate position: *"No change to gate position ships before the campaign runs."* C changes the
funnel's shape by removing the account from the critical path. It is arguably the **third** option
that doc already contemplates for a low capture→account reading — *"take the account off the
critical path entirely and accept statements through the tokenised upload link, which already
exists"* — so this is not a new idea to him, but it is his call.

⚠️ **Which flag gates the token surface.** It must **not** ride `CUSTOMER_DASHBOARD_ENABLED` —
that is the dashboard's flag, and a token surface is not the dashboard. Either a new flag or
`EXPENSE_TAXONOMY_SIGNED_OFF` alone. Decide in A/C's plan, not at implementation time.

⚠️ **Does the new copy count as an `account_prompt_shown`?** That event fires **at most once per
calculator session** and is the denominator of `account_prompt_shown → account_prompt_clicked` —
the **only surviving intent signal**, now that the capture→account rule is **void** (7 Sep 2026:
capture provisions the account unconditionally, so that metric reads ~100% regardless of intent).
Silently inflating the denominator would break the metric without breaking a test. **The cheapest
honest answer is copy with no CTA, not wired to `account_prompt_*`.**

⚠️ **The void rule needs re-deciding by a human before the next batch is read.**
`docs/signup-gate-position.md` says so in terms. Not this spec's to redefine, only to carry forward.

## Testing

- **A:** unit tests on `resumeBatch` per the table above; the concurrency case is the one that
  matters, and the partial unique index is what proves it.
- **B1:** the done screen renders the stage the case is actually in, and **still renders when the
  in-memory upload token is gone** — that is the reload case that removes the sign-in button, and
  progress must survive it.
- **B2:** component tests over the four `ParseFileView` states, including a stalled row and a
  terminally failed one. **No test may assert a percentage.**
- **C:** route tests for both ownership proofs on `POST /api/dashboard/answers`, including that a
  body-supplied lead id is **ignored** in the token case, and that authorise still refuses without
  a session.
- **End to end:** [docs/document-intake-test-plan.md](../../document-intake-test-plan.md) already
  covers the journey; A5b, B13 and the Walk D boundaries apply unchanged. Add a case proving a
  stalled batch resumes.

## What this does not decide

- Whether authorise ever moves off a session (it does not, here).
- Whether the 90-day token TTL should shorten now that it grants more.
- Anything about n8n, which remains a separate lead-capture path — see the test plan's §12.
