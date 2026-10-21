// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import "../../test/dom-stubs";
import type { OnlineHandover } from "@/lib/filing/online-handover";
import { OnlineFilingWalkthrough } from "./OnlineFilingWalkthrough";

afterEach(cleanup);
const handover: OnlineHandover = {
  taxYear: "2025/26",
  business: [],
  figures: [
    {
      box: "9",
      label: "Turnover",
      action: { kind: "copy", display: "£30,000", copyValue: "30000" },
    },
    {
      box: "20",
      label: "Expenses",
      action: { kind: "copy", display: "£5,000", copyValue: "5000" },
    },
  ],
};
it("shows actual customer figures beside the relevant step and attributes genuine 2025/26 examples", () => {
  render(<OnlineFilingWalkthrough handover={handover} />);
  fireEvent.click(screen.getByRole("button", { name: /Enter your income/ }));
  expect(screen.getByText("£30,000")).toBeTruthy();
  expect(screen.getByAltText(/HMRC example: turnover/)).toBeTruthy();
  expect(screen.getByText(/July 2026/)).toBeTruthy();
  expect(
    screen
      .getByRole("link", { name: /File online with HMRC/ })
      .getAttribute("rel"),
  ).toContain("noreferrer");
});
it("points each supplied amount at the exact online question and keeps expenses on the single-total route", () => {
  render(<OnlineFilingWalkthrough handover={handover} />);
  fireEvent.click(screen.getByRole("button", { name: /Enter your income/ }));
  expect(
    screen.getByText(
      "Turnover - takings, fees, sales or money earned by your business:",
    ),
  ).toBeTruthy();

  fireEvent.click(screen.getByRole("button", { name: /Enter your expenses/ }));
  expect(screen.getByText(/Use the single-total option/)).toBeTruthy();
  expect(
    screen.getByText(/The detailed breakdown opens different fields/),
  ).toBeTruthy();
  expect(screen.getByAltText(/HMRC example: total expenses/)).toBeTruthy();
});
it("uses amendment guidance for filed revisions and does not offer first-time submission instructions", () => {
  render(<OnlineFilingWalkthrough handover={handover} filed />);
  expect(
    screen
      .getByRole("link", { name: /Amend your return with HMRC/ })
      .getAttribute("href"),
  ).toContain("/corrections");
  expect(
    screen.queryByRole("button", { name: /Submit and keep confirmation/ }),
  ).toBeNull();
});
it("does not present this year’s screenshot instructions for archived years", () => {
  render(
    <OnlineFilingWalkthrough handover={{ ...handover, taxYear: "2024/25" }} />,
  );
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText(/screenshots cover 2025\/26/)).toBeTruthy();
});
