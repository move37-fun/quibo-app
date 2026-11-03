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
import {
  type CalculationBreakdown,
  parseCalculationBreakdown,
} from "@/lib/filing/calculation-breakdown";
import { getServiceSupabase } from "@/lib/supabase/server";
import type { RecomputeResult } from "./types";

export interface SaveAuthorizationInput {
  calculationBreakdown?: CalculationBreakdown;
  leadId: string;
  /**
   * WHO authorised. NULL when the holder of the upload token did, with no
   * verified session behind it — the same meaning `question_submissions`
   * gives a null `profile_id`, and never backfilled for the same reason
   * (this table is append-only).
   */
  profileId: string | null;
  taxYear: string;
  /** An INPUT to the figures, so it is stored alongside them. */
  taxRegion: TaxRegion;
  /** Snapshotted as shown, never re-derived on read. */
  result: RecomputeResult;
  /** How many confirmed claims made up box 20. */
  claimCount: number;
  /**
   * The second-check warnings this customer was shown and confirmed, or an empty
   * list when none fired.
   *
   * EVIDENCE, not a flag. Aaron's ruling (2026-08-18) is that a flag asks them to
   * "double-check and confirm it", and a confirmation nobody recorded is not
   * evidence of anything — so what they were told travels with the figures they
   * authorised. Never re-derived on read: the thresholds behind these codes can
   * change, and this must stay a record of what was actually on screen.
   */
  acknowledgedFlagCodes: readonly string[];
  /** Latest decision-bearing question submission sequence, or zero. */
  dispositionRevision: number;
  /** Removal count read before assembling the figure, checked again at insert. */
  documentRemovalRevision: number;
  bankSourceValidationIds?: readonly string[];
  /** Answer record frozen at the same moment as the money. */
  answerSummary?: readonly string[];
  /** Exact private PDF prepared for the token close before a charge. */
  preparedArtifactId?: string;
}

/**
 * The stored figures a customer already authorised — the ONLY figures the
 * prepared return may be built from for a dashboard case.
 *
 * Deliberately a narrow projection of the row rather than the row itself: this
 * feeds `POST /api/prepared-return`, so anything added here ends up printed on
 * an HMRC form. Boxes are WHOLE POUNDS, as stored and as the customer saw them
 * — never re-derived from `expenses` or from pence, which would re-round a
 * figure that has already been signed off.
 */
export interface AuthorizedFigures {
  calculationBreakdown?: CalculationBreakdown;
  taxYear: string;
  /** An input to the figures, so it travels with them and cannot disagree. */
  taxRegion: TaxRegion;
  /** Box 9 — turnover. */
  box9: number;
  /** Box 10 — other business income, separate from turnover. */
  box10: number;
  /** Box 20 — total allowable expenses. */
  box20: number;
  /** Box 38 — CIS deducted. */
  box38: number;
  /**
   * Box 25 — capital allowances on a car on actual costs. Null means no car,
   * and the box stays empty on the form.
   *
   * Snapshotted rather than re-derived because it feeds box 28: printing a box
   * 28 reduced by an allowance the form does not show would be a return that
   * fails to reconcile against itself.
   */
  box25: number | null;
  /**
   * Box 24.1 — the 100% first-year allowance on a new, unused zero-emission car.
   * Null means no qualifying car (or an authorisation predating the column), and
   * the box stays empty on the form.
   *
   * Snapshotted for the same reason as box25, and the stakes are higher: this is
   * the largest single deduction the product can produce, so an authorisation that
   * could not carry it would silently DROP the relief from the printed return
   * while box 28 still reconciled against box 21.
   */
  box24_1: number | null;
  answerSummary?: readonly string[];
  taxDuePence?: number;
  overpaidPence?: number;
}

export interface AuthorizationStore {
  /** Save once and return the immutable row that this payment will purchase. */
  saveAuthorizationRecord(
    input: SaveAuthorizationInput,
  ): Promise<{ id: string } | "stale_documents" | null>;
  recordById(
    id: string,
    leadId: string,
  ): Promise<AuthorizationRecord | null | "unavailable">;
  recordsForLead(
    leadId: string,
  ): Promise<AuthorizationRecord[] | "unavailable">;
  saveAuthorization(
    input: SaveAuthorizationInput,
  ): Promise<boolean | "stale_documents">;
  /** Null means the revision could not be read, so authorization must stop. */
  documentRemovalRevision(leadId: string): Promise<number | null>;
  /**
   * The LATEST authorisation for a lead, or null when they have never
   * authorised one.
   *
   * "Latest" is `authorised_at desc, seq desc`, matching the index and the
   * append-only rule in the migration: re-authorising writes a new row, and the
   * newest wins. Reading anything older would prepare a return from a figure
   * the customer has since superseded.
   *
   * Returns null on error as well as on absence, so the caller REFUSES to
   * prepare rather than falling back to a client-supplied figure — the whole
   * point of this path is that the money is not client-supplied.
   */
  latestForLead(leadId: string): Promise<AuthorizedFigures | null>;
  /** Nullable for legacy rows; only token-paid downloads need this new column. */
  latestPreparedArtifactId(
    leadId: string,
  ): Promise<string | null | "unavailable">;
  /** Presence check that keeps a database failure distinct from absence. */
  authorizationStatus(
    leadId: string,
  ): Promise<"present" | "absent" | "unavailable">;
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

export interface AuthorizationRecord {
  id: string;
  figures: AuthorizedFigures;
  artifactId: string | null;
  authorizedAt: string;
  seq: number;
}
function toAuthorizationRecord(
  row: Record<string, unknown>,
): AuthorizationRecord | null {
  const figures = toAuthorizedFigures(row);
  return figures && typeof row.id === "string"
    ? {
        id: row.id,
        figures,
        artifactId:
          typeof row.prepared_artifact_id === "string"
            ? row.prepared_artifact_id
            : null,
        authorizedAt: String(row.authorised_at),
        seq: Number(row.seq),
      }
    : null;
}

/**
 * The row shape, split out so both implementations build it identically.
 * Exported for authorization-store.test.ts, which asserts on it directly —
 * box25 in particular, where the only observable difference between "no car"
 * and "a nil allowance nobody asserted" is null surviving as null rather than
 * becoming 0.
 */
export function toRow(input: SaveAuthorizationInput): Record<string, unknown> {
  const { result } = input;
  return {
    lead_id: input.leadId,
    profile_id: input.profileId,
    tax_year: input.taxYear,
    tax_region: input.taxRegion,
    box9: result.boxes.box9,
    // A blank box 10 is a real nil amount in the snapshot; legacy rows are backfilled
    // from box 21 by the migration before this column is read by the PDF route.
    box10: result.boxes.box10 ?? 0,
    box20: result.boxes.box20,
    box21: result.boxes.box21,
    // Null means no car (or a nil allowance nobody asserted) and must reach the
    // row as null, never 0 — see AuthorizedFigures.box25.
    box25: result.boxes.box25,
    box24_1: result.boxes.box24_1,
    // Null rather than an empty array when nothing fired — see the migration on
    // why the two are kept distinct.
    acknowledged_flag_codes:
      input.acknowledgedFlagCodes.length > 0
        ? [...input.acknowledgedFlagCodes]
        : null,
    box28: result.boxes.box28,
    box31: result.boxes.box31,
    box38: result.boxes.box38,
    tax_due_pence: result.taxDuePence,
    overpaid_pence: result.overpaidPence,
    // Carries `withheld` with it — a total alone cannot be turned back into an
    // explanation of what was left out and why.
    expenses: result.expenses,
    claim_count: input.claimCount,
    disposition_revision: input.dispositionRevision,
    document_removal_revision: input.documentRemovalRevision,
    ...(input.bankSourceValidationIds
      ? { bank_source_validation_ids: input.bankSourceValidationIds }
      : {}),
    answer_summary: input.answerSummary ?? [],
    calculation_breakdown: input.calculationBreakdown
      ? structuredClone(input.calculationBreakdown)
      : null,
    ...(input.preparedArtifactId
      ? { prepared_artifact_id: input.preparedArtifactId }
      : {}),
  };
}

/**
 * Project a stored row onto the narrow figure set, shared by both
 * implementations so the memory stub cannot drift from the real one.
 *
 * Returns null unless every field is the type the form needs. A row missing a
 * box is a corrupt record, and preparing a return from a partial one would
 * print a zero where a real figure belongs.
 */
function toAuthorizedFigures(
  row: Record<string, unknown>,
): AuthorizedFigures | null {
  // SQL null identifies historical purchases; malformed present data must refuse.
  const breakdown =
    row.calculation_breakdown === null
      ? undefined
      : parseCalculationBreakdown(row.calculation_breakdown);
  if (breakdown === null) return null;
  const { tax_year, tax_region, box9, box10, box20, box38, box25, box24_1 } =
    row;
  if (typeof tax_year !== "string" || typeof tax_region !== "string") {
    return null;
  }
  if (
    typeof box9 !== "number" ||
    typeof box10 !== "number" ||
    typeof box20 !== "number" ||
    typeof box38 !== "number"
  ) {
    return null;
  }
  // box25 is the one NULLABLE box here: a legitimate null means no car (or an
  // authorisation that predates the column), so it fails the row only when
  // it's neither a number nor null — anything else (a string, undefined from
  // a missing key) is a corrupt record, same treatment as the boxes above.
  if (typeof box25 !== "number" && box25 !== null) {
    return null;
  }
  // box24_1 is nullable on the same terms. `undefined` from a row selected before
  // the column existed is NOT accepted — it would be indistinguishable from a
  // corrupt record, and coercing it to null here would silently drop a real
  // allowance if the select ever stopped asking for the column.
  if (typeof box24_1 !== "number" && box24_1 !== null) {
    return null;
  }
  return {
    taxYear: tax_year,
    ...(breakdown ? { calculationBreakdown: breakdown } : {}),
    // Narrowed by the caller, which holds the region vocabulary; the store
    // deliberately does not import the predicate just to re-check a value it
    // wrote itself.
    taxRegion: tax_region as TaxRegion,
    box9,
    box10,
    box25,
    box24_1,
    box20,
    box38,
    answerSummary:
      Array.isArray(row.answer_summary) &&
      row.answer_summary.every((item) => typeof item === "string")
        ? (row.answer_summary as string[])
        : [],
    taxDuePence:
      typeof row.tax_due_pence === "number" ? row.tax_due_pence : undefined,
    overpaidPence:
      typeof row.overpaid_pence === "number" ? row.overpaid_pence : undefined,
  };
}

/** In-memory stub — local dev and tests only. */
class MemoryAuthorizationStore implements AuthorizationStore {
  private readonly rows: Record<string, unknown>[] = [];

  async saveAuthorization(input: SaveAuthorizationInput): Promise<boolean> {
    return !!(await this.saveAuthorizationRecord(input));
  }
  async saveAuthorizationRecord(
    input: SaveAuthorizationInput,
  ): Promise<{ id: string }> {
    const id = crypto.randomUUID();
    this.rows.push({
      ...toRow(input),
      id,
      authorised_at: new Date().toISOString(),
      seq: this.rows.length + 1,
    });
    return { id };
  }
  async recordById(
    id: string,
    leadId: string,
  ): Promise<AuthorizationRecord | null> {
    const row = this.rows.find((r) => r.id === id && r.lead_id === leadId);
    return row ? structuredClone(toAuthorizationRecord(row)) : null;
  }
  async recordsForLead(leadId: string): Promise<AuthorizationRecord[]> {
    return this.rows
      .filter((r) => r.lead_id === leadId)
      .map(toAuthorizationRecord)
      .filter((r): r is AuthorizationRecord => r !== null)
      .map((r) => structuredClone(r));
  }

  async documentRemovalRevision(): Promise<number> {
    return 0;
  }

  /**
   * Insertion order stands in for `authorised_at desc, seq desc`. Scanned
   * backwards rather than with `findLast`, which this tsconfig's lib target
   * does not carry.
   */
  async latestForLead(leadId: string): Promise<AuthorizedFigures | null> {
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const row = this.rows[i];
      if (row.lead_id === leadId) return toAuthorizedFigures(row);
    }
    return null;
  }

  async latestPreparedArtifactId(leadId: string): Promise<string | null> {
    for (let i = this.rows.length - 1; i >= 0; i--) {
      const row = this.rows[i];
      if (row.lead_id === leadId)
        return typeof row.prepared_artifact_id === "string"
          ? row.prepared_artifact_id
          : null;
    }
    return null;
  }

  async authorizationStatus(leadId: string) {
    return this.rows.some((row) => row.lead_id === leadId)
      ? ("present" as const)
      : ("absent" as const);
  }

  async servedClientCount(): Promise<number | null> {
    return new Set(this.rows.map((r) => r.lead_id)).size;
  }
}

// Exported for authorization-store.test.ts, which constructs it directly
// against a fake Supabase client to assert on the actual insert payload.
export class SupabaseAuthorizationStore implements AuthorizationStore {
  constructor(private readonly client: SupabaseClient) {}

  async saveAuthorizationRecord(
    input: SaveAuthorizationInput,
  ): Promise<{ id: string } | "stale_documents" | null> {
    const { data, error } = await this.client
      .from("return_authorizations")
      .insert(toRow(input))
      .select("id")
      .single();
    if (error)
      return error.message.includes("document revision is stale")
        ? "stale_documents"
        : null;
    return data ? { id: String(data.id) } : null;
  }
  async recordById(
    id: string,
    leadId: string,
  ): Promise<AuthorizationRecord | null | "unavailable"> {
    const { data, error } = await this.client
      .from("return_authorizations")
      .select("*")
      .eq("id", id)
      .eq("lead_id", leadId)
      .maybeSingle();
    return error
      ? "unavailable"
      : data
        ? (toAuthorizationRecord(data) ?? "unavailable")
        : null;
  }
  async recordsForLead(
    leadId: string,
  ): Promise<AuthorizationRecord[] | "unavailable"> {
    const { data, error } = await this.client
      .from("return_authorizations")
      .select("*")
      .eq("lead_id", leadId)
      .order("authorised_at")
      .order("seq");
    if (error || !data) return "unavailable";
    const rows = data.map(toAuthorizationRecord);
    return rows.some((r) => !r)
      ? "unavailable"
      : (rows as AuthorizationRecord[]);
  }

  async documentRemovalRevision(leadId: string): Promise<number | null> {
    const { count, error } = await this.client
      .from("customer_document_removals")
      .select("id", { count: "exact", head: true })
      .eq("lead_id", leadId);
    if (error || count === null) {
      console.error("[recompute] document removal revision read failed");
      return null;
    }
    return count;
  }

  async saveAuthorization(
    input: SaveAuthorizationInput,
  ): Promise<boolean | "stale_documents"> {
    const { error } = await this.client
      .from("return_authorizations")
      .insert(toRow(input));

    if (error) {
      if (
        error.code === "P0001" &&
        error.message.includes(
          "return authorization document revision is stale",
        )
      )
        return "stale_documents";
      // Message only — never the row, which carries a customer's figures.
      console.error("[recompute] saveAuthorization failed", error.message);
      return false;
    }
    return true;
  }

  /**
   * Newest row for this lead. Ordered by `authorised_at desc, seq desc` to match
   * the index and to break ties deterministically — two authorisations in the
   * same millisecond are possible, and picking the wrong one would prepare a
   * return from a superseded figure.
   *
   * NOT filtered by tax year: the caller does not know the year until it has the
   * row, and the year travels with the figures precisely so it cannot disagree
   * with them.
   */
  async latestForLead(leadId: string): Promise<AuthorizedFigures | null> {
    const columns =
      "tax_year, tax_region, box9, box10, box20, box38, box25, box24_1, answer_summary, tax_due_pence, overpaid_pence";
    const read = async (selected: string) => {
      const response = await this.client
        .from("return_authorizations")
        .select(selected)
        .eq("lead_id", leadId)
        .order("authorised_at", { ascending: false })
        .order("seq", { ascending: false })
        .limit(1)
        .maybeSingle();
      return {
        data: response.data as unknown as Record<string, unknown> | null,
        error: response.error,
      };
    };
    let { data, error } = await read(`${columns}, calculation_breakdown`);
    // The previous schema can serve historical purchases; new inserts still fail closed.
    if (
      error &&
      ["42703", "PGRST204"].includes(error.code) &&
      error.message.includes("calculation_breakdown")
    ) {
      const legacy = await read(columns);
      data = legacy.data
        ? { ...legacy.data, calculation_breakdown: null }
        : null;
      error = legacy.error;
    }

    if (error) {
      // Message only — never the row, which carries a customer's figures.
      console.error("[recompute] latestForLead failed", error.message);
      return null;
    }
    return data ? toAuthorizedFigures(data as Record<string, unknown>) : null;
  }

  async latestPreparedArtifactId(leadId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from("return_authorizations")
      .select("prepared_artifact_id")
      .eq("lead_id", leadId)
      .order("authorised_at", { ascending: false })
      .order("seq", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) {
      console.error(
        "[filing] prepared artifact binding read failed",
        error.message,
      );
      return "unavailable";
    }
    return typeof data?.prepared_artifact_id === "string"
      ? data.prepared_artifact_id
      : null;
  }

  async authorizationStatus(
    leadId: string,
  ): Promise<"present" | "absent" | "unavailable"> {
    const { data, error } = await this.client
      .from("return_authorizations")
      .select("id")
      .eq("lead_id", leadId)
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("[recompute] authorizationStatus failed", error.message);
      return "unavailable";
    }
    return data ? "present" : "absent";
  }

  /**
   * Distinct authorised clients. Counts ids rather than rows because one subbie can
   * authorise several tax years and is still one client. Returns null on error so
   * billing fails closed instead of reading an outage as "nobody served yet".
   */
  async servedClientCount(): Promise<number | null> {
    const { data, error } = await this.client
      .from("return_authorizations")
      .select("lead_id");

    if (error) {
      console.error("[recompute] servedClientCount failed", error.message);
      return null;
    }
    return new Set((data ?? []).map((r) => r.lead_id)).size;
  }
}

let memo: AuthorizationStore | null = null;

export function getAuthorizationStore(): AuthorizationStore {
  if (memo) return memo;
  const client = getServiceSupabase();
  memo = client
    ? new SupabaseAuthorizationStore(client)
    : new MemoryAuthorizationStore();
  return memo;
}
