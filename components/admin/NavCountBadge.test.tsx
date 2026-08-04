// @vitest-environment jsdom

/**
 * The badge is small but it carries a promise: the NUMBER is the count of threads
 * awaiting a reply, and the accessible label is what makes that number mean something.
 * A "0" pill would be noise, and the word "unread" would be a lie (the count doesn't
 * clear by opening the inbox), so both are pinned here.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { NavCountBadge } from "@/components/admin/NavCountBadge";

afterEach(cleanup);

describe("NavCountBadge", () => {
  it("renders the count", () => {
    render(<NavCountBadge count={3} label="3 threads awaiting a reply" />);
    expect(screen.getByText("3")).toBeTruthy();
  });

  it("renders nothing at zero", () => {
    const { container } = render(
      <NavCountBadge count={0} label="Nothing awaiting a reply" />,
    );
    expect(container.textContent).toBe("");
    expect(screen.queryByText("0")).toBeNull();
  });

  it("renders nothing for a negative count", () => {
    const { container } = render(<NavCountBadge count={-1} label="x" />);
    expect(container.textContent).toBe("");
  });

  it("exposes the label to assistive tech", () => {
    render(<NavCountBadge count={2} label="2 threads awaiting a reply" />);
    expect(screen.getByLabelText("2 threads awaiting a reply")).toBeTruthy();
  });

  it("caps the displayed number at 99+ so it cannot widen the nav", () => {
    render(<NavCountBadge count={120} label="120 threads awaiting a reply" />);
    expect(screen.getByText("99+")).toBeTruthy();
    // The true figure stays available to assistive tech.
    expect(screen.getByLabelText("120 threads awaiting a reply")).toBeTruthy();
  });
});
