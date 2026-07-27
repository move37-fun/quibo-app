/**
 * Human labels for admin profiles, and the row-labelling helper the data tables
 * use to render them.
 *
 * There is no `profiles.display_name` column (backlog #8) — and until there is a
 * profile page to set one, a column nobody can fill adds no value. The email
 * local-part is already human: gabriel@move37.fun → "gabriel". When even that is
 * missing we fall back to a short id so a row never renders blank.
 *
 * Pure (no imports, no I/O) so it is unit-testable and safe in a client bundle.
 */

export interface NamedProfile {
  id: string;
  email: string | null;
}

/** Display label for a profile: email local-part, else a shortened id. */
export function displayNameFor(profile: NamedProfile): string {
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
