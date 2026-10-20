// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import type { OnlineHandover } from "@/lib/filing/online-handover";
import { OnlineFilingTable } from "./OnlineFilingTable";

const handover: OnlineHandover = {
  taxYear: "2025/26",
  business: [],
  figures: (
    [
      ["9", "Turnover", "30000"],
      ["10", "Other business income", null],
      ["20", "Total allowable expenses", "5000"],
      ["21", "Net profit", "25000"],
      ["24.1", "Zero-emission car allowance", null],
      ["25", "Other capital allowances", "800"],
      ["28", "Net business profit", "24200"],
      ["31", "Total taxable profits", "24200"],
      ["38", "CIS deductions", "6000"],
    ] satisfies Array<[string, string, string | null]>
  ).map(([box, label, amount]) => ({
    box,
    label,
    action:
      amount === null
        ? { kind: "blank" as const }
        : {
            kind: "copy" as const,
            copyValue: amount,
            display: `£${Number(amount).toLocaleString("en-GB")}`,
          },
  })),
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("copies gross turnover as bare digits and never offers to copy calculated profits", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  render(<OnlineFilingTable handover={handover} />);
  fireEvent.click(screen.getByRole("button", { name: "Copy Turnover" }));
  expect(writeText).toHaveBeenCalledWith("30000");
  const comparison = screen.getByRole("table", {
    name: "Figures to check against HMRC",
  });
  expect(within(comparison).queryByRole("button")).toBeNull();
  expect(within(comparison).getAllByText("£24,200")).toHaveLength(2);
  expect(screen.getByText(/before CIS deductions/)).toBeTruthy();
});

it("distinguishes an absent allowance from a zero and shows only the supplied allowance claim", () => {
  render(<OnlineFilingTable handover={handover} />);
  expect(
    screen.queryByRole("button", { name: "Copy Zero-emission car allowance" }),
  ).toBeNull();
  expect(screen.getAllByText("No amount supplied")).toHaveLength(2);
  expect(
    screen.getByRole("button", { name: "Copy Other capital allowances" }),
  ).toBeTruthy();
  expect(
    screen.getByText(/Do not also claim the trading allowance/),
  ).toBeTruthy();
});
