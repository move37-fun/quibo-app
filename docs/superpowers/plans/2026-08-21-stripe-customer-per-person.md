# One Stripe Customer Per Person — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give `payments` a `profile_id` and reuse one Stripe Customer per person, so a second mandate stops minting a duplicate Customer for the same human.

**Architecture:** Stripe stays the ledger; Supabase gains one nullable FK column and one read method. `createMandate` looks up the person's existing `stripe_customer_id` before creating one, and the transport splits so the reuse path is not calling a function that promises a Customer it is not creating. No mirror table, no new webhook handling.

**Tech Stack:** Next.js 15 on Cloudflare Workers (OpenNext), Supabase (service-role, RLS-on-no-policies), Stripe via the `stripe` SDK over `fetch`, Vitest, Biome.

**Spec:** `docs/superpowers/specs/2026-08-21-stripe-supabase-linkage-design.md`

## Global Constraints

- **Prerequisite:** PR #369 and PR #366 must be merged first. This plan assumes `POST /api/billing/setup-intent` already resolves a session (`getCurrentProfile()`), already re-derives ownership via `findAdoptableCases`, already takes `email` from `profile.email`, and that `POST /api/billing/charge` **no longer exists**. If any of that is missing, stop — the plan is being run too early.
- **Scope, exactly:** decision **D3** of the spec only. Do NOT build `payment_events` (D4) or any customer-facing billing history (D5). Do NOT add a Supabase reporting layer.
- **Never store card data.** Stripe id references only. This is asserted in the existing `payments` migration comment and must stay true.
- **Never let a caller name a billing-deciding value.** `cohort`, `campaign`, `consentMethod` and now `profileId` are all server-resolved. A `profileId` in a request body must be ignored.
- **`ON DELETE SET NULL`, never `CASCADE`,** on anything pointing at `payments` rows or from `payments` outward: a deleted lead or account must not erase a financial record.
- **`customerForProfile` fails toward minting a NEW Customer** (returns `null` on a read error), never toward throwing. A duplicate Stripe Customer is untidy; a customer who cannot pay is not. This is a deliberate spec decision, not an oversight — do not "fix" it into a throw.
- **English:** repo prose, comments and commits are **British English** (`authorise`, `categorise`, `behaviour`). Identifiers keep whatever spelling their source uses.
- **Commits:** Conventional Commits. **No green, no commit** — `npm test`, `npm run typecheck` and `npm run lint` must pass before every commit.
- **Migration naming:** `<14-digit UTC timestamp>_<label>.sql`, enforced by `test/migrations.test.ts`.
- **Worktree note:** `npm run build` needs `npm ci` inside the worktree (test/typecheck/lint resolve from the parent checkout, Turbopack does not). If typecheck complains about a route under `.next/types/`, run `rm -rf .next && npm run build` — stale generated route types survive a deletion.

---

### Task 1: Add `payments.profile_id`

**Files:**
- Create: `supabase/migrations/20260821120000_payments_profile_id.sql`
- Modify: `lib/privacy/erasure-map.ts` (the `payments` entry's `linkedBy`)
- Test: `test/migrations.test.ts` (existing, generic — no new test file)

**Interfaces:**
- Consumes: nothing.
- Produces: the `payments.profile_id` column that Task 2 reads and writes.

- [ ] **Step 1: Write the migration**

Create `supabase/migrations/20260821120000_payments_profile_id.sql`:

```sql
-- Link a payment to the PERSON, not only to the lead.
--
-- `stripe_customer_id` has always been per payments row, so a second mandate for the
-- same human minted a second Stripe Customer — which happens the first time anyone
-- holds two leads (a second tax year) or retries after a decline. Keying on the
-- profile lets createMandate reuse the Customer it already made for them.
--
-- Why the PROFILE and not the lead: adoption is by magic-link-verified email
-- (lib/live-questions/adopt.ts), so one person legitimately owns several leads.
--
-- ON DELETE SET NULL, exactly like lead_id: a deleted account must not erase a
-- financial record. `payments` is `retain` in lib/privacy/erasure-map.ts.
--
-- RLS is already enabled on public.payments with no policies, and anon/authenticated
-- grants are already revoked (20260709120000_create_payments.sql), so adding a column
-- needs no grant or policy change.

alter table public.payments
  add column if not exists profile_id uuid references public.profiles(id) on delete set null;

create index if not exists payments_profile_id_idx on public.payments (profile_id);

comment on column public.payments.profile_id is
  'Signed-in person this payment belongs to (public.profiles). ON DELETE SET NULL so the financial record survives account deletion, exactly like lead_id. Keyed on the person rather than the lead so one human reuses one Stripe Customer across leads and tax years.';
```

- [ ] **Step 2: Run the migration suite to confirm the file is well-formed**

Run: `npx vitest run test/migrations.test.ts`
Expected: PASS. This suite checks the `<14-digit>_<label>.sql` filename contract and version uniqueness, so a mistyped timestamp fails here rather than silently being skipped by the Supabase CLI.

- [ ] **Step 3: Update the erasure map's note for `payments`**

In `lib/privacy/erasure-map.ts`, find the `payments` entry (it has `disposition: "retain"`) and change its `linkedBy` from:

```ts
    linkedBy: "lead_id (SET NULL)",
```

to:

```ts
    linkedBy: "lead_id (SET NULL), profile_id (SET NULL)",
```

Leave `disposition: "retain"` and the `why` text alone — the retention decision has not changed. This edit exists so the map does not imply the lead is the only route from a person to their payment rows.

- [ ] **Step 4: Run the erasure-map suite**

Run: `npx vitest run lib/privacy/erasure-map.test.ts`
Expected: PASS. That suite asserts table names and dispositions (`retainedTargets()` equals `["admin_audit_log", "payments"]`), not `linkedBy` strings, so this edit is safe by construction.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20260821120000_payments_profile_id.sql lib/privacy/erasure-map.ts
git commit -m "feat(billing): add payments.profile_id

Additive and nullable, ON DELETE SET NULL like lead_id so a deleted account
cannot erase a financial record. Keyed on the person rather than the lead
because adoption is by verified email, so one human legitimately owns several
leads across tax years — and stripe_customer_id being per-row meant a second
mandate minted a second Stripe Customer for the same person."
```

---

### Task 2: Carry `profileId` through `PaymentStore`

**Files:**
- Modify: `lib/billing/store.ts` (`NewMandate`, `PaymentRecord`, `rowToRecord`, `MemoryPaymentStore.createMandate`, `SupabasePaymentStore.createMandate`, and the two `select(...)` column lists in `get` and `latestMandateForLead`)
- Test: `lib/billing/store.test.ts`

**Interfaces:**
- Consumes: the `payments.profile_id` column from Task 1.
- Produces: `NewMandate.profileId?: string` and `PaymentRecord.profileId: string | null`, both used by Tasks 3 and 5.

- [ ] **Step 1: Write the failing test**

Add to `lib/billing/store.test.ts`:

```ts
describe("MemoryPaymentStore — profile_id", () => {
  it("persists and reads back the profile a mandate belongs to", async () => {
    const store = new MemoryPaymentStore();
    const saved = await store.createMandate({
      leadId: "lead-1",
      profileId: "profile-1",
      cohort: "first-20",
      stripeCustomerId: "cus_1",
      stripeSetupIntentId: "seti_1",
      amountPence: 1_000,
      currency: "gbp",
    });
    expect(saved.ok).toBe(true);

    const row = await store.get(String(saved.id));
    expect(row?.profileId).toBe("profile-1");
  });

  it("keeps profileId null when a mandate is created without one", async () => {
    // Nullable on purpose: the one pre-existing live row has no profile until it
    // is backfilled by hand, and it must still be readable and chargeable.
    const store = new MemoryPaymentStore();
    const saved = await store.createMandate({
      leadId: "lead-1",
      cohort: "first-20",
      stripeCustomerId: "cus_1",
      stripeSetupIntentId: "seti_1",
      amountPence: 1_000,
      currency: "gbp",
    });

    const row = await store.get(String(saved.id));
    expect(row?.profileId).toBeNull();
  });
});
```

If `MemoryPaymentStore` is not exported, export it — the existing suite already constructs stores directly.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/billing/store.test.ts`
Expected: FAIL — TypeScript rejects `profileId` on `NewMandate`, or `row?.profileId` is `undefined` rather than `"profile-1"`.

> The repo's PostToolUse quality hook typechecks every `.ts` edit, so it may surface this failure at edit time rather than at test time. Either way, that IS the "verify it fails" evidence.

- [ ] **Step 3: Add the field to both types**

In `lib/billing/store.ts`, add to `NewMandate` (after `leadId`):

```ts
  /**
   * Signed-in person this mandate belongs to, when known.
   *
   * Optional on the TYPE because the one pre-backfill live row has none, but
   * `createMandate` in lib/billing/mandate.ts requires it — the route always has
   * a session, and an optional field there would let a future caller silently
   * re-create the one-Customer-per-mandate bug.
   */
  profileId?: string;
```

Add to `PaymentRecord` (after `leadId`):

```ts
  profileId: string | null;
```

- [ ] **Step 4: Map and persist it**

In `rowToRecord`, add alongside the other mappings:

```ts
    profileId: (row.profile_id as string | null) ?? null,
```

In `SupabasePaymentStore.createMandate`'s `.insert({...})`, add after `lead_id`:

```ts
        profile_id: mandate.profileId ?? null,
```

In `MemoryPaymentStore.createMandate`'s `this.rows.set(id, {...})`, add after `leadId`:

```ts
      profileId: mandate.profileId ?? null,
```

Add `profile_id` to **both** `select(...)` column lists — in `get` and in `latestMandateForLead`. Each currently reads:

```ts
        "id, lead_id, cohort, stripe_customer_id, stripe_setup_intent_id, stripe_payment_method_id, stripe_payment_intent_id, amount_pence, currency, status",
```

and becomes:

```ts
        "id, lead_id, profile_id, cohort, stripe_customer_id, stripe_setup_intent_id, stripe_payment_method_id, stripe_payment_intent_id, amount_pence, currency, status",
```

Missing either one leaves `profileId` permanently null on that read path, which would look exactly like "nobody has a profile yet".

- [ ] **Step 5: Run the tests**

Run: `npx vitest run lib/billing/store.test.ts`
Expected: PASS, including the pre-existing cases.

- [ ] **Step 6: Commit**

```bash
git add lib/billing/store.ts lib/billing/store.test.ts
git commit -m "feat(billing): carry profileId through PaymentStore

Both select lists gain profile_id as well as the insert — omitting either would
leave profileId permanently null on that read path, which reads identically to
'nobody has a profile yet'."
```

---

### Task 3: `customerForProfile` on `PaymentStore`

**Files:**
- Modify: `lib/billing/store.ts` (the `PaymentStore` interface plus both implementations)
- Test: `lib/billing/store.test.ts`

**Interfaces:**
- Consumes: `PaymentRecord.profileId` from Task 2.
- Produces: `customerForProfile(profileId: string): Promise<string | null>` — used by Task 5.

- [ ] **Step 1: Write the failing test**

Add to `lib/billing/store.test.ts`:

```ts
describe("customerForProfile", () => {
  it("returns the person's most recent Stripe Customer id", async () => {
    const store = new MemoryPaymentStore();
    const base = {
      cohort: "first-20",
      stripeSetupIntentId: "seti_1",
      amountPence: 1_000,
      currency: "gbp",
    };
    await store.createMandate({
      ...base,
      leadId: "lead-1",
      profileId: "profile-1",
      stripeCustomerId: "cus_first",
    });
    await store.createMandate({
      ...base,
      leadId: "lead-2",
      profileId: "profile-1",
      stripeCustomerId: "cus_second",
    });

    expect(await store.customerForProfile("profile-1")).toBe("cus_second");
  });

  it("returns null for a profile with no payments", async () => {
    const store = new MemoryPaymentStore();
    expect(await store.customerForProfile("nobody")).toBeNull();
  });

  it("does not leak another person's Customer", async () => {
    // The whole safety property: reusing a Customer across people would put one
    // subbie's saved card behind another subbie's mandate.
    const store = new MemoryPaymentStore();
    await store.createMandate({
      leadId: "lead-1",
      profileId: "profile-1",
      cohort: "first-20",
      stripeCustomerId: "cus_1",
      stripeSetupIntentId: "seti_1",
      amountPence: 1_000,
      currency: "gbp",
    });

    expect(await store.customerForProfile("profile-2")).toBeNull();
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run lib/billing/store.test.ts -t customerForProfile`
Expected: FAIL — `store.customerForProfile is not a function`.

- [ ] **Step 3: Add it to the interface**

In `PaymentStore`, after `latestMandateForLead`:

```ts
  /**
   * The most recent Stripe Customer id for a PERSON, or null when they have none.
   *
   * Lets `createMandate` reuse one Customer per human instead of minting one per
   * mandate. Keyed on the profile rather than the lead because adoption is by
   * verified email, so one person owns several leads across tax years.
   *
   * FAILS TOWARD NULL, deliberately — including on a read error. Null means "mint
   * a new Customer", so the worst outcome of an outage is a duplicate Customer in
   * Stripe. Throwing instead would stop a customer paying, which is worse. Do not
   * "harden" this into an error path.
   */
  customerForProfile(profileId: string): Promise<string | null>;
```

- [ ] **Step 4: Implement it on both stores**

In `MemoryPaymentStore`, after `latestMandateForLead`:

```ts
  async customerForProfile(profileId: string): Promise<string | null> {
    // Insertion order is chronological in a Map, so the last match is the newest —
    // the same assumption latestMandateForLead above makes.
    let found: string | null = null;
    for (const row of this.rows.values()) {
      if (row.profileId === profileId) found = row.stripeCustomerId;
    }
    return found;
  }
```

In `SupabasePaymentStore`, after `latestMandateForLead`:

```ts
  async customerForProfile(profileId: string): Promise<string | null> {
    // ONE column. Same discipline as LeadStore.cohortFor: a billing lookup must
    // not be able to pull PII into the charge path.
    const { data, error } = await this.client
      .from("payments")
      .select("stripe_customer_id")
      .eq("profile_id", profileId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      // Null, not a throw — see the interface doc. A duplicate Customer is
      // untidy; a customer who cannot pay is not.
      console.error("[billing] supabase customer lookup failed", error.message);
      return null;
    }
    return data ? ((data.stripe_customer_id as string | null) ?? null) : null;
  }
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run lib/billing/store.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add lib/billing/store.ts lib/billing/store.test.ts
git commit -m "feat(billing): add customerForProfile to PaymentStore

Selects one column only, like LeadStore.cohortFor, so a billing lookup cannot
pull PII into the charge path. Fails toward null (mint a new Customer) rather
than throwing: a duplicate Customer is untidy, a customer who cannot pay is not."
```

---

### Task 4: Split the Stripe transport

**Files:**
- Modify: `lib/billing/stripe-transport.ts` (replace `createCustomerAndSetupIntent` with `createCustomer` + `createSetupIntentForCustomer`)
- Modify: `lib/billing/stripe-transport.test.ts` (redistribute the existing assertions)
- Test: `lib/billing/stripe-transport.test.ts`

**Interfaces:**
- Consumes: nothing from earlier tasks.
- Produces:
  - `createCustomer(stripe: Stripe, input: { email?: string; leadId?: string; profileId?: string; cohort: string }): Promise<string>` — returns the Customer id.
  - `createSetupIntentForCustomer(stripe: Stripe, input: { customerId: string; leadId?: string; profileId?: string }): Promise<{ setupIntentId: string; clientSecret: string | null }>`
  - Both used by Task 5. `createCustomerAndSetupIntent` is **removed**; its only caller is `lib/billing/mandate.ts`, updated in Task 5.

> ⛔ **The `allow_redirects: "never"` assertion must survive this split.** It is load-bearing — Stripe's default `"always"` offers redirect-based methods that need a `return_url` `CardMandateForm` does not pass, and that cannot be charged off-session later, which is the entire premise of the mandate. It was found by a real sandbox probe (`scripts/stripe-test-probe.mts`), not by reasoning. Move the assertion onto `createSetupIntentForCustomer`; do not delete it while reorganising.

- [ ] **Step 1: Write the failing tests**

Replace the `createCustomerAndSetupIntent` describe block in `lib/billing/stripe-transport.test.ts` with:

```ts
describe("createCustomer", () => {
  it("carries our ids as metadata and no card data", async () => {
    const stripe = {
      customers: { create: vi.fn().mockResolvedValue({ id: "cus_1" }) },
    } as unknown as Stripe;

    const id = await createCustomer(stripe, {
      email: "subbie@example.com",
      leadId: "lead-1",
      profileId: "profile-1",
      cohort: "first-20",
    });

    expect(id).toBe("cus_1");
    const [params] = (stripe.customers.create as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(params.email).toBe("subbie@example.com");
    expect(params.metadata).toEqual({
      leadId: "lead-1",
      profileId: "profile-1",
      cohort: "first-20",
    });
  });

  it("sends empty strings, not undefined, for absent ids", async () => {
    // Stripe metadata values must be strings; undefined is dropped silently,
    // which would leave a Customer that cannot be traced back to us.
    const stripe = {
      customers: { create: vi.fn().mockResolvedValue({ id: "cus_1" }) },
    } as unknown as Stripe;

    await createCustomer(stripe, { cohort: "first-20" });

    const [params] = (stripe.customers.create as ReturnType<typeof vi.fn>).mock
      .calls[0];
    expect(params.metadata).toEqual({
      leadId: "",
      profileId: "",
      cohort: "first-20",
    });
  });
});

describe("createSetupIntentForCustomer", () => {
  it("pins allow_redirects to never", async () => {
    // LOAD-BEARING, found by scripts/stripe-test-probe.mts. Stripe's default
    // ("always") offers redirect methods that need a return_url CardMandateForm
    // does not pass, and that cannot be charged off-session later.
    const stripe = {
      setupIntents: {
        create: vi
          .fn()
          .mockResolvedValue({ id: "seti_1", client_secret: "seti_1_secret" }),
      },
    } as unknown as Stripe;

    await createSetupIntentForCustomer(stripe, { customerId: "cus_1" });

    const [params] = (stripe.setupIntents.create as ReturnType<typeof vi.fn>)
      .mock.calls[0];
    expect(params.automatic_payment_methods).toEqual({
      enabled: true,
      allow_redirects: "never",
    });
    expect(params.usage).toBe("off_session");
    expect(params.customer).toBe("cus_1");
  });

  it("returns the id and client secret", async () => {
    const stripe = {
      setupIntents: {
        create: vi
          .fn()
          .mockResolvedValue({ id: "seti_1", client_secret: "seti_1_secret" }),
      },
    } as unknown as Stripe;

    const result = await createSetupIntentForCustomer(stripe, {
      customerId: "cus_1",
    });

    expect(result).toEqual({
      setupIntentId: "seti_1",
      clientSecret: "seti_1_secret",
    });
  });

  it("passes a null client secret through rather than inventing one", async () => {
    // The caller treats null as a failure; manufacturing a string here would hide
    // a broken mandate behind a form that looks ready.
    const stripe = {
      setupIntents: {
        create: vi
          .fn()
          .mockResolvedValue({ id: "seti_1", client_secret: null }),
      },
    } as unknown as Stripe;

    const result = await createSetupIntentForCustomer(stripe, {
      customerId: "cus_1",
    });

    expect(result.clientSecret).toBeNull();
  });
});
```

Keep every other describe block in the file (`resolveSetupIntentPaymentMethod`, `createOffSessionPaymentIntent`) untouched, and add `createCustomer` / `createSetupIntentForCustomer` to the file's import from `./stripe-transport`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run lib/billing/stripe-transport.test.ts`
Expected: FAIL — `createCustomer is not a function`.

- [ ] **Step 3: Replace the combined function**

In `lib/billing/stripe-transport.ts`, delete `CustomerAndSetupIntentInput`, `CustomerAndSetupIntent` and `createCustomerAndSetupIntent`, and add:

```ts
export interface CustomerInput {
  /** Attached to the Stripe Customer for receipts / dashboard lookup. */
  email?: string;
  /** Our lead id, carried as metadata so a Stripe object points back at us. */
  leadId?: string;
  /** Our profile id, so a Stripe object resolves to a PERSON as well as a lead. */
  profileId?: string;
  /** Cohort tag, carried as metadata. The eligibility check happens upstream. */
  cohort: string;
}

/**
 * Create the Stripe Customer. Split out from the SetupIntent so the
 * reuse path in createMandate can skip it — a function named
 * "createCustomerAndSetupIntent" cannot honestly be called when no Customer is
 * being created.
 *
 * Metadata carries only our own ids — never card data, never refund figures.
 */
export async function createCustomer(
  stripe: Stripe,
  input: CustomerInput,
): Promise<string> {
  const customer = await stripe.customers.create({
    email: input.email,
    // Empty strings rather than undefined: Stripe metadata values must be
    // strings, and undefined is dropped silently — leaving a Customer that
    // cannot be traced back to us.
    metadata: {
      leadId: input.leadId ?? "",
      profileId: input.profileId ?? "",
      cohort: input.cohort,
    },
  });
  return customer.id;
}

export interface SetupIntentInput {
  customerId: string;
  leadId?: string;
  profileId?: string;
}

export interface CreatedSetupIntent {
  setupIntentId: string;
  /** Null if Stripe returned none — the caller treats that as a failure. */
  clientSecret: string | null;
}

/**
 * Create an off-session SetupIntent against an existing Customer.
 *
 * `usage: "off_session"` authenticates the card up front so the later
 * merchant-initiated charge doesn't need the customer back online.
 */
export async function createSetupIntentForCustomer(
  stripe: Stripe,
  input: SetupIntentInput,
): Promise<CreatedSetupIntent> {
  const setupIntent = await stripe.setupIntents.create({
    customer: input.customerId,
    usage: "off_session",
    // allow_redirects: "never" is load-bearing, not a default worth tidying.
    // Stripe's default is "always", which offers redirect-based methods (Klarna,
    // Bancontact, Revolut Pay…). Two things then break: confirming requires a
    // `return_url` that CardMandateForm does not pass, so the mandate fails
    // outright; and a subbie could save a method that cannot be charged
    // off-session later, which is the whole premise of this flow. "never" keeps
    // cards and the card-backed wallets (Link, Apple Pay, Google Pay), all of
    // which a later off-session PaymentIntent can charge. Found by
    // scripts/stripe-test-probe.mts.
    automatic_payment_methods: { enabled: true, allow_redirects: "never" },
    metadata: {
      leadId: input.leadId ?? "",
      profileId: input.profileId ?? "",
    },
  });

  return {
    setupIntentId: setupIntent.id,
    clientSecret: setupIntent.client_secret,
  };
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run lib/billing/stripe-transport.test.ts`
Expected: PASS. `npm run typecheck` will still fail on `lib/billing/mandate.ts`, which is expected — Task 5 fixes that caller.

- [ ] **Step 5: Commit**

Committed together with Task 5, because the repo's "no green, no commit" rule cannot be satisfied while `mandate.ts` still imports the deleted function. Do not commit at this step; proceed to Task 5.

---

### Task 5: Reuse the Customer in `createMandate`

**Files:**
- Modify: `lib/billing/mandate.ts` (the input type and the Stripe/persist block)
- Test: `lib/billing/mandate.test.ts`

**Interfaces:**
- Consumes: `customerForProfile` (Task 3), `createCustomer` and `createSetupIntentForCustomer` (Task 4), `NewMandate.profileId` (Task 2).
- Produces: `createMandate` requiring `profileId: string` — consumed by Task 6.

- [ ] **Step 1: Write the failing tests**

Add to `lib/billing/mandate.test.ts`, following the mocking style already in that file:

```ts
describe("createMandate — one Stripe Customer per person", () => {
  it("REUSES the person's existing Customer instead of creating one", async () => {
    // The bug this fixes: stripe_customer_id was per payments row, so a second
    // mandate (a second tax year, or a retry after a decline) minted a second
    // Stripe Customer for the same human.
    h.store.customerForProfile.mockResolvedValue("cus_existing");

    const result = await createMandate({
      leadId: "lead-2",
      profileId: "profile-1",
      claimPence: 82_900,
    });

    expect(result.ok).toBe(true);
    expect(h.transport.createCustomer).not.toHaveBeenCalled();
    expect(h.transport.createSetupIntentForCustomer).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ customerId: "cus_existing" }),
    );
  });

  it("creates a Customer for a person who has none", async () => {
    h.store.customerForProfile.mockResolvedValue(null);

    const result = await createMandate({
      leadId: "lead-1",
      profileId: "profile-1",
      claimPence: 82_900,
    });

    expect(result.ok).toBe(true);
    expect(h.transport.createCustomer).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ profileId: "profile-1" }),
    );
  });

  it("does NOT reuse across people, even on a matching lead", async () => {
    // customerForProfile is keyed on the profile; this pins that a different
    // person never inherits a saved card.
    h.store.customerForProfile.mockResolvedValue(null);

    await createMandate({
      leadId: "lead-1",
      profileId: "profile-2",
      claimPence: 82_900,
    });

    expect(h.store.customerForProfile).toHaveBeenCalledWith("profile-2");
    expect(h.transport.createCustomer).toHaveBeenCalled();
  });

  it("persists the profileId on the payment row", async () => {
    h.store.customerForProfile.mockResolvedValue(null);

    await createMandate({
      leadId: "lead-1",
      profileId: "profile-1",
      claimPence: 82_900,
    });

    expect(h.store.createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: "profile-1" }),
    );
  });

  it("still mints a Customer when the lookup FAILS", async () => {
    // customerForProfile returns null on a read error as well as on a genuine
    // miss. The duplicate Customer that results is the accepted cost — the
    // alternative is a customer who cannot pay.
    h.store.customerForProfile.mockResolvedValue(null);

    const result = await createMandate({
      leadId: "lead-1",
      profileId: "profile-1",
      claimPence: 82_900,
    });

    expect(result.ok).toBe(true);
    expect(h.transport.createCustomer).toHaveBeenCalled();
  });
});
```

Extend that file's hoisted mocks so `h.store` carries `customerForProfile: vi.fn()` and `h.transport` carries `createCustomer: vi.fn().mockResolvedValue("cus_new")` and `createSetupIntentForCustomer: vi.fn().mockResolvedValue({ setupIntentId: "seti_1", clientSecret: "seti_1_secret" })`, and mock `@/lib/billing/stripe-transport` with both. Reset them in `beforeEach`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run lib/billing/mandate.test.ts`
Expected: FAIL — `createMandate` does not accept `profileId`, and `createCustomerAndSetupIntent` no longer exists.

- [ ] **Step 3: Require `profileId` on the input**

In `lib/billing/mandate.ts`, add to the input interface next to `leadId`:

```ts
  /**
   * Signed-in person this mandate belongs to. REQUIRED, unlike the store's
   * optional column: the setup-intent route always has a verified session, and an
   * optional field here would let a future caller silently re-create the
   * one-Stripe-Customer-per-mandate bug this exists to fix.
   */
  profileId: string;
```

- [ ] **Step 4: Replace the create block with the reuse branch**

Swap the `createCustomerAndSetupIntent` call for:

```ts
    const store = getPaymentStore();

    // Reuse this PERSON's existing Stripe Customer. Keyed on the profile, not the
    // lead: one human can hold several leads across tax years, and a Customer per
    // mandate accumulates duplicates in Stripe for the same person.
    //
    // A null here means either "no Customer yet" or "the lookup failed", and both
    // resolve the same way — mint one. See PaymentStore.customerForProfile for why
    // that is the deliberate direction.
    const existingCustomerId = await store.customerForProfile(input.profileId);
    const customerId =
      existingCustomerId ??
      (await createCustomer(stripe, {
        email: input.email,
        leadId: input.leadId,
        profileId: input.profileId,
        cohort,
      }));

    const { setupIntentId, clientSecret } = await createSetupIntentForCustomer(
      stripe,
      {
        customerId,
        leadId: input.leadId,
        profileId: input.profileId,
      },
    );
```

Update the import from `./stripe-transport` to `createCustomer` and `createSetupIntentForCustomer`. In the `store.createMandate({...})` call below it, add:

```ts
      profileId: input.profileId,
```

and change `getPaymentStore().createMandate(` to `store.createMandate(` so the store is resolved once.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run lib/billing/mandate.test.ts lib/billing/stripe-transport.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit Tasks 4 and 5 together**

```bash
git add lib/billing/stripe-transport.ts lib/billing/stripe-transport.test.ts lib/billing/mandate.ts lib/billing/mandate.test.ts
git commit -m "feat(billing): reuse one Stripe Customer per person

Splits createCustomerAndSetupIntent so the reuse path is not calling a function
that promises a Customer it is not creating, then has createMandate look up the
person's existing customer first. profileId is REQUIRED here though the column
is nullable: the route always has a session, and an optional field would let a
caller silently re-create the per-mandate-Customer bug.

The allow_redirects: never assertion moved to createSetupIntentForCustomer
rather than being dropped — it is load-bearing and was found by a real sandbox
probe, not by reasoning."
```

---

### Task 6: Pass the profile from the route, and update the docs

**Files:**
- Modify: `app/api/billing/setup-intent/route.ts` (the `createMandate` call)
- Modify: `app/api/billing/setup-intent/route.test.ts`
- Modify: `.claude/rules/billing.md`
- Test: `app/api/billing/setup-intent/route.test.ts`

**Interfaces:**
- Consumes: `createMandate` requiring `profileId` (Task 5).
- Produces: nothing — this is the top of the call chain.

- [ ] **Step 1: Write the failing tests**

Add to `app/api/billing/setup-intent/route.test.ts`:

```ts
describe("POST /api/billing/setup-intent — the profile", () => {
  it("passes the SESSION's profile id", async () => {
    await POST(post(VALID));
    expect(createMandate).toHaveBeenCalledWith(
      expect.objectContaining({ profileId: "profile-1" }),
    );
  });

  it("IGNORES a profileId in the body", async () => {
    // Same rule as cohort, campaign, consentMethod and email: a caller must not
    // name the value that decides whose Stripe Customer a card is attached to.
    await POST(post({ ...VALID, profileId: "someone-else" }));

    const [args] = createMandate.mock.calls[0] as [{ profileId?: string }];
    expect(args.profileId).toBe("profile-1");
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run app/api/billing/setup-intent/route.test.ts`
Expected: FAIL — `profileId` is `undefined` in the `createMandate` call.

- [ ] **Step 3: Pass it through**

In the `createMandate({...})` call, add above `email`:

```ts
    // The SESSION's profile, never a body field — it decides whose Stripe
    // Customer this card is attached to.
    profileId: profile.id,
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run app/api/billing/setup-intent/route.test.ts`
Expected: PASS.

- [ ] **Step 5: Update the billing rule doc**

In `.claude/rules/billing.md`, under the **Two-step flow** bullet, add after the `createMandate()` sentence:

```markdown
  - **One Stripe Customer per PERSON since 21 Aug 2026.** `createMandate` requires a `profileId` and calls `PaymentStore.customerForProfile` first, reusing that person's existing `stripe_customer_id` rather than minting one per mandate — `payments.stripe_customer_id` is per row, so a second lead or a post-decline retry used to create a duplicate Customer for the same human. Keyed on the profile, not the lead, because adoption is by verified email and one person legitimately owns several leads across tax years. `customerForProfile` **fails toward null** (mint a new Customer) even on a read error: a duplicate Customer is untidy, a customer who cannot pay is not. `createCustomerAndSetupIntent` was split into `createCustomer` + `createSetupIntentForCustomer` so the reuse path is not calling a function that promises a Customer it is not creating; the load-bearing `allow_redirects: "never"` assertion moved to the latter.
```

- [ ] **Step 6: Run the full suite, then commit**

```bash
npm test && npm run typecheck && npm run lint
git add app/api/billing/setup-intent/route.ts app/api/billing/setup-intent/route.test.ts .claude/rules/billing.md
git commit -m "feat(billing): pass the session's profile into the mandate

A profileId in the request body is ignored, same rule as cohort, campaign,
consentMethod and email — a caller must not name the value that decides whose
Stripe Customer a card is attached to."
```

---

### Task 7: Backfill the one existing live row (manual)

**Files:**
- Modify: `docs/stripe-go-live.md` (§8, the hand-run statement log)

**Interfaces:**
- Consumes: the `profile_id` column from Task 1, deployed to quibo-live.
- Produces: nothing in code.

> Not a code task. The `supabase-live` MCP is **read-only**, so this runs in the Supabase SQL editor, and §8 of `docs/stripe-go-live.md` is the only record it will ever have — the same convention the cohort backfills of 19 Aug follow.

- [ ] **Step 1: Confirm the migration has actually deployed**

Run this read-only query against quibo-live (the `supabase-live` MCP is fine for this):

```sql
select column_name
from information_schema.columns
where table_schema = 'public' and table_name = 'payments' and column_name = 'profile_id';
```

Expected: one row. If empty, the release has not landed — stop.

- [ ] **Step 2: Resolve the profile, and check it is unambiguous**

```sql
select p.id            as payment_id,
       l.email         as lead_email,
       pr.id           as profile_id,
       count(*) over () as profiles_matched
from payments p
join leads l on l.id = p.lead_id
join profiles pr on lower(pr.email) = lower(l.email)
where p.profile_id is null;
```

Expected: exactly one row, with `profiles_matched = 1`.

⛔ **If `profiles_matched` is anything other than 1, stop and leave `profile_id` NULL.** A wrong `profile_id` hands one person's Stripe Customer to another the next time they save a card — strictly worse than no reuse at all. A NULL row simply does not benefit from reuse, which costs nothing (it already has a Customer).

- [ ] **Step 3: Apply the backfill in the Supabase SQL editor**

```sql
update payments p
set profile_id = pr.id,
    updated_at = now()
from leads l, profiles pr
where p.lead_id = l.id
  and lower(pr.email) = lower(l.email)
  and p.profile_id is null;
```

- [ ] **Step 4: Verify**

```sql
select count(*) filter (where profile_id is null) as still_null,
       count(*)                                  as total
from payments;
```

Expected: `still_null = 0`, `total = 1` (or whatever the live count is by then — the point is that no row that *could* be resolved is left NULL).

- [ ] **Step 5: Record it and commit**

Append to §8 of `docs/stripe-go-live.md`: the date, the exact `update` statement as run, the row count it reported, and the `profiles_matched` check that authorised it.

```bash
git add docs/stripe-go-live.md
git commit -m "docs(stripe): record the payments.profile_id backfill

Hand-run in the SQL editor because the supabase-live MCP is read-only, so §8 is
the only history this statement gets — the same reason the 19 Aug cohort
backfills live there."
```

---

## Self-review

**Spec coverage.** D3 (one Customer per person) → Tasks 1–6. The `payments.profile_id` migration of spec §4.1 → Task 1, including the erasure-map `linkedBy` note and the backfill (Task 7, with §4.1's "leave it NULL rather than guess" rule made into an explicit stop). Spec §5's four code changes → Tasks 2, 3, 4, 5, 6 one-for-one, including the transport split and the `allow_redirects` warning. Spec §7's test list → the tests in Tasks 2, 3, 5, 6, plus the nullable-column case from §7's migration bullet (Task 2, Step 1's second test). D1 (Stripe is the ledger) is honoured by omission — no mirror is built. D2 (verified email only) shipped in #369 and is a Global Constraint here. **D4 and D5 have no tasks, deliberately** — the spec defers them with build triggers, and Global Constraints forbids building them.

**Placeholder scan.** No TBDs. Every code step carries the actual code; every test step carries the actual test and the exact command with its expected outcome. Task 7 is the only task without code, and it is manual by necessity (read-only MCP) rather than unspecified — it carries the exact SQL.

**Type consistency.** `profileId` is the field name in `NewMandate` (Task 2), `PaymentRecord` (Task 2), `customerForProfile`'s argument (Task 3), `CustomerInput`/`SetupIntentInput` (Task 4), `createMandate`'s input (Task 5) and the route call (Task 6); `profile_id` is the column and the only snake_case use. `customerForProfile` returns `Promise<string | null>` everywhere it appears. `createCustomer` returns `Promise<string>` (the id, not an object) and Task 5 consumes it as such. `createSetupIntentForCustomer` returns `{ setupIntentId, clientSecret }` in Task 4 and is destructured as exactly those two names in Task 5.

**One deviation from the skill's default, stated on purpose:** Task 4 has no commit of its own. Deleting `createCustomerAndSetupIntent` breaks `mandate.ts` until Task 5 lands, and the repo's "no green, no commit" rule outranks one-commit-per-task. Tasks 4 and 5 share the commit at Task 5 Step 6.
