/**
 * POST /api/cis-documents/statements — accept a FILES-ONLY CIS statement batch.
 *
 * The in-calculator step after lead capture (Rich's page 4): the subbie's CIS payment
 * and deduction statements for 6 Apr 2025 - 5 Apr 2026. Receives multipart form-data
 * (leadId + sessionId + consent + files) and re-validates server-side, never trusting
 * the client guard.
 *
 * DELIBERATELY NOT the same thing as POST /api/cis-documents/submit, which is the
 * identity-bearing submission behind the tokenised link. This route:
 *   * collects NO UTR, NI, name, date of birth, address, postcode or phone;
 *   * does NOT claim the upload token, so the emailed link keeps working;
 *   * stamps `statements_received_at`, never `submitted_at`.
 * ⚠️ THERE IS NOW A BY-TOKEN VARIANT — app/api/cis-documents/statements-by-token — and
 * this comment used to say there was none "on purpose: the tokenised page already has
 * its own CIS door, so a second one would add a door without adding a journey". That
 * was true while `/upload/[token]` led with the identity-bearing form. It no longer
 * does: identity moved to prepare-return, after payment (Gabriel, 10 Sep 2026), so the
 * tokenised page needs a way to take CIS files WITHOUT asking who you are. The
 * rationale expired; it was not overlooked.
 *
 * IMPORTANT: never log file contents, storage paths, or the upload token.
 */

import { NextResponse } from "next/server";
import { MAX_STATEMENT_FILES } from "@/config/uploads";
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

  const consent = asString(form.get("consent")) === "true";
  // Checked here, BEFORE reading any file bytes into memory, alongside the cheap
  // file-shape pre-check below — the store rejects an unticked box too, but only
  // after the full payload has already been buffered. Without this, a consent=false
  // post carrying tens of megabytes of files would buffer all of it for nothing in a
  // 128MB Worker. Message kept identical to the store's so the customer sees no
  // difference between the two rejection points.
  if (!consent) {
    return NextResponse.json(
      {
        ok: false,
        error: "Please tick the box so we can store and check your statements.",
      },
      { status: 400 },
    );
  }

  const fileEntries = form
    .getAll("files")
    .filter((f): f is File => f instanceof File);

  // Cheap shape check before reading bytes into memory (the store re-validates; this
  // avoids buffering an oversized payload needlessly).
  const fileError = validateStatementFiles(
    fileEntries.map((f) => ({ name: f.name, size: f.size, type: f.type })),
    MAX_STATEMENT_FILES,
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

  // Only these five fields are built into the store input. A client that posts `utr`
  // or `ni` is ignored rather than stored — data minimisation means the server must
  // decline to accept the field, not merely stop asking for it.
  const result = await getCisDocumentStore().recordStatements({
    leadId,
    sessionId,
    consent,
    // Server-stamped, never client-supplied (mirrors /api/leads and /api/contact).
    consentAt: new Date().toISOString(),
    files,
  });

  // Ops alert only on success, and only after the files are actually stored — a
  // "documents received" text for a failed upload sends someone looking for nothing.
  // The .catch() is belt-and-braces so a violation of notifyOpsDocumentsReceived's
  // never-rejects contract can never turn this already-successful upload into a
  // failed response — mirrors the identical guard on the identity-bearing submit
  // route (app/api/cis-documents/submit/route.ts).
  if (result.ok)
    await notifyOpsDocumentsReceived(leadId, "cis").catch(() => {});

  // Most non-ok results are client-correctable (bad files, session mismatch), so 400.
  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
