import Link from "next/link";
import { AdCheckoutForm } from "@/components/site/AdCheckoutForm";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { AD_OFFER, type PaidAdOffer } from "@/lib/marketing/ad-offer";
import type { AdCheckoutMode } from "@/lib/marketing/ad-page-access";

export function AdCheckoutPage({
  offer,
  token,
  prefill,
  checkoutMode = "test",
}: {
  offer: PaidAdOffer;
  token?: string;
  prefill?: { name: string; email: string; phone: string };
  checkoutMode?: AdCheckoutMode;
}) {
  const price = offer === "guided_149" ? "£149" : "£49";
  const offerHref = token
    ? `${AD_OFFER[offer].path}/${token}`
    : AD_OFFER[offer].path;
  return (
    <main className="min-h-dvh bg-background text-foreground">
      {checkoutMode === "test" && (
        <div className="bg-foreground px-4 py-2 text-center text-xs font-semibold text-background">
          Stripe sandbox payment test. Test cards only. Offer terms are under
          review.
        </div>
      )}
      <Navbar ctaHref={offerHref} ctaLabel="Back to offer" />
      <section className="mx-auto max-w-2xl px-5 py-12 sm:py-20">
        <Link className="text-sm underline underline-offset-4" href={offerHref}>
          Back to the offer
        </Link>
        <h1 className="mt-6 text-3xl font-bold tracking-tight sm:text-4xl">
          Start your CIS case for {price}
        </h1>
        <p className="mt-4 text-muted-foreground">
          {offer === "guided_149"
            ? "Pay here, then we will contact you and guide you through the whole process."
            : "Pay here, then use your private link to upload your statements and answer the case questions."}
        </p>
        <div className="mt-8 rounded-2xl border border-border bg-card p-6 sm:p-8">
          <AdCheckoutForm
            offer={offer}
            token={token}
            prefill={prefill}
            checkoutMode={checkoutMode}
          />
        </div>
      </section>
      <Footer showCancellationPolicy={false} />
    </main>
  );
}
