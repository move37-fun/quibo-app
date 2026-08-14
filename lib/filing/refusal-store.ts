/**
 * Persistence for TR2 refusals — a return we could not prepare, and why.
 *
 * Supabase-backed when configured, in-memory stub otherwise; call sites never
 * branch on the implementation. Mirrors lib/recompute/authorisation-store.ts.
 *
 * ⚠️ NOT part of the pure `lib/filing/` contract. Everything else in this
 * directory is deterministic and does no I/O — this module imports
 * `server-only` and writes to Supabase. It lives here because the refusal it
 * records is defined by `unsupportedSupplementaryPageKeys` next door, but
 * nothing pure may import it.
 *
 * ⚠️ NO PII, EVER. `POST /api/prepared-return` is stateless with respect to the
 * subbie's identity, and that is a property the whole paper-post flow rests on.
 * This store is the one write on that path, so it is also the one place that
 * property could be broken by accident. The input type below carries a lead
 * reference, a tax year and question keys — nothing that names a person, and
 * nothing that carries a figure.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Sa100Tr2QuestionKey } from "@/config/hmrc-pdf-layout";
import { getServiceSupabase } from "@/lib/supabase/server";

export interface RecordRefusalInput {
  /** Null when they reached the prepare step without capturing a lead. */
  leadId: string | null;
  taxYear: string;
  /** Every question that blocked this return — a subbie can trip several. */
  blockedKeys: readonly Sa100Tr2QuestionKey[];
}

export interface RefusalStore {
  /**
   * Record a refusal. Returns whether it was stored.
   *
   * NEVER THROWS, and the caller must not make the customer's response depend
   * on it: the refusal itself is correct and already decided, so a failure to
   * write our own analytics must not turn a clear 400 into a 500 for someone
   * who simply cannot use this flow.
   */
  recordRefusal(input: RecordRefusalInput): Promise<boolean>;
}

function toRow(input: RecordRefusalInput): Record<string, unknown> {
  return {
    lead_id: input.leadId,
    tax_year: input.taxYear,
    blocked_keys: input.blockedKeys,
  };
}

/** In-memory stub — local dev and tests only. */
class MemoryRefusalStore implements RefusalStore {
  private readonly rows: Record<string, unknown>[] = [];

  async recordRefusal(input: RecordRefusalInput): Promise<boolean> {
    this.rows.push(toRow(input));
    return true;
  }
}

class SupabaseRefusalStore implements RefusalStore {
  constructor(private readonly client: SupabaseClient) {}

  async recordRefusal(input: RecordRefusalInput): Promise<boolean> {
    const { error } = await this.client
      .from("tr2_refusals")
      .insert(toRow(input));

    if (error) {
      // Message only. The row carries no PII, but the habit is the point:
      // nothing on this path logs a payload.
      console.error("[filing] recordRefusal failed", error.message);
      return false;
    }
    return true;
  }
}

let memo: RefusalStore | null = null;

export function getRefusalStore(): RefusalStore {
  if (memo) return memo;
  const client = getServiceSupabase();
  memo = client ? new SupabaseRefusalStore(client) : new MemoryRefusalStore();
  return memo;
}
