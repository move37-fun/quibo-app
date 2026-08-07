/**
 * POST /api/admin/bank-statements/[batchId]/chain — reconcile a batch from stored rows.
 *
 * The sibling to .../parse: that route transmits and records ONE file per request;
 * this route touches no third party and no file bytes at all. It reads back whatever
 * `parsed_statements` rows already exist for the batch and decides whether the batch,
 * as a whole, reconciles — the driving loop calls this once every file has been parsed
 * (or at any point, to see which files still have no row).
 *
 * ---------------------------------------------------------------------------
 * ⚠️ THE BRAND DOES NOT SURVIVE THE DATABASE.
 * ---------------------------------------------------------------------------
 * `reconcileBankStatement` is the ONLY function that can mint a
 * `Reconciled<ParsedBankStatement>` (lib/statement-parse/types.ts). A row read back
 * out of `parsed_statements` is plain JSON — `getParsedStatementsForBatch` types
 * `parsed` as `ParsedBankStatement | null`, never `Reconciled<...>` — so nothing in
 * the type system stops a future edit from casting a stored `outcome: 'reconciled'`
 * row straight into the brand (`as Reconciled<...>` / `as unknown as`) and skipping
 * the very check the brand exists to guarantee. The stored column is a snapshot from
 * whenever the row was written, not a live guarantee: the balance-gate logic could
 * have changed since, or the row could simply be wrong.
 *
 * So this route RE-RUNS `reconcileBankStatement` over every stored statement rather
 * than trusting `outcome`, and never casts. If a re-run disagrees with what was
 * stored, that is a real finding surfaced through the ordinary "unreconciled" path —
 * not swallowed, and not up-cast to make the batch look healthier than it is.
 *
 * A batch is 'reconciled' only when every file in it reconciles AND the chain (each
 * statement's closing balance joins the next one's opening balance, with no calendar
 * gap) holds — see classifyBatch below, carried over unchanged from the combined route.
 *
 * ---------------------------------------------------------------------------
 * TWO MORE TRAPS IN THE STORED-ROW SHAPE, BOTH FOUND IN REVIEW.
 * ---------------------------------------------------------------------------
 * (1) `getParsedStatementsForBatch` returns `null` — not `[]` — when the read itself
 *     fails (bad JWT, permission error), because `[]` is indistinguishable from "this
 *     batch genuinely has no rows yet". Confusing the two would have every file in an
 *     already-fully-parsed batch reported as unparsed during a transient DB blip,
 *     which drives a re-parse (and a re-transmission to Anthropic) of files already
 *     stored successfully — exactly the harm the per-file split exists to prevent,
 *     reintroduced through the read path. So a `null` read is answered with 503
 *     `read_failed`, never a confident "failed" or "partial" batch verdict.
 * (2) The table is append-only and the parse route writes a `failed` row with
 *     `parsed: null` on every failure path (including a retry that fails at the
 *     signed-URL mint, after an EARLIER attempt already reconciled). A dedup that
 *     just "keeps the latest row per path" would let that later null-parsed failure
 *     erase the earlier good transcription — the file would then count as neither
 *     reconciled nor unparsed, silently vanishing from the batch. The rule actually
 *     needed is "keep the latest row that carries a transcription", tracked
 *     separately from "was this file attempted at all" (for `unparsedFiles`).
 */

import { NextResponse } from "next/server";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import {
  reconcileBankBatch,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";
import type { ParsedBankStatement } from "@/lib/statement-parse/types";

export const dynamic = "force-dynamic";

export type BatchOutcome = "reconciled" | "partial" | "failed";

/**
 * Classify a batch from its per-file tallies.
 *
 * Exported so the rule is unit-testable without a database. Note "every file
 * reconciled" is NOT sufficient: the chain below joins each statement's closing
 * balance to the next one's opening balance and checks the periods join up, so a
 * missing month leaves every individual statement valid while the run has a hole in
 * it. That case must not read as reconciled, or a year with a gap flows onward and
 * silently under-claims.
 */
export function classifyBatch(counts: {
  total: number;
  reconciled: number;
  chainHeld: boolean;
}): BatchOutcome {
  if (counts.total === 0) return "failed";
  if (counts.reconciled === 0) return "failed";
  if (counts.reconciled === counts.total && counts.chainHeld) {
    return "reconciled";
  }
  return "partial";
}

export async function POST(
  _request: Request,
  context: { params: Promise<{ batchId: string }> },
) {
  // The dashboard gate and the admin role, in one call. This route only reads —
  // no audit row is written, matching the "ordinary reads aren't logged" rule
  // (lib/admin/audit.ts) — it discloses nothing beyond what .../parse already logged.
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;

  if (!AI_PARSE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  const { batchId } = await context.params;
  const store = getBankStatementStore();
  const batch = await store.getBatch(batchId);
  if (!batch) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  const rows = await getParsedStatementsForBatch(batchId);
  if (rows === null) {
    // A read FAILURE, distinct from "no rows exist yet" — see the file header (1).
    // Reporting this as a batch outcome would be a confident wrong answer, not a
    // degraded one, so this is the one place this route returns something other
    // than a batch verdict.
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  }

  // Track every file that was attempted at all (any row, success or failure)
  // separately from the latest row that actually carries a transcription — see the
  // file header (2). Rows arrive oldest-first (getParsedStatementsForBatch), so the
  // last `.set()` for a path is always the latest ATTEMPT THAT PRODUCED ONE, never a
  // later failure silently overwriting it with nothing.
  const attemptedPaths = new Set<string>();
  const latestParsedByPath = new Map<string, ParsedBankStatement>();
  for (const row of rows) {
    attemptedPaths.add(row.filePath);
    if (row.parsed) latestParsedByPath.set(row.filePath, row.parsed);
  }

  const reconciledStatements: ParsedBankStatement[] = [];
  let reconciledCount = 0;
  for (const parsed of latestParsedByPath.values()) {
    // Re-derive trust rather than read it off the stored `outcome` column — see the
    // file header (the brand-doesn't-survive-the-database section). `parsed` is
    // plain ParsedBankStatement, never branded.
    const outcome = reconcileBankStatement(parsed);
    if (outcome.status === "reconciled") {
      reconciledCount += 1;
      reconciledStatements.push(outcome.statement);
    }
  }

  // The chain runs only over a complete set — its whole purpose is joining each
  // statement to the next, which is meaningless across a gap.
  const chainHeld =
    reconciledCount === batch.files.length && batch.files.length > 0
      ? reconcileBankBatch(reconciledStatements).status === "reconciled"
      : false;

  const unparsedFiles = batch.files
    .map((f) => f.path)
    .filter((path) => !attemptedPaths.has(path));

  return NextResponse.json({
    batch: classifyBatch({
      total: batch.files.length,
      reconciled: reconciledCount,
      chainHeld,
    }),
    unparsedFiles,
  });
}
