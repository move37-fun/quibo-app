/**
 * Persistence for return authorisations — the record that a customer took
 * responsibility for a box 20 figure.
 *
 * Its own store rather than a method on `LiveQuestionStore`, because an
 * authorisation is not an answer: answers are revisable evidence of what the
 * customer said, an authorisation is the terminal act that closes over them.
 * Mirrors that store's shape exactly (interface, in-memory stub, Supabase
 * implementation, environment-picking getter) so call sites never branch on
 * which one they got.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConfirmedClaim } from "@/lib/live-questions/types";
import type { RecomputeResult } from "@/lib/recompute/types";
import { getServiceSupabase } from "@/lib/supabase/server";

/** Input to `saveAuthorisation` — one row of `return_authorisations`. */
export interface SaveAuthorisationInput {
  leadId: string;
  /** WHO took responsibility. The attributable half of the evidence. */
  profileId: string;
  /** A case is a (lead, tax year) pair, so both key the authorisation. */
  taxYear: string;
  /**
   * The figure the customer saw, in WHOLE POUNDS — box 20 is a whole-pound
   * box, and the rounded figure is the one they authorised. Always computed
   * server-side; never read from a request body.
   */
  box20Pounds: number;
  /** Frozen so the authorisation stays meaningful after proposals change. */
  result: RecomputeResult;
  /** The claims behind the total — Aaron's required drill-down, frozen too. */
  confirmed: readonly ConfirmedClaim[];
  /** Was the auto second check running? See the migration header. */
  secondCheckSignedOff: boolean;
}

/** The summary a screen needs to know an authorisation already happened. */
export interface ReturnAuthorisation {
  box20Pounds: number;
  authorisedAt: string;
}

export interface AuthorisationStore {
  saveAuthorisation(input: SaveAuthorisationInput): Promise<boolean>;
  /** The most recent authorisation for this case, or null if never authorised. */
  getLatestAuthorisation(
    leadId: string,
    taxYear: string,
  ): Promise<ReturnAuthorisation | null>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance —
 * fine for local dev, wiring up the UI, and tests; replaced by Supabase when
 * configured. A factory (not a singleton) so tests get an isolated store.
 */
class MemoryAuthorisationStore implements AuthorisationStore {
  private rows: (SaveAuthorisationInput & { authorisedAt: string })[] = [];

  async saveAuthorisation(input: SaveAuthorisationInput): Promise<boolean> {
    this.rows.push({ ...input, authorisedAt: new Date().toISOString() });
    return true;
  }

  async getLatestAuthorisation(
    leadId: string,
    taxYear: string,
  ): Promise<ReturnAuthorisation | null> {
    // Newest-first by INSERTION order, not by comparing `authorisedAt`
    // strings: two saves in the same test can share a millisecond, and append
    // order is always unambiguous. This is the in-memory analogue of the
    // Supabase path's `seq` tie-break (see the migration).
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const row = this.rows[i];
      if (row.leadId !== leadId || row.taxYear !== taxYear) continue;
      return { box20Pounds: row.box20Pounds, authorisedAt: row.authorisedAt };
    }
    return null;
  }
}

/** Build an isolated in-memory store — used directly by tests. */
export function createInMemoryAuthorisationStore(): AuthorisationStore {
  return new MemoryAuthorisationStore();
}

const memoryAuthorisationStore: AuthorisationStore =
  createInMemoryAuthorisationStore();

/**
 * Supabase-backed store. Reads/writes `return_authorisations` using the
 * service-role client (RLS-bypassing), so it must only run server-side.
 */
export class SupabaseAuthorisationStore implements AuthorisationStore {
  constructor(private readonly client: SupabaseClient) {}

  async saveAuthorisation(input: SaveAuthorisationInput): Promise<boolean> {
    const { error } = await this.client.from("return_authorisations").insert({
      lead_id: input.leadId,
      profile_id: input.profileId,
      tax_year: input.taxYear,
      box20_pounds: input.box20Pounds,
      result: input.result,
      confirmed: input.confirmed,
      second_check_signed_off: input.secondCheckSignedOff,
    });

    if (error) {
      console.error("[authorisations] insert failed", error.message);
      return false;
    }
    return true;
  }

  async getLatestAuthorisation(
    leadId: string,
    taxYear: string,
  ): Promise<ReturnAuthorisation | null> {
    const { data, error } = await this.client
      .from("return_authorisations")
      .select("box20_pounds, authorised_at")
      .eq("lead_id", leadId)
      .eq("tax_year", taxYear)
      // `seq` (identity column, see the migration) breaks ties on
      // `authorised_at` — Postgres gives no ordering guarantee for equal
      // timestamps, and `id` can't serve as the tie-break since it's a random
      // uuid, not monotonic.
      .order("authorised_at", { ascending: false })
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("[authorisations] select failed", error.message);
      return null;
    }
    if (!data) return null;

    return {
      box20Pounds: data.box20_pounds,
      authorisedAt: data.authorised_at,
    };
  }
}

/**
 * Return the active authorisation store for the current environment
 * (server-side only). Supabase when configured; the in-memory stub otherwise
 * (so local dev and tests work with no database).
 */
export function getAuthorisationStore(): AuthorisationStore {
  const client = getServiceSupabase();
  return client
    ? new SupabaseAuthorisationStore(client)
    : memoryAuthorisationStore;
}
