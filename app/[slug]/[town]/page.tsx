import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTownContent, getTradeContent } from "@/lib/content/store";
import { interpolateTown } from "@/components/pseo/interpolate";
import { TradeCalculatorPage } from "@/components/pseo/TradeCalculatorPage";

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
  if (!content || !content.isPublished) return {};
  if (!townContent || !townContent.isPublished) return {};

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
  const [content, townContent] = await Promise.all([
    getTradeContent(slug),
    getTownContent(town),
  ]);

  // Publish gate: the trade AND the town must both be published.
  if (!content || !content.isPublished) notFound();
  if (!townContent || !townContent.isPublished) notFound();

  return <TradeCalculatorPage content={content} town={townContent} />;
}
