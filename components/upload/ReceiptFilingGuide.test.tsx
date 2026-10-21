// @vitest-environment jsdom
import { webcrypto } from "node:crypto";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { ReceiptFilingGuide } from "./ReceiptFilingGuide";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("keeps the receipt guide mounted during a focus recheck", async () => {
  vi.stubGlobal("crypto", webcrypto);
  let reads = 0;
  let finishRead!: (response: Response) => void;
  const no = {
    id: "saved-no",
    answer: "no",
    seq: 1,
    submittedAt: "2026-10-21T12:00:00Z",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      reads += 1;
      if (reads === 1) return Response.json({ ok: true, latest: no });
      return new Promise<Response>((resolve) => {
        finishRead = resolve;
      });
    }),
  );
  const { container } = render(
    <ReceiptFilingGuide
      receiptToken="synthetic-receipt"
      handover={{ taxYear: "2025/26", business: [], figures: [] }}
    />,
  );
  await screen.findByRole("heading", {
    name: "File your return online, step by step",
  });
  expect(container.querySelector("#filing-table")).toBeNull();
  const guide = container.querySelector('[data-slot="online-filing-guidance"]');
  act(() => window.dispatchEvent(new Event("focus")));
  await waitFor(() => expect(reads).toBe(2));
  expect(container.querySelector('[data-slot="online-filing-guidance"]')).toBe(
    guide,
  );
  expect(guide?.parentElement?.classList.contains("invisible")).toBe(true);
  expect(guide?.parentElement?.hasAttribute("inert")).toBe(true);
  await act(async () => finishRead(Response.json({ ok: true, latest: no })));
  expect(container.querySelector('[data-slot="online-filing-guidance"]')).toBe(
    guide,
  );
  expect(guide?.parentElement?.classList.contains("invisible")).toBe(false);
});
