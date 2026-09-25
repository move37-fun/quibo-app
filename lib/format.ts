/** GBP formatting helpers — whole pounds, no pennies (these are estimates). */

const gbp = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  maximumFractionDigits: 0,
});

export function formatGBP(value: number): string {
  return gbp.format(Math.round(value));
}

/** Billing amounts are exact pence; the estimate formatter above rounds pounds. */
const gbpFee = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
  minimumFractionDigits: 0,
  maximumFractionDigits: 2,
});

export function formatFeePence(pence: number): string {
  return gbpFee.format(pence / 100);
}

/** Parse a user-typed money string ("£1,200", "1200.50") to a number or null. */
export function parseMoney(raw: string): number | null {
  if (raw == null) return null;
  const cleaned = raw.replace(/[£,\s]/g, "");
  if (cleaned === "") return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}
