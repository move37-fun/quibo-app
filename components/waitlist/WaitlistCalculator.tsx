"use client";

import { type FormEvent, useState } from "react";
import { CATCH_ALL_TRADE } from "@/config/trades";
import { type EstimateOutcome, estimateFrom } from "@/lib/calculator/resume";
import { formatGBP, parseMoney } from "@/lib/format";
import { WaitlistCapture } from "./WaitlistCapture";

type Step = "input" | "result" | "capture" | "done";

export function WaitlistCalculator() {
  const [step, setStep] = useState<Step>("input");
  const [monthly, setMonthly] = useState("");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [optional, setOptional] = useState({
    cis: "",
    materials: "",
    expenses: "",
    assetPurchases: "",
    assetDisposals: "",
  });
  const [outcome, setOutcome] = useState<EstimateOutcome>({ kind: "none" });
  const [error, setError] = useState("");

  function calculate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = parseMoney(monthly);
    if (parsed === null || parsed <= 0) {
      setError("Enter your average monthly pay after CIS.");
      return;
    }
    if (
      Object.values(optional).some(
        (value) =>
          value.trim() &&
          (parseMoney(value) === null || (parseMoney(value) ?? 0) < 0),
      )
    ) {
      setError("Check your optional figures and try again.");
      return;
    }
    const result = estimateFrom(
      { monthlyPay: monthly, ...optional },
      { trade: CATCH_ALL_TRADE.id },
    );
    setOutcome(result);
    setError("");
    setStep("result");
  }

  if (step === "done")
    return (
      <div role="status" className="space-y-4 py-4 text-center">
        <div
          aria-hidden
          className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary/20 text-2xl"
        >
          ✓
        </div>
        <h2 className="text-2xl font-semibold tracking-tight">
          You're on the waitlist
        </h2>
        <p className="mx-auto max-w-md text-muted-foreground">
          We'll send your private link by WhatsApp when Quibo is ready. Your 50%
          offer will apply to the launch price once pricing is announced.
        </p>
      </div>
    );

  if (step === "capture")
    return (
      <WaitlistCapture
        monthlyPay={parseMoney(monthly) ?? 0}
        estimateInputs={Object.fromEntries(
          Object.entries(optional)
            .filter(([, value]) => value.trim())
            .map(([key, value]) => [key, parseMoney(value)]),
        )}
        onBack={() => setStep("result")}
        onDone={() => setStep("done")}
      />
    );

  if (step === "result") {
    if (outcome.kind === "vat")
      return (
        <div className="space-y-4">
          <h2 className="text-2xl font-semibold">
            We need to check your situation
          </h2>
          <p>
            Your annual income may be above the VAT threshold, so this quick
            estimate cannot give you a reliable range.
          </p>
          <button
            type="button"
            onClick={() => setStep("input")}
            className="font-medium underline"
          >
            Change my figure
          </button>
        </div>
      );
    if (outcome.kind === "region")
      return (
        <div className="space-y-4">
          <h2 className="text-2xl font-semibold">
            We cannot estimate this region yet
          </h2>
          <button
            type="button"
            onClick={() => setStep("input")}
            className="font-medium underline"
          >
            Change my figure
          </button>
        </div>
      );
    if (outcome.kind === "estimate")
      return (
        <div className="space-y-5 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Your free estimate
          </p>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            {formatGBP(outcome.estimate.low)} –{" "}
            {formatGBP(outcome.estimate.high)}
          </h2>
          <p className="text-sm text-muted-foreground">
            Estimate: confirm before you file.
          </p>
          <p className="text-sm leading-relaxed text-muted-foreground">
            Based on £{(parseMoney(monthly) ?? 0).toLocaleString("en-GB")} a
            month after CIS. Your actual refund depends on your income and
            allowable costs.
          </p>
          <button
            type="button"
            onClick={() => setStep("capture")}
            className="flex h-12 w-full items-center justify-center rounded-lg bg-primary px-5 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Join the waitlist
          </button>
          <button
            type="button"
            onClick={() => {
              setShowAdvanced(true);
              setStep("input");
            }}
            className="text-sm font-medium underline underline-offset-4"
          >
            Edit my numbers
          </button>
        </div>
      );
  }

  return (
    <form onSubmit={calculate} className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
          Start with one question
        </p>
        <h2 className="mt-1 text-2xl font-semibold tracking-tight">
          Check your CIS refund estimate
        </h2>
      </div>
      <label htmlFor="waitlist-monthly" className="block text-sm font-medium">
        What's your average monthly pay?
      </label>
      <div className="flex h-14 items-center rounded-lg border border-input bg-background px-4 focus-within:ring-2 focus-within:ring-ring">
        <span
          aria-hidden
          className="text-lg font-semibold text-muted-foreground"
        >
          £
        </span>
        <input
          id="waitlist-monthly"
          required
          inputMode="decimal"
          autoComplete="off"
          placeholder="e.g. 3,000"
          value={monthly}
          onChange={(event) => setMonthly(event.target.value)}
          className="h-full w-full bg-transparent px-2 text-lg outline-none"
          aria-describedby="waitlist-monthly-hint"
        />
      </div>
      <p id="waitlist-monthly-hint" className="text-sm text-muted-foreground">
        What actually lands in your bank, after CIS comes off
      </p>
      {showAdvanced && (
        <fieldset className="space-y-4 rounded-lg border border-border bg-muted/30 p-4">
          <legend className="px-1 text-sm font-semibold">
            Your own figures (optional)
          </legend>
          <p className="text-xs text-muted-foreground">
            Anything you leave blank is estimated from trade averages. Assets
            are recorded but do not change this estimate.
          </p>
          {(
            [
              [
                "cis",
                "CIS tax already deducted",
                "We assume 20% if left blank.",
              ],
              [
                "materials",
                "Materials shown on your CIS statements",
                "This identifies the labour CIS was charged on, not an expense.",
              ],
              [
                "expenses",
                "Your yearly expenses",
                "Include materials you bought and keep the invoices.",
              ],
              [
                "assetPurchases",
                "Assets bought this year: van, large tools (optional)",
                "Recorded for review, not used in this estimate.",
              ],
              [
                "assetDisposals",
                "Assets sold this year (optional)",
                "Recorded for review, not used in this estimate.",
              ],
            ] as const
          ).map(([key, label, hint]) => (
            <div key={key}>
              <label
                htmlFor={`waitlist-${key}`}
                className="block text-sm font-medium"
              >
                {label}
              </label>
              <input
                id={`waitlist-${key}`}
                inputMode="decimal"
                value={optional[key]}
                onChange={(event) =>
                  setOptional((current) => ({
                    ...current,
                    [key]: event.target.value,
                  }))
                }
                className="mt-1 block h-11 w-full rounded-lg border border-input bg-background px-3 text-base outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <p className="mt-1 text-xs font-normal text-muted-foreground">
                {hint}
              </p>
            </div>
          ))}
        </fieldset>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <button
        type="submit"
        className="flex h-12 w-full items-center justify-center rounded-lg bg-primary px-5 text-base font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        {showAdvanced ? "Update my estimate" : "See my estimate"}
      </button>
      <p className="text-center text-xs text-muted-foreground">
        No sign-up needed to see your estimate.
      </p>
    </form>
  );
}
