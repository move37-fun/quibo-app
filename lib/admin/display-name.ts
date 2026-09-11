/**
 * Human labels for admin profiles, and the row-labelling helper the data tables
 * use to render them.
 *
 * One precedence chain, used by every staff-facing surface:
 *
 *   display_name  →  email local-part  →  shortened id  →  "–"
 *
 * `display_name` is what the person chose on /admin/profile. It is null until they
 * set one, so the email local-part remains the everyday label for most rows —
 * gabriel@move37.fun → "gabriel" — and the short id keeps a row from ever rendering
 * blank when even the email is missing.
 *
 * Fields are snake_case ON PURPOSE. Every profile shape in the repo mirrors the DB
 * row (ProfileRow in lib/admin/admins.ts, Profile in lib/admin/session.ts), and
 * profileNameMap is handed listProfiles() output directly. A camelCase `displayName`
 * would leave those rows structurally assignable but silently nameless — the property
 * simply would not be there. `display_name` is optional for the same reason: a caller
 * that does not select the column still compiles, and degrades to the email.
 *
 * Pure (no imports, no I/O) so it is unit-testable and safe in a client bundle.
 */

export interface NamedProfile {
  id: string;
  email: string | null;
  /** Optional: callers that don't select the column fall back to the email. */
  display_name?: string | null;
}

/** Display label: chosen name, else email local-part, else a shortened id. */
export function displayNameFor(profile: NamedProfile): string {
  const chosen = (profile.display_name ?? "").trim();
  if (chosen) return chosen;
  const local = (profile.email ?? "").trim().split("@")[0]?.trim();
  if (local) return local;
  const id = (profile.id ?? "").trim();
  return id ? `${id.slice(0, 8)}…` : "–";
}

/** id → display label, for resolving FK columns without a per-row query. */
export function profileNameMap(
  profiles: readonly NamedProfile[],
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const p of profiles) map[p.id] = displayNameFor(p);
  return map;
}

/**
 * How a table view resolves one profile-FK column to a human label.
 *
 * Declared here rather than in lib/admin/tables.ts so this module keeps its
 * no-imports promise — tables.ts pulls in lucide, and the dependency must not run
 * that way round.
 */
export interface ProfileLabelSpec {
  /** Row column holding the profile id. Must appear in the view's `select`. */
  column: string;
  /** Synthetic key the resolved label is written under. Never in `select`. */
  as: string;
  /**
   * Row column to fall back to when `column` resolves to no live profile.
   *
   * Only meaningful for a table that denormalises identity at write time. On
   * admin_audit_log that is actor_email, and the fallback is load-bearing: actor_id
   * has no FK precisely so history survives an account deletion, so without this a
   * deleted admin's rows would collapse from an attributable email to "–" — the audit
   * trail losing exactly the durability it was designed for. Views with a live FK
   * (leads.assigned_to) leave this unset and keep the plain "–".
   */
  fallback?: string;
}

/** Non-empty string from a row cell, else null. Empty is treated as absent. */
function cellText(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

/**
 * Copy `rows`, resolving each row's `spec.column` (a profile id) to a display label
 * stored under the synthetic key `spec.as`. Keeps the admin tables FLAT — TanStack
 * sorts, filters, and globally searches string cells, so a nested PostgREST embed
 * would be dead weight in every one of those code paths.
 *
 * Precedence matches the audit-trail card in lib/admin/lead-detail.ts exactly:
 * live profile label → `spec.fallback` column → undefined (rendered as "–").
 */
export function attachProfileLabels<T extends Record<string, unknown>>(
  rows: readonly T[],
  spec: ProfileLabelSpec,
  names: Record<string, string>,
): Record<string, unknown>[] {
  return rows.map((row) => {
    const id = cellText(row[spec.column]);
    const live = id ? names[id] : undefined;
    const fallback = spec.fallback ? cellText(row[spec.fallback]) : null;
    return {
      ...row,
      [spec.as]: live ?? fallback ?? undefined,
    };
  });
}
