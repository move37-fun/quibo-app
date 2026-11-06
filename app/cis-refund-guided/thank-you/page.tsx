import { Check, FileText } from "lucide-react";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { BankStatementExportHelp } from "@/components/upload/BankStatementExportHelp";
import { adCheckoutProofCookieName } from "@/lib/billing/ad-checkout-proof";
import { completeAdCheckout } from "@/lib/billing/complete-ad-checkout";
import { readEnv } from "@/lib/env";
import { canShowStagingAdPage } from "@/lib/marketing/staging-ad-page";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Thank you | Quibo",
  robots: { index: false, follow: false },
};
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string }>;
}) {
  if (!canShowStagingAdPage(process.env.NODE_ENV, readEnv("BASE_URL")))
    notFound();
  const sessionId = (await searchParams).session_id;
  if (!sessionId) notFound();
  const proof = (await cookies()).get(
    adCheckoutProofCookieName(sessionId),
  )?.value;
  const result = await completeAdCheckout(sessionId, "guided_149", {
    kind: "browser",
    proof,
  });
  if (result.kind !== "guided_thank_you") notFound();
  return (
    <main className="min-h-dvh bg-background text-foreground">
      <Navbar ctaHref="/" ctaLabel="Quibo home" />
      <section className="mx-auto max-w-3xl px-5 py-16 sm:py-24">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-primary/20">
          <Check aria-hidden className="size-7" />
        </div>
        <h1 className="mt-6 text-4xl font-bold tracking-tight sm:text-5xl">
          Thank you. We’ll be in touch.
        </h1>
        <p className="mt-5 text-lg leading-relaxed text-muted-foreground">
          Your £149 payment is complete. We will contact you and guide you
          through the full CIS return process by call and message. You submit
          your return to HMRC yourself.
        </p>
        <div className="mt-10 rounded-2xl border border-border bg-card p-6 sm:p-8">
          <h2 className="text-2xl font-bold">Get these statements ready</h2>
          <p className="mt-2 text-muted-foreground">
            We’ll help you with the next steps. Having these PDFs ready will
            make your call easier.
          </p>
          <ul className="mt-6 space-y-4">
            {[
              "Bank statements",
              "Credit card statements, if you used a card for work",
              "CIS statements from your contractors",
            ].map((item) => (
              <li className="flex items-start gap-3" key={item}>
                <FileText aria-hidden className="mt-0.5 size-5 shrink-0" />
                <span>{item}</span>
              </li>
            ))}
          </ul>
          <div className="mt-7">
            <BankStatementExportHelp />
          </div>
        </div>
      </section>
      <Footer showCancellationPolicy={false} />
    </main>
  );
}
