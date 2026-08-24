import type { MetadataRoute } from "next";
import { readEnv } from "@/lib/env";

/** The ONE origin that may be indexed. */
const PRODUCTION_ORIGIN = "https://quibo.co.uk";

/**
 * Never offered to a crawler: staff surfaces, the customer dashboard, API
 * routes, and the tokenised document doors. The token pages already set
 * `robots: { index: false }` per page; this is the host-level belt to that
 * braces.
 */
const DISALLOWED_PATHS = [
  "/admin",
  "/api",
  "/auth",
  "/connect",
  "/dashboard",
  "/login",
  "/upload",
];

/**
 * robots.txt, fail-closed on environment.
 *
 * The environment branch IS the point of this file. staging.quibo.co.uk serves
 * the same trade/town pages from the same template, so an allow-all robots there
 * would invite crawling of a full duplicate of the site — competing with
 * production on our own keywords. Anything that is not exactly the production
 * origin, INCLUDING an unset BASE_URL, gets Disallow: / and no sitemap line.
 */
export default function robots(): MetadataRoute.Robots {
  const base = readEnv("BASE_URL");

  if (base !== PRODUCTION_ORIGIN) {
    return { rules: [{ userAgent: "*", disallow: "/" }] };
  }

  return {
    rules: [{ userAgent: "*", allow: "/", disallow: DISALLOWED_PATHS }],
    sitemap: `${PRODUCTION_ORIGIN}/sitemap.xml`,
  };
}
