/**
 * POST /api/leads — capture a lead.
 *
 * Runs on the Cloudflare Worker (server). Validates the payload and writes via
 * the active LeadStore (Supabase when configured, in-memory otherwise). The
 * browser never holds a database key — see lib/supabase/server.ts.
 */

import { NextResponse } from "next/server";
import { WEB_CONSENT_STATEMENT } from "@/config/consent-statements";
import { isTaxRegion } from "@/config/tax-rates";
import { getLeadStore, type Lead } from "@/lib/leads/store";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

// Optional money figure sent by the client as a parsed number (or omitted).
// Accepts a finite, non-negative number; anything else (string, NaN, negative,
// missing) becomes undefined. Used for the capture-only capital-item fields.
const asOptionalNumber = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;

const looksLikeEmail = (v: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid request." },
      { status: 400 },
    );
  }

  // Validate required fields.
  if (
    !isNonEmpty(body.product) ||
    !isNonEmpty(body.source) ||
    !isNonEmpty(body.name) ||
    !isNonEmpty(body.mobile) ||
    !isNonEmpty(body.email)
  ) {
    return NextResponse.json(
      { ok: false, error: "Please fill in your name, mobile and email." },
      { status: 400 },
    );
  }
  if (!looksLikeEmail(body.email)) {
    return NextResponse.json(
      { ok: false, error: "That email doesn't look right." },
      { status: 400 },
    );
  }
  if (body.consent !== true) {
    return NextResponse.json(
      { ok: false, error: "Please tick the box so we can get back to you." },
      { status: 400 },
    );
  }

  const lead: Lead = {
    product: body.product.trim(),
    source: body.source.trim(),
    // `campaign` is deliberately NOT read from the body and NOT validated: this endpoint
    // is the web capture path, which has no campaign. Only the cohort importer sets it.
    // Threading it through from a request would let a caller fabricate attribution —
    // the same reason consentMethod below is hardcoded.
    name: body.name.trim(),
    mobile: body.mobile.trim(),
    email: body.email.trim(),
    consent: true,
    // Recorded server-side at request time — the moment we accept the consenting
    // submission (trustworthy, not dependent on the client clock).
    consentAt: new Date().toISOString(),
    // Provenance, both server-determined. `consentMethod` is HARDCODED and the request
    // body is never consulted for it: this endpoint is by definition the web capture
    // path, and letting a caller name its own consent method would let it assert that
    // consent came from a lead-ads form it never saw. Imported cohorts get
    // 'meta_lead_form' from scripts/import-lead-cohort.mjs, which is the only other
    // writer. The statement version comes from config for the same reason — the client
    // renders that wording, but it doesn't get to say which version it rendered.
    consentMethod: "web_form",
    consentStatementVersion: WEB_CONSENT_STATEMENT.version,
    ref: isNonEmpty(body.ref) ? body.ref.trim() : undefined,
    // Best-effort: links this lead to its anonymous calc_done events. Optional.
    sessionId: isNonEmpty(body.sessionId) ? body.sessionId.trim() : undefined,
    // Free-text trade from the Other calculator only; follow-up metadata, optional.
    selfDescribedTrade: isNonEmpty(body.selfDescribedTrade)
      ? body.selfDescribedTrade.trim()
      : undefined,
    // Tax year the subbie is claiming for; capture-only metadata, never affects the
    // estimate (always computed on 2025/26 rates). Optional.
    taxYear: isNonEmpty(body.taxYear) ? body.taxYear.trim() : undefined,
    // Which income tax regime the estimate used. Validated against the offered
    // regions rather than trimmed-and-trusted like taxYear: an unrecognised value
    // here would be a claim about which band table produced the figure, so anything
    // off the list becomes undefined (→ null on save, i.e. "never asked").
    taxRegion: isTaxRegion(body.taxRegion) ? body.taxRegion : undefined,
    // Capture-only capital items — stored for the accountant, never used in the
    // estimate. Optional; absent/invalid values become undefined (→ null on save).
    assetPurchases: asOptionalNumber(body.assetPurchases),
    assetDisposals: asOptionalNumber(body.assetDisposals),
  };

  const result = await getLeadStore().save(lead);
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
}
