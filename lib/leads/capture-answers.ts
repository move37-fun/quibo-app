import type { SubmissionEntry } from "@/lib/question-submissions/store";

interface CaptureAnswerInput {
  trade?: string;
  selfDescribedTrade?: string;
  monthlyPay?: number;
  cisDeducted?: number;
  materials?: number;
  expenses?: number;
  assetPurchases?: number;
  assetDisposals?: number;
  taxYear?: string;
  taxYearSource?: "stated" | "assumed";
}

const prompts: Record<string, string> = {
  trade: "What kind of work do you do?",
  selfDescribedTrade: "How would you describe your trade?",
  monthlyPay: "What's your average monthly pay?",
  cisDeducted: "How much CIS was deducted?",
  materials: "How much did you spend on materials?",
  expenses: "How much did you spend on expenses?",
  assetPurchases: "How much did you spend on assets?",
  assetDisposals: "How much did you receive from asset sales?",
  taxYear: "Which tax year are you claiming for?",
};

const moneyUnits: Record<
  string,
  Extract<SubmissionEntry, { type: "capture" }>["unit"]
> = {
  monthlyPay: "GBP_per_month_net_of_CIS",
  cisDeducted: "GBP_per_year",
  materials: "GBP_per_year",
  expenses: "GBP_per_year",
  assetPurchases: "GBP",
  assetDisposals: "GBP",
};

/** Capture only the customer's answers, never identity, consent or an assumed year. */
export function captureAnswersFor(
  input: CaptureAnswerInput,
): SubmissionEntry[] {
  const values: Record<string, string | number | undefined> = {
    trade: input.trade,
    selfDescribedTrade: input.selfDescribedTrade,
    monthlyPay: input.monthlyPay,
    cisDeducted: input.cisDeducted,
    materials: input.materials,
    expenses: input.expenses,
    assetPurchases: input.assetPurchases,
    assetDisposals: input.assetDisposals,
    taxYear: input.taxYearSource === "stated" ? input.taxYear : undefined,
  };
  return Object.entries(values).flatMap(([key, value]) =>
    value === undefined || value === ""
      ? []
      : [
          {
            type: "capture" as const,
            questionId:
              key === "monthlyPay"
                ? "capture.monthly_pay_net_cis"
                : `capture.${key}`,
            value,
            prompt: prompts[key] ?? null,
            questionVersion: "1",
            ...(moneyUnits[key] ? { unit: moneyUnits[key] } : {}),
          },
        ],
  );
}
