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
import {
  TAX_REGION_OPTIONS,
  TAX_YEAR_OPTIONS,
  type TaxRegion,
} from "@/config/tax-rates";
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
  region,
  onRegionChange,
}: {
  form: ReturnType<typeof useForm<InputValues>>;
  onSubmit: (values: InputValues) => void;
  showAdvanced: boolean;
  setShowAdvanced: (v: boolean) => void;
  trade: Trade;
  /** Chosen tax year (capture-only; never affects the calculation). */
  taxYear: string;
  onTaxYearChange: (year: string) => void;
  /** Chosen income tax regime. UNLIKE taxYear this DOES change the estimate. */
  region: TaxRegion;
  onRegionChange: (region: TaxRegion) => void;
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
          // Asked as a question in the active voice, and naming WHICH deduction.
          // "Total paid to you … before deductions" is accountant's English and
          // passive (White, lesson 16), and it left the subbie to guess which
          // deduction was meant — the CIS 20%, VAT, or something on his invoice.
          label="What were you paid this year, before CIS came off?"
          // No hint. This field used to pass `hint="£"`, which was never a description
          // — it was a currency marker that only read as one because the old label row
          // pushed the hint to the far right, level with the label. Now that hints sit
          // beneath the label as `FieldDescription`, a lone "£" floats there saying
          // nothing. The placeholder ("e.g. 42,000") carries the same cue.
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

        {/* Income tax regime. Unlike the tax-year selector above, this one DOES move
            the estimate — Scotland sets its own income tax bands — so the container
            keeps it in the estimate's dependency list. Same lifted-state, outside-RHF
            treatment as tax year, hence the explicit htmlFor.

            A <Select> rather than the SegmentedRadio primitive, deliberately: the
            options have to spell "Northern Ireland" out in full, because in a tax
            product "NI" reads as National Insurance, and that much text doesn't fit
            two side-by-side segments. Defaulting to rest-of-UK is right HERE (an
            estimate must work without asking, and the default is the larger
            population) even though SegmentedRadio's own note argues against
            pre-selection — that note is about signed declarations, not estimates. */}
        <Field className="mt-4">
          <FieldLabel htmlFor="tax-region">Where's your main home?</FieldLabel>
          <Select
            value={region}
            // Base UI resolves <SelectValue/> against `items`; without it the closed
            // trigger renders the raw item value, so the subbie read "rest_of_uk".
            // The tax-year select above needs none because its value IS its label.
            items={TAX_REGION_OPTIONS}
            onValueChange={(value) => {
              // Base UI hands back `null` when a selection is cleared; ignore that
              // rather than widening the state to accept it — there is always a region.
              if (value) onRegionChange(value as TaxRegion);
            }}
          >
            <SelectTrigger id="tax-region" size="lg" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {TAX_REGION_OPTIONS.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription>
            Scotland sets its own income tax rates. This is about where you
            live, not where you work.
          </FieldDescription>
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
              {/* Materials is NOT a cost input (Aaron, 2026-08-13): a materials
                  line on a CIS statement isn't evidence the money was spent, so
                  it never reduces profit. It is used only to find the labour
                  element that CIS was deducted from. The label and hint say so
                  outright at his explicit request — "we should also make it
                  clear we do not use that figure as the cost, so they need to
                  tell us the cost separately" — because the old wording
                  ("Materials in that total") invited copying the number across
                  as a claim. */}
              <MoneyField
                control={form.control}
                name="materials"
                label="Materials shown on your CIS statements"
                // Trimmed from 25 words to 13 (White, lesson 18 — "omit needless
                // words"). Both halves Aaron insisted on survive: what the figure
                // IS for (the labour base CIS was charged on) and what it is NOT
                // (an expense we deduct).
                hint="optional — tells us the labour your CIS was charged on. Not a cost."
                placeholder="e.g. 5,000"
              />
              <MoneyField
                control={form.control}
                name="expenses"
                label="Your yearly expenses"
                // Trimmed from 21 words to 12, keeping the two instructions that
                // matter: materials the subbie BOUGHT belong here (unlike the
                // field above), and the invoices have to be kept.
                hint="optional — we'll use a trade average. Include materials you bought, and keep the invoices."
                placeholder="tools, travel, materials you bought…"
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

        <Button type="submit" size="lg" className="w-full mt-5">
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
