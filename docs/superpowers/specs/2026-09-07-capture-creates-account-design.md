# Capture creates the account — Rich's page 3

**Date:** 2026-09-07
**Task:** Rich's email in the Gmail thread "Fwd:" (4 Sep 2026, cc James): "The third
page they put email and name, and phone - and doing this creates their account."
**Sibling work:** the landing page (his pages 1–2) shipped as PR #483, squash-merged
to `develop` as `577bd99` on 7 Sep 2026.

Third of eight pages in the funnel Rich specified. Pages 4–5 (CIS upload, then bank
and credit-card statements), 6 (personalised questions), 7 (refund plus the single
qualifying fee band) and 8 (the HMRC form page) are **not** in this spec.

## 1. The problem, stated accurately

A subbie who captures through the calculator today gets a `leads` row **and nothing
else**. Specifically, they get:

- no Supabase auth account — `createCustomerAccount` has exactly **one** call site,
  `lib/lead-form/intake.ts:251`, the Facebook lead-form path;
- no upload token — `getCisDocumentStore().createUploadLink` is likewise called only
  from that intake path;
- therefore no durable way back in, and no door onto the upload pages that Rich's
  pages 4–5 consist of.

`components/calculator/steps/DoneStep.tsx` already says this in a load-bearing
comment — "⚠️ THIS PATH HAS NO ACCOUNT YET, so it must not say the account already
exists" and "NOR IS THERE A 90-DAY LINK HERE" — and its only onward route is a
`/signup` CTA where the subbie retypes the email address we are already holding.

So Rich's instruction is not "build accounts". Self-serve account creation already
exists at `/signup` (`components/auth/SignupForm.tsx`, `signInWithOtp` with
`shouldCreateUser: true`), and `createCustomerAccount` is already written, idempotent
and in production use. The instruction is to stop making the web-capture path the one
route that skips it.

## 2. Three findings that shape the design

### 2.1 A session on a typed email address would open someone else's claim

Every customer session today is minted by clicking a link sent to the address
(`signInWithOtp`), so control of the mailbox is always proven first. `/dashboard`
holds the subbie's UTR, NI number, date of birth, address, bank details, parsed
statements and prepared SA100/SA103S, and `CUSTOMER_MFA_REQUIRED` is off by default,
so there is no second factor behind it.

`createCustomerAccount` treats "already exists" as **success**, and every Facebook and
imported lead already has a pre-created account. So a page 3 that signed the visitor
in on the strength of a typed address would be the first path granting a session
without proving the address — and typing a known subbie's email would open their
claim. **Decision (Gabriel, 7 Sep 2026): no session is minted at capture.** The
account is created, the funnel continues anonymously in the same browser, and getting
*into* the account still costs a click in the inbox.

### 2.2 Auth email is capped at 30/hour project-wide, shared with `/login`

`app/api/upload/sign-in-link/route.ts` states the rule already: "ON DEMAND, NEVER AT
INTAKE. Supabase magic links expire in about an hour and subbies reply in days." Half
of that reasoning does not transfer — at web capture the subbie *is* present, so a
link sent now could plausibly be tapped inside the hour — but the rate limit does.
GoTrue caps auth email at a measured 30/hour **project-wide** (see
`lib/auth/otp-error.ts`), and that budget is shared with `/login`, i.e. with staff
sign-in. A campaign pushing 40 captures in an hour would exhaust it and lock
everyone out, staff included.

**Decision (Gabriel, 7 Sep 2026): send no mail at capture.** Page 3 confirms the
account on screen; the already-wired on-demand button (`NextStepsPanel` calls
`/api/upload/sign-in-link`) mints a fresh link when the subbie actually wants in.
Zero auth email per capture, and the link is always fresh rather than an hour from
dead.

### 2.3 `createUploadLink` is not idempotent

Both implementations call `crypto.randomUUID()` on every invocation, and the Supabase
one **inserts a fresh `cis_documents` row** carrying that `upload_token` and its
`token_expires_at`. So a second call does not overwrite the first door, it adds one —
and the lifetime is `UPLOAD_TOKEN_TTL_HOURS` in `config/uploads.ts`, currently 2160
hours (90 days), so both doors stay open for a quarter of a year.

CLAUDE.md's rule for the tokenised flow is that "a second minted token would be a door
revocation does not close": `findLeadForUnexpiredToken` honours revocation, but
revoking one token says nothing about a second one on the same lead. Provisioning must
therefore mint at most once per lead.

## 3. Scope

**In:**

1. `lib/leads/provision.ts` — one function that creates the account and mints the
   token for a freshly captured lead.
2. `app/api/leads/route.ts` — call it after a successful insert.
3. `DoneStep.tsx` — copy and CTA for a path that now *does* have an account and a
   link, plus the rewrite of the comment asserting it does not.
4. `EstimatePanel.tsx` — same read; its line 136 comment reasons about account
   existence for the Facebook path.
5. `lib/privacy/erasure-map.ts` — its account entry attributes pre-creation to the
   Facebook automation, which stops being the whole truth.
6. CLAUDE.md's Lead Capture section — one line.

**Out, deliberately:**

- **No session at capture, and no change to the auth model** (§2.1).
- **No mail at capture** (§2.2).
- **No refactor of `lib/lead-form/intake.ts`.** Its ordering residue stays as
  documented — see §6.1 for why converging it is a follow-up rather than this change.
- **No consent-statement change.** `WEB_CONSENT_STATEMENT` already covers using the
  name, email and mobile "to calculate and confirm my CIS tax refund"; the account is
  the means of delivering exactly that service, not a new purpose. The statement text
  and its `version` are untouched.
- Pages 4–8, and credit-card statement intake.

## 4. Design

### 4.1 `provisionCapturedLead` — one function, after the save

```ts
// lib/leads/provision.ts
export interface ProvisionResult {
  /** True when an auth account now exists for this address — including one that
   *  already existed before this call. */
  account: boolean;
  /** The upload token, when one was minted. Absent when minting failed. */
  token?: string;
}

export async function provisionCapturedLead(input: {
  leadId: string;
  email: string;
  name: string;
}): Promise<ProvisionResult>;
```

It calls `createCustomerAccount(email, name)` and then
`getCisDocumentStore().createUploadLink(leadId)`, and **never throws** — see §4.3.

**Ordering is the reverse of the Facebook path, on purpose.** `intake.ts` creates the
account at line 251 and saves the lead at line 258, which is the documented cause of
the residue in `erasure-map.ts:129`: "a save failure leaves an `auth.users` row with
NO leads row at all… This entry matches on email, so an erasure request that starts
from a lead cannot find it — there is nothing to start from." Provisioning strictly
after a successful insert means a failed capture leaves nothing behind, so the web
path never contributes to that residue.

### 4.2 Provision once per inserted row — which is all "mint once" needs here

Page 3 provisions when, and only when, `save()` reports a successful insert
(`ok: true` with an `id`). That single condition is the whole rule.

**Corrected 7 Sep 2026, before implementation.** An earlier draft of this section
claimed the duplicate signal was what made minting idempotent — that `save()`
"distinguishes an insert from a duplicate (the `duplicateEvidenceRef` shape
`intake.ts` consumes)". That is true of the Facebook path and **false here**.
`duplicateEvidenceRef` fires on the `leads_consent_evidence_ref_key` violation, and
`consentEvidenceRef` is set only by the lead-form and cohort-import writers — the
`Lead` docstring says so in as many words ("Absent for web captures, where this row is
itself the record"), and `app/api/leads/route.ts` never sets it. So on this path
there is no duplicate branch to consume: **web capture has no dedupe at all**, and
every submission inserts a new row.

The invariant still holds, for a simpler reason than the one first given. Provisioning
per successful insert mints exactly **one token per `leads` row**, and "at most one
live token per lead" is the invariant CLAUDE.md's rule protects — revocation is defined
against a lead's doors, so two tokens on *one* lead is the case that breaks it. That
case cannot arise here.

It also means no lead→token lookup is needed. `CisDocumentStore` goes token→lead
(`findLeadForUnexpiredToken`), not lead→token, so the alternative would be a new store
method plus its in-memory stub to answer a question this rule never has to ask.

**What this does mean, stated plainly:** a subbie who captures twice through the web
form gets two `leads` rows, one account (idempotent, so the second capture reuses it)
and **two tokens, one per row**. Duplicate web leads are pre-existing behaviour that
this change does not introduce — but giving each of them a 90-day door is new. Each
door opens its own lead, so neither is a route into the other's data, and staff
revocation still works per lead. If duplicate captures turn out to be common in
practice, the fix is dedupe at capture, not a second rule here.

A lead captured **before** this change gains nothing from this path, since it is only
reached on insert. That is today's behaviour for those leads rather than a regression,
and it is separately fixable by backfill if it matters.

### 4.3 Provisioning failure must never fail the capture

`intake.ts:248` already sets the precedent — "NOT fatal if it fails. A lead with no
account can still upload through the token" — and the reverse holds too: a lead with
no token still reaches us, and staff can mint a link from the admin surface.

So `/api/leads` returns **201 on a saved lead regardless of what provisioning did**.
A lead is the thing the campaign paid for; losing it because GoTrue was rate-limited
or `getServiceSupabase()` was unconfigured would be strictly worse than a lead we have
to provision by hand. `createCustomerAccount` already returns
`{ ok: false, reason: "not_configured" | "failed" }` rather than throwing, which is
the shape this relies on.

The response gains the token when there is one, so the client can offer the upload
door immediately. It does **not** gain the account flag as anything the client
branches security on — see §4.4.

### 4.4 What page 3 tells the subbie

`DoneStep` moves from a `/signup` hand-off to a statement that the account exists,
plus the on-demand link button. Three constraints on the copy:

- It must not imply they are **signed in**, because they are not (§2.1).
- It may now promise the durable things this path finally has: the account, and the
  90-day link. The comment forbidding both gets rewritten, not deleted — the reason
  it existed (a screen must not promise an account that does not exist, or a link
  that was never minted) is what the new copy has to keep satisfying in the other
  direction.
- The calculator's own step/figure state is still **not** durable — `resume.ts` keeps
  it in `sessionStorage`, "gone when the tab closes" — so "your progress is saved"
  stays false and stays unsaid.

### 4.5 Docs of record

`erasure-map.ts`'s auth-account entry says "The Facebook lead-form automation
pre-creates this account at intake, before the subbie ever meets a signup form, so it
exists for every such lead". After this change, web captures create accounts too, and
the entry's `why` must say so. Two parts of it stay true and must not be softened:
the account is still referenced from nowhere in the schema, so deleting the lead row
still leaves it live; and the residue described in §4.1 still exists for the Facebook
path, which this change does not touch.

## 5. Tests

1. `lib/leads/provision.test.ts` — account created, token minted, both reported; an
   account that already exists still reports `account: true`; a `not_configured`
   service client returns `{ account: false }` without throwing; a failed mint returns
   no token without throwing.
2. `app/api/leads/route.test.ts` — a new capture provisions an account and a token and
   returns the token; a **duplicate** capture provisions neither; provisioning failure
   still returns **201**.
3. **Ordering** — a save that fails provisions nothing, so no `auth.users` row is
   created. This is the §4.1 guarantee and the one that distinguishes this path from
   `intake.ts`; asserted on call order, since the residue is invisible in the
   response.
4. `DoneStep.test.tsx` — asserts the account and link copy, and asserts the **absence**
   of any claim to be signed in.

Test 3 is the one worth writing first: it is the only assertion that fails if someone
later "tidies" the provisioning call up to sit beside the Facebook path's ordering.

## 6. Risks and follow-ups

### 6.1 Converging the Facebook path would fix its residue — as a separate change

`intake.ts` could call `provisionCapturedLead` and inherit the safe ordering, which
would close the orphan-`auth.users` residue outright. It is not done here because that
path also mints the token to *choose a WhatsApp destination* (`/estimate/<token>` with
a declared monthly pay, `/upload/<token>` without), so the call is load-bearing in a
way the web path's is not, and reordering it touches the live campaign intake. Worth
doing; worth doing on its own.

### 6.2 Every web capture now creates an auth account, including the ones that go cold

The Facebook path already accepts this — the erasure entry notes the account exists
"for every such lead — including the majority who never sign in or engage further".
This widens that population to web captures. It is the cost of Rich's instruction and
it is recorded in the erasure map rather than hidden; the mitigation is the erasure
mechanism that `docs/consent-withdrawal.md` still describes as unbuilt.

### 6.3 A 90-day door now exists for every new web lead

Previously only Facebook leads had one. Revocation already covers it
(`findLeadForUnexpiredToken` honours revoked tokens for both the CIS and
bank-statement doors), and §4.2's mint-once rule is what keeps revocation meaningful.
The audit note on `upload_link_generated` in `lib/admin/audit.ts` already describes
the leaked-link scope this widens.

### 6.4 What this unblocks

Minting the token at capture is what makes Rich's pages 4–5 reachable for a web lead
at all. Bank statements additionally already have `qb_sid` as an ownership proof
(minted at capture, functional, strictly necessary), so the token is what adds the CIS
door and what survives the tab closing.

### 6.5 `POST /api/leads` is public and now does two privileged writes — accepted, unmitigated

The route is unauthenticated, has **no rate limit and no captcha**, and each request now
performs two service-role writes: `auth.admin.createUser` and a `cis_documents` insert
whose 90-day token is returned to the caller. Recorded here rather than closed: **no
mitigation is added in this change.**

**Two thirds of this is pre-existing**, and saying otherwise would overstate the change:

- Anyone could already create an `auth.users` row for any address they liked, by typing it
  into `/signup` — which pins `shouldCreateUser: true` precisely so that it does.
- The bank-statement bucket was already writable by an anonymous visitor who worked the
  calculator and captured — `bank_statement_uploads` accepts a `qb_sid` session as its
  ownership proof, so no token was needed for that door either.

**What is genuinely new is two things**, and both are about the shape of the artefact
rather than its existence:

1. **Silent creation of email-confirmed rows for arbitrary addresses.** `/signup` sends a
   magic link, so the address owner learns immediately that something was done in their
   name and can ignore it. Provisioning at capture sends nothing at all (§2.2 — the
   30/hour cap shared with staff `/login`), and `createCustomerAccount` passes
   `email_confirm: true`, so the row lands looking settled with the owner never informed.
   The flag suppresses mail and nothing more — nothing in the app reads
   `email_confirmed_at` — but it is the line that would have to change first if anything
   ever started treating it as proof of ownership.
2. **A headless, 90-day, tab-independent credential for the CIS door, obtainable with one
   unauthenticated POST.** Previously a CIS upload link took an admin action, an ops step,
   or a Meta lead arriving through the intake automation. The bank-statement door's
   `qb_sid` alternative is a cookie in one browser and dies with the tab; this token is
   90 days (`UPLOAD_TOKEN_TTL_HOURS` = 2160) and works from anywhere. A scripted caller
   can mint one per POST, and §4.2's mint-once rule bounds it to one live token *per lead
   row*, not per attacker.

**Why it is accepted for now.** The writes are bounded by what the caller already supplies
— an address they typed and a lead row they created — so the abuse is junk rows and
tokens onto junk leads, not access to anyone else's data. `findLeadForUnexpiredToken`
scopes every token to its own lead, and revocation already covers both doors (§6.3).
GoTrue's own limits blunt the auth half, and provisioning is best-effort, so hitting them
degrades to leads with no account rather than to failed captures. The cost of a wrong
mitigation is also asymmetric: this route is the campaign's front door, and a captcha or
a limit tuned badly loses real leads, which is the failure this whole branch exists to
avoid.

**The mitigation if it is wanted** is rate limiting or a captcha **on this route** — not a
change to provisioning, which is downstream of the request being accepted. It is being
**surfaced to Gabriel** as a decision rather than taken here: the review that raised it
scoped it explicitly as record-don't-fix, and adding a limiter to the capture endpoint is
a product call about lead loss, not a code cleanup. Two things to watch for if it is left
open: `auth.users` growth that no cohort can explain, and `cis_documents` rows whose lead
never uploads anything.
