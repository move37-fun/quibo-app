/**
 * The admin API gate, in one place.
 *
 * All six route handlers under app/api/admin/** opened with the same seven lines: the
 * ADMIN_DASHBOARD_ENABLED check (404 when the dashboard is dark) followed by a
 * service-role role read (403 when the caller isn't an admin). Copied six times, that
 * gate is one forgotten paste away from an unguarded — and unlogged — endpoint. Now it
 * is one call, and a new route inherits both halves by construction.
 *
 * Kept out of lib/admin/session.ts on purpose: that module is pure identity/role
 * resolution with no HTTP coupling, and it is imported by the admin layout, every admin
 * page, and both /auth routes. Adding next/server to it would widen all of those import
 * graphs for no benefit — the same split the repo already makes between
 * lib/admin/data.ts (transport) and lib/admin/tables.ts (view config).
 *
 * Note this returns a response rather than redirecting, unlike requireAdmin(): an API
 * caller wants a status code, not a 307 to /login.
 */

import "server-only";
import { NextResponse } from "next/server";
import { ADMIN_DASHBOARD_ENABLED, ADMIN_ROLE } from "@/config/admin";
import { type AdminSession, getCurrentProfile } from "@/lib/admin/session";

export type AdminApiGate =
  | { ok: true; session: AdminSession }
  | { ok: false; response: NextResponse };

/**
 * Gate an admin-only route handler. On success, returns the session so the caller has
 * the actor for its audit row without a second profile read.
 *
 * The two failure responses reproduce byte-for-byte what the routes returned before —
 * a plain-text 404 for the flag and a JSON 403 for the role — so no client contract
 * changes (every caller only checks `res.ok`).
 *
 * A 403 here is deliberately NOT audited. A revoked ex-admin keeps a valid session
 * cookie until it expires and nothing rate-limits these routes, so a request loop could
 * write unbounded rows and push the real trail past the audit view's row cap — blinding
 * the log with the very mechanism meant to watch it. A 403 is already visible in the
 * Worker logs.
 */
export async function requireAdminApi(): Promise<AdminApiGate> {
  if (!ADMIN_DASHBOARD_ENABLED) {
    return {
      ok: false,
      response: new NextResponse("Not found", { status: 404 }),
    };
  }

  const profile = await getCurrentProfile();
  if (!profile || profile.role !== ADMIN_ROLE) {
    return {
      ok: false,
      response: NextResponse.json({ error: "forbidden" }, { status: 403 }),
    };
  }

  return { ok: true, session: { userId: profile.id, profile } };
}
