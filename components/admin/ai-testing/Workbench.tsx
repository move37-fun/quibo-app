"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { DEFAULT_ADMIN_ROW_LIMIT } from "@/config/admin-tables";
import {
  MAX_BANK_STATEMENT_FILES,
  MAX_CARD_STATEMENT_FILES,
  MAX_STATEMENT_FILES,
} from "@/config/uploads";
import {
  validateCombinedTotalSize,
  validateStatementFiles,
} from "@/lib/uploads/files";
import { CasesTab, type TypedFile } from "./CasesTab";
import { CorpusTab } from "./CorpusTab";
import { PromptsTab } from "./PromptsTab";
import { RulesTab } from "./RulesTab";
import type {
  CorpusReportRow,
  PromptSummary,
  TestCaseDetail,
  TestCaseSummary,
} from "./types";

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      typeof body.error === "string" ? body.error : "Request failed.",
    );
  return body as T;
}

async function jsonPost<T>(path: string, body: unknown): Promise<T> {
  return readJson<T>(
    await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}

/** The list and case routes share the same document, run and prompt controls. */
export function Workbench({
  caseId,
  runId,
}: {
  caseId?: string;
  runId?: string;
}) {
  const router = useRouter();
  const [tab, setTab] = useState("cases");
  const [cases, setCases] = useState<TestCaseSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [casePageSize, setCasePageSize] = useState<number>(
    DEFAULT_ADMIN_ROW_LIMIT,
  );
  const casePageSizeRef = useRef<number>(DEFAULT_ADMIN_ROW_LIMIT);
  const [detail, setDetail] = useState<TestCaseDetail | null>(null);
  const [selectedRunId, setSelectedRunId] = useState<string | null>(
    runId ?? null,
  );
  const [prompts, setPrompts] = useState<PromptSummary[]>([]);
  const [reports, setReports] = useState<CorpusReportRow[]>([]);
  const [reportTotal, setReportTotal] = useState(0);
  const [reportPage, setReportPage] = useState(0);
  const [reportPageSize, setReportPageSize] = useState<number>(
    DEFAULT_ADMIN_ROW_LIMIT,
  );
  const reportPageSizeRef = useRef<number>(DEFAULT_ADMIN_ROW_LIMIT);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Null selects all uploads; an explicit selection always contains whole batches.
  const [selectedBatchIds, setSelectedBatchIds] = useState<string[] | null>(
    null,
  );

  const [caseSort, setCaseSort] = useState<string | null>(null);
  const [reportSort, setReportSort] = useState<string | null>(null);
  // Stable loaders preserve ordering on pagination without retriggering initial data loads.
  const caseSortRef = useRef<string | null>(null);
  const reportSortRef = useRef<string | null>(null);
  const loadCases = useCallback(
    async (
      nextPage: number,
      nextSort: string | null = caseSortRef.current,
      nextSize = casePageSizeRef.current,
    ) => {
      const response = await fetch(
        `/api/admin/ai-testing/cases?offset=${nextPage * nextSize}&limit=${nextSize}${nextSort ? `&sort=${encodeURIComponent(nextSort)}` : ""}`,
      );
      const result = await readJson<{
        cases: TestCaseSummary[];
        total: number;
      }>(response);
      casePageSizeRef.current = nextSize;
      setCasePageSize(nextSize);
      caseSortRef.current = nextSort;
      setCaseSort(nextSort);
      setCases(result.cases);
      setTotal(result.total);
      setPage(nextPage);
    },
    [],
  );
  const loadPrompts = useCallback(async () => {
    setPrompts(
      await readJson<PromptSummary[]>(
        await fetch("/api/admin/ai-testing/prompts"),
      ),
    );
  }, []);
  const loadReports = useCallback(
    async (
      nextPage: number,
      nextSort: string | null = reportSortRef.current,
      nextSize = reportPageSizeRef.current,
    ) => {
      setReportLoading(true);
      setReportError(null);
      try {
        const result = await readJson<{
          reports: CorpusReportRow[];
          total: number;
        }>(
          await fetch(
            `/api/admin/ai-testing/corpus?offset=${nextPage * nextSize}&limit=${nextSize}${nextSort ? `&sort=${encodeURIComponent(nextSort)}` : ""}`,
          ),
        );
        reportPageSizeRef.current = nextSize;
        setReportPageSize(nextSize);
        reportSortRef.current = nextSort;
        setReportSort(nextSort);
        setReports(result.reports);
        setReportTotal(result.total);
        setReportPage(nextPage);
      } catch (cause) {
        setReportError(
          cause instanceof Error
            ? cause.message
            : "Corpus reports unavailable.",
        );
      } finally {
        setReportLoading(false);
      }
    },
    [],
  );
  const loadDetail = useCallback(async (id: string) => {
    const loaded = await readJson<TestCaseDetail>(
      await fetch(`/api/admin/ai-testing/cases/${id}`),
    );
    setDetail(loaded);
  }, []);

  useEffect(() => {
    Promise.all([
      caseId ? loadDetail(caseId) : loadCases(0),
      loadPrompts(),
    ]).catch((cause: unknown) =>
      setError(
        cause instanceof Error ? cause.message : "AI testing unavailable.",
      ),
    );
  }, [caseId, loadCases, loadDetail, loadPrompts]);

  async function safe(action: () => Promise<void>): Promise<boolean> {
    setBusy(true);
    setError(null);
    try {
      await action();
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Action unavailable.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  function selectCase(id: string) {
    router.push(`/admin/ai-testing/cases/${id}`);
  }

  async function createCase(name: string, taxYear: string): Promise<boolean> {
    return safe(async () => {
      await jsonPost<TestCaseSummary>("/api/admin/ai-testing/cases", {
        name,
        taxYear,
      });
      await loadCases(0);
      setSelectedBatchIds(null);
      setSelectedRunId(null);
    });
  }

  async function uploadFiles(files: TypedFile[]): Promise<boolean> {
    return safe(async () => {
      if (!detail || !files.length)
        throw new Error("Choose a test case and PDFs.");
      if (validateCombinedTotalSize(files.map((item) => item.file)))
        throw new Error("The combined PDF size exceeds the upload limit.");
      for (const [kind, limit] of [
        ["bank", MAX_BANK_STATEMENT_FILES],
        ["credit_card", MAX_CARD_STATEMENT_FILES],
        ["cis", MAX_STATEMENT_FILES],
      ] as const) {
        const selected = files
          .filter((item) => item.type === kind)
          .map((item) => item.file);
        if (selected.length && validateStatementFiles(selected, limit))
          throw new Error(
            `${kind.replace("_", " ")} files must be PDFs within the upload limit.`,
          );
      }
      const form = new FormData();
      for (const item of files) form.append("files", item.file);
      form.append(
        "documentTypes",
        JSON.stringify(files.map((item) => item.type)),
      );
      await readJson(
        await fetch(
          `/api/admin/ai-testing/cases/${detail.testCase.id}/documents`,
          { method: "POST", body: form },
        ),
      );
      await loadDetail(detail.testCase.id);
    });
  }

  async function driveRun(runId: string) {
    for (let step = 0; step < 60; step++) {
      const progress = await jsonPost<{ status: string }>(
        `/api/admin/ai-testing/runs/${runId}/advance`,
        {},
      );
      if (progress.status === "completed" || progress.status === "failed")
        return;
    }
    throw new Error("Run paused after 60 steps. Use Resume to continue.");
  }

  async function startRun(draftId?: string) {
    if (!detail?.documents.length)
      throw new Error("Upload documents before running.");
    const documentIds = detail.documents
      .filter(
        (document) =>
          selectedBatchIds === null ||
          selectedBatchIds.includes(document.batchId),
      )
      .map((document) => document.id);
    if (!documentIds.length || documentIds.length > 100)
      throw new Error("Select complete batches totaling 1 to 100 PDFs.");
    const started = await jsonPost<{ id: string }>(
      `/api/admin/ai-testing/cases/${detail.testCase.id}/runs`,
      {
        documentIds,
        ...(draftId ? { draftId } : {}),
      },
    );
    try {
      await driveRun(started.id);
    } finally {
      await loadDetail(detail.testCase.id);
      setSelectedRunId(started.id);
      setTab("cases");
    }
  }

  async function runPublished() {
    await safe(() => startRun());
  }
  async function resumeRun(id: string) {
    await safe(async () => {
      await driveRun(id);
      if (detail) await loadDetail(detail.testCase.id);
      setSelectedRunId(id);
    });
  }
  async function runDraft(id: string) {
    setBusy(true);
    setError(null);
    try {
      await startRun(id);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Run unavailable.");
      throw cause;
    } finally {
      setBusy(false);
    }
  }

  async function deleteCase(): Promise<boolean> {
    return safe(async () => {
      if (!detail) throw new Error("Select a test case.");
      const response = await fetch(
        `/api/admin/ai-testing/cases/${detail.testCase.id}`,
        { method: "DELETE" },
      );
      const result = await response.json().catch(() => null);
      if (response.ok && result?.status === "deleted") {
        setDetail(null);
        setSelectedRunId(null);
        await Promise.all([loadCases(page), loadPrompts()]);
        if (caseId) router.replace("/admin/ai-testing");
        return;
      }
      if (result?.status === "retry_required") {
        await loadDetail(detail.testCase.id);
        throw new Error(
          "Deletion needs retry. Private files or saved results still need cleanup.",
        );
      }
      throw new Error(
        response.status === 409
          ? "This case is processing. Retry deletion when its upload or run finishes."
          : "Could not delete this test case.",
      );
    });
  }

  return (
    <div className="space-y-4">
      {error && (
        <Alert variant="destructive">
          <AlertTitle>AI testing action failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Tabs
        className="min-w-0 gap-5"
        value={tab}
        onValueChange={(value) => {
          setTab(value);
          if (value === "corpus") void loadReports(0);
        }}
      >
        {/* Match the lead profile tabs, with scrolling confined to the tab bar. */}
        <div className="overflow-x-auto overflow-y-hidden">
          <TabsList className="w-max min-w-full justify-start">
            <TabsTrigger value="cases">Cases and runs</TabsTrigger>
            <TabsTrigger value="prompts">Prompts</TabsTrigger>
            <TabsTrigger value="rules">Rules</TabsTrigger>
            <TabsTrigger value="corpus">Corpus reports</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="cases">
          {caseId && !detail ? (
            <p role="status" className="text-sm text-muted-foreground">
              {error ? "This case could not be loaded." : "Loading case…"}
            </p>
          ) : (
            <CasesTab
              key={detail?.testCase.id ?? "empty"}
              cases={cases}
              sort={caseSort}
              onSort={(next) => {
                void safe(() => loadCases(0, next));
              }}
              total={total}
              page={page}
              pageSize={casePageSize}
              onPageSizeChange={(size) => {
                void safe(() => loadCases(0, caseSortRef.current, size));
              }}
              detail={detail}
              selectedRunId={selectedRunId}
              busy={busy}
              onPage={(next) => {
                void safe(() => loadCases(next));
              }}
              onSelectCase={(id) => {
                selectCase(id);
              }}
              onCreate={createCase}
              onUpload={uploadFiles}
              onRun={runPublished}
              onResume={resumeRun}
              onSelectRun={setSelectedRunId}
              onDelete={deleteCase}
              selectedBatchIds={selectedBatchIds ?? undefined}
              onToggleBatch={(batchId) =>
                setSelectedBatchIds((current) => {
                  const selected = current ?? [
                    ...new Set(
                      detail?.documents.map((document) => document.batchId) ??
                        [],
                    ),
                  ];
                  return selected.includes(batchId)
                    ? selected.filter((id) => id !== batchId)
                    : [...selected, batchId];
                })
              }
            />
          )}
        </TabsContent>
        <TabsContent value="prompts">
          <PromptsTab
            prompts={prompts}
            detail={detail}
            onRefresh={loadPrompts}
            onStartDraft={runDraft}
          />
        </TabsContent>
        <TabsContent value="rules">
          <RulesTab />
        </TabsContent>
        <TabsContent value="corpus">
          <CorpusTab
            reports={reports}
            sort={reportSort}
            onSort={(next) => {
              void loadReports(0, next);
            }}
            total={reportTotal}
            page={reportPage}
            pageSize={reportPageSize}
            onPageSizeChange={(size) => {
              void loadReports(0, reportSortRef.current, size);
            }}
            loading={reportLoading}
            error={reportError}
            onPage={(next) => {
              void loadReports(next);
            }}
            onOpenCase={(caseId, runId) => {
              router.push(
                `/admin/ai-testing/cases/${caseId}${runId ? `?run=${encodeURIComponent(runId)}` : ""}`,
              );
            }}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
