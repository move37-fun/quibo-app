/** Shared row limits for every admin table, including server-paged inventories. */
export const ADMIN_ROW_LIMITS = [10, 25, 50, 100] as const;
export type AdminRowLimit = (typeof ADMIN_ROW_LIMITS)[number];
export const DEFAULT_ADMIN_ROW_LIMIT: AdminRowLimit = 10;

/** URL and persisted values must use one of the limits offered by the UI. */
export function adminRowLimit(value: unknown): AdminRowLimit {
  const number = Number(value);
  return ADMIN_ROW_LIMITS.includes(number as AdminRowLimit)
    ? (number as AdminRowLimit)
    : DEFAULT_ADMIN_ROW_LIMIT;
}
