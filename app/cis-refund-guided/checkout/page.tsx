import { notFound } from "next/navigation";
import { AdCheckoutPage } from "@/components/site/AdCheckoutPage";
import { readEnv } from "@/lib/env";
import { canShowStagingAdPage } from "@/lib/marketing/staging-ad-page";

export const dynamic = "force-dynamic";
export const metadata = {
  robots: { index: false, follow: false },
  title: "Pay £149 and start | Quibo",
};
export default function Page() {
  if (!canShowStagingAdPage(process.env.NODE_ENV, readEnv("BASE_URL")))
    notFound();
  return <AdCheckoutPage offer="guided_149" />;
}
