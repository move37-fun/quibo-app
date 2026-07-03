/**
 * Lead persistence.
 *
 * Everything that captures a lead goes through `LeadStore`. Use `getLeadStore()`
 * (server-side) to get the right implementation: a Supabase-backed store when
 * the environment is configured, otherwise the in-memory stub (local dev /
 * tests). Call sites never branch on the implementation.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface Lead {
  /** Trade product the lead came from, e.g. "plumber". */
  product: string;
  /** Where the lead originated — the calculator slug / page. */
  source: string;
  name: string;
  mobile: string;
  email: string;
  /** Explicit consent to be contacted. */
  consent: boolean;
  /** ISO-8601 timestamp of the moment consent was given (form submission time). */
  consentAt: string;
  /** Captured from `?ref=` on the URL, if present. */
  ref?: string;
  /**
   * Anonymous browser session id (cookie qb_sid) at capture time. Stamped onto the
   * row so anonymous `calc_done` events for this session can be joined to the lead.
   */
  sessionId?: string;
  /**
   * Free-text trade the subbie typed on the "Other" calculator capture step
   * ("window fitter", "scaffolder", …). Follow-up metadata only — never read by
   * the calculation engine and never feeds the estimate. Absent for named trades.
   */
  selfDescribedTrade?: string;
  /**
   * Tax year the subbie said they're claiming for ("2024/25", "2023/24", …),
   * chosen on the calculator's tax-year selector. Follow-up metadata ONLY — never
   * read by the calculation engine and never feeds the estimate (the on-screen
   * figure is always computed on the signed-off 2025/26 rates). Absent if not set.
   */
  taxYear?: string;
  /**
   * Capital items entered in the calculator's advanced block (£): assets bought
   * and assets sold this year. CAPTURE ONLY — never read by the calculation
   * engine and never feed the estimate. Capital assets have no single tax
   * treatment (AIA in-year / written-down carry-forward / no claim), so they're
   * stored raw for the accountant to apply the right treatment case by case.
   * Absent when the subbie leaves them blank.
   *
   * TODO(handoff): surface asset_purchases / asset_disposals to the accountant
   * handoff when it's built (not yet — see CLAUDE.md). Capture-only; the engine
   * never touches them.
   */
  assetPurchases?: number;
  assetDisposals?: number;
}

/** Result of a capture attempt. */
export interface SaveLeadResult {
  ok: boolean;
  id?: string;
  error?: string;
}

export interface LeadStore {
  save(lead: Lead): Promise<SaveLeadResult>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance —
 * fine for local dev and wiring up the UI; replace before launch.
 */
class MemoryLeadStore implements LeadStore {
  private leads: (Lead & { id: string })[] = [];
  private seq = 0;

  async save(lead: Lead): Promise<SaveLeadResult> {
    if (!lead.consent) {
      return { ok: false, error: "Consent is required to capture a lead." };
    }
    const id = `lead_${++this.seq}`;
    this.leads.push({ ...lead, id });
    // Visible in dev so we can confirm the flow without a DB.
    // eslint-disable-next-line no-console
    console.info("[leads] saved (stub, not persisted)", { id, ...lead });
    return { ok: true, id };
  }

  /** Test/dev helper — not part of the LeadStore interface. */
  all(): readonly (Lead & { id: string })[] {
    return this.leads;
  }
}

export const memoryLeadStore: LeadStore = new MemoryLeadStore();

/**
 * Supabase-backed store. Inserts into the `leads` table using the service-role
 * client (RLS-bypassing), so it must only run server-side.
 */
export class SupabaseLeadStore implements LeadStore {
  constructor(private readonly client: SupabaseClient) {}

  async save(lead: Lead): Promise<SaveLeadResult> {
    if (!lead.consent) {
      return { ok: false, error: "Consent is required to capture a lead." };
    }

    const { data, error } = await this.client
      .from("leads")
      .insert({
        product: lead.product,
        source: lead.source,
        name: lead.name,
        mobile: lead.mobile,
        email: lead.email,
        consent: lead.consent,
        consent_at: lead.consentAt,
        ref: lead.ref ?? null,
        session_id: lead.sessionId ?? null,
        self_described_trade: lead.selfDescribedTrade ?? null,
        tax_year: lead.taxYear ?? null,
        // Capture-only capital items (see Lead). Must be listed here explicitly —
        // this insert names its columns, so an omitted field is silently dropped.
        asset_purchases: lead.assetPurchases ?? null,
        asset_disposals: lead.assetDisposals ?? null,
      })
      .select("id")
      .single();

    if (error) {
      // eslint-disable-next-line no-console
      console.error("[leads] supabase insert failed", error.message);
      return { ok: false, error: "Could not save your details. Please try again." };
    }

    return { ok: true, id: String(data.id) };
  }
}

/**
 * Return the active lead store for the current environment (server-side only).
 * Supabase when configured; the in-memory stub otherwise (so local dev and
 * tests work with no database).
 */
export function getLeadStore(): LeadStore {
  const client = getServiceSupabase();
  return client ? new SupabaseLeadStore(client) : memoryLeadStore;
}
