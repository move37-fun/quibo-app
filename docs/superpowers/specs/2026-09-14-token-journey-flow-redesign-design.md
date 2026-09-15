# One journey behind one token: calculator to filed return

**Date:** 2026-09-14
**Status:** Approved (Gabriel, 2026-09-14). Not yet planned or implemented.
**Supersedes nothing.** Extends the journey rail shipped in #552 and reconsiders the resume door shipped in #553.

---

## Why

The customer journey is the product's only selling point, and today it is two
journeys that do not know about each other.

One lives in `components/Calculator.tsx` and rebuilds itself from
`sessionStorage["qb_calc_v2"]` plus a `?step=` query parameter. It needs no
token. The other lives behind `/upload/[token]` and is the one we actually want
people in. A subbie can sit in the first one indefinitely, which is the reported
symptom: "I can still see my previous session without using the tokenised URL."

Three structural faults follow from that split, and each of them is on the path
between a subbie and a paid return.

1. **The token-free journey exists at all.** `CALC_STEPS` still carries
   `cis`, `upload`, `done`, `file_help`, `box_guide`, `declaration` and
   `prepare_return`. Every one of those screens rebuilds from web storage and a
   persisted `leadId`, with no token anywhere.

2. **The same email forks the case in two.** `leads.email` has no unique
   constraint in any migration, `SupabaseLeadStore.save` performs a plain
   `.insert`, and `app/api/leads/route.ts` records in a comment that web capture
   has no dedupe. A second submission therefore creates a second `leads` row, a
   second `cis_documents` row and a second live 90 day token. The first token
   stays live but becomes unreachable, because `findActiveTokenForLead` takes
   only the most recently created one. Worse, `revokeUploadLink` is keyed on a
   single lead id, so revoking one lead leaves the twin's token open.

3. **The journey dead ends before the money.** Payment and the prepared return
   exist only behind a signed in dashboard session. The tokenised journey's last
   screen offers "email me a sign-in link" and stops. The subbie must leave the
   page, open their email, click a magic link and sign in, at exactly the moment
   we want to charge them.

## What we are building

One journey. It starts in the calculator, which does nothing but produce an
estimate and capture a lead, and it continues behind a token through documents,
AI review, questions, a watermarked preview, payment and the finished return.

Nothing after capture is reachable without a token.

---

## Decisions taken

These were put to Gabriel on 2026-09-14 and answered. They are settled inputs,
not open questions.

| Question | Decision |
| --- | --- |
| Returning subbie types the same email on a new device | **Send them their link** (amended 2026-09-15: to the mobile on file, not by email; see "How the link reaches them"). Never hand the journey over on a typed address. |
| How much does the token alone open | **Everything.** Questions, preview, payment and the finished return, with no sign-in anywhere. |
| Fate of the signed-in dashboard | **Keep both surfaces, sharing components.** |
| What the subbie sees before paying | **A watermarked PDF**, cleared by payment. |
| Parsing runs longer than they will wait | **Wait on the page, no email.** Tell them plainly they can close the tab and return on their link. |

Two further decisions were taken by the author because each has only one
defensible answer, and are recorded here so they are reviewable:

- **Identity is still collected after payment.** The watermarked preview is
  generated with the identity boxes blank. Every money box is filled, which is
  what proves the document is real; asking a subbie for their UTR and National
  Insurance number before they have committed buys nothing and costs trust. This
  preserves the 10 September decision that moved identity into
  `PrepareReturnForm`.
- **The watermark is a drawn stamp, not DRM.** See "Risks accepted" below.

---

## Architecture

### The split

`CALC_STEPS` reduces to:

```
input, result, vat, region, capture
```

Everything after `capture` is deleted rather than guarded. Guarding would leave
the screens reachable in principle and leave the restore machinery in place;
deleting them removes the category of bug.

A large amount of machinery exists only to serve those deleted steps and goes
with them:

- `PREPARE_PANES`, the `?pane=` parameter and `parsePane`.
- The `canLeave` veto in `use-step-url.ts`, whose only caller was
  `PrepareReturnForm`'s dirty state.
- The invariant that `clampStep` never returns `prepare_return`, along with most
  of `clampStep`, which reduces to roughly four rules: `input` is always
  legitimate, a gate token is honoured only when the rebuilt figures justify that
  gate, `result` requires an estimate, and `capture` requires an estimate.

`lib/calculator/resume.ts` loses `captured`, `leadId` and `accountReady`, leaving
`slug`, `figures`, `taxYear`, `region` and `showAdvanced`. The storage key bumps
to `qb_calc_v3`.

That last point is the substantive one rather than housekeeping. `leadId` in
`sessionStorage` is the credential that unlocks `/api/case/progress` and
`/api/upload/parse-status`, both of which accept a bare lead id from the request
body. Removing it from storage, and closing those routes (see "Hardening"),
is what actually ends the token-free journey.

### Back, refresh and leaving

These need no new handling, which is the point of the design.

`onCaptured` already navigates with `window.location.replace`, so the capture
entry is overwritten rather than stacked. Back from the token page therefore
lands on the estimate screen, not on a half-dead post-capture state. Pressing
Next returns the subbie to the capture form, where the deduplication in the next
section recognises the address and emails their link. One loop, no dead ends, and
no special case.

Inside the tokenised journey each step is a real URL served fresh, so Back,
refresh, a closed tab and a new device are all the same event: a GET for a step,
answered against server-side truth.

---

## One lead per email

`POST /api/leads` gains a lookup before its insert.

**Address not seen before.** Insert, provision, mint the token, redirect into the
journey. This is today's behaviour unchanged, and it is the common case, so the
happy path gains no friction.

**Address already known.** Do not insert. Reuse the existing lead. If its token is
live, send that link. If the token is expired or revoked, mint a fresh one **on
the same lead** and send that. Respond with a masked destination so the capture
screen can say: "You have already started. We have sent your link to the mobile
ending 123."

A lead is never created twice for one address, so the duplicate token, the
orphaned revocation and the split case history all cease to be reachable.

### Choosing the lead when duplicates already exist

Live data already contains duplicate addresses from the imported cohorts. The
lookup therefore takes the most recently created lead holding a live token, and
failing that the most recently created lead. This matches `findAdoptableCases`,
which already returns every matching row to a signed-in customer.

### Migration posture

**No unique index on `leads.email`, at least not in this change.** A blind unique
constraint would fail to create against existing duplicates. Instead:

- Deduplicate in the application, in `SupabaseLeadStore`.
- Add a plain, non-unique index on `lower(email)` for lookup speed.
- Run a one-off duplicate report and decide on a constraint separately, once the
  existing rows are understood.

### How the link reaches them

**AMENDED 2026-09-15, and the original was written on a false premise.** This
section first said we would send the link as a new transactional email, adding
that "delivery is already via SendGrid, so the channel exists even though the
template and the send path do not". That is wrong. SendGrid is Supabase's SMTP
provider for GoTrue auth mail; it is not something application code can call.
There is no mail SDK in `package.json`, no transport module in `lib/`, and no
mail environment key anywhere. All five templates in `emails/` are GoTrue auth
templates, rendered to static HTML and PATCHed onto the Supabase project, not
addressable from our code at all. **The product cannot currently send a non-auth
transactional email**, so "email them their link" was not a small build.

**We send it to the mobile on file instead**, by the channel that already
delivers this exact credential. `/upload/<token>` links reach Facebook-intake
leads over Twilio today, capture already collects the mobile alongside the
email, and the consent statement names the channel explicitly: "by phone, text,
WhatsApp or email". Service contact rests on Art. 6(1)(b) rather than on the
tick, and PECR bites only on marketing, so a subbie's own link back to their own
claim is squarely covered.

**Which link**, reusing the rule `lib/lead-form/intake.ts` already applies rather
than inventing a second one: `/estimate/<token>` when we hold a declared monthly
figure, `/upload/<token>` when we do not. Both are built from the SAME token by
`estimateLinkFor`, never a second one, because revocation is defined as closing
every door a token opens.

**WhatsApp needs an approved template.** A returning subbie has not messaged us,
so the 24-hour free-form window is closed and `sendWhatsAppTemplate` requires a
Meta-approved `contentSid`. A rejected submission burns the template name for 30
days. SMS needs no approval, so **SMS is the shipping channel** and an approved
WhatsApp template is a later upgrade behind the same send path.

**The WhatsApp consent guard does not gate SMS.** `whatsAppSendAllowed` refuses
only an explicit `false`, and a recorded decline on any matched row wins, but
that guard is WhatsApp-only: a WhatsApp refusal must never block an SMS. Note
the known gap this widens rather than creates: a STOP sent over SMS is still not
honoured.

The alternative of reusing the existing Supabase magic link is still rejected,
for the reasons first written here: it lands on `/dashboard` rather than on their
step, it reintroduces the sign-in break this design exists to delete, and auth
email is rate limited project-wide and shared with `/login`.

### Throttling

The returning branch sends a message from a route that is public, unauthenticated
and rate limited by nothing, so without a throttle the capture form becomes a way
to make a stranger's phone ring on demand. Copy the 10 minute throttle pattern
that `/api/upload/sign-in-link` already applies, including its posture of
returning the identical success body when throttled rather than a distinguishable
one.

⚠️ **Do not reuse the existing column.** It is `leads.last_sign_in_link_sent_at`
(not `sign_in_link_sent_at`, as this spec first wrote), and it means "when we last
sent a magic link". Throttling a different message on it would make both names
lie and would let one message type silently suppress the other. The return link
gets its own column.

### Accepted disclosure

This design reveals whether an address is known to Quibo: a first-timer continues
into the journey, a returner is told to check their email. The two cannot be made
indistinguishable without sending every first-timer to their inbox, which would
destroy the flow. The disclosure is that someone once used a CIS refund site.
Accepted deliberately by Gabriel on 2026-09-14.

---

## The stepped tokenised journey

### Route shape

```
/upload/[token]            -> redirects to the subbie's current step
/upload/[token]/cis        -> optional CIS statement upload
/upload/[token]/bank       -> bank and credit card statements
/upload/[token]/review     -> AI reading and categorisation
/upload/[token]/questions  -> the expense review surface (exists today)
/upload/[token]/return     -> watermarked preview, payment, finished return
```

One route segment per step. Server components, `force-dynamic`, no client step
state, no `sessionStorage`, no restore layer and no clamp function.

Two alternatives were rejected. A client step machine on a single page, and
mounting `Calculator.tsx` behind the token, would each drag `sessionStorage`, a
restore path and a clamp function back into the journey: precisely the pattern
being deleted. Server-routed steps need none of it, because the URL is the state
and the server owns the truth.

### Position

Position comes from `positionFromArtifacts`, which already returns the station
after the furthest station holding an artefact and is monotone by construction,
so a subbie refreshing can never watch the rail run backwards.

Two additions are required:

1. **A recorded skip for the optional CIS step.** Declining currently leaves no
   artefact, so a subbie who skips and then leaves is asked again on return. A
   nullable `cis_skipped_at` makes the decision durable, and the rail already has
   `passed_without_sending` to render it.
2. **A payment artefact** for the final station, so a paid return is not offered
   for payment again.

### Navigation rules

- A request for a step **ahead** of the subbie's position redirects to their
  actual step.
- A request for a step **behind** it is allowed. Adding another statement later
  is legitimate, and the rail already treats a skipped step as recoverable.
- An unknown, expired or revoked token behaves exactly as it does today, and the
  responses stay non-enumerating.

### The rail

The rail stays at six stations. It is a summary rather than navigation, it
shipped two days ago in #552, and advertising "Payment" as a seventh station
before the subbie reaches it trades conversion for an honesty we already deliver
in the copy.

---

## AI review

`/upload/[token]/review` promotes `ParseProgressList` from a panel into a step:
the AI disclosure, per-file states, the running counts, and a **Next that stays
disabled until categorisation reports done**. The current auto-advance via
`window.location.assign` is removed, because the subbie should press Next.

The "you can close this and come back on your link" message becomes load bearing
rather than decorative, given the decision not to send a ready email.

### Re-upload after a failed parse

The repository holds a deliberate rule that a failed parse is never re-run. The
requirement here is compatible with it: we are not re-running the same bytes, we
are accepting a **new file**. The review step therefore gets its own upload
control, which opens a new batch exactly as the bank step does.

### Explaining why a document failed

A failure already carries a reason. `FileParseStatus` includes
`{ kind: "failed"; reconCode: string | null; detail: string | null }`.

That reason is deliberately dropped by `lib/upload/parse-progress.ts`, which is a
documented privacy boundary carrying names and states only, with no path, no
recon code and no money.

**The boundary stays.** We add a mapping from recon code to a small fixed set of
customer-safe sentences, chosen from a closed list. `detail` is never echoed,
because it can contain raw statement content. An unrecognised code falls back to
generic guidance, so a new code can never leak through by default.

---

## Questions, preview, payment, finished return

`/upload/[token]/questions` exists and is unchanged except for a Next that
enables once the review surface reports no outstanding questions.

`/upload/[token]/return` is new and carries the close, in order:

1. The watermarked return, rendered from the confirmed figures with identity
   boxes blank.
2. The fee, from `bandedFeePence`.
3. `CardMandateForm`.
4. Authorise, running the existing `saveAuthorisation` and `chargeFilingFee`.
5. `DeclarationGate`.
6. `PrepareReturnForm`, collecting UTR, National Insurance number and date of
   birth.
7. `ReturnReadyView`, with the clean return.

### The invariant that protects the revenue

**The preview endpoint must be structurally incapable of emitting an unstamped
PDF.** Not a `draftStamp` option defaulting to true, which a later caller can
pass false to, but a separate function in which the stamp is unconditional, with
a test asserting that every page of a preview carries it.

This is cheap to build: `stampDraft(pages)` already exists in
`lib/filing/sa103s-pdf.ts` and is already applied to both the SA100 and the
SA103S halves.

### Gating

The preview must bypass the authorisation check that `/api/prepared-return`
enforces in dashboard mode, where a missing snapshot returns 409 "Please
authorise your figure first". It therefore needs its own gate: a token-resolved
lead, `PAPER_POST_FLOW_ENABLED`, and `EXPENSE_TAXONOMY_SIGNED_OFF`. The clean
return keeps the existing authorisation requirement untouched.

---

## Hardening

Deleting the calculator tail is necessary but not sufficient. Two routes accept a
bare `leadId` in the request body:

- `POST /api/case/progress`
- `POST /api/upload/parse-status`

The second concedes in its own comments that a valid lead id which is not yours
exposes that lead's file names and counts. Both should require either the token,
or a `leadId` whose `qb_sid` cookie matches `leads.session_id`, which is the
check `resolveResumeTarget` already performs.

### Retiring the resume door

With the capture form acting as the universal way back, these become redundant:

- `POST /upload/resume`
- `POST /api/upload/resume-target`
- `lib/upload/resume-target.ts`
- The "Pick up where you left off" button in `DoneStep`

They also depend on the `leadId` that section 1 removes from `sessionStorage`, so
they would stop functioning regardless. This code merged on 2026-09-14 in #553
and its constraint was accepted by Gabriel the same day, so retiring it is called
out explicitly rather than folded in silently. Approved 2026-09-14.

---

## Also fixed

`/estimate/[token]` renders `leads.declared_monthly_pay`, and web capture never
sets it: the field is absent from the `Lead` literal in `app/api/leads/route.ts`,
and only the lead-form path populates it. Every calculator-captured lead
therefore reaches an estimate page with nothing to show.

Setting `declaredMonthlyPay` at capture is a few lines and makes "show them how
much they may be owed" work when a subbie returns on their link, which is step 2
of the target flow.

---

## Flags and rollout

| Surface | Gate |
| --- | --- |
| Stepped tokenised routes | New `TOKEN_JOURNEY_STEPPED`, default off, so the stepped routes ship dark while the current single page keeps serving |
| Payment behind the token | Existing `BILLING_ENABLED` and `isBillingEligible` |
| Watermarked preview | Existing `PAPER_POST_FLOW_ENABLED` and `EXPENSE_TAXONOMY_SIGNED_OFF` |
| Questions surface | Existing `EXPENSE_TAXONOMY_SIGNED_OFF`, never `CUSTOMER_DASHBOARD_ENABLED` |

The dashboard stays mounted throughout and keeps sharing components with the
tokenised journey, as `ExpenseFormPage` and `deriveReviewSurface` already do. The
shared unit is a **whole step**, not just a form, so that one definition of each
step serves two mount points rather than two implementations drifting apart.

---

## Risks accepted

**The watermark is removable.** A drawn PDF stamp can be stripped by anyone with
Acrobat and the motivation. Making it genuinely permanent means rasterising every
page, which is awkward on the Cloudflare runtime and costs file size and
rendering time. The audience is subcontractors on phones and the fee is £49 or
£99, so the stamp is treated as a sales device rather than as digital rights
management. Accepted deliberately.

**A watermarked preview shows every figure.** A determined subbie could transcribe
roughly thirty boxes onto HMRC's own free forms rather than pay. This is the
direct cost of the strongest available proof that the product is real, and it was
chosen with that trade-off stated.

**Knowing an address is known.** See "Accepted disclosure" above.

---

## Open implementation risks

These are risks to the plan rather than open design questions. Each needs
checking during implementation, and none of them changes the shape above.

1. **`prepareSa103sReturn` may require identity fields.** The blank-identity
   preview assumes the figures can be assembled without a UTR, National Insurance
   number or date of birth. If the type or the function demands them, the preview
   needs its own assembly path, which is materially more work than reusing the
   existing one.

2. **The surrounding code is moving.** The rail, the expense review surface and
   the payment flow are all live and under active change, and PRs in this
   repository merge within minutes. Re-read every touched file immediately before
   editing it, and re-check any claim in this document that depends on current
   behaviour.

3. **End to end coverage.** The Playwright suite boots its own dev server with no
   Supabase, so covering the journey end to end needs stubs. Note also that a
   local `test:e2e` run will adopt whatever process already holds port 3000,
   including another project's dev server.

---

## Delivery order

This is too large for one implementation plan. It decomposes into four stages,
each independently shippable and independently valuable, in this order. Each gets
its own plan.

**Stage 1: close the leak.** Reduce `CALC_STEPS` to the five pre-capture steps,
bump resume storage to `qb_calc_v3`, delete the machinery that served the removed
steps, and close `/api/case/progress` and `/api/upload/parse-status` to bare lead
ids. Retire the resume door. Ships the reported bug fix on its own, and shrinks
the surface every later stage has to reason about.

Note the ordering constraint: this stage removes the calculator's own
post-capture screens, so the fallback path where provisioning returns a lead id
but no token has nowhere to land. That fallback is real, not hypothetical, since
`provisionCapturedLead` never throws. Stage 1 must therefore give it an
explicit destination rather than inheriting one.

**Stage 2: one lead per email.** Deduplicate at `POST /api/leads`, send the
existing journey's link to the mobile on file over the Twilio path that already
carries it, add the throttle column, build the "we have sent your link" capture
response, and set `declaredMonthlyPay` at capture. Delivers cross-device return
and fixes the duplicate token and orphaned revocation.

**Stage 3: the stepped journey.** The route shape, the position rules, the
recorded CIS skip, and the review step with its Next gate, its re-upload control
and its failure-reason mapping. Ships behind `TOKEN_JOURNEY_STEPPED`.

**Stage 4: the close.** `/upload/[token]/return`: watermarked preview, the fee,
the card mandate, authorise and charge, then declaration, identity and the clean
return. Carries the revenue invariant and the one unresolved implementation risk,
so it goes last where it has the most information behind it.

## Success criteria

1. No screen after lead capture is reachable without a token.
2. Submitting the same email address twice never creates a second lead, a second
   `cis_documents` row or a second token.
3. A subbie returning on any device, on any day, reaches the step their artefacts
   say they are on.
4. Back, refresh and closing the tab are indistinguishable from each other at
   every step of the tokenised journey.
5. A preview PDF cannot be produced without a watermark on every page.
6. A subbie can go from estimate to a paid, finished return without signing in
   once.
