/**
 * Customer payment decisions. The Supabase adapter reads and appends entries in
 * question_submissions; the in-memory adapter preserves the same latest-per-line
 * behavior for local development and tests. AI proposals remain separate and
 * never become a customer decision without an answer.
 */

import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { ExclusionReason } from "@/lib/expense-form/exclusion-reason";
import { getServiceSupabase } from "@/lib/supabase/server";
import { SupabaseDispositionStore } from "./submission-store";

export { SupabaseDispositionStore } from "./submission-store";

/** This lead's current decision about one transaction. */
export interface Disposition {
  lineKey: string;
  merchantKey: string;
  /** An ExpenseCategoryId, or null meaning "not for the business". */
  category: ExpenseCategoryId | null;
  workUsePercent: number;
  exclusionReason: ExclusionReason | null;
  /** Which gesture wrote it: 'bulk' (a whole-group answer) or 'line' (a single ledger edit). */
  decidedBy: "bulk" | "line";
  decidedAt: string;
}

/** The customer correction payload shared by the ledger and payment checkboxes. */
export type DispositionEdit = Pick<
  Disposition,
  "lineKey" | "merchantKey" | "category" | "workUsePercent"
>;

/** Input to a transaction-decision entry in the immutable JSON submission. */
export interface SaveDispositionInput {
  returnRevisionId?: string;
  leadId: string;
  /**
   * WHO decided this. NULL means the holder of the upload token minted for
   * `leadId`, with no verified session behind it — the honest reading of what
   * a token proves. NEVER BACKFILLED — see the migration.
   */
  profileId: string | null;
  /** The statement batch the line was parsed from. Scopes a re-parse. */
  batchId: string;
  /** `dispositionKeys` (lib/expense-form/scope.ts). */
  lineKey: string;
  /** The group the line belonged to when decided. Denormalised for the group read. */
  merchantKey: string;
  category: ExpenseCategoryId | null;
  workUsePercent: number;
  exclusionReason: ExclusionReason | null;
  decidedBy: "bulk" | "line";
  ruleVersion: string;
}

export interface DispositionStore {
  /**
   * This lead's CURRENT decision per line, keyed by `lineKey`. Latest wins.
   *
   * ⚠️ `null` MEANS THE READ FAILED, and every caller must refuse rather than
   * carry on. An empty map is a legitimate answer ("this lead has decided
   * nothing"); a failed read is not, and the two must not share a value. The
   * identical mistake on `listAnswerScopes` let a Supabase blip silently reopen
   * a defect on the very screen whose figure gets authorised.
   *
   * Submission sequence orders corrections. Entries within one submission
   * retain their array order, so the last decision for a line wins.
   */
  listDispositions(
    leadId: string,
  ): Promise<ReadonlyMap<string, Disposition> | null>;
  /** The same current decisions plus the append-only revision they came from. */
  dispositionSnapshot(leadId: string): Promise<{
    dispositions: ReadonlyMap<string, Disposition>;
    revision: number;
  } | null>;
  /**
   * Append several dispositions as ONE insert.
   *
   * ⚠️ ATOMIC BY CONSTRUCTION — a bulk group answer writes one row per line in
   * the group, and a half-landed write would leave some lines of the group
   * decided and others silently falling back to the AI's proposal, which is
   * exactly the kind of inconsistency the append-only design exists to avoid.
   */
  saveDispositions(inputs: readonly SaveDispositionInput[]): Promise<boolean>;
}

/**
 * In-memory stub. Persists only for the lifetime of the runtime instance —
 * fine for local dev, wiring up the UI, and tests; replaced by Supabase when
 * configured. A factory (not a singleton) so tests get an isolated store.
 */
export class InMemoryDispositionStore implements DispositionStore {
  private rows: (SaveDispositionInput & { decidedAt: string; seq: number })[] =
    [];
  private nextSeq = 1;

  async saveDispositions(
    inputs: readonly SaveDispositionInput[],
  ): Promise<boolean> {
    // Match the single revision selector carried by the SQL batch row.
    if (
      inputs.some(
        (input) => input.returnRevisionId !== inputs[0]?.returnRevisionId,
      )
    )
      return false;
    // Build every row BEFORE touching `this.rows` — never push as we go — so
    // there is no interleaved state a concurrent read could observe partway
    // through the batch. One synchronous splice lands all rows together.
    // Every row in one call shares a timestamp, mirroring a bulk write on the
    // Supabase path landing in one Postgres statement with one `now()`.
    const decidedAt = new Date().toISOString();
    const rows = inputs.map((input) => ({
      ...input,
      decidedAt,
      seq: this.nextSeq++,
    }));
    this.rows.push(...rows);
    return true;
  }

  // Never returns null: an in-memory walk has no read to fail, so "the read
  // could not be completed" is a state this implementation cannot be in.
  async listDispositions(
    leadId: string,
  ): Promise<ReadonlyMap<string, Disposition>> {
    return (await this.dispositionSnapshot(leadId)).dispositions;
  }

  async dispositionSnapshot(leadId: string) {
    // Latest-per-line: walk the array newest-first (reverse insertion order)
    // and keep only the first sighting of each lineKey. Insertion order is
    // used rather than comparing `decidedAt` strings because two saves in the
    // same test (or the same millisecond) can share a timestamp; append order
    // is always unambiguous — the in-memory analogue of the Supabase path's
    // `seq` tie-break.
    const seen = new Set<string>();
    const dispositions = new Map<string, Disposition>();
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const row = this.rows[i];
      if (row.leadId !== leadId) continue;
      if (seen.has(row.lineKey)) continue;
      seen.add(row.lineKey);
      dispositions.set(row.lineKey, {
        lineKey: row.lineKey,
        merchantKey: row.merchantKey,
        category: row.category,
        workUsePercent: row.workUsePercent,
        exclusionReason: row.exclusionReason,
        decidedBy: row.decidedBy,
        decidedAt: row.decidedAt,
      });
    }
    const revision = this.rows.reduce(
      (latest, row) =>
        row.leadId === leadId ? Math.max(latest, row.seq) : latest,
      0,
    );
    return { dispositions, revision };
  }
}

const memoryDispositionStore: DispositionStore = new InMemoryDispositionStore();

/**
 * Return the active disposition store for the current environment
 * (server-side only). Supabase when configured; the in-memory stub otherwise
 * (so local dev and tests work with no database).
 */
export function getDispositionStore(): DispositionStore {
  const client = getServiceSupabase();
  return client ? new SupabaseDispositionStore(client) : memoryDispositionStore;
}
