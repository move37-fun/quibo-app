import type { ParsedBankTransaction } from "./types";

/** Same ordered, exact fields at source verification and canonical read boundaries. */
export async function bankSourceRowsDigest(
  rows: readonly ParsedBankTransaction[],
): Promise<string> {
  const normalized = rows.map((row) => ({
    date: row.date,
    description: row.description.replace(/\s+/g, " ").trim(),
    moneyInPence: row.moneyInPence,
    moneyOutPence: row.moneyOutPence,
    runningBalancePence: row.runningBalancePence,
  }));
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(normalized)),
  );
  return Array.from(new Uint8Array(digest), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
