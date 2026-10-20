"use client";

import type { useForm } from "react-hook-form";
import { MoneyField } from "@/components/calculator/fields/MoneyField";
import { Button } from "@/components/ui/button";
import { Form } from "@/components/ui/form";
import type { InputValues } from "@/lib/calculator/input-schema";

/**
 * Screen 2a — the calculator's inputs.
 *
 * Presentational only: the container owns the engine call, the `calc_done` /
 * `calc_vat_gate` events and every `setStep`. Nothing in this file may call `track()`
 * or `calculateRefund()`.
 *
 * The container owns the one-time monthly-pay submission. Results have no edit flow.
 */
function InputStep({
  form,
  onSubmit,
}: {
  form: ReturnType<typeof useForm<InputValues>>;
  onSubmit: (values: InputValues) => void;
}) {
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <h2 className="text-2xl font-bold">Your CIS refund estimate</h2>

        <MoneyField
          control={form.control}
          name="monthlyPay"
          currencyPrefix
          // MONTHLY, and the money actually received — Rich, 2026-09-02: "You only
          // need one question here… What do you usually get paid monthly? Something
          // simple word and they'll put three grand." The year's pay before
          // deductions is not a figure anyone knows off the top of their head; the
          // month's take-home is. `annualGrossFromMonthlyNet` does the conversion,
          // once, in estimateFrom — never here, and never in the engine.
          label="What's your average monthly pay?"
          // Says WHICH money, because the whole estimate hangs off reading this the
          // way the subbie does: the amount that lands, after the contractor has
          // taken CIS off. Without it, a subbie who invoices gross answers a
          // different question and we gross up a figure that was already gross.
          hint="What actually lands in your bank, after CIS comes off"
          placeholder="e.g. 3,000"
          itemClassName="mt-4"
          autoFocus
        />

        {/* THE TAX-YEAR SELECTOR IS GONE — deliberately, and it is not coming back
            here. Rich, 2026-09-02: "just assume it's this year". It was always
            capture-only (it never moved the estimate, which is computed on the
            signed-off current-year rates whatever it said), so removing it costs the
            estimate nothing and removes a question a subbie cannot answer usefully
            before seeing a figure.

            It does NOT stop being recorded: `leads.tax_year` is NOT NULL with no
            default, so the container still holds `taxYear` at the current TAX_YEAR
            and capture still sends it. What changed is the PROVENANCE — /api/leads
            now records `tax_year_source: "assumed"` rather than "stated", which is
            the partially-indexed set built for correcting a year later. Recording an
            assumed year as stated would have been a false provenance record, not a
            cosmetic inaccuracy. */}

        {/* THE REGION QUESTION IS GONE TOO — and unlike the tax year, this one had to
            move rather than simply default, because it changes a real tax computation.

            Gabriel, 2026-09-03: the calculator asks ONE question, and "by default we
            will set the user's home to England, Wales or Northern Ireland. Users can
            live somewhere else, but that should not be on the main calculator form
            because Scotland has its own income tax rates."

            So the ESTIMATE is computed on rest-of-UK bands for everyone, which is
            defensible — it is an estimate, the default is the larger population by far,
            and the ad targeting is England-first. What is NOT defensible is carrying
            that default into the SA100, which the subbie signs and posts: a Scottish
            return computed on rUK bands reconciles against every other box on the form
            and is simply wrong. So PrepareReturnForm now asks the question itself,
            before it collects any PII, and refuses rather than preparing a return we
            cannot compute. See `isSupportedTaxRegion`.

            Consequence worth knowing: `calc_region_gate` can no longer fire from the
            estimate, so Scottish demand stops showing up in the calculator's events and
            surfaces at the SA100 step instead. `RegionGateStep` and the "region" step
            are KEPT, not deleted — `estimateFrom` still returns `kind: "region"` for an
            unsupported region, and `clampStep` still floors a stale token to it, so the
            guard relights the moment anything passes a region again. */}

        <Button type="submit" className="w-full mt-5">
          See my estimate →
        </Button>

        <p className="text-muted-foreground mt-3 text-center text-xs">
          Not a guarantee. You can also claim free at gov.uk.
        </p>
      </form>
    </Form>
  );
}

export { InputStep };
