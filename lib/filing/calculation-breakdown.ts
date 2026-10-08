import { z } from "zod";
import { EXPENSE_CATEGORIES } from "@/config/expense-categories";
import type { TaxRegion } from "@/config/tax-rates";
import type { AppliedAnswers } from "@/lib/live-questions/apply";
import type { Answer } from "@/lib/live-questions/types";
import type { RecomputeResult } from "@/lib/recompute/types";
import {
  type FormCalculationRow,
  formCalculationExplanation,
} from "./form-calculation-explanation";

/** Versioned, immutable explanation of the figures accepted at purchase. */
export interface CalculationBreakdown {
  version: 1;
  rows: readonly FormCalculationRow[];
}

const pence = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const schema = z.object({
  version: z.literal(1),
  rows: z
    .array(
      z.object({
        id: z.string(),
        box: z.string().optional(),
        label: z.string(),
        inputs: z.array(z.string()),
        formula: z.string(),
        result: z.string(),
        destination: z.string(),
        reason: z.string(),
        expenseBreakdown: z
          .array(z.object({ label: z.string(), amount: z.string() }))
          .optional(),
        expenseDetails: z
          .array(
            z.object({
              id: z.string(),
              source: z.string(),
              working: z.string(),
              category: z.enum([
                ...EXPENSE_CATEGORIES.map((category) => category.id),
                // The engine's home allowance is synthetic, outside the active merchant taxonomy.
                "use_of_home",
                "not_claimed",
              ]),
              claimedPence: pence,
              reason: z.string().nullable(),
            }),
          )
          .optional(),
        expenseTotalPence: pence.optional(),
      }),
    )
    .min(1),
});

/** Validate persisted detail and normalize property ordering for its fingerprint. */
export function parseCalculationBreakdown(
  value: unknown,
): CalculationBreakdown | null {
  const parsed = schema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** Use exactly the Form page's scoped inputs; never infer detail from saved totals. */
export function buildCalculationBreakdown(
  result: RecomputeResult,
  region: TaxRegion,
  taxYear: string,
  answers: readonly Answer[],
  applied: AppliedAnswers,
): CalculationBreakdown {
  const breakdown = parseCalculationBreakdown({
    version: 1,
    rows: formCalculationExplanation(result, region, taxYear, answers, applied),
  });
  if (!breakdown) throw new Error("invalid_calculation_breakdown");
  return breakdown;
}
