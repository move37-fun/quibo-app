/**
 * POST /api/admin/cis-documents/[documentId]/parse — transcribe ONE CIS statement from a
 * submission.
 *
 * The CIS mirror of app/api/admin/bank-statements/[batchId]/parse/route.ts. Read that
 * header for the reasoning behind the shape; what follows is what differs.
 *
 * ---------------------------------------------------------------------------
 * ONE FILE PER REQUEST, AND NO BATCH-WIDE CHECK.
 * ---------------------------------------------------------------------------
 * One file per request for the same timeout reason as the bank route. But there is NO
 * `chain` sibling here and there should never be one: a CIS payment-and-deduction
 * statement carries no running balance, so consecutive statements have nothing to join
 * and a batch-wide verdict has no CIS meaning. Each statement's two printed identities
 * (liable = gross − materials, and deducted = liable × rate) are self-contained.
 *
 * ---------------------------------------------------------------------------
 * THE AUDIT ORDER, AND FAIL-CLOSED, ARE THE BANK ROUTE'S — DELIBERATELY.
 * ---------------------------------------------------------------------------
 * It logs BEFORE transmitting and refuses to transmit without an audit row, because the
 * transmission IS the disclosure and cannot be recalled. The action is the shared
 * `statements_parsed` with a `cis-statements/`-prefixed subject: the vocabulary lives only
 * in a column comment that is last-writer-wins and cannot append, so adding an action
 * means a migration restating the entire superset — and the bucket prefix already makes
 * the document class recoverable.
 *
 * ---------------------------------------------------------------------------
 * THE FILE LIST HAS TWO SOURCES, AND THE INDEX MEANS THE RESOLVER'S ORDER.
 * ---------------------------------------------------------------------------
 * getCisParseTarget prefers `cis_documents.files` and falls back to a bucket listing for
 * rows predating that column — which on quibo-live is the only submitted CIS document
 * there is. A listed object has no MIME, so this route resolves it from the signed-URL
 * response's content-type and lets buildStatementBlock refuse anything unsupported.
 *
 * ---------------------------------------------------------------------------
 * TWO FURTHER PLACES THIS DELIBERATELY DIFFERS FROM THE BANK ROUTE.
 * ---------------------------------------------------------------------------
 * `read_failed` stays distinct from `not_found` here (503 vs 404): the bank route's
 * `!batch` conflates a database read failure with a missing batch and always answers
 * 404, but a 404 during a database blip is a confident lie about a submission that
 * exists. And the file-path mapping below uses `|| null`, not `??`: `CisParseFileTarget.path`
 * is a non-nullable `string` that a malformed stored entry can still set to `""`, which
 * `??` would let through as a real summariser key instead of `no_file`.
 *
 * IMPORTANT: never log file contents or any transcribed figure.
 */

import { type NextRequest, NextResponse } from "next/server";
import { AI_PARSE_ENABLED } from "@/config/ai-parse";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { logAdminAction } from "@/lib/admin/audit";
import { createSignedUrl } from "@/lib/admin/files";
import type { FileReport } from "@/lib/admin/parse-view";
import { resolveLivePromptVersion } from "@/lib/ai-testing/prompts";
import {
  PARSE_MODEL,
  sendCisStatementForParse,
} from "@/lib/anthropic/parse-statement";
import { getCisParseTarget } from "@/lib/cis-documents/parse-target";
import {
  getParsedCisStatementsForDocument,
  recordParsedCisStatement,
} from "@/lib/cis-documents/parsed-store";
import { readEnv } from "@/lib/env";
import {
  parseCisStatementResponse,
  reconcileCisStatement,
} from "@/lib/statement-parse/cis-statement";
import { summarizeFiles } from "@/lib/statement-parse/file-status";

export const dynamic = "force-dynamic";

/** Validate `index`. Missing, non-integer and negative fail identically, before any read. */
function readIndex(
  body: unknown,
): { ok: true; index: number } | { ok: false; error: string } {
  const index = (body as { index?: unknown } | null)?.index;
  if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
    return { ok: false, error: "index must be a non-negative integer" };
  }
  return { ok: true, index };
}

/** Validate the optional `force` flag. Strict boolean, never coerced — a truthy string
 * silently meaning "yes" would turn a typo into a fresh, irreversible disclosure. */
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
  context: { params: Promise<{ documentId: string }> },
) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;
  const { profile } = gate.session;

  // The transport's own gate. While off, the endpoint effectively does not exist.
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

  const { documentId } = await context.params;
  const resolved = await getCisParseTarget(documentId);
  if (!resolved.ok) {
    // not_found and read_failed are kept apart: a 404 during a database blip is a
    // confident lie about a submission that exists.
    return resolved.reason === "not_found"
      ? NextResponse.json({ error: "not_found" }, { status: 404 })
      : NextResponse.json({ error: "read_failed" }, { status: 503 });
  }
  const { target } = resolved;

  if (index >= target.files.length) {
    return NextResponse.json(
      {
        error: `index ${index} is out of range for a ${target.files.length}-file submission`,
      },
      { status: 400 },
    );
  }

  const file = target.files[index];

  // ---------------------------------------------------------------------------
  // DO NOT RE-SEND A FILE THAT ALREADY RECONCILED.
  // ---------------------------------------------------------------------------
  // Before the signed URL, the audit row and the transmission, because what it prevents
  // is irreversible. The rule lives in the shared summariser so this route and the admin
  // card reach the same verdict.
  const rows = await getParsedCisStatementsForDocument(documentId);
  if (rows === null) {
    // A read FAILURE, distinct from "no rows yet". Conflating them would let a transient
    // blip authorise re-transmitting a statement that already parsed. This does block a
    // FIRST parse during an outage — the right direction.
    return NextResponse.json({ error: "read_failed" }, { status: 503 });
  }
  const statuses = summarizeFiles(
    // `|| null`, not `?? null`: a stored jsonb entry can carry an EMPTY path, and "" must
    // reach the summariser as no_file rather than as a real path it could key a row on.
    // Such a file then fails at createSignedUrl below and is recorded file_unavailable,
    // which is the honest outcome — it cannot be signed or transmitted.
    target.files.map((f) => f.path || null),
    rows,
    reconcileCisStatement,
  );
  if (statuses[index]?.kind === "reconciled" && !force) {
    // Best-effort, deliberately NOT fail-closed: a refusal discloses nothing.
    await logAdminAction({
      action: "statements_parsed",
      actor: profile,
      subjectType: "file",
      subjectId: `cis-statements/${file.path}`,
      leadId: target.leadId,
      outcome: "denied",
      metadata: { model: PARSE_MODEL },
    });
    return NextResponse.json({ error: "already_reconciled" }, { status: 409 });
  }

  let promptText: string | null = null;
  /** Record and report a failure for the requested file. */
  const fail = async (
    reconCode: string,
    detail: string,
  ): Promise<FileReport> => {
    const stored = await recordParsedCisStatement({
      documentId,
      leadId: target.leadId,
      filePath: file.path,
      outcome: "failed",
      reconCode,
      detail,
      parsed: null,
      model: PARSE_MODEL,
      promptText,
      usage: null,
    });
    return { path: file.path, outcome: "failed", reconCode, detail, stored };
  };

  const url = await createSignedUrl("cis-statements", file.path);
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
  // The stored entry's type when we have one; otherwise what storage served it as. No
  // extension guessing — buildStatementBlock refuses an unsupported type with a
  // diagnostic, which is better than inventing a fact about a customer's document.
  const mime =
    file.type || response.headers.get("content-type")?.split(";")[0] || "";
  const promptVersion = file.batchId
    ? await resolveLivePromptVersion("cis_parse", file.batchId)
    : null;
  if (!promptVersion)
    return NextResponse.json({ error: "prompt_unavailable" }, { status: 503 });
  promptText = promptVersion.text;

  // Log BEFORE transmitting, and fail closed. See the header.
  const recorded = await logAdminAction({
    action: "statements_parsed",
    actor: profile,
    subjectType: "file",
    subjectId: `cis-statements/${file.path}`,
    leadId: target.leadId,
    // Metadata: size, MIME and model. NEVER contents or a transcribed figure. `bytes` is
    // `bytes.byteLength`, not a stored file size — this runs AFTER the fetch above, so the
    // length actually transmitted is always in hand on both the jsonb path and the listing
    // fallback (which has no stored size to fall back on), and it is a better figure than a
    // stored size in any case: it is what the transmission actually carried.
    metadata: { bytes: bytes.byteLength, mime, model: PARSE_MODEL },
  });
  if (!recorded) {
    console.error(
      "[audit] CIS parse withheld: audit row could not be written",
      { actor: profile.email, path: file.path },
    );
    return NextResponse.json({ error: "audit_unavailable" }, { status: 503 });
  }

  const sent = await sendCisStatementForParse({
    costContext: target.leadId
      ? { leadId: target.leadId, documentId: file.id, batchId: file.batchId }
      : undefined,
    bytes,
    mime,
    apiKey,
    promptVersion,
    document: {
      id: file.id ?? "",
      name: file.name,
      mime,
      sizeBytes: bytes.byteLength,
      sha256: file.sha256 ?? "",
    },
  });
  if (!sent.ok) {
    await logAdminAction({
      action: "statements_parsed",
      actor: profile,
      subjectType: "file",
      subjectId: `cis-statements/${file.path}`,
      leadId: target.leadId,
      outcome: "failed",
      metadata: { model: PARSE_MODEL },
    });
    return NextResponse.json(await fail("transport_failed", sent.error));
  }

  const parsed = parseCisStatementResponse(sent.text);
  if (!parsed.ok) {
    return NextResponse.json(await fail("invalid_response", parsed.error));
  }

  const outcome = reconcileCisStatement(parsed.value);
  if (outcome.status === "unreconciled") {
    const first = outcome.issues[0];
    const reconCode = first?.code ?? null;
    const detail = first?.detail ?? null;
    // A failed reconciliation is a FINDING: the statement is stored, because the
    // discrepancy is usually what lets someone find the misread.
    const stored = await recordParsedCisStatement({
      documentId,
      leadId: target.leadId,
      filePath: file.path,
      outcome: "failed",
      reconCode,
      detail,
      parsed: outcome.statement,
      model: PARSE_MODEL,
      usage: sent.usage,
      promptText,
    });
    return NextResponse.json({
      path: file.path,
      outcome: "failed",
      reconCode,
      detail,
      stored,
    } satisfies FileReport);
  }

  const stored = await recordParsedCisStatement({
    documentId,
    leadId: target.leadId,
    filePath: file.path,
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    parsed: outcome.statement,
    model: PARSE_MODEL,
    usage: sent.usage,
    promptText,
  });

  return NextResponse.json({
    path: file.path,
    outcome: "reconciled",
    reconCode: null,
    detail: null,
    stored,
  } satisfies FileReport);
}
