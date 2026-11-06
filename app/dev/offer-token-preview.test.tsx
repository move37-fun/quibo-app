// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  kind: "estimate" as
    | "estimate"
    | "generic"
    | "unavailable"
    | "expired"
    | "not_found",
}));
const notFound = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);

vi.mock("next/navigation", () => ({ notFound }));
vi.mock("@/lib/estimate/offer-estimate", () => ({
  loadOfferEstimate: async () =>
    state.kind === "estimate"
      ? { kind: "estimate", low: 1200, high: 1800 }
      : { kind: state.kind },
}));
vi.mock("@/components/site/UpfrontOfferLandingPage", () => ({
  UpfrontOfferLandingPage: ({
    offer,
    estimate,
  }: {
    offer: string;
    estimate?: { low: number; high: number };
  }) => (
    <div>
      <span>{offer}</span>
      <span>{estimate ? `${estimate.low}-${estimate.high}` : "generic"}</span>
    </div>
  ),
}));

import { renderOfferTokenPreview } from "./offer-token-preview";

beforeEach(() => {
  state.kind = "estimate";
  notFound.mockClear();
});
afterEach(cleanup);

it("passes the token estimate to the guided offer", async () => {
  render(await renderOfferTokenPreview("guided", "private-token"));
  expect(screen.getByText("guided")).toBeTruthy();
  expect(screen.getByText("1200-1800")).toBeTruthy();
});

it("renders generic copy when a lead has no usable estimate", async () => {
  state.kind = "generic";
  render(await renderOfferTokenPreview("return-preparation", "private-token"));
  expect(screen.getByText("generic")).toBeTruthy();
});

it("does not show the offer or a positive refund range when the estimate is gated", async () => {
  state.kind = "unavailable";
  const { container } = render(
    await renderOfferTokenPreview("guided", "private-token"),
  );
  expect(
    screen.getByRole("heading", { name: /can't estimate your refund/i }),
  ).toBeTruthy();
  expect(container.textContent).not.toContain("£2,000");
  expect(container.textContent).not.toContain("Do it for me");
});

it("404s an unknown token", async () => {
  state.kind = "not_found";
  await expect(renderOfferTokenPreview("guided", "guess")).rejects.toThrow(
    "NEXT_NOT_FOUND",
  );
});

it("explains an expired link without showing an offer", async () => {
  state.kind = "expired";
  render(await renderOfferTokenPreview("guided", "expired"));
  expect(screen.getByText(/link has expired/i)).toBeTruthy();
  expect(screen.queryByText("guided")).toBeNull();
});
