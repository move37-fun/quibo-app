import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UpfrontOfferLandingPage } from "@/components/site/UpfrontOfferLandingPage";
import { readEnv } from "@/lib/env";
import { adCheckoutMode, canShowAdPage } from "@/lib/marketing/ad-page-access";
import { loadOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Done-for-you CIS tax return preparation for £149 | Quibo",
  robots: { index: false, follow: false },
};

export default async function CisRefundGuidedPage() {
  if (
    !canShowAdPage(
      process.env.NODE_ENV,
      readEnv("BASE_URL"),
      readEnv("AD_CHECKOUT_LIVE_ENABLED"),
    )
  ) {
    notFound();
  }

  const { url } = await loadOfferHeroVideo();
  return (
    <UpfrontOfferLandingPage
      checkoutMode={
        adCheckoutMode(process.env.NODE_ENV, readEnv("BASE_URL")) ?? "test"
      }
      offer="guided_149"
      heroVideoUrl={url}
    />
  );
}
