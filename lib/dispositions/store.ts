/**
 * Per-transaction disposition persistence: the customer's line-level decision
 * about a single payment, replacing the merchant group as the unit of claim
 * truth.
 *
 * Everything that reads or writes `transaction_dispositions` goes through
 * `DispositionStore`. Use `getDispositionStore()` (server-side) to get the
 * right implementation: a Supabase-backed store when the environment is
 * configured, otherwise the in-memory stub (local dev / tests). Call sites
 * never branch on the implementation — mirrors lib/live-questions/store.ts and
 * lib/leads/store.ts exactly.
 *
 * The table is append-only (DB-trigger-enforced — see the migration
 * 20260917120000_transaction_dispositions.sql): correcting a line INSERTS a
 * new row rather than replacing one, so "the current decision" is always the
 * newest row per `line_key`, never a row mutated in place.
 *
 * ⛔ THE AI NEVER WRITES HERE. `categorize_proposals` keeps holding what the
 * classifier thinks; a line's own row, where it has one, is what reaches a
 * return, and it outranks the group answer it departs from. There is
 * deliberately no `decided_by: "ai"` — see the migration's header.
 *
 * ⚠️ BUT "ONLY A LINE WITH A ROW HERE REACHES A RETURN" IS NOT TRUE, AND USED
 * TO BE WRITTEN HERE AS THOUGH IT WERE. `reconcileGroupLines`
 * (lib/live-questions/apply.ts) makes an UNDECIDED line inherit its group's own
 * answer, deliberately: dropping it would make a payment added to an
 * already-answered merchant by a later upload disappear from the claim, a
 * silent under-claim. Restoring the stronger sentence would reintroduce it.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { ExpenseCategoryId } from "@/config/expense-categories";
import type { ExclusionReason } from "@/lib/expense-form/exclusion-reason";
import { getServiceSupabase } from "@/lib/supabase/server";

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

/** Input to `saveDispositions` — one row of `transaction_dispositions`. */
export interface SaveDispositionInput {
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
   * Ordering is `decided_at desc, seq desc`, matching live_question_answers. A
   * bulk write of a whole group shares one `decided_at`, so `seq` is what breaks
   * the tie and it is not optional.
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

/**
 * `transaction_dispositions` row shape shared by `saveDispositions` — one
 * function so the batch insert path cannot drift about what it persists.
 */
function toRow(input: SaveDispositionInput): Record<string, unknown> {
  return {
    lead_id: input.leadId,
    profile_id: input.profileId,
    batch_id: input.batchId,
    line_key: input.lineKey,
    merchant_key: input.merchantKey,
    category: input.category,
    work_use_percent: input.workUsePercent,
    exclusion_reason: input.exclusionReason,
    decided_by: input.decidedBy,
    rule_version: input.ruleVersion,
  };
}

/**
 * One page of `listDispositions`' paginated read. Comfortably under PostgREST's
 * usual `db-max-rows`, so a page is ours to size rather than the server's.
 */
const DISPOSITION_PAGE_SIZE = 1000;

/**
 * The ceiling past which the read REFUSES rather than returning what it has.
 * 50,000 rows for one lead is far beyond anything a year of statements can
 * produce, so hitting it means something is wrong — and a wrong-but-plausible
 * map here moves money, which is why it is a refusal and not a truncation.
 *
 * ⚠️ IT DOES NOT GUARD A LOW `db-max-rows`. See the short-page comment in
 * `listDispositions`: a server-side cap below `DISPOSITION_PAGE_SIZE` ends the
 * read at page one and never reaches this ceiling at all.
 */
const MAX_DISPOSITION_PAGES = 50;

/**
 * Supabase-backed store. Reads/writes `transaction_dispositions` using the
 * service-role client (RLS-bypassing), so it must only run server-side.
 */
export class SupabaseDispositionStore implements DispositionStore {
  constructor(private readonly client: SupabaseClient) {}

  async listDispositions(
    leadId: string,
  ): Promise<ReadonlyMap<string, Disposition> | null> {
    return (await this.dispositionSnapshot(leadId))?.dispositions ?? null;
  }

  async dispositionSnapshot(leadId: string): Promise<{
    dispositions: ReadonlyMap<string, Disposition>;
    revision: number;
  } | null> {
    // ⛔ PAGINATED, BECAUSE "ALL ROWS" IS THE ONLY CORRECT ANSWER AND PostgREST
    // WILL NOT GIVE IT UNASKED. An unbounded select is capped by the project's
    // `db-max-rows` and returns the first page with NO error and NO signal that
    // anything was dropped. This table is APPEND-ONLY, so its row count grows
    // with every correction and every group re-answer, and a dropped row is not
    // a cosmetic loss: the line it belonged to reads as undecided, so
    // `reconcileGroupLines` gives it the GROUP's answer instead of the
    // customer's own — a payment they excluded quietly comes back onto the
    // return. A `.limit()` would only choose which rows to lose.
    //
    // ⚠️ ASCENDING, WITH LAST-SIGHTING-WINS, AND THAT DIRECTION IS THE POINT.
    // Paging newest-first over a table that only ever gains newest rows lets a
    // concurrent insert shift every unread row back by one across a page
    // boundary, silently skipping one. Ascending, a concurrent insert can only
    // land AFTER the cursor, in a page still to be read. The ordering key is
    // unchanged — `(decided_at, seq)`, just walked the other way — so which row
    // is "current" for a line is decided exactly as before.
    const dispositions = new Map<string, Disposition>();
    let revision = 0;
    for (let page = 0; page < MAX_DISPOSITION_PAGES; page++) {
      const from = page * DISPOSITION_PAGE_SIZE;
      const { data, error } = await this.client
        .from("transaction_dispositions")
        .select(
          "line_key, merchant_key, category, work_use_percent, exclusion_reason, decided_by, decided_at, seq",
        )
        .eq("lead_id", leadId)
        // `seq` (bigserial, see the migration) breaks ties on `decided_at` — a
        // bulk write of a whole group shares one timestamp, and Postgres gives
        // no ordering guarantee for equal timestamps.
        .order("decided_at", { ascending: true })
        .order("seq", { ascending: true })
        .range(from, from + DISPOSITION_PAGE_SIZE - 1);

      if (error) {
        console.error("[dispositions] select failed", error.message);
        // ⚠️ NULL, NEVER AN EMPTY MAP. An empty map means "this lead has decided
        // nothing", which a caller correctly reads as "nothing overrides the AI's
        // proposal" — so returning one on a failed read would silently fall back
        // to every proposal as though the customer had reviewed and accepted it.
        // A PARTIAL map is worse still, which is why a mid-pagination failure
        // discards the pages already read rather than returning them.
        return null;
      }

      const rows = data ?? [];
      // Oldest-first, so a later row for the same line OVERWRITES an earlier
      // one and the last sighting is the current decision.
      for (const row of rows) {
        revision = Math.max(revision, Number(row.seq));
        dispositions.set(row.line_key, {
          lineKey: row.line_key,
          merchantKey: row.merchant_key,
          category: row.category as ExpenseCategoryId | null,
          workUsePercent: row.work_use_percent,
          exclusionReason: row.exclusion_reason as ExclusionReason | null,
          decidedBy: row.decided_by as "bulk" | "line",
          decidedAt: row.decided_at,
        });
      }
      // ⚠️ A SHORT PAGE IS READ AS THE END OF THE DATA, AND THE CEILING BELOW
      // DOES NOT RESCUE THAT. If PostgREST were ever configured with
      // `db-max-rows` BELOW our page size, every page would come back short and
      // this would stop after the first one — silently, and without ever
      // reaching the ceiling. That is safe at Supabase's default (1000 here is
      // under it), and it is the reason the page size must never be raised
      // without checking the project's `db-max-rows` first. The ceiling below
      // guards the opposite case: a lead whose row count is implausibly large.
      if (rows.length < DISPOSITION_PAGE_SIZE)
        return { dispositions, revision };
    }

    // ⛔ REFUSED, NOT TRUNCATED. Past the ceiling we cannot say we have every
    // row, and the whole reason for paginating is that a map missing rows is
    // indistinguishable from a customer who never decided those lines. Null is
    // the value every caller already refuses on.
    console.error(
      "[dispositions] pagination ceiling hit for lead",
      leadId,
      `(> ${MAX_DISPOSITION_PAGES * DISPOSITION_PAGE_SIZE} rows)`,
    );
    return null;
  }

  async saveDispositions(
    inputs: readonly SaveDispositionInput[],
  ): Promise<boolean> {
    // ONE `.insert(rows)` call with the whole array — a single Postgres
    // statement, so it is all-or-nothing at the database: either every row in
    // the batch lands, or (on any constraint violation) none does. This is
    // what makes a bulk group answer atomic — see the interface doc.
    const { error } = await this.client
      .from("transaction_dispositions")
      .insert(inputs.map(toRow));

    if (error) {
      console.error("[dispositions] batch insert failed", error.message);
      return false;
    }
    return true;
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
