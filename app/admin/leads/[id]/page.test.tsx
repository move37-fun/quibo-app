// @vitest-environment jsdom
import "@/test/dom-stubs";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  Children,
  isValidElement,
  type ReactElement,
  type ReactNode,
} from "react";
import { afterEach, expect, it, vi } from "vitest";
import LeadDetailTabs from "@/components/admin/LeadDetailTabs";
import type { LeadDetail } from "@/lib/admin/lead-detail";
import LeadDetailPage from "./page";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: () => {
    throw new Error("not_found");
  },
}));
vi.mock("@/lib/admin/lead-workflow", () => ({
  listAdminProfiles: async () => [],
  MAX_NOTE_LENGTH: 2000,
}));
vi.mock("@/lib/admin/lead-answers-data", () => ({
  loadAdminLeadAnswers: async () => ({
    answerStatus: "ready",
    proposalStatus: "none",
    expense: { status: "unavailable" },
    taxAnswers: [],
    vehicleAnswers: [],
    otherExpenseAnswers: [],
  }),
}));
vi.mock("@/lib/admin/document-transactions-load", () => ({
  loadDocumentTransactions: async () => ({
    kind: "ready",
    rows: [
      {
        sourceFileIndex: 0,
        name: "SCREWFIX PURCHASE",
        merchant: "screwfix",
        category: "Materials",
        reasoning: "Building supplies",
      },
    ],
  }),
}));
vi.mock("@/lib/admin/documents", () => ({
  loadAllAdminDocumentsForLead: async () => [
    {
      id: "document-1",
      batchId: "canonical-batch",
      processingGroupId: "batch-1",
      leadId: "lead-1",
      documentType: "bank",
      fileIndex: 0,
      storagePath: "lead/bank.pdf",
      name: "bank.pdf",
      uploadedAt: "2026-10-01",
      categorization: "Not categorised",
      parseReadFailed: false,
      parse: {
        name: "bank.pdf",
        path: "lead/bank.pdf",
        status: "reconciled",
        reconCode: null,
        detail: null,
      },
    },
  ],
}));
vi.mock("@/lib/admin/lead-detail", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin/lead-detail")>()),
  getLeadDetail: async (): Promise<LeadDetail> => ({
    lead: { id: "lead-1", name: "Test lead", tax_year: "2025/26" },
    cisDocuments: [],
    bankStatements: [
      { id: "batch-1", files: [{ path: "lead/bank.pdf", name: "bank.pdf" }] },
    ],
    bankParse: [],
    payments: [],
    declarations: [],
    events: [],
    submissions: [],
    messages: [],
    notes: [],
    auditTrail: [],
    waContact: null,
    waWindowOpen: false,
    importBatch: null,
    artifacts: null,
  }),
}));

afterEach(cleanup);

/** Render the real tabs returned by the server page, excluding unrelated sidebar controls. */
function findTabs(node: ReactNode): ReactElement | undefined {
  for (const child of Children.toArray(node)) {
    if (!isValidElement<{ children?: ReactNode }>(child)) continue;
    if (child.type === LeadDetailTabs) return child;
    const found = findTabs(child.props.children);
    if (found) return found;
  }
}

it("keeps transaction data available when opening Documents from an initial Overview render", async () => {
  window.history.replaceState({}, "", "/admin/leads/lead-1");
  const page = await LeadDetailPage({
    params: Promise.resolve({ id: "lead-1" }),
    searchParams: Promise.resolve({}),
  });
  const tabs = findTabs(page);
  if (!tabs) throw new Error("Lead tabs missing");
  render(tabs);
  expect(
    screen.getByRole("tab", { name: "Overview" }).getAttribute("aria-selected"),
  ).toBe("true");
  fireEvent.click(screen.getByRole("tab", { name: "Documents" }));
  fireEvent.click(screen.getByRole("button", { name: "Details for bank.pdf" }));
  const dialog = await screen.findByRole("dialog");
  expect(within(dialog).getByText("SCREWFIX PURCHASE")).toBeTruthy();
  expect(within(dialog).getByText("Building supplies")).toBeTruthy();
  expect(
    within(dialog).queryByText(/Couldn't load transaction details/),
  ).toBeNull();
});
