import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UpfrontOfferLandingPage } from "@/components/site/UpfrontOfferLandingPage";
import { readEnv } from "@/lib/env";
import { canShowStagingAdPage } from "@/lib/marketing/staging-ad-page";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Done-for-you CIS tax return preparation for £149 | Quibo",
  robots: { index: false, follow: false },
};

export default function CisRefundGuidedPage() {
  if (!canShowStagingAdPage(process.env.NODE_ENV, readEnv("BASE_URL"))) {
    notFound();
  }

  return <UpfrontOfferLandingPage offer="guided_149" />;
}
