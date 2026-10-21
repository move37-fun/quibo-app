// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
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
vi.mock("@/lib/billing/payment-receipt-store", () => ({
  resolvePaymentReceiptPurchase: async () => ({ leadId: "lead-1" }),
}));
vi.mock("@/lib/contact/case-details", () => ({
  contactDetailsFor: async () => ({
    name: "Synthetic Customer",
    email: "synthetic@example.com",
    phone: null,
    trade: null,
  }),
}));

import Page, { metadata } from "./page";

const saveScope = vi.fn();
beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal("crypto", webcrypto);
  saveScope
    .mockReset()
    .mockImplementation(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      expect(body.proof).toEqual({ kind: "receipt", token: "a".repeat(64) });
      return Response.json({
        ok: true,
        latest:
          body.action === "read"
            ? null
            : {
                id: body.id,
                answer: body.answer,
                seq: 1,
                submittedAt: "2026-10-21T12:00:00Z",
              },
        acknowledgedId: body.id,
      });
    });
  vi.stubGlobal("fetch", saveScope);
});

afterEach(() => {
  cleanup();
  read.mockReset();
  vi.unstubAllGlobals();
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
  await waitFor(() =>
    expect(
      screen.getByRole("radio", { name: "No" }).getAttribute("aria-disabled"),
    ).not.toBe("true"),
  );
  fireEvent.click(screen.getByRole("radio", { name: "No" }));
  expect(
    await screen.findByRole("heading", {
      name: "File your return online, step by step",
    }),
  ).toBeTruthy();
  expect(metadata.referrer).toBe("no-referrer");
  expect(metadata.robots).toMatchObject({ index: false, follow: false });
});
it("refuses a revoked or unpaid receipt without showing the guide", async () => {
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
  await waitFor(() =>
    expect(
      screen.getByRole("radio", { name: "Yes" }).getAttribute("aria-disabled"),
    ).not.toBe("true"),
  );
  fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
  await screen.findByText("Answer saved.");
  expect(screen.queryByRole("table")).toBeNull();
  expect(
    screen.queryByRole("link", { name: /File online with HMRC/ }),
  ).toBeNull();
  expect(
    screen.getByLabelText("How much extra income did you earn?"),
  ).toBeTruthy();
  expect(screen.queryByLabelText("Your name")).toBeNull();
  expect(screen.queryByLabelText("Supporting documents")).toBeNull();
});
