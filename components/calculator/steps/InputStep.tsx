"use client";

import type { useForm } from "react-hook-form";
import { MoneyField } from "@/components/calculator/fields/MoneyField";
import { Button } from "@/components/ui/button";
import {
  FieldDescription,
  FieldGroup,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Form } from "@/components/ui/form";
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
}: {
  form: ReturnType<typeof useForm<InputValues>>;
  onSubmit: (values: InputValues) => void;
  /**
   * Whether the optional refinement figures are showing. Only ever turned on from
   * the result step's "Edit my numbers" — this step no longer offers a way in, so
   * a first-time subbie sees exactly one question.
   */
  showAdvanced: boolean;
  setShowAdvanced: (v: boolean) => void;
  trade: Trade;
}) {
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(onSubmit)}>
        <h2 className="text-2xl font-bold">Your CIS refund estimate</h2>

        {/* No strapline between the heading and the field. "One question. The rest
            we estimate from <trade> averages." was cut on 2026-09-07 against Rich's
            4 Sep mockup, which goes straight from the heading to the question.

            ⚠️ Know what that cost, before restoring or re-cutting it: the SAME
            estimated-from-averages sentence survives only in the optional-figures
            FieldSet below, which renders behind `showAdvanced` — reachable solely
            from ResultStep's "Edit my numbers". So a FIRST-TIME subbie is no longer
            told, on the screen where they type the figure, that everything else is a
            trade average. What still holds the honesty line is the output itself:
            the result is always a range carrying "Estimate — confirm before you
            file", never a single figure. If that range copy is ever softened, this
            sentence needs to come back here. */}
        <MoneyField
          control={form.control}
          name="monthlyPay"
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

        {/* THE OPTIONAL FIGURES ARE NOW REFINEMENT, REACHED ONLY AFTER THE RESULT.
            There is no "Know your numbers? Add them" toggle on the first view any
            more: the point of the change is that a subbie arriving from an ad sees
            ONE question, and an opener that offers five more fields is still a form
            however collapsed it is.

            The only way `showAdvanced` becomes true is ResultStep's "Edit my
            numbers", which the container wires to set it — so these fields appear
            once the subbie has a figure in hand and wants to sharpen it, which is
            also when they have a reason to go and find the real numbers. Nothing was
            deleted; it moved later in the journey. The "Hide" button below closes it
            again without leaving the step. */}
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
            {/* `w-auto` cancels the `block` size's `w-full`: this hugs its text and
                sits left under the fields, unlike the full-width secondary actions
                that size was promoted for. */}
            <Button
              type="button"
              variant="subtle-link"
              onClick={() => setShowAdvanced(false)}
              className="mt-3 w-auto"
            >
              Hide
            </Button>
          </FieldSet>
        )}

        <Button type="submit" className="w-full mt-5">
          {/* Reads as a re-run once the subbie is refining figures they have just
              seen an estimate for, and as the first ask otherwise. */}
          {showAdvanced ? "Update my estimate →" : "See my estimate →"}
        </Button>

        <p className="text-muted-foreground mt-3 text-center text-xs">
          Not a guarantee. You can also claim free at gov.uk.
        </p>
      </form>
    </Form>
  );
}

export { InputStep };
