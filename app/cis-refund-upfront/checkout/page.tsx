import { notFound } from "next/navigation";
import { AdCheckoutPage } from "@/components/site/AdCheckoutPage";
import { readEnv } from "@/lib/env";
import { canShowStagingAdPage } from "@/lib/marketing/staging-ad-page";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Pay £49 and start | Quibo",
  robots: { index: false, follow: false },
};
export default function Page() {
  if (!canShowStagingAdPage(process.env.NODE_ENV, readEnv("BASE_URL")))
    notFound();
  return <AdCheckoutPage offer="upfront_49" />;
}
