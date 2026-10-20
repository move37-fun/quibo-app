/**
 * The calculator input form's schema, in lib/ rather than beside the component because
 * both the container (components/Calculator.tsx) and the extracted input step
 * (components/calculator/steps/InputStep.tsx) need `InputValues`, and importing it from
 * the container would be a cycle. Pure zod — no React, no rendering.
 */

import { z } from "zod";
import { parseMoney } from "@/lib/format";

// Keep the single monthly-pay answer as typed; parseMoney owns numeric parsing.
export const inputSchema = z.object({
  // The ONE required question. Monthly, and NET — the money that reaches the
  // subbie's bank after the contractor's CIS deduction. `annualGrossFromMonthlyNet`
  // is what turns it into the year-before-CIS figure the engine wants; nothing
  // downstream should multiply it by hand.
  monthlyPay: z
    .string()
    .refine((v) => v.trim() !== "" && parseMoney(v) !== null, {
      message: "Enter what you usually get paid in a month: numbers only.",
    })
    .refine((v) => parseMoney(v) === null || (parseMoney(v) as number) > 0, {
      message: "Monthly pay must be more than 0.",
    }),
});

/** The calculator asks only for monthly take-home pay. */
export type InputValues = z.infer<typeof inputSchema>;
