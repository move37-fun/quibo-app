/**
 * POST /api/contact — capture a Contact Us enquiry.
 *
 * Runs on the Cloudflare Worker (server). Validates the payload and writes via
 * the active ContactStore (Supabase when configured, in-memory otherwise). The
 * browser never holds a database key — see lib/supabase/server.ts. Pure capture:
 * no email notification is sent yet. Mirrors app/api/leads/route.ts.
 */

import { NextResponse } from "next/server";
import { sanitizeEntryPoint, sanitizeSourcePage } from "@/lib/contact/source";
import { type ContactEnquiry, getContactStore } from "@/lib/contact/store";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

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
    !isNonEmpty(body.name) ||
    !isNonEmpty(body.email) ||
    !isNonEmpty(body.message)
  ) {
    return NextResponse.json(
      { ok: false, error: "Please fill in your name, email and message." },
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

  const enquiry: ContactEnquiry = {
    name: body.name.trim(),
    email: body.email.trim(),
    // phone and trade are optional.
    phone: isNonEmpty(body.phone) ? body.phone.trim() : undefined,
    trade: isNonEmpty(body.trade) ? body.trade.trim() : undefined,
    message: body.message.trim(),
    // Attribution is descriptive, never an ownership proof. Sanitize again at the boundary.
    sourcePage: sanitizeSourcePage(body.sourcePage),
    entryPoint: sanitizeEntryPoint(body.entryPoint),
    consent: true,
    // Recorded server-side at request time — the moment we accept the consenting
    // submission (trustworthy, not dependent on the client clock).
    consentAt: new Date().toISOString(),
  };

  const result = await getContactStore().save(enquiry);
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
}
