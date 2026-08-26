import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { interpolateTown } from "@/components/pseo/interpolate";
import { TradeCalculatorPage } from "@/components/pseo/TradeCalculatorPage";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import {
  getTownContent,
  getTradeContent,
  listPublishedTowns,
  listPublishedTrades,
} from "@/lib/content/store";
import { readEnv } from "@/lib/env";

// Town variant: /{trade}-tax-calculator/{town}. Same dynamic-SSR + ISR model as
// the canonical page; nests under the same `[slug]` segment (the full trade slug)
// with `[town]` capturing the town id.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; town: string }>;
}): Promise<Metadata> {
  const { slug, town } = await params;
  const [content, townContent] = await Promise.all([
    getTradeContent(slug),
    getTownContent(town),
  ]);
  if (!content?.isPublished) return {};
  if (!townContent?.isPublished) return {};

  const title = `${interpolateTown(content.heroHeadline, townContent.displayName)} | Quibo`;
  return {
    title,
    description: `${content.heroSubhead} CIS refunds for ${content.trade.plural} in ${townContent.displayName}.`,
    // Self-referencing canonical so the town page isn't treated as a duplicate
    // of the trade canonical.
    alternates: { canonical: `/${slug}/${town}` },
  };
}

export default async function TownTradePage({
  params,
}: {
  params: Promise<{ slug: string; town: string }>;
}) {
  const { slug, town } = await params;
  // Four parallel reads, all cached together by the route's 300s ISR window, so
  // the cross-trade list costs no extra round trip in the critical path.
  const [content, townContent, areas, trades] = await Promise.all([
    getTradeContent(slug),
    getTownContent(town),
    listPublishedTowns(),
    listPublishedTrades(),
  ]);

  // Publish gate: the trade AND the town must both be published.
  if (!content?.isPublished) notFound();
  if (!townContent?.isPublished) notFound();

  // Paper-post PII flow — staging-only gate, evaluated SERVER-SIDE here and prop-drilled to
  // the client calculator (same as the canonical page). Unset ⇒ false, production stays dark.
  const paperPostEnabled = readEnv("PAPER_POST_FLOW_ENABLED") === "true";

  return (
    <TradeCalculatorPage
      content={content}
      town={townContent}
      paperPostEnabled={paperPostEnabled}
      // Server-side, same reason as the flag above.
      accountsEnabled={CUSTOMER_DASHBOARD_ENABLED}
      areas={areas}
      trades={trades}
    />
  );
}
