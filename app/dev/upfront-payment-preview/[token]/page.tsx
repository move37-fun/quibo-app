import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { renderOfferTokenPreview } from "@/app/dev/offer-token-preview";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "CIS tax return preparation for £49 | Quibo concept",
  robots: { index: false, follow: false },
};

/** Private-link preview; the production landing route belongs to the payment flow. */
export default async function UpfrontOfferTokenPreview({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (process.env.NODE_ENV !== "development") notFound();
  return renderOfferTokenPreview("return-preparation", (await params).token);
}
