"use client";

import type { useForm } from "react-hook-form";
import { MoneyField } from "@/components/calculator/fields/MoneyField";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { TAX_YEAR_OPTIONS } from "@/config/tax-rates";
import type { Trade } from "@/config/trades";
import type { InputValues } from "@/lib/calculator/input-schema";

/**
 * Screen 2a — the calculator's inputs.
 *
 * Presentational only: the container owns the engine call, the `calc_done` /
 * `calc_vat_gate` events and every `setStep`. Nothing in this file may call `track()`
 * or `calculateRefund()`.
 *
 * The form instance is created and held by the container, not here, so the entered
 * figures survive the result → "edit my numbers" round-trip, which unmounts this
 * component.
 */
function InputStep({
  form,
  onSubmit,
  showAdvanced,
  setShowAdvanced,
  trade,
  taxYear,
  onTaxYearChange,
}: {
  form: ReturnType<typeof useForm<InputValues>>;
  onSubmit: (values: InputValues) => void;
  showAdvanced: boolean;
  setShowAdvanced: (v: boolean) => void;
  trade: Trade;
  /** Chosen tax year (capture-only; never affects the calculation). */
  taxYear: string;
  onTaxYearChange: (year: string) => void;
}) {
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <h2 className="text-2xl font-bold">Your CIS refund estimate</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Just one figure to start. The rest we estimate from {trade.name}{" "}
          averages.
        </p>

        <MoneyField
          control={form.control}
          name="total"
          label="Total paid to you this year, before deductions"
          hint="£"
          placeholder="e.g. 42,000"
          itemClassName="mt-4"
          scale="hero"
          autoFocus
        />

        {/* Capture-only tax-year selector. Held as lifted state on the container and
            stored on the lead — it never changes the estimate (see onCalculate /
            calculateRefund, which always use the signed-off current-year rates). Kept
            out of react-hook-form / inputSchema, which are money-string specific, so
            this uses Field/FieldLabel directly rather than the Form* bridge — and
            FieldLabel therefore needs an explicit htmlFor, as there is no
            useFormField context to derive an id from. */}
        <Field className="mt-4">
          <FieldLabel htmlFor="tax-year">
            Which tax year are you claiming for?
          </FieldLabel>
          <Select
            value={taxYear}
            onValueChange={(value) => onTaxYearChange(value ?? "")}
          >
            <SelectTrigger id="tax-year" size="lg" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TAX_YEAR_OPTIONS.map((year) => (
                <SelectItem key={year} value={year}>
                  {year}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>

        {/* `w-auto` cancels the `block` size's `w-full`: this toggle hugs its text and
            sits left under the field, unlike the full-width secondary actions the size
            was promoted for. One call site in the app, so it overrides rather than
            earning a fourth size. */}
        <Button
          type="button"
          variant="subtle-link"
          size="block"
          onClick={() => setShowAdvanced(!showAdvanced)}
          className="mt-3 w-auto"
        >
          {showAdvanced ? "Hide" : "Know your numbers? Add them"}
        </Button>

        {showAdvanced && (
          <FieldSet className="mt-3">
            <FieldLegend>Your own figures</FieldLegend>
            <FieldDescription>
              All optional. Anything you leave blank we estimate from{" "}
              {trade.name} averages.
            </FieldDescription>
            <FieldGroup>
              <MoneyField
                control={form.control}
                name="cis"
                label="CIS tax already deducted"
                hint="optional — we assume 20%"
                placeholder="e.g. 8,400"
              />
              <MoneyField
                control={form.control}
                name="materials"
                label="Materials in that total"
                hint="optional — CIS isn't charged on materials"
                placeholder="e.g. 5,000"
              />
              <MoneyField
                control={form.control}
                name="expenses"
                label="Your yearly expenses"
                hint="optional — we use a trade average"
                placeholder="tools, travel, gear…"
              />
              {/* Capital items — recorded for the accountant, NOT used in the
                  estimate. Their tax treatment (AIA, written-down value, …) has no
                  single rule, so we capture the raw figures and leave the treatment
                  to a human. */}
              <MoneyField
                control={form.control}
                name="assetPurchases"
                label="Assets bought this year — van, large tools (optional)"
                hint="optional — recorded for your accountant, not used here"
                placeholder="e.g. 12,000"
              />
              <MoneyField
                control={form.control}
                name="assetDisposals"
                label="Assets sold this year (optional)"
                hint="optional — recorded for your accountant, not used here"
                placeholder="e.g. 3,000"
              />
            </FieldGroup>
          </FieldSet>
        )}

        <Button type="submit" size="cta" className="mt-5">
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
