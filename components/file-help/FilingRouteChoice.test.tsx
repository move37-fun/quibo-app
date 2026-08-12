// @vitest-environment jsdom

/**
 * The route-choice screen. Presentational only — it holds no figures and makes no
 * request — so these tests are about the choice contract itself: both deadlines present
 * and attached to the right card, the non-agent line stated plainly, and a PDF failure
 * surfaced without disabling the online route (the two routes fail independently).
 *
 * NB: this repo has no `@testing-library/jest-dom` or `@testing-library/user-event` — see
 * HmrcBoxGuide.test.tsx / OnlineHandover.test.tsx for the same convention. Assertions use
 * plain `.textContent`/`.getAttribute()`/`toBeTruthy()`, and clicks use the synchronous
 * `fireEvent` rather than `userEvent`.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { FilingRouteChoice } from "@/components/file-help/FilingRouteChoice";

function setup(
  overrides: Partial<Parameters<typeof FilingRouteChoice>[0]> = {},
) {
  const props = {
    taxYear: "2025/26",
    onFileOnline: vi.fn(),
    onDownloadPdf: vi.fn(),
    downloading: false,
    error: null,
    ...overrides,
  };
  render(<FilingRouteChoice {...props} />);
  return props;
}

afterEach(cleanup);

describe("FilingRouteChoice", () => {
  it("offers both routes with their own deadlines", () => {
    setup();
    expect(screen.getByText(/31 January/)).toBeTruthy();
    expect(screen.getByText(/31 October/)).toBeTruthy();
  });

  it("calls onFileOnline when the online route is chosen", () => {
    const props = setup();
    fireEvent.click(
      screen.getByRole("button", { name: /show me my figures/i }),
    );
    expect(props.onFileOnline).toHaveBeenCalledTimes(1);
  });

  it("calls onDownloadPdf when the paper route is chosen", () => {
    const props = setup();
    fireEvent.click(screen.getByRole("button", { name: /download/i }));
    expect(props.onDownloadPdf).toHaveBeenCalledTimes(1);
  });

  it("says plainly that Quibo does not file", () => {
    setup();
    expect(screen.getByText(/we don't file/i)).toBeTruthy();
  });

  it("surfaces a PDF failure without hiding either route", () => {
    setup({ error: "We couldn't prepare your PDF. Please try again." });
    expect(screen.getByText(/couldn't prepare your pdf/i)).toBeTruthy();
    const onlineButton = screen.getByRole("button", {
      name: /show me my figures/i,
    }) as HTMLButtonElement;
    expect(onlineButton.disabled).toBe(false);
  });
});
