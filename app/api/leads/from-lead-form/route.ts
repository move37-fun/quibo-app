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
import { readEnv } from "@/lib/env";
import { parseMoney } from "@/lib/format";
import { loadImportBatch } from "@/lib/lead-form/import-batch";
import { runLeadFormIntake } from "@/lib/lead-form/intake";
import { looksLikeEmail } from "@/lib/leads/email";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

// Also true for an all-whitespace string (trim() first) — a name that split()s to
// nothing would greet the subbie with a blank first name in a real WhatsApp send.
const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

/**
 * Length-safe constant-time string compare (avoids timing oracles on the secret).
 * Copied verbatim from app/api/cis-documents/link/route.ts.
 */
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function isAuthorised(request: Request): boolean {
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

/**
 * Parse the declared monthly pay, which the form may not ask at all.
 *
 * `undefined` for an absent or blank value — the earnings question is newer than this
 * route, so every submission from the older form legitimately has none, and the
 * estimate page asks the question itself in that case.
 *
 * A PRESENT BUT UNUSABLE VALUE IS REFUSED, never dropped. Dropping it would capture
 * the lead, send them a WhatsApp message, and silently say nothing about money — the
 * entire premise of the campaign — with nothing anywhere reporting it. Refusing is
 * safe to retry because this runs before any insert, so the operator can fix the sheet
 * cell and n8n's re-POST is a normal first attempt.
 *
 * ⚠️ A JSON NUMBER IS ACCEPTED HERE, WHICH IS THE OPPOSITE OF THE `mobile` RULE ABOVE,
 * and the asymmetry is deliberate rather than an oversight. A numeric phone cell has
 * already LOST information in the spreadsheet — Google Sheets parses a leading "+" as
 * a formula, so `+447911...` arrives as a bare number and the "+" cannot be recovered
 * — which is why that field refuses a number outright. A money cell formatted as a
 * number has lost nothing: 3000 and "3,000" are the same figure. Refusing numbers here
 * would reject the sheet's most natural formatting for the one field it is most likely
 * to apply it to.
 *
 * Non-positive is refused rather than stored: it cannot produce an estimate, and a
 * stored 0 would be indistinguishable from a real declaration of nothing. No upper
 * bound, because a large figure is a HANDLED outcome and not an error — from £6,250 a
 * month the gross-up crosses the £90k VAT threshold and the estimate page shows that
 * gate, which offers a human.
 */
function parsedMonthlyPay(
  v: unknown,
): { ok: true; value?: number } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true };
  if (typeof v === "string" && v.trim().length === 0) return { ok: true };

  // parseMoney is the single source of truth for what a valid figure is, and it is
  // what the calculator's own monthly field is read through — so a sheet value and a
  // typed value can never be judged by two different rules.
  const parsed =
    typeof v === "number" ? v : typeof v === "string" ? parseMoney(v) : null;

  if (parsed === null || !Number.isFinite(parsed)) {
    return {
      ok: false,
      error:
        "monthlyPay must be a money figure — check the sheet cell's formatting.",
    };
  }
  if (parsed <= 0) {
    return { ok: false, error: "monthlyPay must be more than zero." };
  }
  return { ok: true, value: parsed };
}

export async function POST(request: Request) {
  if (!isAuthorised(request)) {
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

  for (const field of ["leadgenId", "name", "mobile", "email", "batchId"]) {
    const value = body[field];
    if (!isNonEmpty(value)) {
      // DISTINGUISH ABSENT FROM WRONG-TYPE. Both are rejected, but "is required" sent
      // for a field the sheet plainly contains sends the operator hunting for a missing
      // value that is right there. It happened on the first real staging run: a leading
      // "+" in a Google Sheets cell is parsed as a FORMULA, so `+33695409569` becomes
      // the NUMBER 33695409569 — the "+" silently gone — and n8n then posts a JSON
      // number, which fails the string check above.
      //
      // Still a refusal, never a coercion: by the time the value is numeric the leading
      // "+" (or a leading 0) is already lost in the spreadsheet, so accepting it would
      // risk messaging a wrong number rather than reporting a fixable mistake.
      const reason =
        value === undefined || value === null || typeof value === "string"
          ? "is required"
          : `must be text, not a ${typeof value} — check the sheet cell's formatting`;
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

  // Whether WhatsApp may be used is decided by what the FACEBOOK FORM said, which is
  // snapshotted on the batch row — never by the request body, and never hardcoded.
  // Same rule as consentMethod on /api/leads: a caller must not be able to assert a
  // permission it did not obtain.
  const { batch, lookupFailed } = await loadImportBatch(
    String(body.batchId).trim(),
  );
  if (lookupFailed) {
    // "We don't know", not "no such batch" — a transient Supabase blip, reported as
    // retryable. This runs BEFORE any insert, so retrying carries no double-send risk
    // (unlike the refused/retryable split below, which is about a row that may already
    // exist).
    return NextResponse.json(
      { ok: false, error: "batch_lookup_failed" },
      { status: 503 },
    );
  }
  if (!batch) {
    // A genuinely unknown id — permanent, the sheet's batchId is wrong. Retrying
    // changes nothing.
    return NextResponse.json(
      { ok: false, error: "Unknown batch." },
      { status: 400 },
    );
  }
  // READ, never derived. Two generations of regex tried to infer this from the
  // snapshotted wording and both shipped defects in the unrecoverable direction — a
  // substring test read "we will NOT contact you on WhatsApp" as permission, and the
  // matcher that replaced it read "you can message US on WhatsApp" (an inbound channel)
  // as permission while refusing Quibo's own live web consent wording. This is the send
  // decision, so it is a human's declaration, made once per campaign when the batch was
  // minted alongside the wording that evidences it.
  //
  // `=== true` rather than a truthy check, because the column is THREE-STATE and NULL
  // is the common case: a batch minted before the column existed, or a CSV import,
  // which is never asked. NULL means NEVER DECLARED, and never asked means DO NOT SEND
  // — the lead and its upload link are still created, only the WhatsApp message is
  // withheld, and a human can send by hand once they have read the form.
  const whatsappNamedInConsent = batch.whatsappNamedInConsent === true;

  const result = await runLeadFormIntake({
    // Stored VERBATIM, `l:` tag included — it is the idempotency key, and stripping it
    // would let the same submission insert twice under two different evidence refs
    // (matching what the cohort importer already wrote for the live July rows).
    leadgenId: String(body.leadgenId).trim(),
    name: String(body.name).trim(),
    mobile,
    email: String(body.email).trim(),
    batchId: String(body.batchId).trim(),
    campaign: isNonEmpty(body.campaign)
      ? String(body.campaign).trim()
      : undefined,
    ref: isNonEmpty(body.ref) ? String(body.ref).trim() : undefined,
    consentAt: parsedConsentAt(body.consentAt),
    whatsappNamedInConsent,
    // Undefined when the form did not ask — the intake sequence then sends the upload
    // link rather than an estimate link to a page with no figure to show.
    declaredMonthlyPay: monthlyPay.value,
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
