/**
 * Admin-only: cross-source search behind the ⌘K command palette.
 *
 * Gated by requireAdminApi() like every other admin handler — 404 when the dashboard
 * flag is off, 403 for a non-admin — and it is the first GET under /api/admin (already
 * inside the middleware matcher, so the session cookie is refreshed as usual).
 *
 * ---------------------------------------------------------------------------
 * Deliberately NOT audited.
 * ---------------------------------------------------------------------------
 * lib/admin/audit.ts sets the rule: ordinary reads aren't logged, because the record
 * views are the whole product and logging them would drown the trail. This route
 * discloses strictly less than /admin/leads already renders unlogged — a handful of rows
 * the admin could reach by clicking — so a row per keystroke would add noise without
 * adding a record of anything new. The audited events remain the ones that leave the
 * system: `table_exported` for a CSV, `file_opened` for a document. If the palette ever
 * gains an export, that export gets audited; searching does not.
 *
 * An unusable term (missing, too short, whitespace) returns empty arrays rather than a
 * 400: the palette fires on every keystroke, and "you haven't typed enough yet" is a
 * normal state, not a client error.
 */

import { type NextRequest, NextResponse } from "next/server";
import { requireAdminApi } from "@/lib/admin/api-guard";
import { type SearchResults, searchEverything } from "@/lib/admin/search";
import { parseSearchQuery } from "@/lib/admin/search-query";

const EMPTY: SearchResults = { leads: [], enquiries: [], conversations: [] };

export async function GET(request: NextRequest) {
  const gate = await requireAdminApi();
  if (!gate.ok) return gate.response;

  const parsed = parseSearchQuery(request.nextUrl.searchParams.get("q"));
  if (!parsed) return NextResponse.json(EMPTY);

  return NextResponse.json(await searchEverything(parsed));
}
