import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { UpfrontOfferLandingPage } from "@/components/site/UpfrontOfferLandingPage";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Done-for-you CIS tax return preparation for £149 | Quibo concept",
  robots: { index: false, follow: false },
};

export default function GuidedPaymentPreviewPage() {
  if (process.env.NODE_ENV !== "development") notFound();

  return <UpfrontOfferLandingPage offer="guided" />;
}
