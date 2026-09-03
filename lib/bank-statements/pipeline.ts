/**
 * `runParseFile` — transcribe ONE file from a bank-statement batch.
 *
 * This is the whole orchestration behind
 * POST /api/admin/bank-statements/[batchId]/parse, extracted so a background runner
 * can perform EXACTLY the parse the admin route performs. Two implementations of
 * "transmit a customer's bank statement to a third-party model" would drift, and one
 * of them would eventually lose a guard — so there is one, and the route keeps only
 * what is genuinely about being an admin (`requireAdminApi()` and body validation).
 *
 * It takes an `actor: Profile | null` and does NOT know how identity was established.
 * That is what lets a background caller pass a system actor without this function
 * gaining a second notion of who is allowed to run it.
 *
 * ---------------------------------------------------------------------------
 * WHY ONE FILE PER CALL, NOT A WHOLE BATCH
 * ---------------------------------------------------------------------------
 * MAX_BANK_STATEMENT_FILES is 12 — a full tax year, so a 12-file batch is the DESIGN
 * CASE, not an edge case. The admin route used to loop over every file in a batch
 * inside one request: twelve sequential Opus 5 calls at `effort: "high"` with thinking
 * on cannot finish inside Cloudflare's ~100s origin Worker timeout. The old header
 * argued that timeout is why a *customer* cannot run this synchronously — the edge does
 * not care who is calling, so a full admin batch 524'd for exactly the same reason.
 *
 * On a mid-loop 524 the rows already written PERSISTED, the admin got no report at
 * all, and a naive retry re-sent EVERY already-parsed file to a third-party processor,
 * because recordParsedStatement appends unconditionally. Splitting the work per file
 * removes all three problems at once: one file per call cannot itself exceed the
 * timeout the way twelve in sequence could, a failure here reports on exactly the one
 * file it concerns, and a caller only ever needs to retry the specific index that
 * didn't land — see the sibling `POST .../chain` route, which reports which files still
 * have no row so a driving loop knows what's left.
 *
 * The batch-wide chain check (each statement's closing balance joining the next one's
 * opening balance) lives entirely in that sibling route — it is meaningless over
 * anything less than the complete set, so it has no place in a per-file call.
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
 * withholding it. So this logs BEFORE it transmits, and records a follow-up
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
 * caller among several (curl still works, two browser tabs are two callers, and a
 * background runner is another), and what it would bypass is a customer's financial
 * data leaving the system boundary.
 *
 * IMPORTANT: never log file contents or any transcribed figure.
 */

import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { logAdminAction } from "@/lib/admin/audit";
import type { Profile } from "@/lib/admin/session";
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

/** Outcome of parsing the one requested file. */
export interface FileReport {
  path: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  detail: string | null;
  /**
   * Whether the parsed_statements row was actually written. False means the work
   * happened — and the document WAS transmitted — but nothing persisted, so a reload
   * will show this file as outstanding. Reporting the outcome without this would be a
   * success claim with no row behind it.
   */
  stored: boolean;
}

/**
 * Why a parse did not run. A stable discriminant, never the human prose — the admin
 * UI's `messageFor` branches on these, and prose gets reworded.
 */
export type ParseRefusalCode =
  | "disabled"
  | "not_configured"
  | "not_found"
  | "index_out_of_range"
  | "read_failed"
  | "already_reconciled"
  | "audit_unavailable";

export interface ParseFileInput {
  batchId: string;
  index: number;
  /** Re-send a file that already reconciled. Never inferred — see the header. */
  force: boolean;
  /**
   * Who is running this. Null when identity could not be resolved, which is what
   * AuditEntry already allows; this function never decides whether the actor is
   * ENTITLED to run — that stays with the caller's own gate.
   */
  actor: Profile | null;
}

export type ParseFileResult =
  | { kind: "ok"; report: FileReport }
  /**
   * `status` travels with the code so the admin route stays a pure mapping: the HTTP
   * meaning of each refusal is decided once, here, next to the reasoning for it.
   */
  | {
      kind: "refused";
      code: ParseRefusalCode;
      status: number;
      /** Human detail, when there is something a code cannot carry (a bad index). */
      message?: string;
    };

/**
 * Transcribe the file at `index` in `batchId`, or refuse.
 *
 * Order is the contract: re-send guard → signed URL → fetch bytes → audit → transmit.
 * Every one of those positions is argued for in the header above.
 */
export async function runParseFile(
  input: ParseFileInput,
): Promise<ParseFileResult> {
  const { batchId, index, force, actor } = input;

  // The transport's own gate, separate from the dashboard's. While off, no document can
  // be transmitted however this is reached — including by a background runner, which is
  // why it is read here and not left to the admin route alone. That route also reads it
  // before parsing the body, so the endpoint effectively does not exist while off; this
  // check is what makes the same true of every non-HTTP caller.
  if (!AI_PARSE_ENABLED) {
    return { kind: "refused", code: "disabled", status: 404 };
  }

  const apiKey = readEnv("ANTHROPIC_API_KEY");
  if (!apiKey) {
    return { kind: "refused", code: "not_configured", status: 503 };
  }

  const store = getBankStatementStore();
  const batch = await store.getBatch(batchId);
  if (!batch) {
    return { kind: "refused", code: "not_found", status: 404 };
  }

  if (index >= batch.files.length) {
    return {
      kind: "refused",
      code: "index_out_of_range",
      status: 400,
      message: `index ${index} is out of range for a ${batch.files.length}-file batch`,
    };
  }

  const file = batch.files[index];

  // ---------------------------------------------------------------------------
  // DO NOT RE-SEND A FILE THAT ALREADY RECONCILED.
  // ---------------------------------------------------------------------------
  // This runs BEFORE the signed URL, the audit row and the transmission, because the
  // thing being prevented is an irreversible disclosure. The rule lives in the shared
  // summariser, so this function, the chain route and the admin UI reach the same verdict.
  const rows = await getParsedStatementsForBatch(batchId);
  if (rows === null) {
    // A read FAILURE, distinct from "no rows yet". Treating the two alike would let a
    // transient DB blip authorise re-transmitting a file that already parsed. This does
    // block a FIRST parse during an outage — the right direction: a refusal costs a
    // retry, a wrong transmission cannot be recalled.
    return { kind: "refused", code: "read_failed", status: 503 };
  }
  const statuses = summariseParsedFiles(
    batch.files.map((f) => f.path ?? null),
    rows,
  );
  if (statuses[index]?.kind === "reconciled" && !force) {
    // Best-effort, deliberately NOT fail-closed: a refusal discloses nothing, so
    // withholding it protects nothing. The transmission path below still fails closed.
    await logAdminAction({
      action: "statements_parsed",
      actor,
      subjectType: "file",
      subjectId: `bank-statements/${file.path}`,
      leadId: batch.leadId,
      outcome: "denied",
      metadata: { model: PARSE_MODEL },
    });
    return { kind: "refused", code: "already_reconciled", status: 409 };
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
    return {
      kind: "ok",
      report: await fail("file_unavailable", "Could not read the stored file."),
    };
  }

  const response = await fetch(url);
  if (!response.ok) {
    return {
      kind: "ok",
      report: await fail("file_unavailable", "Could not read the stored file."),
    };
  }
  const bytes = new Uint8Array(await response.arrayBuffer());

  // Log BEFORE transmitting, and fail closed. See the header.
  const recorded = await logAdminAction({
    action: "statements_parsed",
    actor,
    subjectType: "file",
    subjectId: `bank-statements/${file.path}`,
    leadId: batch.leadId,
    // Metadata: size, type, model. NEVER contents or a transcribed figure.
    metadata: { bytes: file.size, mime: file.type, model: PARSE_MODEL },
  });
  if (!recorded) {
    console.error(
      "[audit] statement parse withheld — audit row could not be written",
      { actor: actor?.email ?? null, path: file.path },
    );
    return { kind: "refused", code: "audit_unavailable", status: 503 };
  }

  const sent = await sendStatementForParse({
    bytes,
    mime: file.type,
    apiKey,
  });
  if (!sent.ok) {
    await logAdminAction({
      action: "statements_parsed",
      actor,
      subjectType: "file",
      subjectId: `bank-statements/${file.path}`,
      leadId: batch.leadId,
      outcome: "failed",
      metadata: { model: PARSE_MODEL },
    });
    return { kind: "ok", report: await fail("transport_failed", sent.error) };
  }

  const parsed = parseBankStatementResponse(sent.text);
  if (!parsed.ok) {
    return { kind: "ok", report: await fail("invalid_response", parsed.error) };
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
    return {
      kind: "ok",
      report: {
        path: file.path,
        outcome: "failed",
        reconCode,
        detail,
        stored,
      },
    };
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

  return {
    kind: "ok",
    report: {
      path: file.path,
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      stored,
    },
  };
}
