const STAGING_ORIGIN = "https://staging.quibo.co.uk";

/** Keep campaign pages available for local review and staging, not production. */
export function canShowStagingAdPage(
  nodeEnv: string | undefined,
  baseUrl: string | undefined,
): boolean {
  return nodeEnv === "development" || baseUrl === STAGING_ORIGIN;
}
