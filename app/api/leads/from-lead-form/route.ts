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
import { loadImportBatch } from "@/lib/lead-form/import-batch";
import { runLeadFormIntake } from "@/lib/lead-form/intake";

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
    if (!isNonEmpty(body[field])) {
      return NextResponse.json(
        { ok: false, error: `${field} is required.` },
        { status: 400 },
      );
    }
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

  // Whether WhatsApp may be used is decided by what the FACEBOOK FORM said, which is
  // snapshotted on the batch row — never by the request body, and never hardcoded.
  // Same rule as consentMethod on /api/leads: a caller must not be able to assert a
  // permission it did not obtain.
  const batch = await loadImportBatch(String(body.batchId).trim());
  if (!batch) {
    return NextResponse.json(
      { ok: false, error: "Unknown batch." },
      { status: 400 },
    );
  }
  const whatsappNamedInConsent = /whatsapp/i.test(batch.consentStatement ?? "");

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
  });

  if (result.status === "refused") {
    // TERMINAL, not self-healing, and must be LOUD. By this point the lead is already
    // inserted — only the link mint, the audit row, or the send failed — so an n8n
    // retry re-POSTs the same leadgenId and gets back `duplicate`, which never sends.
    // A generic error here would let the sheet row look "handled" while nobody was
    // ever messaged; a human has to act on this reason, not the automation.
    const status = result.reason === "audit_unavailable" ? 503 : 500;
    return NextResponse.json({ ok: false, error: result.reason }, { status });
  }
  // 200 for duplicate as well as created: a retry is a normal outcome, not an error,
  // and n8n must not treat it as a failure and retry again.
  return NextResponse.json({ ok: true, ...result }, { status: 200 });
}
