"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Check } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { InputStep } from "@/components/calculator/steps/InputStep";
import { Button } from "@/components/ui/button";
import { CATCH_ALL_TRADE } from "@/config/trades";
import { type InputValues, inputSchema } from "@/lib/calculator/input-schema";
import { type EstimateOutcome, estimateFrom } from "@/lib/calculator/resume";
import { formatGBP, parseMoney } from "@/lib/format";
import { WaitlistCapture } from "./WaitlistCapture";

type Step = "input" | "result" | "capture" | "done";

export function WaitlistCalculator() {
  const form = useForm<InputValues>({
    resolver: zodResolver(inputSchema),
    defaultValues: {
      monthlyPay: "",
      cis: "",
      materials: "",
      expenses: "",
      assetPurchases: "",
      assetDisposals: "",
    },
  });
  const [step, setStep] = useState<Step>("input");
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [submitted, setSubmitted] = useState<InputValues | null>(null);
  const [outcome, setOutcome] = useState<EstimateOutcome>({ kind: "none" });

  function calculate(values: InputValues) {
    setSubmitted(values);
    setOutcome(estimateFrom(values, { trade: CATCH_ALL_TRADE.id }));
    setStep("result");
  }

  if (step === "done")
    return (
      <div role="status" className="space-y-4 py-4 text-center">
        <div className="tb-mark mx-auto flex h-12 w-12 items-center justify-center rounded-full">
          <Check aria-hidden="true" className="h-6 w-6" />
        </div>
        <h2 className="text-2xl font-bold">You're on the waitlist</h2>
        <p className="mx-auto max-w-md text-muted-foreground">
          We'll send your private link by WhatsApp when Quibo is ready. Your 50%
          offer will apply to the launch price once pricing is announced.
        </p>
      </div>
    );

  if (step === "capture" && submitted)
    return (
      <WaitlistCapture
        monthlyPay={parseMoney(submitted.monthlyPay) ?? 0}
        estimateInputs={Object.fromEntries(
          (
            [
              "cis",
              "materials",
              "expenses",
              "assetPurchases",
              "assetDisposals",
            ] as const
          )
            .filter((key) => submitted[key].trim())
            .map((key) => [key, parseMoney(submitted[key]) ?? 0]),
        )}
        onBack={() => setStep("result")}
        onDone={() => setStep("done")}
      />
    );

  if (step === "result") {
    if (outcome.kind === "vat" || outcome.kind === "region")
      return (
        <div className="space-y-4">
          <h2 className="text-2xl font-bold">
            {outcome.kind === "vat"
              ? "We need to check your situation"
              : "We cannot estimate this region yet"}
          </h2>
          {outcome.kind === "vat" && (
            <p className="text-muted-foreground">
              Your annual income may be above the VAT threshold, so this quick
              estimate cannot give you a reliable range.
            </p>
          )}
          <Button
            type="button"
            variant="subtle-link"
            onClick={() => setStep("input")}
          >
            Change my figure
          </Button>
        </div>
      );
    if (outcome.kind === "estimate")
      return (
        <div className="space-y-5 text-center">
          <p className="text-muted-foreground text-sm font-semibold">
            Your free estimate
          </p>
          <h2 className="text-3xl font-bold tracking-tight sm:text-4xl">
            {formatGBP(outcome.estimate.low)} –{" "}
            {formatGBP(outcome.estimate.high)}
          </h2>
          <p className="text-sm text-muted-foreground">
            Estimate: confirm before you file.
          </p>
          <p className="text-sm text-muted-foreground">
            Based on £
            {(parseMoney(submitted?.monthlyPay ?? "") ?? 0).toLocaleString(
              "en-GB",
            )}{" "}
            a month after CIS. Your actual refund depends on your income and
            allowable costs.
          </p>
          <Button
            type="button"
            className="w-full"
            onClick={() => setStep("capture")}
          >
            Join the waitlist
          </Button>
          <Button
            type="button"
            variant="subtle-link"
            onClick={() => {
              setShowAdvanced(true);
              setStep("input");
            }}
          >
            Edit my numbers
          </Button>
        </div>
      );
  }

  return (
    <InputStep
      form={form}
      onSubmit={calculate}
      showAdvanced={showAdvanced}
      setShowAdvanced={setShowAdvanced}
      trade={CATCH_ALL_TRADE}
    />
  );
}
