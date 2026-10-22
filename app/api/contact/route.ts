/**
 * POST /api/contact — capture a Contact Us enquiry.
 *
 * Runs on the Cloudflare Worker (server). Validates the payload and writes via
 * the active ContactStore (Supabase when configured, in-memory otherwise). The
 * browser never holds a database key — see lib/supabase/server.ts. Pure capture:
 * no email notification is sent yet. Mirrors app/api/leads/route.ts.
 */

import { NextResponse } from "next/server";
import { tradeLabel } from "@/config/capture-trades";
import { MAX_CONTACT_DOCUMENT_FILES } from "@/config/contact";
import { contactDetailsFor } from "@/lib/contact/case-details";
import { saveContactDocuments } from "@/lib/contact/documents";
import { sanitizeEntryPoint, sanitizeSourcePage } from "@/lib/contact/source";
import { type ContactEnquiry, getContactStore } from "@/lib/contact/store";
import {
  captureTradeName,
  optionalTradeSchema,
} from "@/lib/leads/capture-trade";
import { resolveCaseRequest } from "@/lib/upload/resolve-case-request";
import { validateStatementFiles } from "@/lib/uploads/files";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

const looksLikeEmail = (v: string): boolean =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  let files: File[] | null = null;
  try {
    if (request.headers.get("content-type")?.includes("multipart/form-data")) {
      const form = await request.formData();
      body = Object.fromEntries(form.entries());
      body.consent = form.get("consent") === "true";
      if (form.has("ownership"))
        body.ownership = JSON.parse(String(form.get("ownership")));
      const entries = form.getAll("files");
      if (entries.some((file) => !(file instanceof File)))
        throw new Error("Invalid files");
      files = entries as File[];
    } else {
      body = (await request.json()) as Record<string, unknown>;
    }
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new Error("Invalid request");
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

  // New forms share the calculator's selection/Other contract. Older clients
  // may still send a single trade id; keep accepting those without changing history.
  let trade = isNonEmpty(body.trade)
    ? tradeLabel(body.trade.trim())
    : undefined;
  if (body.tradeSelection !== undefined) {
    const parsed = optionalTradeSchema.safeParse(body);
    if (!parsed.success)
      return NextResponse.json(
        {
          ok: false,
          error: parsed.error.issues[0]?.message ?? "Please check your trade.",
        },
        { status: 400 },
      );
    trade = parsed.data.tradeSelection
      ? captureTradeName(parsed.data)
      : undefined;
  }

  const enquiry: ContactEnquiry = {
    name: body.name.trim(),
    email: body.email.trim(),
    // phone and trade are optional.
    phone: isNonEmpty(body.phone) ? body.phone.trim() : undefined,
    trade,
    message: body.message.trim(),
    // Attribution is descriptive, never an ownership proof. Sanitize again at the boundary.
    sourcePage: sanitizeSourcePage(body.sourcePage),
    entryPoint: sanitizeEntryPoint(body.entryPoint),
    consent: true,
    // Recorded server-side at request time — the moment we accept the consenting
    // submission (trustworthy, not dependent on the client clock).
    consentAt: new Date().toISOString(),
  };

  if (files !== null) {
    try {
      // A form-supplied lead id or email never establishes ownership. Resolve
      // any supplied token/session proof, including MFA, before linking a case.
      // General enquiries remain unlinked and do not require payment.
      const resolved =
        body.ownership !== undefined
          ? await resolveCaseRequest(body).catch(() => null)
          : undefined;
      const details =
        resolved && !(resolved instanceof Response)
          ? await contactDetailsFor(resolved.leadId).catch(() => null)
          : null;
      // A stale link still lets the customer send a general enquiry. Only a
      // verified case and a successful server read may attach a lead id.
      const owner =
        details && resolved && !(resolved instanceof Response)
          ? resolved
          : null;
      if (details) {
        enquiry.name = details.name;
        enquiry.email = details.email;
        enquiry.phone = details.phone ?? undefined;
        enquiry.trade = details.trade ?? undefined;
      }
      const error = files.length
        ? validateStatementFiles(files, MAX_CONTACT_DOCUMENT_FILES)
        : null;
      if (error)
        return NextResponse.json({ ok: false, error }, { status: 400 });
      // A case link can expire while the form is open. Its text-only message is
      // then an ordinary enquiry and should use the same store as /contact.
      if (!owner && files.length === 0) {
        const result = await getContactStore().save(enquiry);
        return NextResponse.json(result, { status: result.ok ? 201 : 500 });
      }
      const result = await saveContactDocuments(enquiry, files, owner?.leadId);
      return NextResponse.json(result, { status: result.ok ? 201 : 503 });
    } catch {
      return NextResponse.json(
        {
          ok: false,
          error:
            "We couldn't send your message and documents. Please try again.",
        },
        { status: 503 },
      );
    }
  }

  const result = await getContactStore().save(enquiry);
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
}
