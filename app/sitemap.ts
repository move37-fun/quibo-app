import type { MetadataRoute } from "next";
import { waitlistOnlyMode } from "@/config/waitlist";
import { listSitemapPaths } from "@/lib/content/sitemap";
import { readEnv } from "@/lib/env";

// `BASE_URL` is a wrangler runtime var, absent at `next build` time, so ISR
// (`revalidate`) doesn't help here: Next would prerender this route once
// against an unset BASE_URL and bake in an empty sitemap — a deindexing
// signal — as the copy every crawler gets until the first revalidation, which
// is exactly the outcome `listSitemapPaths()` throwing (rather than returning
// a short list) exists to avoid. `force-dynamic` re-runs the Supabase query on
// every request instead, trading the at-most-once-per-5-minutes cache for a
// guarantee that no crawler is ever served a stale or unconfigured copy.
// Crawlers fetch a sitemap only a handful of times a day, so the added query
// load is negligible next to that guarantee.
export const dynamic = "force-dynamic";

/**
 * Absolute-URL sitemap for every published page.
 *
 * `lastModified` is deliberately OMITTED: `towns` has no timestamp columns, and
 * stamping now() (or a trade's updated_at) onto a town page would be a fabricated
 * date, which teaches Google to ignore the field. `changeFrequency`/`priority`
 * are omitted for the simpler reason that Google does not use them.
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = readEnv("BASE_URL");
  // A sitemap must carry absolute URLs, so with no configured origin there is
  // nothing valid to emit. Distinct from a query failure, which THROWS (see
  // listSitemapPaths) — this is an unconfigured environment, not a broken one.
  if (!base) return [];

  // BASE_URL is hand-maintained per environment and documented as having no
  // trailing slash, but nothing validates that — so normalise, as every other
  // absolute-URL builder in this repo does (see lib/whatsapp/webhook-url.ts).
  const origin = base.replace(/\/$/, "");
  if (waitlistOnlyMode()) return [{ url: origin }];
  const paths = await listSitemapPaths();
  return paths.map((path) => ({
    url: path === "/" ? origin : `${origin}${path}`,
  }));
}
