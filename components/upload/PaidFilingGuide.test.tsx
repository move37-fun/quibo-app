// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { PaidFilingGuide } from "./PaidFilingGuide";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
it.each(["token", "session"] as const)(
  "loads only saved boxes using the %s proof and selected revision",
  async (kind) => {
    const ownership =
      kind === "token" ? { kind, token: "private" } : { kind, leadId: "mine" };
    const fetcher = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        handover: { taxYear: "2025/26", business: [], figures: [] },
      }),
    });
    vi.stubGlobal("fetch", fetcher);
    render(<PaidFilingGuide ownership={ownership} revisionId="published" />);
    await screen.findByRole("heading", {
      name: "File your return online, step by step",
    });
    expect(screen.queryByRole("table")).toBeNull();
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe("/api/prepared-return?format=boxes");
    expect(JSON.parse(init.body)).toEqual({
      ownership,
      revisionId: "published",
    });
    expect(init.cache).toBe("no-store");
  },
);
it("keeps the purchase recoverable after a failed read without requesting payment or a document", async () => {
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        handover: { taxYear: "2025/26", business: [], figures: [] },
      }),
    });
  vi.stubGlobal("fetch", fetcher);
  render(<PaidFilingGuide ownership={{ kind: "token", token: "mine" }} />);
  await screen.findByRole("alert");
  fireEvent.click(
    screen.getByRole("button", { name: "Try loading my guide again" }),
  );
  await screen.findByRole("heading", {
    name: "File your return online, step by step",
  });
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(
    fetcher.mock.calls.every(([url]) => url.endsWith("format=boxes")),
  ).toBe(true);
});
