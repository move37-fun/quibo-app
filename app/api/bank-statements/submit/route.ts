/**
 * POST /api/bank-statements/submit — accept one batch of bank statements for a lead.
 *
 * In-session, self-serve upload used right after the calculator → lead-capture step.
 * Receives multipart form-data (leadId + sessionId + account/period + consent + files),
 * re-validates everything server-side (never trusting the client guard), then hands off
 * to the store, which binds the batch to the lead, uploads files to the private
 * `bank-statements` bucket, and records the batch. consent_at is server-stamped here;
 * uploaded_at is server-stamped by the DB — neither is ever read from the client.
 *
 * This is purely "get the file in and stored correctly": no parsing / categorisation.
 *
 * IMPORTANT: never log file contents.
 */

import { NextResponse } from "next/server";
import { MAX_BANK_STATEMENT_FILES } from "@/config/uploads";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { type UploadFile, validateStatementFiles } from "@/lib/uploads/files";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const asString = (v: FormDataEntryValue | null): string =>
  typeof v === "string" ? v : "";

export async function POST(request: Request) {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  const leadId = asString(form.get("leadId")).trim();
  const sessionId = asString(form.get("sessionId")).trim();
  if (leadId.length === 0 || sessionId.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "We couldn't match this upload to your session. Please start again.",
      },
      { status: 400 },
    );
  }

  const accountLabel = asString(form.get("accountLabel")).trim();
  const periodStart = asString(form.get("periodStart")).trim();
  const periodEnd = asString(form.get("periodEnd")).trim();
  const consent = asString(form.get("consent")) === "true";

  const fileEntries = form
    .getAll("files")
    .filter((f): f is File => f instanceof File);

  // Cheap shape check before reading bytes into memory (the store re-validates the files
  // again; this avoids buffering oversized payloads needlessly).
  const fileError = validateStatementFiles(
    fileEntries.map((f) => ({ name: f.name, size: f.size, type: f.type })),
    MAX_BANK_STATEMENT_FILES,
  );
  if (fileError) {
    return NextResponse.json({ ok: false, error: fileError }, { status: 400 });
  }

  // Read each file sequentially to bound Worker memory (128MB), releasing as we go.
  const files: UploadFile[] = [];
  for (const file of fileEntries) {
    files.push({
      name: file.name,
      type: file.type,
      size: file.size,
      bytes: new Uint8Array(await file.arrayBuffer()),
    });
  }

  const result = await getBankStatementStore().submitStatements({
    leadId,
    sessionId,
    accountLabel: accountLabel || undefined,
    periodStart: periodStart || undefined,
    periodEnd: periodEnd || undefined,
    consent,
    // Server-stamped, never client-supplied (mirrors /api/leads and /api/contact).
    consentAt: new Date().toISOString(),
    files,
  });

  // Most non-ok results are client-correctable (bad files, session mismatch), so 400.
  // The client reads result.ok/result.error from the body; genuine server failures are
  // surfaced via console.error in the store.
  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
