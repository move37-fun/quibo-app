/**
 * The calculator input form's schema, in lib/ rather than beside the component because
 * both the container (components/Calculator.tsx) and the extracted input step
 * (components/calculator/steps/InputStep.tsx) need `InputValues`, and importing it from
 * the container would be a cycle. Pure zod — no React, no rendering.
 */

import { z } from "zod";
import { parseMoney } from "@/lib/format";

// Money fields stay strings in the form (users type "42,000", "£8,400"); zod
// only validates them via parseMoney, and we parse to numbers in onSubmit. This
// keeps parseMoney as the single source of truth for what a valid figure is.
const isMoney = (v: string) => {
  const n = parseMoney(v);
  return n !== null && n >= 0;
};
const optionalMoney = (message: string) =>
  z.string().refine((v) => v.trim() === "" || isMoney(v), { message });

export const inputSchema = z
  .object({
    total: z
      .string()
      .refine((v) => v.trim() !== "" && parseMoney(v) !== null, {
        message:
          "Enter the total you were paid before deductions — numbers only.",
      })
      .refine((v) => parseMoney(v) === null || (parseMoney(v) as number) > 0, {
        message: "Total paid must be more than 0.",
      }),
    cis: optionalMoney("CIS tax deducted must be a number (e.g. 8,400)."),
    materials: optionalMoney("Materials must be a number (e.g. 5,000)."),
    expenses: optionalMoney("Yearly expenses must be a number (e.g. 3,500)."),
    // Capital items — CAPTURE ONLY. Validated as money, parsed on submit, and
    // persisted with the lead, but NEVER passed to calculateRefund: capital
    // assets have no single tax treatment, so the engine must not touch them
    // (see onCalculate). No superRefine constraint — assets are unrelated to the
    // labour/materials maths and can legitimately exceed the total paid.
    assetPurchases: optionalMoney(
      "Assets bought must be a number (e.g. 12,000).",
    ),
    assetDisposals: optionalMoney("Assets sold must be a number (e.g. 3,000)."),
  })
  .superRefine((vals, ctx) => {
    // CIS only comes off the labour element, so materials can't exceed the total.
    const total = parseMoney(vals.total);
    const materials = parseMoney(vals.materials);
    if (total !== null && materials !== null && materials > total) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["materials"],
        message: "Materials can't be more than the total you were paid.",
      });
    }
  });

/** The calculator's first-screen values. All six are money STRINGS as typed. */
export type InputValues = z.infer<typeof inputSchema>;
