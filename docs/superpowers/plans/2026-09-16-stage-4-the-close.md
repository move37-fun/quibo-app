# Stage 4: the close — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/upload/[token]/return` so a subbie goes from estimate to a paid, finished return without signing in once.

**Architecture:** One new server-rendered route segment, following the exact shape the other four step pages already use (flag gate, token resolve, artefact load, redirect guard, station visit, rail, body). Its stage is derived from durable server facts — a `return_authorizations` row, a `return_declarations` row — never from client step state, so back, refresh and closing the tab stay indistinguishable as they are at every other step. Four existing session-only routes learn a second ownership proof, reusing the discriminant `POST /api/dashboard/answers` already ships.

**Tech Stack:** Next.js 16 App Router (Server Components, `force-dynamic`), React 19, TypeScript strict, Vitest, Biome, Supabase, Stripe, pdf-lib, Cloudflare Workers via OpenNext.

**Spec:** `docs/superpowers/specs/2026-09-14-token-journey-flow-redesign-design.md` (Stage 4, delivery order line 488; success criteria 5 and 6).

## Global Constraints

Copied verbatim from the repo rules that bind every task here. A task's requirements implicitly include all of these.

- ⛔ **Never commit directly to `develop` or `main`** (hook-enforced). Never force-push. Never rewrite pushed history.
- ⛔ **Migrations must NOT be applied from a feature branch** — `supabase` is the shared test project and applying from a branch breaks the `develop` deploy. Write the migration file only.
- ⛔ **The upload token is a credential**: never log it, never put it in a response body it did not arrive in, never store it in client state or web storage.
- ⛔ **Never resolve a profile from a lead's never-verified email.** `createCustomerAccount` reports success for an existing account, so one mistyped address would bind a stranger's identity. The token path writes `profile_id NULL`, never a guessed profile.
- ⛔ **Non-enumeration**: every token outcome (live, unknown, expired, revoked, write-failed) must be indistinguishable to the caller on every route this plan touches.
- ⛔ **Never invent an authoritative tax figure.** No rate, band, percentage, HMRC box or sign-off gate may change in this plan. Only 2025/26 is signed off.
- ⛔ **Never re-derive a price at charge time.** `chargeFilingFee` uses the stored `amount_pence`; keep it that way.
- ⛔ **No em dashes (`—`) in user-facing copy** under `app/ components/ config/ emails/ lib/` (CI-enforced, `npm run check:no-em-dash`).
- ⛔ **British English prose, American English for code identifiers, unconditionally** (`npm run check:american-identifiers`). The table is `return_authorizations`; the column `authorised_at` was deliberately NOT renamed.
- ⛔ **Do not touch `lib/statement-parse/`.** No gate, tolerance or derived figure may change.
- ⚠️ **Passing any function to a Client Component from a Server Component throws React error #441.** A no-op arrow is still a function.
- ⚠️ **Base UI, not Radix**: polymorphism uses the `render` prop, never `asChild`.
- ⚠️ **Pre-PR gauntlet**: `npm test`, `npm run typecheck`, `npm run build`, `npm run check:american-identifiers`, `npm run check:no-em-dash`.

## Rulings taken before execution

Recorded because each resolves something the spec left open or got wrong, and each is reviewable.

**R1 — The preview uses `identifiers: "handwritten"`, but never its cover sheet.** The spec's open risk 1 ("`prepareSa103sReturn` may require identity fields") is resolved: `FilingPersonalDetails` is a discriminated union and the `"handwritten"` member carries no UTR, NI number, DOB or address, and the generator performs zero identity validation. But `drawCoverSheet` branches on the same discriminant to print `HANDWRITTEN_BLANKS_HEADING` and an eleven-item "Before you post it" checklist naming every box to fill in by hand. Shipping that to an unpaid subbie would instruct them how to file without paying. The preview therefore gets its own cover variant. **Cost if wrong:** a preview that reads like a handwriting pack, or a revenue leak.

**R2 — `"printed"` with empty strings is NOT an alternative preview mode.** `dateOfBirth: ""` throws in `dateCombDigits` (`lib/filing/sa103s-pdf.ts:256`). Any implementer tempted to "just blank the fields" will hit a 500 in production. Stated so nobody tries it.

**R3 — `stampDraft` and `draftStamp` are left exactly as they are.** They mean "layout pending sign-off", a different thing from "unpaid preview", and their trigger (`!SA103S_PDF_LAYOUT_SIGNED_OFF`) turns back on if layout sign-off is ever revoked. Stage 4 adds a separate, unconditional preview stamp rather than repurposing them. **Cost if wrong:** two stamps to keep in step; judged cheaper than conflating a revenue control with a layout disclaimer.

**R4 — The preview stamp is applied to the finished document, not mid-assembly.** `stampDraft` runs at `sa103s-pdf.ts:575`, before HMRC's guidance pages are removed (`:581`) and before `drawCoverSheet` inserts the cover at index 0 (`:584`), so the cover sheet comes out clean. Success criterion 5 is "a watermark on **every** page". The preview stamper therefore re-loads the produced bytes and stamps every page of the result. **Cost if wrong:** criterion 5 fails on exactly the page a subbie sees first.

**R5 — No seventh count in `loadCaseArtefacts`.** The spec asks for "a payment artefact for the final station". `loadCaseArtefacts` runs on every token page; the payment fact is needed by exactly one. The `form` station's rail state is already driven by `declarationCount`, which in the spec's own ordering happens after payment, so the rail is already correct without it. The return page reads `getAuthorizationStore().latestForLead(leadId)` directly instead. **Cost if wrong:** one extra query on the return page rather than on six pages; reversible in either direction.

**R6 — The return page must gate on outstanding questions, not on position.** `positionFromArtifacts` returns the station *after* the furthest passed and `questions` passes at `answerCount > 0`, so **one** answered question puts position at `form`. Today that is invisible because `stepPathFor("form")` is null. Giving `form` a path turns it into a redirect to the payment page for a subbie with eleven questions left. **Cost if wrong:** a subbie is asked to pay before their figure is complete, which is the single worst failure this product can have.

**R7 — `POST /api/return-declaration` is fixed here.** It currently takes `leadId` from the body with no session and no token check, and writes a legal attestation. Stage 4 makes it the gate between paying and receiving the clean return, so it cannot stay forgeable. Same discriminant as everything else. **Cost if wrong:** scope creep into a security fix; judged mandatory because this plan mounts that gate on an unauthenticated surface.

**R8 — The ownership discriminant is generalised, not copied.** `lib/live-questions/answer-ownership.ts` already defines exactly the right client-safe shape and parser. Stage 4 moves it to `lib/upload/case-ownership.ts` as `CaseOwnership`/`parseCaseOwnership` and leaves aliases behind, so the answers route is untouched and there is one parser rather than four. **Cost if wrong:** a rename to undo.

**R9 — `profile_id` becomes nullable on `return_authorizations`, meaning "asserted by the token-holder", never backfilled.** Exact precedent: `supabase/migrations/20260911090000_lead_scoped_answer_artefacts.sql:119` did this to `live_question_answers` for the identical reason, with the identical never-backfill rule because the table is append-only. `return_authorizations` is append-only too (trigger at `20260812100000_return_authorisations.sql:79`). **Cost if wrong:** an authorisation whose author cannot be named; mitigated by `lead_id` always being present.

**R10 — Stripe Customers are per-lead on the token path.** `createMandate` reuses a Customer via `store.customerForProfile(profileId)`. With no profile there is nothing to reuse, so the token branch creates a Customer carrying `leadId` in metadata. **Cost if wrong:** a subbie who later signs in and pays for a second tax year gets a second Stripe Customer. Accepted: the alternative is resolving a profile from an unverified email, which is forbidden.

**R11 — Delivery splits at Task 8.** Tasks 1 to 8 ship "the paid close" (preview, fee, mandate, authorise, charge) and are independently valuable: they carry the revenue. Tasks 9 to 11 ship "the finished return" (declaration, identity, clean return) and complete success criterion 6. If time runs out, stop after Task 8 and ship it.

---

## File Structure

**Created:**
- `supabase/migrations/20260916120000_return_authorizations_token_holder.sql` — `profile_id` nullable.
- `lib/upload/case-ownership.ts` — the generalised `CaseOwnership` discriminant and parser.
- `lib/recompute/case-figures.ts` — one definition of "assemble this lead's figure", used by both the dashboard questions page and the token return page.
- `lib/filing/preview-return.ts` — `fillPreviewReturnPdf`, the only way to produce a preview, with the stamp unconditional.
- `app/api/upload/return-preview/route.ts` — token-gated preview PDF.
- `app/upload/[token]/return/page.tsx` — the close.
- `components/upload/ReturnCloseBody.tsx` — the client half (preview frame, fee, mandate, authorise).
- Test files alongside each.

**Modified:**
- `lib/journey/stations.ts` — `stepPathFor("form")`.
- `lib/recompute/authorization-store.ts` — `profileId: string | null`.
- `lib/billing/mandate.ts` — `profileId: string | null`.
- `lib/filing/sa103s-pdf.ts` — `coverVariant` option.
- `app/api/dashboard/authorize/route.ts`, `app/api/billing/setup-intent/route.ts`, `app/api/return-declaration/route.ts`, `app/api/prepared-return/route.ts` — token ownership branch.
- `app/dashboard/questions/page.tsx` — use the extracted figure assembly.
- `app/upload/[token]/questions/page.tsx` — Next to the return step.
- `CLAUDE.md`, `.claude/rules/*`, `wrangler.jsonc`.

---

### Task 1: Make an authorisation attributable to a token-holder

**Files:**
- Create: `supabase/migrations/20260916120000_return_authorizations_token_holder.sql`
- Modify: `lib/recompute/authorization-store.ts` (`SaveAuthorizationInput.profileId`, `toRow`)
- Test: `lib/recompute/authorization-store.test.ts`

**Interfaces:**
- Produces: `SaveAuthorizationInput.profileId: string | null`. Every later task that authorises passes `null` on the token path.

- [ ] **Step 1: Write the migration**

Mirror `supabase/migrations/20260911090000_lead_scoped_answer_artefacts.sql:100-124` in both shape and reasoning. Read that file first.

```sql
-- return_authorizations: let the holder of an upload token authorise their own figure.
--
-- ⚠️ NO NEW COLUMN — this table is ALREADY lead-scoped (`lead_id not null` since
-- 20260812100000). Only the attribution half needs to relax.
--
-- `profile_id` is documented as "WHO authorised. The attributable half of the
-- evidence." NULL now means: authorised by whoever held the upload token minted
-- for `lead_id`, with no verified session behind it. That is an honest statement
-- of what we actually know, and it is the same shape `live_question_answers`
-- took on 11 Sep 2026 for the identical reason.
--
-- ⛔ NEVER BACKFILLED, not even on adoption. This table is append-only
-- (`return_authorisations_append_only` blocks UPDATE and DELETE), and stamping a
-- profile onto a row authorised before that identity was proved would be
-- manufacturing attribution after the fact — precisely the property the
-- append-only rule exists to protect.
--
-- `lead_id` stays `not null`, so every row remains attributable to a case even
-- when it is not attributable to a person.
alter table public.return_authorizations
  alter column profile_id drop not null;

comment on column public.return_authorizations.profile_id is
  'The verified profile that authorised this figure, or NULL when it was authorised by the holder of the upload token for lead_id. Never backfilled — the table is append-only.';
```

⚠️ The table is `return_authorizations` (American), renamed by `20260914120000_american_english_tables.sql:35`. A `return_authorisations` view exists for compatibility; do not target it.

- [ ] **Step 2: Write the failing test**

In `lib/recompute/authorization-store.test.ts`, add to the Supabase-store describe block:

```ts
it("writes profile_id NULL when the token-holder authorised", async () => {
  const inserted: Record<string, unknown>[] = [];
  const client = fakeClient({ onInsert: (row) => inserted.push(row) });
  const store = new SupabaseAuthorizationStore(client);

  await store.saveAuthorization({
    ...baseInput,
    profileId: null,
  });

  expect(inserted).toHaveLength(1);
  // Explicitly null, not absent: an absent key would take the column's
  // default, and there is none.
  expect(inserted[0]).toHaveProperty("profile_id", null);
});
```

Follow the existing fake-client convention in that file. ⚠️ Repo trap: fake Supabase clients here have discarded column names three times. Whatever fake you use must record the actual `insert()` payload, not merely that insert was called.

- [ ] **Step 3: Run it and watch it fail**

Run: `npx vitest run lib/recompute/authorization-store.test.ts --reporter=json`
Expected: FAIL — `profileId: null` is a type error against `profileId: string`.

⚠️ The PostToolUse quality hook typechecks every `.ts` edit, so you cannot sit in a red-typecheck state. Use the hook's error as this step's evidence and proceed.

- [ ] **Step 4: Widen the type**

In `lib/recompute/authorization-store.ts`, change `SaveAuthorizationInput.profileId` to `string | null` and document it:

```ts
  /**
   * WHO authorised. NULL when the holder of the upload token did, with no
   * verified session behind it — the same meaning `live_question_answers`
   * gives a null `profile_id`, and never backfilled for the same reason
   * (this table is append-only).
   */
  profileId: string | null;
```

`toRow` already spreads `profile_id: input.profileId`; confirm it passes the null through rather than coalescing it.

- [ ] **Step 5: Run the test and the suite**

Run: `npx vitest run lib/recompute --reporter=json`
Expected: PASS, and no other test in that directory newly fails.

- [ ] **Step 6: Mutation-check the new assertion**

Temporarily change `toRow` to `profile_id: input.profileId ?? ""`. Re-run. **Exactly the new test must fail.** Revert. Report the count in your report file; a reviewer will ask for it.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20260916120000_return_authorizations_token_holder.sql lib/recompute/authorization-store.ts lib/recompute/authorization-store.test.ts
git commit -m "feat(authorisation): let the holder of an upload token authorise their own figure"
```

---

### Task 2: One ownership discriminant for every token-capable route

**Files:**
- Create: `lib/upload/case-ownership.ts`, `lib/upload/case-ownership.test.ts`
- Modify: `lib/live-questions/answer-ownership.ts`

**Interfaces:**
- Produces: `CaseOwnership = { kind: "session"; leadId: string } | { kind: "token"; token: string }` and `parseCaseOwnership(value: unknown): CaseOwnership | null`. Tasks 3, 7, 9 and 10 all consume these.

- [ ] **Step 1: Move the definition**

Copy `lib/live-questions/answer-ownership.ts` verbatim into `lib/upload/case-ownership.ts`, renaming `AnswerOwnership` → `CaseOwnership`, `SessionAnswerOwnership` → `SessionCaseOwnership`, `TokenAnswerOwnership` → `TokenCaseOwnership`, `parseAnswerOwnership` → `parseCaseOwnership`.

Keep every comment, especially the two that carry the security reasoning: "NEITHER MEMBER IS A CREDENTIAL ON ITS OWN" and "⛔ NO `leadId` FIELD, AND ADDING ONE WOULD BE THE BUG". Update the opening line to say it describes every token-capable route rather than only `POST /api/dashboard/answers`, and list them.

⚠️ **Client-safe**: no `server-only`, no imports. Client components build these values.

- [ ] **Step 2: Leave aliases behind**

Replace the body of `lib/live-questions/answer-ownership.ts` with:

```ts
/**
 * Answer-route spelling of the shared case-ownership discriminant.
 *
 * MOVED 16 SEP 2026 to `lib/upload/case-ownership.ts`, because Stage 4 gave
 * three more routes the same two proofs and a second copy of the parser is
 * exactly how two ends of one wire drift apart. These aliases stay so the
 * answers route and its two client callers need no churn; they are the same
 * values, not a parallel definition.
 */
export type {
  CaseOwnership as AnswerOwnership,
  SessionCaseOwnership as SessionAnswerOwnership,
  TokenCaseOwnership as TokenAnswerOwnership,
} from "@/lib/upload/case-ownership";
export { parseCaseOwnership as parseAnswerOwnership } from "@/lib/upload/case-ownership";
```

- [ ] **Step 3: Move the tests and prove the alias is the same function**

Move the existing `parseAnswerOwnership` tests to `lib/upload/case-ownership.test.ts`, renaming the import. Then add, in the answers-side test file:

```ts
it("re-exports the shared parser rather than a copy of it", async () => {
  const { parseAnswerOwnership } = await import("./answer-ownership");
  const { parseCaseOwnership } = await import("@/lib/upload/case-ownership");
  // Identity, not equivalence: two parsers that merely agree today are the
  // drift this move exists to prevent.
  expect(parseAnswerOwnership).toBe(parseCaseOwnership);
});
```

Keep these cases in the moved suite, all of which exist today: a `token` body carrying a `leadId` must return `{ kind: "token", token }` with **no** `leadId` key; an empty-string token returns null; an unknown `kind` returns null; a non-object returns null.

- [ ] **Step 4: Run**

Run: `npx vitest run lib/upload/case-ownership.test.ts lib/live-questions --reporter=json`
Expected: PASS.

- [ ] **Step 5: Full typecheck**

Run: `npm run typecheck`
Expected: exit 0. Nothing outside these two files should need editing; if something does, you have renamed more than the plan asked.

- [ ] **Step 6: Commit**

```bash
git add lib/upload/case-ownership.ts lib/upload/case-ownership.test.ts lib/live-questions/answer-ownership.ts lib/live-questions/answer-ownership.test.ts
git commit -m "refactor(upload): one case-ownership discriminant for every token-capable route"
```

---

### Task 3: Authorise a figure from the upload token

**Files:**
- Modify: `app/api/dashboard/authorize/route.ts`
- Test: `app/api/dashboard/authorize/route.test.ts`

**Interfaces:**
- Consumes: `parseCaseOwnership` (Task 2), `SaveAuthorizationInput.profileId: string | null` (Task 1).
- Produces: `POST /api/dashboard/authorize` accepting `{ ownership: CaseOwnership, acknowledgedFlagCodes?: string[] }`, and still accepting the legacy `{ leadId }` body as a session claim.

Read the whole route first. It is the single most consequential route in the product: it snapshots the figure and takes the money.

- [ ] **Step 1: Write the failing tests**

Add a `describe("token ownership")` block asserting, each as its own test:

1. **Resolves the lead from the token, never from the body.** Post `{ ownership: { kind: "token", token: "tok_live" }, leadId: "lead-belonging-to-someone-else" }`. Assert the authorisation is saved against the lead the token resolves to. This is the load-bearing one: construct the wrong implementation (reading `body.leadId`) in your head and confirm this test fails against it.
2. **`profile_id` is null on the token branch.** Assert the `saveAuthorization` call received `profileId: null`.
3. **An unknown token 404s with `{ error: "not_found" }`**, identically to an expired one and to a live token whose lead has no tax year — no field distinguishes them.
4. **`CUSTOMER_DASHBOARD_ENABLED` does not gate the token branch.** With the dashboard flag false and `EXPENSE_TAXONOMY_SIGNED_OFF` true, a token authorisation still succeeds. ⛔ This mirrors the standing rule that the token questions page rides the taxonomy flag alone; riding the dashboard flag would take the campaign's own journey dark whenever the dashboard went dark.
5. **`questions_outstanding` still refuses on the token branch**, 409, same error string.
6. **`already_authorised` still refuses on the token branch**, 409.
7. **The session branch is unchanged**: every existing test in the file still passes untouched.

- [ ] **Step 2: Run and watch them fail**

Run: `npx vitest run app/api/dashboard/authorize --reporter=json`
Expected: the new block fails; the existing block passes.

- [ ] **Step 3: Implement the branch**

Structure it exactly like `app/api/dashboard/answers/route.ts:1002-1070`: parse the ownership, then `switch (ownership.kind)` exhaustively, resolving `leadId` and `profileId` per branch, and converge on the single existing body of work below.

```ts
// Which proof did the caller offer? A body with no `ownership` is the legacy
// dashboard shape and is read as a session claim, exactly as the answers route
// reads it, so no existing caller changes.
const ownership =
  parseCaseOwnership((body as { ownership?: unknown }).ownership) ??
  (typeof claimedLeadId === "string" && claimedLeadId.length > 0
    ? ({ kind: "session", leadId: claimedLeadId } as const)
    : null);
if (!ownership) {
  return NextResponse.json({ error: "bad_request" }, { status: 400 });
}

let leadId: string;
/** NULL on the token path — nobody's identity has been proved. */
let authorizedByProfileId: string | null;
let taxYear: string | null;
let taxRegion: TaxRegion | null;

switch (ownership.kind) {
  case "session": {
    // The dashboard flag gates THIS branch only, for the same reason the
    // answers route gates only its session branch: without it, "the dashboard
    // is dark" would hide the screens while any signed-in user with a matching
    // lead could still write a trigger-protected authorisation row.
    if (!CUSTOMER_DASHBOARD_ENABLED) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    const gate = await requireCustomerApiSession();
    if (gate.status === "signed-out") {
      return NextResponse.json({ error: "unauthorized" }, { status: 401 });
    }
    if (gate.status === "mfa-required") return gate.response;
    const cases = gate.profile.email
      ? await findAdoptableCases(gate.profile.email)
      : [];
    const selected = cases.find((c) => c.leadId === ownership.leadId);
    if (!selected) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    leadId = selected.leadId;
    authorizedByProfileId = gate.profile.id;
    taxYear = selected.taxYear;
    taxRegion = selected.taxRegion;
    break;
  }
  case "token": {
    // ⛔ The lead comes from the token and from nowhere else. A body-supplied
    // lead id here would be an attacker-chosen case with no check between it
    // and a row that snapshots a figure and triggers a charge.
    const resolved = await getCisDocumentStore().findLeadForUnexpiredToken(
      ownership.token,
    );
    // Unknown, expired and revoked all land here and are indistinguishable.
    if (!resolved) {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    leadId = resolved;
    authorizedByProfileId = null;
    const lead = await getLeadStore().taxContextFor(resolved);
    taxYear = lead?.taxYear ?? null;
    taxRegion = lead?.taxRegion ?? null;
    break;
  }
}
```

⚠️ `taxContextFor` may not exist. Check `lib/leads/store.ts` for an existing reader that returns the lead's `tax_year` and `tax_region`; the token questions page already resolves a tax year for the same purpose (`app/upload/[token]/questions/page.tsx`) — reuse whatever it uses rather than adding a store method. If you must add one, add a single narrow reader selecting only those two columns and say so in your report.

Everything after this switch — the tax-year refusal, `latestForLead` already-authorised check, statement loading, `applyAnswers`, `recomputeInputFromAnswers`, `recompute`, the second-check flags, `saveAuthorization`, `latestMandateForLead`, `chargeFilingFee`, the 201 response — is **unchanged** and must not be duplicated per branch. Pass `profileId: authorizedByProfileId` into `saveAuthorization`.

- [ ] **Step 4: Run**

Run: `npx vitest run app/api/dashboard/authorize --reporter=json`
Expected: PASS, both blocks.

- [ ] **Step 5: Mutation-check the two load-bearing assertions**

1. Change the token branch to `leadId = (body.leadId as string) ?? resolved`. Test 1 must fail. Revert.
2. Change `authorizedByProfileId = null` to `= "some-profile"`. Test 2 must fail. Revert.

Report both results.

- [ ] **Step 6: Commit**

```bash
git add app/api/dashboard/authorize/route.ts app/api/dashboard/authorize/route.test.ts
git commit -m "feat(authorisation): authorise a figure with the upload token, attributed to nobody"
```

---

### Task 4: Save a card mandate from the upload token

**Files:**
- Modify: `lib/billing/mandate.ts`, `app/api/billing/setup-intent/route.ts`
- Test: `lib/billing/mandate.test.ts`, `app/api/billing/setup-intent/route.test.ts`

**Interfaces:**
- Consumes: `parseCaseOwnership` (Task 2).
- Produces: `CreateMandateInput.profileId: string | null`; `POST /api/billing/setup-intent` accepting `{ ownership, claimPence }`.

- [ ] **Step 1: Write the failing tests**

In `lib/billing/mandate.test.ts`:

1. **With `profileId: null`, no Customer reuse is attempted.** Assert `store.customerForProfile` was **not called**, and a new Customer was created. Reusing by profile is meaningless with no profile, and calling it with null would be a lookup on a column where null means "many unrelated rows".
2. **The created Customer carries the lead id in metadata** so a Stripe-side human can trace it.
3. **With a `profileId`, behaviour is byte-for-byte what it is today** — the existing tests must pass untouched.

In `app/api/billing/setup-intent/route.test.ts`:

4. **Token branch resolves the lead from the token**, and a body `leadId` alongside it is ignored.
5. **Unknown/expired token → the same non-distinguishing refusal** the route already gives an unowned lead. ⚠️ Read the route's current refusal shape and match it exactly rather than inventing one; this route answered `401 { ok:false, error:"Unauthorized." }` for a missing session and 404 for an unowned lead, and the token branch must not leak which of "no such token" and "not your case" happened.
6. **The session branch is unchanged.**

- [ ] **Step 2: Run and watch them fail**

Run: `npx vitest run lib/billing/mandate app/api/billing/setup-intent --reporter=json`

- [ ] **Step 3: Widen `createMandate`**

```ts
  /**
   * The verified profile saving this card, or NULL when the holder of the
   * upload token is. With no profile there is no Customer to reuse, so the
   * token path mints one per lead — see the reuse branch below. Resolving a
   * profile from the lead's email instead is forbidden: `createCustomerAccount`
   * reports success for an existing account, so one mistyped address would
   * attach a stranger's card record to this claim.
   */
  profileId: string | null;
```

At the reuse site:

```ts
// No profile, no reuse: `customerForProfile(null)` would be a lookup against a
// column whose nulls belong to unrelated leads.
const existing = input.profileId
  ? await store.customerForProfile(input.profileId)
  : null;
```

Pass `profileId: input.profileId` through to `createCustomer` and `createSetupIntentForCustomer` metadata (both already take it; confirm they tolerate null, and if the Stripe metadata type demands a string, omit the key rather than sending `"null"`).

- [ ] **Step 4: Add the route branch**

Same `switch (ownership.kind)` shape as Task 3. Session branch unchanged. Token branch resolves via `findLeadForUnexpiredToken` and passes `profileId: null`.

⛔ The token branch must still gate on `isBillingEligible(cohort)` via the existing `createMandate` path. Do not add a second eligibility check and do not bypass the existing one.

- [ ] **Step 5: Run, then mutation-check**

Run: `npx vitest run lib/billing app/api/billing --reporter=json` — expect PASS.
Then change the reuse branch to `await store.customerForProfile(input.profileId as string)` unconditionally; test 1 must fail. Revert and report.

- [ ] **Step 6: Commit**

```bash
git add lib/billing/mandate.ts lib/billing/mandate.test.ts app/api/billing/setup-intent/route.ts app/api/billing/setup-intent/route.test.ts
git commit -m "feat(billing): save a card mandate from the upload token, with no profile to attach it to"
```

---

### Task 5: One definition of a case's figure

**Files:**
- Create: `lib/recompute/case-figures.ts`, `lib/recompute/case-figures.test.ts`
- Modify: `app/dashboard/questions/page.tsx` (replace the inline assembly with a call)

**Interfaces:**
- Produces:
```ts
export interface CaseFigureInput {
  proposals: readonly Proposal[];
  scopedAnswers: readonly StoredAnswer[];
  locks: readonly MethodLock[];
  knownVehicles: readonly Vehicle[];
  taxYear: string;
  region: TaxRegion;
}
export type CaseFigureOutcome =
  | { kind: "ready"; applied: AppliedAnswers; result: RecomputeResult; flags: readonly SecondCheckFlag[] }
  | { kind: "outstanding"; applied: AppliedAnswers }
  | { kind: "refused"; reason: string };
export function caseFigureFrom(input: CaseFigureInput): CaseFigureOutcome;
```
Tasks 7 and 8 consume `caseFigureFrom`.

**Why this task exists:** the assembly currently lives inline at `app/dashboard/questions/page.tsx:469-487`. The return page needs the identical figure. Two copies of "the number the customer authorises" is the one duplication this product cannot afford, and the spec says the shared unit is a whole step rather than a form.

- [ ] **Step 1: Read the existing assembly**

Read `app/dashboard/questions/page.tsx` from the `applyAnswers` call through to where `flags` is computed (`runSecondCheck(outcome.result, applied.confirmed)`). Copy its behaviour exactly, including the comment explaining why `scopedAnswers` and never the raw list is used, and the region fallback comment.

- [ ] **Step 2: Write the failing tests**

Cover, each as its own test:
1. `outstanding` when `applied.outstanding.length > 0`, and **no result is produced** in that case. (Assert the shape has no `result` key — a figure produced while questions are open is the failure mode this branch exists to prevent.)
2. `refused` when `recomputeInputFromAnswers` returns `!ok`, carrying the missing reason.
3. `refused` when `recompute` itself refuses.
4. `ready` carrying `result` and `flags` when everything is answered.
5. **Scoped answers are used, never the raw list.** Build a fixture where a stale answer would widen the claim and assert the figure matches the scoped reading. Construct the wrong implementation and confirm this fails against it.
6. A null region falls back to `DEFAULT_TAX_REGION`, matching today's behaviour.

- [ ] **Step 3: Run, watch them fail, implement, run again**

Run: `npx vitest run lib/recompute/case-figures --reporter=json`

- [ ] **Step 4: Cut the dashboard page over**

Replace the inline block in `app/dashboard/questions/page.tsx` with a `caseFigureFrom` call and a `switch` on the outcome. **Behaviour must not change.** Run the page's own tests and the full dashboard suite:

Run: `npx vitest run app/dashboard --reporter=json`
Expected: PASS with no test edited. If a dashboard test needs changing, you have changed behaviour — stop and report rather than editing the test.

- [ ] **Step 5: Commit**

```bash
git add lib/recompute/case-figures.ts lib/recompute/case-figures.test.ts app/dashboard/questions/page.tsx
git commit -m "refactor(recompute): one definition of the figure a customer authorises"
```

---

### Task 6: A preview PDF that cannot be produced unstamped

**Files:**
- Create: `lib/filing/preview-return.ts`, `lib/filing/preview-return.test.ts`
- Modify: `lib/filing/sa103s-pdf.ts` (`coverVariant` option, `drawCoverSheet`)
- Modify: `config/filing-copy.ts` or wherever cover copy constants live — find `HANDWRITTEN_BLANKS_HEADING` and add the preview strings beside it.

**Interfaces:**
- Produces: `export async function fillPreviewReturnPdf(prepared: PreparedReturn, templates: FilingTemplates): Promise<Uint8Array>` — **no options parameter**, so there is nothing a later caller can pass `false` to.

**This task carries success criterion 5.** Read rulings R1 to R4 before starting.

- [ ] **Step 1: Write the invariant test first**

```ts
it("stamps EVERY page of the preview, including the cover sheet", async () => {
  const bytes = await fillPreviewReturnPdf(preparedPreviewFixture, templates);
  const doc = await PDF.load(bytes);
  const pages = doc.getPages();
  expect(pages.length).toBeGreaterThan(1);

  // Text extraction, not a draw-call spy: the criterion is about the document a
  // subbie receives, and a spy would pass against a stamper that drew onto a
  // page the assembly later discarded — which is exactly how the existing
  // stampDraft misses the cover sheet.
  const perPage = await extractTextPerPage(bytes);
  expect(perPage).toHaveLength(pages.length);
  for (const [index, text] of perPage.entries()) {
    expect(text, `page ${index} carries no preview stamp`).toContain(
      PREVIEW_STAMP_TEXT,
    );
  }
});

it("has no way to ask for an unstamped preview", () => {
  // The signature is the guard: one argument list, no options object. If this
  // ever becomes `(prepared, templates, options)` the invariant has a hole.
  expect(fillPreviewReturnPdf).toHaveLength(2);
});
```

⚠️ If no text extractor exists in the repo, write the smallest one that reads a page's content stream for the stamp string, and put it in the test file rather than in `lib/`. Check `lib/filing/sa103s-pdf.test.ts` first — it already asserts on drawn output and may have a helper.

Also assert:
3. **The preview cover does not carry the handwriting instructions.** `expect(coverText).not.toContain(HANDWRITTEN_BLANKS_HEADING)` and not to contain the "Before you post it" checklist heading. This is the revenue hole from R1.
4. **Every money box is still filled.** Assert the SA103S boxes carry the figures from the fixture, so the preview is real enough to be worth paying for. A blank preview would pass tests 1 and 2 and sell nothing.
5. **Identity boxes are blank.** No UTR, no NI number, no date of birth anywhere in the extracted text.

- [ ] **Step 2: Run and watch them fail**

Run: `npx vitest run lib/filing/preview-return --reporter=json`
Expected: FAIL, module not found.

- [ ] **Step 3: Add the cover variant**

In `lib/filing/sa103s-pdf.ts`, extend `FillPdfOptions`:

```ts
  /**
   * Which cover sheet to print. "standard" is the post-it-yourself pack.
   * "preview" is the unpaid preview: it must NOT print the handwritten-blanks
   * callout or the "Before you post it" checklist, because both instruct the
   * reader to complete and file the document, which is precisely what an unpaid
   * preview must not tell them how to do.
   *
   * ⛔ THIS IS NOT THE STAMP CONTROL. The preview stamp lives in
   * `lib/filing/preview-return.ts` and is unconditional there. Do not add a
   * stamp option here.
   */
  coverVariant?: "standard" | "preview";
```

In `drawCoverSheet`, branch the title, the callout block and the checklist on `coverVariant === "preview"`, printing instead a short preview cover naming what the document is and that the figures are real. Keep "DO NOT POST THIS PAGE" — it is true of the cover in every variant.

Copy (British English, no em dashes, no instruction the screen cannot honour):

```ts
export const PREVIEW_COVER_TITLE = "Your tax return, ready to unlock";
export const PREVIEW_COVER_NOTICE =
  "This is a preview of the return we have prepared from your documents and your answers. Every figure in it is the real one. Your name, UTR, National Insurance number and date of birth are left blank until you unlock it, and the wording across each page comes off then too.";
export const PREVIEW_STAMP_TEXT = "PREVIEW: not for filing";
```

- [ ] **Step 4: Write `fillPreviewReturnPdf`**

```ts
/**
 * The ONLY way to produce a preview of a prepared return.
 *
 * ⛔ THE STAMP IS UNCONDITIONAL AND THIS FUNCTION TAKES NO OPTIONS. That is the
 * revenue invariant, stated as a signature rather than as a default: there is
 * no argument a later caller can pass to get an unstamped preview, so the only
 * way to produce one is to write a different function, which is a conscious act
 * a reviewer will see.
 *
 * ⚠️ STAMPED AFTER ASSEMBLY, ON PURPOSE. `stampDraft` stamps mid-assembly, at
 * sa103s-pdf.ts:575, which is BEFORE HMRC's guidance pages are removed and
 * BEFORE `drawCoverSheet` inserts the cover at index 0. Its cover sheet
 * therefore comes out clean. Success criterion 5 is "a watermark on every
 * page", so this re-loads the finished bytes and walks `getPages()`, which
 * cannot miss a page that exists.
 */
export async function fillPreviewReturnPdf(
  prepared: PreparedReturn,
  templates: FilingTemplates,
): Promise<Uint8Array> {
  const clean = await fillPreparedReturnPdf(prepared, templates, {
    overlayCoordinates: SA103S_PDF_LAYOUT_SIGNED_OFF,
    coverVariant: "preview",
  });

  const doc = await PDF.load(clean);
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const page of doc.getPages()) {
    const { width, height } = page.getSize();
    page.drawText(PREVIEW_STAMP_TEXT, {
      // Centred on each page's own box rather than at fixed coordinates: the
      // cover sheet is A4 and HMRC's pages are not all the same size, and a
      // stamp off the edge of a page is an unstamped page.
      x: width * 0.12,
      y: height * 0.45,
      size: 28,
      font,
      color: rgb(0.85, 0.1, 0.1),
      opacity: 0.3,
      rotate: degrees(45),
    });
  }
  return doc.save();
}
```

⚠️ Check how `sa103s-pdf.ts` imports pdf-lib (`PDF`, `rgb`, `degrees`, `StandardFonts`) and match it exactly. ⚠️ `enable_weak_ref` is already set for the Workers runtime; do not change compat flags.

- [ ] **Step 5: Run**

Run: `npx vitest run lib/filing --reporter=json`
Expected: PASS, and no existing `sa103s-pdf` test newly fails (`coverVariant` is optional and defaults to today's behaviour).

- [ ] **Step 6: Mutation-check the invariant**

1. Change the loop to `doc.getPages().slice(1)`. Test 1 must fail naming page 0. Revert.
2. Change `coverVariant: "preview"` to `"standard"`. Test 3 must fail. Revert.

Report both.

- [ ] **Step 7: Commit**

```bash
git add lib/filing/preview-return.ts lib/filing/preview-return.test.ts lib/filing/sa103s-pdf.ts
git commit -m "feat(filing): a preview return that cannot be produced without a stamp on every page"
```

---

### Task 7: The preview route

**Files:**
- Create: `app/api/upload/return-preview/route.ts`, `app/api/upload/return-preview/route.test.ts`

**Interfaces:**
- Consumes: `parseCaseOwnership` (T2), `caseFigureFrom` (T5), `fillPreviewReturnPdf` (T6).
- Produces: `POST /api/upload/return-preview` → `application/pdf`.

- [ ] **Step 1: Write the failing tests**

1. **A live token with a complete figure returns a PDF** with `content-type: application/pdf` and `content-disposition: inline` (inline, not attachment: this is shown, not downloaded).
2. **Unknown, expired and revoked tokens are indistinguishable** and none returns a PDF.
3. **Outstanding questions refuse**, and the refusal does not contain a figure.
4. **The flags gate**: with `PAPER_POST_FLOW_ENABLED` false, 404. With `EXPENSE_TAXONOMY_SIGNED_OFF` false, 404.
5. **The response body carries no identity.** Extract the PDF text and assert no UTR, NI number or date of birth appears. This is the same assertion as Task 6 test 5 but at the route boundary, where a future change to how `personal` is built would break it.
6. **The token never appears in the response body or headers.**

- [ ] **Step 2: Implement**

Gate order, matching every other token route: flags → parse body → resolve token → load figure → refuse or render.

Build `personal` as `{ identifiers: "handwritten", fullName, businessDescription, taxYear, region }`. Take `fullName` from the lead (it is already on the estimate surface); if the lead has no name, pass an empty string rather than a placeholder — `drawTextField` skips falsy lines, so the box is simply blank.

⛔ Do not call `/api/prepared-return`. That route always builds `identifiers: "printed"` and validates full identity, so it cannot serve a preview.

- [ ] **Step 3: Run, mutation-check test 2, commit**

Run: `npx vitest run app/api/upload/return-preview --reporter=json`
Mutation: make the expired branch return a distinct status; test 2 must fail. Revert, report.

```bash
git add "app/api/upload/return-preview"
git commit -m "feat(upload): show the return we have prepared, stamped, behind the upload token"
```

---

### Task 8: The close page

**Files:**
- Create: `app/upload/[token]/return/page.tsx`, `app/upload/[token]/return/page.test.tsx`, `components/upload/ReturnCloseBody.tsx` (+ test)
- Modify: `lib/journey/stations.ts` (`stepPathFor("form")`), `lib/journey/stations.test.ts`

**Interfaces:**
- Consumes: everything above.
- Produces: `stepPathFor("form", token, { stepped: true }) === "/upload/<token>/return"`.

- [ ] **Step 1: Give `form` a path**

```ts
      case "form":
        // Stage 4's close. Null while the stepped journey is off, exactly like
        // `ai_review`: the route exists in the tree either way and only the flag
        // decides whether it answers, so advertising it unstepped would link to
        // a 404.
        return options.stepped ? `/upload/${t}/return` : null;
```

Add to `lib/journey/stations.test.ts`: `form` resolves to `/upload/<token>/return` stepped and null unstepped, and the token is percent-encoded.

⚠️ `app/upload/[token]/page.tsx:74-77` falls back to `/questions` when `stepPathFor(position)` is null and carries a comment saying `form` "has no page yet". That comment is now false. Update it, and keep the fallback: it is still reached when the flag is off.

- [ ] **Step 2: Write the page's failing tests**

⛔ **Test R6 first, before anything else.** It is the trap this task exists to avoid:

```ts
it("sends a subbie with questions still open back to the questions step", async () => {
  // ⛔ THE TRAP. `positionFromArtifacts` returns the station AFTER the furthest
  // passed, and `questions` passes at answerCount > 0. So ONE answered question
  // puts position at `form` and the redirector sends them here — with eleven
  // questions outstanding and a card form in front of them. Position is not
  // evidence the figure is finished; only the figure is.
  const page = await ReturnStepPage({ params: tokenWithOneAnswerOfTwelve });
  expect(redirectSpy).toHaveBeenCalledWith(`/upload/${token}/questions`);
});
```

Then:
2. 404s when `TOKEN_JOURNEY_STEPPED` is off.
3. 404s when `PAPER_POST_FLOW_ENABLED` or `EXPENSE_TAXONOMY_SIGNED_OFF` is off.
4. Unknown token `notFound()`s; expired token renders the expiry screen with a pressable `/contact` link and the real `UPLOAD_TOKEN_TTL_DAYS`.
5. **Records a `form` station visit only for a request it actually serves** — below the redirect check, never above it. (This has been fixed three times on other step pages; do not reintroduce it.)
6. Renders the rail with `form` current.
7. **Already-authorised renders the paid state**, not a second card form or a second charge control.
8. **Needs a card**: renders `CardMandateForm` and no authorise control, matching `AuthorizationFlow`'s own ordering.
9. **Has a mandate**: renders the fee from the saved mandate (`feeToShowPence`), never a re-derived one.

- [ ] **Step 3: Build the page**

Copy the skeleton of `app/upload/[token]/review/page.tsx` exactly: `dynamic = "force-dynamic"`, `robots: { index: false, follow: false }`, flag gate first, `resolveToken`, `findLeadForUnexpiredToken`, `loadCaseArtefacts`, `redirectTargetForStep("form", position, token)`, then `recordStationVisit(leadId, "form")` **below** the guard, then the rail via `journeyStationsFrom(..., furthestPosition("form", position), { formReachable: PAPER_POST_FLOW_ENABLED, stepped: true, nav: { kind: "token", token, here: "form" } })`.

Then, before rendering any body:

```ts
// ⛔ POSITION IS NOT ENOUGH — see the test above. `form` is reachable with one
// answered question, so the figure itself is the gate.
const figure = caseFigureFrom(/* … */);
if (figure.kind === "outstanding") {
  redirect(`/upload/${encodeURIComponent(token)}/questions`);
}
```

Server-derive the stage:

```ts
const authorized = await getAuthorizationStore().latestForLead(leadId);
const mandate = await getPaymentStore().latestMandateForLead(leadId);
const cohort = await resolveCohortForLead(leadId);
// One read, two answers, exactly as the dashboard questions page does it.
const needsCard = isBillingEligible(cohort) && mandate === null;
const savedFeePence = feeToShowPence(cohort, mandate?.amountPence);
```

⚠️ `resolveCohortForLead` **writes** the cohort the first time it is called. Today that happens only on the signed-in questions page. This page becomes a second place a lead is first priced, which is correct (it is the moment they are about to pay) but must be stated in a comment, because a reader will otherwise assume a read.

Pass the derived facts to `ReturnCloseBody` as plain data. ⛔ **No functions across the boundary** (React #441).

- [ ] **Step 4: Build `ReturnCloseBody`**

A client component holding only what genuinely needs the client: the preview frame (fetches `/api/upload/return-preview` and renders the PDF), `CardMandateForm`, and the authorise button posting `{ ownership: { kind: "token", token }, acknowledgedFlagCodes }` to `/api/dashboard/authorize`.

Mirror `AuthorizationFlow`'s branch order exactly — done, needs-card, flagged, default — and reuse `AuthorizationSummary` rather than writing a second summary. If `AuthorizationFlow` can be reused wholesale by giving it an `ownership` prop instead of building a second component, **do that instead and say so in your report**: one definition of the authorise step serving both mount points is what the spec asks for, and this plan names a new component only because the session-shaped props may not factor cleanly. Decide from the code, not from this sentence.

Copy requirements: name the fee with its trigger, in step with `NextStepsPanel` and `app/terms/page.tsx` ("once we hand you your completed return to file with HMRC"). No em dashes. Every instruction must be actionable on the screen that shows it.

- [ ] **Step 5: Run, mutation-check the R6 gate, commit**

Run: `npx vitest run "app/upload/[token]/return" components/upload/ReturnCloseBody lib/journey --reporter=json`
Mutation: remove the `outstanding` redirect. The R6 test must fail. Revert, report.

```bash
git add "app/upload/[token]/return" components/upload/ReturnCloseBody.tsx components/upload/ReturnCloseBody.test.tsx lib/journey/stations.ts lib/journey/stations.test.ts "app/upload/[token]/page.tsx"
git commit -m "feat(upload): the close — preview the return, save a card and authorise, all on the link"
```

**⏸ SHIPPABLE HERE.** Tasks 1 to 8 are "the paid close" and carry the revenue. If time has run out, stop, run the full gauntlet, and open the PR.

---

### Task 9: Declaration and the finished return, behind the token

**Files:**
- Modify: `app/api/return-declaration/route.ts` (+ test), `app/api/prepared-return/route.ts` (+ test)

**Interfaces:**
- Consumes: `parseCaseOwnership`.
- Produces: both routes accepting the token proof.

- [ ] **Step 1: Close the unauthenticated declaration write**

⛔ **Security fix (R7).** `POST /api/return-declaration` currently reads `leadId` straight from the body with no session and no token check, and writes a row asserting "I confirm this return is accurate and I am personally responsible". That is forgeable for any lead id.

Tests first:
1. A body with a bare `leadId` and no ownership is **refused**, where today it succeeds.
2. The token branch resolves the lead from the token and ignores a body `leadId`.
3. The session branch requires a session and re-derives ownership via `findAdoptableCases`.
4. Unknown and expired tokens are indistinguishable.

⚠️ **Check for existing callers before changing the contract.** `DeclarationGate` posts `{ confirmations, leadId, product, source }`. Every mounter must be updated in the same commit or the dashboard declaration breaks. Grep `return-declaration` and `DeclarationGate` and list what you found in your report.

- [ ] **Step 2: Add the token branch to `/api/prepared-return`**

Its only ownership proof today is `getCurrentProfile()`. Add the token branch resolving the lead, then reading the authorisation snapshot with the same `latestForLead` call the session branch uses. The 409 "Please authorise your figure first" must behave identically on both branches.

⛔ Everything else about that route is unchanged: the full identity validation, the turnover limit, the loss refusal, the region gate, the tax-year gate. A token does not relax a single one of them.

- [ ] **Step 3: Run both suites, mutation-check test 1 of step 1, commit**

```bash
git add app/api/return-declaration app/api/prepared-return
git commit -m "fix(filing): stop anyone declaring a return for any lead, and let the token holder declare their own"
```

---

### Task 10: Identity and the clean return on the token page

**Files:**
- Modify: `app/upload/[token]/return/page.tsx`, `components/upload/ReturnCloseBody.tsx`

- [ ] **Step 1: Write the failing tests**

1. **`DeclarationGate` renders only once authorised**, never before. A subbie who has not paid must not reach it.
2. **`PrepareReturnForm` renders only once the declaration is recorded.** ⛔ Load-bearing invariant, stated at `components/dashboard/PreparedReturnFlow.tsx:22-29`: `PrepareReturnForm` hard-codes all four declaration confirmations to `true` and the route cannot detect the breach, so the gate is the only thing that makes the declaration real. Mounting the form without it silently fabricates a legal attestation.
3. **The clean return is reachable only after both**, and carries no preview stamp.
4. Refreshing at any point lands on the same stage, because the stage is derived from `return_authorizations` and `return_declarations` rather than from client state.

- [ ] **Step 2: Implement**

Follow `PreparedReturnFlow`'s order exactly: declaration → `PrepareReturnForm` → `ReturnReadyView` (the last is a pane inside the form, not a sibling). Pass `ownership={{ kind: "token", token }}` where the dashboard passes `authorizedCase={{ leadId }}`.

⚠️ `PrepareReturnForm` takes `onBack`, `onPane` and `onDirtyChange` — all functions. It is already a client component, so mount it from `ReturnCloseBody` (client), never from the page (server). React #441.

`onBack` on the token path goes to `/upload/<token>/questions`, not to `/dashboard`.

- [ ] **Step 3: Run, commit**

```bash
git add "app/upload/[token]/return" components/upload/ReturnCloseBody.tsx
git commit -m "feat(upload): declare, add your identity and get the clean return, without signing in"
```

---

### Task 11: Join the journey up, and correct the docs

**Files:**
- Modify: `app/upload/[token]/questions/page.tsx`, `CLAUDE.md`, `.claude/rules/document-intake.md`, `.claude/rules/billing.md`, `wrangler.jsonc`

- [ ] **Step 1: Replace the questions terminus**

Today the questions page ends at `NextStepsPanel` when `surface.questions.length === 0`, and its comment says the figure and authorise control "are not here" because the surface "doesn't build them yet". That is now false.

When `TOKEN_JOURNEY_STEPPED` is on, render a Next to `/upload/<token>/return` instead. When off, keep `NextStepsPanel` exactly as it is.

⚠️ Delete the comment that says the authorise control is not built, and replace it with one saying where it went. A stale "not built" comment is the exact rot pattern CLAUDE.md's first correction entry is about.

Test: with the flag on and no outstanding questions, the Next points at the return step; with the flag off, `NextStepsPanel` still renders.

- [ ] **Step 2: Correct the docs**

- `CLAUDE.md` pipeline table: **"Export to Aaron | Not built"** stays. Add a row for the close, or update the stepped-journey row to say `/upload/[token]/return` exists.
- `CLAUDE.md` billing section: `NextStepsPanel` is described as "the **only** page naming a price". That becomes false — the return page names it too. Fix both places.
- The corrections entry on the tokenised journey's route shape lists the stepped routes; add `/return`.
- `.claude/rules/document-intake.md` and `.claude/rules/billing.md`: update the "payment is behind the session-gated dashboard" claims.
- `wrangler.jsonc`: extend the `TOKEN_JOURNEY_STEPPED` comment to say the flag now also gates the payment route.
- Add a corrections entry for the R6 trap: *position reaches `form` after one answered question, so a step page must gate on its own inputs and never on position alone.*

- [ ] **Step 3: Full gauntlet**

```bash
npm test
npm run typecheck
npm run build
npm run check:american-identifiers
npm run check:no-em-dash
```

⚠️ Use `--reporter=json` and read `numFailedTestSuites`: a green-looking Vitest summary can hide a suite that never executed. ⚠️ Run `typecheck` alone, never alongside a backgrounded build.

- [ ] **Step 4: Commit**

```bash
git add -A
git commit -m "docs(journey): record the close, and stop claiming payment needs a sign-in"
```

---

## Self-review

**Spec coverage.** Preview (T6, T7), fee (T8), `CardMandateForm` (T4, T8), authorise + charge (T3, T8), `DeclarationGate` (T9, T10), `PrepareReturnForm` (T10), `ReturnReadyView` (T10), the revenue invariant (T6), the preview's own gate (T7), position and the payment artefact (R5, T8). Criterion 5 is T6. Criterion 6 is T10.

**Deliberate deviations from the spec, each with a ruling:** the payment artefact is read on the page rather than counted in `loadCaseArtefacts` (R5); `stampDraft` is not reused (R1, R3, R4); the preview gets its own cover (R1). Two items the spec did not anticipate are added: the outstanding-questions gate (R6) and the unauthenticated declaration write (R7).

**Not in scope, and stated so nobody assumes otherwise:** consent withdrawal and data erasure, the STOP-over-SMS gap, money-back wording, export to Aaron, and enabling `TOKEN_JOURNEY_STEPPED` in production. The last is a deliberate ordering decision: this plan ships behind the flag on staging, and production enablement follows a human walk-through.
