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

const messageState = vi.hoisted(() => ({
  messages: [] as LeadDetail["messages"],
}));
vi.mock("@/lib/whatsapp/click-status", () => ({
  loadClickStatuses: async () => ({
    "tracked-message": {
      status: "click_recorded",
      firstClickedAt: "2026-10-30T12:00:00Z",
    },
  }),
}));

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
vi.mock("@/lib/return-scope/store", () => ({
  getReturnScopeStore: () => ({ history: async () => [] }),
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
    lead: {
      id: "lead-1",
      name: "Test lead",
      product: "other",
      tax_year: "2025/26",
    },
    cisDocuments: [],
    bankStatements: [
      { id: "batch-1", files: [{ path: "lead/bank.pdf", name: "bank.pdf" }] },
    ],
    bankParse: [],
    payments: [],
    declarations: [],
    events: [],
    submissions: [
      {
        id: "capture-1",
        seq: 1,
        leadId: "lead-1",
        profileId: null,
        taxYear: "2025/26",
        source: "capture",
        submittedAt: "2026-10-20T10:00:00Z",
        entries: [
          {
            type: "capture",
            questionId: "capture.selfDescribedTrade",
            value: "Stone mason",
            prompt: "What’s your trade?",
            questionVersion: "1",
          },
        ],
      },
    ],
    messages: messageState.messages,
    notes: [],
    auditTrail: [],
    waContact: messageState.messages.length ? "+447911123456" : null,
    waWindowOpen: false,
    importBatch: null,
    artifacts: null,
  }),
}));

const costState = vi.hoisted(() => ({ available: false }));
vi.mock("@/lib/admin/ai-costs", () => ({
  loadLeadAiCosts: async () =>
    costState.available
      ? {
          status: "available",
          summary: {
            totalNanoUsd: "1000000000",
            parsingNanoUsd: "1000000000",
            categorizationNanoUsd: "0",
            requestCount: 1,
            pricedRequestCount: 1,
            excludedRequestCount: 0,
            lastRequestedAt: null,
          },
          requests: [],
          nextCursor: null,
        }
      : { status: "unavailable" },
}));
vi.mock("@/lib/admin/ai-admission-status", () => ({
  loadLeadAiAdmissionStatus: async () => [],
}));
afterEach(() => {
  cleanup();
  costState.available = false;
  messageState.messages = [];
});

it("shows a clicked WhatsApp message on the lead's Messages tab", async () => {
  messageState.messages = [
    {
      id: "tracked-message",
      direction: "outbound",
      channel: "whatsapp",
      body: "Continue here",
      status: "delivered",
      sent_at: "2026-10-30T11:00:00Z",
      handled_at: null,
    },
  ] as LeadDetail["messages"];
  const tree = await LeadDetailPage({
    params: Promise.resolve({ id: "lead-1" }),
    searchParams: Promise.resolve({ tab: "messages" }),
  });
  render(findTabs(tree));
  expect(screen.getByText("Click recorded")).toBeTruthy();
  expect(document.querySelector('[data-slot="chat-panel"]')).toBeTruthy();
  expect(screen.queryByText("WhatsApp / SMS")).toBeNull();
});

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

it("loads AI costs even when initially opening the Documents tab", async () => {
  costState.available = true;
  const tree = await LeadDetailPage({
    params: Promise.resolve({ id: "lead-1" }),
    searchParams: Promise.resolve({ tab: "documents" }),
  });
  render(findTabs(tree));
  fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
  expect(await screen.findByText("Recorded AI cost (USD)")).toBeTruthy();
  expect(screen.getAllByText("US$1.00").length).toBeGreaterThan(0);
});
it("contains an AI cost read failure within the card", async () => {
  const tree = await LeadDetailPage({
    params: Promise.resolve({ id: "lead-1" }),
    searchParams: Promise.resolve({}),
  });
  render(findTabs(tree));
  expect(screen.getByText("AI cost information unavailable")).toBeTruthy();
  expect(screen.getByText("Contact & capture")).toBeTruthy();
});

it("shows the captured Other trade in the header, profile and capture summary with four journey steps", async () => {
  const page = await LeadDetailPage({
    params: Promise.resolve({ id: "lead-1" }),
    searchParams: Promise.resolve({}),
  });
  render(page);
  expect(screen.getAllByText("Stone mason")).toHaveLength(3);
  const journey = screen.getByText("Journey").closest('[data-slot="card"]');
  if (!journey) throw new Error("Journey card missing");
  expect(within(journey as HTMLElement).getByText("Estimate")).toBeTruthy();
  expect(within(journey as HTMLElement).getByText("Documents")).toBeTruthy();
  expect(within(journey as HTMLElement).getByText("Questions")).toBeTruthy();
  expect(within(journey as HTMLElement).getByText("Form")).toBeTruthy();
  expect(within(journey as HTMLElement).queryByText(/AI review/i)).toBeNull();
});
