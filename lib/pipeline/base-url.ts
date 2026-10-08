import { headers } from "next/headers";
import { readEnv } from "@/lib/env";

/** Loopback origins only: this destination receives the server's pipeline secret. */
function localOrigin(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      url.pathname === "/" &&
      !url.search &&
      !url.hash
    )
      return url.origin;
  } catch {
    // Malformed hosts must never become a dispatch destination.
  }
  return undefined;
}

/** Capture the active dev port before background work outlives its request. */
export async function getPipelineBaseUrl(
  capturedOrigin?: string,
): Promise<string | undefined> {
  const configured = readEnv("BASE_URL")?.replace(/\/+$/, "");
  if (process.env.NODE_ENV !== "development") return configured;
  if (capturedOrigin !== undefined)
    return localOrigin(capturedOrigin) ?? configured;
  try {
    const host = (await headers()).get("host");
    return (host ? localOrigin(`http://${host}`) : undefined) ?? configured;
  } catch {
    // Cron and direct calls have no incoming request; keep configured routing.
    return configured;
  }
}
