import type { SubmissionEntry } from "@/lib/question-submissions/store";

interface CaptureAnswerInput {
  source?: "calculator" | "meta_form";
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
  selfDescribedTrade: "What's your trade? (optional)",
  monthlyPay: "What's your average monthly pay?",
  cisDeducted: "CIS tax already deducted",
  materials: "Materials shown on your CIS statements",
  expenses: "Your yearly expenses",
  assetPurchases: "Assets bought this year: van, large tools (optional)",
  assetDisposals: "Assets sold this year (optional)",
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
  assetPurchases: "GBP_per_year",
  assetDisposals: "GBP_per_year",
};

/** Capture only the customer's answers, never identity, consent or an assumed year. */
export function captureAnswersFor(
  input: CaptureAnswerInput,
): SubmissionEntry[] {
  const values: Record<string, string | number | undefined> = {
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
            // The Meta form's exact question wording is not available here.
            // Do not attribute the calculator's prompt to that submission.
            prompt:
              input.source === "meta_form" ? null : (prompts[key] ?? null),
            questionVersion: input.source === "meta_form" ? null : "1",
            ...(moneyUnits[key] ? { unit: moneyUnits[key] } : {}),
          },
        ],
  );
}
