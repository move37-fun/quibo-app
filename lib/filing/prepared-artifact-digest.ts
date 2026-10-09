import type { AuthorizedFigures } from "@/lib/recompute/authorization-store";
import { parseCalculationBreakdown } from "./calculation-breakdown";

/** Fingerprint every figure and answer printed in the calculation appendix. */
export async function preparedArtifactDigest(
  figure: AuthorizedFigures,
): Promise<string> {
  const breakdown =
    figure.calculationBreakdown === undefined
      ? undefined
      : parseCalculationBreakdown(figure.calculationBreakdown);
  if (breakdown === null) throw new Error("invalid_calculation_breakdown");
  const input = JSON.stringify({
    taxYear: figure.taxYear,
    taxRegion: figure.taxRegion,
    box9: figure.box9,
    box10: figure.box10,
    box20: figure.box20,
    box25: figure.box25,
    box24_1: figure.box24_1,
    box38: figure.box38,
    taxDuePence: figure.taxDuePence ?? null,
    overpaidPence: figure.overpaidPence ?? null,
    answerSummary: figure.answerSummary ?? [],
    // Omit the key entirely to retain the fingerprints of historical purchases.
    ...(breakdown ? { calculationBreakdown: breakdown } : {}),
  });
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
