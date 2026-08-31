# Facebook Lead-Form Automation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn a Facebook Instant Form submission into a lead, an upload link, a delivered WhatsApp message, and a clear route to paying Quibo £10 through the app.

**Architecture:** Meta's native Google Sheets integration writes one row per lead. n8n Cloud watches the sheet and POSTs to a single new shared-secret endpoint that runs the whole sequence transactionally — insert lead, mint link, audit, send template. Idempotency rides on the partial unique index that already exists on `leads.consent_evidence_ref`. The payment rail is already live; the work here is joining the upload flow to it.

**Tech Stack:** Next.js 16 App Router (Node route handlers on Cloudflare Workers via OpenNext), TypeScript strict, Supabase (service-role client), Twilio Content Templates, Stripe (already wired), Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-08-28-facebook-lead-form-automation-design.md`

> **AMENDED 2026-08-28, after the whole-branch review — do not execute the original code blocks.** The review found that the spec's positive WhatsApp consent gate ("`whatsapp_opt_in` is true ONLY if the Facebook form's consent wording names WhatsApp… if the wording omits WhatsApp, step 4 must not run at all") was **specified but never built**: this plan's Task 6 stored the state correctly and then sent anyway, because `whatsAppSendAllowed` deliberately allows `null` ("never asked"), so the app's only unattended sender failed OPEN over a whole batch. Task 7's `/whatsapp/i` substring test was the second half of the same hole — it scores true on "we will **not** contact you on WhatsApp", which is harmless while it only colours a column and is a message to a real person once it becomes the send decision. The gate is now built — a positive check alongside the untouched decline lookup, both required. **A second amendment on the same day replaced the derivation entirely:** two generations of regex matcher were tried (`lib/lead-form/consent-wording.ts`) and each shipped a defect in the unrecoverable direction, the second one refusing Quibo's own live web consent wording while accepting "you can message **us** on WhatsApp". That file is **deleted**. The value is now an explicit operator DECLARATION — `lead_import_batches.whatsapp_named_in_consent`, required by `--create-batch` and read as a stored boolean by the route, with NULL treated as false. Do not reintroduce a matcher, as a fallback or a hint: a second, unreliable opinion beside a declared fact is how the unreliable one comes back. Task 13's step 7 was also narrowed, since its early return blocked questions that were answerable all along. **The code blocks below have been corrected to match what shipped**, so nobody has to diff this plan against the branch to find out it was amended. The spec was right throughout and is unchanged; this plan was what under-specified it.

## Global Constraints

- **Spelling: British English** in all prose, comments, commit messages, PR titles and our own identifiers (`organise`, `categorise`, `behaviour`, `licence` noun / `license` verb). Never respell external identifiers (`authorization` header, `normalizeE164`).
- **Never commit to `develop` or `main`.** Branch off `develop`, PR into `develop`. A PreToolUse hook blocks it mechanically.
- **No green, no commit:** `npm test`, `npm run typecheck`, `npm run lint` before every commit.
- **Use `rtk proxy <cmd>`** for `grep`, `npm run lint` and any backgrounded command — RTK mangles their output otherwise.
- **`npm run build` needs `npm ci` inside the worktree.** Test/typecheck/lint resolve from the parent checkout; Turbopack does not.
- **Never `cf-typegen`** — regenerating `cloudflare-env.d.ts` makes `Response.json()` return `unknown` and breaks the build at `PrepareReturnForm.tsx:145`.
- **Money code:** `isBillingEligible`, `feeToChargePence`, `resolveCohortForLead`, `PAID_COHORT_ASSIGNMENT_ENABLED`. Do not touch in this plan.
- **£10 (`INTRODUCTORY_FEE_AMOUNT`) is the only reachable price.** `PAID_COHORT_ASSIGNMENT_ENABLED` is `false`, so every new lead gets `LAUNCH_COHORT`. Never write copy promising the £49/£99 bands.
- **Secrets:** `wrangler secret put` reads stdin without a TTY and silently uploads `""` while printing success. Set secrets in a real terminal, or pipe from a file.

## File Structure

| File | Responsibility |
| --- | --- |
| `config/subprocessors.ts` | MODIFY — add n8n Cloud as an active sub-processor |
| `app/privacy/page.tsx` | MODIFY — publish that disclosure in the same commit |
| `config/uploads.ts` | MODIFY — `UPLOAD_TOKEN_TTL_HOURS` 336 → 2160 |
| `supabase/migrations/20260828100000_upload_token_revocation.sql` | CREATE — `cis_documents.revoked_at` |
| `supabase/migrations/20260828100100_leads_tax_year_source.sql` | CREATE — `leads.tax_year_source` |
| `lib/cis-documents/store.ts` | MODIFY — honour `revoked_at`; add `revokeUploadLink` |
| `lib/leads/store.ts` | MODIFY — `taxYearSource` on `Lead`; persist it; detect duplicate evidence ref |
| `app/api/leads/route.ts` | MODIFY — web capture writes `taxYearSource: "stated"` |
| `scripts/import-lead-cohort.mjs` | MODIFY — `--create-batch` mode (no CSV) |
| `lib/lead-form/intake.ts` | CREATE — the sequence: account → lead → link → audit → send |
| `supabase/migrations/20260828140000_lead_import_batches_whatsapp_named.sql` | CREATE — `whatsapp_named_in_consent`, declared not derived |
| `app/api/leads/from-lead-form/route.ts` | CREATE — auth, parse, delegate to `intake.ts` |
| `app/api/admin/cis-documents/revoke/route.ts` | CREATE — admin revoke, fail-closed on audit |
| `lib/privacy/erasure-map.ts` | MODIFY — declare `auth.users` as a store holding lead data |
| `app/api/upload/sign-in-link/route.ts` | CREATE — token → fresh magic link, emailed |
| `components/upload/NextStepsPanel.tsx` | CREATE — post-upload steps, £10, one-tap sign-in |
| `components/cis-documents/CisUploadForm.tsx` | MODIFY — render the panel on success |
| `lib/ops/notify.ts` | CREATE — fail-soft staff alert when documents arrive |
| `lib/live-questions/case-proposals.ts` | MODIFY — split `none` into `none` / `awaiting_processing` |
| `app/api/dashboard/authorise/route.ts` | MODIFY — refuse while statements are unprocessed |
| `app/dashboard/questions/page.tsx` | MODIFY — show `checking` instead of an incomplete figure |
| `app/api/cis-documents/submit/route.ts` | MODIFY — fire the alert on success |
| `app/api/bank-statements/submit-by-token/route.ts` | MODIFY — fire the alert on success |
| `docs/n8n-lead-form-runbook.md` | CREATE — the workflow, secrets, and the go-live order |

---

### Task 1: Disclose n8n Cloud as a sub-processor

Do this FIRST and independently. It blocks the campaign going live, not the build, and doing it last is how it gets forgotten. Precedent: Stripe was flipped to `active` *before* the first chargeable lead.

**Files:**
- Modify: `config/subprocessors.ts`
- Modify: `app/privacy/page.tsx`
- Test: `config/subprocessors.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: nothing consumed by later tasks. Independent.

- [ ] **Step 1: Read the existing shape before editing**

Run: `rtk proxy grep -n "active\|name:\|purpose:" config/subprocessors.ts | head -40`

Match the existing entry shape exactly — do not invent fields. Read how Anthropic and Stripe are declared and copy that structure.

- [ ] **Step 2: Write the failing test**

Add to `config/subprocessors.test.ts` (create it if the file does not exist, mirroring a sibling config test):

```ts
import { describe, expect, it } from "vitest";
import { SUBPROCESSORS } from "@/config/subprocessors";

describe("n8n sub-processor", () => {
  it("is declared active, because lead PII transits n8n Cloud", () => {
    const n8n = SUBPROCESSORS.find((s) => s.name.toLowerCase().includes("n8n"));
    expect(n8n).toBeDefined();
    expect(n8n?.status).toBe("active");
  });
});
```

- [ ] **Step 3: Run it and confirm it fails**

Run: `rtk proxy npx vitest run config/subprocessors.test.ts`
Expected: FAIL — `expected undefined to be defined`.

- [ ] **Step 4: Add the entry**

In `config/subprocessors.ts`, following the existing entry shape:

```ts
  {
    name: "n8n Cloud",
    // Watches the Google Sheet that Meta's lead-ads integration writes to, and
    // calls POST /api/leads/from-lead-form. Every Facebook lead's name, phone
    // number and email address therefore transits n8n's infrastructure.
    // CLOUD, not self-hosted — confirmed by Gabriel 2026-08-28. Self-hosted
    // would not be a sub-processor at all; do not soften this entry if the
    // deployment model is ever assumed rather than checked.
    purpose: "Lead-capture automation (Facebook lead ads to Quibo)",
    dataShared: "Name, mobile number, email address",
    status: "active",
  },
```

- [ ] **Step 5: Publish it on /privacy in the SAME commit**

Add n8n to the sub-processor list rendered by `app/privacy/page.tsx`, alongside Anthropic and Stripe. A config entry nobody can read is not a disclosure.

- [ ] **Step 6: Verify green**

Run: `rtk proxy npx vitest run config/subprocessors.test.ts` → PASS
Run: `rtk proxy npm run lint` → no errors

- [ ] **Step 7: Commit**

```bash
git add config/subprocessors.ts config/subprocessors.test.ts app/privacy/page.tsx
git commit -m "feat(privacy): disclose n8n Cloud as a sub-processor"
```

---

### Task 2: Extend the upload token to 90 days, with revocation

The two ship together. A 90-day token with no off-switch means a link forwarded in a WhatsApp thread is a capability we cannot withdraw.

**Files:**
- Modify: `config/uploads.ts:12`
- Create: `supabase/migrations/20260828100000_upload_token_revocation.sql`
- Modify: `lib/cis-documents/store.ts`
- Test: `lib/cis-documents/store.test.ts`

**Interfaces:**
- Produces: `CisDocumentStore.revokeUploadLink(leadId: string): Promise<{ ok: boolean; revoked: number }>` — used by Task 3's admin route. `resolveToken` gains no new status: a revoked token returns `{ status: "expired" }`.

- [ ] **Step 1: Write the failing test**

In `lib/cis-documents/store.test.ts`:

```ts
it("treats a revoked token as expired, not as valid", async () => {
  const store = new MemoryCisDocumentStore();
  const { link } = await store.createUploadLink("lead_1");
  const token = link!.split("/upload/")[1];

  expect((await store.resolveToken(token)).status).toBe("valid");

  await store.revokeUploadLink("lead_1");

  // "expired" rather than a new status: the customer-facing copy must not
  // distinguish a revoked link from a lapsed one, and MessagePanel already
  // renders the friendly explanation for expired.
  expect((await store.resolveToken(token)).status).toBe("expired");
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `rtk proxy npx vitest run lib/cis-documents/store.test.ts -t revoked`
Expected: FAIL — `revokeUploadLink is not a function`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20260828100000_upload_token_revocation.sql`:

```sql
-- Revocation for tokenised upload links.
--
-- Ships WITH the TTL extension from 14 to 90 days, and is the reason that
-- extension is defensible: nothing dedupes unspent tokens, so without an
-- off-switch every link ever minted stays live for its whole TTL, including
-- one forwarded to a third party in a WhatsApp thread.
--
-- Nullable. NULL means "not revoked" -- the resting state for every existing
-- row, so no backfill is required.
alter table public.cis_documents
  add column if not exists revoked_at timestamptz;

comment on column public.cis_documents.revoked_at is
  'When this upload link was revoked by staff. NULL means live. resolveToken '
  'reports a revoked token as expired, so the customer sees the same friendly '
  'panel and cannot distinguish revocation from lapse.';

-- Partial: only revoked rows are ever filtered on, and they are the rare case.
create index if not exists cis_documents_revoked_at_idx
  on public.cis_documents (revoked_at)
  where revoked_at is not null;
```

- [ ] **Step 4: Extend the TTL**

In `config/uploads.ts`, replace the `UPLOAD_TOKEN_TTL_HOURS` line and its comment:

```ts
/** Link validity window — how long a minted upload link stays usable. */
// 2026-07-20: widened 72h → 336h (14 days) so First-20 WhatsApp links survive a slow reply cycle.
// 2026-08-28: widened 336h → 2160h (90 days) for the Facebook lead-form automation, where
// the link is the ONLY route back into the journey and subbies reply slowly. Safe to widen
// only because revocation landed in the same change (cis_documents.revoked_at) — without an
// off-switch this would make every minted link a 90-day capability we could not withdraw.
export const UPLOAD_TOKEN_TTL_HOURS = 2160;
```

- [ ] **Step 5: Implement revocation in both store implementations**

Add to the `CisDocumentStore` interface:

```ts
  /**
   * Revoke every live upload link for a lead. Idempotent: revoking twice is not an
   * error, and already-revoked rows keep their original `revoked_at`.
   *
   * Scoped to the LEAD, not to one token, because nothing dedupes unspent tokens —
   * a lead can hold several live links, and revoking one while leaving the rest
   * open would give false assurance.
   */
  revokeUploadLink(leadId: string): Promise<{ ok: boolean; revoked: number }>;
```

In `MemoryCisDocumentStore`, track revocation alongside `used`, and have `resolveToken` check it before the validity check. In `SupabaseCisDocumentStore`:

```ts
  async revokeUploadLink(leadId: string): Promise<{ ok: boolean; revoked: number }> {
    const { data, error } = await this.client
      .from("cis_documents")
      .update({ revoked_at: new Date().toISOString() })
      .eq("lead_id", leadId)
      .is("revoked_at", null)
      .select("id");
    if (error) return { ok: false, revoked: 0 };
    return { ok: true, revoked: data?.length ?? 0 };
  }
```

Then in the Supabase `resolveToken`, treat a non-null `revoked_at` exactly as an elapsed expiry — return `{ status: "expired" }`.

- [ ] **Step 6: Run the tests**

Run: `rtk proxy npx vitest run lib/cis-documents/store.test.ts` → PASS

- [ ] **Step 7: Commit**

```bash
git add config/uploads.ts lib/cis-documents/store.ts lib/cis-documents/store.test.ts supabase/migrations/20260828100000_upload_token_revocation.sql
git commit -m "feat(uploads): extend the link TTL to 90 days and add revocation"
```

---

### Task 3: Admin revoke route

**Files:**
- Create: `app/api/admin/cis-documents/revoke/route.ts`
- Create: `app/api/admin/cis-documents/revoke/route.test.ts`
- Modify: `components/admin/UploadLinkButton.tsx`

**Interfaces:**
- Consumes: `revokeUploadLink(leadId)` from Task 2.
- Produces: `POST /api/admin/cis-documents/revoke` with body `{ leadId: string }` → `{ revoked: number }`.

- [ ] **Step 1: Write the failing test**

Mirror `app/api/admin/cis-documents/link/route.test.ts` exactly for its mocking style, then assert the fail-closed-on-audit property:

```ts
it("still revokes when the audit row cannot be written, and says so", async () => {
  h.audit.logAdminAction.mockResolvedValue(false);
  const res = await POST(request({ leadId: UUID }));
  // INVERTED relative to link minting on purpose: withholding a REVOCATION on an
  // audit failure would leave a live link open, which is the harm the endpoint
  // exists to stop. Revoke first, report the audit gap loudly.
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ auditRecorded: false });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `rtk proxy npx vitest run app/api/admin/cis-documents/revoke/route.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the route**

```ts
/**
 * Admin-only: revoke every live upload link for one lead.
 *
 * ⚠️ DELIBERATELY NOT FAIL-CLOSED ON AUDIT, unlike its sibling that MINTS a link.
 * The mint routes withhold a CREDENTIAL when the trail cannot be written, because an
 * unrecorded disclosure is worse than a retry. This route WITHDRAWS a credential: the
 * same rule here would leave a live link open on an audit outage, which is exactly the
 * harm it exists to prevent. So it revokes, then reports whether the row landed.
 */
import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { isUuid } from "@/lib/admin/audit-fields";
import { getCisDocumentStore } from "@/lib/cis-documents/store";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  const body = (await request.json().catch(() => null)) as { leadId?: unknown } | null;
  const leadId = body?.leadId;
  if (!isUuid(leadId)) {
    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  }

  const result = await getCisDocumentStore().revokeUploadLink(leadId);
  if (!result.ok) {
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }

  const recorded = await logAdminAction({
    action: "upload_link_revoked",
    actor: profile,
    subjectType: "lead",
    subjectId: leadId,
    leadId,
    metadata: { revoked: result.revoked },
  });

  if (!recorded) {
    console.error("[audit] upload link revoked without a trail row", {
      actor: profile.email,
      lead: leadId,
    });
  }

  return NextResponse.json(
    { revoked: result.revoked, auditRecorded: recorded },
    { status: 200 },
  );
}
```

- [ ] **Step 4: Check whether `action` is constrained**

Run: `rtk proxy grep -rn "upload_link_generated" supabase/migrations lib/admin/audit.ts`

If `admin_audit_log.action` has a CHECK constraint or the `AuditEntry["action"]` type is a union, add `upload_link_revoked` to BOTH. If you skip this the insert fails silently at runtime and the audit gap is real.

- [ ] **Step 5: Add the revoke control**

In `components/admin/UploadLinkButton.tsx`, beside the existing live-link count, add a "Revoke live links" button that POSTs to the new route and refreshes the count. Confirm before firing — this breaks a link a customer may be holding.

- [ ] **Step 6: Run tests, typecheck, lint**

```bash
rtk proxy npx vitest run app/api/admin/cis-documents/revoke/route.test.ts
rtk proxy npm run typecheck
rtk proxy npm run lint
```

- [ ] **Step 7: Commit**

```bash
git add app/api/admin/cis-documents/revoke components/admin/UploadLinkButton.tsx lib/admin/audit.ts
git commit -m "feat(admin): add an upload-link revoke control"
```

---

### Task 4: Record whether a tax year was stated or assumed

`Lead.taxYear` is required on the type deliberately, so a call site with no year is a compile error rather than a silent assumption. Task 6 supplies a default knowingly; this task is what keeps that default honest and findable.

**Files:**
- Create: `supabase/migrations/20260828100100_leads_tax_year_source.sql`
- Modify: `lib/leads/store.ts`
- Modify: `app/api/leads/route.ts`
- Test: `app/api/leads/route.test.ts`

**Interfaces:**
- Produces: `Lead.taxYearSource?: "stated" | "assumed"` — Task 6 writes `"assumed"`.

- [ ] **Step 1: Write the failing test**

In `app/api/leads/route.test.ts`:

```ts
it("records a web capture's tax year as stated, not assumed", async () => {
  await POST(jsonRequest({ ...validBody, taxYear: "2025/26" }));
  expect(h.store.save).toHaveBeenCalledWith(
    expect.objectContaining({ taxYearSource: "stated" }),
  );
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `rtk proxy npx vitest run app/api/leads/route.test.ts -t "stated"`
Expected: FAIL — the saved object has no `taxYearSource`.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20260828100100_leads_tax_year_source.sql`:

```sql
-- Whether leads.tax_year was ANSWERED by the subbie or ASSUMED by us.
--
-- The Facebook lead-form path collects name, phone and email only, but
-- leads.tax_year is NOT NULL because the year decides which rules a claim runs
-- under. Gabriel's decision (2026-08-28) is to default it and correct later.
-- Without this column an assumed year is indistinguishable from an answered one,
-- and "correct later" has nothing to query.
--
-- Nullable and unbackfilled ON PURPOSE: NULL means "recorded before this column
-- existed", which must stay distinguishable from an explicit 'assumed'. Same
-- reasoning as leads.whatsapp_opt_in's three states.
alter table public.leads
  add column if not exists tax_year_source text
  check (tax_year_source in ('stated', 'assumed'));

comment on column public.leads.tax_year_source is
  'stated = the subbie chose the year; assumed = we defaulted it (Facebook lead '
  'form, which cannot ask). NULL = predates this column. Flip to stated when the '
  'subbie confirms.';

create index if not exists leads_tax_year_source_assumed_idx
  on public.leads (tax_year_source)
  where tax_year_source = 'assumed';
```

- [ ] **Step 4: Add the field to the type and persist it**

In `lib/leads/store.ts`, add to `Lead` after `taxYear`:

```ts
  /**
   * Whether `taxYear` was ANSWERED by the subbie or ASSUMED by us.
   *
   * 'stated'  — the subbie chose it on the calculator's selector.
   * 'assumed' — we defaulted it, because the capture surface could not ask. The
   *             Facebook lead form collects name, phone and email only.
   * absent    — the row predates this field.
   *
   * `taxYear` stays REQUIRED and this stays optional: the point is not to make a
   * missing year legal, it is to keep a supplied-but-guessed year findable. An
   * assumed year is not wrong yet — 2025/26 is the only year with signed-off
   * figures, so it is the only year lib/recompute can process anyway — but it is
   * unconfirmed, and confirming it is a real follow-up.
   */
  taxYearSource?: "stated" | "assumed";
```

In the Supabase `save()` insert object, alongside `tax_year`:

```ts
        tax_year_source: lead.taxYearSource ?? null,
```

- [ ] **Step 5: Have the web capture state it**

In `app/api/leads/route.ts`, in the `lead` object after `taxYear: body.taxYear`:

```ts
    // STATED, not assumed: this endpoint is the calculator's capture step, and the
    // year came off a selector the subbie used. The lead-form path writes "assumed".
    taxYearSource: "stated",
```

- [ ] **Step 6: Run tests**

Run: `rtk proxy npx vitest run app/api/leads/route.test.ts` → PASS

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20260828100100_leads_tax_year_source.sql lib/leads/store.ts app/api/leads/route.ts app/api/leads/route.test.ts
git commit -m "feat(leads): record whether a tax year was stated or assumed"
```

---

### Task 5: Mint a consent batch without a CSV

The Facebook form's consent wording is third-party text that cannot be re-read historically, so it is snapshotted on a `lead_import_batches` row rather than given a version id. `scripts/import-lead-cohort.mjs` already mints those rows but only as part of importing a CSV.

**Files:**
- Modify: `scripts/import-lead-cohort.mjs`
- Create: `docs/n8n-lead-form-runbook.md` (started here, finished in Task 11)

**Interfaces:**
- Produces: a `lead_import_batches.id` (UUID) that Task 6's endpoint requires as `batchId`.

- [ ] **Step 1: Read how the script mints a batch today**

Run: `rtk proxy grep -n "batch\|consent_statement\|argv\|DRY_RUN" scripts/import-lead-cohort.mjs | head -40`

- [ ] **Step 2: Add a `--create-batch` mode**

The mode mints the batch row and exits, printing the new id. It must keep the script's existing refusal to run without provenance arguments — that refusal is the feature. Required flags: `--cohort`, `--platform`, `--imported-by`, `--consent-statement-file`, `--consent-statement-source`. It must REJECT `--csv`, because this mode imports nobody.

```js
// --create-batch: mint the provenance row for a LIVE campaign and stop.
//
// The CSV importer mints a batch as a side effect of importing rows. The Facebook
// lead-form automation has no CSV -- leads arrive one at a time over HTTP -- but it
// still needs somewhere to snapshot the form's verbatim consent wording, because a
// third-party form cannot be re-read historically (see config/consent-statements.ts).
//
// Minting it UP FRONT is deliberate: no batch means no recorded wording means no leads
// flow, which is the correct failure direction.
if (args.createBatch) {
  if (args.csv) {
    fail("--create-batch mints a provenance row only; it imports nobody. Drop --csv.");
  }
  const batchId = await insertBatch({
    cohort: args.cohort,
    platform: args.platform,
    importedBy: args.importedBy,
    consentStatement: readFileSync(args.consentStatementFile, "utf8").trim(),
    consentStatementSource: args.consentStatementSource,
  });
  console.log(batchId);
  process.exit(0);
}
```

- [ ] **Step 3: Prove it against quibo-test with DRY_RUN**

```bash
DRY_RUN=1 npm run import:lead-cohort -- --create-batch \
  --cohort fb-lead-form-sep-2026 --platform meta_lead_ads \
  --imported-by gabriel@move37.fun \
  --consent-statement-file ./fb-form-consent.txt \
  --consent-statement-source meta_form_definition
```

Expected: prints the row it would insert, inserts nothing.

- [ ] **Step 4: Confirm it refuses without provenance**

```bash
npm run import:lead-cohort -- --create-batch --cohort x
```

Expected: non-zero exit, naming the missing arguments. If it inserts anything, stop and fix — that refusal is the guard the whole consent story rests on.

- [ ] **Step 5: Start the runbook**

Create `docs/n8n-lead-form-runbook.md` with a "Before the first lead" section recording the exact `--create-batch` command and where the resulting id goes (Task 11 finishes the file).

- [ ] **Step 6: Commit**

```bash
git add scripts/import-lead-cohort.mjs docs/n8n-lead-form-runbook.md
git commit -m "feat(scripts): mint a consent batch without a CSV"
```

---

### Task 6: The intake sequence

The heart of the plan. One transactional sequence, kept in a pure-ish library module so it is testable without HTTP.

**Files:**
- Create: `lib/lead-form/intake.ts`
- Create: `lib/lead-form/intake.test.ts`

**Interfaces:**
- Consumes: `Lead.taxYearSource` (Task 4); `createUploadLink` (existing); `sendWhatsAppTemplate(toE164, contentSid, variables)` (existing); `logAdminAction` (existing).
- Produces:

```ts
export interface LeadFormIntakeInput {
  leadgenId: string;
  name: string;
  mobile: string;
  email: string;
  batchId: string;
  campaign?: string;
  ref?: string;
  /**
   * Whether the FACEBOOK FORM's own consent wording named WhatsApp as a channel.
   * Derived by the route from the batch's snapshotted statement — never sent by the
   * caller, and never hardcoded.
   *
   * It does TWO things, and the second is the one that matters. False leaves
   * `whatsappOptIn` UNDEFINED (never asked), not false (withdrawn) — those two states
   * mean different things and only one is a withdrawal. And false BLOCKS THE SEND
   * outright: `null` is ALLOWED by the decline rule by design, so without this gate the
   * whole batch would be messaged on a consent that never named the channel.
   */
  whatsappNamedInConsent: boolean;
}
export type LeadFormIntakeResult =
  | { status: "created"; leadId: string; link: string; messageSent: boolean }
  | { status: "duplicate"; leadId: string }
  | { status: "refused"; reason: "not_configured" | "audit_unavailable" | "failed" };
export async function runLeadFormIntake(
  input: LeadFormIntakeInput,
): Promise<LeadFormIntakeResult>;
```

- [ ] **Step 1: Write the failing idempotency test**

`lib/lead-form/intake.test.ts` — this is the most important test in the plan:

```ts
it("does not message the same leadgen id twice", async () => {
  h.store.save.mockResolvedValueOnce({ ok: true, id: "lead_1" });
  const first = await runLeadFormIntake(input);
  expect(first).toMatchObject({ status: "created", messageSent: true });

  // The partial unique index leads_consent_evidence_ref_key rejects the second
  // insert. That rejection is the SIGNAL, not an error to paper over.
  h.store.save.mockResolvedValueOnce({
    ok: false,
    duplicateEvidenceRef: true,
    id: "lead_1",
  });
  const second = await runLeadFormIntake(input);

  expect(second).toMatchObject({ status: "duplicate", leadId: "lead_1" });
  expect(h.whatsapp.sendWhatsAppTemplate).toHaveBeenCalledTimes(1);
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `rtk proxy npx vitest run lib/lead-form/intake.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Surface the duplicate from the store**

In `lib/leads/store.ts`, widen `SaveLeadResult` so a unique violation is reportable rather than collapsing into a generic failure:

```ts
export interface SaveLeadResult {
  ok: boolean;
  id?: string;
  error?: string;
  /**
   * The insert was rejected by `leads_consent_evidence_ref_key` — this
   * `consentEvidenceRef` is already on a row. NOT a failure to the lead-form
   * caller: it is how "we have already processed this leadgen id" is detected,
   * and it is what stops a retried n8n run messaging a real person twice.
   */
  duplicateEvidenceRef?: boolean;
}
```

In the Supabase `save()`, map Postgres error code `23505` on that constraint to `{ ok: false, duplicateEvidenceRef: true, id: <existing row id> }`, re-selecting the existing row by `consent_evidence_ref` so the caller gets its id.

- [ ] **Step 4: Implement the sequence**

```ts
/**
 * Facebook lead form → lead → upload link → WhatsApp, as ONE sequence.
 *
 * Lives here rather than in the route because the ORDER carries the safety
 * properties, and those deserve unit tests that do not need HTTP:
 *
 *   1. INSERT the lead (never upsert). A unique violation on
 *      leads_consent_evidence_ref_key means this leadgen id was already handled,
 *      so we stop WITHOUT sending. An upsert would swallow that signal and
 *      re-message a real person on every n8n retry.
 *   2. Mint the link.
 *   3. Audit, THEN disclose — fail-closed, matching the other three routes that
 *      hand out a credential (file-url, login-link, cis-documents/link).
 *   4. Send. A send failure never destroys the lead or the link.
 */
import { INTAKE_TEMPLATE_SID } from "@/config/lead-form";
import { TAX_YEAR } from "@/config/tax-rates";
import { logAdminAction } from "@/lib/admin/audit";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { getLeadStore } from "@/lib/leads/store";
import { sendWhatsAppTemplate } from "@/lib/whatsapp/send";

export async function runLeadFormIntake(
  input: LeadFormIntakeInput,
): Promise<LeadFormIntakeResult> {
  // Create the customer's auth account UP FRONT, so they never meet a signup form.
  //
  // ⚠️ THIS IS NOT WHAT REMOVES THE FRICTION, and it must not be mistaken for it.
  // /signup asks for no password and no name — it is signInWithOtp with
  // shouldCreateUser: true — so an existing account saves the subbie nothing on its
  // own. What it buys is: no signup CONCEPT, an account email guaranteed to match the
  // Facebook form's exactly (no typo, no mismatch against findAdoptableCases), and the
  // ability to greet them by name. The step it removes is delivered by Task 8's
  // one-tap sign-in link, not by this.
  //
  // email_confirm: true because the address came from Meta's form, not from someone
  // typing it here, and no mail is sent at this point — the sign-in link is minted
  // later, on demand.
  //
  // NOT fatal if it fails. A lead with no account can still upload through the token
  // and sign in later via shouldCreateUser: true, so refusing the whole intake here
  // would throw away a real lead to protect a convenience.
  const account = await createCustomerAccount(input.email, input.name);
  if (!account.ok) {
    console.error("[lead-form] account pre-creation failed; continuing", {
      reason: account.reason,
    });
  }

  const saved = await getLeadStore().save({
    product: "cis-refund",
    source: "meta_lead_ads",
    campaign: input.campaign,
    name: input.name,
    mobile: input.mobile,
    email: input.email,
    consent: true,
    consentAt: new Date().toISOString(),
    consentMethod: "meta_lead_form",
    consentEvidenceRef: input.leadgenId,
    importBatchId: input.batchId,
    ref: input.ref,
    // ASSUMED, and recorded as such. The Facebook form collects name, phone and
    // email only. 2025/26 is the only year with signed-off figures, so this is
    // the only year lib/recompute could process regardless — but it is a guess
    // about the subbie's claim, so it must not look like an answer.
    taxYear: TAX_YEAR,
    taxYearSource: "assumed",
    // THREE-STATE: true = agreed, undefined = never asked, false = withdrawn. Set by
    // the ROUTE from the batch's recorded wording, never hardcoded here. If the
    // Facebook form's consent text does not name WhatsApp this stays undefined (never
    // asked), not false — writing false would record a withdrawal nobody ever made.
    //
    // ⚠️ STORING THIS DOES NOT GATE ANYTHING. `null`/undefined is deliberately ALLOWED
    // by whatsAppSendAllowed, so the send must be gated separately — see below.
    whatsappOptIn: input.whatsappNamedInConsent ? true : undefined,
  });

  if (saved.duplicateEvidenceRef) {
    return { status: "duplicate", leadId: saved.id! };
  }
  if (!saved.ok || !saved.id) return { status: "refused", reason: "failed" };

  const minted = await getCisDocumentStore().createUploadLink(saved.id);
  if (!minted.ok || !minted.link) {
    return {
      status: "refused",
      reason: minted.reason === "not_configured" ? "not_configured" : "failed",
    };
  }

  const recorded = await logAdminAction({
    action: "upload_link_generated",
    // No human actor: this is the automation. The metadata names it so the trail
    // never implies a member of staff minted the link.
    actor: null,
    subjectType: "lead",
    subjectId: saved.id,
    leadId: saved.id,
    metadata: { ttlHours: UPLOAD_TOKEN_TTL_HOURS, via: "lead_form_automation" },
  });
  if (!recorded) return { status: "refused", reason: "audit_unavailable" };

  // TWO CONSENT GATES, BOTH REQUIRED. They answer different questions, and a sender
  // holding only one of them fails open:
  //
  //   "Did the wording they agreed to name WhatsApp at all?" -> whatsappNamedInConsent
  //   "Has this person since withdrawn?"                     -> whatsAppSendAllowed
  //
  // The positive gate first, because it is cheaper and because `null` (never asked) is
  // DELIBERATELY allowed by the decline rule — right for the imported cohorts, wrong
  // for a Facebook form whose wording never mentioned the channel. Logged distinctly
  // from a decline: a batch-wide wording problem is an operator fix, a decline is one
  // person exercising a right and must never be "fixed".
  if (!input.whatsappNamedInConsent) {
    console.error("[lead-form] send withheld — form consent never named WhatsApp", {
      lead: saved.id,
      batch: input.batchId,
    });
    // Same shape as a failed send: the lead and the link survive, and a human follows
    // up on a channel the wording DID cover.
    return {
      status: "created",
      leadId: saved.id,
      link: minted.link,
      messageSent: false,
    };
  }

  // NEVER SEND TO SOMEONE WHO HAS DECLINED. Through the SHARED lookup
  // (lib/whatsapp/opt-in-lookup.ts) so this and the admin composer cannot drift on a
  // compliance rule: every row matching the lead id OR the normalised number, a decline
  // on ANY of them winning. A missing environment or a failed query fails OPEN — we
  // cannot refuse on the strength of a record we failed to read.
  const svc = getServiceSupabase();
  const optIn = svc
    ? await whatsAppOptInFor(svc, saved.id, input.mobile)
    : { state: undefined, matchedLeadId: null, lookupFailed: true };
  if (!whatsAppSendAllowed(optIn.state).allowed) {
    console.error("[lead-form] send withheld — WhatsApp opt-in declined", {
      lead: saved.id,
      declinedOn: optIn.matchedLeadId,
    });
    return {
      status: "created",
      leadId: saved.id,
      link: minted.link,
      messageSent: false,
    };
  }

  const sent = await sendWhatsAppTemplate(input.mobile, INTAKE_TEMPLATE_SID, {
    "1": input.name.split(" ")[0] ?? input.name,
    "2": minted.link,
  });

  // A failed send must NEVER roll back a captured lead or a minted link. The
  // caller reports it, n8n writes it to the sheet, and a human sends by hand.
  return {
    status: "created",
    leadId: saved.id,
    link: minted.link,
    messageSent: sent.ok,
  };
}
```

- [ ] **Step 5: Add the template config**

Create `config/lead-form.ts` holding `INTAKE_TEMPLATE_SID`, read via `readEnv("LEAD_FORM_TEMPLATE_SID")` so the approved Content SID is environment config, not a literal.

- [ ] **Step 6: Run the tests**

Run: `rtk proxy npx vitest run lib/lead-form/intake.test.ts` → PASS

Add and run these too: audit failure returns `refused/audit_unavailable` and does NOT send; a send failure still returns `created` with `messageSent: false`.

- [ ] **Step 7: Commit**

```bash
git add lib/lead-form config/lead-form.ts lib/leads/store.ts
git commit -m "feat(lead-form): add the Facebook lead intake sequence"
```

---

### Task 7: The endpoint

**Files:**
- Create: `app/api/leads/from-lead-form/route.ts`
- Create: `app/api/leads/from-lead-form/route.test.ts`
- Create: `supabase/migrations/20260828140000_lead_import_batches_whatsapp_named.sql`

**Interfaces:**
- Consumes: `runLeadFormIntake` (Task 6); `lead_import_batches.whatsapp_named_in_consent`.
- Produces: `POST /api/leads/from-lead-form`, `Authorization: Bearer $LEAD_FORM_TOKEN`.

- [ ] **Step 1: Write the failing auth tests**

```ts
it("refuses when the secret is unset (unset means locked, not open)", async () => {
  h.env.LEAD_FORM_TOKEN = undefined;
  const res = await POST(authed("anything"));
  expect(res.status).toBe(401);
});

it("refuses a wrong secret", async () => {
  h.env.LEAD_FORM_TOKEN = "right";
  const res = await POST(authed("wrong"));
  expect(res.status).toBe(401);
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `rtk proxy npx vitest run app/api/leads/from-lead-form/route.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the route**

Copy the `timingSafeEqual` + `isAuthorised` pair verbatim from `app/api/cis-documents/link/route.ts` (a separate secret, `LEAD_FORM_TOKEN`, so revoking one door does not close the other), then:

```ts
export async function POST(request: Request) {
  if (!isAuthorised(request)) {
    return NextResponse.json({ ok: false, error: "Unauthorised." }, { status: 401 });
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
  }

  for (const field of ["leadgenId", "name", "mobile", "email", "batchId"]) {
    if (!isNonEmpty(body[field])) {
      return NextResponse.json(
        { ok: false, error: `${field} is required.` },
        { status: 400 },
      );
    }
  }

  // Whether WhatsApp may be used is decided by what the FACEBOOK FORM said, which is
  // snapshotted on the batch row — never by the request body, and never hardcoded.
  // Same rule as consentMethod on /api/leads: a caller must not be able to assert a
  // permission it did not obtain.
  const batch = await loadImportBatch(String(body.batchId));
  if (!batch) {
    return NextResponse.json({ ok: false, error: "Unknown batch." }, { status: 400 });
  }
  // READ, never derived. Two regex matchers were tried and each shipped a defect in the
  // unrecoverable direction — a substring test read "we will NOT contact you on
  // WhatsApp" as permission; its replacement read "you can message US on WhatsApp" as
  // permission while REFUSING Quibo's own live consent wording. The operator declares
  // this once per campaign when minting the batch.
  //
  // `=== true` because the column is THREE-STATE: NULL means never declared (a batch
  // predating the column, or a CSV import, which is not asked), and never asked means
  // DO NOT SEND.
  const whatsappNamedInConsent = batch.whatsappNamedInConsent === true;

  const result = await runLeadFormIntake({
    leadgenId: String(body.leadgenId).trim(),
    name: String(body.name).trim(),
    mobile: normalizeE164(String(body.mobile).trim()),
    email: String(body.email).trim(),
    batchId: String(body.batchId).trim(),
    campaign: isNonEmpty(body.campaign) ? String(body.campaign).trim() : undefined,
    ref: isNonEmpty(body.ref) ? String(body.ref).trim() : undefined,
    whatsappNamedInConsent,
  });

  if (result.status === "refused") {
    const status = result.reason === "audit_unavailable" ? 503 : 500;
    return NextResponse.json({ ok: false, error: result.reason }, { status });
  }
  // 200 for duplicate as well as created: a retry is a normal outcome, not an error,
  // and n8n must not treat it as one and retry again.
  return NextResponse.json({ ok: true, ...result }, { status: 200 });
}
```

- [ ] **Step 4: Add the idempotency and consent tests**

```ts
it("passes the operator's TRUE declaration through, so the send can happen", async () => {
  h.batch.whatsappNamedInConsent = true;
  await POST(authed(SECRET, validBody));
  expect(h.intake.runLeadFormIntake).toHaveBeenCalledWith(
    expect.objectContaining({ whatsappNamedInConsent: true }),
  );
});

// The whole rule, now that nothing parses the wording: true sends, false does
// not, NULL does not. Note the statement below CONTAINS the word "WhatsApp" and
// reads as an inbound offer — the shape both regex matchers got wrong.
it("does NOT send when the operator declared false", async () => {
  h.batch.whatsappNamedInConsent = false;
  h.batch.consentStatement = "You can message us on WhatsApp if you have questions.";
  await POST(authed(SECRET, validBody));
  expect(h.intake.runLeadFormIntake).toHaveBeenCalledWith(
    expect.objectContaining({ whatsappNamedInConsent: false }),
  );
});

it("does NOT send when the declaration is NULL — never asked means do not send", async () => {
  h.batch.whatsappNamedInConsent = null;
  await POST(authed(SECRET, validBody));
  expect(h.intake.runLeadFormIntake).toHaveBeenCalledWith(
    expect.objectContaining({ whatsappNamedInConsent: false }),
  );
});
```

The declaration itself is refused at mint time, not here: `validateCreateBatchArgs`
(pure, no I/O) rejects a `--create-batch` run with no `--whatsapp-named-in-consent`, a
bare flag, or anything but exactly `true`/`false`. No declaration, no batch, no leads —
tested in `lib/leads/cohort-import.test.ts`.

- [ ] **Step 5: Run everything**

```bash
rtk proxy npx vitest run app/api/leads/from-lead-form/route.test.ts
rtk proxy npm run typecheck
rtk proxy npm run lint
```

- [ ] **Step 6: Commit**

```bash
git add app/api/leads/from-lead-form
git commit -m "feat(api): accept Facebook lead-form submissions"
```

---

### Task 8: Create the customer account, and declare it for erasure

Pre-creating accounts adds a **new store of personal data**, for every lead including the majority who never engage. `lib/privacy/erasure-map.ts` is the tested declaration of every store holding lead data, and it exists because the obvious erasure implementation reports success while leaving data behind. A store it does not name is precisely that failure.

**Files:**
- Create: `lib/auth/customer-account.ts`
- Create: `lib/auth/customer-account.test.ts`
- Modify: `lib/privacy/erasure-map.ts`
- Test: `lib/privacy/erasure-map.test.ts`

**Interfaces:**
- Produces: `createCustomerAccount(email: string, name: string): Promise<{ ok: boolean; userId?: string; reason?: "exists" | "not_configured" | "failed" }>` — consumed by Task 6's `runLeadFormIntake`.

- [ ] **Step 1: Write the failing erasure test**

```ts
it("declares auth users as a store holding lead data", () => {
  const store = ERASURE_MAP.find((s) => s.store.includes("auth.users"));
  // Pre-created accounts mean an auth user exists for every Facebook lead. If the
  // map does not name it, an erasure run reports success and leaves the account —
  // the exact class of failure this map was written to make impossible.
  expect(store).toBeDefined();
  expect(store?.action).toBe("delete");
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `rtk proxy npx vitest run lib/privacy/erasure-map.test.ts -t "auth users"`
Expected: FAIL — `expected undefined to be defined`.

- [ ] **Step 3: Read the map's existing entry shape**

Run: `rtk proxy grep -n "store:\|action:\|reason:" lib/privacy/erasure-map.ts | head -30`

Match it exactly. Note that `admin_audit_log` and `payments` are declared as **must survive** under Art. 17(3)(b)/(e) — do not disturb those.

- [ ] **Step 4: Add the entry**

Follow the file's existing shape, with a note explaining that the account is created at lead intake by the Facebook lead-form automation and is therefore present for leads that never signed in.

- [ ] **Step 5: Write `createCustomerAccount`**

```ts
/**
 * Create a customer's Supabase auth account from a lead-form submission.
 *
 * `email_confirm: true` because the address came from Meta's form rather than from
 * someone typing it into ours, and because NO mail is sent here — the sign-in link is
 * minted on demand later (see app/api/upload/sign-in-link). Sending a magic link now
 * would be useless: they expire in about an hour and subbies reply in days.
 *
 * An already-existing account is a SUCCESS, not an error: the same person can fill the
 * Facebook form twice, or have signed up through the calculator earlier.
 */
export async function createCustomerAccount(
  email: string,
  name: string,
): Promise<{ ok: boolean; userId?: string; reason?: "exists" | "not_configured" | "failed" }> {
  const svc = getAdminSupabase();
  if (!svc) return { ok: false, reason: "not_configured" };

  const { data, error } = await svc.auth.admin.createUser({
    email,
    email_confirm: true,
    user_metadata: { full_name: name },
  });

  if (error) {
    // Supabase reports a duplicate address as an error; for us it is the happy path.
    if (/already (been )?registered|exists/i.test(error.message)) {
      return { ok: true, reason: "exists" };
    }
    return { ok: false, reason: "failed" };
  }
  return { ok: true, userId: data.user?.id };
}
```

- [ ] **Step 6: Test the duplicate path explicitly**

```ts
it("treats an existing address as success, not failure", async () => {
  h.svc.auth.admin.createUser.mockResolvedValue({
    data: { user: null },
    error: { message: "A user with this email address has already been registered" },
  });
  await expect(createCustomerAccount("a@b.com", "Dave")).resolves.toMatchObject({
    ok: true,
    reason: "exists",
  });
});
```

- [ ] **Step 7: Run tests, commit**

```bash
rtk proxy npx vitest run lib/auth/customer-account.test.ts lib/privacy/erasure-map.test.ts
git add lib/auth/customer-account.ts lib/auth/customer-account.test.ts lib/privacy/erasure-map.ts lib/privacy/erasure-map.test.ts
git commit -m "feat(auth): create customer accounts at lead intake and declare them for erasure"
```

---

### Task 9: One-tap sign-in link from the upload page

The subbie is already holding a valid upload token. Pressing one button emails them a fresh magic link — no signup form, no typing an address.

**Files:**
- Create: `app/api/upload/sign-in-link/route.ts`
- Create: `app/api/upload/sign-in-link/route.test.ts`

**Interfaces:**
- Consumes: `findLeadForUnexpiredToken(token)` (existing).
- Produces: `POST /api/upload/sign-in-link`, body `{ token: string }` → `{ ok: true, maskedEmail: string }`. Consumed by Task 10's panel.

- [ ] **Step 1: Write the failing tests**

```ts
it("returns only a MASKED address, never the full one", async () => {
  h.lead.email = "dave.smith@hotmail.co.uk";
  const res = await POST(jsonRequest({ token: VALID_TOKEN }));
  const body = await res.json();
  // The upload page exposes no PII by design. A mask is enough for the subbie to
  // spot a typo'd or stale address, without turning a forwardable link into an
  // address-disclosure oracle.
  expect(body.maskedEmail).toBe("d••••••••••@hotmail.co.uk");
  expect(JSON.stringify(body)).not.toContain("dave.smith@");
});

it("gives the same answer for an unknown token as for a known one", async () => {
  h.store.findLeadForUnexpiredToken.mockResolvedValue(null);
  const res = await POST(jsonRequest({ token: "nonsense" }));
  // No enumeration: a bogus token must not be distinguishable from a real one.
  expect(res.status).toBe(200);
});

it("reports the rate limit honestly rather than as a generic failure", async () => {
  h.auth.signInWithOtp.mockResolvedValue({ error: { status: 429 } });
  const res = await POST(jsonRequest({ token: VALID_TOKEN }));
  expect(await res.json()).toMatchObject({ ok: false, error: "rate_limited" });
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `rtk proxy npx vitest run app/api/upload/sign-in-link/route.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the route**

```ts
/**
 * POST /api/upload/sign-in-link — email a fresh magic link to the holder of an upload token.
 *
 * WHY THIS EXISTS. The upload page was a cul-de-sac and its only way onward asked the
 * subbie to type their email into /signup and wait for mail. This removes the typing:
 * the token already identifies the lead, so we send to the address we hold.
 *
 * ON DEMAND, NEVER AT INTAKE. Supabase magic links expire in about an hour and subbies
 * reply in days, so a link minted when the Facebook form was submitted would be dead
 * before it was tapped.
 *
 * EMAIL, NOT WHATSAPP — Gabriel's decision, 2026-08-28. A session opens the dashboard
 * (UTR, NI number, date of birth, address, bank details, prepared returns) and
 * CUSTOMER_MFA_ENABLED is off by default, so there is no second factor behind it. The
 * upload token stays the only thing that travels over WhatsApp, and it exposes almost
 * no PII by design.
 *
 * ⚠️ AUTH MAIL TO OUTLOOK IS KNOWN TO BE JUNKED (SCL 5) despite SPF/DKIM/DMARC all
 * passing; rewriting the content did not move it, and SendGrid click tracking is the
 * standing suspect. Hotmail and Outlook addresses are common among subbies, so this is
 * the likeliest silent failure in the whole journey. The panel therefore names the junk
 * folder, shows a masked address, and a WhatsApp nudge follows if nobody signs in.
 * Do not remove any of the three without replacing the others.
 */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as { token?: unknown } | null;
  if (!isNonEmpty(body?.token)) {
    return NextResponse.json({ ok: false, error: "bad_request" }, { status: 400 });
  }

  const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(body.token.trim());
  // A bogus, expired or revoked token gets the SAME response as a good one. Anything
  // else turns this into an oracle for probing which tokens are live.
  if (!leadId) return NextResponse.json({ ok: true, maskedEmail: null }, { status: 200 });

  const email = await getLeadStore().emailFor(leadId);
  if (!email) return NextResponse.json({ ok: true, maskedEmail: null }, { status: 200 });

  // shouldCreateUser: false — the account was created at lead intake (Task 8). If it
  // somehow does not exist, sending nothing is right: this endpoint is authenticated
  // only by a forwardable upload link, so it must never CREATE an account.
  const { error } = await getAnonSupabase().auth.signInWithOtp({
    email,
    options: { shouldCreateUser: false, emailRedirectTo: `${baseUrl()}/auth/callback` },
  });

  if (error?.status === 429) {
    // The project limit is a measured 30 auth emails an hour. A batch of leads all
    // pressing this inside one hour can reach it, and "something went wrong" would
    // send them to support for a problem that fixes itself.
    return NextResponse.json({ ok: false, error: "rate_limited" }, { status: 429 });
  }
  if (error) return NextResponse.json({ ok: false, error: "failed" }, { status: 502 });

  return NextResponse.json({ ok: true, maskedEmail: maskEmail(email) }, { status: 200 });
}
```

- [ ] **Step 4: Add `emailFor` to the lead store**

Add `emailFor(leadId: string): Promise<string | null>` to `LeadStore`, selecting only the email column. Narrow on purpose, exactly like the existing cohort lookup: a general `get(id)` would hand this route the name, mobile and consent record it has no use for.

- [ ] **Step 5: Write `maskEmail` with tests**

```ts
/** "dave.smith@hotmail.co.uk" -> "d••••••••••@hotmail.co.uk". Keeps the domain, which
 *  is what lets someone spot they gave the wrong address. */
export function maskEmail(email: string): string {
  const [local, domain] = email.split("@");
  if (!domain || local.length === 0) return "•••";
  return `${local[0]}${"•".repeat(Math.max(local.length - 1, 1))}@${domain}`;
}
```

- [ ] **Step 6: Run tests, typecheck, lint, commit**

```bash
rtk proxy npx vitest run app/api/upload/sign-in-link
rtk proxy npm run typecheck && rtk proxy npm run lint
git add app/api/upload/sign-in-link lib/leads/store.ts
git commit -m "feat(upload): email a one-tap sign-in link from the upload page"
```

---

### Task 10: Make the route to payment obvious

The payment rail is already live. This task is the join: today a subbie uploads and stops, because the only route onward is a footnote offering to "follow your claim".

**Files:**
- Create: `components/upload/NextStepsPanel.tsx`
- Create: `components/upload/NextStepsPanel.test.tsx`
- Modify: `components/cis-documents/CisUploadForm.tsx`
- Modify: `app/upload/[token]/page.tsx`

**Interfaces:**
- Consumes: `INTRODUCTORY_FEE_AMOUNT` from `config/billing.ts`.
- Produces: `<NextStepsPanel />`.

- [ ] **Step 1: Write the failing test**

```tsx
it("names the fee and its trigger, and offers one-tap sign-in", () => {
  render(<NextStepsPanel token="tok_1" />);
  // The fee comes from config, never a literal: £10 is INTRODUCTORY_FEE_AMOUNT,
  // and PAID_COHORT_ASSIGNMENT_ENABLED being false makes it the only reachable price.
  expect(screen.getByText(/£10/)).toBeInTheDocument();
  expect(screen.getByText(/only.*when your return is ready/i)).toBeInTheDocument();
  // A BUTTON, not a link to /signup: the subbie types nothing.
  expect(screen.getByRole("button", { name: /see my refund/i })).toBeInTheDocument();
});

it("names the junk folder and shows the masked address after sending", async () => {
  server.post("/api/upload/sign-in-link", { ok: true, maskedEmail: "d••••@hotmail.co.uk" });
  render(<NextStepsPanel token="tok_1" />);
  await userEvent.click(screen.getByRole("button", { name: /see my refund/i }));

  expect(await screen.findByText(/d••••@hotmail\.co\.uk/)).toBeInTheDocument();
  // Load-bearing, not politeness: Outlook junks Quibo's auth mail at SCL 5 despite
  // SPF/DKIM/DMARC passing, and Hotmail addresses are common among subbies. Without
  // this sentence the commonest failure is completely silent.
  expect(screen.getByText(/junk|spam/i)).toBeInTheDocument();
});
```

- [ ] **Step 2: Run and confirm it fails**

Run: `rtk proxy npx vitest run components/upload/NextStepsPanel.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Build the panel**

```tsx
/**
 * What happens after a subbie uploads — shown in place of the upload form on success.
 *
 * WHY THIS EXISTS. The upload page was a cul-de-sac: its only route onward was one line
 * of small print offering to "follow your claim without this link", which reads as a
 * convenience for tracking rather than the next step. A Facebook lead therefore uploaded
 * and stopped, and the payment rail — which is live, and sits behind /dashboard — was
 * never reached. This panel is the deliberate join between the two.
 *
 * PRICE COMES FROM CONFIG. INTRODUCTORY_FEE_AMOUNT is £10 and is the ONLY reachable
 * price while PAID_COHORT_ASSIGNMENT_ENABLED is false, so never hardcode a figure and
 * never mention the £49/£99 bands here — no lead can currently be assigned them.
 *
 * VALUE BEFORE PRICE, on purpose: the three steps say what the subbie gets before the
 * fee is named, and the fee is named with its trigger ("only when your return is ready")
 * so the card step later confirms something already understood rather than surprising
 * them. CardMandateForm carries the binding wording; this is the plain-English preview.
 *
 * A BUTTON, NOT A LINK TO /signup. Their account already exists — it is created at lead
 * intake — and the address is one we hold, so there is nothing for them to type. Pressing
 * this emails a fresh magic link (see app/api/upload/sign-in-link for why it is minted on
 * demand and sent by email rather than WhatsApp).
 */
"use client";

import { useState } from "react";
import { INTRODUCTORY_FEE_AMOUNT } from "@/config/billing";
import { formatGBP } from "@/lib/format";

export function NextStepsPanel({ token }: { token: string }) {
  const [state, setState] = useState<
    { kind: "idle" } | { kind: "sending" } | { kind: "sent"; maskedEmail: string | null } | { kind: "rateLimited" }
  >({ kind: "idle" });

  async function requestLink() {
    setState({ kind: "sending" });
    const res = await fetch("/api/upload/sign-in-link", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const json = (await res.json()) as { ok: boolean; error?: string; maskedEmail?: string | null };
    if (json.error === "rate_limited") return setState({ kind: "rateLimited" });
    setState({ kind: "sent", maskedEmail: json.maskedEmail ?? null });
  }

  return (
    <div className="border-border bg-card rounded-3xl border p-8 shadow-sm">
      <h2 className="text-2xl font-bold">Got them — here&apos;s what happens next</h2>
      <ol className="mt-6 space-y-4 text-sm">
        <li><strong>1. We check your documents.</strong> We read your CIS and bank statements and work out what you can claim back.</li>
        <li><strong>2. You answer a few questions.</strong> A handful of things only you know — your van, working from home, materials.</li>
        <li><strong>3. You approve your figure.</strong> We prepare your return, you check it, and you file it with HMRC.</li>
      </ol>
      <p className="text-muted-foreground mt-6 text-sm">
        It costs {formatGBP(INTRODUCTORY_FEE_AMOUNT / 100)}, and we only take it
        when your return is ready to file. If we can&apos;t get you a return, you
        pay nothing.
      </p>

      {state.kind === "sent" ? (
        <p className="mt-6 text-sm">
          Sent{state.maskedEmail ? ` to ${state.maskedEmail}` : ""}. Tap the link
          in that email to see your refund.{" "}
          {/* Named explicitly because Outlook junks our auth mail at SCL 5 despite
              SPF/DKIM/DMARC passing — the commonest failure here, and silent without
              this sentence. */}
          <strong>Can&apos;t see it? Check your junk folder.</strong>
        </p>
      ) : state.kind === "rateLimited" ? (
        <p className="mt-6 text-sm">
          We&apos;ve sent a few of these just now — give it a minute and try again.
        </p>
      ) : (
        <button
          type="button"
          onClick={requestLink}
          disabled={state.kind === "sending"}
          className="bg-primary text-primary-foreground mt-6 inline-flex rounded-full px-6 py-3 font-semibold"
        >
          {state.kind === "sending" ? "Sending…" : "See my refund"}
        </button>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Render it on success**

In `CisUploadForm.tsx`, replace the current success state with `<NextStepsPanel token={token} />`. The component already receives `token` as a prop — pass the same value through; it is what the sign-in-link route uses to identify the lead.

In `app/upload/[token]/page.tsx`, **remove** the existing footnote sign-in line rather than leaving it beside the panel. Two competing prompts is worse than one, and the footnote points at `/signup`, which asks them to type an address we already hold — exactly the friction this task removes.

- [ ] **Step 5: Run tests and check the copy against Terms**

Run: `rtk proxy npx vitest run components/upload` → PASS

Read `app/terms/page.tsx` "When we charge" and `CardMandateForm`'s mandate sentence. This panel must not contradict either — they name the trigger as "once we hand you your completed return to file with HMRC". If your wording drifts from that, change the wording here, not there.

- [ ] **Step 6: Commit**

```bash
git add components/upload components/cis-documents/CisUploadForm.tsx "app/upload/[token]/page.tsx"
git commit -m "feat(upload): show the route to payment after a successful upload"
```

---

### Task 11: n8n workflow and go-live runbook

**Files:**
- Modify: `docs/n8n-lead-form-runbook.md`

- [ ] **Step 1: Set the secrets in a REAL terminal**

```bash
wrangler secret put LEAD_FORM_TOKEN --env production
wrangler secret put LEAD_FORM_TEMPLATE_SID --env production
```

⚠️ Without a TTY these upload an empty string and still print success. Then wait 60–90s and probe repeatedly for a *consistent* result — each put publishes a new version and colos disagree for about a minute.

- [ ] **Step 2: Build the n8n workflow**

Google Sheets Trigger (on new row) → HTTP Request (POST, `Authorization: Bearer` from an n8n credential, never inline) → Google Sheets Update (write `status`, `leadId`, `messageSent` back to the row). Set the HTTP node to treat non-2xx as failure and enable retry with backoff. Attach an error workflow that notifies on repeated failure.

- [ ] **Step 3: Restrict the Sheet**

Share with James, David and Gabriel by name. Never "anyone with the link" — it holds name, phone and email for every lead.

- [ ] **Step 4: End-to-end test with a real submission**

Submit the Facebook form yourself. Confirm: a row appears; a lead is created with `consent_method='meta_lead_form'`, `tax_year_source='assumed'`, `consent_evidence_ref` set; a WhatsApp message arrives with a working link; the sheet row updates.

- [ ] **Step 5: Prove idempotency against the real thing**

Re-run the n8n execution for that same row. Expect `status: "duplicate"`, no second lead, and **no second WhatsApp message**. If a second message arrives, stop the campaign — that is the failure this whole design exists to prevent.

- [ ] **Step 6: Write the go-live order into the runbook**

Record, in order: sub-processor disclosure published (Task 1) → consent batch minted with the form's verbatim wording (Task 5) → secrets set and probed → workflow live. **No real lead may flow before the disclosure is published.**

- [ ] **Step 7: Commit**

```bash
git add docs/n8n-lead-form-runbook.md
git commit -m "docs(lead-form): add the n8n workflow and go-live runbook"
```

---

### Task 12: Alert staff when documents land

**DECIDED 2026-08-28 (Gabriel): the auto-categorise trigger stays PARKED.** `Ms9HbPrPEdxzNvthNek7fi` remains in Someday, so the operator click stays in the middle of the paid journey by choice.

This task is the other half of that decision, and it is small. `AI_PARSE_ENABLED` and `EXPENSE_CATEGORISE_ENABLED` are both admin-triggered, so the click that lets a subbie reach questions → authorise → charge depends on somebody opening the admin dashboard. **Nothing currently tells anyone a document arrived.** With ads running and leads arriving outside UK hours, that step stalls silently — and it stalls *after* the subbie has done everything asked of them, which is the worst place in the funnel to lose someone.

Not in scope, because it is already correct: the customer-facing copy. `lib/case-status/progress.ts` already carries three evidenced stages and already says "We're going through your statements", and `CASE_RESPONSE_TIME` is deliberately `null` so we promise no turnaround we cannot keep. Do not touch either.

**Files:**
- Create: `lib/ops/notify.ts`
- Create: `lib/ops/notify.test.ts`
- Modify: `app/api/cis-documents/submit/route.ts`
- Modify: `app/api/bank-statements/submit-by-token/route.ts`

**Interfaces:**
- Consumes: `sendSmsMessage` from `lib/whatsapp/send.ts` (existing).
- Produces: `notifyOpsDocumentsReceived(leadId: string, kind: "cis" | "bank"): Promise<void>` — never throws, never returns a failure the caller must handle.

- [ ] **Step 1: Write the failing test**

```ts
it("never throws when the alert fails, so an upload cannot be broken by it", async () => {
  h.send.sendSmsMessage.mockRejectedValue(new Error("twilio down"));
  // The customer has already handed over their documents successfully. An ops
  // alert is OUR convenience; letting it surface as an upload failure would tell
  // a subbie their statements did not arrive when they did.
  await expect(notifyOpsDocumentsReceived("lead_1", "cis")).resolves.toBeUndefined();
});

it("sends no PII — a lead id only, never a name or a number", async () => {
  await notifyOpsDocumentsReceived("lead_1", "bank");
  const [, body] = h.send.sendSmsMessage.mock.calls[0];
  expect(body).toContain("lead_1");
  expect(body).toMatch(/bank/i);
});

it("does nothing when no ops number is configured", async () => {
  h.env.OPS_ALERT_NUMBER = undefined;
  await notifyOpsDocumentsReceived("lead_1", "cis");
  expect(h.send.sendSmsMessage).not.toHaveBeenCalled();
});
```

- [ ] **Step 2: Run and confirm they fail**

Run: `rtk proxy npx vitest run lib/ops/notify.test.ts`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement it**

```ts
/**
 * Tell whoever is on duty that a subbie's documents have arrived.
 *
 * WHY THIS EXISTS. Parse and categorise are admin-triggered by choice (the
 * auto-trigger, Ms9HbPrPEdxzNvthNek7fi, is parked). That click is what lets a
 * customer reach their questions, their figure, and the card step — so until
 * someone presses it, a subbie who has done everything we asked can go no further.
 * Before this, nothing announced that the wait had started.
 *
 * SMS rather than WhatsApp: this goes to a member of staff outside any 24-hour
 * window, and SMS has no window at all, so it needs no approved template.
 *
 * NO PII, deliberately. The alert carries a lead id and which kind of document
 * arrived — enough to act on from the admin dashboard, and nothing that turns a
 * staff member's phone into a place customer data is retained.
 *
 * FAIL-SOFT, ALWAYS. It swallows every error and returns void: the caller is a
 * customer-facing upload route that has already succeeded, and an alert failure
 * must never be reported to a subbie as a failed upload.
 */
import { readEnv } from "@/lib/env";
import { sendSmsMessage } from "@/lib/whatsapp/send";

export async function notifyOpsDocumentsReceived(
  leadId: string,
  kind: "cis" | "bank",
): Promise<void> {
  const to = readEnv("OPS_ALERT_NUMBER");
  // Unset means "alerts are off", not an error — local dev and preview have no
  // number, and an upload must behave identically there.
  if (!to) return;

  const what = kind === "cis" ? "CIS documents" : "bank statements";
  try {
    await sendSmsMessage(
      to,
      `Quibo: ${what} received for lead ${leadId}. Run parse + categorise so they can be asked their questions.`,
    );
  } catch (error) {
    console.error("[ops] documents-received alert failed", { leadId, kind, error });
  }
}
```

- [ ] **Step 4: Fire it from both submit routes**

At the end of each route, AFTER the submission has been persisted and the success response is determined — never before, or a failed submission would announce itself:

```ts
  // Fire-and-forget: awaited so the Worker is not torn down mid-request, but its
  // result is deliberately ignored (the function never rejects).
  await notifyOpsDocumentsReceived(leadId, "cis"); // "bank" in the statements route
```

- [ ] **Step 5: Confirm an alert failure cannot change the customer's response**

Add a route-level test asserting the route still returns its success status when `notifyOpsDocumentsReceived` is made to reject. This is the property that matters; the unit test above proves the helper, this proves the wiring.

- [ ] **Step 6: Document the secret**

Add `OPS_ALERT_NUMBER` to `docs/n8n-lead-form-runbook.md` alongside the others, with the reminder that `wrangler secret put` needs a real terminal or it uploads an empty string and still prints success.

- [ ] **Step 7: Run everything and commit**

```bash
rtk proxy npx vitest run lib/ops app/api/cis-documents app/api/bank-statements
rtk proxy npm run typecheck && rtk proxy npm run lint
git add lib/ops app/api/cis-documents/submit/route.ts app/api/bank-statements/submit-by-token/route.ts docs/n8n-lead-form-runbook.md
git commit -m "feat(ops): alert staff when a subbie's documents arrive"
```

---

### Task 13: Never let a subbie authorise a figure that silently omits their statements

**THE RISK THIS CLOSES.** With no categorise pass, `loadCaseProposals` returns nothing, the questions page falls back to `proposals = []`, and the unconditional questions still render (`ask([], [], null)` returns `turnover_declared` and `use_of_home_hours` — there is a test asserting it). So a subbie can upload at 9pm, sign in, answer, authorise and be charged £10 for a return with **no expenses in it** — which means a higher taxable profit and a **lower refund than they are owed**.

This is worse than a block because it is invisible and it costs them money. The second-check materials rule catches only some of it: it fires `if (declaredMaterials > 0)`, so a labour-only subbie who declares no materials has, in that file's own words, "nothing to fall short OF" — and even when it fires it **asks rather than blocks**, so it can be acknowledged and passed.

**⚠️ THE TRAP IN THE OBVIOUS IMPLEMENTATION.** `CaseProposals` returns `{ kind: "none" }` for two situations that must be treated differently:

- **Nothing was ever uploaded.** Legitimate. A labour-only subbie with no bank statements is entitled to a return with no bank-derived expenses, and blocking them would strand them permanently.
- **Statements were uploaded but never turned into claims** — unprocessed, unreconciled, or incomplete. Dangerous, and the case this task exists for.

Guarding on `kind === "none"` therefore blocks the wrong person. Split the union first.

**Files:**
- Modify: `lib/live-questions/case-proposals.ts`
- Modify: `lib/live-questions/case-proposals.test.ts`
- Modify: `app/dashboard/questions/page.tsx`
- Modify: `app/api/dashboard/authorise/route.ts`
- Modify: `app/api/dashboard/authorise/route.test.ts`

**Interfaces:**
- Produces: `CaseProposals` gains `{ kind: "awaiting_processing" }`. Consumed by the questions page and the authorise route.

- [ ] **Step 1: Write the failing union test**

```ts
it("distinguishes 'nothing uploaded' from 'uploaded but not processed'", async () => {
  h.store.listBatchIdsForLead.mockResolvedValue([]);
  // Nobody uploaded anything. This subbie may be labour-only and is entitled to
  // authorise a return with no bank-derived expenses.
  expect(await loadCaseProposals("lead-1")).toEqual({ kind: "none" });

  h.store.listBatchIdsForLead.mockResolvedValue(["batch-1"]);
  h.proposals.getProposalsForBatch.mockResolvedValue([]);
  // They uploaded and nobody has run categorise. Their expenses exist and are
  // missing from the figure — they must not authorise this silently.
  expect(await loadCaseProposals("lead-1")).toEqual({ kind: "awaiting_processing" });
});
```

- [ ] **Step 2: Run it and confirm it fails**

Run: `rtk proxy npx vitest run lib/live-questions/case-proposals.test.ts -t "distinguishes"`
Expected: FAIL — the second case returns `{ kind: "none" }`.

- [ ] **Step 3: Widen the union**

```ts
export type CaseProposals =
  | { kind: "ready"; proposals: readonly Proposal[]; missingMerchantKeys: readonly string[] }
  /** Nothing was ever uploaded. Legitimate — a labour-only subbie has no statements. */
  | { kind: "none" }
  /**
   * Statements WERE uploaded but have not become claims: not categorised yet,
   * unreconciled, or an incomplete batch.
   *
   * Split out from `none` deliberately. The two used to share a value, and a guard
   * written against `none` would block the labour-only subbie (who is entitled to
   * proceed) while doing nothing for the person whose expenses are sitting
   * unprocessed — exactly backwards.
   */
  | { kind: "awaiting_processing" }
  | { kind: "unavailable" };
```

Return `awaiting_processing` at every early return **after** a batch id has been found — the unreconciled, incomplete and not-yet-categorised paths. Keep `none` only for `batchIds.length === 0`.

Leave the no-money-out-lines path as `none`: a batch that parsed cleanly and genuinely contains no outgoings is a processed batch with an empty result, not an unprocessed one.

- [ ] **Step 4: Write the failing authorise-route test**

```ts
it("refuses to authorise while uploaded statements are still unprocessed", async () => {
  h.proposals.loadCaseProposals.mockResolvedValue({ kind: "awaiting_processing" });
  const res = await POST(jsonRequest({ leadId: LEAD }));
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ error: "statements_awaiting_processing" });
});

it("still authorises a subbie who never uploaded statements", async () => {
  h.proposals.loadCaseProposals.mockResolvedValue({ kind: "none" });
  const res = await POST(jsonRequest({ leadId: LEAD }));
  // Labour-only: no statements, no bank-derived expenses, and nothing wrong
  // with that. Blocking here would strand them with no route forward.
  expect(res.status).toBe(201);
});

it("refuses when the proposal read failed, rather than guessing", async () => {
  h.proposals.loadCaseProposals.mockResolvedValue({ kind: "unavailable" });
  // Fail-closed: we cannot tell whether expenses are missing, and the cost of
  // being wrong is a customer paying for an understated return.
  expect((await POST(jsonRequest({ leadId: LEAD }))).status).toBe(409);
});
```

- [ ] **Step 5: Run and confirm they fail**

Run: `rtk proxy npx vitest run app/api/dashboard/authorise/route.test.ts -t "unprocessed"`
Expected: FAIL — returns 201.

- [ ] **Step 6: Add the server-side guard**

In `POST /api/dashboard/authorise`, before recomputing:

```ts
  // A figure computed with no proposals omits every bank-derived expense, which
  // RAISES taxable profit and LOWERS the refund. The customer cannot see that
  // anything is missing, and the charge fires on this request — so refuse rather
  // than let them pay for an understated return.
  //
  // 409, matching the second-check flag refusal: this is a "not yet", not a
  // permanent rejection. It clears on its own once the categorise pass runs.
  // Deliberately NOT acknowledgeable — unlike a second-check flag, there is no
  // judgement for the customer to exercise here. They cannot know what is missing.
  const caseProposals = await loadCaseProposals(leadId);
  if (caseProposals.kind === "awaiting_processing" || caseProposals.kind === "unavailable") {
    return NextResponse.json(
      { error: "statements_awaiting_processing" },
      { status: 409 },
    );
  }
```

- [ ] **Step 7: Show the honest state on the questions page**

In `app/dashboard/questions/page.tsx`, when the load is `awaiting_processing`, withhold the **figure** — not the page. Render `CASE_STAGE_COPY.checking` in place of `AuthorisationFlow`, and keep the question runner rendering as normal. The wording already exists and is already right — it says "We're going through your statements". Do not write new copy.

⚠️ **NOT an early return.** The first implementation returned the `checking` card and rendered nothing else, which is wrong in the state every new Facebook lead occupies: `buildQuestions` asks `turnover_declared`, `use_of_home_hours`, `cis_materials_declared`, `disposal_proceeds` and `vehicle_roster` UNCONDITIONALLY — none derives from a proposal — so blocking the runner stranded the subbie on questions they could have answered, and put this page in direct contradiction with `app/dashboard/page.tsx`, which counts those same questions and offers "Answer them now". Suppress `AuthorisationFlow` alone (it lives on the `questions.length === 0` branch); the server-side 409 in `POST /api/dashboard/authorise` is the backstop, not the only guard. Test the `awaiting_processing` case on **both** pages — the overview keeps offering the questions, the runner keeps asking them, and neither shows an authorise control.

- [ ] **Step 8: Run everything and commit**

```bash
rtk proxy npx vitest run lib/live-questions app/api/dashboard/authorise app/dashboard
rtk proxy npm run typecheck && rtk proxy npm run lint
git add lib/live-questions/case-proposals.ts lib/live-questions/case-proposals.test.ts app/dashboard/questions/page.tsx app/api/dashboard/authorise
git commit -m "fix(dashboard): refuse authorisation while statements are unprocessed"
```

---

## Self-Review

**Spec coverage:** endpoint (T6, T7) ✓ · consent provenance (T5) ✓ · tax year (T4) ✓ · TTL + revocation (T2, T3) ✓ · WhatsApp send (T6) ✓ · failure handling (T6) ✓ · n8n sub-processor (T1) ✓ · accounts at intake + erasure declaration (T8) ✓ · one-tap sign-in, masked address, junk-folder copy, rate-limit handling (T9, T10) ✓ · payment journey (T10) ✓ · operator-click gap (T12, flagged as a decision) ✓.

**Not yet covered, deliberately:** the spec's third deliverability mitigation — a WhatsApp nudge when documents land but nobody signs in — has no task. It reuses the template rail from T6 and depends on knowing that a sign-in did not happen, which needs a scheduled check rather than a request handler. Add it as a follow-up once the journey is live and the real drop-off is measurable; guessing the delay now would be inventing a number.

**Type consistency:** `runLeadFormIntake` / `LeadFormIntakeInput` / `LeadFormIntakeResult` are used identically in T6 and T7. `revokeUploadLink(leadId)` returns `{ ok, revoked }` in both T2 and T3. `taxYearSource` is `"stated" | "assumed"` in T4, T6 and the migration's CHECK.

**Fixed during review:** `LeadFormIntakeInput` was missing `whatsappNamedInConsent`, which T6's implementation and T7's route both pass. Added to the interface with the three-state rule documented on it, so an executor reading T6 alone cannot mistake `false` for "declined".

⚠️ **That fix was not enough, and this self-review's "WhatsApp send (T6) ✓" was wrong when written.** Documenting the three-state rule on the input left the *storage* correct and the *send* ungated — `null` is allowed by `whatsAppSendAllowed` by design, so the whole batch was messaged regardless. Adding a field to an interface is not the same as gating on it. See the amendment note at the top of this plan; the code blocks in T6, T7 and T13 have been corrected to what shipped.

**Placeholder scan:** clean. Every task now carries real code, T12 included — Gabriel decided on 2026-08-28 to keep the auto-categorise trigger parked, so T12 became the other half of that decision (alert staff when documents land) rather than an open question.

**Added after review (T13):** the parked click does NOT block a subbie from anything — `ask([], [], null)` still returns the unconditional questions, so they can authorise and be charged for a figure containing none of their expenses. That is a lower refund than they are owed, and invisible. T13 refuses authorisation while uploaded statements are unprocessed, and splits `CaseProposals.none` first so the guard cannot misfire on a labour-only subbie who legitimately uploaded nothing.

**Ordering note:** T13 does not depend on T12 and is the more important of the two. T12 makes the wait short; T13 makes paying-for-an-understated-return impossible. If only one ships, ship T13.

**Type consistency, second pass:** `createCustomerAccount(email, name)` is defined in T8 and called in T6 with the same argument order. `POST /api/upload/sign-in-link` returns `{ ok, maskedEmail }` in T9 and is consumed with exactly those fields in T10's component. `NextStepsPanel` takes `{ token }` in T10's tests, its implementation, and the `CisUploadForm` call site.
