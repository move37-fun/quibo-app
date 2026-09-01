// @vitest-environment jsdom

/**
 * The first screen. The tax-year select used to be a bare <label> + Select with an
 * `h-11` patch, and the "know your numbers" block was an anonymous div. These assert
 * the primitives that replaced them, and that the optional figures stay hidden until
 * asked for — "just one figure to start" is the screen's whole premise, and a
 * disclosure that defaults open quietly breaks it without looking broken.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import { InputStep } from "@/components/calculator/steps/InputStep";
import {
  DEFAULT_TAX_REGION,
  TAX_YEAR,
  type TaxRegion,
} from "@/config/tax-rates";
import { getTradeById, type Trade } from "@/config/trades";
import type { InputValues } from "@/lib/calculator/input-schema";

const found = getTradeById("plumber");
if (!found)
  throw new Error("the plumber trade is missing from config/trades.ts");
const trade: Trade = found;

function Harness() {
  const form = useForm<InputValues>({
    defaultValues: {
      total: "",
      cis: "",
      materials: "",
      expenses: "",
      assetPurchases: "",
      assetDisposals: "",
    },
  });
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [taxYear, setTaxYear] = useState(TAX_YEAR);
  const [region, setRegion] = useState<TaxRegion>(DEFAULT_TAX_REGION);
  return (
    <InputStep
      form={form}
      onSubmit={() => {}}
      showAdvanced={showAdvanced}
      setShowAdvanced={setShowAdvanced}
      trade={trade}
      taxYear={taxYear}
      onTaxYearChange={setTaxYear}
      region={region}
      onRegionChange={setRegion}
    />
  );
}

const disclosure = () =>
  screen.getByRole("button", { name: /know your numbers|hide/i });

afterEach(cleanup);

describe("InputStep", () => {
  it("labels the tax-year select through the field primitives", () => {
    render(<Harness />);
    const label = screen.getByText(/which tax year/i, { selector: "label" });
    expect(label.getAttribute("for")).toBe("tax-year");
  });

  it("keeps the optional figures hidden until asked for", () => {
    render(<Harness />);
    expect(screen.queryByText(/CIS tax already deducted/i)).toBe(null);
    fireEvent.click(disclosure());
    expect(screen.getByText(/CIS tax already deducted/i)).toBeTruthy();
  });

  it("groups the optional figures under a named section", () => {
    render(<Harness />);
    fireEvent.click(disclosure());
    expect(
      screen.getByText(/your own figures/i, { selector: "legend" }),
    ).toBeTruthy();
  });

  // Base UI's <Select.Value> renders the raw item VALUE unless Select.Root is given
  // an `items` mapping — so without it the closed trigger read "rest_of_uk" to the
  // subbie. The tax-year select above never showed the fault because its value and
  // its label are the same string.
  it("shows the region's label, not its raw value, on the closed trigger", () => {
    render(<Harness />);
    const trigger = screen.getByLabelText(/where's your main home/i);
    expect(trigger.textContent).toContain("England, Wales or Northern Ireland");
    expect(trigger.textContent).not.toContain("rest_of_uk");
  });

  it("keeps the hero figure larger than the optional ones", () => {
    // Both used to carry `data-size="lg"`; Input has had no size axis since
    // 1 Sep 2026, so the distinction now lives entirely in the hero's className.
    // It is the ONE height override left in the app and is deliberate: this is the
    // single number the whole estimate turns on, and shrinking it to the stock
    // control is a conversion decision rather than a consistency one.
    render(<Harness />);
    expect(screen.getByPlaceholderText("e.g. 42,000").className).toContain(
      "h-12",
    );

    fireEvent.click(disclosure());
    // The optional figures are plain stock — no override, so no h-12.
    expect(screen.getByPlaceholderText("e.g. 8,400").className).not.toContain(
      "h-12",
    );
  });
});
