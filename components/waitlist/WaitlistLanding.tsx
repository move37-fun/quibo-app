import { PageView } from "@/components/analytics/PageView";
import { CATCH_ALL_TRADE } from "@/config/trades";
import { WaitlistCalculator } from "./WaitlistCalculator";

const faqs = [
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

export function WaitlistLanding() {
  return (
    <main id="top" className="min-h-dvh bg-background text-foreground">
      <PageView product={CATCH_ALL_TRADE.id} source="waitlist" />
      <header className="border-b border-border/70 bg-background/95">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5 sm:px-8">
          <a
            href="/"
            aria-label="Quibo home"
            className="flex items-center gap-2 text-lg font-bold tracking-tight"
          >
            {/* biome-ignore lint/performance/noImgElement: fixed-size local SVG, matching the existing site brandmark */}
            <img src="/brandmark.svg" alt="" className="h-8 w-8" />
            Quibo
          </a>
          <a
            href="#estimate"
            className="text-sm font-semibold underline decoration-primary decoration-2 underline-offset-4"
          >
            Get early access
          </a>
        </div>
      </header>

      <section className="relative overflow-hidden border-b border-border/70 bg-primary/5 px-5 pt-14 pb-16 sm:px-8 sm:pt-20 sm:pb-24">
        <div
          aria-hidden
          className="pointer-events-none absolute top-0 right-0 h-64 w-64 rounded-full bg-primary/15 blur-3xl"
        />
        <div className="relative mx-auto max-w-5xl">
          <div className="mx-auto max-w-3xl text-center">
            <p className="inline-flex rounded-full border border-primary/30 bg-primary/10 px-4 py-2 text-xs font-bold uppercase tracking-[0.18em]">
              Built for CIS subcontractors
            </p>
            <h1 className="mt-7 text-4xl font-bold leading-tight tracking-tight sm:text-6xl">
              Your refund, worked out.{" "}
              <span className="text-primary">Your place, saved.</span>
            </h1>
            <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-muted-foreground sm:text-xl">
              See a free estimate in seconds, then join the waitlist and get{" "}
              <strong className="font-semibold text-foreground">
                50% off the launch price once pricing is announced.
              </strong>
            </p>
          </div>
          <div
            id="estimate"
            className="mx-auto mt-10 max-w-xl scroll-mt-6 rounded-2xl border border-border bg-card p-5 shadow-lg shadow-foreground/5 sm:p-8"
          >
            <WaitlistCalculator />
          </div>
          <p className="mt-5 text-center text-sm text-muted-foreground">
            Free estimate · No card required · Private access link at launch
          </p>
        </div>
      </section>

      <section
        className="mx-auto max-w-6xl px-5 py-16 sm:px-8 sm:py-20"
        aria-labelledby="how-heading"
      >
        <div className="max-w-2xl">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-muted-foreground">
            Simple from the start
          </p>
          <h2
            id="how-heading"
            className="mt-3 text-3xl font-bold tracking-tight sm:text-4xl"
          >
            How early access works
          </h2>
        </div>
        <ol className="mt-9 grid gap-5 md:grid-cols-3">
          {[
            [
              "01",
              "Check your estimate",
              "Tell us what usually lands in your bank each month after CIS.",
            ],
            [
              "02",
              "Join the waitlist",
              "Leave your details to keep the 50% launch-price offer.",
            ],
            [
              "03",
              "Get your private link",
              "We'll send it by WhatsApp when the product is ready.",
            ],
          ].map(([number, title, body]) => (
            <li key={number} className="border-t-2 border-primary pt-5">
              <span className="text-sm font-bold text-muted-foreground">
                {number}
              </span>
              <h3 className="mt-4 text-xl font-semibold">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                {body}
              </p>
            </li>
          ))}
        </ol>
      </section>

      <section
        className="border-t border-border bg-muted/40 px-5 py-16 sm:px-8 sm:py-20"
        aria-labelledby="faq-heading"
      >
        <div className="mx-auto max-w-3xl">
          <h2
            id="faq-heading"
            className="text-3xl font-bold tracking-tight sm:text-4xl"
          >
            Good to know
          </h2>
          <div className="mt-8 divide-y divide-border">
            {faqs.map((faq) => (
              <details key={faq.question} className="group py-5">
                <summary className="cursor-pointer list-none pr-8 text-lg font-semibold marker:hidden">
                  {faq.question}
                </summary>
                <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                  {faq.answer}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <footer className="border-t border-border px-5 py-8 text-sm text-muted-foreground sm:px-8">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} Quibo. A product of Allen Living
            Limited.
          </p>
          <nav aria-label="Legal" className="flex gap-5">
            <a href="/privacy" className="underline underline-offset-4">
              Privacy
            </a>
            <a href="/cookie-policy" className="underline underline-offset-4">
              Cookies
            </a>
          </nav>
        </div>
      </footer>
    </main>
  );
}
