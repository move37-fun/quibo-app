/** Section 8 — How it works. FIXED.
 *  The four-step self-serve journey, in plain English. */

// Plain apostrophes are fine here: these are string DATA rendered via {step.body},
// not literal JSX text (which is what react/no-unescaped-entities flags).
const STEPS = [
  {
    title: "Check your number",
    // Describes the ONE question the calculator now asks. It said "what you were
    // paid before deductions" until 2026-09-03, which was the old annual question —
    // and this copy renders on every pSEO trade and town page, i.e. exactly where
    // the ads land, so leaving it would have told a subbie to look up a year's
    // figure on the page whose whole job is to ask for one month's.
    body: "Tell us what you usually get paid a month and see what you could be owed: free, in about a minute, no sign-up to see your estimate.",
  },
  {
    title: "Sign up free",
    body: "Like your number? Leave your details and we'll set you up. No card, no commitment. Checking your estimate is free, and you only pay if we prepare your return.",
  },
  {
    title: "Upload your statements",
    // See the note in app/page.tsx: both claims are "coming soon" until AI_PARSE_ENABLED
    // ships on in production. Re-split only alongside that PR — this copy renders on
    // every pSEO trade and town page, so an over-claim here is wide.
    body: "Send us your bank statements and our AI will read every transaction to find the expenses you can claim. Both the AI review and a one-tap UK Open Banking connection are coming soon.",
  },
  {
    title: "Refund to your account",
    body: "You file your own claim and HMRC pays the refund straight into your account. We charge a fixed fee when we hand you the finished return, never a cut of your refund.",
  },
];

export function HowItWorks({
  title = "How it works",
  intro = "You stay in control the whole way: we do the digging and the paperwork, you file your own claim.",
  steps = STEPS,
}: {
  title?: string;
  intro?: string;
  steps?: ReadonlyArray<{ title: string; body: string }>;
}) {
  return (
    <section className="border-border bg-card/40 border-t">
      <div className="mx-auto w-full max-w-3xl px-5 py-14">
        <h2 className="text-2xl font-bold sm:text-3xl">{title}</h2>
        <p className="text-muted-foreground mt-2">{intro}</p>

        <ol
          className={
            steps.length === 3
              ? "mt-8 grid gap-4 sm:grid-cols-3"
              : "mt-8 grid gap-4 sm:grid-cols-2"
          }
        >
          {steps.map((step, i) => (
            <li
              key={step.title}
              className="border-border bg-card rounded-3xl border p-6 shadow-sm shadow-black/5"
            >
              <span className="tb-mark flex h-9 w-9 items-center justify-center rounded-full text-sm font-bold">
                {i + 1}
              </span>
              <h3 className="mt-4 text-lg font-semibold">{step.title}</h3>
              <p className="text-muted-foreground mt-2 text-sm">{step.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
