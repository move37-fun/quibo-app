import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { renderOfferTokenPreview } from "@/app/dev/offer-token-preview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Done-for-you CIS tax return preparation for £149 | Quibo concept",
  robots: { index: false, follow: false },
};

/** Private-link preview; the production landing route belongs to the payment flow. */
export default async function GuidedOfferTokenPreview({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  return renderOfferTokenPreview("guided", (await params).token);
}
