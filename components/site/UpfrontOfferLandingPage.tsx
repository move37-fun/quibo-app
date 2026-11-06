import { ArrowRight, Check, FileCheck2, Files, ListChecks } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { TYPICAL_REFUND_RANGE } from "@/components/site/TypicalRefundPill";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { TAX_YEAR } from "@/config/tax-rates";
import { STATEMENT_PERIOD_LABEL } from "@/config/uploads";
import { formatGBP } from "@/lib/format";
import { AD_OFFER, type PaidAdOffer } from "@/lib/marketing/ad-offer";

type OfferKind = "return-preparation" | "guided" | PaidAdOffer;

const commonDeliverables = [
  {
    icon: Files,
    title: "Upload your statements",
    body: "Send your CIS and bank statement PDFs through your private return link. There is no need to type every payment into a spreadsheet.",
  },
  {
    icon: ListChecks,
    title: "AI helps sort the detail",
    body: "Quibo's AI reads your statements and suggests which payments may count. You answer the return questions and check its work.",
  },
];

/** Development preview for either offer; an optional server-resolved range personalises the hero. */
export function UpfrontOfferLandingPage({
  offer,
  estimate,
  token,
}: {
  offer: OfferKind;
  estimate?: { low: number; high: number } | null;
  token?: string;
}) {
  const paidOffer: PaidAdOffer | null =
    offer === "upfront_49" || offer === "guided_149" ? offer : null;
  const checkoutHref = paidOffer
    ? token
      ? `${AD_OFFER[paidOffer].path}/${token}/checkout`
      : `${AD_OFFER[paidOffer].path}/checkout`
    : "#pricing";
  const guided = offer === "guided" || offer === "guided_149";
  const price = guided ? "£149" : "£49";
  const ctaLabel = guided ? "Do it for me for £149" : "Start my refund for £49";
  const deliverables = guided
    ? [
        {
          icon: Files,
          title: "We get in touch",
          body: "After you pay, we contact you and collect your CIS and bank statements.",
        },
        {
          icon: ListChecks,
          title: "We prepare your return",
          body: "We sort every payment, work out what you can claim and call you to check anything we need to.",
        },
        {
          icon: FileCheck2,
          title: "We support you through filing",
          body: "We go through your figures with you and walk you through submitting to HMRC. You can reach us by call or message at every step.",
        },
      ]
    : [
        ...commonDeliverables,
        {
          icon: FileCheck2,
          title: "Get your return ready to file",
          body: "We use the checked figures to prepare your return and show you how to submit it to HMRC yourself.",
        },
      ];
  const faqs: [string, ReactNode][] = [
    [
      "Why pay before sending documents?",
      guided
        ? "Paying upfront means we can start on your return straight away. If you turn out not to be eligible, you get the full £149 back."
        : "Paying upfront keeps the fee at £49. If you turn out not to be eligible, you get the full £49 back.",
    ],
    [
      "What happens after payment?",
      guided
        ? "We contact you to collect your CIS and bank statements. We prepare your return, go through the figures with you on a call and support you by message throughout. Then we walk you through submitting it to HMRC."
        : "You upload your statements. Our AI reads them and suggests which payments may count; you check its work and answer the return questions. We prepare your figures and online filing guide. You enter the figures on HMRC's website and submit the return yourself.",
    ],
    [
      "What documents will I need?",
      `PDF copies of your CIS and bank statements covering ${STATEMENT_PERIOD_LABEL}. Add credit card statements if you used a card for work costs. ${guided ? "If a contractor hasn't sent a CIS statement yet, we'll tell you what to ask them for." : "If a contractor has not sent a CIS statement yet, use your private return link when you have it; the document step needs at least one CIS statement."}`,
    ],
    [
      "How much of my time will it take?",
      guided
        ? "Most of the work is ours. You send us your statements, take a call to go through your figures, and submit the return with our help."
        : "The 30 minutes covers uploading ready statements and answering the return questions. Finding your PDFs, checking the prepared figures and filing on HMRC's website can take longer. Quibo does not promise to finish processing your return in 30 minutes.",
    ],
    [
      "Is my information secure?",
      <>
        {guided
          ? "We contact you after payment and explain how to send your statements."
          : "You upload PDFs through a private Quibo return link."}{" "}
        The files are kept in private storage and used to prepare your return.
        Our{" "}
        <Link className="underline underline-offset-4" href="/privacy">
          Privacy Policy
        </Link>{" "}
        explains how we use and share your information.
      </>,
    ],
    [
      "What if I’m not eligible or decide not to continue?",
      guided
        ? "If you're not eligible once we've seen your statements, we refund your full £149."
        : "If you're not eligible after uploading your bank statements and CIS statements, we refund your full £49.",
    ],
    [
      "What if HMRC refunds less than I paid Quibo?",
      `We refund your full ${price} if you're not eligible, or if HMRC pays you no refund or less than ${price}. This refunds Quibo's fee. It doesn't guarantee HMRC will approve your claim.`,
    ],
  ];

  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div className="bg-foreground px-4 py-2 text-center text-xs font-semibold text-background">
        {paidOffer
          ? "Stripe sandbox preview. Test cards only. The upfront and fee-back terms are still under review."
          : "Internal concept preview. No payment is taken here. The upfront and fee-back terms are not yet live."}
      </div>

      <Navbar ctaHref={checkoutHref} ctaLabel={ctaLabel} hideAccountLink />

      <section className="border-y border-border/20 bg-background">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 sm:py-16 lg:grid-cols-12 lg:gap-12 lg:py-20">
          <div className="text-center lg:col-span-6 lg:text-left">
            {/* A private token supplies a personal range; an untokenised visit
                keeps the illustrative marketing range. Neither is a promise. */}
            <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl xl:text-6xl">
              {estimate ? (
                <>
                  Your estimate is{" "}
                  <span className="bg-[image:var(--brand-gradient)] bg-clip-text text-transparent">
                    {formatGBP(estimate.low)} to {formatGBP(estimate.high)}.
                  </span>{" "}
                  {guided
                    ? "We'll do the work to get it back."
                    : "Let's get it back."}
                </>
              ) : (
                <>
                  Typical CIS tax refund estimate{" "}
                  <span className="block bg-[image:var(--brand-gradient)] bg-clip-text text-transparent">
                    {TYPICAL_REFUND_RANGE}
                  </span>
                </>
              )}
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground sm:text-xl lg:mx-0">
              {guided
                ? "Send us your CIS and bank statements and we do the rest. We prepare your 2025/26 return for you and support you by call and message until it's filed, all for £149."
                : "Upload your CIS and bank statements and answer a few questions. It takes about 30 minutes, and we prepare your 2025/26 return for £49."}
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start">
              <Button
                className="w-full sm:w-auto"
                render={<a href={checkoutHref} />}
                size="lg"
              >
                {ctaLabel}
              </Button>
              <Button
                className="w-full sm:w-auto"
                render={<a href="#offer" />}
                size="lg"
                variant="outline"
              >
                See what&apos;s included
                <ArrowRight aria-hidden className="size-4" />
              </Button>
            </div>
            <p className="mx-auto mt-5 max-w-xl text-sm leading-relaxed lg:mx-0">
              <strong>Full {price} back</strong> if you&apos;re not eligible or
              HMRC refunds you less than {price}.
            </p>
            {guided && (
              <p className="mx-auto mt-2 max-w-xl text-xs text-muted-foreground lg:mx-0">
                For self-employed people with CIS deductions in {TAX_YEAR}, not
                limited companies.
              </p>
            )}
          </div>
          <div className="lg:col-span-6">
            <div className="relative flex aspect-video items-end overflow-hidden rounded-2xl border border-border bg-foreground p-6 text-background sm:p-8">
              <Image
                alt=""
                className="object-cover opacity-30"
                fill
                priority
                sizes="(max-width: 1024px) 100vw, 50vw"
                src="/carpenter-at-work.jpg"
              />
              <div className="relative max-w-sm">
                <span className="rounded-full border border-background/40 px-3 py-1 text-xs font-bold uppercase tracking-widest">
                  Video coming soon
                </span>
                <p className="mt-4 text-2xl font-bold leading-tight">
                  See how Quibo gets your return ready.
                </p>
              </div>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">
              Video placeholder: illustrative stock photograph by Ron Lach via
              Pexels, not a Quibo customer.
            </p>
          </div>
        </div>
      </section>

      <section className="border-b border-border/20 bg-card px-5 py-14 sm:py-20">
        <div className="mx-auto max-w-5xl text-center">
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            The offer in numbers
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground">
            What you could get, what it takes and what you pay.
          </p>
          <div className="mt-10 grid gap-4 md:grid-cols-3 lg:gap-6">
            {[
              {
                figure: TYPICAL_REFUND_RANGE,
                title: "Typical refund estimate",
                detail:
                  "We calculate your exact figure from your statements. It depends on your individual circumstances.",
              },
              {
                figure: guided ? "Done for you" : "About 30 minutes",
                title: guided ? "We do the work" : "Your time, on average",
                detail: guided
                  ? "Send us your statements and we handle the rest, with support by call and message throughout."
                  : "The average time it takes to upload your statements and answer our questions. Finding your statements beforehand may add to that.",
              },
              {
                figure: "Full fee back",
                title: "If HMRC refunds less",
                detail: `We return your full ${price} fee if you're not eligible or HMRC pays you less than ${price}.`,
              },
            ].map(({ figure, title, detail }) => (
              <div
                className="rounded-2xl border border-border bg-muted/40 p-7 sm:p-9"
                key={title}
              >
                <p className="text-3xl font-bold tracking-tight sm:text-4xl">
                  {figure}
                </p>
                <h3 className="mt-3 text-lg font-semibold">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  {detail}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section
        className="border-b border-border/20 bg-background px-5 py-14 sm:py-20"
        id="offer"
      >
        <div className="mx-auto max-w-5xl text-center">
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            {guided
              ? "You send your statements. We do the rest."
              : "Less time on paperwork. A return prepared from your records."}
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground sm:text-xl">
            {guided
              ? "We collect your statements, prepare your return and support you by call and message until it's filed. You submit it to HMRC, and we walk you through that too."
              : "Our AI reads and organises your statements. You check the suggested figures and answer the return questions. Quibo prepares your return and guides you through filing it yourself."}
          </p>
          <div className="mt-10 grid gap-10 md:grid-cols-3 md:gap-8 lg:mt-14 lg:gap-12">
            {deliverables.map(({ icon: Icon, title, body }) => (
              <div key={title}>
                <span className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-primary/20">
                  <Icon aria-hidden className="size-7" />
                </span>
                <h3 className="mt-5 text-xl font-bold">{title}</h3>
                <p className="mx-auto mt-3 max-w-sm leading-relaxed text-muted-foreground">
                  {body}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="bg-card px-5 py-14 sm:py-20" id="pricing">
        <div className="mx-auto max-w-5xl">
          <div className="text-center">
            <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
              {guided
                ? "Your CIS return, done for you"
                : "Your CIS return, prepared for you"}
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground">
              {guided
                ? "For £149, we collect your statements, prepare your return and support you by call and message until it's filed."
                : "For £49, we prepare your return and show you how to file it with HMRC yourself."}
            </p>
          </div>
          <div className="mt-10 overflow-hidden rounded-3xl border border-border bg-card lg:grid lg:grid-cols-3">
            <div className="p-6 sm:p-8 lg:col-span-2">
              <h3 className="text-2xl font-bold">What {price} covers</h3>
              <p className="mt-2 text-muted-foreground">
                Your {TAX_YEAR} CIS return,{" "}
                {guided
                  ? "done for you from start to finish"
                  : "prepared from your records"}
                .
              </p>
              <ul className="mt-7 grid gap-4 sm:grid-cols-2">
                {(guided
                  ? [
                      "We contact you and collect your statements",
                      "Every payment read and sorted for you",
                      "Your return prepared and checked with you on a call",
                      "Support by call and message throughout",
                      "Step-by-step help filing with HMRC",
                    ]
                  : [
                      "A secure link to upload your statements",
                      "Every payment read and sorted for you",
                      "Your return figures, ready to check",
                      "Step-by-step help filing with HMRC",
                    ]
                ).map((item) => (
                  <li className="flex items-start gap-3" key={item}>
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-success/20">
                      <Check
                        aria-hidden
                        className="size-3 text-foreground"
                        strokeWidth={3}
                      />
                    </span>
                    <span className="leading-tight text-muted-foreground">
                      {item}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex flex-col justify-center border-t border-border bg-muted/40 p-6 text-center sm:p-8 lg:border-t-0 lg:border-l">
              <p className="text-5xl font-bold sm:text-6xl">{price}</p>
              <p className="mt-1 text-muted-foreground">
                one-off, paid upfront
              </p>
              <Button
                className="mt-6 h-12 w-full font-semibold"
                disabled={!paidOffer}
                render={
                  paidOffer ? (
                    // biome-ignore lint/a11y/useAnchorContent: Base UI merges the Button's visible label into this render target.
                    <a aria-label={ctaLabel} href={checkoutHref} />
                  ) : undefined
                }
                size="lg"
              >
                {ctaLabel}
              </Button>
              <p className="mt-3 text-xs text-muted-foreground">
                {paidOffer
                  ? "Secure Stripe test checkout. No real money is taken."
                  : "Checkout is disabled in this concept preview."}
              </p>
            </div>
          </div>
          {/* The HMRC-outcome fee refund is absent from live Terms and billing.
              Staging payment uses Stripe test mode while terms are reviewed. */}
          <div className="mt-6 rounded-2xl border border-primary/40 bg-primary/20 p-6 text-center sm:p-8">
            <p className="text-2xl font-bold">Your full {price} fee back</p>
            <p className="mx-auto mt-2 max-w-2xl text-muted-foreground">
              If you&apos;re not eligible, or HMRC refunds you nothing or less
              than {price}, we refund your full Quibo fee.
            </p>
          </div>
        </div>
      </section>

      <section className="border-border/20 bg-background border-t py-14">
        <div className="mx-auto max-w-3xl px-5">
          <h2 className="text-2xl font-bold sm:text-3xl">
            Questions before you pay
          </h2>
          <Accordion multiple={false} className="mt-7 space-y-3">
            {faqs.map(([question, answer], index) => (
              <AccordionItem
                className="rounded-2xl border bg-card px-5 last:border-b"
                key={question}
                value={`faq-${index}`}
              >
                <AccordionTrigger className="text-left text-base font-semibold hover:no-underline">
                  {question}
                </AccordionTrigger>
                <AccordionContent className="text-sm text-muted-foreground">
                  {answer}
                </AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </div>
      </section>

      <section className="bg-card px-5">
        <div className="mx-auto max-w-5xl py-16 text-center lg:py-24">
          <h2 className="mx-auto max-w-3xl text-2xl font-bold sm:text-3xl">
            {guided
              ? "If you don't claim it, HMRC keeps it."
              : "If you don't claim it, HMRC keeps it. Start your refund claim."}
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-muted-foreground">
            {guided
              ? "Send us your statements and we'll do the rest, with support by call and message until your return is filed. All for £149."
              : "Send your CIS and bank statements and answer a few questions, and we prepare your return for £49."}
          </p>
          <Button
            className="mt-8 h-12 px-7 font-semibold"
            render={<a href={checkoutHref} />}
            size="lg"
          >
            {ctaLabel}
          </Button>
          <p className="mt-3 text-xs text-muted-foreground">
            {paidOffer
              ? "Payment is collected through Stripe test checkout in this staging preview."
              : "Concept preview. Payment is disabled until the offer terms are confirmed."}
          </p>
        </div>
      </section>
      <div className="bg-background">
        <Footer showCancellationPolicy={false} />
      </div>
    </main>
  );
}
