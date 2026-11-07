import { notFound } from "next/navigation";
import { AdCheckoutPage } from "@/components/site/AdCheckoutPage";
import { resolveAdPaymentLink } from "@/lib/billing/ad-payment-link";
import { readEnv } from "@/lib/env";
import { getLeadStore } from "@/lib/leads/store";
import { adCheckoutMode, canShowAdPage } from "@/lib/marketing/ad-page-access";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Pay £149 and start | Quibo",
  robots: { index: false, follow: false },
};
export default async function Page({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  if (
    !canShowAdPage(
      process.env.NODE_ENV,
      readEnv("BASE_URL"),
      readEnv("AD_CHECKOUT_LIVE_ENABLED"),
    )
  )
    notFound();
  const { token } = await params;
  const entry = await resolveAdPaymentLink(token);
  if (entry?.offer !== "guided_149" || !entry.leadId) notFound();
  const leads = getLeadStore();
  const [name, email, phone] = await Promise.all([
    leads.nameFor(entry.leadId),
    leads.emailFor(entry.leadId),
    leads.mobileFor(entry.leadId),
  ]);
  if (!name || !email || !phone) notFound();
  return (
    <AdCheckoutPage
      checkoutMode={
        adCheckoutMode(process.env.NODE_ENV, readEnv("BASE_URL")) ?? "test"
      }
      offer="guided_149"
      token={token}
      prefill={{ name, email, phone }}
    />
  );
}
