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
