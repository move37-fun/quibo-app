# Journey rail accuracy: split the document steps, make the rail navigable

**Date:** 2026-09-14
**Status:** approved design, ready for an implementation plan
**Origin:** four bug reports from Gabriel against the live journey, 14 Sep 2026

## The reports

1. On the CIS documents step a subbie can upload CIS statements **and** bank
   statements, but the next stop on the rail asks for bank documents. The two
   should be separated so the rail is accurate.
2. After submitting on that step there is no button to continue to the bank
   documents step. It reads as broken.
3. Clicking the Quibo mark in the navbar returns to the landing page, which
   shows the first calculator step, yet the rail still says "Questions" and the
   station cannot be clicked.
4. A hard refresh does not change that, and hand-editing the URL to
   `?step=upload` reaches the upload step with no token in the URL.

## What is actually happening

**Reports 1 and 2 are one problem: the page collapsed two stations into one.**
`app/upload/[token]/page.tsx` renders `CisStatementUploadForm` and
`StatementUploadForm` on a single page, while `lib/journey/stations.ts` models
`cis_documents` and `bank_documents` as two stations. There is no continue
control because there is nowhere to continue to: the bank form is further down
the same page. The rail is right and the page is wrong.

**Report 3 is the rail working as designed, on a surface that cannot act on
it.** The rail is driven by artefacts rather than by the page you are on, which
is the whole point of `positionFromArtifacts`: a subbie returning on their
upload link must not be told they are back at the estimate when they have
already sent twelve statements. `positionFromArtifacts` returns the station
*after* the furthest artefact, so once statements parse, every surface reports
`questions`, the calculator on `/` included. `JourneyRail` deliberately renders
no links, because a handler would be a function prop and
`test/no-function-props-from-server-components.test.ts` forbids those. So the
rail states a true fact and offers no way to act on it.

This is not a caching problem. `leadId` lives in `sessionStorage`, which
survives a hard refresh and is scoped per tab.

**Report 4 is the calculator's session door, left reachable.** `clampStep`
honours `?step=cis` and `?step=upload` when that tab's `sessionStorage` holds
`captured` and `leadId`. It is not an authentication hole: without a restorable
session the step floors to `input`. It is a journey problem. Since 10 Sep 2026
capture redirects every web subbie to `/upload/<token>`, which CLAUDE.md records
as retiring the session door for the web path, but the door was left open. A
subbie can therefore run a second upload journey against the same lead, sending
files through the session door while their token page shows nothing arrived.

## Decisions taken

| Question | Decision |
| --- | --- |
| Route shape for the document steps | Two pages: `/upload/[token]` becomes CIS only, `/upload/[token]/bank` is new |
| Fate of the calculator's `cis` / `upload` steps | Redirect into the token journey when a token exists; keep the door only for the no-token fallback |

Both were put to Gabriel on 14 Sep 2026 and answered as recorded here.

## Design

### 1. The token journey becomes two pages

`/upload/[token]` keeps its URL. Every minted link points there, and on live 46
of 47 links expired unused, so the cost of moving that URL would be paid by
exactly the cohort least likely to absorb it.

**`/upload/[token]` (changed): the CIS step.** Rail, `ParseProgressList`,
`CisStatementUploadForm`, then a control reading "Next: bank statements"
pointing at `/upload/[token]/bank`. `StatementUploadForm` is removed from this
page.

**`/upload/[token]/bank` (new): the bank step.** The same shell (glow, `Navbar`,
`Footer`), the same rail, the same `ParseProgressList`, and
`StatementUploadForm` with `ownership={{ kind: "token", token }}`.

Token status gating mirrors the existing page exactly:

- `not_found` calls `notFound()`, so a guessed token leaks nothing.
- `expired` renders the expired `MessagePanel`.
- `valid` **and** `used` both render the form. Single use is a property of the
  CIS submission, which carries UTR, NI number and date of birth and is claimed
  atomically. Bank statements are explicitly repeatable, one batch per account,
  which is the documented reason they live on this link at all. Gating the new
  page on `valid` alone would shut the door on precisely the subbie it was built
  for.

`CONSENT.CREDENTIAL_ROUTE_PREFIXES` matches on the `/upload` prefix, so the new
route inherits analytics suppression with no config change. A test pins that,
because the rule in `config/consent.ts` says a new tokenised route must join the
list and the only reason this one need not is the prefix match.

Two asymmetries, both deliberate:

- **The continue control on the CIS page is always present, never gated on a
  successful upload.** A subbie with no CIS statements to hand still has to
  reach the bank step. This is also what makes report 2 unhittable: the button
  is there before and after submitting, so there is no state in which the page
  ends without a route onward.
- **The bank page gets no onward button.** Its next station is `ai_review`,
  which is a wait rather than a task, and `ParseProgressList` already owns the
  "your questions are ready" CTA and knows when that is true. A second route
  onward would repeat the mistake the footnote sign-in line made before
  `NextStepsPanel` replaced it: two doors is worse than one.

### 2. Rail position on the token pages

All three token pages currently pass `positionFromArtifacts(artifacts)` alone.
Now that pages and stations are one to one, the page participates, exactly as
the calculator already does:

```
furthestPosition(pagePosition, positionFromArtifacts(artifacts))
```

with `pagePosition` being `cis_documents` on `/upload/[token]`,
`bank_documents` on `/upload/[token]/bank`, and `questions` on
`/upload/[token]/questions`.

`furthestPosition` takes the later of the two, so a subbie whose artefacts
already reach `questions` still sees `questions` current while standing on the
CIS page. That is correct and, unlike report 3, now actionable: the CIS station
renders as `done` or `passed_without_sending`, and the `questions` station
carries a link.

### 3. The rail becomes navigable

`JourneyRailModel` gains an optional navigation descriptor. It must be fully
serialisable, because `JourneyRail` is rendered both by Server Components and by
the client calculator, and a function prop would fail
`test/no-function-props-from-server-components.test.ts` at render time rather
than at type-check.

```ts
type JourneyStationNav =
  | { kind: "href"; href: string }
  | { kind: "resume"; to: "page" | "bank" | "questions"; leadId: string };
```

**On the token pages**, stations carry `{ kind: "href" }`. The token is already
in the URL, so a plain anchor discloses nothing new. This matches the existing
precedent in `components/upload/ParseProgressList.tsx`, which links to
`/upload/<token>/questions` with a plain `<a href>` rather than a `<Link>`.

**On the calculator**, stations carry `{ kind: "resume" }`, and `JourneyRail`
renders them as a small `<form method="post" action="/upload/resume">` with
hidden `to` and `leadId` inputs and the station label as the submit control.
`app/upload/resume/route.ts` already exists for this: it is a form POST, not a
fetch, precisely so the token travels only in the `Location` header of a 303 and
never reaches JavaScript. Its destination is built server-side from a fixed
allow-list, so there is no open redirect. One literal, `bank`, joins the
existing `page` and `questions`; anything unrecognised must keep falling back to
`page`.

This is what keeps report 3's fix honest. The rail goes on stating where the
case actually is, and the token stays out of `sessionStorage`, out of the DOM
and out of any URL the Meta Pixel could read.

**Which stations are linkable.** Only `cis_documents`, `bank_documents` and
`questions`, because only those have a page. `estimate`, `ai_review` and `form`
stay inert: the first is where the subbie already is, the second is a wait, and
the third lives behind the dashboard and payment.

`questions` is linked only once the position has reached `questions` or beyond.
`/upload/[token]/questions` 404s when `EXPENSE_TAXONOMY_SIGNED_OFF` is false,
and a rail that offers a link into a 404 is worse than a rail that offers none.
The two document stations are linkable in any state, since both steps are
optional and repeatable and landing on either early is harmless.

**Knowing whether a token exists.** On the calculator the resume form must
render only when a token really exists, or the POST 303s the subbie to `/` with
no explanation. `JourneyRailClient` already POSTs `/api/case/progress` with the
lead id in the body, so that route also returns `hasToken: boolean`, resolved
through `resolveResumeTarget`, which checks the `qb_sid` pairing.

Two properties hold. The token itself never crosses the wire, matching the
boolean-only contract `/api/upload/resume-target` already established. And the
addition is strictly narrower than what the route already answers: it returns
presence today for any well-formed lead uuid with no session check at all, so a
field gated on the cookie pairing discloses nothing new.

### 4. The session door

`clampStep` is not touched. It is pure, and its idempotence and its
"restore is a subset of reachable" property are worth more than folding an async
probe into it.

The decision moves to `Calculator`, which now holds `hasToken`. On a **restore**
into `cis` or `upload` (a cold load or a Back press, never an in-flow
transition) with a live token, it submits the resume form as a document
navigation, mirroring what `onCaptured` already does for the same reason: a soft
navigation would carry a resident `fbevents.js` onto a URL that is itself a
credential.

The probe is asynchronous, so those two steps render nothing until it resolves,
rather than flashing the session-door form at someone about to be redirected
away from it.

With no token the session door renders exactly as today. That is the fallback it
was built for: `provisionCapturedLead` is best effort and never throws, so a
capture can return a lead id and no token, and those subbies must keep an upload
route. The `file_help` "Send statements" CTA keeps working for that cohort, and
for a token holder it now leads into the token journey instead of a parallel
one.

Net effect on report 4: a hand-typed `?step=upload` lands the subbie in their
real journey rather than beside it.

### 5. Copy

- `/upload/[token]`: the h1 **stays** "Send us your CIS documents", and only the
  standfirst changes, dropping its mention of bank statements.

  ⚠️ **Corrected 14 Sep 2026, during implementation.** This spec originally said
  the h1 became "Send us your CIS statements". That is wrong and must not be
  restored. The rail's own `cis_documents` caption begins with the exact sentence
  "Send us your CIS statements", and the rail now renders directly above this
  heading, so an h1 with that wording gives `screen.getByText` two matching nodes
  and breaks the page's existing rail tests with "found multiple elements". The
  shipped wording is also the better one on its own merits: it matches the
  station label the reader can see immediately above it. The final review flagged
  the code as deviating from the spec; the code was right and the spec was wrong.

  The page's `description` metadata was corrected in the same pass. It still
  promised a UTR and National Insurance form, which left this page on 10 Sep
  2026, and CIS plus bank statements together, which this branch separated.
- `/upload/[token]/bank`: its own h1, naming bank and card statements, since
  that form carries a second drop zone for credit-card statements.
- `CisStatementUploadForm`'s received acknowledgement says the bank statements
  can be sent "just below", which stops being true once the pages split. That
  sentence becomes the continue control's job.

British English throughout. No em dashes: `npm run check:no-em-dash` is its own
CI step and fails the build.

### 6. Testing

New:

- `app/upload/[token]/bank/page.test.tsx`: all four token statuses, rail
  present, CIS form absent.
- A consent test pinning that `/upload/[token]/bank` is analytics-suppressed by
  the `/upload` prefix match.

Extended:

- `app/upload/[token]/page.test.tsx`: the bank form is gone, and the continue
  control is present both before and after a successful CIS upload.
- `lib/journey/stations.test.ts`: which stations carry a nav descriptor and in
  which states, that `questions` carries none before the position reaches it,
  and that the position maths is unchanged.
- `components/journey/JourneyRail.test.tsx`: an `href` station renders an
  anchor, a `resume` station renders a POST form with the right hidden inputs,
  and no function prop is introduced.
- `components/Calculator.test.tsx`: a restore into `?step=upload` with a token
  posts to `/upload/resume`; without one it renders the session door.
- `app/upload/resume/route.test.ts`: `to=bank` resolves to the bank page, and an
  unrecognised value still falls back to `page`.
- `app/api/case/progress/route.test.ts`: `hasToken` is present and the token
  itself is absent from the response.

Guards that must stay green:
`test/no-function-props-from-server-components.test.ts`,
`test/no-soft-nav-into-internal-routes.test.ts`, and `check:no-em-dash`.

## Risks

- **Live links keep working.** `/upload/<token>` is unchanged; the only
  behavioural difference for a returning subbie is that the bank form is one tap
  further on, reached by a control that is always present.
- **The `used` gate on the new page is load-bearing.** Getting it wrong shuts
  the bank door on every subbie who has already sent their CIS documents, which
  is the majority of the people the page exists for.
- **The no-token fallback must survive.** Closing the session door entirely was
  considered and rejected: a capture whose token mint failed would have no
  upload route at all.

## Out of scope

- Merging `cis_documents` and `bank_documents` into one station. It was
  considered and rejected: it contradicts the six-station map requested on
  11 Sep 2026, and it does not produce the continue control report 2 asks for.
- Any change to `positionFromArtifacts`, `hasArtifact` or the station copy. The
  rail's model is correct; only its navigability and the pages beneath it
  change.
- Making the rail clickable on `/dashboard`. The dashboard rides
  `CUSTOMER_DASHBOARD_ENABLED` and has its own routes, and nothing in these four
  reports touches it.
