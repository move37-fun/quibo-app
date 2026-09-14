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

## The journey, end to end

Added 10 Sep 2026 after the sub-project list, because Gabriel asked for **one clear flow** rather
than five improvements to the existing one:

> Users upload documents, then AI parses them. In the table, they can expand groups to track the
> AI's progress and see each step. After parsing, guide them through questions about their
> documents. **Save the UTR and National Insurance form for last to help convert users.** The goal
> is to move users quickly from document upload to payment and receiving their PDF form.

| # | Step | Where | Asks for |
| --- | --- | --- | --- |
| 1 | One question, an estimate | calculator | monthly net pay |
| 2 | Capture | calculator | name, email, phone |
| 3 | **Redirect on Next** | → `/upload/<token>` | nothing |
| 4 | Upload everything | token page | CIS + bank + card files, **no identity** |
| 5 | Watch it being read | token page | nothing |
| 6 | Answer the questions | token page | spending detail |
| 7 | Pay | token page | card |
| 8 | **Identity, last** | prepare-return | UTR, NI, DOB, address, bank |
| 9 | The PDF | prepare-return | — |

⚠️ **STEP 8 IS ALREADY WHERE IT BELONGS, AND THAT IS THE USEFUL SURPRISE.** The dashboard path
already runs authorise → `prepare_return` → PDF, so identity already follows payment. The only
place identity is asked early is the **tokenised page**, whose `CisUploadForm` is identity-bearing
and spends the token. So "save UTR for last" is not a re-architecture; it is removing one anomaly.

⚠️ **What that anomaly costs to remove.** `POST /api/cis-documents/statements` — the files-only
CIS door that stamps `statements_received_at` and does NOT spend the token — is **session-only**
(`leadId` + `sessionId`), and its header states the omission was deliberate:

> There is no by-token variant on purpose: the tokenised page already has its own CIS form.

That rationale is precisely what step 4 retires, so a by-token variant is now the consistent
choice rather than a workaround. **Record it as a reversal with a reason, not as a gap someone
forgot to fill.**

⛔ **THE CARD ZONE LIVES ON THE DOOR THIS FLOW STOPS USING.**
`StatementUploadForm` sets `showCardZone = ownership.kind === "session"`, and the token route does
not read a `cardFiles` field at all. So redirecting at step 3 **removes the only surface that
accepts credit-card statements** unless the card zone moves to the token door in the same change.
This is load-bearing for "upload all required documents", not a nice-to-have.

⚠️ **The in-flow `cis` / `upload` steps STAY.** `provisionCapturedLead` is best-effort and never
throws, so a capture can return a lead id and no token — a real state, not a hypothetical. That
capture keeps the existing in-flow path. Removing those steps would turn a provisioning blip into
a dead end.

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
| Where the journey continues after capture | **Redirect to `/upload/<token>`** when Next is pressed |
| When identity (UTR / NI) is asked | **Last**, at prepare-return, after payment |
| Where credit-card statements are uploaded | **The token door too** — the card zone moves with the flow |
| What happens at the end | **Sub-project C** — the question cards on the token surface |
| When C goes live | **For the campaign** — the freeze is overridden, see below |
| Whether authorise stays session-gated | **No.** A one-time SMS code replaces it — designed, but ⏸️ **deferred past the campaign**, so the campaign ships token-only payment as an owned risk acceptance. See P5 |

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

## Decomposition: P1 → P4 → P5 → P3 → P2

| # | Sub-project | Depends on | Why separate |
| --- | --- | --- | --- |
| **P1** | Close the token-in-URL leak | nothing | A live privacy defect. Ships alone, fastest |
| **P4** | The tokenised page becomes the destination | **P1** | The flow itself: redirect, card zone, files-only CIS |
| **P5** | Sub-project C — questions on the token surface | **P1**, and **P4** to be useful | Carries the gate override and the campaign date |
| **P3** | Grouped, collapsible list with true per-file state | nothing | Pure surface over state that exists |
| **P2** | CIS into the auto pipeline | nothing technically | Structural. Its own spec |

⚠️ **THE ORDER IS SET BY A DATE, NOT BY SIZE.** The campaign launches **Mon 14 Sep 2026** and the
end-to-end flow was decided to be live for it, so **P4 and P5 together** carry a hard external
deadline none of the others has.

**P1 is first because both depend on it.** After P4, *every* captured lead has a token in their
address bar rather than only the lead-form path, so shipping P4 into a campaign with the leak open
would multiply the exposure at exactly the wrong moment.

⚠️ **P4 BEFORE P5, and the reverse is a trap.** P5 puts the question cards on the token surface;
P4 is what sends subbies there. Shipping P5 first would place the review step on a page the web
journey does not reach — working code, delivering nothing, and easy to mistake for done.

**P3 sits fourth despite being the most visible**, because it improves a screen the flow already
reaches: valuable, not blocking. **P2 sits last** — largest by a wide margin, shape undecided.
P3 ships with the CIS group present and honestly labelled, then P2 upgrades it in place.

⚠️ **If P1, P4 and P5 cannot all land by Friday 13 Sep**, the thing to revisit is *the flow going
live for the campaign* — **not** whether to ship onto an open leak, and **not** whether to ship P4
without the card zone. Say so early rather than discovering it on the Friday.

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

## P4 — the tokenised page becomes the destination

**Restated 10 Sep 2026.** P4 was "surface the durable link". Gabriel's flow makes it larger and
simpler at the same time: the tokenised page stops being a link we might show and becomes **where
the journey continues**.

**The page already exists** and renders `CaseProgress` and `ParseProgressList` today. A
web-captured subbie is simply never shown the URL — the token is minted at capture
(`provisionCapturedLead`) and delivered over WhatsApp on the **lead-form path only**.

**Four changes, and only the first is trivial:**

1. **Redirect on Next.** `onCaptured` already receives the token and deliberately discards it, so
   the routing itself is a few lines. ⚠️ Fall back to the existing in-flow `cis` step when the
   capture returns **no token** — provisioning is best-effort, so that path must keep working.
2. **The card zone moves to the token door.** `showCardZone` becomes true for the token ownership,
   and the token route learns to read `cardFiles`. Without this, "upload all required documents"
   is false and card statements have no door at all.
3. **A by-token variant of the files-only CIS door**, so CIS statements arrive without identity —
   stamping `statements_received_at`, never `submitted_at`, and **not spending the token**. See
   the reversal note in [The journey](#the-journey-end-to-end).
4. **The identity form moves off this page** to prepare-return, where the dashboard path already
   asks it.

⚠️ **It must not become a second sign-in door.** `NextStepsPanel` is documented as "the only door"
for its own surface; this page is where the subbie already *is*, not a place they authenticate.

⚠️ **The token now sees far more traffic.** Today only the lead-form/WhatsApp path puts one in an
address bar; after this, **every captured lead** has one. That multiplies the exposure P1 closes,
which is why P1 is a blocker here rather than a preference.

**Open:** whether 90 days remains right once the same link also reveals merchant-level spending —
and now payment. Sharpened, not softened, by P5.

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
- ⏸️ **DEFERRED PAST THE CAMPAIGN — 10 Sep 2026, Gabriel.** *"Let's not bother too much with the
  message code for now. We will launch the campaign and see what happens. Probably very few users
  will pay."*

  **So the campaign ships with token-only payment**, which is the risk acceptance the previous
  revision said needed a named owner. It has one: **Gabriel, 10 Sep 2026**, on the reasoning that
  payment volume during the campaign will be small enough that the exposure is bounded by the
  number of people who actually reach step 7.

  ⚠️ **WHAT IS BEING ACCEPTED, STATED SO IT CANNOT BE MISREMEMBERED AS AN OVERSIGHT:** until the
  code lands, anyone holding a forwarded `/upload/<token>` link can reach payment and, after it, a
  PDF carrying UTR, NI number, DOB, address and bank details. The design below is agreed; only its
  *timing* is deferred.

  ⚠️ **THE TRIGGER FOR BUILDING IT IS VOLUME, NOT A DATE.** "Very few users will pay" is the whole
  basis of the acceptance, so it stops holding the moment payments become routine. Revisit when
  `payments` carries its first handful of real rows — not at some later review that may never be
  scheduled.

  ⚠️ **It must not be quietly dropped.** Deferring a control whose justification is low volume, in
  a product built to grow that volume, is the exact shape of a gap nobody re-opens. Keep it in the
  plan as a real task, not a note.

- ✅ **THE DESIGN, AGREED AND READY TO BUILD WHEN THE TRIGGER FIRES: a one-time code to the
  captured phone, before authorise.**
  The reasoning and the alternatives that were declined are kept below, because the decision only
  makes sense with the risk it answers. Implementation notes:

  - **Built on `sendSmsMessage`** ([lib/whatsapp/send.ts](../../../lib/whatsapp/send.ts)), which
    already exists — so this is a code-and-verify layer over transport we ship, not a new
    integration.
  - ⛔ **SMS, NOT WhatsApp.** A WhatsApp OTP would need an approved template (a rejected name is
    burned for 30 days) and would sit behind `whatsapp_opt_in` and the STOP suppression record —
    so a subbie who once sent STOP could never pay. CLAUDE.md is explicit that **a WhatsApp
    refusal must never block an SMS**, and this is exactly that case.
  - ⛔ **THE CODE MUST NOT MINT A SUPABASE SESSION.** Using GoTrue's phone provider would issue
    one, and a session is precisely what this whole design avoids — it reopens the case-adoption
    path the token was chosen to sidestep. The code proves **possession for this token's payment
    step**, nothing more, and grants no dashboard access.
  - **Stored hashed, with an expiry and an attempt ceiling**, scoped to the lead. A plaintext code
    in the database is a credential at rest for a step that authorises money.
  - **Per-lead send throttle**, following the `leads.last_sign_in_link_sent_at` precedent from
    PR #522 — widening who can trigger an outbound message widens who can burn spend.
  - ⚠️ **Twilio numbers must be US1** (error 21663 is a From-number region mismatch), which the
    existing number already satisfies. Do not provision a GB number for this.

- ⛔ **THE DECISION THIS REPLACED, AND WHY IT WAS CONTESTED.** The token-scoped
  review spec drew its boundary here — *"exactly one sign-in remains, at the point money moves"* —
  and the end-to-end flow above puts **payment at step 7, on the token surface**. Both cannot
  stand. Stated rather than quietly resolved, because it is the only place in this design with a
  real loss attached.

  **What the boundary was protecting:** authorise approves a real tax figure, fires a charge, and
  leads to a PDF carrying UTR, NI number, DOB, address and bank details. A token in a URL is
  forwardable — by the subbie themselves, helpfully, with no attacker involved — so a token-only
  path means a forwarded link reaches money and a document full of identity.

  **Why the old argument does not transfer intact:** the sign-in requirement elsewhere exists to
  stop *case adoption* — a mistyped address matching someone else's verified email
  ([lib/live-questions/adopt.ts](../../../lib/live-questions/adopt.ts)). A token minted at this
  capture adopts nothing; it only ever opens the case it was minted for. So the risk is narrower
  than the rule that was written for it: it is **forwarding**, not impersonation.

  **Recommendation — a possession check that is not an email round-trip.** The phone number is
  captured at step 2 and Twilio is already wired, so a one-time code to that number before
  authorise proves possession of something the URL alone does not carry. It keeps Gabriel's goal
  (no email round-trip, fast to payment) while restoring a proof at the exact point money and
  identity appear. ⚠️ **It is NOT free:** an SMS/WhatsApp step is friction at the moment of
  payment, and `whatsapp_opt_in` / STOP suppression rules apply to the WhatsApp channel — a
  refusal there must never block an SMS.

  **Alternatives, declined 10 Sep 2026:** keeping the sign-in at authorise only (one email, at the
  end, where intent is highest) — declined because it reintroduces the email round-trip the flow
  exists to remove; and accepting token-only payment as a recorded risk acceptance — declined
  because a forwarded link would reach money and a PDF full of identity with nothing standing in
  the way.

  ⚠️ **What the OTP does NOT solve.** It proves possession of the phone **at the moment of
  payment**, so everything before step 7 — the uploaded statements, the merchant-level spending,
  the answers — remains reachable by anyone holding the link. That is the accepted residual risk,
  and it is the reason the 90-day TTL question below is now worth answering rather than carrying.

✅ **EVERY QUESTION IS ANSWERABLE WITH THE TOKEN — decided 10 Sep 2026 (Gabriel).** Including the
vehicle roster and motor method, the largest deduction this product produces.

⚠️ **The obstacle, and why the obvious solution is refused.** `vehicles.profile_id` and
`expense_method_locks.profile_id` are `NOT NULL` and keyed **per person** — deliberately, because
HMRC's method rule follows a vehicle across tax years and a lock is permanent evidence. A token
proves ownership of the **lead**, never the identity of the **person**. Resolving a profile from
the lead's email would put one subbie's vehicles and a permanent lock on a **stranger's** profile
whenever an address was mistyped at capture, and `createCustomerAccount` reports success for an
account that already existed — so that association is silent.

**Delivered instead by scoping to the lead and promoting on first verified adoption:** a nullable
`profile_id`, a new `lead_id`, a one-owner CHECK, and an idempotent promotion that **never
overwrites** a lock the profile already holds. Nothing a token-holder does can reach a stranger's
record, and per-person semantics resume exactly when identity is verified.

⚠️ **Bounded cost, recorded not solved:** a customer who pays by token and never signs in leaves
the lock lead-scoped, so a return next tax year under a new lead finds none. It cannot bite before
then, and the fix when it matters is to key the lookup on the UTR collected at prepare-return.

⚠️ **"Confirm answers" is `router.refresh()` and nothing else** — found live, 10 Sep 2026
([components/dashboard/ExpenseFormPage.tsx](../../../components/dashboard/ExpenseFormPage.tsx)).
The behaviour is deliberate — `FORM_COPY` is regulated and confirming the *form* must never read
as filing — but on a page with nothing outstanding it is a button that visibly does nothing when
pressed, and a tester reasonably read that as broken. **P5 owns the fix**, because P5 is what gives
the page somewhere to go: once a case is complete the primary action should carry the subbie on to
authorise rather than silently re-fetch. ⛔ **Do not "fix" it by relabelling.**

⛔ **THE "STILL BEING CHECKED" BUCKET HIDES EVERY QUESTION THE SUBBIE HAS TO ANSWER.**
Found live, 10 Sep 2026, from a DOM dump of a real case. **This is the highest-conversion-impact
defect in this document.**

`components/dashboard/ExpenseFormPage.tsx`:

```ts
const HELD_STATUSES: ReadonlySet<CardStatus> = new Set([
  "needs_answer",
  "needs_review",
]);
```

`needs_answer` means *the customer must answer this*. Those cards are filed under a heading that
says **"Still being checked"**, with helper text **"We've found these but can't include them yet.
They're not in the total above."** Both sentences describe **our** processing state. The screen
therefore tells the subbie to wait for something that is waiting for **them**.

**The observed case:** 19 proposals → **11 cards in the held bucket** (Tools & materials ×4,
Overnight stay ×3, Accountant, Phone, Boots & clothing, Vehicle costs), 4 excluded, **nothing
ready**, total **£0.00**. The only open card was the optional `additional_expenses`. The tester
concluded the parse had failed; it had completed perfectly.

⚠️ **The cards ARE answerable** — each held row renders a full, interactive `ExpenseCardView`
inside its `CollapsibleContent`, identical to an open card. They are merely **collapsed behind
copy that says not to bother**. So this is a copy-and-affordance defect, not a logic one, and the
fix is correspondingly cheap.

⛔ **AND THE ROWS DO NOT LOOK CLICKABLE.** Gabriel, 10 Sep 2026: *"These rows need to have hovered
states, active states, etc. I didn't even know they could be clicked!"* The DOM confirms it — the
trigger is a bare button carrying only layout classes:

```html
<button type="button" data-slot="collapsible-trigger"
  class="flex w-full items-center justify-between gap-4 text-left text-sm">
```

No hover background, no `cursor-pointer`, no `focus-visible` ring, no chevron, no rotation on
open. The **excluded** collapsible directly beneath it at least carries `underline
underline-offset-4`, so the one bucket that genuinely needs no action looks more interactive than
the eleven that do.

**P5 owns it. Minimum bar:**
- **Affordance:** hover and active background, `cursor-pointer`, a visible `focus-visible` ring,
  and a chevron that rotates on expand. Keyboard and pointer users both get a signal.
- **Copy:** cards that are `needs_answer` must read as *yours to answer* — a heading separate from
  the genuinely-held `needs_review`, and a count (*"3 things to check"*).
- **Default state:** `needs_answer` rows open rather than collapsed. Discoverability should not
  depend on curiosity.
- ⛔ **Do not merge the two statuses to solve it.** `needs_review` really is ours, and
  `heldTotalPence` sums over both by Rich's §6 design — merging them would put a customer
  obligation and an internal hold under one word again, which is the bug.

⚠️ **Related, same surface: the runner renders nothing here.** `runnerQuestions` filters out every
question any card *could* ask (`reachableQuestionIds` walks all cards, held ones included), so with
every card held, the remainder is empty and `LiveQuestionsFlow` is not rendered at all. That is
correct — the cards do cover them — but it means the held bucket is the **only** route to those
questions, which is what makes the copy defect above total rather than partial.

⛔ **A gating question can also stand alone, and that is separate.** `buildQuestions` takes an
early return when there is motor spend and no vehicle roster:

`buildQuestions` ([lib/live-questions/questions.ts](../../../lib/live-questions/questions.ts))
takes an **early return** when there is motor spend and no vehicle roster:

```ts
if (motorSpend && roster.length === 0) {
  questions.push({ id: rosterId, kind: "vehicle_roster", allowNone: false });
  return questions;          // nothing motor-related can be asked yet
}
```

That is **correct** — HMRC's rule is per vehicle, so the apportionment questions have nothing to
hang on until "which vehicles?" is answered, and asking out of order would show questions we may
withdraw. Verified against the live case: 19 proposals, three `motor_and_fuel` groups, no
`vehicle_roster` row in `live_question_answers` — so exactly one question was emitted.

⚠️ **What the screen showed instead:** one question, a collapsed *"Still being checked"* pile, and
a "Confirm answers" button that re-fetches and changes nothing. **Indistinguishable from a broken
page**, and the tester reasonably concluded the parse had failed when it had completed perfectly.

**P5 owns this**, and it is a copy-and-affordance fix, not a logic change:
- say that this question unlocks others — a count is enough (*"answer this to unlock 4 more"*);
- do not present a gating question as though it were the whole form;
- ⛔ **do not remove the early return.** It is load-bearing and documented; the defect is that the
  screen never explains it.

⚠️ **Nothing on the questions page says WHICH case it is showing.** Also found live: four test
leads under four aliases delivering to one inbox meant an older sign-in link opened an **empty**
case, and that screen — the `awaiting_processing` notice plus a lone turnover question — is
indistinguishable from a parsing failure. A real subbie with one address will rarely hit it, but
the page naming the documents it was built from would have turned a confusing hour into seconds.
Cheap, and it belongs with the surface P5 already touches.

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
| **An undelivered SMS blocks payment outright** | The OTP sits at the one step where failure costs revenue directly. Needs a resend, a visible "wrong number?" route, and ops visibility on send failures — a silent Twilio error here reads to the subbie as a broken product at the moment they were about to pay |
| The OTP quietly grows into a session | Asserted by test (P5). A session would reopen the case-adoption path the token design exists to avoid |
| A mistyped phone at capture is discovered only at payment | The number is captured at step 2 and not used again until step 7. Consider proving it earlier, or offering a correction path that does not lose the case |

## Open decisions

- ⚠️ **P2's shape** — CIS run of its own, or batches extended. Needs a proper read of the lease and
  ceiling accounting before recommending. **Not decided here on purpose.**
- ⚠️ **Does `/cookie-policy` gain a line** once P1 lands. Recommend factual addition, not a
  correction.
- ⚠️ **Is 90 days still right** for a token that now opens merchant-level spending, and is the
  entry point to payment? **Answer this rather than carry it again.** It has been deferred by two
  specs; the OTP covers the money step but nothing before it, so the TTL is now the only control
  on how long everything up to step 6 stays reachable from a forwarded link.
- ⚠️ **Is `account_prompt_shown` still interpretable** once the gate moves for the campaign.

## Testing

- **P1:** Pixel absent on a token route with consent granted; banner present; the two predicates
  asserted separately.
- **P3:** three groups, correct counts, failed never counted; spinner on the claimed index only;
  expired claim shows none; no percentage.
- **P4:** capture with a token redirects to `/upload/<token>`; capture **without** one falls back
  to the in-flow `cis` step and does not strand the subbie; the card zone renders on the token
  door and the token route stores `cardFiles`; the by-token CIS submission stamps
  `statements_received_at`, never `submitted_at`, and **does not spend the token**.
- **P2:** per its own spec. At minimum, a CIS statement must never reach the balance-chain check.
- **P5:** both ownership proofs on the answers route, including that a body-supplied lead id is
  ignored in the token case. For the OTP: authorise **refuses without a verified code**; a
  verified code **mints no Supabase session** (assert it, this is the invariant most likely to be
  broken by a later "improvement"); the code is stored hashed; attempts are capped; the send is
  throttled per lead; a WhatsApp STOP on that number **does not** block the SMS.
- **End to end:** [docs/document-intake-test-plan.md](../../document-intake-test-plan.md) —
  A7/A7b already describe the list; add a case for a CIS group and one for the ending.

## What this does not decide

- Whether authorise ever moves off a session (it does not, here).
- P2's internal shape.
- Whether the gate stays moved after the campaign — that returns to
  `signup-gate-position.md`'s measurement rule, which will need re-deriving against a changed
  funnel.
