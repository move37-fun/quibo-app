/**
 * POST /api/dashboard/bank-statements/submit — a SIGNED-IN customer uploads a batch of
 * bank statements against their own case.
 *
 * THE THIRD OWNERSHIP DOOR (see lib/bank-statements/store.ts's module doc). The other two
 * both leave a returning customer stranded: the session door needs the anonymous
 * calculator session they no longer have, and the token door needs a staff-minted link.
 * Before this route, no /dashboard page mounted the upload form at all, so the self-serve
 * journey broke at its second step — sign up, then nowhere to send anything.
 *
 * THE CHECK LIVES HERE, and it is the whole point of the route. `leadId` arrives in the
 * body, so it is client-controlled and worth nothing on its own; it is re-checked against
 * `findAdoptableCases(profile.email)` — the session's OWN verified email, never anything
 * read from the request — before a single byte is stored. Same rule as
 * POST /api/dashboard/answers and the prepared-return route's authorizedCase mode.
 *
 * A lead id outside that set gets 404, never 403: a 403 would confirm the id names a real
 * case, turning this into an enumeration oracle for lead ids.
 *
 * This is purely "get the file in and stored correctly": no parsing / categorisation.
 *
 * IMPORTANT: never log file contents.
 */

import { NextResponse } from "next/server";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import {
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
} from "@/config/uploads";
import { requireCustomerApiSession } from "@/lib/auth/customer-session";
import { getBankStatementStore } from "@/lib/bank-statements/store";
import { findAdoptableCases } from "@/lib/live-questions/adopt";
import { getAuthorizationStore } from "@/lib/recompute/authorization-store";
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
  // Matches the surface that mounts the form: with the customer dashboard dark there is
  // no page to upload from, so the route must not be the one thing still reachable.
  if (!CUSTOMER_DASHBOARD_ENABLED) {
    return NextResponse.json(
      { ok: false, error: "Not found." },
      { status: 404 },
    );
  }

  // Session AND assurance level. The MFA refusal comes first and is a 403 — the
  // caller IS authenticated, they just have not presented their second factor.
  // The 401 below stays exactly as it was, covering both "signed out" and
  // "signed in with no email", because ownership is derived from that address
  // and this route's error body is its own published contract.
  const gate = await requireCustomerApiSession();
  if (gate.status === "mfa-required") return gate.response;
  const profile = gate.status === "ok" ? gate.profile : null;
  if (!profile?.email) {
    return NextResponse.json(
      { ok: false, error: "Please sign in and try again." },
      { status: 401 },
    );
  }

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
  if (leadId.length === 0) {
    return NextResponse.json(
      { ok: false, error: "We couldn't match this upload to your case." },
      { status: 400 },
    );
  }

  // THE OWNERSHIP CHECK. Never trust the body's lead id — re-derive the set this
  // session may act on and require membership.
  const cases = await findAdoptableCases(profile.email);
  if (!cases.some((c) => c.leadId === leadId)) {
    return NextResponse.json(
      { ok: false, error: "Not found." },
      { status: 404 },
    );
  }
  if (await getAuthorizationStore().latestForLead(leadId)) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Your return has already been authorised, so its documents cannot be changed.",
      },
      { status: 409 },
    );
  }

  const accountLabel = asString(form.get("accountLabel")).trim();
  const periodStart = asString(form.get("periodStart")).trim();
  const periodEnd = asString(form.get("periodEnd")).trim();
  const consent = asString(form.get("consent")) === "true";

  const fileEntries = form
    .getAll("files")
    .filter((f): f is File => f instanceof File);
  const cardFileEntries = form
    .getAll("cardFiles")
    .filter((f): f is File => f instanceof File);

  // Cheap shape check before reading bytes into memory (the store re-validates), so an
  // oversized payload is rejected without being buffered.
  for (const [entries, limit] of [
    [fileEntries, MAX_BANK_STATEMENT_FILES],
    [cardFileEntries, MAX_CARD_STATEMENT_FILES],
  ] as const) {
    if (entries.length === 0) continue;
    const error = validateStatementFiles(
      entries.map((f) => ({ name: f.name, size: f.size, type: f.type })),
      limit,
    );
    if (error) return NextResponse.json({ ok: false, error }, { status: 400 });
  }
  if (fileEntries.length + cardFileEntries.length === 0) {
    return NextResponse.json(
      { ok: false, error: "Please attach at least one statement." },
      { status: 400 },
    );
  }
  const combinedError = validateCombinedTotalSize(
    [...fileEntries, ...cardFileEntries].map((f) => ({
      name: f.name,
      size: f.size,
      type: f.type,
    })),
  );
  if (combinedError)
    return NextResponse.json(
      { ok: false, error: combinedError },
      { status: 400 },
    );

  // Read each file sequentially to bound Worker memory (128MB), releasing as we go.
  // This door is BANK-ONLY today (no credit-card zone on it yet) — sourceType is tagged
  // "bank" explicitly rather than left to the store's default, so it reads the same
  // whether or not that default ever changes.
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

  const result = await getBankStatementStore().submitStatementsForVerifiedCase({
    leadId,
    accountLabel: accountLabel || undefined,
    periodStart: periodStart || undefined,
    periodEnd: periodEnd || undefined,
    consent,
    // Server-stamped, never client-supplied (mirrors the other two doors).
    consentAt: new Date().toISOString(),
    files,
  });

  return NextResponse.json(result, { status: result.ok ? 201 : 400 });
}
