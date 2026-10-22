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
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import { CategorizeButton } from "./CategorizeButton";
import { type DocumentBatch, LeadDocuments } from "./LeadDocuments";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const batch: DocumentBatch = {
  id: "batch-1",
  kind: "statement",
  receivedAt: "2026-10-01T10:00:00Z",
  account: "Current account",
  files: [
    {
      name: "card.pdf",
      path: "lead/card.pdf",
      sourceType: "credit_card",
      size: 2048,
      type: "application/pdf",
    },
    { name: "bank.pdf", path: "lead/bank.pdf" },
  ],
  parse: {
    readFailed: false,
    files: [
      {
        name: "card.pdf",
        path: "lead/card.pdf",
        status: "unparsed",
        reconCode: null,
        detail: null,
      },
      {
        name: "bank.pdf",
        path: "lead/bank.pdf",
        status: "reconciled",
        reconCode: null,
        detail: null,
      },
    ],
  },
  categorization: "Not categorised",
  actions: null,
};

it("shows each file once in a single table with separate bank and credit card headings", () => {
  render(<LeadDocuments batches={[batch]} parsingEnabled={false} />);
  expect(screen.getAllByRole("table")).toHaveLength(1);
  expect(screen.getByRole("heading", { name: /Bank statements/ })).toBeTruthy();
  expect(
    screen.getByRole("heading", { name: /Credit card statements/ }),
  ).toBeTruthy();
  const cardRow = screen
    .getByRole("button", { name: "card.pdf" })
    .closest("tr") as HTMLTableRowElement;
  expect(within(cardRow).getByText("Not parsed")).toBeTruthy();
  expect(within(cardRow).getByText("Not categorised")).toBeTruthy();
  expect(within(cardRow).getByText(/2 KB/)).toBeTruthy();
  expect(within(cardRow).getByText("Current account")).toBeTruthy();
  const bankRow = screen
    .getByRole("button", { name: "bank.pdf" })
    .closest("tr") as HTMLTableRowElement;
  expect(within(bankRow).getByText("Reconciled")).toBeTruthy();
  expect(screen.queryByRole("button", { name: /Parse \d/ })).toBeNull();
});

it("preserves original parse indices when the displayed file categories reorder the batch", async () => {
  const calls: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, init) => {
      calls.push(JSON.parse(init.body));
      return {
        ok: true,
        json: async () => ({
          outcome: "reconciled",
          stored: true,
          path: "lead/card.pdf",
          reconCode: null,
          detail: null,
        }),
      };
    }),
  );
  render(<LeadDocuments batches={[batch]} parsingEnabled />);
  const cardRow = screen
    .getByRole("button", { name: "card.pdf" })
    .closest("tr") as HTMLTableRowElement;
  fireEvent.click(screen.getByRole("button", { name: "Details for card.pdf" }));
  fireEvent.click(await screen.findByRole("button", { name: "Parse 1 file" }));
  await waitFor(() => expect(calls).toEqual([{ index: 0 }]));
  await waitFor(() =>
    expect(within(cardRow).getByText("Reconciled")).toBeTruthy(),
  );
});

it("keeps files visible and reports unknown state when parse reads fail", () => {
  render(
    <LeadDocuments
      batches={[
        {
          ...batch,
          parse: { readFailed: true, files: [] },
          categorization: "Couldn't load categorisation",
        },
      ]}
      parsingEnabled
    />,
  );
  expect(screen.getByRole("button", { name: "card.pdf" })).toBeTruthy();
  expect(
    within(screen.getByRole("table")).getAllByText("Parse state unavailable"),
  ).toHaveLength(2);
  expect(screen.queryByRole("button", { name: /Parse \d/ })).toBeNull();
});

it("shows document properties together and opens the details action", async () => {
  render(
    <LeadDocuments
      batches={[
        { ...batch, actions: <button type="button">Categorise</button> },
      ]}
      parsingEnabled
    />,
  );
  expect(
    screen.getAllByRole("columnheader").map((cell) => cell.textContent),
  ).toEqual([
    "Document name",
    "Document type",
    "File format",
    "Account",
    "Period",
    "File size",
    "Upload date",
    "Status",
    "Categorisation (batch)",
    "Actions",
  ]);
  const row = screen
    .getByRole("button", { name: "card.pdf" })
    .closest("tr") as HTMLTableRowElement;
  expect(within(row).getByText("PDF")).toBeTruthy();
  expect(screen.queryByText("application/pdf")).toBeNull();
  expect(screen.queryByRole("button", { name: "Categorise" })).toBeNull();
  fireEvent.click(
    within(row).getByRole("button", { name: "Details for card.pdf" }),
  );
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("Current account")).toBeTruthy();
  expect(within(dialog).getByText("Not categorised")).toBeTruthy();
  expect(
    within(dialog).getByRole("button", { name: "Categorise" }),
  ).toBeTruthy();
  expect(
    within(dialog).getByRole("button", { name: "Parse 1 file" }),
  ).toBeTruthy();
});

it("opens reconciled document actions with a keyboard and retains force confirmation", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<LeadDocuments batches={[batch]} parsingEnabled />);
  screen.getByRole("button", { name: "Details for bank.pdf" }).focus();
  await userEvent.keyboard("{Enter}");
  const dialog = await screen.findByRole("dialog");
  fireEvent.click(within(dialog).getByRole("button", { name: "Send again" }));
  expect(confirm).toHaveBeenCalledOnce();
  expect(
    within(dialog).getByRole("button", {
      name: "bank.pdf, opens in a new tab",
    }),
  ).toBeTruthy();
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(document.activeElement).toBe(
    screen.getByRole("button", { name: "Details for bank.pdf" }),
  );
});

it("keeps failure diagnostics in the modal and uses a compact table status", async () => {
  render(
    <LeadDocuments
      batches={[
        {
          ...batch,
          parse: {
            readFailed: false,
            files: [
              {
                ...(batch.parse?.files[0] as NonNullable<
                  DocumentBatch["parse"]
                >["files"][number]),
                status: "failed",
                reconCode: "balance_mismatch",
                detail: "Closing balance differs",
              },
            ],
          },
        },
      ]}
      parsingEnabled
    />,
  );
  expect(screen.getByText("Failed")).toBeTruthy();
  expect(
    within(screen.getByRole("table")).queryByText(/Closing balance differs/),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Details for card.pdf" }));
  const dialog = await screen.findByRole("dialog");
  expect(
    within(dialog).getByText("balance_mismatch: Closing balance differs"),
  ).toBeTruthy();
});

it("formats image MIME types and falls back to older file extensions", () => {
  render(
    <LeadDocuments
      batches={[
        {
          ...batch,
          parse: { readFailed: false, files: [] },
          files: [
            { name: "scan.jpg", path: "scan", type: "image/jpeg" },
            { name: "statement.pdf", path: "pdf" },
          ],
        },
      ]}
      parsingEnabled={false}
    />,
  );
  expect(
    within(screen.getByRole("table")).getByText("JPEG image"),
  ).toBeTruthy();
  expect(screen.getByText("PDF")).toBeTruthy();
});

it("keeps the batch categorisation request and result when another document is opened", async () => {
  let finish: (value: unknown) => void = () => {};
  const fetchMock = vi.fn(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetchMock);
  render(
    <LeadDocuments
      batches={[
        {
          ...batch,
          actions: (
            <CategorizeButton
              batchId={batch.id}
              disabledReason={null}
              alreadyCategorized={false}
            />
          ),
        },
      ]}
      parsingEnabled
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Details for card.pdf" }));
  fireEvent.click(await screen.findByRole("button", { name: "Categorise" }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Details for bank.pdf" }));
  const running = await screen.findByRole("button", { name: "Categorising…" });
  expect(running.hasAttribute("disabled")).toBe(true);
  finish({
    ok: true,
    json: async () => ({
      batchId: batch.id,
      merchants: 1,
      proposed: 1,
      personal: 0,
      unplaceable: 0,
      neverAllowable: 0,
      stored: false,
    }),
  });
  await screen.findByText(/not recorded/i);
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Details for card.pdf" }));
  expect(
    within(await screen.findByRole("dialog")).getByText(/not recorded/i),
  ).toBeTruthy();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("does not carry a file-opening error into a different document", async () => {
  vi.spyOn(window, "open").mockReturnValue(null);
  render(<LeadDocuments batches={[batch]} parsingEnabled={false} />);
  fireEvent.click(screen.getByRole("button", { name: "Details for card.pdf" }));
  const first = await screen.findByRole("dialog");
  fireEvent.click(
    within(first).getByRole("button", { name: "card.pdf, opens in a new tab" }),
  );
  expect(within(first).getByRole("alert")).toBeTruthy();
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Details for bank.pdf" }));
  const second = await screen.findByRole("dialog");
  expect(
    within(second).getByRole("button", {
      name: "bank.pdf, opens in a new tab",
    }),
  ).toBeTruthy();
  expect(within(second).queryByRole("alert")).toBeNull();
});

it("shows only the selected document's transactions and links to the entire batch from its modal", async () => {
  render(
    <LeadDocuments
      batches={[
        {
          ...batch,
          transactions: {
            kind: "ready",
            rows: [
              {
                sourceFileIndex: 0,
                name: "CARD PURCHASE",
                merchant: "screwfix",
                category: "Materials",
                reasoning: "Building supplies",
              },
              {
                sourceFileIndex: 1,
                name: "BANK PURCHASE",
                merchant: "shell",
                category: "Travel",
                reasoning: "Fuel supplier",
              },
            ],
          },
        },
      ]}
      parsingEnabled
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Details for card.pdf" }));
  const dialog = await screen.findByRole("dialog");
  const table = within(dialog).getByRole("table", {
    name: "Review every transaction",
  });
  expect(
    within(table)
      .getAllByRole("columnheader")
      .map((cell) => cell.textContent),
  ).toEqual([
    "Transaction name",
    "Merchant",
    "Category assigned by AI",
    "AI reasoning for the assigned category",
  ]);
  expect(within(table).getByText("CARD PURCHASE")).toBeTruthy();
  expect(within(table).getByText("Building supplies")).toBeTruthy();
  expect(within(table).queryByText("BANK PURCHASE")).toBeNull();
  expect(
    within(dialog)
      .getByRole("link", { name: "View entire batch" })
      .getAttribute("href"),
  ).toBe("/admin/bank-statements/batch-1");
  await userEvent.keyboard("{Escape}");
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByRole("button", { name: "Details for bank.pdf" }));
  const second = await screen.findByRole("dialog");
  expect(
    within(second).getByRole("button", {
      name: "bank.pdf, opens in a new tab",
    }),
  ).toBeTruthy();
  expect(
    within(dialog).queryByRole("button", { name: "View file" }),
  ).toBeNull();
  expect(
    within(dialog)
      .getByRole("button", { name: "bank.pdf, opens in a new tab" })
      .closest("h2"),
  ).toBeTruthy();
  expect(
    within(dialog).getByText(/resend this document.*parsing/i),
  ).toBeTruthy();
});

it("pages files inside a batch while keeping original source indices for the details", async () => {
  const files = Array.from({ length: 12 }, (_, index) => ({
    name: `fixture-${index}.pdf`,
    path: `lead/fixture-${index}.pdf`,
    sourceType: "bank" as const,
  }));
  render(
    <LeadDocuments
      batches={[
        {
          ...batch,
          files,
          parse: {
            readFailed: false,
            files: files.map((file) => ({
              ...file,
              status: "unparsed" as const,
              reconCode: null,
              detail: null,
            })),
          },
        },
      ]}
      parsingEnabled={false}
    />,
  );
  expect(
    screen.getAllByRole("button", { name: /^Details for fixture/ }),
  ).toHaveLength(10);
  expect(
    screen.queryByRole("button", { name: "Details for fixture-10.pdf" }),
  ).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(
    screen.getAllByRole("button", { name: /^Details for fixture/ }),
  ).toHaveLength(2);
  fireEvent.click(
    screen.getByRole("button", { name: "Details for fixture-10.pdf" }),
  );
  expect(await screen.findByRole("dialog")).toBeTruthy();
  expect(
    within(screen.getByRole("dialog")).getByRole("button", {
      name: "fixture-10.pdf, opens in a new tab",
    }),
  ).toBeTruthy();
});
