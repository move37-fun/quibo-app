"use client";

/**
 * Box-by-box HMRC SA103S assist (client island) — reached from FileHelpIntro via its
 * "Show me which boxes to fill" CTA. It shows the subbie which figure from their
 * estimate goes in which numbered box of the HMRC SA103S (Self-employment, short)
 * form, with a copy button per box, so they can fill in the real HMRC online form
 * themselves. This keeps Quibo software-not-agent: we tell them what to type, we
 * never submit anything, and we collect NO new PII — every value comes from the
 * estimate the engine already produced (estimate.breakdown).
 *
 * The box NUMBERS come from config/hmrc-boxes.ts, which is behind the Aaron-owned
 * `HMRC_BOXES_SIGNED_OFF` gate. While that gate is false the numbers are provisional,
 * so each row shows a "box number to be confirmed" state and a prominent notice — the
 * page must never imply the mapping is HMRC-verified.
 *
 * Mirrors the success-panel layout used by FileHelpIntro / DeclarationGate (tb-mark
 * chip + heading + muted copy) so it stays in the existing design language.
 */

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemHeader,
  ItemTitle,
} from "@/components/ui/item";
import {
  computeSa103sBoxes,
  deriveSa103sValues,
  HMRC_BOXES_SIGNED_OFF,
  SA103S_BOX_MAP,
  type Sa103sBox,
  type Sa103sBoxValue,
} from "@/config/hmrc-boxes";
import type { RefundEstimate } from "@/lib/engine/types";
import { formatGBP, parseMoney } from "@/lib/format";

// Official HMRC SA103S landing page — plain text/URL, not a fabricated deep link.
const HMRC_SA103S_URL =
  "https://www.gov.uk/government/publications/self-assessment-self-employment-short-sa103s";

/**
 * Wrap a box-28/31 figure for display. `computeSa103sBoxes` already returns `null` when the net
 * profit isn't positive, and the form says to complete those boxes only if it is — so a null
 * here means "leave it blank", which is a different instruction from "enter it yourself".
 */
function positiveOnly(value: number | null): Sa103sBoxValue {
  return value === null
    ? { value: null, unavailableReason: "onlyIfPositive" }
    : { value };
}

export function HmrcBoxGuide({
  estimate,
  taxYear,
  onBack,
}: {
  estimate: RefundEstimate;
  /** Which tax year the subbie said they're claiming for — for the framing copy. */
  taxYear: string;
  /** Return to the FileHelpIntro step. */
  onBack: () => void;
}) {
  // Derive every box's whole-pound value once (pure, unit-tested in
  // config/hmrc-boxes.test.ts). Box 9/38 are always real; box 20/21 are WITHHELD
  // (value: null, unavailableReason: "needsRealExpenses") when the estimate defaulted
  // expenses to a trade average — Aaron's overriding rule (config/hmrc-boxes.ts) that
  // a trade-average % must never feed a filing figure.
  const values = deriveSa103sValues(estimate);

  // The subbie's REAL total-expenses figure, typed inline on the box-20 row. This is
  // the ONLY way box 20/21 ever get a number: the trade-average default is withheld
  // upstream and never reaches this state.
  const [expensesInput, setExpensesInput] = useState("");

  // When box 20 was withheld for missing real expenses, let the subbie supply it here
  // and recompute box 20 (= entered) and box 21 (= box 9 − box 20) via the SHARED
  // config helper — never by hand — so the on-screen figures reconcile exactly like the
  // estimate-based path. Box 9 and box 38 come straight from the (always-real) values.
  const needsExpenseInput =
    values.totalAllowableExpenses.unavailableReason === "needsRealExpenses";
  const box9 = values.turnover.value;
  const box38 = values.cisDeducted.value;
  const enteredExpenses = parseMoney(expensesInput);
  const userBoxes =
    needsExpenseInput &&
    enteredExpenses !== null &&
    enteredExpenses >= 0 &&
    box9 !== null &&
    box38 !== null
      ? computeSa103sBoxes({
          turnover: box9,
          totalAllowableExpenses: enteredExpenses,
          cisDeducted: box38,
        })
      : null;

  // Effective value per box: a real user-entered figure overrides the withheld box
  // 20/21/28/31; every other box keeps its derived value. Blank input → withheld state kept.
  // Boxes 28/31 come out of the SAME computeSa103sBoxes call, so they carry its "only if
  // positive" nulls rather than being re-derived here.
  function effectiveValue(key: Sa103sBox["key"]): Sa103sBoxValue {
    if (!userBoxes) return values[key];
    if (key === "totalAllowableExpenses") return { value: userBoxes.box20 };
    if (key === "netProfit") return { value: userBoxes.box21 };
    if (key === "netBusinessProfit") return positiveOnly(userBoxes.box28);
    if (key === "totalTaxableProfits") return positiveOnly(userBoxes.box31);
    return values[key];
  }

  return (
    <div>
      <div className="text-center">
        <span className="tb-mark mx-auto flex h-14 w-14 items-center justify-center rounded-full text-2xl font-bold">
          📋
        </span>
        <h2 className="mt-4 text-2xl font-bold">Which box gets which figure</h2>
        <p className="text-muted-foreground mx-auto mt-2 max-w-sm text-sm">
          Filing your own {taxYear} return? Here&apos;s where each figure from
          your estimate goes on the HMRC SA103S (self-employment, short) form.
          Copy each one across — you stay in control and file it yourself.
        </p>
      </div>

      {/* Estimate framing — reuse the engine's own disclaimer so it can't drift. */}
      <p className="text-muted-foreground mt-4 text-center text-xs font-semibold uppercase tracking-widest">
        {estimate.disclaimer}
      </p>

      {/* While the mapping isn't signed off, be explicit that the box NUMBERS are
          provisional — never let the page imply HMRC has verified them. */}
      {!HMRC_BOXES_SIGNED_OFF && (
        <div className="border-border bg-muted mt-4 rounded-2xl border p-4 text-sm">
          <p className="font-semibold">
            We&apos;re still finalising the box numbers.
          </p>
          <p className="text-muted-foreground mt-1">
            The figures below are yours to use, but check each one against the
            box labels on your own SA103S form before you enter it — the box
            numbers here are being confirmed and aren&apos;t final yet.
          </p>
        </div>
      )}

      <ul className="mt-5 grid gap-3">
        {SA103S_BOX_MAP.map((entry) => (
          <BoxRow
            key={entry.key}
            entry={entry}
            boxValue={effectiveValue(entry.key)}
            // Only box 20 collects the real-expenses figure; box 21 derives from it.
            expenseInput={
              needsExpenseInput && entry.key === "totalAllowableExpenses"
                ? { value: expensesInput, onChange: setExpensesInput }
                : undefined
            }
          />
        ))}
      </ul>

      <p className="text-muted-foreground mt-5 text-center text-xs">
        These are estimates based on what you entered — not a filed tax return.
        You can also file free at{" "}
        <a
          href={HMRC_SA103S_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-dotted underline-offset-4"
        >
          gov.uk
        </a>
        .
      </p>

      <Button
        variant="subtle-link"
        size="block"
        onClick={onBack}
        className="mt-6"
      >
        Back
      </Button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* One box row                                                         */
/* ------------------------------------------------------------------ */

function BoxRow({
  entry,
  boxValue,
  expenseInput,
}: {
  entry: Sa103sBox;
  boxValue: Sa103sBoxValue;
  // Present only on the box-20 row when its real-expenses figure is missing: renders
  // an inline money input (controlled by the parent) in place of the static "enter it
  // yourself" text, so the subbie can supply their real total and populate box 20/21.
  expenseInput?: { value: string; onChange: (v: string) => void };
}) {
  // The whole-pound figure (what Copy puts on the clipboard — HMRC's boxes want a bare
  // number, not a "£…" string), or null when the subbie must enter it from their own
  // records (e.g. box 20/21 when we only hold a trade-average estimate, never a filing
  // figure). Derivation lives in deriveSa103sValues — this row just renders.
  const rawValue = boxValue.value;

  return (
    // `render={<li />}` is load-bearing: these rows sit in a <ul>, and Item's default
    // <div> would drop the "list, N items" announcement. Item's header/content/footer
    // are `basis-full`, so with its `flex-wrap` they stack without any layout override —
    // only the radius and padding are ours, to match the app's card scale.
    <Item render={<li />} variant="outline" className="rounded-2xl p-4">
      <ItemHeader className="items-baseline gap-3">
        {/* Box number, or the "to be confirmed" state while the gate is closed. */}
        {HMRC_BOXES_SIGNED_OFF ? (
          <ItemTitle className="text-sm font-bold">Box {entry.box}</ItemTitle>
        ) : (
          <ItemTitle className="text-muted-foreground text-xs font-semibold uppercase tracking-wide">
            Box number to be confirmed
          </ItemTitle>
        )}
        {rawValue !== null && (
          <span className="text-lg font-bold tabular-nums">
            {formatGBP(rawValue)}
          </span>
        )}
      </ItemHeader>

      <ItemContent className="gap-1">
        <ItemTitle className="text-sm font-semibold">{entry.label}</ItemTitle>
        <ItemDescription className="text-xs">{entry.hint}</ItemDescription>
      </ItemContent>

      <ItemFooter className="flex-col items-stretch gap-2">
        {expenseInput ? (
          // Box 20 with no real figure yet: an inline money input at the customer
          // flow's `lg` size. Copy appears only once a real figure is entered; blank
          // keeps the withheld state (no number).
          <>
            <Input
              inputMode="decimal"
              aria-label={entry.label}
              placeholder="e.g. 6,000"
              size="lg"
              value={expenseInput.value}
              onChange={(e) => expenseInput.onChange(e.target.value)}
            />
            {rawValue !== null && <CopyButton value={String(rawValue)} />}
          </>
        ) : rawValue !== null ? (
          <CopyButton value={String(rawValue)} />
        ) : (
          // Two different instructions, so they must not share one message: "enter it yourself"
          // (we hold no real figure) vs "leave it blank" (the form only wants it if positive).
          <p className="text-muted-foreground text-xs font-semibold">
            {boxValue.unavailableReason === "onlyIfPositive"
              ? "Leave this box empty — the form only wants it filled in if you made a profit."
              : "You'll enter this one yourself, from your own records."}
          </p>
        )}
      </ItemFooter>
    </Item>
  );
}

/* ------------------------------------------------------------------ */
/* Copy button                                                         */
/* ------------------------------------------------------------------ */

// Copies just the bare numeric value (no "£", no commas) so it pastes straight into
// an HMRC form box. Shows a transient "Copied" confirmation.
function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard can be unavailable (permissions / insecure context); fail quietly
      // — the figure is still shown above for the subbie to type manually.
    }
  }

  return (
    // A small inline chip, not a full-width action, so it keeps its own dimensions
    // rather than taking the `cta` size — the pill shape is the brand's, the scale is
    // local to this row.
    <Button
      type="button"
      variant="outline"
      onClick={onCopy}
      className="h-auto self-start rounded-full px-4 py-1.5 text-xs font-semibold"
    >
      {copied ? "Copied ✓" : "Copy figure"}
    </Button>
  );
}
