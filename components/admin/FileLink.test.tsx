// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { FileLink } from "./FileLink";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("opens a tab during the click and navigates only after audited file access succeeds", async () => {
  let resolve: (value: unknown) => void = () => {};
  const response = new Promise((done) => {
    resolve = done;
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(() => response),
  );
  const tab = {
    document: document.implementation.createHTMLDocument(),
    opener: window,
    location: { href: "about:blank" },
    close: vi.fn(),
  };
  const open = vi
    .spyOn(window, "open")
    .mockReturnValue(tab as unknown as Window);
  render(
    <FileLink bucket="bank-statements" path="lead/bank.pdf" name="bank.pdf" />,
  );
  fireEvent.click(screen.getByRole("button", { name: "bank.pdf" }));
  expect(open).toHaveBeenCalledWith("about:blank", "_blank");
  expect(tab.opener).toBeNull();
  resolve({
    ok: true,
    json: async () => ({ url: "https://files.example/bank.pdf" }),
  });
  await waitFor(() =>
    expect(tab.location.href).toBe("https://files.example/bank.pdf"),
  );
});

it("closes the waiting tab when auditing refuses access", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({
      ok: false,
      json: async () => ({ error: "audit_unavailable" }),
    })),
  );
  const tab = {
    document: document.implementation.createHTMLDocument(),
    opener: window,
    location: { href: "about:blank" },
    close: vi.fn(),
  };
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  render(
    <FileLink bucket="bank-statements" path="lead/bank.pdf" name="bank.pdf" />,
  );
  fireEvent.click(screen.getByRole("button", { name: "bank.pdf" }));
  await waitFor(() => expect(tab.close).toHaveBeenCalled());
  expect(
    screen.getByRole("button", { name: "Can't log access. Retry" }),
  ).toBeTruthy();
  expect(tab.location.href).toBe("about:blank");
});

it("requests a WhatsApp file by message ID without sending its storage path", async () => {
  const fetcher = vi.fn(async (_url: string, _init: RequestInit) => ({
    ok: false,
    json: async () => ({ error: "not_available" }),
  }));
  vi.stubGlobal("fetch", fetcher);
  const tab = {
    document: document.implementation.createHTMLDocument(),
    opener: window,
    location: { href: "about:blank" },
    close: vi.fn(),
  };
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  render(
    <FileLink
      messageId="00000000-0000-4000-8000-000000000001"
      name="statement.pdf"
      appearance="link"
    />,
  );
  fireEvent.click(
    screen.getByRole("button", { name: "statement.pdf, opens in a new tab" }),
  );
  await waitFor(() => expect(fetcher).toHaveBeenCalled());
  expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toEqual({
    messageId: "00000000-0000-4000-8000-000000000001",
  });
});
