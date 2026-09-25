"use client";

import { useRef, useState } from "react";
import { VatGateStep } from "@/components/calculator/steps/VatGateStep";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { TAX_YEAR } from "@/config/tax-rates";
import {
  declaredEstimateFrom,
  type SavedEstimateInputs,
} from "@/lib/estimate/declared-estimate";
import { formatGBP, parseMoney } from "@/lib/format";

/**
 * The estimate a subbie sees when they follow their WhatsApp link, prefilled from the
 * monthly pay they declared on the Facebook form.
 *
 * ⚠️ A CLIENT COMPONENT THAT IS STILL SERVER-RENDERED, and that is the whole reason it
 * is shaped this way. `declaredEstimateFrom` is called DURING RENDER rather than in an
 * effect, so the figure is in the HTML the phone receives — Rich's one requirement for
 * this page is that they see the money immediately ("they need to see that two to three
 * grand before they upload the CIS statements"), and a range that appears after
 * hydration is not that on a bad connection. Putting the call in a `useEffect` would
 * break that silently, with everything still working on a fast laptop.
 *
 * It is a client component only so the figure stays CORRECTABLE: whoever typed their
 * earnings into Facebook did it days earlier, in a hurry, and a wrong number they cannot
 * touch is worse than no number — they would simply disbelieve the page. Editing
 * recomputes through the same function, so the first paint and every keystroke after it
 * are the same arithmetic.
 *
 * IT DELIBERATELY DOES NOT REUSE `ResultStep`. That component takes a `Trade` (headline,
 * accent, photo) which a Facebook lead has never chosen, and its call to action means
 * "capture this lead" — a lead that already exists here. Fabricating a trade to reuse it
 * would put a trade's name on a page that never asked, and repurposing its buttons would
 * make them lie. `VatGateStep` IS reused, because that copy is a regulated refusal
 * offering a human and must not be re-authored per surface.
 *
 * NOTHING HERE PERSISTS ANYTHING. A corrected figure lives in this component's state and
 * nowhere else: `leads.declared_monthly_pay` is the evidence for the number we advertised
 * at this person, so overwriting it would destroy the record of what we claimed. It is
 * also why there is no fetch on this page at all.
 */
function EstimatePanel({
  initialMonthlyPay,
  initialInputs,
  uploadHref,
}: {
  /**
   * The declared figure as a plain string ("3000"), or "" when the form never asked.
   * A string because that is how every money field in the app is held — `parseMoney`
   * is the single source of truth for what a valid figure is, and nothing upstream of
   * it should be parsing.
   */
  initialMonthlyPay: string;
  initialInputs?: SavedEstimateInputs | null;
  /** Where the subbie goes next: the upload page on the same token. */
  uploadHref: string;
}) {
  const [monthlyPay, setMonthlyPay] = useState(initialMonthlyPay);
  const outcome = declaredEstimateFrom(monthlyPay, initialInputs ?? undefined);

  // The field starts hidden when we already have a figure, so the money is the first
  // thing on the page rather than a form. With no figure there is nothing to show and
  // the question IS the page, so it starts open.
  const [fieldOpen, setFieldOpen] = useState(initialMonthlyPay === "");
  const inputRef = useRef<HTMLInputElement>(null);

  // Open the field and put the cursor in it. Reached from the "that's not what I get
  // paid" link and from the VAT gate's own "edit my numbers" button, so a subbie who
  // lands on a refusal caused by a mistyped figure can fix it rather than dead-end.
  const revealField = () => {
    setFieldOpen(true);
    // After the state flush, so the input exists to focus.
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const monthly = parseMoney(monthlyPay);

  return (
    <div>
      {outcome.kind === "estimate" && (
        <div>
          <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
            {outcome.estimate.disclaimer}
          </span>

          {outcome.estimate.noRefundDue ? (
            // Never render a negative or a zero as though it were a refund. The maths
            // says the CIS withheld does not exceed the tax due, which for someone we
            // invited by WhatsApp needs saying plainly rather than shown as "£0".
            <>
              <h1 className="mt-2 text-2xl font-bold">
                On these numbers, there&rsquo;s no refund showing
              </h1>
              <p className="text-muted-foreground mt-2 text-sm">
                That usually means the figure we have for you isn&rsquo;t quite
                right, or your expenses are higher than the average we assumed.
                Check the number below, or send your statements over and
                we&rsquo;ll work from the real ones.
              </p>
            </>
          ) : (
            <>
              <h1 className="mt-2 text-4xl font-bold sm:text-5xl">
                {formatGBP(outcome.estimate.low)} –{" "}
                {formatGBP(outcome.estimate.high)}
              </h1>
              <p className="text-muted-foreground mt-2 text-sm">
                That&rsquo;s our estimate of what HMRC owes you for {TAX_YEAR},
                based on the {formatGBP(monthly ?? 0)} a month you told us
                about.
              </p>
            </>
          )}

          {/* THE DERIVED YEAR, STATED. The engine works on the year's pay before CIS,
              which is a figure the subbie never gave us — we grossed their monthly
              take-home up to it. An unexplained £45,000 against a remembered "£3,000"
              reads as us having got it wrong, and this page's entire job is to be
              believed. ResultStep shows it for the same reason. */}
          <p className="text-muted-foreground mt-4 text-xs">
            We worked that out from{" "}
            {formatGBP(outcome.estimate.breakdown.totalPaidBeforeDeductions)} of
            pay across the year before CIS came off, with{" "}
            {formatGBP(outcome.estimate.breakdown.expenses)} of expenses
            assumed: the average for someone in your line of work. Your real
            statements will change it.
          </p>

          {/* `render`, not `asChild` — this repo is on shadcn/ui base-nova over Base UI,
              whose polymorphism prop is `render`. `asChild` is Radix's and silently does
              nothing here. */}
          <Button className="mt-6 w-full" render={<a href={uploadHref} />}>
            Send your statements and get the exact figure
          </Button>

          {/* THE ACCOUNT MOMENT (campaign-3 decision 4). Rich's abandonment worry was
              that nobody ever logs in, so "if I come back will this still be there?"
              has no answer on screen — and half an hour of uploading is exactly what
              someone won't risk twice. The account already exists, so this TELLS them
              rather than asking them to sign up.

              BOTH CAPTURE PATHS NOW CREATE IT, so do not read the claim as naming a
              path. `createCustomerAccount` used to have a single call site — the
              Facebook lead-form intake (lib/lead-form/intake.ts), which is how this
              page's visitors are invited (its WhatsApp link, chosen there by whether a
              monthly pay was declared). Since 7 Sep 2026 the calculator's own web
              capture provisions the account too, after the insert
              (lib/leads/provision.ts, from app/api/leads). The sentence below stays
              true either way — and it has to, because the tokens are interchangeable:
              nothing links a web capture here, but a web-minted token resolves on this
              page perfectly well, with `declared` simply null.

              EVERY CLAIM HERE IS SCOPED TO SOMETHING DURABLE, and the scoping is the
              point. The link is real: UPLOAD_TOKEN_TTL_HOURS is 2160h / 90 days
              (config/uploads.ts). What is NOT durable is a figure corrected on this
              page — the module doc above is explicit that nothing here persists, since
              `leads.declared_monthly_pay` is the evidence of what we advertised. So the
              promise names the link and the documents, never "your progress", which
              would quietly claim the typed number comes back too.

              IT ALSO DOES NOT MENTION EMAIL. Rich asked for "we've sent you an email
              with login" (00:40:12), and no email is sent at intake — a magic link
              minted here would be dead anyway, since mailer_otp_exp is 3600s (CONFIRMED
              on both projects, 2026-09-03). The junk-folder line belongs where mail is
              actually sent: NextStepsPanel, after "See my refund". */}
          <p className="text-muted-foreground mt-4 text-center text-xs">
            No password needed: your account&rsquo;s already set up, and this
            link stays live for 90 days. Anything you send us is saved against
            your claim, so you can stop and pick it up later.
          </p>
        </div>
      )}

      {/* Reused verbatim, not re-authored: this is a regulated refusal that offers a
          human, and it must read identically wherever the threshold is crossed. It is
          reachable here — £6,000 a month grosses up to the £90k threshold. */}
      {outcome.kind === "vat" && <VatGateStep onEdit={revealField} />}

      {/* UNREACHABLE TODAY AND HANDLED ANYWAY. No region is asked on the estimate
          (campaign-3 decision 2), so `estimateFrom` always sees the rest-of-UK default
          and never returns this. Left as a real branch rather than a thrown error
          because the day a region question comes back is not the day to discover this
          page dropped the refusal on the floor — and a Scottish subbie shown an rUK
          figure is exactly the silent wrong answer the gate exists to prevent. */}
      {outcome.kind === "region" && (
        <div>
          <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
            Not yet
          </span>
          <h1 className="mt-2 text-2xl font-bold">
            We can&rsquo;t do Scotland yet
          </h1>
          <p className="text-muted-foreground mt-2 text-sm">
            Scotland sets its own income tax bands, so we&rsquo;d only be
            guessing at your refund. Right now we cover England, Wales and
            Northern Ireland.
          </p>
        </div>
      )}

      {outcome.kind === "none" && (
        <div>
          <span className="text-muted-foreground text-xs font-semibold uppercase tracking-widest">
            One question
          </span>
          <h1 className="mt-2 text-2xl font-bold">
            Let&rsquo;s work out what you&rsquo;re owed
          </h1>
          <p className="text-muted-foreground mt-2 text-sm">
            Tell us roughly what you get paid a month and we&rsquo;ll show you
            an estimate straight away.
          </p>
        </div>
      )}

      {fieldOpen ? (
        <div className="mt-6">
          {/* Label and hint are InputStep's, word for word. The hint is load-bearing:
              the whole estimate hangs on reading this the way the subbie does — the
              amount that LANDS, after the contractor has taken CIS off. A subbie who
              answers with their gross invoice gets a figure grossed up twice. */}
          <label
            className="text-sm font-semibold"
            htmlFor="estimate-monthly-pay"
          >
            What&apos;s your average monthly pay?
          </label>
          <p className="text-muted-foreground mt-1 text-sm">
            What actually lands in your bank, after CIS comes off
          </p>
          <Input
            id="estimate-monthly-pay"
            ref={inputRef}
            inputMode="decimal"
            placeholder="e.g. 3,000"
            value={monthlyPay}
            onChange={(e) => setMonthlyPay(e.target.value)}
            className="mt-2"
          />
        </div>
      ) : (
        <Button
          variant="subtle-link"
          onClick={revealField}
          className="mt-3 w-full"
        >
          That&rsquo;s not what I get paid
        </Button>
      )}

      <p className="text-muted-foreground mt-6 text-center text-xs">
        Not a guarantee. You can also claim free at gov.uk.
      </p>
    </div>
  );
}

export { EstimatePanel };
