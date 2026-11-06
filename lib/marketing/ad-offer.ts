export type AdOffer = "preparation" | "guided";
export type PaidAdOffer = "upfront_49" | "guided_149";

export const AD_OFFER = {
  preparation: {
    amountPence: 9900,
    path: "/cis-refund-preparation",
    cohort: "ad-upfront-99",
  },
  guided: {
    amountPence: 14900,
    path: "/cis-refund-guided",
    cohort: "ad-upfront-149",
  },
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

export function isAdOffer(value: unknown): value is AdOffer {
  return value === "preparation" || value === "guided";
}

export function isPaidAdOffer(value: unknown): value is PaidAdOffer {
  return value === "upfront_49" || value === "guided_149";
}

export function isAdPurchaseCohort(value: string | null): boolean {
  return (
    value === AD_OFFER.preparation.cohort ||
    value === AD_OFFER.guided.cohort ||
    value === AD_OFFER.upfront_49.cohort ||
    value === AD_OFFER.guided_149.cohort
  );
}
