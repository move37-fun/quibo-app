/**
 * Persistence for return authorisations — the moment a customer accepted a
 * computed figure, and the figure itself.
 *
 * Supabase-backed when configured, in-memory stub otherwise; call sites never
 * branch on the implementation. Mirrors lib/live-questions/store.ts.
 *
 * ⚠️ NOT part of the pure `lib/recompute/` contract. This module imports
 * `server-only` and does I/O; the rest of the directory does neither. It lives
 * here because it stores a `RecomputeResult` and nothing else has a claim on
 * that shape — but nothing pure may import it.
 *
 * THE TABLE IS APPEND-ONLY. Re-authorising writes a NEW row; the current
 * authorisation is the latest per (lead_id, tax_year). The figures are a
 * SNAPSHOT rather than something to re-derive on read: recompute is
 * deterministic but its inputs are not frozen, so a later answer or a rates
 * change would silently move a figure that a customer already signed off.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { TaxRegion } from "@/config/tax-rates";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { RecomputeResult } from "./types";

export interface SaveAuthorisationInput {
  leadId: string;
  /** WHO authorised. The attributable half of the evidence. */
  profileId: string;
  taxYear: string;
  /** An INPUT to the figures, so it is stored alongside them. */
  taxRegion: TaxRegion;
  /** Snapshotted as shown, never re-derived on read. */
  result: RecomputeResult;
  /** How many confirmed claims made up box 20. */
  claimCount: number;
}

export interface AuthorisationStore {
  saveAuthorisation(input: SaveAuthorisationInput): Promise<boolean>;
  /**
   * How many DISTINCT clients have had a return authorised — the count billing uses
   * to decide whether the free allowance is used up (see lib/billing/cohort.ts).
   * Distinct by lead, so a subbie with four years claimed is one client.
   *
   * Returns null when the count cannot be established, so the caller can fail closed
   * rather than treat an outage as "nobody served" (which would read as free) or as
   * a large number (which would start charging).
   */
  servedClientCount(): Promise<number | null>;
}

/** The row shape, split out so both implementations build it identically. */
function toRow(input: SaveAuthorisationInput): Record<string, unknown> {
  const { result } = input;
  return {
    lead_id: input.leadId,
    profile_id: input.profileId,
    tax_year: input.taxYear,
    tax_region: input.taxRegion,
    box9: result.boxes.box9,
    box20: result.boxes.box20,
    box21: result.boxes.box21,
    box28: result.boxes.box28,
    box31: result.boxes.box31,
    box38: result.boxes.box38,
    tax_due_pence: result.taxDuePence,
    overpaid_pence: result.overpaidPence,
    // Carries `withheld` with it — a total alone cannot be turned back into an
    // explanation of what was left out and why.
    expenses: result.expenses,
    claim_count: input.claimCount,
  };
}

/** In-memory stub — local dev and tests only. */
class MemoryAuthorisationStore implements AuthorisationStore {
  private readonly rows: Record<string, unknown>[] = [];

  async saveAuthorisation(input: SaveAuthorisationInput): Promise<boolean> {
    this.rows.push(toRow(input));
    return true;
  }

  async servedClientCount(): Promise<number | null> {
    return new Set(this.rows.map((r) => r.lead_id)).size;
  }
}

class SupabaseAuthorisationStore implements AuthorisationStore {
  constructor(private readonly client: SupabaseClient) {}

  async saveAuthorisation(input: SaveAuthorisationInput): Promise<boolean> {
    const { error } = await this.client
      .from("return_authorisations")
      .insert(toRow(input));

    if (error) {
      // Message only — never the row, which carries a customer's figures.
      console.error("[recompute] saveAuthorisation failed", error.message);
      return false;
    }
    return true;
  }

  /**
   * Distinct authorised clients. Counts ids rather than rows because one subbie can
   * authorise several tax years and is still one client. Returns null on error so
   * billing fails closed instead of reading an outage as "nobody served yet".
   */
  async servedClientCount(): Promise<number | null> {
    const { data, error } = await this.client
      .from("return_authorisations")
      .select("lead_id");

    if (error) {
      console.error("[recompute] servedClientCount failed", error.message);
      return null;
    }
    return new Set((data ?? []).map((r) => r.lead_id)).size;
  }
}

let memo: AuthorisationStore | null = null;

export function getAuthorisationStore(): AuthorisationStore {
  if (memo) return memo;
  const client = getServiceSupabase();
  memo = client
    ? new SupabaseAuthorisationStore(client)
    : new MemoryAuthorisationStore();
  return memo;
}
