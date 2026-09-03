/**
 * POST /api/cis-documents/submit — accept a completed CIS document submission.
 *
 * Public endpoint behind a tokenised link (app/upload/[token]). Receives multipart
 * form-data (token + UTR + NI + the SA100 page TR 1 identity fields + consent +
 * statement files), re-validates everything server-side (never trusting the client
 * guard), then hands off to the store, which uploads files to the private bucket and
 * encrypts UTR/NI + identity + claims the token in Postgres. consent_at / submitted_at
 * are server-stamped, never read from the client.
 *
 * IMPORTANT: never log UTR, NI, the identity fields, the encryption key, or file contents.
 */

import { NextResponse } from "next/server";
import {
  getCisDocumentStore,
  type UploadFile,
} from "@/lib/cis-documents/store";
import { validateStatementFiles } from "@/lib/cis-documents/validation";
import { notifyOpsDocumentsReceived } from "@/lib/ops/notify";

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
      { ok: false, error: "Missing upload link." },
      { status: 400 },
    );
  }

  const utr = asString(form.get("utr"));
  const ni = asString(form.get("ni"));
  // SA100 page TR 1 identity fields (snake_case FormData keys → camelCase SubmitInput).
  const fullName = asString(form.get("full_name"));
  const dateOfBirth = asString(form.get("date_of_birth"));
  const address = asString(form.get("address"));
  const postcode = asString(form.get("postcode"));
  const phone = asString(form.get("phone"));
  // NOTE: `employer_ref` is deliberately NOT read. Aaron, 2026-08-10: "If you mean on
  // the front page I don't think we need it." The field is gone from the form, and a
  // stale client posting one is ignored rather than stored — data minimisation means
  // the server must not accept it either, not merely that we stopped asking.
  const consent = asString(form.get("consent")) === "true";

  const fileEntries = form
    .getAll("files")
    .filter((f): f is File => f instanceof File);

  // Cheap shape check before reading bytes into memory (the store re-validates UTR/NI
  // and the files again; this avoids buffering oversized payloads needlessly).
  const fileError = validateStatementFiles(
    fileEntries.map((f) => ({ name: f.name, size: f.size, type: f.type })),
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

  const result = await getCisDocumentStore().submitCisDocuments({
    token,
    utr,
    ni,
    fullName,
    dateOfBirth,
    address,
    postcode,
    phone,
    consent,
    files,
  });

  // Tell staff a submission arrived, AFTER persistence has succeeded — never before,
  // or a failed submission would announce itself. Parse and categorise are
  // admin-triggered by choice, so this is what stops the wait depending on someone
  // happening to open the admin dashboard. SubmitResult carries no leadId, so re-ask
  // the same lookup submitStatementsByToken already relies on for this token door —
  // it deliberately ignores submitted_at, so it still answers now that this
  // single-use submission has just burned the token.
  if (result.ok) {
    const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
    if (leadId) {
      // Awaited so the Worker isn't torn down mid-request, but the result is
      // deliberately ignored: notifyOpsDocumentsReceived never rejects by contract,
      // and the .catch() is belt-and-braces so a violation of that contract can
      // never turn this already-successful upload into a failed response (mirrors
      // the fire-and-forget pattern in lib/analytics/track.ts).
      await notifyOpsDocumentsReceived(leadId, "cis").catch(() => {});
    }
  }

  // Most non-ok results here are client-correctable (expired/used token, bad UTR/NI),
  // so 400. The client reads result.ok/result.error from the body, not the status;
  // genuine server failures are surfaced via console.error in the store.
  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
