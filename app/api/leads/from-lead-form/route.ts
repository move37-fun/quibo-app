/**
 * POST /api/leads/from-lead-form — accept a Facebook lead-form submission from n8n.
 *
 * n8n Cloud watches the Google Sheet that Meta's lead-ads integration writes to and
 * POSTs each new row here, unattended (no human watches this fire). This route does
 * auth, parsing, the batch-level consent lookup and response mapping ONLY — the
 * sequence that actually captures the lead (account, insert, link mint, audit, send)
 * lives in lib/lead-form/intake.ts (runLeadFormIntake) and is not duplicated here.
 *
 * Gated by its OWN bearer secret, LEAD_FORM_TOKEN — deliberately NOT CIS_OPS_TOKEN
 * (the ops-only mint endpoint's secret): revoking one door must never close the other.
 *
 *   curl -X POST https://<host>/api/leads/from-lead-form \
 *     -H "Authorization: Bearer $LEAD_FORM_TOKEN" \
 *     -H "Content-Type: application/json" \
 *     -d '{"leadgenId":"l:123","name":"Dave","mobile":"+447911123456",
 *          "email":"dave@example.com","batchId":"<uuid>"}'
 */

import { NextResponse } from "next/server";
import { normalizeE164 } from "@/lib/admin/phone";
import { timingSafeEqual } from "@/lib/crypto/timing-safe";
import { readEnv } from "@/lib/env";
import { loadAdTemplates } from "@/lib/lead-form/ad-templates";
import { loadFormConsent } from "@/lib/lead-form/consent-config";
import { loadImportBatch } from "@/lib/lead-form/import-batch";
import { runLeadFormIntake } from "@/lib/lead-form/intake";
import { looksLikeEmail } from "@/lib/leads/email";
import { parsedMonthlyPay } from "@/lib/leads/monthly-pay";
import { isPaidAdOffer } from "@/lib/marketing/ad-offer";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

// Also true for an all-whitespace string (trim() first) — a name that split()s to
// nothing would greet the subbie with a blank first name in a real WhatsApp send.
const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

function isAuthorized(request: Request): boolean {
  const expected = readEnv("LEAD_FORM_TOKEN");
  if (!expected) return false; // unset => locked, not open
  const header = request.headers.get("authorization") ?? "";
  const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
  return presented.length > 0 && timingSafeEqual(presented, expected);
}

/**
 * Parse Meta's `created_time` into a UTC ISO-8601 string, or undefined when it's
 * missing or unparseable — never junk passed through as if it were real.
 *
 * `leads.consent_at` is documented as the FORM-SUBMISSION moment (the imported cohort
 * rows hold real submission times), and an n8n run can fire hours after the actual
 * submission — a processing timestamp written into that column would be
 * indistinguishable from a genuine one. So a caller with nothing usable to offer gets
 * `undefined`, letting the intake sequence fall back to "now" itself, rather than a bad
 * value silently becoming the record.
 */
function parsedConsentAt(v: unknown): string | undefined {
  if (typeof v !== "string" || v.trim().length === 0) return undefined;
  const ms = Date.parse(v.trim());
  if (Number.isNaN(ms)) return undefined;
  return new Date(ms).toISOString();
}

// parsedMonthlyPay moved to lib/leads/monthly-pay.ts (Stage 2, Task 1) so this
// route and app/api/leads/route.ts share one definition of a valid figure — see
// that module's doc comment for the full reasoning (imported above).

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorised." },
      { status: 401 },
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  const offer =
    typeof body.offer === "string" && body.offer.trim()
      ? body.offer.trim()
      : undefined;
  if (offer !== undefined && !isPaidAdOffer(offer)) {
    return NextResponse.json(
      { ok: false, error: "Unknown offer." },
      { status: 400 },
    );
  }

  const formRequest = body.formId !== undefined;
  if (body.adId !== undefined && !formRequest) {
    return NextResponse.json(
      { ok: false, error: "adId requires formId." },
      { status: 400 },
    );
  }
  if (
    body.adId !== undefined &&
    body.adId !== null &&
    typeof body.adId !== "string"
  ) {
    return NextResponse.json(
      { ok: false, error: "adId must be text." },
      { status: 400 },
    );
  }
  if (formRequest && body.batchId !== undefined) {
    return NextResponse.json(
      { ok: false, error: "Provide formId or batchId, not both." },
      { status: 400 },
    );
  }
  for (const field of [
    "leadgenId",
    "name",
    "mobile",
    "email",
    formRequest ? "formId" : "batchId",
  ]) {
    const value = body[field];
    if (!isNonEmpty(value)) {
      // DISTINGUISH ABSENT FROM WRONG-TYPE. Both are rejected, but "is required" sent
      // for a field the sheet plainly contains sends the operator hunting for a missing
      // value that is right there. It happened on the first real staging run: a leading
      // "+" in a Google Sheets cell is parsed as a FORMULA, so the fictional example
      // `+33639980000` becomes
      // the NUMBER 33639980000 — the "+" silently gone — and n8n then posts a JSON
      // number, which fails the string check above.
      //
      // Still a refusal, never a coercion: by the time the value is numeric the leading
      // "+" (or a leading 0) is already lost in the spreadsheet, so accepting it would
      // risk messaging a wrong number rather than reporting a fixable mistake.
      const reason =
        value === undefined || value === null || typeof value === "string"
          ? "is required"
          : `must be text, not a ${typeof value}: check the sheet cell's formatting`;
      return NextResponse.json(
        { ok: false, error: `${field} ${reason}.` },
        { status: 400 },
      );
    }
  }

  // Meta validates upstream, but there is a Sheet and an n8n hop in between, and a
  // malformed address wouldn't be caught anywhere downstream: account pre-creation is
  // deliberately non-fatal on failure, and a later task emails a sign-in link to this
  // address — a bad address here would silently break sign-in, not block capture.
  // Same guard /api/leads uses, extracted so the two don't drift apart.
  if (!looksLikeEmail(String(body.email).trim())) {
    return NextResponse.json(
      { ok: false, error: "email is invalid." },
      { status: 400 },
    );
  }

  // sendWhatsAppTemplate takes an already-normalised E.164 `to`, so a sheet value that
  // doesn't parse must be refused here rather than handed through as junk that would
  // fail silently at the Twilio call, deep inside the intake sequence.
  const mobile = normalizeE164(String(body.mobile).trim());
  if (!mobile) {
    return NextResponse.json(
      { ok: false, error: "mobile is invalid." },
      { status: 400 },
    );
  }

  // Validated BEFORE the batch lookup and so before any insert, which is what makes a
  // refusal here safe for n8n to retry — see parsedMonthlyPay.
  const monthlyPay = parsedMonthlyPay(body.monthlyPay);
  if (!monthlyPay.ok) {
    return NextResponse.json(
      { ok: false, error: monthlyPay.error },
      { status: 400 },
    );
  }

  // Compatibility window: existing workflows may still name a legacy batch.
  // New form-based requests use only trusted configuration, never body permissions.
  const consentProvenance = formRequest
    ? loadFormConsent(String(body.formId).trim())
    : undefined;
  let whatsappNamedInConsent = false;
  if (formRequest) {
    if (!consentProvenance) {
      return NextResponse.json(
        { ok: false, error: "Form consent configuration is unavailable." },
        { status: 503 },
      );
    }
    whatsappNamedInConsent = consentProvenance.whatsappNamedInConsent === true;
  } else {
    const { batch, lookupFailed } = await loadImportBatch(
      String(body.batchId).trim(),
    );
    if (lookupFailed)
      return NextResponse.json(
        { ok: false, error: "batch_lookup_failed" },
        { status: 503 },
      );
    if (!batch)
      return NextResponse.json(
        { ok: false, error: "Unknown batch." },
        { status: 400 },
      );
    whatsappNamedInConsent = batch.whatsappNamedInConsent === true;
  }

  const adSelection = formRequest
    ? loadAdTemplates(
        String(body.formId).trim(),
        isNonEmpty(body.adId) ? body.adId.trim() : undefined,
      )
    : null;
  if (adSelection?.status === "error") {
    return NextResponse.json(
      { ok: false, error: `Ad template ${adSelection.reason}.` },
      { status: 503 },
    );
  }

  // This campaign's payment path is bound to the server-owned ad map. A stale or
  // unknown Sheet ad ID keeps the existing pay-at-end journey and default message.
  const mappedForm =
    formRequest &&
    String(body.formId).trim() === readEnv("LEAD_FORM_AD_FORM_ID")?.trim();
  const selectedOffer = mappedForm
    ? adSelection?.status === "selected"
      ? adSelection.templates.offer
      : undefined
    : isPaidAdOffer(offer)
      ? offer
      : undefined;
  if (
    mappedForm &&
    adSelection?.status === "selected" &&
    offer !== undefined &&
    offer !== selectedOffer
  ) {
    return NextResponse.json(
      { ok: false, error: "Offer does not match ad ID." },
      { status: 400 },
    );
  }

  const result = await runLeadFormIntake({
    // Stored VERBATIM, `l:` tag included — it is the idempotency key, and stripping it
    // would let the same submission insert twice under two different evidence refs
    // (matching what the cohort importer already wrote for the live July rows).
    leadgenId: String(body.leadgenId).trim(),
    name: String(body.name).trim(),
    mobile,
    email: String(body.email).trim(),
    ...(formRequest
      ? { consentProvenance: consentProvenance ?? undefined }
      : { batchId: String(body.batchId).trim() }),
    campaign: isNonEmpty(body.campaign)
      ? String(body.campaign).trim()
      : undefined,
    ref: isNonEmpty(body.ref) ? String(body.ref).trim() : undefined,
    consentAt: parsedConsentAt(body.consentAt),
    whatsappNamedInConsent,
    // Undefined when the form did not ask — the intake sequence then sends the upload
    // link rather than an estimate link to a page with no figure to show.
    declaredMonthlyPay: monthlyPay.value,
    ...(adSelection?.status === "selected"
      ? { adTemplates: adSelection.templates }
      : {}),
    offer: selectedOffer,
    marketingOffer:
      adSelection?.status === "selected"
        ? adSelection.templates.marketingOffer
        : undefined,
  });

  if (result.status === "refused") {
    if (result.retryable) {
      // Set by runLeadFormIntake ONLY for the pre-insert save failure — no row exists
      // yet, so a normal 5xx (n8n retries the same POST) is safe and correct.
      return NextResponse.json(
        { ok: false, error: result.reason },
        { status: 500 },
      );
    }
    // retryable: false — a lead row ALREADY EXISTS (the insert succeeded; only the
    // mint, the audit row, or a duplicate re-read failed). A 5xx here would make n8n
    // retry, re-POST the same leadgenId, hit the duplicate branch, get back
    // `{status:"duplicate"}` → 200, and record the run as SUCCEEDED — while nobody was
    // ever messaged and nothing in the sheet says so. That silent-success path is
    // exactly what this 200 exists to prevent: it is NOT pretending the request
    // worked, it is telling n8n "do not retry this, it cannot self-heal." The body
    // still carries `ok: false` and the reason so the sheet can be marked "needs
    // manual send." DO NOT "fix" this to a 5xx — that silently reintroduces the bug.
    return NextResponse.json(
      { ok: false, error: result.reason },
      { status: 200 },
    );
  }
  // 200 for duplicate as well as created: a retry is a normal outcome, not an error,
  // and n8n must not treat it as a failure and retry again.
  return NextResponse.json({ ok: true, ...result }, { status: 200 });
}
