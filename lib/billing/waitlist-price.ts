import {
  BILLING_ENABLED,
  feeToChargePence,
  isBillingEligible,
} from "@/config/billing";
import { readEnv } from "@/lib/env";
import type { WaitlistOffer } from "@/lib/waitlist/store";

/** The future launch price is deliberately absent until it has been announced. */
export function validLaunchPrice(raw: unknown): number | null {
  if (typeof raw !== "string" || !/^[1-9]\d*$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}

export function configuredLaunchPricePence(): number | null {
  return validLaunchPrice(readEnv("WAITLIST_LAUNCH_PRICE_PENCE"));
}

/** A membership read error is a refusal, never permission to use the old bands. */
export function priceForLead(
  cohort: string | null | undefined,
  claimPence: number,
  offer: WaitlistOffer,
  launchPricePence: number | null,
): number | null {
  if (offer.kind === "error") return null;
  if (offer.kind === "member") {
    if (
      !BILLING_ENABLED ||
      !Number.isSafeInteger(claimPence) ||
      claimPence <= 0
    )
      return null;
    if (!Number.isSafeInteger(launchPricePence) || (launchPricePence ?? 0) <= 0)
      return null;
    return Math.ceil((launchPricePence as number) / 2);
  }
  if (!isBillingEligible(cohort)) return null;
  try {
    return feeToChargePence(cohort, claimPence);
  } catch {
    return null;
  }
}

export function billingEligibleForLead(
  cohort: string | null | undefined,
  offer: WaitlistOffer,
): boolean {
  if (offer.kind === "error") return false;
  if (offer.kind === "member") return BILLING_ENABLED;
  return isBillingEligible(cohort);
}

export type AuthorizationBillingState =
  | "ready"
  | "card_required"
  | "pricing_unavailable";

/** One decision shared by both authorisation screens and the POST that saves it. */
export function authorizationBillingState(
  cohort: string | null | undefined,
  offer: WaitlistOffer,
  launchPricePence: number | null,
  mandateAmountPence: number | null | undefined,
  hasMandate: boolean,
): AuthorizationBillingState {
  if (offer.kind === "error") return "pricing_unavailable";
  if (offer.kind === "member") {
    if (
      !BILLING_ENABLED ||
      launchPricePence === null ||
      !Number.isSafeInteger(launchPricePence) ||
      launchPricePence <= 0
    )
      return "pricing_unavailable";
    return mandateAmountPence === Math.ceil(launchPricePence / 2)
      ? "ready"
      : "card_required";
  }
  return isBillingEligible(cohort) && !hasMandate ? "card_required" : "ready";
}
