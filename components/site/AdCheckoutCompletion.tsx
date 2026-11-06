import { cookies } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { adCheckoutProofCookieName } from "@/lib/billing/ad-checkout-proof";
import { completeAdCheckout } from "@/lib/billing/complete-ad-checkout";
import { AD_OFFER, type PaidAdOffer } from "@/lib/marketing/ad-offer";

export async function AdCheckoutCompletion({
  offer,
  sessionId,
}: {
  offer: PaidAdOffer;
  sessionId?: string;
}) {
  if (!sessionId) notFound();
  const proof = (await cookies()).get(
    adCheckoutProofCookieName(sessionId),
  )?.value;
  const result = await completeAdCheckout(sessionId, offer, {
    kind: "browser",
    proof,
  });
  if (result.kind === "documents")
    redirect(`/upload/${encodeURIComponent(result.token)}`);
  if (result.kind === "guided_thank_you")
    redirect(
      `/cis-refund-guided/thank-you?session_id=${encodeURIComponent(sessionId)}`,
    );
  if (result.kind === "invalid") notFound();
  return (
    <main className="min-h-dvh bg-background">
      <Navbar ctaHref={AD_OFFER[offer].path} ctaLabel="Back to offer" />
      <section className="mx-auto max-w-xl px-5 py-20 text-center">
        <h1 className="text-3xl font-bold">
          {result.kind === "unpaid"
            ? "Payment is not complete"
            : result.kind === "duplicate_refunded"
              ? "Duplicate payment refunded"
              : "We are checking your payment"}
        </h1>
        <p className="mt-4 text-muted-foreground">
          {result.kind === "unpaid"
            ? "No case link has been issued. Return to checkout to finish payment."
            : result.kind === "duplicate_refunded"
              ? "This was a second payment for the same case. We refunded it to the card used. Please use your original case link or contact Quibo for help."
              : "Your payment may have completed, but we could not open your case yet. Please refresh this page in a moment. Do not pay again."}
        </p>
        {result.kind === "unpaid" && (
          <Link
            className="mt-6 inline-block underline"
            href={`${AD_OFFER[offer].path}/checkout`}
          >
            Return to checkout
          </Link>
        )}
      </section>
      <Footer showCancellationPolicy={false} />
    </main>
  );
}
