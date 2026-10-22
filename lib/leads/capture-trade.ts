import { z } from "zod";
import { CAPTURE_TRADE_OPTIONS } from "@/config/capture-trades";

/** The browser and capture endpoint enforce the same required trade choices. */
function tradeSchema(optional: boolean) {
  return z
    .object({
      tradeSelection: z
        .string()
        .refine(
          (value) =>
            (optional && value === "") ||
            CAPTURE_TRADE_OPTIONS.some((option) => option.value === value),
          "Please select your trade.",
        ),
      selfDescribedTrade: z
        .string()
        .trim()
        .max(80, "Please use 80 characters or fewer.")
        .optional(),
    })
    .superRefine((values, context) => {
      if (values.tradeSelection === "other" && !values.selfDescribedTrade)
        context.addIssue({
          code: "custom",
          path: ["selfDescribedTrade"],
          message: "Please tell us your trade.",
        });
    });
}

export const captureTradeSchema = tradeSchema(false);
export const optionalTradeSchema = tradeSchema(true);

/** Persist a listed label or the validated Other text, never a stale hidden answer. */
export function captureTradeName(
  values: z.infer<typeof captureTradeSchema>,
): string {
  return values.tradeSelection === "other"
    ? (values.selfDescribedTrade ?? "")
    : (CAPTURE_TRADE_OPTIONS.find(
        (option) => option.value === values.tradeSelection,
      )?.label ?? "");
}
