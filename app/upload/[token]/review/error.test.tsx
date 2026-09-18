// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

import ReviewError from "./error";

describe("the review route error boundary", () => {
  beforeEach(() => {
    refresh.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("lets the customer retry an interrupted page load", () => {
    const reset = vi.fn();

    render(
      <ReviewError error={new Error("temporary failure")} reset={reset} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    expect(refresh).toHaveBeenCalledOnce();
    expect(reset).toHaveBeenCalledOnce();
  });

  it("shows a server error reference without exposing its generic message", () => {
    const error = Object.assign(new Error("server-only detail"), {
      digest: "review-123",
    });

    render(<ReviewError error={error} reset={() => {}} />);

    expect(screen.getByText("review-123")).toBeTruthy();
    expect(screen.queryByText("server-only detail")).toBeNull();
    expect(
      screen.getByRole("link", { name: /contact us/i }).getAttribute("href"),
    ).toBe("/contact");
  });
});
