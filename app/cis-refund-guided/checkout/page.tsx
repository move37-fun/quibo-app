import { notFound } from "next/navigation";
import { AdCheckoutPage } from "@/components/site/AdCheckoutPage";
import { readEnv } from "@/lib/env";
import { adCheckoutMode, canShowAdPage } from "@/lib/marketing/ad-page-access";

export const dynamic = "force-dynamic";
export const metadata = {
  robots: { index: false, follow: false },
  title: "Pay £149 and start | Quibo",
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
      offer="guided_149"
    />
  );
}
