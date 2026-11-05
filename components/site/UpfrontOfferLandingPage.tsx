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

type OfferKind = "return-preparation" | "guided";

const commonDeliverables = [
  {
    icon: Files,
    title: "Upload your statements",
    body: "Send your CIS and bank statement PDFs through your private case link. There is no need to type every payment into a spreadsheet.",
  },
  {
    icon: ListChecks,
    title: "AI helps sort the detail",
    body: "Quibo's AI reads your statements and suggests which payments may count. You answer the case questions and check its work.",
  },
];

const commonFaqs: [string, ReactNode][] = [
  [
    "What documents will I need?",
    `PDF copies of your CIS and bank statements covering ${STATEMENT_PERIOD_LABEL}. Add credit card statements if you used a card for work costs. If a contractor has not sent a CIS statement yet, return to your case link when you have it; the document step needs at least one CIS statement.`,
  ],
  [
    "How much of my time will it take?",
    "The 30 minutes covers uploading ready statements and answering the case questions. Finding your PDFs, checking the prepared figures and filing on HMRC's website can take longer. Quibo does not promise to finish processing your case in 30 minutes.",
  ],
  [
    "Is my information secure?",
    <>
      You upload PDFs through a private Quibo case link. The files are kept in
      private storage and used to prepare your case. Our{" "}
      <Link className="underline underline-offset-4" href="/privacy">
        Privacy Policy
      </Link>{" "}
      explains how we use and share your information.
    </>,
  ],
];

/** Local concept based on Grow's section sequence, adapted to Quibo's evidence. */
export function UpfrontOfferLandingPage({ offer }: { offer: OfferKind }) {
  const guided = offer === "guided";
  const price = guided ? "£199" : "£49";
  const deliverables = [
    ...commonDeliverables,
    {
      icon: FileCheck2,
      title: guided
        ? "Get help through to filing"
        : "Get your return ready to file",
      body: guided
        ? "We prepare your return, guide you through the whole process by call and message, and show you how to submit it yourself."
        : "We use the checked figures to prepare your return and show you how to submit it to HMRC yourself.",
    },
  ];
  const faqs: [string, ReactNode][] = [
    [
      "Why pay before sending documents?",
      `Your ${price} payment opens your case and covers Quibo's work before you upload your statements. It does not mean HMRC has approved a refund.`,
    ],
    [
      "What happens after payment?",
      guided
        ? "You upload your statements. Our AI reads them and suggests which payments may count; you check its work and answer the case questions. We prepare your figures and online filing guide, then guide you through the whole process with a call and messages. You enter the figures on HMRC's website and submit the return yourself."
        : "You upload your statements. Our AI reads them and suggests which payments may count; you check its work and answer the case questions. We prepare your figures and online filing guide. You enter the figures on HMRC's website and submit the return yourself.",
    ],
    ...commonFaqs,
    [
      "What if I’m not eligible or decide not to continue?",
      `This offer is for a supported ${TAX_YEAR} self-employed CIS case. The upfront ineligibility and cancellation terms are still being confirmed. No payment can be made on this preview.`,
    ],
    [
      "What if HMRC refunds less than I paid Quibo?",
      `We refund your full ${price} Quibo fee if HMRC pays you no refund or a refund smaller than ${price}. This is a refund of Quibo's fee; it does not guarantee that HMRC will approve your claim.`,
    ],
  ];

  return (
    <main className="min-h-dvh bg-background text-foreground">
      <div className="bg-foreground px-4 py-2 text-center text-xs font-semibold text-background">
        Internal concept preview. No payment is taken here. The upfront and
        fee-back terms are not yet live.
      </div>

      <Navbar ctaHref="#pricing" ctaLabel={`Pay ${price} to start`} />

      <section className="border-y border-border/20 bg-background">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-5 py-12 sm:py-16 lg:grid-cols-12 lg:gap-12 lg:py-20">
          <div className="text-center lg:col-span-6 lg:text-left">
            {/* This is the existing marketing range, not a measured average
                or a promise about this visitor's claim. */}
            <h1 className="text-4xl font-bold leading-tight tracking-tight sm:text-5xl xl:text-6xl">
              Typical CIS tax refund estimate{" "}
              <span className="block bg-[image:var(--brand-gradient)] bg-clip-text text-transparent">
                {TYPICAL_REFUND_RANGE}
              </span>
            </h1>
            <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-muted-foreground sm:text-xl lg:mx-0">
              Upload your CIS and bank statements and answer the questions in
              just 30 minutes. Our AI helps sort the detail, and we prepare your
              return.
              {guided
                ? " For £199, we guide you through the whole process."
                : " Start your case for £49."}
            </p>
            <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row lg:justify-start">
              <Button
                className="w-full sm:w-auto"
                render={<a href="#pricing" />}
                size="lg"
              >
                Pay {price} and start my case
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
              <strong>Full {price} fee refunded</strong> if HMRC refunds you
              less than {price}. Your actual tax refund depends on your case.
            </p>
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
                  "An illustrative range, not a measured customer average or a promise.",
              },
              {
                figure: "30 minutes",
                title: "To send your details",
                detail:
                  "For uploading ready statements and answering the questions; finding and filing may take longer.",
              },
              {
                figure: "Full fee back",
                title: "If HMRC refunds less",
                detail: `We return your full ${price} Quibo fee if HMRC pays you less than ${price}.`,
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
          <p className="mx-auto mt-6 max-w-2xl text-center text-xs text-muted-foreground">
            The refund range is an illustrative estimate, not a measured
            customer average. Your actual result depends on your records and
            HMRC&apos;s decision.
          </p>
        </div>
      </section>

      <section
        className="border-b border-border/20 bg-background px-5 py-14 sm:py-20"
        id="offer"
      >
        <div className="mx-auto max-w-5xl text-center">
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            Less time on paperwork. A return prepared from your records.
          </h2>
          <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground sm:text-xl">
            Our AI reads and organises your statements. You check the suggested
            figures and answer the case questions. Quibo prepares your return
            and guides you through filing it yourself.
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
              Your CIS return, prepared for you
            </h2>
            <p className="mx-auto mt-4 max-w-2xl text-lg text-muted-foreground">
              {guided
                ? "For £199, we prepare your return and guide you through the whole process by call and message. You submit it to HMRC yourself."
                : "For £49, we prepare your return and show you how to file it with HMRC yourself."}
            </p>
          </div>
          <div className="mt-10 overflow-hidden rounded-3xl border border-border bg-card lg:grid lg:grid-cols-3">
            <div className="p-6 sm:p-8 lg:col-span-2">
              <h3 className="text-2xl font-bold">What {price} covers</h3>
              <p className="mt-2 text-muted-foreground">
                Your {TAX_YEAR} CIS case, prepared from your records.
              </p>
              <ul className="mt-7 grid gap-4 sm:grid-cols-2">
                {[
                  "Private case link for your PDFs",
                  "AI-assisted CIS and bank statement processing",
                  "Case questions and prepared figures",
                  "Online guide for filing with HMRC",
                  ...(guided
                    ? [
                        "A call to guide you through your case",
                        "Messages to help you through the process",
                      ]
                    : []),
                ].map((item) => (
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
                disabled
                size="lg"
              >
                Pay {price} and start my case
              </Button>
              <p className="mt-3 text-xs text-muted-foreground">
                Checkout is disabled in this concept preview.
              </p>
            </div>
          </div>
          {/* The HMRC-outcome fee refund is absent from live Terms and billing.
              Keep checkout disabled until its terms and fulfilment are approved. */}
          <div className="mt-6 rounded-2xl border border-primary/40 bg-primary/20 p-6 text-center sm:p-8">
            <p className="text-2xl font-bold">Your full {price} fee back</p>
            <p className="mx-auto mt-2 max-w-2xl text-muted-foreground">
              If HMRC refunds you nothing, or less than {price}, we refund your
              full Quibo fee.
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
            Ready to start your CIS claim?
          </h2>
          <p className="mx-auto mt-5 max-w-2xl text-lg text-muted-foreground">
            Send your CIS and bank statements and answer the case questions.
            Quibo prepares your figures for you to check and file.
            {guided
              ? " We guide you through the whole process for £199."
              : " Get your return prepared for £49."}
          </p>
          <Button
            className="mt-8 h-12 px-7 font-semibold"
            render={<a href="#pricing" />}
            size="lg"
          >
            Pay {price} and start my case
          </Button>
          <p className="mt-3 text-xs text-muted-foreground">
            Concept preview. Payment is disabled until the offer terms are
            confirmed.
          </p>
        </div>
      </section>
      <div className="bg-background">
        <Footer showCancellationPolicy={false} />
      </div>
    </main>
  );
}
