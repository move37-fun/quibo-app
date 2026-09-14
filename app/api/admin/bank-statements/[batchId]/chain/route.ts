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
 * (2) The append-only dedup rule ("keep the latest row that CARRIES a transcription",
 *     tracked separately from "was this file attempted at all") moved to
 *     lib/bank-statements/parsed-status.ts, which this route now calls. It is shared
 *     rather than reimplemented because the lead-detail page and the parse route's
 *     re-transmission guard must reach the same verdict this route does.
 */

import { NextResponse } from "next/server";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { summarizeParsedFiles } from "@/lib/bank-statements/parsed-status";
import { getParsedStatementsForBatch } from "@/lib/bank-statements/parsed-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { reconcileBankBatch } from "@/lib/statement-parse/bank-statement";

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

  // The dedup rule, the attempted-vs-transcribed split and the re-derivation all live in
  // lib/bank-statements/parsed-status.ts now — shared with the lead-detail page and the
  // parse route's guard so the three cannot disagree about what "parsed" means. The
  // traps this used to spell out inline are documented there.
  const statuses = summarizeParsedFiles(
    batch.files.map((f) => f.path ?? null),
    rows,
  );

  // This route is scoped to the bank family only — it predates the credit-card
  // family and its own name ("bank-statements") says so. A card statement in
  // the same batch would need its own gate, which this route does not run; the
  // chain-aware combined verdict other surfaces use is `assessBatchForGrouping`.
  const reconciledStatements = statuses.flatMap((s) =>
    s.kind === "reconciled" && s.source === "bank" ? [s.statement] : [],
  );
  const reconciledCount = reconciledStatements.length;

  // The chain runs only over a complete set — its whole purpose is joining each
  // statement to the next, which is meaningless across a gap.
  const chainHeld =
    reconciledCount === batch.files.length && batch.files.length > 0
      ? reconcileBankBatch(reconciledStatements).status === "reconciled"
      : false;

  // A `no_file` entry is deliberately NOT listed as unparsed: it can never be parsed, so
  // reporting it as outstanding work would send a driving loop after a file that does not
  // exist. (Previously such an entry surfaced here as `undefined`. The store's own types
  // say path is always present, so this is a correctness tidy, not a live behaviour change.)
  const unparsedFiles = batch.files
    .map((f) => f.path)
    .filter((_path, i) => statuses[i].kind === "unparsed");

  return NextResponse.json({
    batch: classifyBatch({
      total: batch.files.length,
      reconciled: reconciledCount,
      chainHeld,
    }),
    unparsedFiles,
  });
}
