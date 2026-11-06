export type PaidAdOffer = "upfront_49" | "guided_149";

export const AD_OFFER = {
  upfront_49: {
    amountPence: 4900,
    path: "/cis-refund-upfront",
    cohort: "ad-upfront-49",
  },
  guided_149: {
    amountPence: 14900,
    path: "/cis-refund-guided",
    cohort: "ad-guided-149",
  },
} as const;

export function isPaidAdOffer(value: unknown): value is PaidAdOffer {
  return value === "upfront_49" || value === "guided_149";
}

export function isAdPurchaseCohort(value: string | null): boolean {
  return (
    value === AD_OFFER.upfront_49.cohort || value === AD_OFFER.guided_149.cohort
  );
}
