import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { interpolateTown } from "@/components/pseo/interpolate";
import { TradeCalculatorPage } from "@/components/pseo/TradeCalculatorPage";
import { CUSTOMER_DASHBOARD_ENABLED } from "@/config/customer-dashboard";
import { getTradeContent, listPublishedTowns } from "@/lib/content/store";
import { readEnv } from "@/lib/env";

// Dynamic SSR: trade content + publish state live in Supabase, so we render per
// request and re-fetch at most every 5 minutes (ISR). Publishing a trade in
// Supabase goes live within minutes — no rebuild/redeploy.
//
// The route param is the FULL slug (e.g. "electrician-tax-calculator"): the App
// Router can't express a partial dynamic segment ("[trade]-tax-calculator"), so
// we capture the whole slug as `[slug]` and parse the trade id from it in the
// content loader (see tradeIdFromSlug). This also nests the town variant cleanly
// at app/[slug]/[town]/page.tsx.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const content = await getTradeContent(slug);
  if (!content?.isPublished) return {};
  // Canonical page → no town; interpolateTown strips any {town} token cleanly.
  const title = `${interpolateTown(content.heroHeadline)} | Quibo`;
  return {
    title,
    description: content.heroSubhead,
    alternates: { canonical: `/${slug}` },
  };
}

export default async function TradePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [content, areas] = await Promise.all([
    getTradeContent(slug),
    listPublishedTowns(),
  ]);

  // Publish gate (separate from the £-figure gate): unpublished or unknown → 404.
  if (!content?.isPublished) notFound();

  // Paper-post PII flow — staging-only gate, evaluated SERVER-SIDE here (readEnv reads the
  // Worker context; empty in the browser) and prop-drilled to the client calculator. Unset
  // ⇒ false, so production stays dark. Never exposed as a NEXT_PUBLIC_ / client-read env var.
  const paperPostEnabled = readEnv("PAPER_POST_FLOW_ENABLED") === "true";

  return (
    <TradeCalculatorPage
      content={content}
      paperPostEnabled={paperPostEnabled}
      // Read from config here, server-side, for the same reason as the flag
      // above: a client-read value would offer a /signup that 404s.
      accountsEnabled={CUSTOMER_DASHBOARD_ENABLED}
      areas={areas}
    />
  );
}
