const STAGING_ORIGIN = "https://staging.quibo.co.uk";
const PRODUCTION_ORIGIN = "https://quibo.co.uk";

export type AdCheckoutMode = "test" | "live";

/** Resolve the trusted deployment origin independently of the launch switch.
 * Completion must still work if checkout is disabled after a customer pays. */
export function adCheckoutMode(
  nodeEnv: string | undefined,
  baseUrl: string | undefined,
): AdCheckoutMode | null {
  if (nodeEnv === "development") return "test";
  if (baseUrl === STAGING_ORIGIN) return "test";
  if (baseUrl === PRODUCTION_ORIGIN) return "live";
  return null;
}

/** Public paid-offer entry stays closed on production until terms are approved. */
export function canShowAdPage(
  nodeEnv: string | undefined,
  baseUrl: string | undefined,
  liveEnabled: string | undefined,
): boolean {
  const mode = adCheckoutMode(nodeEnv, baseUrl);
  return mode === "test" || (mode === "live" && liveEnabled === "true");
}
