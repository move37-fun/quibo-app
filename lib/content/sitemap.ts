/**
 * Sitemap path source for the programmatic-SEO pages.
 *
 * Derives every URL from the SAME publish predicate the routes gate on
 * (`trades.is_published` / `towns.is_published`, see app/[slug]/page.tsx and
 * app/[slug]/[town]/page.tsx), so a path that would 404 cannot appear in the
 * sitemap — by construction rather than by discipline.
 *
 * `generated_pages` is deliberately NOT the source. It is the IndexNow ping
 * ledger; using it here would create a second source of truth against
 * is_published, and drift would submit a sitemap full of 404s.
 */

import "server-only";
import { allTradeSlugs } from "@/config/trades";
import { getServiceSupabase } from "@/lib/supabase/server";
import { slugForTradeId, throwOnQueryError } from "./store";

/** Public pages that carry no Supabase content, so they can't be derived. */
export const MARKETING_PATHS: readonly string[] = [
  "/",
  "/about",
  "/contact",
  "/privacy",
  "/terms",
  "/cookie-policy",
  "/signup",
] as const;

interface PublishedIdRow {
  id: string;
}

/**
 * Every path the sitemap should list, root-relative, in stable order: marketing,
 * canonical trade pages, then town variants.
 *
 * Unconfigured Supabase (local dev without `.dev.vars`) falls back to the static
 * trade list and emits no town paths — town pages have no config fallback either,
 * so listing them would list 404s.
 *
 * THROWS on a query error rather than returning a partial list: a truncated or
 * empty sitemap is a deindexing signal, so a 500 (which leaves Google holding the
 * last good copy) is strictly safer than a silently-short 200. A `?? []` here
 * would be the bug this behaviour exists to prevent.
 */
export async function listSitemapPaths(): Promise<string[]> {
  const client = getServiceSupabase();
  if (!client)
    return [...MARKETING_PATHS, ...allTradeSlugs().map((slug) => `/${slug}`)];

  const [tradesRes, townsRes] = await Promise.all([
    client.from("trades").select("id").eq("is_published", true).order("id"),
    client.from("towns").select("id").eq("is_published", true).order("id"),
  ]);

  throwOnQueryError("sitemap trades", tradesRes.error);
  throwOnQueryError("sitemap towns", townsRes.error);

  const trades = (tradesRes.data as PublishedIdRow[] | null) ?? [];
  const towns = (townsRes.data as PublishedIdRow[] | null) ?? [];

  const canonical = trades.map((t) => `/${slugForTradeId(t.id)}`);
  const townPaths = trades.flatMap((t) =>
    towns.map((town) => `/${slugForTradeId(t.id)}/${town.id}`),
  );

  return [...MARKETING_PATHS, ...canonical, ...townPaths];
}
