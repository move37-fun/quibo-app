/**
 * POST /api/leads — capture a lead.
 *
 * Runs on the Cloudflare Worker (server). Validates the payload and writes via
 * the active LeadStore (Supabase when configured, in-memory otherwise). The
 * browser never holds a database key — see lib/supabase/server.ts.
 */

import { NextResponse } from "next/server";
import { getLeadStore, type Lead } from "@/lib/leads/store";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

const looksLikeEmail = (v: string): boolean => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false, error: "Invalid request." }, { status: 400 });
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
    name: body.name.trim(),
    mobile: body.mobile.trim(),
    email: body.email.trim(),
    consent: true,
    // Recorded server-side at request time — the moment we accept the consenting
    // submission (trustworthy, not dependent on the client clock).
    consentAt: new Date().toISOString(),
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
  };

  const result = await getLeadStore().save(lead);
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
}
