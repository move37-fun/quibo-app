import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { POST as prepareReturn } from "@/app/api/prepared-return/route";
import { SupportDialog } from "@/components/contact/SupportDialog";
import { ReceiptFilingGuide } from "@/components/upload/ReceiptFilingGuide";
import { resolvePaymentReceiptPurchase } from "@/lib/billing/payment-receipt-store";
import { contactDetailsFor } from "@/lib/contact/case-details";
import type { OnlineHandover } from "@/lib/filing/online-handover";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Your online filing guide | Quibo",
  robots: { index: false, follow: false, nocache: true },
  referrer: "no-referrer",
};

/** Receipt credentials remain under /upload's existing analytics suppression. No editing or billing. */
export default async function PaidReceiptPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  if (!/^[a-f0-9]{64}$/.test(token)) notFound();
  // Reuse the paid read path: revoked receipts, failed payments and later changed
  // authorizations cannot turn this link into access to another set of figures.
  const response = await prepareReturn(
    new Request("https://quibo.internal/api/prepared-return?format=boxes", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ downloadToken: token }),
    }),
  );
  if (response.status === 404) notFound();
  const data = response.ok
    ? ((await response.json()) as { handover: OnlineHandover })
    : null;
  // Recheck the receipt before loading contact details for the inline enquiry.
  const purchase = data
    ? await resolvePaymentReceiptPurchase(token).catch(() => null)
    : null;
  const savedContactDetails = purchase
    ? await contactDetailsFor(purchase.leadId).catch(() => null)
    : null;
  return (
    <main className="mx-auto min-h-dvh max-w-4xl space-y-6 px-4 py-10 sm:px-8">
      <a href="/" className="font-heading text-2xl font-bold">
        Quibo
      </a>
      <div className="space-y-6 rounded-3xl border border-border bg-card p-5 sm:p-8">
        <h1 className="text-2xl font-bold">Your online filing guide</h1>
        {data ? (
          <ReceiptFilingGuide
            handover={data.handover}
            receiptToken={token}
            savedContactDetails={savedContactDetails}
          />
        ) : (
          <p role="alert" className="text-sm leading-relaxed">
            Your payment is saved. We couldn’t load your filing guide just now.
            Refresh this page in a few minutes, or contact support. You do not
            need to pay again.
          </p>
        )}
        <SupportDialog
          entryPoint="paid-return"
          label="Need help? Contact support"
        />
      </div>
    </main>
  );
}
