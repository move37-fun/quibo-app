// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, expect, it } from "vitest";
import { CurrencyInput } from "./CurrencyInput";

afterEach(cleanup);

function EditableAmount() {
  const [amount, setAmount] = useState("");
  return (
    <CurrencyInput
      aria-label="Work amount"
      value={amount}
      onChange={(event) => setAmount(event.target.value)}
    />
  );
}

it("keeps pounds visible before and after an amount is entered", async () => {
  render(<EditableAmount />);
  const input = screen.getByRole("textbox", { name: "Work amount" });
  expect(screen.getByText("£")).toBeTruthy();
  await userEvent.type(input, "319.20");
  expect((input as HTMLInputElement).value).toBe("319.20");
  expect(screen.getByText("£")).toBeTruthy();
});
