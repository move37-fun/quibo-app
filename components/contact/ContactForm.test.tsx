// @vitest-environment jsdom

/**
 * The trade picker used to print the RAW option value on its closed trigger — Base UI
 * resolves `<Select.Value>` against `Select.Root`'s `items` prop and falls back to the
 * value without it — so picking "Bricklayer" read "brickie" and "Other / not sure"
 * read "other". `config/trades.ts` keeps trade ids and display names deliberately
 * different, so the two can never be assumed interchangeable here.
 *
 * Unlike the admin card's pickers, this one has no seedable value (the field starts
 * empty and shows a placeholder), so the selection has to be made for real. The popup
 * is opened by keyboard rather than a click: Base UI's pointer path measures the
 * trigger through Floating UI, which jsdom cannot satisfy.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { ContactForm } from "@/components/contact/ContactForm";

afterEach(cleanup);

async function chooseTrade(label: string) {
  render(<ContactForm />);
  const trigger = screen.getByRole("combobox", { name: /your trade/i });
  fireEvent.pointerDown(trigger);
  fireEvent.pointerUp(trigger);
  fireEvent.click(trigger);
  const option = await screen.findByRole("option", { name: label });
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
  return trigger;
}

describe("ContactForm trade picker", () => {
  it("shows a chosen trade's name, not its config id", async () => {
    const trigger = await chooseTrade("Bricklayer");
    expect(trigger.textContent).toContain("Bricklayer");
    expect(trigger.textContent).not.toContain("brickie");
  });

  it("shows the full wording of the catch-all option", async () => {
    const trigger = await chooseTrade("Other / not sure");
    expect(trigger.textContent).toContain("Other / not sure");
  });

  it("offers the placeholder until a trade is picked", () => {
    render(<ContactForm />);
    expect(
      screen.getByRole("combobox", { name: /your trade/i }).textContent,
    ).toContain("Select your trade");
  });
});
