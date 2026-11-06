import { notFound } from "next/navigation";
import { UpfrontOfferLandingPage } from "@/components/site/UpfrontOfferLandingPage";
import { resolveAdPaymentLink } from "@/lib/billing/ad-payment-link";
import { readEnv } from "@/lib/env";
import { canShowStagingAdPage } from "@/lib/marketing/staging-ad-page";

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
  if (!canShowStagingAdPage(process.env.NODE_ENV, readEnv("BASE_URL")))
    notFound();
  const { token } = await params;
  const entry = await resolveAdPaymentLink(token);
  if (entry?.offer !== "guided_149") notFound();
  return <UpfrontOfferLandingPage offer="guided_149" token={token} />;
}
