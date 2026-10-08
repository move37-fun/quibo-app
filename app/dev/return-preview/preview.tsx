"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ReturnCloseBody } from "@/components/upload/ReturnCloseBody";
import { formCalculationExplanation } from "@/lib/filing/form-calculation-explanation";
import { demoAnswers, demoApplied, demoResult } from "./fixture";

/** Exercise the production close with a local transport, without Stripe or case data. */
export function ReturnPreviewFixture() {
  const [mode, setMode] = useState<"ready" | "pending" | "paid" | "declined">(
    "ready",
  );
  useEffect(() => {
    const original = window.fetch;
    window.fetch = async (input, init) => {
      // The fixture never writes a declaration against a real case.
      if (input === "/api/return-declaration")
        return new Response(
          JSON.stringify({ ok: true, id: "development-declaration" }),
          { status: 201 },
        );
      if (input === "/api/dashboard/authorize")
        return new Response(
          JSON.stringify({
            ok: true,
            charge: mode === "declined" ? "failed" : "succeeded",
            feePence: 9900,
          }),
          { status: 201 },
        );
      if (input === "/api/prepared-return?format=pdf")
        return original("/dev/return-preview/pdf");
      // Block all real billing requests, including replacement-card setup.
      if (String(input).startsWith("/api/billing/"))
        return new Response(
          JSON.stringify({
            error: "No real payment is available in this fixture.",
          }),
          { status: 403 },
        );
      return original(input, init);
    };
    return () => {
      window.fetch = original;
    };
  }, [mode]);
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-4 py-8">
      <div className="space-y-3 rounded-xl border border-border bg-muted p-4">
        <p className="text-sm font-medium">
          Development fixture: fabricated figures, no real payment.
        </p>
        <div className="flex flex-wrap gap-2">
          {(["ready", "pending", "paid", "declined"] as const).map((value) => (
            <Button
              key={value}
              variant="outline"
              onClick={() => setMode(value)}
            >
              {value}
            </Button>
          ))}
        </div>
      </div>
      <ReturnCloseBody
        key={mode}
        ownership={{ kind: "token", token: "development-fixture" }}
        result={demoResult}
        applied={demoApplied}
        flags={[]}
        needsCard={false}
        feePence={9900}
        alreadyAuthorized={mode === "paid" || mode === "pending"}
        initialPaymentState={
          mode === "paid"
            ? "ready"
            : mode === "pending"
              ? "payment_pending"
              : "card_required"
        }
        reviewHref="/dev/questions-preview"
        calculationRows={formCalculationExplanation(
          demoResult,
          "rest_of_uk",
          "2025/26",
          demoAnswers,
          demoApplied,
        )}
      />
    </main>
  );
}
