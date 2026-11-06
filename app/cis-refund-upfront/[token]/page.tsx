import { notFound } from "next/navigation";
import { UpfrontOfferLandingPage } from "@/components/site/UpfrontOfferLandingPage";
import { resolveAdPaymentLink } from "@/lib/billing/ad-payment-link";
import { readEnv } from "@/lib/env";
import { loadOfferEstimateForLead } from "@/lib/estimate/offer-estimate";
import { loadOfferHeroVideo } from "@/lib/marketing/offer-hero-video-store";
import { canShowStagingAdPage } from "@/lib/marketing/staging-ad-page";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Your Quibo CIS offer | Quibo",
  robots: { index: false, follow: false },
};
export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (!canShowStagingAdPage(process.env.NODE_ENV, readEnv("BASE_URL")))
    notFound();
  const { token } = await params;
  const entry = await resolveAdPaymentLink(token);
  if (entry?.offer !== "upfront_49") notFound();
  const result = await loadOfferEstimateForLead(entry.leadId);
  if (result.kind === "unavailable") notFound();
  const { url } = await loadOfferHeroVideo();
  return (
    <UpfrontOfferLandingPage
      offer="upfront_49"
      heroVideoUrl={url}
      token={token}
      estimate={result.kind === "estimate" ? result : null}
    />
  );
}
