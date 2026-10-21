// @vitest-environment jsdom

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import "@/test/dom-stubs";
import { CasesTab } from "./CasesTab";
import { PromptsTab } from "./PromptsTab";
import { RunDetail } from "./RunDetail";
import type { PromptSummary, TestCaseDetail } from "./types";
import { Workbench } from "./Workbench";

const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }) }));

it("saves an internal run note without changing saved extraction evidence", async () => {
  const fetcher = vi.fn(
    async (_url: string, options?: RequestInit) =>
      new Response(
        JSON.stringify(
          options?.method === "PATCH"
            ? { ok: true }
            : {
                run: {
                  id: "run-note",
                  status: "completed",
                  note: "Original",
                  requestSnapshots: [],
                },
                files: [],
                proposals: [],
              },
        ),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  render(<RunDetail runId="run-note" />);
  const editor = await screen.findByRole("textbox", {
    name: "Internal run note",
  });
  expect((editor as HTMLTextAreaElement).value).toBe("Original");
  fireEvent.change(editor, {
    target: { value: "Reviewed against source PDF" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save note" }));
  await screen.findByText("Note saved.");
  expect(fetcher).toHaveBeenLastCalledWith(
    "/api/admin/ai-testing/runs/run-note",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: "Reviewed against source PDF" }),
    },
  );
});

const draft = {
  id: "draft-1",
  kind: "bank_parse",
  version: 2,
  status: "draft",
  isActive: false,
  template: "Read the bank statement",
  renderedText: "Read the bank statement",
  contentSha256: "d".repeat(64),
  changeNote: "Clarify extraction",
  publishedAt: null,
} satisfies PromptSummary;
const active = {
  ...draft,
  id: "active-1",
  version: 1,
  status: "published",
  isActive: true,
  contentSha256: "a".repeat(64),
} satisfies PromptSummary;
const detail: TestCaseDetail = {
  testCase: {
    id: "case-1",
    name: "Fixture",
    taxYear: "2025/26",
    createdAt: "now",
  },
  documents: [
    {
      id: "file-1",
      batchId: "batch-1",
      type: "bank",
      index: 0,
      name: "Bank.pdf",
      sha256: "a".repeat(64),
      sizeBytes: 10,
      uploadedAt: "now",
    },
  ],
  runs: [
    {
      id: "baseline-1",
      status: "completed",
      createdAt: "now",
      finishedAt: "now",
      promptVersionIds: { bank_parse: "active-1" },
      documentIds: ["file-1"],
      note: null,
    },
    {
      id: "draft-run-1",
      status: "completed",
      createdAt: "now",
      finishedAt: "now",
      promptVersionIds: { bank_parse: "draft-1" },
      documentIds: ["file-1"],
      note: null,
    },
  ],
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
beforeEach(() => {
  vi.clearAllMocks();
});

it("loads private corpus reports on tab selection and opens the linked case run", async () => {
  const fetcher = vi.fn(async (url: string) => {
    if (url.includes("/corpus?"))
      return new Response(
        JSON.stringify({
          total: 1,
          reports: [
            {
              id: "report-1",
              scenario_id: "van-finance",
              fixture_version: "v1",
              case_id: "case-1",
              run_id: "run-1",
              status: "passed",
              created_at: "now",
              updated_at: "now",
              report: {
                scenarioId: "van-finance",
                status: "passed",
                executor: "live",
                caseIds: ["case-1"],
                runIds: ["run-1"],
                sourceHashes: {},
                modelCalls: 1,
                artifacts: [],
                actual: {},
                diffs: [],
              },
            },
          ],
        }),
      );
    if (url.endsWith("/cases/case-1"))
      return new Response(JSON.stringify(detail));
    if (url.includes("/cases?"))
      return new Response(JSON.stringify({ cases: [], total: 0 }));
    if (url.endsWith("/prompts")) return new Response(JSON.stringify([]));
    if (url.endsWith("/runs/run-1/results"))
      return new Response(
        JSON.stringify({
          run: { id: "run-1", status: "completed", requestSnapshots: [] },
          files: [],
          proposals: [],
        }),
      );
    return new Response(JSON.stringify({ error: "unexpected route" }), {
      status: 404,
    });
  });
  vi.stubGlobal("fetch", fetcher);
  render(<Workbench />);
  fireEvent.click(screen.getByRole("tab", { name: "Corpus reports" }));
  fireEvent.click(
    await screen.findByRole("button", { name: "Inspect van-finance" }),
  );
  fireEvent.click(screen.getByRole("button", { name: "Open linked case" }));
  expect(push).toHaveBeenCalledWith("/admin/ai-testing/cases/case-1?run=run-1");
});

it("selects complete batches so retained case uploads can be tested separately", () => {
  const toggle = vi.fn();
  render(
    <CasesTab
      cases={[]}
      total={0}
      page={0}
      pageSize={10}
      onPageSizeChange={vi.fn()}
      detail={detail}
      selectedRunId={null}
      busy={false}
      onPage={vi.fn()}
      onSelectCase={vi.fn()}
      onCreate={vi.fn()}
      onUpload={vi.fn()}
      onRun={vi.fn()}
      onResume={vi.fn()}
      onSelectRun={vi.fn()}
      onDelete={vi.fn()}
      selectedBatchIds={[]}
      onToggleBatch={toggle}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Run published prompts" }),
  ).toHaveProperty("disabled", true);
  fireEvent.click(screen.getByRole("checkbox", { name: /Include batch/ }));
  expect(toggle).toHaveBeenCalledWith("batch-1");
});

it("labels each upload file type and keeps run actions keyboard reachable", () => {
  const upload = vi.fn().mockResolvedValue(true);
  const run = vi.fn().mockResolvedValue(undefined);
  render(
    <CasesTab
      cases={[detail.testCase]}
      total={1}
      page={0}
      pageSize={10}
      onPageSizeChange={vi.fn()}
      detail={detail}
      selectedRunId={null}
      busy={false}
      onPage={vi.fn()}
      onSelectCase={vi.fn()}
      onCreate={vi.fn().mockResolvedValue(true)}
      onUpload={upload}
      onRun={run}
      onResume={vi.fn()}
      onSelectRun={vi.fn()}
      onDelete={vi.fn().mockResolvedValue(true)}
    />,
  );
  expect(
    screen.getByRole("button", { name: "Run published prompts" }),
  ).toBeTruthy();
  fireEvent.keyDown(
    screen.getByRole("button", { name: "Run published prompts" }),
    { key: "Enter" },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Run published prompts" }),
  );
  expect(run).toHaveBeenCalledTimes(1);
  const file = new File(["%PDF-1.7"], "sample.pdf", {
    type: "application/pdf",
  });
  fireEvent.change(screen.getByLabelText("Add PDF copies"), {
    target: { files: [file] },
  });
  expect(
    screen.getByRole("combobox", { name: "Document type for sample.pdf" }),
  ).toBeTruthy();
  fireEvent.change(
    screen.getByRole("combobox", { name: "Document type for sample.pdf" }),
    { target: { value: "cis" } },
  );
  const uploadForm = screen
    .getByRole("button", { name: "Upload 1 PDF" })
    .closest("form");
  if (!uploadForm) throw new Error("Upload form missing");
  fireEvent.submit(uploadForm);
  return waitFor(() =>
    expect(upload).toHaveBeenCalledWith([
      expect.objectContaining({ type: "cis", file }),
    ]),
  );
});

it("shows a failed file beside a successful one and separates model reason from code override", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          run: {
            id: "run-1",
            status: "failed",
            requestSnapshots: [
              {
                kind: "bank_parse",
                documentId: "file-1",
                blocks: [{ type: "text", text: "prompt" }],
              },
            ],
          },
          files: [
            {
              document: {
                documentId: "file-1",
                name: "Good.pdf",
                documentType: "bank",
              },
              outcome: "reconciled",
              attempts: 1,
              parsed: { closingBalancePence: 100 },
              code: null,
              promptSha256: "hash",
            },
            {
              document: {
                documentId: "file-2",
                name: "Bad.pdf",
                documentType: "bank",
              },
              outcome: "failed",
              attempts: 1,
              parsed: null,
              code: "balance_mismatch",
              promptSha256: null,
            },
          ],
          proposals: [
            {
              batchId: "batch-1",
              merchantKey: "shop",
              outcome: "proposed",
              modelCategory: "travel",
              modelConfidence: "medium",
              modelReason: "Travel merchant",
              codeOverride: "deny list",
              category: null,
            },
          ],
        }),
      ),
    ),
  );
  render(<RunDetail runId="run-1" />);
  expect(await screen.findByText("Good.pdf")).toBeTruthy();
  expect(screen.getByText("Bad.pdf")).toBeTruthy();
  expect(screen.getByText("Reason: balance_mismatch")).toBeTruthy();
  expect(screen.getByText("Model reason: Travel merchant")).toBeTruthy();
  expect(screen.getByText("Code override: deny list")).toBeTruthy();
  expect(screen.getByText("Exact saved requests")).toBeTruthy();
  const popup = { location: { href: "" }, close: vi.fn() };
  vi.spyOn(window, "open").mockReturnValue(popup as unknown as Window);
  const signedFetch = vi.fn(async (_url: string, options?: RequestInit) => {
    expect(options?.method).toBe("POST");
    expect(JSON.parse(String(options?.body))).toEqual({ documentId: "file-1" });
    return new Response(
      JSON.stringify({ url: "https://example.invalid/signed" }),
    );
  });
  vi.stubGlobal("fetch", signedFetch);
  fireEvent.click(
    screen.getAllByRole("button", { name: "Open source PDF" })[0],
  );
  await waitFor(() =>
    expect(popup.location.href).toBe("https://example.invalid/signed"),
  );
  expect(signedFetch).toHaveBeenCalledTimes(1);
});

it("requires a viewed comparison and explicit acknowledgment before publication", async () => {
  const requests: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options?: RequestInit) => {
      requests.push(`${options?.method ?? "GET"} ${url}`);
      if (url.endsWith("/contract"))
        return new Response(
          JSON.stringify({
            settings: {
              bank_parse: { model: "fixture", maxTokens: 1, effort: "high" },
            },
            schemaHashes: { bank_parse: "schema" },
            schemas: { bank_parse: {} },
          }),
        );
      if (url.endsWith("/comparisons") && options?.method === "POST")
        return new Response(
          JSON.stringify({
            comparison: {
              files: [
                {
                  documentId: "file-1",
                  beforeOutcome: "reconciled",
                  afterOutcome: "reconciled",
                  fields: [
                    { path: "balance", before: 1, after: 2, changed: true },
                  ],
                },
              ],
              proposals: [],
              summary: {
                changedFields: 1,
                comparedFiles: 1,
                comparedGroups: 0,
              },
            },
            receipt: {
              draftId: "draft-1",
              draftRunId: "draft-run-1",
              baselineRunId: "baseline-1",
              baselineVersionId: "active-1",
              baselineHash: "a",
              draftHash: "d",
              kind: "bank_parse",
            },
          }),
        );
      if (url.endsWith("/comparisons") && options?.method === "PATCH")
        return new Response(JSON.stringify({ action: "acknowledge" }));
      if (url.endsWith("/publish"))
        return new Response(JSON.stringify({ action: "published" }));
      throw new Error(`Unexpected ${url}`);
    }),
  );
  render(
    <PromptsTab
      prompts={[active, draft]}
      detail={detail}
      onRefresh={vi.fn().mockResolvedValue(undefined)}
      onStartDraft={vi.fn().mockResolvedValue(undefined)}
    />,
  );
  fireEvent.change(screen.getByRole("combobox", { name: "Version" }), {
    target: { value: "draft-1" },
  });
  fireEvent.change(
    screen.getByRole("combobox", { name: "Published baseline run" }),
    { target: { value: "baseline-1" } },
  );
  fireEvent.change(screen.getByRole("combobox", { name: "Draft run" }), {
    target: { value: "draft-run-1" },
  });
  expect(screen.queryByRole("button", { name: "Publish draft" })).toBeNull();
  fireEvent.click(
    screen.getByRole("button", { name: "Open saved comparison" }),
  );
  expect(await screen.findByText("Behavioral comparison")).toBeTruthy();
  expect(
    (screen.getByRole("button", { name: "Publish draft" }) as HTMLButtonElement)
      .disabled,
  ).toBe(true);
  fireEvent.click(
    screen.getByRole("button", { name: "I reviewed this comparison" }),
  );
  await waitFor(() =>
    expect(
      (
        screen.getByRole("button", {
          name: "Publish draft",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  expect(requests).toContain("PATCH /api/admin/ai-testing/comparisons");
  expect(requests).not.toContain("POST /api/admin/ai-testing/publish");
  fireEvent.click(screen.getByRole("button", { name: "Publish draft" }));
  expect(await screen.findByRole("dialog")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Confirm publication" }));
  await waitFor(() =>
    expect(requests).toContain("POST /api/admin/ai-testing/publish"),
  );
});

it("requires deletion confirmation and keeps a failed cleanup available to retry", async () => {
  const onDelete = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  const props = {
    cases: [detail.testCase],
    total: 1,
    page: 0,
    pageSize: 10,
    onPageSizeChange: vi.fn(),
    detail,
    selectedRunId: null,
    busy: false,
    onPage: vi.fn(),
    onSelectCase: vi.fn(),
    onCreate: vi.fn().mockResolvedValue(true),
    onUpload: vi.fn().mockResolvedValue(true),
    onRun: vi.fn(),
    onResume: vi.fn(),
    onSelectRun: vi.fn(),
    onDelete,
  };
  const view = render(<CasesTab {...props} />);
  fireEvent.click(screen.getByRole("button", { name: "Delete test case" }));
  expect(onDelete).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm deletion" }));
  await waitFor(() => expect(onDelete).toHaveBeenCalledTimes(1));
  expect(screen.getByRole("dialog")).toBeTruthy();
  view.rerender(
    <CasesTab
      {...props}
      detail={{
        ...detail,
        testCase: { ...detail.testCase, deletionStartedAt: "now" },
      }}
    />,
  );
  expect(
    (
      screen.getByRole("button", {
        name: "Run published prompts",
        hidden: true,
      }) as HTMLButtonElement
    ).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Retry cleanup" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(onDelete).toHaveBeenCalledTimes(2);
});

it("sorts the full case list on the server and retains its order on the next page", async () => {
  const fetcher = vi.fn(
    async (url: string) =>
      new Response(
        JSON.stringify(
          url.includes("/cases?")
            ? {
                cases: [
                  {
                    id: "case-sort",
                    name: "Sortable case",
                    taxYear: "2025/26",
                    createdAt: "2026-10-01",
                  },
                ],
                total: 120,
              }
            : [],
        ),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  render(<Workbench />);
  await screen.findByRole("link", { name: "Sortable case" });
  fireEvent.click(screen.getByRole("button", { name: "Case" }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/api/admin/ai-testing/cases?offset=0&limit=10&sort=name%3Aasc",
    ),
  );
  await waitFor(() =>
    expect(
      screen
        .getByRole("columnheader", { name: "Case" })
        .getAttribute("aria-sort"),
    ).toBe("ascending"),
  );
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/api/admin/ai-testing/cases?offset=10&limit=10&sort=name%3Aasc",
    ),
  );
});

it("opens creation in a modal, retains failed input and closes only after a saved case", async () => {
  const onCreate = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce(true);
  render(
    <CasesTab
      cases={[]}
      total={0}
      page={0}
      pageSize={10}
      onPageSizeChange={vi.fn()}
      detail={null}
      selectedRunId={null}
      busy={false}
      onPage={vi.fn()}
      onSelectCase={vi.fn()}
      onCreate={onCreate}
      onUpload={vi.fn()}
      onRun={vi.fn()}
      onResume={vi.fn()}
      onSelectRun={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
  expect(screen.queryByRole("textbox", { name: "Internal name" })).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "New case" }));
  const dialog = await screen.findByRole("dialog", { name: "New test case" });
  fireEvent.change(
    within(dialog).getByRole("textbox", { name: "Internal name" }),
    { target: { value: "Synthetic test case" } },
  );
  fireEvent.click(within(dialog).getByRole("button", { name: "Create case" }));
  await waitFor(() =>
    expect(onCreate).toHaveBeenCalledWith("Synthetic test case", "2025/26"),
  );
  expect(screen.getByRole("dialog")).toBeTruthy();
  expect(
    within(dialog).getByRole("textbox", { name: "Internal name" }),
  ).toHaveProperty("value", "Synthetic test case");
  fireEvent.click(within(dialog).getByRole("button", { name: "Create case" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("opens a case from the row and provides a direct detail link", () => {
  const select = vi.fn();
  render(
    <CasesTab
      cases={[detail.testCase]}
      total={1}
      page={0}
      pageSize={10}
      onPageSizeChange={vi.fn()}
      detail={null}
      selectedRunId={null}
      busy={false}
      onPage={vi.fn()}
      onSelectCase={select}
      onCreate={vi.fn()}
      onUpload={vi.fn()}
      onRun={vi.fn()}
      onResume={vi.fn()}
      onSelectRun={vi.fn()}
      onDelete={vi.fn()}
    />,
  );
  const link = screen.getByRole("link", { name: "Fixture" });
  expect(link.getAttribute("href")).toBe("/admin/ai-testing/cases/case-1");
  const row = link.closest("tr");
  if (!row) throw new Error("Case row missing");
  fireEvent.click(row);
  fireEvent.keyDown(row, { key: "Enter" });
  expect(select).toHaveBeenCalledTimes(2);
  expect(select).toHaveBeenCalledWith("case-1");
  expect(
    screen.queryByText("Select a test case to inspect documents and runs."),
  ).toBeNull();
});

it("loads a directly opened case without showing the cases table or creation form", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async (url: string) =>
        new Response(
          JSON.stringify(url.endsWith("/cases/case-1") ? detail : []),
        ),
    ),
  );
  render(<Workbench caseId="case-1" />);
  await screen.findByRole("heading", { name: "Fixture" });
  expect(
    screen.getByRole("link", { name: "Back to cases" }).getAttribute("href"),
  ).toBe("/admin/ai-testing");
  expect(screen.queryByRole("button", { name: "New case" })).toBeNull();
  expect(screen.queryByRole("columnheader", { name: "Case" })).toBeNull();
});

it("loads ten cases by default and changes the server limit from the footer", async () => {
  const fetcher = vi.fn(
    async (url: string) =>
      new Response(
        JSON.stringify(
          url.includes("/cases?")
            ? { cases: [detail.testCase], total: 120 }
            : [],
        ),
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  render(<Workbench />);
  await screen.findByRole("link", { name: "Fixture" });
  expect(fetcher).toHaveBeenCalledWith(
    "/api/admin/ai-testing/cases?offset=0&limit=10",
  );
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/api/admin/ai-testing/cases?offset=10&limit=10",
    ),
  );
  await waitFor(() =>
    expect(
      screen.getByRole("combobox", { name: "Rows per page" }),
    ).toHaveProperty("disabled", false),
  );
  const user = (await import("@testing-library/user-event")).default.setup();
  await user.click(screen.getByRole("combobox", { name: "Rows per page" }));
  // Wait for Base UI to mount the popup before selecting its row limit.
  await user.click(await screen.findByRole("option", { name: "25" }));
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      "/api/admin/ai-testing/cases?offset=0&limit=25",
    ),
  );
});
