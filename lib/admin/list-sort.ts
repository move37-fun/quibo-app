/** Only allowlisted database columns can reach a paginated list's order clause. */
export function parseListSort<K extends string>(
  value: string | null | undefined,
  columns: readonly K[],
): { column: K; direction: "asc" | "desc" } | null {
  const parts = value?.split(":");
  if (parts?.length !== 2) return null;
  const [column, direction] = parts;
  if (
    !columns.includes(column as K) ||
    (direction !== "asc" && direction !== "desc")
  )
    return null;
  return { column: column as K, direction };
}
