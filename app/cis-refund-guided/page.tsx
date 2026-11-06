import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UpfrontOfferLandingPage } from "@/components/site/UpfrontOfferLandingPage";
import { readEnv } from "@/lib/env";
import { loadOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";
import { canShowStagingAdPage } from "@/lib/marketing/staging-ad-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Done-for-you CIS tax return preparation for £149 | Quibo",
  robots: { index: false, follow: false },
};

export default async function CisRefundGuidedPage() {
  if (!canShowStagingAdPage(process.env.NODE_ENV, readEnv("BASE_URL"))) {
    notFound();
  }

  const { url } = await loadOfferHeroVideo();
  return <UpfrontOfferLandingPage offer="guided_149" heroVideoUrl={url} />;
}
