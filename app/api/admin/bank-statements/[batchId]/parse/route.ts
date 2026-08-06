/**
 * POST /api/admin/bank-statements/[batchId]/parse — transcribe one batch.
 *
 * Admin-triggered rather than customer-facing, deliberately. There are no Queues,
 * Durable Objects or Workflows bound in this Worker, and a multi-page statement
 * parsed with thinking on runs well past Cloudflare's ~100s origin timeout — so a
 * synchronous customer request would 524. Putting a staff member on the other end
 * makes the latency acceptable and keeps unsigned figures away from subbies. It also
 * matches the First-20 concierge model, where each case is handled by hand anyway.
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
 * FILES ARE PROCESSED SEQUENTIALLY. A Worker has 128MB, and a file is held twice
 * while in flight (raw bytes plus its ~33%-larger base64), so a 15MB PDF occupies
 * ~35MB alone. Fanning out over a 12-file batch would exhaust memory.
 *
 * IMPORTANT: never log file contents or any transcribed figure.
 */

import { type NextRequest, NextResponse } from "next/server";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { sendStatementForParse } from "@/lib/anthropic/parse-statement";
import { recordParsedStatement } from "@/lib/bank-statements/parsed-store";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { readEnv } from "@/lib/env";
import {
  parseBankStatementResponse,
  reconcileBankBatch,
  reconcileBankStatement,
} from "@/lib/statement-parse/bank-statement";
import type { ParsedBankStatement } from "@/lib/statement-parse/types";

export const dynamic = "force-dynamic";

const MODEL_FOR_RECORD = "claude-opus-5";

export type BatchOutcome = "reconciled" | "partial" | "failed";

/**
 * Classify a batch from its per-file tallies.
 *
 * Exported so the rule is unit-testable without a database or a network call. Note
 * "every file reconciled" is NOT sufficient: the batch chain chains each statement's
 * closing balance to the next one's opening balance and checks the periods join up,
 * so a missing month leaves every individual statement valid while the run has a hole
 * in it. That case must not read as reconciled, or a year with a gap flows onward and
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

interface FileReport {
  path: string;
  outcome: "reconciled" | "failed";
  reconCode: string | null;
  detail: string | null;
}

export async function POST(
  _request: NextRequest,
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

  const signedUrls = await store.createSignedUrls(batchId);
  const reports: FileReport[] = [];
  const reconciled: ParsedBankStatement[] = [];

  // Sequential: see the header note on Worker memory.
  for (const [index, file] of batch.files.entries()) {
    const url = signedUrls[index];

    const fail = async (reconCode: string, detail: string): Promise<void> => {
      reports.push({
        path: file.path,
        outcome: "failed",
        reconCode,
        detail,
      });
      await recordParsedStatement({
        batchId,
        leadId: batch.leadId,
        filePath: file.path,
        outcome: "failed",
        reconCode,
        detail,
        parsed: null,
        model: MODEL_FOR_RECORD,
        usage: null,
      });
    };

    if (!url) {
      await fail("file_unavailable", "Could not read the stored file.");
      continue;
    }

    const response = await fetch(url);
    if (!response.ok) {
      await fail("file_unavailable", "Could not read the stored file.");
      continue;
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
      metadata: { bytes: file.size, mime: file.type, model: MODEL_FOR_RECORD },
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
        metadata: { model: MODEL_FOR_RECORD },
      });
      await fail("transport_failed", sent.error);
      continue;
    }

    const parsed = parseBankStatementResponse(sent.text);
    if (!parsed.ok) {
      await fail("invalid_response", parsed.error);
      continue;
    }

    const outcome = reconcileBankStatement(parsed.value);
    if (outcome.status === "unreconciled") {
      const first = outcome.issues[0];
      reports.push({
        path: file.path,
        outcome: "failed",
        reconCode: first?.code ?? null,
        detail: first?.detail ?? null,
      });
      await recordParsedStatement({
        batchId,
        leadId: batch.leadId,
        filePath: file.path,
        outcome: "failed",
        reconCode: first?.code ?? null,
        detail: first?.detail ?? null,
        parsed: outcome.statement,
        model: MODEL_FOR_RECORD,
        usage: sent.usage,
      });
      continue;
    }

    reconciled.push(outcome.statement);
    reports.push({
      path: file.path,
      outcome: "reconciled",
      reconCode: null,
      detail: null,
    });
    await recordParsedStatement({
      batchId,
      leadId: batch.leadId,
      filePath: file.path,
      outcome: "reconciled",
      reconCode: null,
      detail: null,
      parsed: outcome.statement,
      model: MODEL_FOR_RECORD,
      usage: sent.usage,
    });
  }

  // The chain runs only over a complete set — its whole purpose is joining each
  // statement to the next, which is meaningless across a gap.
  const chainHeld =
    reconciled.length === batch.files.length && batch.files.length > 0
      ? reconcileBankBatch(reconciled).status === "reconciled"
      : false;

  return NextResponse.json({
    batch: classifyBatch({
      total: batch.files.length,
      reconciled: reconciled.length,
      chainHeld,
    }),
    files: reports,
  });
}
