import { getCisDocumentStore } from "@/lib/cis-documents/store";
import { paidCaseEditResponse } from "@/lib/upload/paid-case";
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
import {
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
} from "@/config/uploads";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import {
  type UploadFile,
  validateCombinedTotalSize,
  validateStatementFiles,
} from "@/lib/uploads/files";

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
  const accountId = asString(form.get("accountId")).trim();
  const newAccountId = asString(form.get("newAccountId")).trim();
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (
    (accountId && newAccountId) ||
    (accountId && !uuid.test(accountId)) ||
    (newAccountId && !uuid.test(newAccountId))
  ) {
    return NextResponse.json(
      { ok: false, error: "Please choose a valid account." },
      { status: 400 },
    );
  }
  const consent = asString(form.get("consent")) === "true";

  // The zone a file was dropped in on the client is its field name: "files" is the
  // bank-statement zone, "cardFiles" is the credit-card zone.
  //
  // ⚠️ THIS DOOR TOOK BANK FILES ONLY UNTIL 10 Sep 2026, and the card zone rendered
  // for the calculator's SESSION door alone. The journey now redirects every captured
  // subbie here after capture, which retires the session door for the web path — so
  // without this, credit-card statements would have NO door anywhere in the product.
  // Mirrors /api/bank-statements/submit key for key; do not let the two drift.
  const fileEntries = form
    .getAll("files")
    .filter((f): f is File => f instanceof File);
  const cardFileEntries = form
    .getAll("cardFiles")
    .filter((f): f is File => f instanceof File);

  // Cheap shape check per sourceType before reading bytes into memory (the store
  // re-validates again, keyed the same way). Only run against a non-empty group — an
  // empty array would trip validateStatementFiles' own "at least one" rule, which is
  // wrong here: Rich's "also/instead" means one sourceType can legitimately be empty as
  // long as the other holds something, and that combined check happens below.
  if (fileEntries.length > 0) {
    const fileError = validateStatementFiles(
      fileEntries.map((f) => ({ name: f.name, size: f.size, type: f.type })),
      MAX_BANK_STATEMENT_FILES,
    );
    if (fileError) {
      return NextResponse.json(
        { ok: false, error: fileError },
        { status: 400 },
      );
    }
  }
  if (cardFileEntries.length > 0) {
    const cardFileError = validateStatementFiles(
      cardFileEntries.map((f) => ({
        name: f.name,
        size: f.size,
        type: f.type,
      })),
      MAX_CARD_STATEMENT_FILES,
    );
    if (cardFileError) {
      return NextResponse.json(
        { ok: false, error: cardFileError },
        { status: 400 },
      );
    }
  }
  if (fileEntries.length === 0 && cardFileEntries.length === 0) {
    return NextResponse.json(
      { ok: false, error: "Please attach at least one statement." },
      { status: 400 },
    );
  }
  // The two per-family checks above each sum only their OWN field against
  // MAX_STATEMENT_TOTAL_MB, so up to 90MB of bank files plus up to 90MB of card files
  // would each pass while their COMBINED bytes — what the Workers body-size cap
  // actually bounds — blow past it. Check the union of both fields, once, before
  // reading any bytes.
  const combinedError = validateCombinedTotalSize(
    [...fileEntries, ...cardFileEntries].map((f) => ({
      name: f.name,
      size: f.size,
      type: f.type,
    })),
  );
  if (combinedError) {
    return NextResponse.json(
      { ok: false, error: combinedError },
      { status: 400 },
    );
  }

  // Read each file sequentially to bound Worker memory (128MB), releasing as we go.
  // Each entry is tagged with the sourceType its FIELD carried — built key by key, so an
  // unexpected field a client might post can never smuggle a file in under the wrong
  // sourceType.
  // Resolve the token before accepting any new evidence for a completed purchase.
  const leadId = await getCisDocumentStore().findLeadForUnexpiredToken(token);
  if (!leadId)
    return NextResponse.json(
      { ok: false, error: "This link has expired. Ask Quibo for a fresh one." },
      { status: 400 },
    );
  const paidRefusal = await paidCaseEditResponse(leadId);
  if (paidRefusal) return paidRefusal;

  const files: UploadFile[] = [];
  for (const file of fileEntries) {
    files.push({
      name: file.name,
      type: file.type,
      size: file.size,
      bytes: new Uint8Array(await file.arrayBuffer()),
      sourceType: "bank",
    });
  }
  for (const file of cardFileEntries) {
    files.push({
      name: file.name,
      type: file.type,
      size: file.size,
      bytes: new Uint8Array(await file.arrayBuffer()),
      sourceType: "credit_card",
    });
  }

  const result = await getBankStatementStore().submitStatementsByToken({
    token,
    accountLabel: accountLabel || undefined,
    ...(accountId ? { accountId } : {}),
    ...(newAccountId ? { newAccountId } : {}),
    consent,
    // Server-stamped, never client-supplied (mirrors the session route and /api/leads).
    consentAt: new Date().toISOString(),
    files,
  });

  // The ops alert and the pipeline kickoff both used to fire from here. They now
  // fire from inside the store's own writeBatch, which is the one point ALL THREE
  // upload doors converge on — this route calling them too would double-send the
  // alert and double-dispatch the pipeline for this door specifically.

  // Most non-ok results are client-correctable (bad files, dead link), so 400 — same
  // contract as the session route, which the shared client component reads.
  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
