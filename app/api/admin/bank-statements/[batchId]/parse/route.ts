/**
 * POST /api/admin/bank-statements/[batchId]/parse — transcribe ONE file from a batch.
 *
 * ---------------------------------------------------------------------------
 * WHY ONE FILE PER REQUEST, NOT A WHOLE BATCH
 * ---------------------------------------------------------------------------
 * MAX_BANK_STATEMENT_FILES is 12 — a full tax year, so a 12-file batch is the DESIGN
 * CASE, not an edge case. This route used to loop over every file in a batch inside
 * one request: twelve sequential Opus 5 calls at `effort: "high"` with thinking on
 * cannot finish inside Cloudflare's ~100s origin Worker timeout. The old header argued
 * that timeout is why a *customer* cannot run this synchronously — the edge does not
 * care who is calling, so a full admin batch 524'd for exactly the same reason.
 *
 * On a mid-loop 524 the rows already written PERSISTED, the admin got no report at
 * all, and a naive retry re-sent EVERY already-parsed file to a third-party processor,
 * because recordParsedStatement appends unconditionally. Splitting the request per file
 * removes all three problems at once: one file per request cannot itself exceed the
 * timeout the way twelve in sequence could, a failure here reports on exactly the one
 * file it concerns, and a caller only ever needs to retry the specific index that
 * didn't land — see the sibling `POST .../chain` route, which reports which files still
 * have no row so a driving loop knows what's left.
 *
 * The batch-wide chain check (each statement's closing balance joining the next one's
 * opening balance) lives entirely in that sibling route now — it is meaningless over
 * anything less than the complete set, so it has no place in a per-file request.
 *
 * ---------------------------------------------------------------------------
 * THE AUDIT ORDER INVERTS app/api/admin/file-url/route.ts, ON PURPOSE.
 * ---------------------------------------------------------------------------
 * That route mints, then logs, then discloses, reasoning that a signed URL it
 * withholds cost nothing — so logging first would risk a row asserting a disclosure
 * that never happened.
 *
 * Here the transmission IS the disclosure, and it cannot be recalled: once a
 * customer's bank statement has reached a third-party processor there is no
 * withholding it. So this route logs BEFORE it transmits, and records a follow-up
 * `failed` row if the send then fails. A trail that occasionally over-reports an
 * attempt is the right trade when the alternative is a silent, irreversible
 * disclosure.
 *
 * It is fail-closed for the same reason as the three credential routes: no audit
 * row, no transmission. The case is stronger here — file-url logs a staff member
 * reading a document they are entitled to read; this logs financial data leaving
 * the system boundary entirely.
 *
 * ---------------------------------------------------------------------------
 * IT REFUSES TO RE-SEND A FILE THAT ALREADY RECONCILED.
 * ---------------------------------------------------------------------------
 * Retrying a failure is the obvious intent of a driving loop. Re-sending a statement
 * that already reconciled is a fresh, irreversible disclosure with nothing to gain, so
 * it takes an explicit `force: true` — which the admin UI only sends behind a confirm
 * that names the cost. The guard is HERE rather than in the UI because the UI is one
 * caller among several (curl still works, and two browser tabs are two callers), and
 * what it would bypass is a customer's financial data leaving the system boundary.
 *
 * IMPORTANT: never log file contents or any transcribed figure.
 */

import { type NextRequest, NextResponse } from "next/server";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import type { FileReport } from "@/lib/admin/parse-view";
import {
  PARSE_MODEL,
  sendStatementForParse,
} from "@/lib/anthropic/parse-statement";
import { summariseParsedFiles } from "@/lib/bank-statements/parsed-status";
import {
  getParsedStatementsForBatch,
  recordParsedStatement,
} from "@/lib/bank-statements/parsed-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { readEnv } from "@/lib/env";
import {
  parseBankStatementResponse,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";

export const dynamic = "force-dynamic";

/**
 * Validate the request body's `index` field.
 *
 * Missing, non-integer and negative all fail identically (400, before the batch is
 * even read) — the caller asked for something that cannot select a file, independent
 * of which batch exists. Out-of-range is checked separately, once the batch's file
 * count is known.
 */
function readIndex(
  body: unknown,
): { ok: true; index: number } | { ok: false; error: string } {
  const index = (body as { index?: unknown } | null)?.index;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
    return { ok: false, error: "index must be a non-negative integer" };
  }
  return { ok: true, index };
}

/**
 * Validate the optional `force` flag: re-send a file that already reconciled.
 *
 * Strict boolean, never coerced — the FilingTradingPeriod precedent. A truthy string
 * silently meaning "yes" would turn a typo into a fresh disclosure of a customer's bank
 * statement to a third-party processor.
 */
function readForce(
  body: unknown,
): { ok: true; force: boolean } | { ok: false; error: string } {
  const force = (body as { force?: unknown } | null)?.force;
  if (force === undefined) return { ok: true, force: false };
  if (typeof force !== "boolean") {
    return { ok: false, error: "force must be a boolean" };
  }
  return { ok: true, force };
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ batchId: string }> },
) {
  // The dashboard gate and the admin role, in one call.
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  // The transport's own gate, separate from the dashboard's. While off, the endpoint
  // effectively does not exist, so no document can be transmitted however it is reached.
  if (!AI_PARSE_ENABLED) {
    return new NextResponse("Not found", { status: 404 });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "invalid_body" }, { status: 400 });
  }
  const parsedIndex = readIndex(body);
  if (!parsedIndex.ok) {
    return NextResponse.json({ error: parsedIndex.error }, { status: 400 });
  }
  const { index } = parsedIndex;

  const parsedForce = readForce(body);
  if (!parsedForce.ok) {
    return NextResponse.json({ error: parsedForce.error }, { status: 400 });
  }
  const { force } = parsedForce;

  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return NextResponse.json({ error: "not_configured" }, { status: 503 });
  }

  const { batchId } = await context.params;
  const store = getBankStatementStore();
  const batch = await store.getBatch(batchId);
  if (!batch) {
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  if (index >= batch.files.length) {
    return NextResponse.json(
      {
        error: `index ${index} is out of range for a ${batch.files.length}-file batch`,
      },
      { status: 400 },
    );
  }

  const file = batch.files[index];

  // ---------------------------------------------------------------------------
  // DO NOT RE-SEND A FILE THAT ALREADY RECONCILED.
  // ---------------------------------------------------------------------------
  // This runs BEFORE the signed URL, the audit row and the transmission, because the
  // thing being prevented is an irreversible disclosure. The rule lives in the shared
  // summariser, so this route, the chain route and the admin UI reach the same verdict.
  const rows = await getParsedStatementsForBatch(batchId);
  if (rows === null) {
    // A read FAILURE, distinct from "no rows yet". Treating the two alike would let a
    // transient DB blip authorise re-transmitting a file that already parsed. This does
    // block a FIRST parse during an outage — the right direction: a refusal costs a
    // retry, a wrong transmission cannot be recalled.
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  }
  const statuses = summariseParsedFiles(
    // `BatchRow.files` is TYPED as all-strings but is a raw jsonb cast with no
    // validation (`(data.files ?? []) as BatchRow["files"]`), so the type is a claim,
    // not a guarantee. `?? null` catches only undefined — a "" or non-string path
    // would survive as a live summariser key and pair one file's parse status with
    // another's bytes. Normalise to null, which the summariser reads as "no_file".
    batch.files.map((f) =>
      typeof f.path === "string" && f.path.length > 0 ? f.path : null,
    ),
    rows,
  );
  if (statuses[index]?.kind === "reconciled" && !force) {
    // Best-effort, deliberately NOT fail-closed: a refusal discloses nothing, so
    // withholding it protects nothing. The transmission path below still fails closed.
    await logAdminAction({
      action: "statements_parsed",
      actor: profile,
      subjectType: "file",
      subjectId: `bank-statements/${file.path}`,
      leadId: batch.leadId,
      outcome: "denied",
      metadata: { model: PARSE_MODEL },
    });
    return NextResponse.json({ error: "already_reconciled" }, { status: 409 });
  }

  // One URL for the one file being sent — see BankStatementStore.createSignedUrl for why
  // this takes an index rather than a path.
  const url = await store.createSignedUrl(batchId, index);

  /** Record and report a failure for the requested file. */
  const fail = async (
    reconCode: string,
    detail: string,
  ): Promise<FileReport> => {
    const stored = await recordParsedStatement({
      batchId,
      leadId: batch.leadId,
      filePath: file.path,
      outcome: "failed",
      reconCode,
      detail,
      parsed: null,
      model: PARSE_MODEL,
      usage: null,
    });
    return { path: file.path, outcome: "failed", reconCode, detail, stored };
  };

  if (!url) {
    return NextResponse.json(
      await fail("file_unavailable", "Could not read the stored file."),
    );
  }

  const response = await fetch(url);
  if (!response.ok) {
    return NextResponse.json(
      await fail("file_unavailable", "Could not read the stored file."),
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());

  // Log BEFORE transmitting, and fail closed. See the header.
  const recorded = await logAdminAction({
    action: "statements_parsed",
    actor: profile,
    subjectType: "file",
    subjectId: `bank-statements/${file.path}`,
    leadId: batch.leadId,
    // Metadata: size, type, model. NEVER contents or a transcribed figure.
    metadata: { bytes: file.size, mime: file.type, model: PARSE_MODEL },
  });
  if (!recorded) {
    console.error(
      "[audit] statement parse withheld — audit row could not be written",
      { actor: profile.email, path: file.path },
    );
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }

  const sent = await sendStatementForParse({
    bytes,
    mime: file.type,
    apiKey,
  });
  if (!sent.ok) {
    await logAdminAction({
      action: "statements_parsed",
      actor: profile,
      subjectType: "file",
      subjectId: `bank-statements/${file.path}`,
      leadId: batch.leadId,
      outcome: "failed",
      metadata: { model: PARSE_MODEL },
    });
    return NextResponse.json(await fail("transport_failed", sent.error));
  }

  const parsed = parseBankStatementResponse(sent.text);
  if (!parsed.ok) {
    return NextResponse.json(await fail("invalid_response", parsed.error));
  }

  const outcome = reconcileBankStatement(parsed.value);
  if (outcome.status === "unreconciled") {
    const first = outcome.issues[0];
    const reconCode = first?.code ?? null;
    const detail = first?.detail ?? null;
    const stored = await recordParsedStatement({
      batchId,
      leadId: batch.leadId,
      filePath: file.path,
      outcome: "failed",
      reconCode,
      detail,
      parsed: outcome.statement,
      model: PARSE_MODEL,
      usage: sent.usage,
    });
    return NextResponse.json({
      path: file.path,
      outcome: "failed",
      reconCode,
      detail,
      stored,
    } satisfies FileReport);
  }

  const stored = await recordParsedStatement({
    batchId,
    leadId: batch.leadId,
    filePath: file.path,
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    parsed: outcome.statement,
    model: PARSE_MODEL,
    usage: sent.usage,
  });

  return NextResponse.json({
    path: file.path,
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    stored,
  } satisfies FileReport);
}
