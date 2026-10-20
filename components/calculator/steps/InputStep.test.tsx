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
 */

import { cleanup, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import { InputStep } from "@/components/calculator/steps/InputStep";
import type { InputValues } from "@/lib/calculator/input-schema";

/** Only the single monthly-pay input remains in the calculator. */
function Harness() {
  const form = useForm<InputValues>({ defaultValues: { monthlyPay: "" } });
  return <InputStep form={form} onSubmit={() => {}} />;
}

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

  it("gives the monthly pay field the stock Input", () => {
    // Three passes of history in one assertion. Both fields carried
    // `data-size="lg"`; then Input lost its size axis and the hero kept
    // `h-12 text-lg` through a `scale="hero"` prop; then that went too, on
    // 1 Sep 2026, and the prop with it — it existed solely to produce that class.
    //
    // Asserted as the ABSENCE of a bespoke height rather than the presence of h-8,
    // because what regresses here is someone re-adding an override to make the
    // first screen's figure feel bigger. jsdom computes no layout, so a measured
    // height would be 0 for both and would pass on the bug.
    render(<Harness />);
    const hero = screen.getByLabelText(
      /what's your average monthly pay/i,
    ).className;
    expect(hero).not.toContain("h-12");
    expect(hero).not.toContain("text-lg");
  });
});

it("shows a persistent sterling prefix beside the monthly input", () => {
  render(<Harness />);
  const input = screen.getByLabelText(/what's your average monthly pay/i);
  expect(input.closest('[data-slot="input-group"]')?.textContent).toContain(
    "£",
  );
});
