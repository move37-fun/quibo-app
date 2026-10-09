// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StatementCoverage } from "./StatementCoverage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("StatementCoverage", () => {
  it("opens a dashboard document through its verified batch address", async () => {
    const popup = { opener: null, location: { href: "" }, close: vi.fn() };
    vi.stubGlobal(
      "open",
      vi.fn(() => popup),
    );
    const fetcher = vi.fn(
      async (_input: RequestInfo | URL, _init?: RequestInit) =>
        new Response(
          JSON.stringify({ url: "https://example.test/statement" }),
          { status: 200 },
        ),
    );
    vi.stubGlobal("fetch", fetcher);
    render(
      <StatementCoverage
        taxYear="2025/26"
        ownership={{ kind: "session", leadId: "lead-1" }}
        files={[
          {
            name: "bank.pdf",
            family: "bank",
            state: "read",
            periodStart: "2025-04-06",
            periodEnd: "2025-05-05",
            address: { kind: "batch_index", groupId: "batch-1", index: 0 },
          },
        ]}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", {
        name: /April bank statements.*Show details/i,
      }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Open bank.pdf in a new tab" }),
    );
    await waitFor(() => expect(fetcher).toHaveBeenCalled());
    expect(JSON.parse(String(fetcher.mock.calls[0]?.[1]?.body))).toMatchObject({
      ownership: { kind: "session", leadId: "lead-1" },
      kind: "statement",
      groupId: "batch-1",
      index: 0,
    });
    await waitFor(() =>
      expect(popup.location.href).toBe("https://example.test/statement"),
    );
  });

  it("never offers an open action without a file address", async () => {
    render(
      <StatementCoverage
        taxYear="2025/26"
        ownership={{ kind: "session", leadId: "lead-1" }}
        files={[
          {
            name: "unreadable.pdf",
            family: "credit_card",
            state: "unreadable",
            periodStart: null,
            periodEnd: null,
            address: null,
          },
        ]}
      />,
    );
    expect(
      screen.getByRole("button", {
        name: /April credit card statements.*missing/i,
      }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", {
        name: /April credit card statements.*Show details/i,
      }),
    );
    expect(
      screen.queryByRole("button", {
        name: "Open unreadable.pdf in a new tab",
      }),
    ).toBeNull();
  });
});
