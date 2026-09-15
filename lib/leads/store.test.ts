import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { TAX_YEAR } from "@/config/tax-rates";
import { type Lead, memoryLeadStore, SupabaseLeadStore } from "./store";

/**
 * Covers ONE property: a rejection from the partial unique index
 * `leads_consent_evidence_ref_key` is reported as `duplicateEvidenceRef` with the
 * existing row's id, not as a generic failure.
 *
 * It is the mechanism the whole Facebook lead-form intake rests on — it is what turns
 * a retried n8n delivery into a no-op instead of a second WhatsApp message to a real
 * person — so it is asserted here rather than trusted from the caller's mocks alone.
 */

const lead: Lead = {
  product: "other",
  source: "meta_lead_ads",
  name: "Dave Plumber",
  mobile: "+447700900123",
  email: "dave@example.com",
  consent: true,
  consentAt: "2026-08-28T10:00:00.000Z",
  consentMethod: "meta_lead_form",
  consentEvidenceRef: "l:123",
  taxYear: TAX_YEAR,
};

type PgError = { code: string; message: string; details: string | null };

/**
 * Minimal stand-in for the two chains `save()` uses: the insert
 * (`.insert().select().single()`) and the duplicate re-read
 * (`.select().eq().maybeSingle()`). Deliberately not a full client — a fuller fake
 * would only test itself.
 */
function fakeClient(insertError: PgError | null, existingId: string | null) {
  return {
    from: () => ({
      insert: () => ({
        select: () => ({
          single: async () => ({
            data: insertError ? null : { id: "new-id" },
            error: insertError,
          }),
        }),
      }),
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: existingId ? { id: existingId } : null,
            error: null,
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
}

const duplicate: PgError = {
  code: "23505",
  message:
    'duplicate key value violates unique constraint "leads_consent_evidence_ref_key"',
  details: "Key (consent_evidence_ref)=(l:123) already exists.",
};

describe("SupabaseLeadStore.save", () => {
  it("reports a repeat consent evidence ref with the existing row's id", async () => {
    const store = new SupabaseLeadStore(fakeClient(duplicate, "existing-id"));

    expect(await store.save(lead)).toMatchObject({
      ok: false,
      duplicateEvidenceRef: true,
      id: "existing-id",
    });
  });

  // No id rather than a wrong one: the caller refuses on this, and refusing is safe.
  it("omits the id when the existing row cannot be re-read", async () => {
    const store = new SupabaseLeadStore(fakeClient(duplicate, null));
    const result = await store.save(lead);

    expect(result.duplicateEvidenceRef).toBe(true);
    expect(result.id).toBeUndefined();
  });

  // A unique violation on some OTHER constraint is a genuine fault — mistaking it for
  // an already-seen consent event would silently drop a real lead.
  it("does not mistake another unique violation for a repeat consent event", async () => {
    const store = new SupabaseLeadStore(
      fakeClient(
        {
          code: "23505",
          message:
            'duplicate key value violates unique constraint "leads_pkey"',
          details: null,
        },
        "existing-id",
      ),
    );
    const result = await store.save(lead);

    expect(result.ok).toBe(false);
    expect(result.duplicateEvidenceRef).toBeUndefined();
  });

  it("returns the new id on a clean insert", async () => {
    const store = new SupabaseLeadStore(fakeClient(null, null));

    expect(await store.save(lead)).toEqual({ ok: true, id: "new-id" });
  });
});

describe("memoryLeadStore", () => {
  // Parity with the index above, so idempotency does not silently stop holding in
  // local dev — where the same retry would message the same person twice.
  it("reports a repeat consent evidence ref instead of inserting twice", async () => {
    const first = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:memory-1",
    });
    const second = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:memory-1",
    });

    expect(first.ok).toBe(true);
    expect(second).toMatchObject({
      ok: false,
      duplicateEvidenceRef: true,
      id: first.id,
    });
  });
});

/**
 * The return-link throttle (Stage 2 — "one lead per email"): covers both `LeadStore`
 * implementations, mirroring the pair above (`lastSignInLinkSentAt` /
 * `recordSignInLinkSent`) since Task 4 consumes the read and write on either backend.
 */
describe("SupabaseLeadStore return-link throttle", () => {
  /**
   * Stand-in for the `.select().eq().maybeSingle()` chain the read uses, and for the
   * `.update().eq()` chain the write uses. Deliberately minimal, like `fakeClient`
   * above — a fuller fake would only test itself.
   */
  function throttleClient(
    readResult: { data: unknown; error: PgError | null },
    updateError: PgError | null,
  ) {
    return {
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => readResult,
          }),
        }),
        update: () => ({
          eq: async () => ({ error: updateError }),
        }),
      }),
    } as unknown as SupabaseClient;
  }

  it("returns the stamp when one is stored", async () => {
    const store = new SupabaseLeadStore(
      throttleClient(
        {
          data: { last_return_link_sent_at: "2026-09-15T10:00:00.000Z" },
          error: null,
        },
        null,
      ),
    );

    expect(await store.lastReturnLinkSentAt("lead-1")).toBe(
      "2026-09-15T10:00:00.000Z",
    );
  });

  // NULL is the common case (never sent) and must read as "may send" — asserted
  // separately from the read-error case below, since both return null but for
  // different reasons and neither may be conflated with the other in a future edit.
  it("returns null when no stamp is stored yet", async () => {
    const store = new SupabaseLeadStore(
      throttleClient(
        { data: { last_return_link_sent_at: null }, error: null },
        null,
      ),
    );

    expect(await store.lastReturnLinkSentAt("lead-1")).toBeNull();
  });

  // A read error must PERMIT the send, not block a returning subbie over a transient
  // database fault — the same posture as lastSignInLinkSentAt.
  it("returns null (permits the send) on a read error", async () => {
    const store = new SupabaseLeadStore(
      throttleClient(
        { data: null, error: { code: "500", message: "boom", details: null } },
        null,
      ),
    );

    expect(await store.lastReturnLinkSentAt("lead-1")).toBeNull();
  });

  // The write is self-swallowing: by the time it runs the link has already gone out,
  // so a write failure must not throw and turn a delivered send into an error response.
  it("swallows a write failure instead of throwing", async () => {
    const store = new SupabaseLeadStore(
      throttleClient(
        { data: null, error: null },
        { code: "500", message: "boom", details: null },
      ),
    );

    await expect(store.recordReturnLinkSent("lead-1")).resolves.toBeUndefined();
  });
});

describe("memoryLeadStore return-link throttle", () => {
  it("reads null before any send is recorded, and the stamp after", async () => {
    const first = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:throttle-1",
    });
    const leadId = first.id as string;

    expect(await memoryLeadStore.lastReturnLinkSentAt(leadId)).toBeNull();

    await memoryLeadStore.recordReturnLinkSent(leadId);
    const stamp = await memoryLeadStore.lastReturnLinkSentAt(leadId);

    expect(stamp).not.toBeNull();
    expect(new Date(stamp as string).toString()).not.toBe("Invalid Date");
  });

  // The throttle stamp is kept in a private side map, not on the saved Lead itself
  // (see the comment on MemoryLeadStore's `returnLinkSentAt` field) — recording a
  // return-link send must never appear on the stored lead's own fields, which is what
  // `all()` exposes for test/dev inspection.
  it("does not add the stamp onto the stored lead", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:throttle-2",
    });
    const leadId = saved.id as string;

    await memoryLeadStore.recordReturnLinkSent(leadId);

    const stored = (
      memoryLeadStore as unknown as {
        all(): readonly Record<string, unknown>[];
      }
    )
      .all()
      .find((l) => l.id === leadId);
    expect(stored).not.toHaveProperty("lastReturnLinkSentAt");
    expect(stored).not.toHaveProperty("last_return_link_sent_at");
  });

  // Independent of the sign-in-link stamp: recording one must not affect the other,
  // matching the migration's reasoning for a separate column rather than a shared one.
  it("keeps the return-link stamp independent of the sign-in-link stamp", async () => {
    const saved = await memoryLeadStore.save({
      ...lead,
      consentEvidenceRef: "l:throttle-3",
    });
    const leadId = saved.id as string;

    await memoryLeadStore.recordSignInLinkSent(leadId);

    expect(await memoryLeadStore.lastReturnLinkSentAt(leadId)).toBeNull();
  });
});
