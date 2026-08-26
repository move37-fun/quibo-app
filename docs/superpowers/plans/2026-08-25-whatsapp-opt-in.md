# WhatsApp Opt-In Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ask every new self-serve lead whether we may message them on WhatsApp, record the answer with the wording they were shown, and make a recorded "no" actually stop a send.

**Architecture:** A second, independent checkbox on the calculator's capture step (the only surface that collects a mobile number) writes two new nullable columns on `leads`. The admin send route then consults a pure three-state rule: `NULL` (never asked) allows, `true` allows, `false` refuses with a 403 and an audited denial. Nothing about the account-signup surface changes — it has no mobile number to consent about.

**Tech Stack:** Next.js 16 App Router on Cloudflare Workers (OpenNext), TypeScript strict, React 19, Supabase (service-role), Vitest, Biome, Zod + react-hook-form, `libphonenumber-js` (via `lib/admin/phone.ts`).

**Spec:** [docs/superpowers/specs/2026-08-25-whatsapp-opt-in-design.md](../specs/2026-08-25-whatsapp-opt-in-design.md) — read it before Task 1. It carries the reasoning this plan only summarises, including why the task's own premise about `/signup` was wrong.

## Global Constraints

Every task's requirements implicitly include these.

- **British English** in all prose, copy, comments, commit messages and *our* identifiers (`organise`, `normalise`, `behaviour`, `cancelled`). **Never respell an external name** — `authorization` headers, `normalizeE164` (existing, ours, legacy — do not rename), `libphonenumber-js` API names, Supabase column conventions.
- **Comment on changes.** New code gets comments explaining intent and non-obvious behaviour; changed code gets its comments updated. This repo comments heavily — match the surrounding density, which is high.
- **Surgical changes.** Every changed line traces to this plan. Do not tidy adjacent code.
- **Lint is Biome:** `npm run lint` (`biome check .`). `next lint` was removed in Next 16 and does nothing.
- **Never commit on `develop` or `main`** — a PreToolUse hook blocks it. Work stays on `docs/whatsapp-opt-in-spec` (already checked out in the worktree `.claude/worktrees/whatsapp-opt-in-spec`).
- **No green, no commit:** `npm test` and `npm run lint` must pass before each commit.
- **A PostToolUse quality hook typechecks every `.ts`/`.tsx` edit**, so you cannot sit in a red-test state. Where a step says "verify it fails", the hook's own error (or the `npm test` failure) IS that verification — record it and move on. Do not fight the hook.
- **RTK mangles some command output.** If `npm run lint` prints `ESLint output (JSON parse failed…)` or a `grep` returns a mangled count, re-run it as `rtk proxy <command>`. The tool is fine; the filter is lying.
- **⛔ Do NOT hand-apply the migration to quibo-test.** `supabase db push` against the shared test project before this branch merges causes the `develop` Deploy to fail at "Apply database migrations" with orphaned history rows. Let CI apply it. Local verification is via the unit tests, which mock Supabase.
- **`npm run build` needs `npm ci` inside the worktree** (Turbopack will not resolve from the parent checkout). Tests, typecheck and lint resolve fine without it.
- The exact opt-in wording is **interim regulated copy** awaiting Aaron. Ship it versioned and marked, exactly as `WEB_CONSENT_STATEMENT` was — do not wait, and do not edit the text of an existing version id.

---

### Task 1: Wording, columns, and the write path

Makes an opt-in storable end to end: the versioned copy exists, the two columns exist, and `POST /api/leads` records the answer with a server-determined wording version.

**Files:**
- Modify: `config/consent-statements.ts` (append a second export after `WEB_CONSENT_STATEMENT`)
- Create: `supabase/migrations/20260825140000_lead_whatsapp_opt_in.sql`
- Modify: `lib/leads/store.ts` (the `Lead` interface, and the `insert({…})` object in `SupabaseLeadStore.save`)
- Modify: `app/api/leads/route.ts`
- Modify: `app/api/leads/route.test.ts`

**Interfaces:**
- Consumes: nothing (first task).
- Produces:
  - `WHATSAPP_OPT_IN_STATEMENT: ConsentStatement` from `@/config/consent-statements`, with `version === "web-whatsapp-2026-08-interim"`.
  - `Lead.whatsappOptIn?: boolean` and `Lead.whatsappOptInStatementVersion?: string` on the `Lead` interface in `@/lib/leads/store`.
  - Columns `leads.whatsapp_opt_in` (`boolean`, nullable) and `leads.whatsapp_opt_in_statement_version` (`text`, nullable).
  - Request-body contract: `POST /api/leads` accepts an optional boolean `whatsappOptIn`, and **ignores** any client-supplied `whatsappOptInStatementVersion`.

- [ ] **Step 1: Write the failing tests**

In `app/api/leads/route.test.ts`, first widen the mock's captured type — it is currently `{ taxYear?: unknown }`, which cannot hold the new fields. Change the two occurrences:

```ts
const saved = vi.hoisted(() => ({
  leads: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/leads/store", () => ({
  getLeadStore: () => ({
    save: async (lead: Record<string, unknown>) => {
      saved.leads.push(lead);
      return { ok: true, id: "lead_1" };
    },
  }),
}));
```

Add the import at the top of the file:

```ts
import { WHATSAPP_OPT_IN_STATEMENT } from "@/config/consent-statements";
```

Then append this describe block at the end of the file:

```ts
/**
 * The WhatsApp opt-in is the subbie's own answer, so unlike consent_method it IS read
 * from the request body. Two things must still hold: the wording version is stamped from
 * config (a caller must not be able to claim it showed different copy), and an absent
 * field stays undefined rather than becoming false — "never asked" and "declined" are
 * different records, and only one of them stops a message.
 */
describe("POST /api/leads — the WhatsApp opt-in", () => {
  it("records a ticked opt-in with the wording version from config", async () => {
    const res = await POST(post(body({ whatsappOptIn: true })));
    expect(res.status).toBe(201);
    expect(saved.leads[0]).toMatchObject({
      whatsappOptIn: true,
      whatsappOptInStatementVersion: WHATSAPP_OPT_IN_STATEMENT.version,
    });
  });

  it("records a declined opt-in, and still captures the lead", async () => {
    // A "no" must never cost us the lead: the marketing consent is what gates capture.
    const res = await POST(post(body({ whatsappOptIn: false })));
    expect(res.status).toBe(201);
    expect(saved.leads[0]).toMatchObject({
      whatsappOptIn: false,
      whatsappOptInStatementVersion: WHATSAPP_OPT_IN_STATEMENT.version,
    });
  });

  it("leaves the opt-in undefined when the field is absent — never false", async () => {
    await POST(post(body()));
    expect(saved.leads[0].whatsappOptIn).toBeUndefined();
    expect(saved.leads[0].whatsappOptInStatementVersion).toBeUndefined();
  });

  it("ignores a non-boolean opt-in rather than coercing it", async () => {
    // "yes" is truthy; coercing it would manufacture a consent nobody gave.
    await POST(post(body({ whatsappOptIn: "yes" })));
    expect(saved.leads[0].whatsappOptIn).toBeUndefined();
  });

  it("ignores a client-supplied wording version", async () => {
    await POST(
      post(
        body({
          whatsappOptIn: true,
          whatsappOptInStatementVersion: "forged-v9",
        }),
      ),
    );
    expect(saved.leads[0]).toMatchObject({
      whatsappOptInStatementVersion: WHATSAPP_OPT_IN_STATEMENT.version,
    });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run app/api/leads/route.test.ts`
Expected: FAIL. The import of `WHATSAPP_OPT_IN_STATEMENT` does not resolve, so the file fails to load. The quality hook will also flag the unresolved import on save — that hook error is this step's verification.

- [ ] **Step 3: Add the versioned wording**

Append to `config/consent-statements.ts`, after `WEB_CONSENT_STATEMENT`:

```ts
/**
 * The OPTIONAL WhatsApp channel opt-in, asked on the same capture step and recorded
 * separately from the marketing consent above.
 *
 * SEPARATE FROM WEB_CONSENT_STATEMENT ON PURPOSE. That statement is the consent required
 * to proceed and names "phone, text or email"; WhatsApp is a channel the subbie may
 * decline while still asking us for their figure. Bundling an optional channel into the
 * consent that gates the service is what UK GDPR Art. 7(4) is unhappy about, and it would
 * also make a refusal indistinguishable from abandoning the form.
 *
 * ITS OWN VERSION ID, so the two can be re-worded independently: widening the marketing
 * statement must not silently restate what a past WhatsApp opt-in meant, or the reverse.
 *
 * TODO(consent-copy): interim wording — get sign-off from Aaron and confirm it against
 * WhatsApp Business Policy's opt-in guidance. When the wording changes, add a new version
 * id here rather than editing this text in place.
 */
export const WHATSAPP_OPT_IN_STATEMENT: ConsentStatement = {
  version: "web-whatsapp-2026-08-interim",
  text:
    "Message me on WhatsApp about my claim, using the mobile number above. " +
    "This is optional — leave it unticked and we'll stick to phone, text and email.",
};
```

- [ ] **Step 4: Add the two fields to the `Lead` interface**

In `lib/leads/store.ts`, add inside `export interface Lead`, immediately after the `consentStatementVersion` field:

```ts
  /**
   * Whether the subbie agreed to be messaged on WhatsApp specifically.
   *
   * THREE-STATE, and the absent case is the reason this is not a plain boolean:
   * absent/null means NEVER ASKED — every lead captured before this shipped, and every
   * imported cohort — while `false` is a decision we must honour. The admin send route
   * refuses only on an explicit `false`; see lib/whatsapp/opt-in.ts.
   *
   * OPTIONAL rather than required like `taxYear`, because the cohort importer has no
   * answer to give and never will. A default of `false` would convert people who were
   * never asked into people who said no, which is a false record in the direction that
   * looks responsible.
   */
  whatsappOptIn?: boolean;
  /**
   * Which version of the WhatsApp opt-in wording they were shown
   * (config/consent-statements.ts → `WHATSAPP_OPT_IN_STATEMENT.version`). Recorded for a
   * DECLINE as well as an agreement: proving what someone was shown when they said no is
   * the same Art. 7(1) problem as proving it when they said yes. Server-determined —
   * never read from a request body, for the same reason as `consentStatementVersion`.
   */
  whatsappOptInStatementVersion?: string;
```

- [ ] **Step 5: Persist them in the Supabase store**

In `lib/leads/store.ts`, inside `SupabaseLeadStore.save`'s `.insert({…})`, add immediately after the `consent_statement_version` line:

```ts
        // WhatsApp channel opt-in. NULL = never asked (every pre-existing row and every
        // import), true = opted in, false = declined. Listed explicitly with `?? null`
        // because this insert names its columns — an omitted key is silently dropped.
        whatsapp_opt_in: lead.whatsappOptIn ?? null,
        whatsapp_opt_in_statement_version:
          lead.whatsappOptInStatementVersion ?? null,
```

- [ ] **Step 6: Read the answer in the route**

In `app/api/leads/route.ts`, extend the config import:

```ts
import {
  WEB_CONSENT_STATEMENT,
  WHATSAPP_OPT_IN_STATEMENT,
} from "@/config/consent-statements";
```

Add this immediately before the `const lead: Lead = {` declaration:

```ts
  // The subbie's own answer, so this one IS read from the body — unlike consentMethod,
  // the client is the only thing that knows it. Only a real boolean counts: an absent or
  // malformed field stays undefined ("never asked"), never false. Coercing silence into a
  // refusal would invent a decision nobody made, and a refusal is the one state that
  // stops a message.
  const whatsappOptIn =
    typeof body.whatsappOptIn === "boolean" ? body.whatsappOptIn : undefined;
```

Then add these two properties to the `lead` object literal, immediately after `consentStatementVersion`:

```ts
    whatsappOptIn,
    // Server-determined, exactly like consentStatementVersion above: the client renders
    // this wording but does not get to say which version it showed. Stamped only when an
    // answer was actually given, so a never-asked lead carries no version either.
    whatsappOptInStatementVersion:
      whatsappOptIn === undefined
        ? undefined
        : WHATSAPP_OPT_IN_STATEMENT.version,
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `npx vitest run app/api/leads/route.test.ts`
Expected: PASS — the 5 new tests plus the existing tax-year tests.

- [ ] **Step 8: Write the migration**

Create `supabase/migrations/20260825140000_lead_whatsapp_opt_in.sql`:

```sql
-- WhatsApp channel opt-in on a lead, captured on the calculator's capture step.
--
-- WHY A SEPARATE RECORD FROM `consent`. WEB_CONSENT_STATEMENT (config/consent-statements.ts)
-- names "phone, text or email" and does not mention WhatsApp at all. That absence is
-- already load-bearing: lib/whatsapp/templates.ts excludes every MARKETING template
-- default-closed and cites this exact gap. So a WhatsApp send has, until now, had no
-- recorded basis of its own — this is that record.
--
-- WHY NULLABLE, AND WHY NO DEFAULT. Three states, and the null one is the point:
--   null  = never asked  (every row that exists today, and every imported cohort)
--   true  = opted in
--   false = declined, and the admin send route refuses on it
-- A `not null default false` would convert 33 people who were never asked into 33 people
-- who said no — a false record in the direction that looks responsible. The imported
-- First-20 cohort must stay `null` in particular: lead_import_batches.consent_statement
-- is NULL with source 'not_captured', so the wording those 28 saw is not recoverable and
-- we cannot honestly claim either answer on their behalf.
--
-- NO SEPARATE TIMESTAMP, deliberately. The opt-in is given in the same form submission as
-- the marketing consent, so `consent_at` already timestamps it. A whatsapp_opt_in_at would
-- be that same value copied, one careless update away from disagreeing with it. If a
-- preference-change flow is ever built it will need its own append-only record anyway,
-- not a mutable column here.
--
-- Idempotent (`if not exists`) like the rest of the schema: this may meet a database where
-- a prior run already added the columns, and `db push` must succeed either way.

alter table public.leads
  add column if not exists whatsapp_opt_in boolean;

alter table public.leads
  add column if not exists whatsapp_opt_in_statement_version text;

comment on column public.leads.whatsapp_opt_in is
  'Whether this person agreed to be messaged on WhatsApp specifically. NULL = never '
  'asked (pre-existing rows and every imported cohort), true = opted in, false = '
  'declined. POST /api/admin/whatsapp/send refuses ONLY on an explicit false — see '
  'lib/whatsapp/opt-in.ts. Scoped to WhatsApp: it does not govern SMS, which the main '
  'consent statement already covers.';

comment on column public.leads.whatsapp_opt_in_statement_version is
  'Which version of the WhatsApp opt-in wording was shown '
  '(config/consent-statements.ts -> WHATSAPP_OPT_IN_STATEMENT.version). Recorded for a '
  'decline as well as an agreement. Server-determined at /api/leads, never taken from '
  'the request body. Null wherever whatsapp_opt_in is null.';
```

- [ ] **Step 9: Run the full suite and lint**

Run: `npx vitest run`
Expected: PASS, all files.

Run: `rtk proxy npm run lint`
Expected: `No fixes applied` (or a clean check). If Biome reports formatting, run `npx biome check --write .` and re-run the tests.

- [ ] **Step 10: Commit**

```bash
git add config/consent-statements.ts supabase/migrations/20260825140000_lead_whatsapp_opt_in.sql lib/leads/store.ts app/api/leads/route.ts app/api/leads/route.test.ts
git commit -m "feat(consent): record a WhatsApp opt-in on the lead

Two nullable columns, so 'never asked' stays distinguishable from 'declined'
— the imported cohort must not be given an answer it never gave. The wording
is versioned separately from the marketing statement and stamped server-side.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 2: The checkbox on the capture step

> ⚠️ **SUPERSEDED 2026-08-26 — do NOT implement the second checkbox described below.**
> Gabriel asked whether we could force leads to tick this box; we can't (UK GDPR Art.
> 7(4) — consent gating the service is not freely given, and Recital 32 rules out a
> pre-ticked box entirely). The design that replaces this task folds WhatsApp into the
> **existing** required consent statement instead of adding a second, optional one — see
> the 2026-08-26 addendum at the foot of
> [docs/superpowers/specs/2026-08-25-whatsapp-opt-in-design.md](../specs/2026-08-25-whatsapp-opt-in-design.md)
> and [task-5-brief.md](../../../.superpowers/sdd/2026-08-25-whatsapp-opt-in/task-5-brief.md).
> There is now one checkbox on `CaptureStep`, not two, and `WHATSAPP_OPT_IN_STATEMENT` is
> deleted. Kept here for history rather than silently rewritten.

Asks the question. A second, unticked-by-default checkbox that never blocks submission.

**Files:**
- Modify: `components/calculator/steps/CaptureStep.tsx`
- Modify: `components/calculator/steps/CaptureStep.test.tsx`

**Interfaces:**
- Consumes: `WHATSAPP_OPT_IN_STATEMENT` from `@/config/consent-statements` (Task 1); the `whatsappOptIn` request-body field accepted by `POST /api/leads` (Task 1).
- Produces: nothing other tasks depend on. The capture payload now carries `whatsappOptIn: boolean` on every web capture.

**⚠️ This task BREAKS two existing tests unless you fix them in Step 1.** `CaptureStep.test.tsx` calls `screen.getByRole("checkbox")` at two places (currently lines 70 and 130). A second checkbox makes that query throw "found multiple elements". `FormLabel` renders `htmlFor={formItemId}` and `FormControl` sets the matching `id`, so both boxes have real accessible names and can be queried by name.

- [ ] **Step 1: Fix the two ambiguous queries, then write the failing tests**

In `components/calculator/steps/CaptureStep.test.tsx`, extend the config import:

```ts
import {
  WEB_CONSENT_STATEMENT,
  WHATSAPP_OPT_IN_STATEMENT,
} from "@/config/consent-statements";
```

Replace the query in the "pre-ticks nothing" test (currently `const box = screen.getByRole("checkbox");`) with:

```ts
    // By name, not position: there are two checkboxes on this step now, and only this
    // one gates submit.
    const box = screen.getByRole("checkbox", {
      name: /I agree that Quibo/i,
    });
```

And in the `captureLead()` helper, replace `fireEvent.click(screen.getByRole("checkbox"));` with:

```ts
      fireEvent.click(
        screen.getByRole("checkbox", { name: /I agree that Quibo/i }),
      );
```

Then append this describe block inside the outer `describe("CaptureStep", …)`:

```ts
  /**
   * The WhatsApp opt-in is OPTIONAL and must behave unlike the consent box beside it:
   * unticked by default (no pre-ticking, same Art. 7 rule), but never a second gate on
   * submit. A subbie who declines WhatsApp still gets their figure.
   */
  describe("the WhatsApp opt-in", () => {
    /** Fill the form and submit against a stubbed 201; returns the posted JSON body. */
    async function submitCapture(tickWhatsApp: boolean) {
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ ok: true, id: "lead-1" }), {
          status: 201,
          headers: { "Content-Type": "application/json" },
        }),
      );
      renderStep();
      fireEvent.change(labelled("Full name") as HTMLInputElement, {
        target: { value: "Dave Smith" },
      });
      fireEvent.change(labelled("Mobile number") as HTMLInputElement, {
        target: { value: "07700900123" },
      });
      fireEvent.change(labelled("Email") as HTMLInputElement, {
        target: { value: "dave@example.com" },
      });
      fireEvent.click(
        screen.getByRole("checkbox", { name: /I agree that Quibo/i }),
      );
      if (tickWhatsApp) {
        fireEvent.click(
          screen.getByRole("checkbox", { name: /Message me on WhatsApp/i }),
        );
      }
      fireEvent.click(submit());

      await waitFor(() => expect(fetchSpy).toHaveBeenCalled());
      const init = fetchSpy.mock.calls[0]?.[1] as RequestInit;
      return JSON.parse(String(init.body)) as Record<string, unknown>;
    }

    it("is not pre-ticked, and does not gate submit", () => {
      renderStep();
      const wa = screen.getByRole("checkbox", {
        name: /Message me on WhatsApp/i,
      });
      expect(wa.getAttribute("aria-checked")).toBe("false");
      // Marketing consent ALONE enables submit. If this ever fails, the opt-in has
      // become a second gate and an optional channel is blocking the service.
      fireEvent.click(
        screen.getByRole("checkbox", { name: /I agree that Quibo/i }),
      );
      expect(submit().disabled).toBe(false);
    });

    it("renders the opt-in wording from config, not a retyped copy", () => {
      // The lead row stores WHATSAPP_OPT_IN_STATEMENT.version; a hard-coded string here
      // would let the shown wording drift from the recorded one.
      renderStep();
      expect(screen.getByText(WHATSAPP_OPT_IN_STATEMENT.text)).toBeTruthy();
    });

    it("posts false when the opt-in is left unticked, and still captures", async () => {
      expect(await submitCapture(false)).toMatchObject({
        whatsappOptIn: false,
      });
    });

    it("posts true when the opt-in is ticked", async () => {
      expect(await submitCapture(true)).toMatchObject({ whatsappOptIn: true });
    });
  });
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run components/calculator/steps/CaptureStep.test.tsx`
Expected: FAIL — the two name-based queries for `/Message me on WhatsApp/i` find no element ("Unable to find an accessible element with the role checkbox and name…"), and the wording assertion fails.

- [ ] **Step 3: Add the field to the schema and defaults**

In `components/calculator/steps/CaptureStep.tsx`, extend the config import:

```ts
import {
  WEB_CONSENT_STATEMENT,
  WHATSAPP_OPT_IN_STATEMENT,
} from "@/config/consent-statements";
```

Add to `captureSchema`, after the `consent` field:

```ts
  // OPTIONAL channel opt-in — a plain boolean with no `.refine`, unlike `consent` above.
  // That difference is the whole point: declining WhatsApp must not block the capture.
  whatsappOptIn: z.boolean(),
```

Add to `defaultValues`, after `consent: false`:

```ts
      // Unticked, like consent: no pre-ticking a consent of any kind.
      whatsappOptIn: false,
```

- [ ] **Step 4: Send it with the capture**

In the same file, add to the `fetch` body object, immediately after `consent: values.consent,`:

```ts
          // Optional WhatsApp channel opt-in. Always sent as a real boolean, so the row
          // records a decision either way — the route only treats an ABSENT field as
          // "never asked", which a web capture never is.
          whatsappOptIn: values.whatsappOptIn,
```

- [ ] **Step 5: Render the checkbox**

In the same file, add this `FormField` immediately after the closing `/>` of the existing `consent` `FormField` and before the `{serverError && …}` block:

```tsx
        {/* Optional WhatsApp opt-in. Deliberately AFTER the consent box and visually
            identical, but it carries no submit gate — see the schema comment. Its own
            versioned wording, so the two statements can be re-worded independently. */}
        <FormField
          control={form.control}
          name="whatsappOptIn"
          render={({ field }) => (
            <FormItem orientation="horizontal" className="mt-3">
              <FormControl>
                <Checkbox
                  checked={field.value}
                  onCheckedChange={(v) => field.onChange(v === true)}
                />
              </FormControl>
              <FieldContent>
                <FormLabel className="text-muted-foreground font-normal leading-snug">
                  {WHATSAPP_OPT_IN_STATEMENT.text}
                </FormLabel>
                <FormMessage />
              </FieldContent>
            </FormItem>
          )}
        />
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run components/calculator/steps/CaptureStep.test.tsx`
Expected: PASS — the 4 new tests and all pre-existing ones, including the two you re-queried.

- [ ] **Step 7: Run the full suite and lint**

Run: `npx vitest run`
Expected: PASS. Any other failure here means a different test also queried `getByRole("checkbox")` on this step — fix it the same way, by name.

Run: `rtk proxy npm run lint`

- [ ] **Step 8: Commit**

```bash
git add components/calculator/steps/CaptureStep.tsx components/calculator/steps/CaptureStep.test.tsx
git commit -m "feat(consent): ask for the WhatsApp opt-in on the capture step

Unticked by default and deliberately not a submit gate — declining an optional
channel must not cost the subbie their figure. The two existing checkbox
queries are now name-scoped, since there are two boxes on this step.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: Honour a "no" in the send path

Turns the record into a rule. Without this the column is decoration: the send route currently consults no consent state at all.

**Files:**
- Create: `lib/whatsapp/opt-in.ts`
- Create: `lib/whatsapp/opt-in.test.ts`
- Modify: `app/api/admin/whatsapp/send/route.ts`
- Modify: `app/api/admin/whatsapp/send/route.test.ts`

**Interfaces:**
- Consumes: the `leads.whatsapp_opt_in` column (Task 1); `normalizeE164(raw: string | null | undefined): string | null` from `@/lib/admin/phone`.
- Produces:
  - `type WhatsAppOptInState = boolean | null | undefined`
  - `interface OptInDecision { allowed: boolean; reason?: "whatsapp_opt_in_declined" }`
  - `whatsAppSendAllowed(state: WhatsAppOptInState): OptInDecision`
  - `POST /api/admin/whatsapp/send` now answers `403 { error: "whatsapp_opt_in_declined" }` for a declined lead on the WhatsApp channel.

- [ ] **Step 1: Write the failing unit test for the rule**

Create `lib/whatsapp/opt-in.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { whatsAppSendAllowed } from "@/lib/whatsapp/opt-in";

/**
 * The three-state rule, kept pure so it is asserted independently of Supabase and of the
 * route's guards. The asymmetry is the whole design: only an EXPLICIT false refuses.
 */
describe("whatsAppSendAllowed", () => {
  it("refuses a lead who declined", () => {
    expect(whatsAppSendAllowed(false)).toEqual({
      allowed: false,
      reason: "whatsapp_opt_in_declined",
    });
  });

  it("allows a lead who opted in", () => {
    expect(whatsAppSendAllowed(true)).toEqual({ allowed: true });
  });

  it("allows a lead who was never asked", () => {
    // Every row that existed before the opt-in shipped, and every imported cohort.
    // Refusing here would be a self-inflicted outage of the only live nudge loop.
    expect(whatsAppSendAllowed(null)).toEqual({ allowed: true });
  });

  it("allows a lead we could not resolve at all", () => {
    // A lookup miss is our problem, not evidence of a refusal.
    expect(whatsAppSendAllowed(undefined)).toEqual({ allowed: true });
  });
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run lib/whatsapp/opt-in.test.ts`
Expected: FAIL — cannot resolve `@/lib/whatsapp/opt-in`.

- [ ] **Step 3: Write the rule**

Create `lib/whatsapp/opt-in.ts`:

```ts
/**
 * Whether we may send a WhatsApp message to a given lead — the three-state opt-in rule.
 *
 * Pure and Supabase-free on purpose: the caller resolves the lead, this decides. That
 * keeps the rule assertable without a database, and keeps the one legally interesting
 * line out of a route full of transport concerns.
 *
 * THREE STATES, AND `null` IS WHY THIS IS NOT A BOOLEAN.
 *   null / undefined -> NEVER ASKED. Every lead captured before the opt-in shipped, and
 *     every imported cohort. Those people are messaged today on the basis they arrived
 *     with, and the imported cohort's Meta wording is not even recoverable
 *     (lead_import_batches.consent_statement is NULL, source 'not_captured'), so we can
 *     neither claim nor deny an answer on their behalf. Refusing them would stop the only
 *     live nudge loop to fix a record problem it cannot fix.
 *   true  -> opted in.
 *   false -> DECLINED, and that is the one state we must honour.
 *
 * `undefined` (lead not resolved) allows for a different reason than `null`: we cannot
 * refuse on the strength of a record we failed to find, and refusing would make the admin
 * inbox unusable for any thread whose number matches no lead row.
 *
 * SCOPE. This governs WhatsApp only. The main consent statement already covers "phone,
 * text or email", so a WhatsApp refusal must not block an SMS — that would withdraw a
 * consent the subbie never withdrew. The channel check lives at the call site.
 */

/** What the caller's lookup produced: the column value, or undefined if no lead matched. */
export type WhatsAppOptInState = boolean | null | undefined;

export interface OptInDecision {
  allowed: boolean;
  /**
   * Machine-readable refusal reason, used BOTH as the API error code and as the audit
   * metadata `reason`. One string so the trail and the response can never disagree.
   */
  reason?: "whatsapp_opt_in_declined";
}

export function whatsAppSendAllowed(
  state: WhatsAppOptInState,
): OptInDecision {
  // Strict `=== false`: null and undefined are both "no answer on record", and a loose
  // falsy check would silently refuse every legacy lead.
  if (state === false) {
    return { allowed: false, reason: "whatsapp_opt_in_declined" };
  }
  return { allowed: true };
}
```

- [ ] **Step 4: Run it to verify it passes**

Run: `npx vitest run lib/whatsapp/opt-in.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Write the failing route tests**

In `app/api/admin/whatsapp/send/route.test.ts`, add `optIn` and `leadRows` to the hoisted state (extend the existing `vi.hoisted` object):

```ts
const state = vi.hoisted(() => ({
  windowOpen: true,
  templates: [
    {
      sid: "HX0cff24ada5987b37a488fc16fd54eccf",
      name: "statements_reminder_day2",
      language: "en_GB",
      body: "Hi {{1}}, it's Gabriel at Quibo.",
      variables: { "1": "Dave" },
    },
  ],
  templatesOk: true,
  inserted: null as Record<string, unknown> | null,
  /** Rows the mocked `leads` select returns — the opt-in lookup reads these. */
  leadRows: [] as {
    id: string;
    mobile: string | null;
    whatsapp_opt_in: boolean | null;
  }[],
}));
```

Replace the `@/lib/admin/data` mock entirely. The route reads `leads` with an awaited, unfiltered `select`, so the mock returns a **thenable** builder:

```ts
vi.mock("@/lib/admin/data", () => ({
  getAdminSupabase: () => ({
    from: (table: string) => {
      if (table === "leads") {
        // `select(...)` is awaited directly (no filter — lead mobiles are free text, so
        // matching happens in code), hence a thenable rather than a plain object.
        return {
          select: () => ({
            then: (resolve: (v: unknown) => unknown) =>
              resolve({ data: state.leadRows, error: null }),
          }),
        };
      }
      return {
        insert: (row: Record<string, unknown>) => {
          state.inserted = row;
          return {
            select: () => ({
              single: async () => ({ data: { id: "m1", ...row }, error: null }),
            }),
          };
        },
      };
    },
  }),
}));
```

Add `state.leadRows = [];` to the existing `beforeEach` reset block.

Then append this describe block at the end of the file:

```ts
/**
 * THE CONSENT GATE. Before this, the route consulted no consent state whatsoever — admin
 * auth, the 24h window and template approval were the only guards. The rule refuses ONLY
 * an explicit decline, so every legacy lead (opt-in null) keeps working.
 */
describe("the WhatsApp opt-in gate", () => {
  it("refuses a WhatsApp send to a lead who declined, and audits the denial", async () => {
    // Exercises the ID path: the row's id MUST equal the leadId sent, or the lookup
    // misses, returns undefined, and allows — which would pass for the wrong reason.
    const LEAD_ID = "11111111-1111-4111-8111-111111111111";
    state.leadRows = [
      { id: LEAD_ID, mobile: CONTACT, whatsapp_opt_in: false },
    ];
    const res = await POST(
      req({ to: CONTACT, body: "hello", leadId: LEAD_ID }),
    );
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({
      error: "whatsapp_opt_in_declined",
    });
    // Nothing was sent, and the refusal is on the record.
    expect(state.inserted).toBeNull();
    expect(logAdminAction).toHaveBeenCalledWith(
      expect.objectContaining({
        outcome: "denied",
        metadata: expect.objectContaining({
          reason: "whatsapp_opt_in_declined",
        }),
      }),
    );
  });

  it("allows a WhatsApp send to a lead who opted in", async () => {
    state.leadRows = [{ id: "lead-1", mobile: CONTACT, whatsapp_opt_in: true }];
    const res = await POST(req({ to: CONTACT, body: "hello" }));
    expect(res.status).toBe(200);
  });

  it("allows a WhatsApp send to a lead who was never asked", async () => {
    state.leadRows = [{ id: "lead-1", mobile: CONTACT, whatsapp_opt_in: null }];
    const res = await POST(req({ to: CONTACT, body: "hello" }));
    expect(res.status).toBe(200);
  });

  it("allows a WhatsApp send when no lead matches the number", async () => {
    state.leadRows = [];
    const res = await POST(req({ to: CONTACT, body: "hello" }));
    expect(res.status).toBe(200);
  });

  it("matches a declined lead whose mobile is stored as free text", async () => {
    // leads.mobile is whatever the subbie typed. A raw compare would miss this row and
    // silently message someone who said no.
    state.leadRows = [
      { id: "lead-1", mobile: "07700 900123", whatsapp_opt_in: false },
    ];
    const res = await POST(req({ to: "+447700900123", body: "hello" }));
    expect(res.status).toBe(403);
  });

  it("still TEXTS a lead who declined WhatsApp", async () => {
    // The main consent statement covers "phone, text or email". A WhatsApp refusal must
    // not withdraw a consent the subbie never withdrew.
    state.leadRows = [
      { id: "lead-1", mobile: CONTACT, whatsapp_opt_in: false },
    ];
    const res = await POST(
      req({ to: CONTACT, body: "hello", channel: "sms" }),
    );
    expect(res.status).toBe(200);
  });

  it("refuses a TEMPLATE send to a lead who declined", async () => {
    // A template is deliverable outside the 24h window, so without this the gate would
    // be bypassable by exactly the nudge it most needs to stop.
    state.leadRows = [
      { id: "lead-1", mobile: CONTACT, whatsapp_opt_in: false },
    ];
    const res = await POST(
      req({ to: CONTACT, contentSid: SID, variables: { "1": "Dave" } }),
    );
    expect(res.status).toBe(403);
  });
});
```

- [ ] **Step 6: Run them to verify they fail**

Run: `npx vitest run app/api/admin/whatsapp/send/route.test.ts`
Expected: FAIL — the refusal tests get `200` instead of `403`, because no gate exists yet.

- [ ] **Step 7: Wire the gate into the route**

In `app/api/admin/whatsapp/send/route.ts`, add these imports alongside the existing ones:

```ts
import { normalizeE164 } from "@/lib/admin/phone";
import {
  whatsAppSendAllowed,
  type WhatsAppOptInState,
} from "@/lib/whatsapp/opt-in";
```

Add this helper above `export async function POST`:

> ⚠️ **SUPERSEDED — do NOT implement the code below.** This is the plan as it was
> written, kept for history rather than silently rewritten. The `rows.find(...)` shape —
> prefer `leadId` and stop looking the moment it has an answer — is exactly the lookup
> commit `db80323` removed as a live bypass during this task's own implementation: when a
> stale, deleted, or duplicate `leadId` matched no row, it returned `undefined` (allow)
> even though a DIFFERENT row for the SAME phone number was on file as declined. The
> docstring's "prefers the id… and falls back to the number" is no longer true of the
> shipped route for the same reason. The implemented version collects every row matching
> EITHER key and lets a decline on ANY of them win — see
> `app/api/admin/whatsapp/send/route.ts`'s `whatsAppOptInFor`, and its own docstring,
> for the rule actually shipped.

```ts
/**
 * This lead's WhatsApp opt-in state, or `undefined` when we cannot identify the lead.
 *
 * ONE unfiltered select serves both lookups. `leads.mobile` is free text ("07…",
 * "+44 7…", with spaces), so there is no SQL predicate that would match it reliably —
 * normalising in code is the same rule the inbound webhook already uses
 * (app/api/twilio/incoming/route.ts). Volume is tiny (tens of leads), so a full select is
 * fine; if `leads` ever grows, give the id path its own `.eq("id", …)` query rather than
 * paginating this one.
 *
 * Prefers the id when the caller supplied one — the admin UI always does — and falls back
 * to the number, because `leadId` is optional on this endpoint and degrades to null when
 * malformed.
 */
async function whatsAppOptInFor(
  leadId: string | null,
  contact: string,
): Promise<WhatsAppOptInState> {
  const e164 = normalizeE164(contact);
  const { data } = await getAdminSupabase()
    .from("leads")
    .select("id, mobile, whatsapp_opt_in");
  const rows = (data ?? []) as {
    id: string;
    mobile: string | null;
    whatsapp_opt_in: boolean | null;
  }[];
  const match = rows.find((lead) =>
    leadId
      ? lead.id === leadId
      : e164 !== null && normalizeE164(lead.mobile) === e164,
  );
  // No row: undefined, meaning "no record either way" — never a refusal.
  return match ? (match.whatsapp_opt_in ?? null) : undefined;
}
```

Then insert the gate immediately **before** the existing 24-hour window guard (the `if (channel === "whatsapp" && !isTemplate) {` block), so it covers free-form text and templates alike:

```ts
  // CONSENT GATE — WhatsApp only, and templates included. A template is deliverable
  // outside the 24h window, which is exactly the nudge a declined lead must not receive,
  // so gating only free-form text would leave the rule bypassable by the message that
  // matters most.
  //
  // NOT applied to SMS, deliberately: the main consent statement already covers "phone,
  // text or email", so refusing a text on the strength of a WhatsApp answer would
  // withdraw a consent the subbie never withdrew.
  if (channel === "whatsapp") {
    const decision = whatsAppSendAllowed(
      await whatsAppOptInFor(leadId, contact),
    );
    if (!decision.allowed) {
      // Audited as a denial, like the window refusal above: a message we chose NOT to
      // send is exactly what someone will later need to find.
      await logAdminAction({
        action: "message_sent",
        actor: profile,
        subjectType: "message",
        leadId,
        outcome: "denied",
        metadata: { channel, reason: decision.reason },
      });
      return NextResponse.json({ error: decision.reason }, { status: 403 });
    }
  }
```

- [ ] **Step 8: Run them to verify they pass**

Run: `npx vitest run app/api/admin/whatsapp/send/route.test.ts`
Expected: PASS — the 7 new tests plus every pre-existing window/template test.

- [ ] **Step 9: Run the full suite and lint**

Run: `npx vitest run`
Expected: PASS.

Run: `rtk proxy npm run lint`

- [ ] **Step 10: Commit**

```bash
git add lib/whatsapp/opt-in.ts lib/whatsapp/opt-in.test.ts app/api/admin/whatsapp/send/route.ts app/api/admin/whatsapp/send/route.test.ts
git commit -m "feat(whatsapp): refuse a send to a lead who declined the channel

The send route consulted no consent state at all before this. Only an explicit
decline refuses, so every legacy lead keeps working; templates are covered too,
since an out-of-window nudge is the message a refusal most needs to stop. SMS
is deliberately untouched.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: Show the state to staff, and update the docs

An operator who cannot see the opt-in meets the refusal as a surprise 403 after composing a message. This also brings the prose in line with the code, which this repo treats as part of the change.

**Files:**
- Modify: `app/admin/leads/[id]/page.tsx`
- Modify: `CLAUDE.md`
- Modify: `.claude/rules/lead-capture.md`

**Interfaces:**
- Consumes: `leads.whatsapp_opt_in` and `leads.whatsapp_opt_in_statement_version` (Task 1). No data-layer change is needed — `getLeadDetail` calls `fetchById("leads", id, "*")`, so new columns flow through already.
- Produces: nothing.

- [ ] **Step 1: Add a tri-state field to the consent card**

In `app/admin/leads/[id]/page.tsx`, add this helper next to the existing `YesNo` helper:

```tsx
/**
 * Three-state opt-in badge. Deliberately NOT `YesNo`, which renders null as "No" — the
 * distinction between "never asked" and "declined" is the entire point of the column,
 * and collapsing it here would tell an operator that 33 legacy leads refused us.
 */
function OptInBadge({ value }: { value: unknown }) {
  if (value === null || value === undefined) {
    return <Badge variant="outline">Never asked</Badge>;
  }
  return (
    <Badge variant={value ? "default" : "destructive"}>
      {value ? "Opted in" : "Declined"}
    </Badge>
  );
}
```

Then add these two `Field`s inside the "Consent & provenance" card's `<dl>`, after the `Platform evidence id` field:

```tsx
              <Field
                label="WhatsApp"
                value={<OptInBadge value={lead.whatsapp_opt_in} />}
              />
              <Field
                label="WhatsApp wording version"
                value={fmt(lead.whatsapp_opt_in_statement_version)}
              />
```

- [ ] **Step 2: Verify it typechecks and renders**

Run: `npx tsc --noEmit`
Expected: no errors. (`lead` is a loose record from a `select("*")`, so the new keys need no type change.)

Run: `npx vitest run`
Expected: PASS — no admin page test asserts this card's field count, but run it to be sure.

- [ ] **Step 3: Update CLAUDE.md**

In the **Lead Capture** section of `CLAUDE.md`, add this after the sentence about `leads.consent_method` being server-determined:

```markdown
A **WhatsApp channel opt-in** is captured on the same step and stored three-state:
`leads.whatsapp_opt_in` is **nullable with no default**, because `NULL` means *never
asked* — the 33 rows that predate it, and every import — and must stay distinguishable
from a `false` that means *declined*. `POST /api/admin/whatsapp/send` refuses **only** an
explicit `false` (403 `whatsapp_opt_in_declined`, audited as `denied`), so no existing
lead was blocked when this shipped, and it is scoped to **WhatsApp only** — the main
consent statement already covers "phone, text or email", so a WhatsApp refusal must never
block an SMS. The wording is versioned separately (`WHATSAPP_OPT_IN_STATEMENT`) so the two
statements can be re-worded independently. Note this was the send route's **first** consent
check of any kind. Still NOT built: **STOP/opt-out handling** — nothing in the inbound
webhook honours a later "no", which is a WhatsApp Business Policy gap, not merely a nicety.
```

- [ ] **Step 4: Update the lead-capture rule**

In `.claude/rules/lead-capture.md`, under the **"Consent provenance (how consent was obtained, not just that it was)"** heading, add this bullet immediately after the existing **"Web wording is versioned"** bullet and before the **"Read it at `/admin/lead-imports`"** one:

```markdown
- **The WhatsApp channel opt-in is a SEPARATE, three-state record.** `leads.whatsapp_opt_in`
  is nullable with no default: `NULL` = *never asked* (every pre-existing row and every
  import), `true` = opted in, `false` = declined. The distinction is load-bearing — a
  `NOT NULL DEFAULT false` would recast people who were never asked as people who refused.
  `whatsappOptIn` **is** read from the request body (unlike `consent_method` and `campaign`)
  because it is the subbie's own answer, but only a real boolean counts: an absent or
  malformed field stays `undefined`, never `false`. Its wording version
  (`WHATSAPP_OPT_IN_STATEMENT`, versioned independently of `WEB_CONSENT_STATEMENT`) is
  server-determined and stamped for a **decline** as well as an agreement. Enforced at
  `POST /api/admin/whatsapp/send`, which refuses **only** an explicit `false` — 403
  `whatsapp_opt_in_declined`, audited as `denied` — and only on the WhatsApp channel, since
  the main statement already covers "phone, text or email".
```

While you are in this file, note (do **not** fix here) that its opening paragraph claims "every production lead so far is an *import* … the calculator's own capture step has produced zero live rows". quibo-live now holds 5 `web_form` rows labelled `internal`. Out of scope for this plan; add it to the follow-ups if it is still wrong when you get here.

- [ ] **Step 5: Confirm the privacy disclosure needs no change**

The spec lists this as a check, not an edit, and the expected answer is "no change". Verify rather than assume:

Run: `rtk proxy grep -rn -i "whatsapp" config/subprocessors.ts app/privacy/page.tsx`
Expected: `config/subprocessors.ts` declares Twilio with `purpose: "Sending you SMS and WhatsApp messages"`, and `app/privacy/page.tsx` names no channel list of its own (it renders the sub-processor entries). WhatsApp is therefore already disclosed and **no edit is needed**.

If that grep instead shows an explicit channel list in the privacy copy that omits WhatsApp, stop and raise it — amending a published privacy notice is regulated copy and is not this plan's call to make silently.

- [ ] **Step 6: Run the pre-PR gauntlet**

```bash
npx vitest run
rtk proxy npm run lint
npx tsc --noEmit
```

Then, because server code and the schema changed:

```bash
npm ci
npm run build
npm run preview
```

Expected: all green. `npm ci` inside the worktree is required before `next build` will resolve — without it Turbopack fails at an unrelated file and the error is misleading.

- [ ] **Step 7: Commit**

```bash
git add "app/admin/leads/[id]/page.tsx" CLAUDE.md .claude/rules/lead-capture.md
git commit -m "feat(admin): show the WhatsApp opt-in on the lead, and document it

A tri-state badge rather than YesNo: rendering 'never asked' as 'No' would tell
an operator that every legacy lead refused us.

Co-Authored-By: Claude Opus 5 (1M context) <noreply@anthropic.com>"
```

- [ ] **Step 8: Push and update the PR**

```bash
git push
gh pr ready 398
```

PR #398 currently holds the spec alone and is a draft. Marking it ready is correct once all four tasks are in; retitle it if the reviewer prefers a `feat:` title over the current `docs:` one, since the PR title becomes the squashed commit.

---

## Follow-ups to file, not to build here

These are named in the spec's out-of-scope section. File them in Things (project: Self-filing engine) rather than expanding this plan.

1. **STOP/opt-out handling in the inbound webhook.** We now record a yes with no honoured route to a later no. WhatsApp Business Policy and PECR both want one. The highest-value follow-up of the three.
2. **Aaron's sign-off on the opt-in wording**, replacing `web-whatsapp-2026-08-interim` with a new version id (never by editing that id's text).
3. **Whether MARKETING templates can be widened** for `whatsapp_opt_in = true` leads. `lib/whatsapp/templates.ts` rule 3 invites this, but it buys nothing until an opted-in lead exists, and it needs its own sign-off.

Also pre-existing and unrelated: `CLAUDE.md` lines 291 and 330 say "3 `internal`" leads; quibo-live has 5 since #397.
