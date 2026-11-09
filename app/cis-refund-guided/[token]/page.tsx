import { notFound } from "next/navigation";
import { UpfrontOfferLandingPage } from "@/components/site/UpfrontOfferLandingPage";
import { resolveAdPaymentLink } from "@/lib/billing/ad-payment-link";
import { readEnv } from "@/lib/env";
import { loadOfferEstimateForLead } from "@/lib/estimate/offer-estimate";
import { adCheckoutMode, canShowAdPage } from "@/lib/marketing/ad-page-access";
import { loadOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";
import { offerVideoSource } from "@/lib/marketing/offer-video";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Your Quibo guided offer | Quibo",
  robots: { index: false, follow: false },
};
export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (
    !canShowAdPage(
      process.env.NODE_ENV,
      readEnv("BASE_URL"),
      readEnv("AD_CHECKOUT_LIVE_ENABLED"),
    )
  )
    notFound();
  const { token } = await params;
  const entry = await resolveAdPaymentLink(token);
  if (entry?.offer !== "guided_149") notFound();
  const result = await loadOfferEstimateForLead(entry.leadId);
  if (result.kind === "unavailable") notFound();
  const { url } = await loadOfferHeroVideo("guided_149");
  return (
    <UpfrontOfferLandingPage
      checkoutMode={
        adCheckoutMode(process.env.NODE_ENV, readEnv("BASE_URL")) ?? "test"
      }
      offer="guided_149"
      heroVideoSource={offerVideoSource("guided_149", url)}
      token={token}
      estimate={result.kind === "estimate" ? result : null}
    />
  );
}
