/**
 * POST /api/bank-statements/submit-by-token — accept one batch of bank statements
 * authorised by a tokenised upload link rather than a calculator session.
 *
 * The sibling of POST /api/bank-statements/submit, for the subbie who never ran the
 * calculator. ~90% of real leads are cohort/Meta imports with no `session_id`, so the
 * session route rejects them in the STORE, not just the UI — this is the door that
 * makes bank-statement intake reachable for them at all.
 *
 * Receives multipart form-data (token + account/period + consent + files), re-validates
 * everything server-side, then hands off to the store, which resolves the token to a
 * lead, uploads files to the private `bank-statements` bucket, and records the batch.
 * consent_at is server-stamped here; uploaded_at is server-stamped by the DB — neither
 * is ever read from the client.
 *
 * THE BODY CARRIES NO LEAD ID, and must never be given one. The token is the ownership
 * proof and resolves server-side, so this route discloses strictly less than the session
 * route, whose client already holds its leadId. Accepting a leadId here "for convenience"
 * would turn an unguessable-secret binding into a client-supplied one.
 *
 * NOT audited, matching the session route: this is a customer submitting their own
 * documents, not a staff member reaching into someone's data. The audit trail covers the
 * MINT of the link (`upload_link_generated`), which is where the capability was created.
 *
 * IMPORTANT: never log file contents, and never log the token.
 */

import { NextResponse } from "next/server";
import { MAX_BANK_STATEMENT_FILES } from "@/config/uploads";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { notifyOpsDocumentsReceived } from "@/lib/ops/notify";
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

  const token = asString(form.get("token")).trim();
  if (token.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "This link has expired. Ask Quibo for a fresh one.",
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

  const result = await getBankStatementStore().submitStatementsByToken({
    token,
    accountLabel: accountLabel || undefined,
    periodStart: periodStart || undefined,
    periodEnd: periodEnd || undefined,
    consent,
    // Server-stamped, never client-supplied (mirrors the session route and /api/leads).
    consentAt: new Date().toISOString(),
    files,
  });

  // Tell staff a submission arrived, AFTER persistence has succeeded — never before,
  // or a failed submission would announce itself. Parse and categorise are
  // admin-triggered by choice, so this is what stops the wait depending on someone
  // happening to open the admin dashboard. SubmitStatementsResult carries only the
  // batch id, not the leadId the token resolved to internally, so re-resolve it via
  // the same lookup the store's own token door uses to write the batch.
  if (result.ok) {
    const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
    if (leadId) {
      // Awaited so the Worker isn't torn down mid-request, but the result is
      // deliberately ignored: notifyOpsDocumentsReceived never rejects by contract,
      // and the .catch() is belt-and-braces so a violation of that contract can
      // never turn this already-successful upload into a failed response (mirrors
      // the fire-and-forget pattern in lib/analytics/track.ts).
      await notifyOpsDocumentsReceived(leadId, "bank").catch(() => {});
    }
  }

  // Most non-ok results are client-correctable (bad files, dead link), so 400 — same
  // contract as the session route, which the shared client component reads.
  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
