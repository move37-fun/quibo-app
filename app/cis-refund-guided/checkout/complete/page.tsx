import { notFound } from "next/navigation";
import { AdCheckoutCompletion } from "@/components/site/AdCheckoutCompletion";
import { readEnv } from "@/lib/env";
import { canShowStagingAdPage } from "@/lib/marketing/staging-ad-page";

export const dynamic = "force-dynamic";
export const metadata = {
  robots: { index: false, follow: false },
  title: "Your Quibo payment | Quibo",
};
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string }>;
}) {
  if (!canShowStagingAdPage(process.env.NODE_ENV, readEnv("BASE_URL")))
    notFound();
  return (
    <AdCheckoutCompletion
      offer="guided_149"
      sessionId={(await searchParams).session_id}
    />
  );
}
