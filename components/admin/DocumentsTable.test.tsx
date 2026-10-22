// @vitest-environment jsdom
import "@/test/dom-stubs";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { DocumentsTable } from "./DocumentsTable";
import type { DocumentBatch } from "./LeadDocuments";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const batch: DocumentBatch = {
  id: "batch",
  kind: "statement",
  receivedAt: "2026-01-01",
  account: "Current account",
  files: [
    {
      documentId: "card",
      name: "card.pdf",
      path: "lead/card.pdf",
      sourceType: "credit_card",
      type: "application/pdf",
      size: 2000,
    },
    {
      documentId: "bank",
      name: "bank.pdf",
      path: "lead/bank.pdf",
      sourceType: "bank",
    },
  ],
  parse: {
    readFailed: false,
    files: [
      {
        path: "lead/card.pdf",
        name: "card.pdf",
        status: "unparsed",
        reconCode: null,
        detail: null,
      },
      {
        path: "lead/bank.pdf",
        name: "bank.pdf",
        status: "reconciled",
        reconCode: null,
        detail: null,
      },
    ],
  },
  categorization: "Not categorised",
  actions: null,
};
it("searches filenames within a lead without mutating the original parse index", () => {
  render(<DocumentsTable batches={[batch]} parsingEnabled={false} />);
  fireEvent.change(
    screen.getByRole("searchbox", { name: "Search documents" }),
    { target: { value: "card.pdf" } },
  );
  expect(screen.queryByRole("button", { name: "bank.pdf" })).toBeNull();
  expect(
    screen.getByRole("button", { name: "Details for card.pdf" }),
  ).toBeTruthy();
});
it("filters types without changing parse indices and shows categorisation beside each file", async () => {
  const fetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({
      path: "lead/card.pdf",
      outcome: "reconciled",
      stored: true,
    }),
  }));
  vi.stubGlobal("fetch", fetch);
  render(<DocumentsTable batches={[batch]} parsingEnabled />);
  const card = screen
    .getByRole("button", { name: "card.pdf" })
    .closest("tr") as HTMLTableRowElement;
  expect(within(card).getByText("Not categorised")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Credit card" }));
  expect(screen.queryByRole("button", { name: "bank.pdf" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Details for card.pdf" }));
  fireEvent.click(await screen.findByRole("button", { name: "Parse 1 file" }));
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ body: JSON.stringify({ index: 0 }) }),
    ),
  );
});
it("opens the filename in a tab through canonical audited access", async () => {
  const fetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({ url: "https://fixture.invalid/file.pdf" }),
  }));
  vi.stubGlobal("fetch", fetch);
  const tab = {
    opener: window,
    document: document.implementation.createHTMLDocument(),
    location: { href: "about:blank" },
    close: vi.fn(),
  };
  vi.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
  render(<DocumentsTable batches={[batch]} parsingEnabled={false} />);
  fireEvent.click(screen.getByRole("button", { name: "card.pdf" }));
  expect(tab.opener).toBeNull();
  await waitFor(() =>
    expect(fetch).toHaveBeenCalledWith(
      "/api/admin/file-url",
      expect.objectContaining({ body: JSON.stringify({ documentId: "card" }) }),
    ),
  );
  expect(screen.queryByRole("dialog")).toBeNull();
});

it("uses column-header navigation to sort the full global inventory and retains its filters", () => {
  render(
    <DocumentsTable
      batches={[batch]}
      parsingEnabled={false}
      showLead
      filterHrefBase="/admin/documents"
      initialSearch="bank"
      initialType="bank"
      initialSort="uploaded_at:desc"
    />,
  );
  const name = screen.getByRole("link", { name: "Document name" });
  const url = new URL(name.getAttribute("href") ?? "", "http://localhost");
  expect(url.searchParams.get("sort")).toBe("name:asc");
  expect(url.searchParams.get("q")).toBe("bank");
  expect(url.searchParams.get("type")).toBe("bank");
  expect(url.searchParams.has("page")).toBe(false);
  expect(
    screen
      .getByRole("columnheader", { name: "Upload date" })
      .getAttribute("aria-sort"),
  ).toBe("descending");
  expect(screen.queryByRole("button", { name: "Actions" })).toBeNull();
});
