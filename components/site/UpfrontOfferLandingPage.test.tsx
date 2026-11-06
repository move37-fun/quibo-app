// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/components/site/Navbar", () => ({
  Navbar: ({ ctaLabel }: { ctaLabel: string }) => <div>{ctaLabel}</div>,
}));
vi.mock("@/components/site/Footer", () => ({
  Footer: ({
    showCancellationPolicy,
  }: {
    showCancellationPolicy?: boolean;
  }) => (
    <span data-testid="footer-cancellation-flag">
      {String(showCancellationPolicy)}
    </span>
  ),
}));
vi.mock("next/image", () => ({
  default: () => <div data-testid="video-placeholder-image" />,
}));

import { UpfrontOfferLandingPage } from "./UpfrontOfferLandingPage";

afterEach(cleanup);

describe("upfront offer previews", () => {
  it("does not inherit the live cancellation promise", () => {
    render(<UpfrontOfferLandingPage offer="guided" />);
    expect(screen.getByTestId("footer-cancellation-flag").textContent).toBe(
      "false",
    );
  });

  it("shows a token estimate in the £49 headline", () => {
    render(
      <UpfrontOfferLandingPage
        offer="return-preparation"
        estimate={{ low: 1200, high: 1800 }}
      />,
    );
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain(
      "Your estimate is £1,200 to £1,800. Let's get it back.",
    );
  });

  it("uses a generic headline without a token estimate", () => {
    render(<UpfrontOfferLandingPage offer="return-preparation" />);
    const heading = screen.getByRole("heading", { level: 1 }).textContent ?? "";
    expect(heading).toContain("CIS tax refund");
    expect(heading).not.toContain("Your estimate is");
  });

  it("keeps the £49 offer self-service and replaces case wording", () => {
    const { container } = render(
      <UpfrontOfferLandingPage offer="return-preparation" />,
    );
    expect(
      screen.getAllByText("Start my refund for £49").length,
    ).toBeGreaterThanOrEqual(3);
    expect(
      screen.getByText(
        /It takes about 30 minutes, and we prepare your 2025\/26 return for £49/,
      ),
    ).toBeTruthy();
    expect(screen.getByText("About 30 minutes")).toBeTruthy();
    expect(screen.getByText("Your time, on average")).toBeTruthy();
    expect(
      screen.getByText("A secure link to upload your statements"),
    ).toBeTruthy();
    expect(
      screen.getByText("Your return figures, ready to check"),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "If you don't claim it, HMRC keeps it. Start your refund claim.",
      ),
    ).toBeTruthy();
    expect(container.textContent).not.toMatch(/\bcase\b/i);
  });

  it("makes the £149 offer done for you with call and message support", () => {
    const { container } = render(<UpfrontOfferLandingPage offer="guided" />);
    expect(
      screen.getAllByText("Do it for me for £149").length,
    ).toBeGreaterThanOrEqual(3);
    expect(
      screen.getByRole("heading", {
        name: "You send your statements. We do the rest.",
      }),
    ).toBeTruthy();
    expect(screen.getByText("Done for you")).toBeTruthy();
    expect(screen.getByText("We do the work")).toBeTruthy();
    expect(screen.getByText("We get in touch")).toBeTruthy();
    expect(screen.getByText("We prepare your return")).toBeTruthy();
    expect(screen.getByText("We support you through filing")).toBeTruthy();
    expect(screen.getByText("What £149 covers")).toBeTruthy();
    expect(container.textContent).toContain(
      "support you by call and message until it's filed",
    );
    expect(container.textContent).not.toMatch(/\bcase\b/i);
  });

  it("shows the revised guarantee and removes the duplicate range note", () => {
    const { container } = render(<UpfrontOfferLandingPage offer="guided" />);
    expect(container.textContent).toContain(
      "Full £149 back if you're not eligible or HMRC refunds you less than £149.",
    );
    expect(container.textContent).toContain(
      "We calculate your exact figure from your statements. It depends on your individual circumstances.",
    );
    expect(container.textContent).not.toContain(
      "The refund range is an illustrative estimate",
    );
    expect(container.textContent).toContain(
      "self-employed people with CIS deductions in 2025/26",
    );
  });

  it("uses a clear return link instruction in the £49 documents FAQ", () => {
    render(<UpfrontOfferLandingPage offer="return-preparation" />);
    fireEvent.click(
      screen.getByRole("button", { name: "What documents will I need?" }),
    );
    expect(
      screen.getByText(/use your private return link when you have it/i),
    ).toBeTruthy();
  });

  it("asks the £149 customer to send statements through Quibo", () => {
    render(<UpfrontOfferLandingPage offer="guided" />);
    fireEvent.click(
      screen.getByRole("button", { name: "What documents will I need?" }),
    );
    expect(
      screen.getByText(/we'll tell you what to ask them for/i),
    ).toBeTruthy();
  });
});
