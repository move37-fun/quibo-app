/** Stripe restricted keys are valid server keys when their mode matches. */
export function stripeServerKeyMatchesMode(
  key: string | undefined,
  mode: "live" | "test" | null,
): boolean {
  return Boolean(
    mode &&
      key &&
      (key.startsWith(`sk_${mode}_`) || key.startsWith(`rk_${mode}_`)),
  );
}
