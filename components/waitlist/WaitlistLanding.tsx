import { PageView } from "@/components/analytics/PageView";
import { FaqSection } from "@/components/pseo/FaqSection";
import { HowItWorks } from "@/components/pseo/HowItWorks";
import { Footer } from "@/components/site/Footer";
import { Navbar } from "@/components/site/Navbar";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { CATCH_ALL_TRADE } from "@/config/trades";
import type { TradeFaq } from "@/lib/content/types";
import { WaitlistCalculator } from "./WaitlistCalculator";

const FAQS: TradeFaq[] = [
  {
    question: "When will I get my 50% discount?",
    answer:
      "Your waitlist offer is 50% off the launch price once pricing is announced. We have not set that price yet. Joining is free and you will not be charged now.",
  },
  {
    question: "What does the refund estimate mean?",
    answer:
      "It is a conservative range based on your average monthly pay after CIS and typical costs. Your final figure depends on your own records. Confirm the details before you file.",
  },
  {
    question: "How will I get access?",
    answer:
      "When Quibo is ready, we will send your private link by WhatsApp to the number you give us. You can use it to continue your calculator journey and prepare your claim.",
  },
  {
    question: "Can I claim directly without Quibo?",
    answer:
      "Yes. You can claim a CIS tax refund yourself for free through HMRC. Quibo helps you work out the figures and prepare the paperwork.",
  },
];

const STEPS = [
  {
    title: "Check your estimate",
    body: "Tell us what usually lands in your bank each month after CIS.",
  },
  {
    title: "Join the waitlist",
    body: "Leave your details to keep the 50% launch price offer.",
  },
  {
    title: "Get your private link",
    body: "We'll send it by WhatsApp when Quibo is ready.",
  },
];

export function WaitlistLanding() {
  return (
    <main className="relative min-h-dvh overflow-hidden">
      <div
        aria-hidden
        className="tb-glow pointer-events-none absolute inset-x-0 top-0 h-[540px]"
      />
      <PageView product={CATCH_ALL_TRADE.id} source="waitlist" />
      <Navbar waitlist />

      <section className="relative">
        <div className="relative mx-auto w-full max-w-3xl px-5 pt-10 pb-4 text-center sm:pt-16">
          <Badge
            variant="outline"
            className="border-primary/30 bg-primary/10 px-3 py-1 text-xs font-semibold uppercase tracking-widest"
          >
            CIS Refund
          </Badge>
          <h1 className="mx-auto mt-6 max-w-2xl text-4xl font-bold sm:text-6xl">
            Your refund, worked out. Your place, saved.
          </h1>
          <p className="text-muted-foreground border-border bg-card/60 mx-auto mt-6 inline-block rounded-3xl border px-5 py-3 text-sm">
            See your free estimate, then get 50% off the launch price once
            pricing is announced.
          </p>
        </div>
      </section>

      <section
        id="estimate"
        className="relative mx-auto w-full max-w-3xl scroll-mt-6 px-5 pt-5 pb-14"
      >
        <Card className="gap-0 rounded-3xl p-5 shadow-xl shadow-black/10 sm:p-6">
          <WaitlistCalculator />
        </Card>
        <p className="text-muted-foreground mt-4 text-center text-xs">
          Free estimate · No card required · Private access link at launch
        </p>
      </section>

      <HowItWorks
        title="How early access works"
        intro="Check your number today. We will send your private link when Quibo is ready."
        steps={STEPS}
      />
      <div id="faq" className="border-border border-t">
        <FaqSection faqs={FAQS} />
      </div>
      <Footer waitlist />
    </main>
  );
}
