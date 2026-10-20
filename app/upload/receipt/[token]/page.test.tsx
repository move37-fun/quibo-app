// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../../../test/dom-stubs";

const read = vi.hoisted(() => vi.fn());
vi.mock("@/app/api/prepared-return/route", () => ({ POST: read }));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not_found");
  },
}));
vi.mock("@/components/contact/SupportDialog", () => ({
  SupportDialog: () => <button type="button">Support</button>,
}));

import Page, { metadata } from "./page";

afterEach(() => {
  cleanup();
  read.mockReset();
});
const params = Promise.resolve({ token: "a".repeat(64) });
it("uses only the paid receipt capability and protects its URL from referrers and indexing", async () => {
  read.mockImplementation(async (request: Request) => {
    expect(new URL(request.url).search).toBe("?format=boxes");
    expect(await request.json()).toEqual({ downloadToken: "a".repeat(64) });
    return Response.json({
      ok: true,
      handover: { taxYear: "2025/26", business: [], figures: [] },
    });
  });
  render(await Page({ params }));
  expect(screen.queryByRole("table")).toBeNull();
  fireEvent.click(screen.getByRole("radio", { name: "No" }));
  expect(
    screen.getByRole("table", { name: "Figures to enter on HMRC" }),
  ).toBeTruthy();
  expect(metadata.referrer).toBe("no-referrer");
  expect(metadata.robots).toMatchObject({ index: false, follow: false });
});
it("refuses a revoked or unpaid receipt without showing a table", async () => {
  read.mockResolvedValue(new Response("Not found", { status: 404 }));
  await expect(Page({ params })).rejects.toThrow("not_found");
});
it("offers recovery after a store failure rather than asking for another payment", async () => {
  read.mockResolvedValue(new Response("Unavailable", { status: 503 }));
  render(await Page({ params }));
  expect(screen.getByRole("alert").textContent).toContain(
    "You do not need to pay again",
  );
  expect(screen.queryByRole("table")).toBeNull();
});

it("keeps the receipt read-only and sends additional-page cases to inline support", async () => {
  read.mockResolvedValue(
    Response.json({
      ok: true,
      handover: { taxYear: "2025/26", business: [], figures: [] },
    }),
  );
  render(await Page({ params }));
  fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
  expect(screen.queryByRole("table")).toBeNull();
  expect(
    screen.queryByRole("link", { name: /File online with HMRC/ }),
  ).toBeNull();
  expect(screen.getByLabelText("Your name")).toBeTruthy();
  expect(screen.queryByLabelText("Supporting documents")).toBeNull();
  expect(screen.queryByText(/attach your supporting documents/)).toBeNull();
});
