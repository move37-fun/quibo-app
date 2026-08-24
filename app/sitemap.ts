import type { MetadataRoute } from "next";
import { listSitemapPaths } from "@/lib/content/sitemap";
import { readEnv } from "@/lib/env";

// Matches the pages it lists: trade/town content and publish state live in
// Supabase, so the sitemap is re-derived at most every 5 minutes rather than
// frozen at build time. Publishing a town reaches the sitemap within minutes.
export const revalidate = 300;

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
  const paths = await listSitemapPaths();
  return paths.map((path) => ({
    url: path === "/" ? origin : `${origin}${path}`,
  }));
}
