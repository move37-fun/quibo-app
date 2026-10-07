// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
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
  period: "2025-04-06 to 2026-04-05",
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
  expect(within(bankRow).getByText("Parsed, reconciled")).toBeTruthy();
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
  fireEvent.click(screen.getByRole("button", { name: "Parse 1 file" }));
  await waitFor(() => expect(calls).toEqual([{ index: 0 }]));
  const cardRow = screen
    .getByRole("button", { name: "card.pdf" })
    .closest("tr") as HTMLTableRowElement;
  await waitFor(() =>
    expect(within(cardRow).getByText("Parsed, reconciled")).toBeTruthy(),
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
  expect(screen.getAllByText("Parse state unavailable")).toHaveLength(2);
  expect(screen.queryByRole("button", { name: /Parse \d/ })).toBeNull();
});
