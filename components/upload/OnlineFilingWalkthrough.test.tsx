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
it("links the first filing step directly to HMRC and reveals the amendment section", () => {
  render(<OnlineFilingWalkthrough handover={handover} />);

  const hmrcLink = screen.getByRole("link", { name: /this link/ });
  expect(hmrcLink.getAttribute("href")).toBe(
    "https://www.gov.uk/log-in-file-self-assessment-tax-return",
  );
  expect(hmrcLink.getAttribute("target")).toBe("_blank");
  expect(hmrcLink.getAttribute("rel")).toContain("noopener");

  const amendmentLink = screen.getByRole("link", { name: /amendment link/ });
  expect(amendmentLink.getAttribute("href")).toBe("#amendment-walkthrough");
  expect(screen.queryByText("Already filed?")).toBeNull();
  fireEvent.click(amendmentLink);
  expect(screen.getByText("Already filed?")).toBeTruthy();
  expect(
    screen.getByText("Already filed?").closest("#amendment-walkthrough"),
  ).not.toBeNull();
});
it("points each supplied amount at the exact online question and keeps expenses on the single-total route", () => {
  render(<OnlineFilingWalkthrough handover={handover} />);
  fireEvent.click(screen.getByRole("button", { name: /Enter your income/ }));
  expect(
    screen.getByText(
      "Turnover - takings, fees, sales or money earned by your business:",
    ),
  ).toBeTruthy();

  fireEvent.click(
    screen.getByRole("button", { name: /Enter your expenses as one total/ }),
  );
  expect(screen.getByText(/Use the single-total option/)).toBeTruthy();
  expect(
    screen.getByText(/The detailed breakdown opens different fields/),
  ).toBeTruthy();
  expect(
    screen.getByAltText(/HMRC live example: single-total expenses/),
  ).toBeTruthy();
});
it("offers the official HMRC filing videos as optional help only for the supported original return", () => {
  const { rerender } = render(<OnlineFilingWalkthrough handover={handover} />);
  const videoLinks = [
    ["Watch HMRC’s self-employment video", "x_-KhA14U2U"],
    ["Watch HMRC’s starting video", "N4b0ZENXY18"],
    ["Watch HMRC’s finishing video", "cRvG3ih4Op8"],
  ];
  for (const [name, videoId] of videoLinks) {
    const link = screen.getByRole("link", { name: new RegExp(name) });
    expect(link.getAttribute("href")).toBe(
      `https://www.youtube.com/watch?v=${videoId}`,
    );
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toContain("noreferrer");
  }
  rerender(<OnlineFilingWalkthrough handover={handover} filed />);
  expect(
    screen.queryByRole("link", { name: /Watch HMRC’s .* video/ }),
  ).toBeNull();
  rerender(
    <OnlineFilingWalkthrough handover={{ ...handover, taxYear: "2024/25" }} />,
  );
  expect(
    screen.queryByRole("link", { name: /Watch HMRC’s .* video/ }),
  ).toBeNull();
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
  expect(screen.getByText(/2024\/25 amendment example/)).toBeTruthy();
  expect(
    screen.getByRole("button", { name: /Find the return to amend/ }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", {
      name: /Correct self-employment income and expenses/,
    }),
  ).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", {
      name: /Correct self-employment income and expenses/,
    }),
  );
  expect(screen.getByText("£30,000")).toBeTruthy();
  expect(screen.getByText("£5,000")).toBeTruthy();
  expect(
    screen.getByAltText(/HMRC amendment example: income and expenses/),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: /Review and submit your amendment/ }),
  ).toBeTruthy();
});
it("uses the live single-total expenses capture at desktop and mobile widths", () => {
  const { container } = render(<OnlineFilingWalkthrough handover={handover} />);
  fireEvent.click(
    screen.getByRole("button", { name: /Enter your expenses as one total/ }),
  );
  const image = screen.getByAltText(/HMRC live example: single-total expenses/);
  expect(image.getAttribute("src")).toContain("26_single_total_expenses.png");
  expect(
    container
      .querySelector('source[media="(max-width: 639px)"]')
      ?.getAttribute("srcset"),
  ).toContain("mobile_views/26_single_total_expenses.png");
});
it("highlights the amendment entry fields in both views while keeping full-size originals available", () => {
  const { container } = render(
    <OnlineFilingWalkthrough handover={handover} filed />,
  );
  fireEvent.click(
    screen.getByRole("button", {
      name: /Correct self-employment income and expenses/,
    }),
  );
  const figure = screen
    .getByAltText(/HMRC amendment example: income and expenses/)
    .closest("figure");
  expect(figure).not.toBeNull();
  expect(
    figure?.querySelectorAll('svg[data-view="desktop"] rect').length,
  ).toBeGreaterThan(0);
  expect(
    figure?.querySelectorAll('svg[data-view="mobile"] rect').length,
  ).toBeGreaterThan(0);
  expect(figure?.textContent).toContain("Highlighted");
  expect(
    figure?.querySelector('a[href*="/desktop_views/04_amend_income.png"]'),
  ).not.toBeNull();
  expect(
    figure?.querySelector('a[href*="/mobile_views/04_amend_income.png"]'),
  ).not.toBeNull();
  expect(
    container.querySelectorAll('svg[data-view="desktop"]').length,
  ).toBeGreaterThan(1);
});
it("lets someone with the original paid guide open the amendment walkthrough later", () => {
  render(<OnlineFilingWalkthrough handover={handover} />);
  expect(
    screen.queryByRole("button", { name: /Find the return to amend/ }),
  ).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: /View amendment walkthrough/ }),
  );
  expect(
    screen.getByRole("button", { name: /Find the return to amend/ }),
  ).toBeTruthy();
});
it("does not present this year’s screenshot instructions for archived years", () => {
  render(
    <OnlineFilingWalkthrough handover={{ ...handover, taxYear: "2024/25" }} />,
  );
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByText(/screenshots cover 2025\/26/)).toBeTruthy();
  expect(screen.getByText("£30,000")).toBeTruthy();
  expect(screen.getByText("£5,000")).toBeTruthy();
  expect(screen.queryByRole("table")).toBeNull();
});
