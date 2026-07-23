/**
 * POST /api/return-declaration — record the pre-submit declaration.
 *
 * Runs on the Cloudflare Worker (server). Validates that EVERY required statement was
 * confirmed and writes via the active DeclarationStore (Supabase when configured,
 * in-memory otherwise). The client disable is a courtesy; this route is the
 * authoritative gate — it rejects unless all statements are true. Mirrors
 * app/api/leads/route.ts.
 */

import { NextResponse } from "next/server";
import {
  DECLARATION_STATEMENT_IDS,
  DECLARATION_VERSION,
} from "@/config/declaration";
import {
  type Declaration,
  type DeclarationConfirmations,
  getDeclarationStore,
} from "@/lib/declarations/store";

// Never prerender / cache — this mutates.
export const dynamic = "force-dynamic";

const isNonEmpty = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0;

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

  const raw = body.confirmations;
  if (typeof raw !== "object" || raw === null) {
    return NextResponse.json(
      { ok: false, error: "Please confirm each statement to continue." },
      { status: 400 },
    );
  }

  // Build the confirmations map strictly from the known statement ids, requiring each
  // one to be exactly `true`. Any missing/false/extra value fails the gate — Aaron
  // ruled out partial or conditional confirmation.
  const source = raw as Record<string, unknown>;
  const confirmations = {} as DeclarationConfirmations;
  for (const id of DECLARATION_STATEMENT_IDS) {
    if (source[id] !== true) {
      return NextResponse.json(
        {
          ok: false,
          error: "Please tick every box to confirm before submitting.",
        },
        { status: 400 },
      );
    }
    confirmations[id] = true;
  }

  const declaration: Declaration = {
    confirmations,
    declarationVersion: DECLARATION_VERSION,
    // Recorded server-side at request time — the moment we accept the fully-confirmed
    // declaration (trustworthy, not dependent on the client clock).
    declaredAt: new Date().toISOString(),
    leadId: isNonEmpty(body.leadId) ? body.leadId.trim() : undefined,
    product: isNonEmpty(body.product) ? body.product.trim() : undefined,
    source: isNonEmpty(body.source) ? body.source.trim() : undefined,
  };

  const result = await getDeclarationStore().save(declaration);
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
}
