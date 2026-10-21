// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, expect, it } from "vitest";
import "../../test/dom-stubs";
import { Form } from "@/components/ui/form";
import { CAPTURE_TRADE_OPTIONS } from "@/config/capture-trades";
import { TradeQuestion } from "./TradeQuestion";

afterEach(cleanup);

function Fixture({ optional = false } = {}) {
  const form = useForm({
    defaultValues: { tradeSelection: "", selfDescribedTrade: "" },
  });
  return (
    <Form {...form}>
      <TradeQuestion optional={optional} />
    </Form>
  );
}

async function choose(label: string) {
  const trigger = screen.getByRole("combobox", { name: /what.s your trade/i });
  fireEvent.pointerDown(trigger);
  fireEvent.pointerUp(trigger);
  fireEvent.click(trigger);
  const option = await screen.findByRole("option", {
    name: label,
  });
  fireEvent.pointerDown(option);
  fireEvent.pointerUp(option);
  fireEvent.click(option);
  return trigger;
}

it("offers the full calculator list in the same order and renders the selected label", async () => {
  render(<Fixture />);
  const trigger = screen.getByRole("combobox", { name: /what.s your trade/i });
  fireEvent.pointerDown(trigger);
  fireEvent.pointerUp(trigger);
  fireEvent.click(trigger);
  const options = await screen.findAllByRole("option");
  expect(options.map((option) => option.textContent)).toEqual(
    CAPTURE_TRADE_OPTIONS.map((option) => option.label),
  );
  expect(options.map((option) => option.textContent)).toContain("Carpenter");
  fireEvent.keyDown(trigger, { key: "Escape" });
  await choose("Bricklayer");
  expect(trigger.textContent).toContain("Bricklayer");
  expect(trigger.textContent).not.toContain("brickie");
});

it("shows the required Other description only when Other is selected", async () => {
  render(<Fixture />);
  expect(screen.queryByLabelText("Tell us your trade")).toBeNull();
  await choose("Other");
  expect(
    screen.getByLabelText("Tell us your trade").getAttribute("required"),
  ).not.toBeNull();
  await choose("Plumber");
  expect(screen.queryByLabelText("Tell us your trade")).toBeNull();
});

it("marks the contact selection optional while keeping Other's description required", async () => {
  render(<Fixture optional />);
  expect(
    screen
      .getByRole("combobox", { name: /what.s your trade/i })
      .getAttribute("aria-required"),
  ).not.toBe("true");
  expect(screen.getByText("(optional)")).toBeTruthy();
  await choose("Other");
  expect(
    screen.getByLabelText("Tell us your trade").getAttribute("required"),
  ).not.toBeNull();
});
