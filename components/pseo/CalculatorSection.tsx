/** Section 4 — Calculator widget. Engine FIXED, defaults TRADE.
 *
 *  THE £-FIGURE GATE. While RATES_SIGNED_OFF is false this renders the inert
 *  CalculatorPlaceholder (no engine, no number). Once signed off it mounts the
 *  real interactive Calculator, passing the trade's signed-off expense rate from
 *  config/trade-rates.ts as the blank-field default. */

import { Calculator } from "@/components/Calculator";
import { avgExpensePctFor, RATES_SIGNED_OFF } from "@/config/trade-rates";
import type { Trade } from "@/config/trades";
import { CalculatorPlaceholder } from "./CalculatorPlaceholder";

export function CalculatorSection({
  trade,
  town,
  paperPostEnabled,
  accountsEnabled,
}: {
  trade: Trade;
  /** Town slug for analytics attribution on town pages. */
  town?: string;
  /** Staging-only paper-post gate — evaluated server-side in page.tsx and threaded
   *  through to the client Calculator (never read from client env). Absent ⇒ off. */
  paperPostEnabled?: boolean;
  /** Same server-side-only treatment as paperPostEnabled — see Calculator. */
  accountsEnabled?: boolean;
}) {
  return (
    <section
      id="calculator"
      className="mx-auto w-full max-w-3xl scroll-mt-6 px-5 pt-8"
    >
      {RATES_SIGNED_OFF ? (
        <Calculator
          trade={trade}
          expenseRate={avgExpensePctFor(trade.id)}
          town={town}
          paperPostEnabled={paperPostEnabled}
          accountsEnabled={accountsEnabled}
        />
      ) : (
        <CalculatorPlaceholder />
      )}
    </section>
  );
}
