/**
 * POST /api/bank-statements/submit — accept one batch of bank AND/OR credit-card
 * statements for a lead.
 *
 * In-session, self-serve upload used right after the calculator → lead-capture step
 * (page 5). Receives multipart form-data (leadId + sessionId + account/period + consent
 * + files + cardFiles), re-validates everything server-side (never trusting the client
 * guard), then hands off to the store, which binds the batch to the lead, uploads files
 * to the private `bank-statements` bucket, and records the batch. consent_at is
 * server-stamped here; uploaded_at is server-stamped by the DB — neither is ever read
 * from the client.
 *
 * TWO file fields, not one tagged array: `files` is the bank-statement zone, `cardFiles`
 * is the credit-card zone — the zone a file was dropped in on the client IS its sourceType
 * (StatementSourceType), so the field it arrives on tells the route everything a per-file tag
 * would have, at the cost of one extra `getAll` instead of N per-file reads. Rich,
 * 2026-09-04: a card statement is accepted with NO bank statement at all
 * ("also/instead") — the store's validatePayload requires only that the batch as a whole
 * isn't empty, not that either field is.
 *
 * TWO of the three submit doors thread the sourceType marker for both zones — this one and
 * /api/bank-statements/submit-by-token, which gained `cardFiles` on 10 Sep 2026 and now
 * mirrors this route key for key; do not let the two drift. See the module doc on
 * lib/bank-statements/store.ts. Only the DASHBOARD door remains bank-only, tagging
 * everything "bank" explicitly.
 *
 * This is purely "get the file in and stored correctly": no parsing / categorisation.
 *
 * IMPORTANT: never log file contents.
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

  // The zone a file was dropped in on the client is its field name: "files" is the
  // bank-statement zone, "cardFiles" is the credit-card zone.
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
  // Each entry is tagged with the sourceType its FIELD carried — built key by key, exactly
  // like every other field on this route, so an unexpected field a client might post
  // can never smuggle a file in under the wrong sourceType.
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
