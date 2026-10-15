// @vitest-environment jsdom

/**
 * The first screen, which is now ONE question.
 *
 * The tax-year select these tests once covered is gone (2026-09-03) — the year is
 * assumed rather than asked — so what is asserted here is the removal holding: no
 * second question, no opener onto the five optional figures, and the one question
 * saying that its figure is the money received AFTER CIS. That last part is not
 * cosmetic: `estimateFrom` grosses the answer up, so a subbie who reads it as their
 * invoiced total gets a figure about 20% too high with nothing to catch it.
 *
 * The optional figures are still tested, but reached the way the container reaches
 * them — by seeding `showAdvanced`, which is what the result step's "Edit my
 * numbers" does — because this step deliberately offers no route of its own.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import { InputStep } from "@/components/calculator/steps/InputStep";
import { getTradeById, type Trade } from "@/config/trades";
import type { InputValues } from "@/lib/calculator/input-schema";

const found = getTradeById("plumber");
if (!found)
  throw new Error("the plumber trade is missing from config/trades.ts");
const trade: Trade = found;

/**
 * `advanced` seeds `showAdvanced`, which the step no longer has any way to turn
 * on by itself — the container turns it on from the result step's "Edit my
 * numbers". Tests that need the optional figures therefore pass it, rather than
 * clicking a disclosure that deliberately does not exist any more.
 */
function Harness({ advanced = false }: { advanced?: boolean } = {}) {
  const form = useForm<InputValues>({
    defaultValues: {
      monthlyPay: "",
      cis: "",
      materials: "",
      expenses: "",
      assetPurchases: "",
    },
  });
  const [showAdvanced, setShowAdvanced] = useState(advanced);
  return (
    <InputStep
      form={form}
      onSubmit={() => {}}
      showAdvanced={showAdvanced}
      setShowAdvanced={setShowAdvanced}
      trade={trade}
    />
  );
}

/** The only toggle left, and it only exists once the fields are already open. */
const hideButton = () => screen.getByRole("button", { name: /^hide$/i });

afterEach(cleanup);

describe("InputStep", () => {
  // Rich, 2026-09-02: "just assume it's this year". The year is still RECORDED
  // (leads.tax_year is NOT NULL) — it is just no longer asked, and /api/leads
  // now writes tax_year_source 'assumed' to say so. This guards the removal:
  // re-adding the question here would put a second question on the one screen
  // the whole change exists to reduce to one.
  it("does not ask which tax year the subbie is claiming for", () => {
    render(<Harness />);
    expect(screen.queryByText(/which tax year/i)).toBe(null);
    expect(screen.queryByLabelText(/tax year/i)).toBe(null);
  });

  // The one question, and the half of it that the estimate depends on: the figure
  // has to be the money RECEIVED, because estimateFrom grosses it up by the CIS
  // rate. A subbie who reads this as their invoiced total answers a different
  // question and gets a figure ~20% too high, with nothing to flag it.
  it("asks for monthly pay and says it is the figure after CIS", () => {
    render(<Harness />);
    expect(
      screen.getByText(/what's your average monthly pay/i, {
        selector: "label",
      }),
    ).toBeTruthy();
    expect(screen.getByText(/after CIS comes off/i)).toBeTruthy();
  });

  // The first view is ONE question with no way to open five more — that is the
  // change, and the absent opener is the part worth pinning, because adding a
  // collapsed disclosure back would look like a harmless convenience.
  it("offers no way to reach the optional figures from the first view", () => {
    render(<Harness />);
    expect(screen.queryByText(/CIS tax already deducted/i)).toBe(null);
    expect(screen.queryByRole("button", { name: /know your numbers/i })).toBe(
      null,
    );
  });

  it("shows the optional figures when the container opens them", () => {
    render(<Harness advanced />);
    expect(screen.getByText(/CIS tax already deducted/i)).toBeTruthy();
    expect(screen.queryByLabelText(/Assets sold this year/i)).toBeNull();
  });

  it("closes them again on Hide, without leaving the step", () => {
    render(<Harness advanced />);
    fireEvent.click(hideButton());
    expect(screen.queryByText(/CIS tax already deducted/i)).toBe(null);
    // Still the input step: the hero question survives the close.
    expect(
      screen.getByLabelText(/what's your average monthly pay/i),
    ).toBeTruthy();
  });

  it("groups the optional figures under a named section", () => {
    render(<Harness advanced />);
    expect(
      screen.getByText(/your own figures/i, { selector: "legend" }),
    ).toBeTruthy();
  });

  // The region question MOVED to the SA100 form (PrepareReturnForm) on 2026-09-03;
  // it was not simply dropped. The estimate is computed on rest-of-UK bands for
  // everyone, which is honest for an estimate — but a return the subbie signs and
  // posts cannot inherit a default nobody confirmed, so the question is asked there,
  // before any PII, and refuses Scotland. Its own tests live in
  // PrepareReturnForm.test.tsx, including the raw-value regression this used to hold.
  //
  // Guarded as an ABSENCE here because re-adding it would look like a small
  // correctness win and would quietly put the calculator back to two questions.
  it("does not ask where the subbie's main home is", () => {
    render(<Harness />);
    expect(screen.queryByText(/main home/i)).toBe(null);
    expect(screen.queryByRole("combobox")).toBe(null);
  });

  it("gives every money field the stock Input, hero included", () => {
    // Three passes of history in one assertion. Both fields carried
    // `data-size="lg"`; then Input lost its size axis and the hero kept
    // `h-12 text-lg` through a `scale="hero"` prop; then that went too, on
    // 1 Sep 2026, and the prop with it — it existed solely to produce that class.
    //
    // Asserted as the ABSENCE of a bespoke height rather than the presence of h-8,
    // because what regresses here is someone re-adding an override to make the
    // first screen's figure feel bigger. jsdom computes no layout, so a measured
    // height would be 0 for both and would pass on the bug.
    render(<Harness advanced />);
    const hero = screen.getByLabelText(
      /what's your average monthly pay/i,
    ).className;
    expect(hero).not.toContain("h-12");
    expect(hero).not.toContain("text-lg");

    expect(screen.getByPlaceholderText("e.g. 8,400").className).not.toContain(
      "h-12",
    );
  });
});

it("shows a persistent sterling prefix beside the monthly input", () => {
  render(<Harness />);
  const input = screen.getByLabelText(/what's your average monthly pay/i);
  expect(input.closest('[data-slot="input-group"]')?.textContent).toContain(
    "£",
  );
});
