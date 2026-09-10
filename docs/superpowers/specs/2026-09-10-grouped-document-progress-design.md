# Grouped document progress, CIS in the pipeline, and the token-scoped review — design

**Status:** design agreed, not built. Five sub-projects, each needing its own plan and PR.
**Decided by:** Gabriel, 10 Sep 2026, while running the staging document-intake session against
the newly-shipped per-file list (PR #523).
⛔ **One decision deliberately overrides a written freeze** — see
[The gate freeze, overridden on the record](#the-gate-freeze-overridden-on-the-record).

## Why

PR #523 put the per-file list on the calculator's done screen, which fixed the silence. Watching
it run against 24 real files immediately exposed what the list still cannot say. Gabriel,
10 Sep 2026:

> Group the files by type … The title should show how many files out of the total have been
> checked or parsed by the AI … There are currently no CIS statements shown on the "AI is parsing"
> page … Add a loader animation to show that a specific file is currently being read … once all
> the documents were parsed, nothing happened. I just received a notification saying "we have 19
> places for you to review." That was it.

Four of those are surface work. **Two are not**, and mistaking them for surface work is the main
risk this document exists to prevent: the missing CIS statements are missing because the pipeline
has no concept of them, and the missing ending is the handover that was deferred out of #523.

## What is wrong today

1. **One flat list, no grouping and no per-type counts.** `buildParseProgress` projects
   `batch.files` in index order. A subbie who sent twelve bank and twelve card statements sees
   twenty-four undifferentiated rows.

2. ⛔ **CIS statements are absent, and NOT because the UI omits them.** `nextStep`
   ([lib/bank-statements/pipeline-steps.ts](../../../lib/bank-statements/pipeline-steps.ts))
   returns exactly two moves — `{ kind: "parse", fileIndex }` over the **bank batch's** files, and
   `{ kind: "categorise" }`. CIS documents are rows in `cis_documents` with their parses in
   `parsed_cis_statements`, and the only thing that reads one is
   `POST /api/admin/cis-documents/[documentId]/parse` — **an admin clicking**. So the auto pipeline
   never touches a CIS statement.
   ⚠️ **This is why listing them without (P2) would be worse than omitting them.** A CIS row with
   a spinner promises automatic processing that never arrives.

3. **No in-flight signal, although the data exists.** Every `unparsed` file renders "Waiting to be
   read", including the one being parsed at that moment. `claimPipelineStep`
   ([lib/bank-statements/pipeline-lease.ts](../../../lib/bank-statements/pipeline-lease.ts)) writes
   **`file_index`** on the live claim row, so the file actually in flight is knowable. A loader can
   therefore be *true* rather than decorative — which is the only reason to add one, given this
   codebase's standing refusal to invent progress.

4. **The URL carries a step and no identity.** `/?step=upload` restores only while
   `sessionStorage` holds the session: `clampStep` floors any post-capture step to `result` when
   `!ctx.captured` ([lib/calculator/resume.ts](../../../lib/calculator/resume.ts)). Open that URL
   in a fresh tab and you land on the result screen, not your documents. The token was excluded
   deliberately, as a credential — see (6), which changes the standing of that reason.

5. **Nothing happens at the end.** "Sorted into categories — 19 places ready for you to check" is
   terminal. The CTA was deliberately deferred out of PR #523 pending this decision; it is now due.

6. ⛔ **NEW FINDING — the upload token is already sent to Meta.** Propose as **finding 15**.
   `CONSENT.INTERNAL_ROUTE_PREFIXES` is `["/admin", "/login"]`
   ([config/consent.ts](../../../config/consent.ts)); `MetaPixel` is mounted in the **root layout**
   and re-fires PageView on every pathname change. `/upload/[token]` is neither prefix, so for any
   subbie who granted analytics consent, **a live 90-day credential that opens their upload page
   has already gone to Meta in the PageView URL**.
   The Pixel's own test comments show the authors were alert to this shape for
   `/admin/leads/<uuid>` — "an internal record view — reached Meta". The same leak one route over
   carries an actual credential rather than a record id.

⚠️ **(6) inverts the reasoning recorded in PR #522**, where token-in-URL was refused *because* the
Pixel reads the full document URL. That refusal was right about the mechanism and wrong to assume
the door was shut: it is already open on `/upload/[token]`. Tokenising is therefore **not a new
risk to weigh** but **an existing leak to close first**, which is what P1 does.

## Decisions taken

| Question | Decision |
| --- | --- |
| How to keep the token out of Meta | **A Pixel-only suppression predicate**, separate from `isInternalRoute` |
| Suppress the consent banner on token routes too? | **No** — see below |
| What the list groups by | **Document type**: bank, credit card, CIS |
| What "processed" counts | **Reconciled only** — never a failed file |
| Where the in-flight signal comes from | **The live claim's `file_index`**, never a guess |
| What CIS files do | **Enter the auto pipeline** (P2); shown honestly labelled until it lands |
| Where the durable link lives | **`/upload/[token]`**, not the calculator URL |
| What happens at the end | **Sub-project C** — the question cards on the token surface |
| When C goes live | **For the campaign** — the freeze is overridden, see below |

⛔ **Suppressing the banner on `/upload` would be a bug, not a shortcut.** The provider forces
`bannerOpen` false wherever `suppressed` is true, and the justification on record is that
*"staff are not the data subjects"*. A subbie on `/upload/[token]` **is** the data subject and must
still be able to make and change a choice. So P1 needs a second predicate rather than a new entry
in the existing list — and the two must be visibly distinct, because a later reader will otherwise
"tidy" them back together.

⚠️ **Why the token belongs on `/upload/[token]` and not on `?step=upload`.** Both are durable. The
calculator URL is the one that gets **forwarded** — it is the link a subbie sends a mate with
"try this" — so a 90-day credential there is shared by accident, by a helpful person, with no
attack involved. A `/upload/...` link reads as personal and is not the one anybody pastes into a
group chat. Same outcome for the subbie, far smaller blast radius. **Flag this if you disagree; it
is one line either way in P4.**

## The gate freeze, overridden on the record

[docs/signup-gate-position.md](../../signup-gate-position.md) §Decision(1) says, in terms:

> **No change to gate position ships before the campaign runs.**

Sub-project C removes the account from the critical path, which **is** a gate-position change, and
the campaign launches Mon 14 Sep 2026 — inside the frozen window.

**Gabriel's decision, 10 Sep 2026: C ships live for the campaign; Rich is not to be asked.** The
alternative offered and declined was to land C behind a default-off flag and flip it after the
campaign, which would have honoured the freeze literally.

⚠️ **This is recorded here so a future reader does not mistake it for an oversight.** The freeze
was found, read and deliberately overridden by the person who owns the decision — it was not
missed. Anyone revisiting `signup-gate-position.md` should read that document's pre-committed
measurement rule as **superseded for C's window**, because the batch it describes will now run
against a funnel whose gate has moved.

## Decomposition: P1 → P5 → P3 → P4 → P2

| # | Sub-project | Depends on | Why separate |
| --- | --- | --- | --- |
| **P1** | Close the token-in-URL leak | nothing | A live privacy defect. Ships alone, fastest |
| **P5** | Sub-project C — questions on the token surface | **P1** | Carries the gate override, and the campaign date |
| **P3** | Grouped, collapsible list with true per-file state | nothing | Pure surface over state that exists |
| **P4** | Surface the durable link | **P1** | Meaningless — and unsafe — before the leak is shut |
| **P2** | CIS into the auto pipeline | nothing technically | Structural. Its own spec |

⚠️ **THE ORDER IS SET BY A DATE, NOT BY SIZE.** The campaign launches **Mon 14 Sep 2026** and C
was decided to be live for it, so P5 has a hard external deadline that none of the others has. P1
comes first only because P5 depends on it — shipping a token surface into the campaign while the
token is still reaching Meta would be the worst possible ordering. Everything after P5 is
deadline-free and ordered by value per day of work.

**P2 sits last despite being the most-requested**, because it is the largest by a wide margin and
its shape is not yet decided. **P3 ships with the CIS group present and honestly labelled**, then
P2 upgrades that group in place — so the CIS files stop being invisible in P3, days before P2.

⚠️ **If P1 and P5 cannot both land by Friday 13 Sep**, the decision to revisit is *C going live for
the campaign*, **not** whether to ship P5 on top of an open leak. Say so early rather than
discovering it on the Friday.

---

## P1 — close the token-in-URL leak

**One new predicate**, e.g. `isCredentialBearingRoute`, listing route prefixes whose **path itself
is a secret** (`/upload` today; `/estimate` carries the same token and must be assessed in the
same breath). `MetaPixel` consults `isInternalRoute || isCredentialBearingRoute`; the consent
provider's `suppressed` continues to consult **only** `isInternalRoute`.

**What is lost:** PageView on `/upload` and `/estimate`. These are **post-capture** pages, so they
were never acquisition measurement; no funnel metric reads them.

⚠️ **`/estimate/[token]` is the same token.** `.claude/rules/lead-capture.md` records that the
estimate link and the upload link are deliberately **the same** token, so one is not a door the
other's revocation leaves open. It follows that `/estimate/[token]` leaks the identical credential
and must be covered by the same predicate — assessing only `/upload` would close half a door.

**Also decide, do not assume:** whether [/cookie-policy](../../../app/cookie-policy/page.tsx) needs
a line. Its published promise is about *income, CIS deductions and refund estimates*, none of which
is a token — so the leak does not falsify that sentence, and the honest reading is that a token was
simply never contemplated. Recommend a factual addition, not a correction notice.

**Tests:** the Pixel does not load on a token route with consent granted; the **banner still
does**; the two predicates are asserted separately so a future merge of them fails a test.

---

## P3 — the grouped, collapsible list

**Group by document type — bank, credit card, CIS — using shadcn `Accordion`**
(`components/ui/accordion.tsx`, already present). ⚠️ Base UI: polymorphism is the **`render` prop,
never Radix's `asChild`**.

**Header format:** `8 / 12 documents processed`.

⚠️ **"Processed" MUST mean reconciled.** A failed file is not processed, and counting one would
make the header climb to 12/12 on a batch that never grouped. The header therefore cannot be
`total − waiting`; it is `count(read)`.

**Four row states, exactly as asked, each backed by an artefact:**

| State | Icon | Source |
| --- | --- | --- |
| Read | check | `FileParseStatus.kind === "reconciled"` |
| Being read now | spinner | **the live claim's `file_index`** |
| Waiting | *nothing* | `unparsed`, and not the claimed index |
| Could not be read | warning | `failed` / `no_file` |

**New on the wire:** one `inFlightIndex: number | null` on `ParseProgress`, read via
`readBatchClaimActivity`. ⚠️ It is an **index into the batch's own file list**, which the projection
already preserves alignment on — the same alignment `summariseParsedFiles` and `buildParseProgress`
maintain deliberately.

⛔ **Still no percentage, no progress bar, no "keep this tab open".** A spinner on the file
genuinely being read is a *state*, not a progress fraction, and that is the whole distinction that
makes it admissible.

⚠️ **A stale claim must not spin forever.** `PIPELINE_LEASE_TTL_MS` is 600 000 ms, so a crashed
step leaves a claim row for up to ten minutes. The projection must treat a claim older than the TTL
as absent, or a dead batch shows a file "being read" for ten minutes. Prefer reusing the expiry
predicate the lease already owns over writing a second one.

**Until P2 lands, the CIS group carries an honest label** — these are read by a person, not the AI
— so no CIS row ever shows a spinner it cannot resolve.

⛔ **P3 SHIPS NO END-OF-FLOW CTA.** The button that answers "nothing happened" belongs to **P5**,
because until the token surface exists it has nowhere to point, and a CTA that leads nowhere is a
worse version of the silence being fixed. P3 therefore ends where #523 ends — at "Sorted into
categories — N places ready for you to check" — and P5 turns that line into a door. If P5 slips,
P3 is still worth shipping; it just does not yet close the loop.

**Tests:** the three groups render with correct counts; a failed file never counts as processed;
the spinner lands on the claimed index and nowhere else; an expired claim shows no spinner; no test
asserts a percentage.

---

## P4 — surface the durable link

**The page already exists.** `/upload/[token]` renders `CaseProgress` **and** `ParseProgressList`
today. The gap is that a **web-captured** subbie is never shown the URL: the token is minted at
capture (`provisionCapturedLead`) and delivered over WhatsApp on the **lead-form path only**.

So P4 is *surfacing a link that already exists*, not building one — which is why it is small.

⚠️ **It must not become a second sign-in door.** `NextStepsPanel` is already documented as
"the only door" for its own surface; a link shown on the done screen is a **bookmark**, not an
authentication step, and its copy must not imply otherwise.

**Open:** whether 90 days remains right once the same link also reveals merchant-level spending —
carried forward unresolved from the token-scoped review spec, and P5 makes it sharper, not softer.

---

## P2 — CIS into the auto pipeline

**The largest piece, and the one whose shape is NOT yet decided.** Recorded honestly rather than
guessed:

The pipeline's unit of work is a **batch**. `MAX_PIPELINE_STEPS_PER_BATCH` (27) counts claim rows
per batch; `PipelineStepName` is `"parse" | "categorise"` and the lease insert is keyed on it;
`nextStep` reads a `FileParseStatus[]` that comes from one batch's files. **CIS documents are
per-lead rows in a different table with no batch at all.** So this is not "add a third step kind" —
it is teaching the pipeline a unit of work it has no concept of.

**Two candidate shapes, to be chosen in P2's own spec after a proper read, not here:**

1. **A CIS run of its own**, with its own ceiling and its own claim scope, sharing `resumeBatch`'s
   safety machinery but not its batch identity.
2. **Extend a batch to carry CIS documents**, so one run covers everything a subbie sent.

⚠️ **Shape (2) touches `assessBatchForGrouping`**, which decides whether a batch may be
categorised, and whose contract is that **every file reconciled AND the chain joins**. A CIS
statement has no balance chain, so folding CIS files into a batch would either corrupt that
predicate or need it split. That is the single most likely place for this to go quietly wrong.

⚠️ **Cost is real and per-file:** one opus call at effort `high` per CIS statement. Twelve CIS
files is twelve more calls per walk, against a 300-step daily ceiling.

**What must NOT change:** categorisation still emits `Proposal` and never a claim; the
`Reconciled<T>` brand still gates entry to categorisation; the ±1p CIS deduction allowance stays
the only tolerance in the parse layer.

---

## P5 — sub-project C, live for the campaign

Follows the token-scoped review spec's design unchanged: `POST /api/dashboard/answers` takes an
ownership discriminant (`{kind:"session"}` | `{kind:"token", token}`), the lead id is resolved
**server-side** via `findLeadForUnexpiredToken` and never read from the body, and a token route
renders `ExpenseFormPage` plus the runner remainder unchanged.

**What this spec adds to it:**

- **It ships live**, per the override above — no flag defaulting closed.
- **It is the destination of P3's ending.** Once `categorised === "done"`, the screen offers
  "Review what we found" pointing at the token surface. That is the answer to "nothing happened".
- ⚠️ **Authorise stays session-gated.** Approving a real figure and firing a charge on a
  never-verified email is a different order of risk from reading proposals. The no-email goal is
  met for capture → upload → parse → review; exactly one sign-in remains, where money moves.

⚠️ **`account_prompt_shown` is still the denominator of the only surviving intent metric.** New
copy with no CTA must not be wired to it. With the gate moving for the campaign, whether that
metric remains interpretable at all is now a live question — flag it, do not silently keep
reporting it.

## Rejected, and why

⛔ **Adding `/upload` to `INTERNAL_ROUTE_PREFIXES`.** It would close the leak in one line and also
suppress the consent banner for a data subject. The existing list's justification is explicitly
about staff.

⛔ **A per-file retry on a failed parse.** Unchanged from PR #523: it fails identically, and
re-sending is a fresh irreversible disclosure to a third-party processor. Failure rows offer
re-upload.

⛔ **A percentage or a progress bar.** A spinner on the genuinely-claimed file is a state; a
fraction inside a file does not exist.

⛔ **The token on the calculator URL.** See the blast-radius argument above. Reversible in P4.

## Risks

| Risk | Mitigation |
| --- | --- |
| **P1 is read as "analytics regression"** | State plainly that `/upload` and `/estimate` are post-capture and were never acquisition measurement |
| A stale claim spins forever | Treat a claim past `PIPELINE_LEASE_TTL_MS` as absent, reusing the lease's own expiry predicate |
| P2 corrupts `assessBatchForGrouping` | Decide P2's shape in its own spec; a CIS statement has no balance chain and must never enter the chain check |
| The gate override is later mistaken for an oversight | Recorded above with the date, the owner and the declined alternative |
| The campaign measures a funnel nobody described | `signup-gate-position.md`'s pre-committed rule is superseded for C's window — say so before reading the batch |

## Open decisions

- ⚠️ **P2's shape** — CIS run of its own, or batches extended. Needs a proper read of the lease and
  ceiling accounting before recommending. **Not decided here on purpose.**
- ⚠️ **Does `/cookie-policy` gain a line** once P1 lands. Recommend factual addition, not a
  correction.
- ⚠️ **Is 90 days still right** for a token that now also opens merchant-level spending — carried
  forward, and sharpened by P5.
- ⚠️ **Is `account_prompt_shown` still interpretable** once the gate moves for the campaign.

## Testing

- **P1:** Pixel absent on a token route with consent granted; banner present; the two predicates
  asserted separately.
- **P3:** three groups, correct counts, failed never counted; spinner on the claimed index only;
  expired claim shows none; no percentage.
- **P4:** the link renders for a lead with a token and is absent without one; copy does not imply
  signing in.
- **P2:** per its own spec. At minimum, a CIS statement must never reach the balance-chain check.
- **P5:** both ownership proofs on the answers route, including that a body-supplied lead id is
  ignored in the token case; authorise still refuses without a session.
- **End to end:** [docs/document-intake-test-plan.md](../../document-intake-test-plan.md) —
  A7/A7b already describe the list; add a case for a CIS group and one for the ending.

## What this does not decide

- Whether authorise ever moves off a session (it does not, here).
- P2's internal shape.
- Whether the gate stays moved after the campaign — that returns to
  `signup-gate-position.md`'s measurement rule, which will need re-deriving against a changed
  funnel.
