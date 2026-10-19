// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { ParseFieldReview } from "./ParseFieldReview";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("records a positive field review through the admin route without editing the parse", async () => {
  const fetchMock = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal("fetch", fetchMock);
  render(
    <ParseFieldReview
      sourceKind="bank_parse"
      sourceRowId="11111111-1111-4111-8111-111111111111"
      fields={[{ path: "transactions.0.moneyOutPence", value: 1200 }]}
      labels={[]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Review" }));
  fireEvent.change(screen.getByLabelText("Why is this correct?"), {
    target: { value: "Checked against page one of the statement" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save verified value" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
    sourceKind: "bank_parse",
    fieldPath: "transactions.0.moneyOutPence",
    correctValue: 1200,
    errorType: "confirmed",
  });
  expect(await screen.findByText("1200 (verified)")).toBeTruthy();
});

it("sorts all matching fields before applying the 100-row display limit", () => {
  const fields = Array.from({ length: 120 }, (_, index) => ({
    path: `transactions.${119 - index}.amount`,
    value: index,
  }));
  render(
    <ParseFieldReview
      sourceKind="bank_parse"
      sourceRowId="batch"
      fields={fields}
      labels={[]}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Field" }));
  const rows = screen.getAllByRole("row").slice(1);
  expect(rows).toHaveLength(100);
  expect(rows[0].textContent).toContain("transactions.0.amount");
  expect(rows[99].textContent).toContain("transactions.99.amount");
  expect(screen.queryByText("transactions.119.amount")).toBeNull();
});
