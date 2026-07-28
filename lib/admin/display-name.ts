/**
 * Human labels for admin profiles, and the row-labelling helper the data tables
 * use to render them.
 *
 * One precedence chain, used by every staff-facing surface:
 *
 *   display_name  →  email local-part  →  shortened id  →  "—"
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
  return id ? `${id.slice(0, 8)}…` : "—";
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
 * Copy `rows`, resolving each row's `column` (a profile id) to a display label
 * stored under the synthetic key `as`. Keeps the admin tables FLAT — TanStack
 * sorts, filters, and globally searches string cells, so a nested PostgREST embed
 * would be dead weight in every one of those code paths.
 *
 * Unresolvable ids (a since-deleted profile) and nulls yield undefined, which the
 * table renders as the usual "—".
 */
export function attachProfileLabels<T extends Record<string, unknown>>(
  rows: readonly T[],
  column: string,
  as: string,
  names: Record<string, string>,
): Record<string, unknown>[] {
  return rows.map((row) => {
    const id = row[column];
    return {
      ...row,
      [as]: typeof id === "string" ? names[id] : undefined,
    };
  });
}
