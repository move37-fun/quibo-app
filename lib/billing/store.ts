/**
 * Payment (billing) persistence.
 *
 * Everything that records a Stripe mandate or charge goes through `PaymentStore`.
 * Use `getPaymentStore()` (server-side) to get the right implementation: a
 * Supabase-backed store when the environment is configured, otherwise the
 * in-memory stub (local dev / tests). Call sites never branch on the
 * implementation. Mirrors lib/leads/store.ts exactly.
 *
 * We store ONLY Stripe id references (customer / setup-intent / payment-method /
 * payment-intent) — NEVER raw card data. Card details live only in Stripe.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isAdPurchaseCohort } from "@/lib/marketing/ad-offer";
import { getServiceSupabase } from "@/lib/supabase/server";

/**
 * Lifecycle status of a payment record.
 *  - mandate_pending: Customer + SetupIntent created; card not yet saved.
 *  - mandate_saved:   SetupIntent succeeded; payment method attached and stored.
 *  - charge_pending:  off-session PaymentIntent created; awaiting final status.
 *  - succeeded:       charge confirmed (via webhook or synchronous confirm).
 *  - failed:          charge declined / errored (via webhook or synchronous confirm).
 *  - refunded:        full ad purchase refund; no longer grants ad access.
 */
export type PaymentStatus =
  | "mandate_pending"
  | "mandate_saved"
  | "charge_pending"
  | "succeeded"
  | "failed"
  | "refunded";

/** A new mandate record, created when the SetupIntent is minted. */
export interface NewMandate {
  /** Captured lead this payment belongs to, when known. */
  leadId?: string;
  /**
   * Signed-in person this mandate belongs to, when known.
   *
   * Optional on the TYPE because the one pre-backfill live row has none, but
   * `createMandate` in lib/billing/mandate.ts requires it — the route always has
   * a session, and an optional field there would let a future caller silently
   * re-create the one-Customer-per-mandate bug.
   */
  profileId?: string;
  /** Cohort tag (only the paid cohort is ever charged — see config/billing.ts). */
  cohort?: string;
  /** Stripe Customer id (cus_…). */
  stripeCustomerId: string;
  /** Stripe SetupIntent id (seti_…); used to resolve the saved card at charge time. */
  stripeSetupIntentId: string;
  /** Fee amount in pence this mandate is for (snapshot of config at mint time). */
  amountPence: number;
  /** Currency, e.g. "gbp". */
  currency: string;
}

/** A payment row as read back (only the fields callers need). */
export interface PaymentRecord {
  id: string;
  leadId: string | null;
  profileId: string | null;
  cohort: string | null;
  stripeCustomerId: string;
  stripeSetupIntentId: string | null;
  stripePaymentMethodId: string | null;
  stripePaymentIntentId: string | null;
  amountPence: number | null;
  currency: string | null;
  status: PaymentStatus;
  /** Reservation time bounds replays within Stripe idempotency retention. */
  updatedAt?: string;
}

export interface SaveResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface PaymentStore {
  /** Write-once purchase association. Missing new schema fails closed. */
  bindPaymentAuthorization(
    paymentId: string,
    authorizationId: string,
    leadId: string,
  ): Promise<boolean>;
  authorizationForPayment(
    paymentId: string,
    leadId: string,
  ): Promise<string | null | "unavailable">;
  /** Insert a mandate record; returns the new payment id. */
  createMandate(mandate: NewMandate): Promise<SaveResult>;
  /** Read a payment record by id (null if not found). */
  get(id: string): Promise<PaymentRecord | null>;
  /**
   * The most recent mandate for a lead, or null when they have none.
   *
   * Exists so the charge can find its own payment record from the lead the
   * SERVER already knows, instead of accepting a `paymentId` from the request. A
   * client-supplied payment id would let one customer name another customer's
   * mandate and charge their card — the same instinct as
   * `/api/dashboard/authorize` recomputing the figure rather than trusting it.
   */
  latestMandateForLead(leadId: string): Promise<PaymentRecord | null>;
  /** Any confirmed charge for this lead. Read errors must fail closed. */
  successfulPaymentForLead(leadId: string): Promise<PaymentRecord | null>;
  /** Any unsettled charge, including an older replaced mandate. Fails closed. */
  pendingPaymentForLead(leadId: string): Promise<PaymentRecord | null>;
  /** Atomically reserve the purchase before contacting Stripe. */
  claimCharge(id: string): Promise<boolean>;
  /** Release only a definitive decline with no PaymentIntent, never a network timeout. */
  releaseUnsentCharge(id: string): Promise<SaveResult>;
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
  /** Attach the resolved payment method and mark the mandate saved. */
  attachPaymentMethod(id: string, paymentMethodId: string): Promise<SaveResult>;
  /** Record the charge attempt (PaymentIntent id) and mark it charge_pending. */
  recordChargeAttempt(id: string, paymentIntentId: string): Promise<SaveResult>;
  /** Update the final charge status, keyed by PaymentIntent id (webhook path). */
  updateChargeStatus(
    paymentIntentId: string,
    status: Extract<PaymentStatus, "succeeded" | "failed">,
    lastError?: string,
  ): Promise<SaveResult>;
}

/* ------------------------------------------------------------------ */
/* In-memory stub                                                      */
/* ------------------------------------------------------------------ */

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance — fine
 * for local dev and wiring up the flow; replaced by Supabase when configured.
 */
export class MemoryPaymentStore implements PaymentStore {
  private readonly authorizationIds = new Map<string, string>();
  async bindPaymentAuthorization(
    paymentId: string,
    authorizationId: string,
    leadId: string,
  ): Promise<boolean> {
    if (this.rows.get(paymentId)?.leadId !== leadId) return false;
    const prior = this.authorizationIds.get(paymentId);
    if (prior && prior !== authorizationId) return false;
    this.authorizationIds.set(paymentId, authorizationId);
    return true;
  }
  async authorizationForPayment(paymentId: string, leadId: string) {
    return this.rows.get(paymentId)?.leadId === leadId
      ? (this.authorizationIds.get(paymentId) ?? null)
      : null;
  }
  private rows = new Map<string, PaymentRecord>();
  private seq = 0;

  async createMandate(mandate: NewMandate): Promise<SaveResult> {
    const id = `pay_${++this.seq}`;
    this.rows.set(id, {
      id,
      leadId: mandate.leadId ?? null,
      profileId: mandate.profileId ?? null,
      cohort: mandate.cohort ?? null,
      stripeCustomerId: mandate.stripeCustomerId,
      stripeSetupIntentId: mandate.stripeSetupIntentId,
      stripePaymentMethodId: null,
      stripePaymentIntentId: null,
      amountPence: mandate.amountPence,
      currency: mandate.currency,
      status: "mandate_pending",
      updatedAt: new Date().toISOString(),
    });
    // Visible in dev so we can confirm the flow without a DB.
    // eslint-disable-next-line no-console
    console.info("[billing] mandate saved (stub, not persisted)", { id });
    return { ok: true, id };
  }

  async get(id: string): Promise<PaymentRecord | null> {
    return this.rows.get(id) ?? null;
  }

  async latestMandateForLead(leadId: string): Promise<PaymentRecord | null> {
    // Insertion order is chronological in a Map, so the last match is the newest.
    let found: PaymentRecord | null = null;
    for (const row of this.rows.values()) {
      if (row.leadId === leadId) found = row;
    }
    return found;
  }

  async successfulPaymentForLead(
    leadId: string,
  ): Promise<PaymentRecord | null> {
    for (const row of this.rows.values()) {
      if (
        row.leadId === leadId &&
        row.status === "succeeded" &&
        (!isAdPurchaseCohort(row.cohort) || this.authorizationIds.has(row.id))
      )
        return row;
    }
    return null;
  }

  async pendingPaymentForLead(leadId: string): Promise<PaymentRecord | null> {
    return (
      [...this.rows.values()].find(
        (row) => row.leadId === leadId && row.status === "charge_pending",
      ) ?? null
    );
  }
  async claimCharge(id: string): Promise<boolean> {
    const row = this.rows.get(id);
    if (!row) return false;
    if (
      [...this.rows.values()].some(
        (other) =>
          other.id !== id &&
          other.leadId !== null &&
          other.leadId === row.leadId &&
          (other.status === "charge_pending" || other.status === "succeeded"),
      )
    )
      return false;
    if (row.status === "charge_pending")
      return (
        !row.stripePaymentIntentId &&
        !!row.updatedAt &&
        Date.now() - Date.parse(row.updatedAt) < 23 * 60 * 60 * 1000
      );
    if (row.status !== "mandate_saved" && row.status !== "failed") return false;
    if (
      [...this.rows.values()].some(
        (other) =>
          other.leadId !== null &&
          other.leadId === row.leadId &&
          (other.status === "charge_pending" || other.status === "succeeded"),
      )
    )
      return false;
    row.status = "charge_pending";
    row.updatedAt = new Date().toISOString();
    return true;
  }
  async releaseUnsentCharge(id: string): Promise<SaveResult> {
    const row = this.rows.get(id);
    if (row?.status !== "charge_pending" || row.stripePaymentIntentId)
      return { ok: false };
    row.status = "failed";
    return { ok: true, id };
  }

  async customerForProfile(profileId: string): Promise<string | null> {
    // Insertion order is chronological in a Map, so the last match is the newest —
    // the same assumption latestMandateForLead above makes.
    let found: string | null = null;
    for (const row of this.rows.values()) {
      if (row.profileId === profileId) found = row.stripeCustomerId;
    }
    return found;
  }

  async attachPaymentMethod(
    id: string,
    paymentMethodId: string,
  ): Promise<SaveResult> {
    const row = this.rows.get(id);
    if (!row) return { ok: false, error: "Payment not found." };
    if (row.status === "charge_pending" || row.status === "succeeded")
      return { ok: false };
    row.stripePaymentMethodId = paymentMethodId;
    row.status = "mandate_saved";
    return { ok: true, id };
  }

  async recordChargeAttempt(
    id: string,
    paymentIntentId: string,
  ): Promise<SaveResult> {
    const row = this.rows.get(id);
    if (!row) return { ok: false, error: "Payment not found." };
    if (row.status === "succeeded") return { ok: true, id };
    row.stripePaymentIntentId = paymentIntentId;
    row.status = "charge_pending";
    return { ok: true, id };
  }

  async updateChargeStatus(
    paymentIntentId: string,
    status: Extract<PaymentStatus, "succeeded" | "failed">,
  ): Promise<SaveResult> {
    for (const row of this.rows.values()) {
      if (row.stripePaymentIntentId === paymentIntentId) {
        if (row.status !== "succeeded" || status === "succeeded")
          row.status = status;
        return { ok: true, id: row.id };
      }
    }
    return { ok: false, error: "Payment not found." };
  }

  /** Test/dev helper — not part of the PaymentStore interface. */
  all(): readonly PaymentRecord[] {
    return [...this.rows.values()];
  }
}

export const memoryPaymentStore: PaymentStore = new MemoryPaymentStore();

/* ------------------------------------------------------------------ */
/* Supabase-backed store                                               */
/* ------------------------------------------------------------------ */

/** Map a raw `payments` row (snake_case) to a PaymentRecord. */
function rowToRecord(row: Record<string, unknown>): PaymentRecord {
  return {
    id: String(row.id),
    leadId: (row.lead_id as string | null) ?? null,
    profileId: (row.profile_id as string | null) ?? null,
    cohort: (row.cohort as string | null) ?? null,
    stripeCustomerId: String(row.stripe_customer_id),
    stripeSetupIntentId: (row.stripe_setup_intent_id as string | null) ?? null,
    stripePaymentMethodId:
      (row.stripe_payment_method_id as string | null) ?? null,
    stripePaymentIntentId:
      (row.stripe_payment_intent_id as string | null) ?? null,
    amountPence: (row.amount_pence as number | null) ?? null,
    currency: (row.currency as string | null) ?? null,
    status: row.status as PaymentStatus,
    updatedAt: row.updated_at as string | undefined,
  };
}

/**
 * Supabase-backed store. Reads/writes the `payments` table using the service-role
 * client (RLS-bypassing), so it must only run server-side. Inserts/updates name
 * their columns explicitly — an omitted field is silently dropped.
 */
export class SupabasePaymentStore implements PaymentStore {
  constructor(private readonly client: SupabaseClient) {}

  async authorizationForPayment(
    paymentId: string,
    leadId: string,
  ): Promise<string | null | "unavailable"> {
    const { data, error } = await this.client
      .from("payments")
      .select("return_authorization_id")
      .eq("id", paymentId)
      .eq("lead_id", leadId)
      // Binding verification follows a PATCH in the same server render.
      .abortSignal(new AbortController().signal)
      .maybeSingle();
    return error ? "unavailable" : (data?.return_authorization_id ?? null);
  }
  async bindPaymentAuthorization(
    paymentId: string,
    authorizationId: string,
    leadId: string,
  ): Promise<boolean> {
    const { error } = await this.client
      .from("payments")
      .update({ return_authorization_id: authorizationId })
      .eq("id", paymentId)
      .eq("lead_id", leadId)
      .is("return_authorization_id", null);
    if (error) return false;
    return (
      (await this.authorizationForPayment(paymentId, leadId)) ===
      authorizationId
    );
  }

  async createMandate(mandate: NewMandate): Promise<SaveResult> {
    const { data, error } = await this.client
      .from("payments")
      .insert({
        lead_id: mandate.leadId ?? null,
        profile_id: mandate.profileId ?? null,
        cohort: mandate.cohort ?? null,
        stripe_customer_id: mandate.stripeCustomerId,
        stripe_setup_intent_id: mandate.stripeSetupIntentId,
        amount_pence: mandate.amountPence,
        currency: mandate.currency,
        status: "mandate_pending",
      })
      .select("id")
      .single();

    if (error) {
      console.error("[billing] supabase mandate insert failed", error.message);
      return {
        ok: false,
        error: "Could not start payment setup. Please try again.",
      };
    }
    return { ok: true, id: String(data.id) };
  }

  async get(id: string): Promise<PaymentRecord | null> {
    const { data, error } = await this.client
      .from("payments")
      .select(
        "id, lead_id, profile_id, cohort, stripe_customer_id, stripe_setup_intent_id, stripe_payment_method_id, stripe_payment_intent_id, amount_pence, currency, status, updated_at",
      )
      .eq("id", id)
      .maybeSingle();

    if (error) {
      console.error("[billing] supabase payment read failed", error.message);
      return null;
    }
    return data ? rowToRecord(data) : null;
  }

  async latestMandateForLead(leadId: string): Promise<PaymentRecord | null> {
    const { data, error } = await this.client
      .from("payments")
      .select(
        "id, lead_id, profile_id, cohort, stripe_customer_id, stripe_setup_intent_id, stripe_payment_method_id, stripe_payment_intent_id, amount_pence, currency, status, updated_at",
      )
      .eq("lead_id", leadId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("[billing] supabase mandate lookup failed", error.message);
      return null;
    }
    return data ? rowToRecord(data) : null;
  }

  async successfulPaymentForLead(
    leadId: string,
  ): Promise<PaymentRecord | null> {
    const { data, error } = await this.client
      .from("payments")
      .select(
        "id, lead_id, profile_id, cohort, stripe_customer_id, stripe_setup_intent_id, stripe_payment_method_id, stripe_payment_intent_id, amount_pence, currency, status, updated_at, return_authorization_id",
      )
      .eq("lead_id", leadId)
      .eq("status", "succeeded")
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) {
      console.error(
        "[billing] successful payment lookup failed",
        error.message,
      );
      throw new Error("Could not verify payment status.");
    }
    const eligible = data?.find(
      (row) => !isAdPurchaseCohort(row.cohort) || !!row.return_authorization_id,
    );
    return eligible ? rowToRecord(eligible) : null;
  }

  async pendingPaymentForLead(leadId: string): Promise<PaymentRecord | null> {
    const { data, error } = await this.client
      .from("payments")
      .select(
        "id, lead_id, profile_id, cohort, stripe_customer_id, stripe_setup_intent_id, stripe_payment_method_id, stripe_payment_intent_id, amount_pence, currency, status, updated_at",
      )
      .eq("lead_id", leadId)
      .eq("status", "charge_pending")
      .limit(1)
      .maybeSingle();
    if (error) throw new Error("Could not verify pending payment status.");
    return data ? rowToRecord(data) : null;
  }
  async claimCharge(id: string): Promise<boolean> {
    const { data, error } = await this.client.rpc("claim_filing_fee_charge", {
      p_payment_id: id,
    });
    // Missing migration or failed reads must never contact Stripe.
    if (error) {
      console.error("[billing] could not claim charge", error.message);
      return false;
    }
    return data === true;
  }
  async releaseUnsentCharge(id: string): Promise<SaveResult> {
    const { error } = await this.client
      .from("payments")
      .update({ status: "failed", updated_at: new Date().toISOString() })
      .eq("id", id)
      .eq("status", "charge_pending")
      .is("stripe_payment_intent_id", null);
    return { ok: !error, id };
  }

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

  async attachPaymentMethod(
    id: string,
    paymentMethodId: string,
  ): Promise<SaveResult> {
    const { error } = await this.client
      .from("payments")
      .update({
        stripe_payment_method_id: paymentMethodId,
        status: "mandate_saved",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .in("status", ["mandate_pending", "mandate_saved", "failed"]);

    if (error) {
      console.error("[billing] supabase attach pm failed", error.message);
      return { ok: false, error: "Could not save payment method." };
    }
    return { ok: true, id };
  }

  async recordChargeAttempt(
    id: string,
    paymentIntentId: string,
  ): Promise<SaveResult> {
    const { error } = await this.client
      .from("payments")
      .update({
        stripe_payment_intent_id: paymentIntentId,
        status: "charge_pending",
        updated_at: new Date().toISOString(),
      })
      .eq("id", id)
      .neq("status", "succeeded");

    if (error) {
      console.error("[billing] supabase record charge failed", error.message);
      return { ok: false, error: "Could not record charge." };
    }
    return { ok: true, id };
  }

  async updateChargeStatus(
    paymentIntentId: string,
    status: Extract<PaymentStatus, "succeeded" | "failed">,
    lastError?: string,
  ): Promise<SaveResult> {
    const query = this.client
      .from("payments")
      .update({
        status,
        last_error: lastError ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("stripe_payment_intent_id", paymentIntentId);
    const { data, error } = await (status === "failed"
      ? query.neq("status", "succeeded")
      : query
    )
      .select("id")
      .maybeSingle();

    if (error) {
      console.error("[billing] supabase update status failed", error.message);
      return { ok: false, error: "Could not update charge status." };
    }
    if (!data) return { ok: false, error: "Payment not found for intent." };
    return { ok: true, id: String(data.id) };
  }
}

/**
 * Return the active payment store for the current environment (server-side only).
 * Supabase when configured; the in-memory stub otherwise (so local dev and tests
 * work with no database).
 */
export function getPaymentStore(): PaymentStore {
  const client = getServiceSupabase();
  return client ? new SupabasePaymentStore(client) : memoryPaymentStore;
}
