/**
 * Persistence for parsed statements: append (recordParsedStatement) and read back
 * (getParsedStatementsForBatch).
 *
 * Server-side only (service-role client). One row per FILE — see the migration
 * header for why a batch-level row would be the wrong shape.
 *
 * The row-building half is split out as a pure function so the column mapping is
 * unit-testable without a database, in particular the assertion that no raw model
 * response ever reaches a column.
 *
 * Guarantee ledger for "no raw model text reaches a column" (Task 5's carried-forward
 * finding): `parsed` is typed `ParsedBankStatement | ParsedCardStatement | null` (widened
 * by Task 10 to admit the card family alongside bank), so storing a raw string
 * there is a COMPILE ERROR, not a convention — nothing but a validated statement (or
 * null) type-checks. `detail` has no such backstop; it stays `string | null` because
 * constraining its content is the caller's job (the route decides what diagnostic text
 * to write), so that half still rests on caller discipline, not the type system. In
 * practice the route writes a reconciliation issue's `detail`, which DOES name a
 * transcribed balance — see the field's own comment for why that is acceptable here and
 * nowhere wider.
 */

import { aiEvidenceFor } from "@/lib/ai/evidence";
import {
  missingAiReviewColumn,
  withoutAiReviewColumns,
} from "@/lib/ai/schema-compat";
import type {
  ParsedBankStatement,
  ParsedCardStatement,
} from "@/lib/statement-parse/types";
import { getServiceSupabase } from "@/lib/supabase/server";
import { listHeldFileDecisions } from "./file-decision-store";

/**
 * Which document family a row came from. Mirrors the `source_type` CHECK
 * constraint (see the migration) exactly, so an invalid string is a compile
 * error here rather than a constraint violation at insert time.
 */
export type StatementSourceType = "bank" | "credit_card";

export interface ParsedStatementRow {
  batchId: string;
  leadId: string | null;
  filePath: string;
  outcome: "reconciled" | "failed";
  /** BankReconCode when the gate failed, or a transport-stage reason. */
  reconCode: string | null;
  /**
   * Which document family this row is. NEVER inferred from `parsed`'s shape —
   * every caller states it explicitly, because a future reader (the family
   * discriminator Task 5 wires through) must be able to trust it even when a
   * distinguishing field on the payload itself failed to parse.
   */
  sourceType: StatementSourceType;
  /**
   * Operator-facing diagnostic. MAY contain a transcribed figure — a balance-mismatch
   * issue names the printed closing balance, and the route stores that string verbatim.
   * That is acceptable *in this table only*, because the sibling `parsed` column already
   * holds the entire transcription, so the diagnostic discloses strictly less than the
   * row it sits in. Do NOT copy this string into `admin_audit_log.metadata`, whose
   * no-figures rule is real and whose readership is wider.
   *
   * Never file contents. Never a raw model response — that is what `parsed`'s type
   * forbids at compile time.
   */
  detail: string | null;
  /**
   * The validated statement, or null when nothing usable came back. Typed as the
   * union of BOTH families (not `unknown`) so a raw model string cannot be assigned
   * here without a type error, while a card statement can be stored just as safely
   * as a bank one. `sourceType` above says WHICH member of the union a given row
   * holds — see toBankRecord/toCardRecord in parsed-status.ts, which read this
   * field only downstream of a `sourceType` filter.
   */
  parsed: ParsedBankStatement | ParsedCardStatement | null;
  model: string;
  usage: { inputTokens: number; outputTokens: number } | null;
}

/** Map the domain shape to the table's columns. Pure, so the mapping is testable. */
export function buildParsedStatementInsert(
  row: ParsedStatementRow,
): Record<string, unknown> {
  const evidence = aiEvidenceFor(
    row.sourceType === "bank" ? "bank_parse" : "card_parse",
  );
  return {
    batch_id: row.batchId,
    lead_id: row.leadId,
    file_path: row.filePath,
    outcome: row.outcome,
    recon_code: row.reconCode,
    source_type: row.sourceType,
    detail: row.detail,
    parsed: row.parsed,
    model: row.model,
    usage: row.usage,
    prompt_sha256: evidence.promptSha256,
    schema_sha256: evidence.schemaSha256,
    rule_version: evidence.ruleVersion,
  };
}

/**
 * Append one parsed-statement row. Returns whether it was recorded.
 *
 * Never throws: a persistence failure must not turn a completed parse into a 500,
 * because the document has already been transmitted by that point and the caller
 * needs to report that truthfully. Mirrors logAdminAction's contract, including the
 * outer try/catch — an unexpected failure (network, malformed input) must still come
 * back as a plain false rather than reject and propagate past the caller.
 */
export async function recordParsedStatement(
  row: ParsedStatementRow,
): Promise<boolean> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error("[parse] Supabase not configured; result not recorded");
      return false;
    }

    const insert = buildParsedStatementInsert(row);
    const { error } = await svc.from("parsed_statements").insert(insert);

    if (missingAiReviewColumn(error)) {
      const legacy = await svc
        .from("parsed_statements")
        .insert(withoutAiReviewColumns(insert));
      if (!legacy.error) return true;
      console.error(
        "[parse] legacy parsed_statements insert failed",
        legacy.error.message,
      );
      return false;
    }

    if (error) {
      // Message only — never the row, which holds transcribed figures.
      console.error("[parse] parsed_statements insert failed", error.message);
      return false;
    }
    return true;
  } catch (err) {
    // Belt and braces: the contract is "never throws", so an unexpected failure
    // (e.g. a rejected fetch inside the client) must still come back as a plain false.
    // Message only — never the caught value itself, in case it carries the row.
    console.error(
      "[parse] unexpected failure",
      err instanceof Error ? err.message : String(err),
    );
    return false;
  }
}

/** One row read back out of `parsed_statements`, plus when it was written. */
export interface ParsedStatementRecord
  extends Omit<ParsedStatementRow, "outcome"> {
  outcome: ParsedStatementRow["outcome"] | "held";
  /**
   * When this row was written. Needed by the batch-chain route to pick the LATEST
   * row per file_path when a retry has appended a second row for the same file — see
   * the table's append-only contract in the migration header.
   */
  parsedAt: string;
}

/**
 * Read every parsed_statements row for a batch, oldest first.
 *
 * The table is append-only: a re-parsed file writes a NEW row rather than
 * overwriting the old one, so more than one row can share a `filePath`. This function
 * deliberately does NOT dedupe — that decision (keep only the latest per path) belongs
 * with the caller, which also holds the batch's authoritative file list and is best
 * placed to decide what "latest" means for its purpose.
 *
 * ⚠️ The rows this returns are PLAIN JSON: `parsed` is typed `ParsedBankStatement |
 * ParsedCardStatement | null`, never `Reconciled<...>` — the reconciliation brand
 * cannot survive a round trip through jsonb. A caller must re-run the matching
 * family's `reconcile*` function (per the row's own `sourceType`) over `parsed`
 * before trusting it; the stored `outcome` column is a snapshot from whenever the
 * row was written, not a live guarantee.
 *
 * Returns `null` when the read itself could not be performed (Supabase unconfigured,
 * or the query errored) — NEVER an empty array in that case. This distinction is
 * load-bearing: the batch-chain route treats "a file has zero rows" as "not yet
 * parsed". Collapsing a transient read failure (an expired JWT, a permission blip)
 * into the same empty array a genuinely-fresh batch would return made a chain check
 * report EVERY file as unparsed during an outage — which, for an already-fully-parsed
 * batch, drove a re-parse (and a re-transmission to Anthropic) of files that were
 * already stored successfully. `null` lets the caller answer 503 instead of a
 * confident (and wrong) "failed"/"unparsed".
 *
 * Never throws — a read failure returns `null` rather than a rejection, mirroring
 * recordParsedStatement's "never throws" contract but with a value the caller can
 * distinguish from success. NEVER logs a row (only a message), since a row carries
 * transcribed financial data.
 */
export async function getParsedStatementsForBatch(
  batchId: string,
): Promise<ParsedStatementRecord[] | null> {
  try {
    const svc = getServiceSupabase();
    if (!svc) {
      console.error(
        "[parse] Supabase not configured; cannot read parsed statements",
      );
      return null;
    }

    const { data, error } = await svc
      .from("parsed_statements")
      .select(
        "batch_id, lead_id, file_path, outcome, recon_code, source_type, detail, parsed, model, usage, parsed_at",
      )
      .eq("batch_id", batchId)
      .order("parsed_at", { ascending: true });

    if (error) {
      // Message only — never the row.
      console.error("[parse] parsed_statements read failed", error.message);
      return null;
    }

    const holds = await listHeldFileDecisions(batchId);
    if (holds === null) return null;

    return [
      ...(data ?? []).map((row) => ({
        batchId: row.batch_id,
        leadId: row.lead_id,
        filePath: row.file_path,
        outcome: row.outcome as "reconciled" | "failed",
        reconCode: row.recon_code,
        sourceType: row.source_type as StatementSourceType,
        detail: row.detail,
        parsed: row.parsed as ParsedBankStatement | ParsedCardStatement | null,
        model: row.model,
        usage: row.usage as {
          inputTokens: number;
          outputTokens: number;
        } | null,
        parsedAt: row.parsed_at,
      })),
      ...holds.map((hold) => ({
        batchId: hold.batchId,
        leadId: hold.leadId,
        filePath: hold.filePath,
        outcome: "held" as const,
        reconCode: null,
        sourceType: hold.sourceType,
        detail: null,
        parsed: null,
        model: "customer_hold",
        usage: null,
        parsedAt: hold.decidedAt,
      })),
    ].sort((a, b) => a.parsedAt.localeCompare(b.parsedAt));
  } catch (err) {
    // Belt and braces, same contract as recordParsedStatement: never throws, never
    // logs the caught value itself in case it carries a row.
    console.error(
      "[parse] unexpected failure reading parsed_statements",
      err instanceof Error ? err.message : String(err),
    );
    return null;
  }
}
