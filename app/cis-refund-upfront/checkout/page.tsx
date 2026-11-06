import { notFound } from "next/navigation";
import { AdCheckoutPage } from "@/components/site/AdCheckoutPage";
import { readEnv } from "@/lib/env";
import { adCheckoutMode, canShowAdPage } from "@/lib/marketing/ad-page-access";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Pay £49 and start | Quibo",
  robots: { index: false, follow: false },
};
export default function Page() {
  if (
    !canShowAdPage(
      process.env.NODE_ENV,
      readEnv("BASE_URL"),
      readEnv("AD_CHECKOUT_LIVE_ENABLED"),
    )
  )
    notFound();
  return (
    <AdCheckoutPage
      checkoutMode={
        adCheckoutMode(process.env.NODE_ENV, readEnv("BASE_URL")) ?? "test"
      }
      offer="upfront_49"
    />
  );
}
