/**
 * Builds the absolute URLs Twilio talks to us on.
 *
 * This exists so one function is the single source of both (a) the
 * `StatusCallback` URL we hand Twilio on an outbound send and (b) the URL we
 * later hash to verify that callback's `X-Twilio-Signature`. Twilio signs the
 * exact URL string it called, so if those two ever diverged — even by a
 * trailing slash — every signature check would fail.
 *
 * Pure (takes the base URL rather than reading it) so it stays unit-testable;
 * callers pass `readEnv("BASE_URL")`. We build from BASE_URL rather than the
 * inbound `request.url` because a CDN hop can alter the latter.
 */

/**
 * `baseUrl` + `path` as an absolute URL, or null when the base URL is unset
 * (env unconfigured — callers treat that as "no webhook URL available").
 * `path` must start with "/".
 */
export function twilioWebhookUrl(
  baseUrl: string | undefined | null,
  path: string,
): string | null {
  if (!baseUrl) return null;
  return `${baseUrl.replace(/\/$/, "")}${path}`;
}
