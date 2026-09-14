# One back press must not exile a subbie from their tokenised journey

**Date:** 2026-09-14
**Status:** approved, ready for an implementation plan
**Things task:** `Rework the post-upload waiting screen so it explains itself and hands the subbie on` (4ArhXKCsqu9cENsdRo6dyW, Quibo / Campaign 3 launch)

## The problem

A subbie who captures a lead is redirected to `/upload/<token>`, which is the tokenised
journey: upload, progress, questions. If they press the browser back arrow they land back
in the calculator, where `lib/calculator/resume.ts` resolves a post-capture `?step=capture`
to the in-flow `"cis"` step. The upload token is held in memory only and is deliberately
never persisted, so at that moment it is gone for good. They then upload through the
session door and finish on `components/calculator/steps/DoneStep.tsx`, which has no way
onward at all: its primary call to action is rendered by
`components/upload/ParseProgressList.tsx` and is guarded on holding a token, which that
surface never has.

James hit exactly this on 2026-09-11 and reported it as confusion about the page rather
than as a navigation fault: "im not sure what we are meant to do on this page", and of the
only control he could see, "i mean, not a yellow one".

## Evidence that the redirect itself is healthy

Two hypotheses were open: the capture redirect never fired, or it fired and he came back
out. The first is disproven.

- A live probe of staging capture, `POST https://staging.quibo.co.uk/api/leads`, answers
  `ok:true` with an `id`, `account:true` and a 36 character `token`. The condition
  `Calculator.tsx` gates the redirect on is therefore satisfied in the real environment.
- The client half is pinned by `components/Calculator.test.tsx` and is green.
- On quibo-test, James's lead holds a minted `upload_token`, his CIS arrival is stamped on
  `statements_received_at` with `submitted_at` still NULL, and his bank batch carries a
  non-NULL `session_id`. Since `app/upload/[token]/page.tsx` passes `kind: "token"` to both
  forms, a token-page upload would have left `session_id` NULL. His upload came through the
  in-flow session door.

Analytics cannot corroborate this and should not be relied on: the `events` table holds
exactly one `page_view` row in seven days, so it cannot show whether anyone reached
`/upload/<token>`.

## Scope

In scope: the dead end. Out of scope, each with a home that already owns it:

- Emailing a subbie when the parse finishes, which needs a transactional sender this repo
  does not have. `emails/` holds only Supabase auth templates and no sender library is
  present. Tracked as `Email a subbie when their statements have been read`.
- Setting `CASE_RESPONSE_TIME`, tracked on `L9hysLL7sf3DVhYG6Gh2xs`, which already owns
  that promise. This work ships with no timeframe.

## Design

### 1. Do not create the trap

`Calculator.tsx` navigates to the token page with `window.location.assign`. Change it to
`window.location.replace`, so the token page replaces the calculator's capture entry in
history. Back then leaves the post-capture flow and lands on the estimate screen rather
than re-entering the journey.

We deliberately do not bounce a back press forward again. A subbie who presses back and is
thrown forward concludes the back button is broken. Removing the trap is better than
springing it and recovering.

### 2. Make re-entry harmless

`resume.ts` resolves a post-capture `"capture"` request to `"cis"`. Change that target to
`"done"`.

This arm is reached only by someone whose restored URL says `capture` after they have
already captured, which is precisely a back press. The arm must keep refusing to re-enter
the capture form: `app/api/leads/route.ts` has no dedupe, so a second submit would create a
duplicate `leads` row, a duplicate `lead_captured` event and a duplicate Meta Pixel Lead
conversion, and would overwrite the stored lead id, orphaning the first lead from any later
upload. That property is preserved; only the destination changes.

The `"cis"` and `"upload"` arms are untouched. They resolve to themselves and are the
fallback path for a lead whose token minting failed, which genuinely needs them.

### 3. Give the ending a way onward

`DoneStep` gains a real ending, in two states.

On mount it probes `POST /api/upload/resume-target` with `{ leadId }` in the body. The
response is `{ hasToken: boolean }` and nothing else.

- `hasToken: true`. The primary action is an HTML form POST to `/upload/resume`, which
  answers `303 See Other` with the destination in the `Location` header. The browser
  follows it as a document navigation. The token therefore reaches the browser only as a
  redirect target: it never appears in a response body and never enters JavaScript.
- `hasToken: false`. There is no usable token for this lead, whether because minting
  failed, the link was revoked, it has expired, or the browser could not prove the pair.
  There is nothing to return to, so the sign-in link becomes the primary action, worded as
  the way in rather than left grey as though it were a recovery tool.
  `app/api/upload/sign-in-link/route.ts` already accepts a bare `leadId` and delivers to
  the address on file.

The status code matters. A 307 would preserve the method and re-POST to the destination.
`app/auth/signout/route.ts` already uses the 303 form and is the precedent to follow.

### 4. Hand off to the questions step

Auto-advance fires once, on the transition to `progress.categorised === "done"`, and only
forwards.

On `/upload/<token>` the destination already exists as a link in `ParseProgressList`, so
this only removes the need to click: show a brief "ready, taking you to your questions"
state, then navigate. The navigation stays a document navigation, because `/upload` is in
`CONSENT.CREDENTIAL_ROUTE_PREFIXES` so the Meta Pixel is suppressed on both ends, and a
soft navigation would carry a resident pixel onto a URL that is itself the credential.

On `DoneStep` it reuses the same door: the resume form carries an optional `to` field whose
only valid values are the literals `"page"` and `"questions"`. The destination URL is always
constructed server-side from the resolved token. Nothing the client sends is ever used to
build it, because a client-supplied redirect target is an open redirect.

Where `hasToken` is false there is nothing to advance to, and we do not auto-send email:
Supabase caps auth mail at 30 per hour project-wide, shared with `/login`, and an
unsolicited send is the wrong default.

### 5. New store method

`CisDocumentStore` has `findLeadForUnexpiredToken(token)` and no inverse. Add
`findActiveTokenForLead(leadId)` on both the memory and Supabase implementations.

It honours `revoked_at` and `token_expires_at`, and deliberately ignores `submitted_at`,
matching the existing sibling. A subbie who has already submitted is exactly the person
trying to get back in, so treating a spent token as absent would hide the journey from the
people who most need it.

### 6. Copy

Say that the AI is reading the statements now, and what happens next. Constraints, all
pre-existing:

- No "keep this tab open". It is false. The pipeline is entirely server-side, so closing
  the tab changes nothing, and polling is only how the screen learns.
- No percentage or progress bar. A file is parsed or it is not, so there is no fraction
  inside one, and a percentage would promise precision the pipeline cannot produce. The
  across-files count already renders and is the legitimate form.
- No timeframe, which has moved out of this work entirely.
- No promise of an email until the email task ships.
- No em dashes. `npm run check:no-em-dash` gates strings and JSX prose under `components/`
  as its own CI step.

## Security invariants

1. `leadId` travels only in a POST body, never in a URL. It is not an ownership proof, and
   a URL is read by the Meta Pixel on load.
2. The token exists only in a `Location` header. Never a response body, never JavaScript,
   never storage.
3. The probe answers `{ hasToken: false }` identically for an unknown lead, a `qb_sid` that
   does not match `leads.session_id`, a revoked token, an expired token and a lead with no
   token. `true` is therefore only ever returned to a caller that has already passed the
   pair check, and nothing about a given lead's existence is observable.
4. The redirect route applies the same pair check and, on any failure, redirects to the
   calculator without disclosing which condition failed.
5. Redirect destinations are built server-side from the resolved token, and `to` is a closed
   enum.

On the strength of the proof being reused: `lib/bank-statements/store.ts` already treats
`leadId` plus a matching `qb_sid` as door 1, and is candid that the cookie is soft
defence-in-depth on a write-only append path while "the leadId is the real secret". This
work returns a read credential on that same pair, which is a deliberate step up in what the
pair unlocks. It is still narrower than `/api/upload/sign-in-link`, which accepts a bare
`leadId`, though that one delivers out of band to the address on file. This trade was put to
Gabriel on 2026-09-14 and accepted.

## Error handling

If the probe fails for any reason, render the `hasToken: false` state. The screen degrades
to the sign-in link, never to nothing.

This is a deliberate departure from the rule `CaseProgress` and `ParseProgressList` follow,
where a failed read renders nothing. That rule exists so we never tell someone who uploaded
last week that we are waiting for their documents. Here the empty ending is the defect being
fixed, so an ending that works is strictly better than none.

## Testing

- `clamp-step.test.ts`: the post-capture `"capture"` arm resolves to `"done"`, the `"cis"`
  and `"upload"` arms are unchanged, and the function stays idempotent.
- `Calculator.test.tsx`: capture uses `replace`, not `assign`. This suite currently pins
  `assign`, so every test that asserted the old behaviour must be found and updated, not
  only the one that fails first.
- `findActiveTokenForLead`: revoked, expired, already submitted (still returned), and
  missing.
- Both routes: the 303 and its `Location`, rejection of a `to` outside the enum, and the
  five no-token cases being indistinguishable.
- `DoneStep`: both token states render a primary action.
- Auto-advance: fires exactly once on the transition, and never backwards.

Run the suite with the JSON reporter and assert `numFailedTestSuites`, because a suite that
crashes on import registers zero tests and still prints a green summary.

## Risks and open items

- The `replace` change alters history behaviour for every captured subbie, not only back
  pressers. It is one line and covered by tests, but it is the broadest-reaching change here.
- The probe adds one request per `DoneStep` mount. It is a boolean and cheap, and no rate
  limiting is proposed; revisit if that surface ever becomes reachable without capture.
- Naming: the global instructions changed on 2026-09-14 to require American English for code
  identifiers in every repo, which conflicts with this repo's British identifier rule. No
  identifier introduced here is dialect-sensitive, so this work does not touch it. Settle it
  separately, in one pass, never folded into a feature change.
