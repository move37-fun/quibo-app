/**
 * POST /api/events — record an analytics event.
 *
 * Runs on the Cloudflare Worker (server). The browser can't write to the `events`
 * table directly (server-only, service-role key — same trust boundary as /api/leads),
 * so the client `track()` helper POSTs here fire-and-forget. Validates lightly and
 * writes via the active EventStore (Supabase when configured, in-memory otherwise).
 */

import { NextResponse } from "next/server";
import { type AppEvent, getEventStore } from "@/lib/events/store";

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

  if (!isNonEmpty(body.type) || !isNonEmpty(body.sessionId)) {
    return NextResponse.json(
      { ok: false, error: "type and sessionId are required." },
      { status: 400 },
    );
  }

  const event: AppEvent = {
    type: body.type.trim(),
    sessionId: body.sessionId.trim(),
    leadId: isNonEmpty(body.leadId) ? body.leadId.trim() : undefined,
    payload:
      body.payload && typeof body.payload === "object"
        ? (body.payload as Record<string, unknown>)
        : undefined,
  };

  const result = await getEventStore().save(event);
  return NextResponse.json(result, { status: result.ok ? 201 : 500 });
}
