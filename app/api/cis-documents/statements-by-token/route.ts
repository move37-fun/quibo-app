/**
 * POST /api/cis-documents/statements-by-token — a FILES-ONLY CIS batch, proved by the
 * upload token instead of a calculator session.
 *
 * ⚠️ A DELIBERATE REVERSAL, RECORDED AS ONE. The sibling route
 * (app/api/cis-documents/statements/route.ts) used to say:
 *
 *   > There is no by-token variant on purpose: the tokenised page already has its own
 *   > CIS door, so a second one would add a door without adding a journey.
 *
 * That was true while `/upload/[token]` led with the identity-bearing `CisUploadForm`.
 * It no longer does — identity moved to prepare-return, after payment, where the
 * dashboard path already asks it (Gabriel, 10 Sep 2026: "Save the UTR and National
 * Insurance form for last to help convert users"). So the tokenised page needs a way to
 * take CIS files WITHOUT asking who you are, and this is it. The old rationale expired;
 * it was not overlooked.
 *
 * WHAT IT SHARES with the session variant, and must keep sharing:
 *   * collects NO UTR, NI, name, date of birth, address, postcode or phone;
 *   * does NOT claim the upload token, so the subbie's own link keeps working;
 *   * stamps `statements_received_at`, never `submitted_at`.
 *
 * ⛔ THE BODY CARRIES NO LEAD ID, and must never be given one. The token is the
 * ownership proof and resolves server-side — the same rule
 * /api/bank-statements/submit-by-token states, and the only thing standing between this
 * route and case enumeration.
 *
 * IMPORTANT: never log file contents, storage paths, or the token.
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

  const token = asString(form.get("token")).trim();
  if (token.length === 0) {
    return NextResponse.json(
      { ok: false, error: "This link has expired. Ask Quibo for a fresh one." },
      { status: 400 },
    );
  }

  const consent = asString(form.get("consent")) === "true";
  // Checked BEFORE any file bytes are read, exactly as the session variant does: the
  // store rejects an unticked box too, but only after the whole payload has been
  // buffered, and tens of megabytes buffered for nothing is a real cost in a 128MB
  // Worker. Message kept identical to the store's so the two rejection points look the
  // same to the customer.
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

  // Cheap shape check before reading bytes into memory (the store re-validates).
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

  // Only these four fields are built into the store input. A client that posts `leadId`,
  // `utr` or `ni` is IGNORED rather than stored — data minimisation means the server
  // declines to accept the field, not merely stops asking for it.
  const result = await getCisDocumentStore().recordStatementsByToken({
    token,
    consent,
    // Server-stamped, never client-supplied (mirrors /api/leads and the session variant).
    consentAt: new Date().toISOString(),
    files,
  });

  // Ops alert only on success and only once the files are stored — a "documents
  // received" text for a failed upload sends someone looking for nothing. The lead id
  // comes back from the store, which resolved it from the token: this route never
  // accepts one and never learns it any other way.
  //
  // The .catch() is belt-and-braces so a violation of notifyOpsDocumentsReceived's
  // never-rejects contract cannot turn an already-successful upload into a failure —
  // the same guard both sibling CIS routes carry.
  if (result.ok && result.leadId) {
    await notifyOpsDocumentsReceived(result.leadId, "cis").catch(() => {});
  }

  // Most non-ok results are client-correctable (bad files, dead link), so 400 — the same
  // contract the shared client component reads from every other upload door.
  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
