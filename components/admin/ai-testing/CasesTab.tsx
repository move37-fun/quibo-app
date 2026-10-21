"use client";

import { ArrowLeft, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  AdminTable as Table,
  AdminTableRow as TableRow,
} from "@/components/admin/AdminTable";
import {
  AdminTableHead,
  AdminTableHeader,
} from "@/components/admin/AdminTableHeader";
import { AdminTablePagination } from "@/components/admin/AdminTablePagination";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { TableBody, TableCell } from "@/components/ui/table";
import { FileDropzone } from "@/components/upload/FileDropzone";
import { TAX_YEAR_OPTIONS } from "@/config/tax-rates";
import type { TestDocumentType } from "@/lib/ai-testing/cases";
import { RunDetail } from "./RunDetail";
import type { TestCaseDetail, TestCaseSummary } from "./types";

export interface TypedFile {
  id: string;
  file: File;
  type: TestDocumentType;
}

export function CasesTab({
  cases,
  sort,
  onSort,
  total,
  page,
  pageSize,
  onPageSizeChange,
  detail,
  selectedRunId,
  busy,
  onPage,
  onSelectCase,
  onCreate,
  onUpload,
  onRun,
  onResume,
  onSelectRun,
  onDelete,
  selectedBatchIds,
  onToggleBatch,
}: {
  cases: TestCaseSummary[];
  sort?: string | null;
  onSort?: (sort: string | null) => void;
  total: number;
  page: number;
  pageSize: number;
  onPageSizeChange: (size: number) => void;
  detail: TestCaseDetail | null;
  selectedRunId: string | null;
  busy: boolean;
  onPage: (page: number) => void;
  onSelectCase: (id: string) => void;
  onCreate: (name: string, taxYear: string) => Promise<boolean>;
  onUpload: (files: TypedFile[]) => Promise<boolean>;
  onRun: () => Promise<void>;
  onResume: (id: string) => Promise<void>;
  onSelectRun: (id: string) => void;
  onDelete: () => Promise<boolean>;
  selectedBatchIds?: string[];
  onToggleBatch?: (batchId: string) => void;
}) {
  const [createOpen, setCreateOpen] = useState(false);
  const [createError, setCreateError] = useState(false);
  const [name, setName] = useState("");
  const [taxYear, setTaxYear] = useState<string>(TAX_YEAR_OPTIONS[0]);
  const [files, setFiles] = useState<TypedFile[]>([]);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const isDeleting = Boolean(detail?.testCase.deletionStartedAt);
  const selectedCount =
    detail?.documents.filter(
      (document) =>
        !selectedBatchIds || selectedBatchIds.includes(document.batchId),
    ).length ?? 0;

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setCreateError(false);
    if (await onCreate(name, taxYear)) {
      setName("");
      setCreateOpen(false);
    } else {
      setCreateError(true);
    }
  }

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    const form = event.currentTarget as HTMLFormElement;
    if (await onUpload(files)) {
      setFiles([]);
      form.reset();
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      {!detail && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between gap-3">
              <CardTitle className="text-sm">
                Cases <span className="text-muted-foreground">({total})</span>
              </CardTitle>
              <Button
                size="sm"
                disabled={busy}
                onClick={() => {
                  setName("");
                  setTaxYear(TAX_YEAR_OPTIONS[0]);
                  setCreateError(false);
                  setCreateOpen(true);
                }}
              >
                <Plus aria-hidden="true" />
                New case
              </Button>
            </CardHeader>
            <CardContent className="space-y-3">
              {cases.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No test cases yet.
                </p>
              ) : (
                <Table
                  paginate={false}
                  columns={["name", "files", "run", "prompts"]}
                >
                  <AdminTableHeader>
                    <TableRow>
                      <AdminTableHead
                        disabled={busy}
                        direction={
                          sort === "name:asc"
                            ? "asc"
                            : sort === "name:desc"
                              ? "desc"
                              : false
                        }
                        onSort={
                          onSort
                            ? () =>
                                onSort(
                                  sort === "name:asc"
                                    ? "name:desc"
                                    : sort === "name:desc"
                                      ? null
                                      : "name:asc",
                                )
                            : undefined
                        }
                      >
                        Case
                      </AdminTableHead>
                      <AdminTableHead>Files</AdminTableHead>
                      <AdminTableHead>Latest run</AdminTableHead>
                      <AdminTableHead>Prompts</AdminTableHead>
                    </TableRow>
                  </AdminTableHeader>
                  <TableBody>
                    {cases.map((testCase) => (
                      <TableRow
                        key={testCase.id}
                        className={busy ? undefined : "cursor-pointer"}
                        role="link"
                        tabIndex={busy ? -1 : 0}
                        aria-disabled={busy || undefined}
                        onClick={(event) => {
                          if (
                            !busy &&
                            !(event.target as HTMLElement).closest("a")
                          )
                            onSelectCase(testCase.id);
                        }}
                        onKeyDown={(event) => {
                          if (
                            !busy &&
                            event.key === "Enter" &&
                            event.target === event.currentTarget
                          )
                            onSelectCase(testCase.id);
                        }}
                      >
                        <TableCell>
                          <Link
                            href={`/admin/ai-testing/cases/${testCase.id}`}
                            className="text-left font-medium hover:underline focus-visible:underline"
                            aria-disabled={busy || undefined}
                            tabIndex={busy ? -1 : undefined}
                            onClick={(event) => {
                              if (busy) event.preventDefault();
                            }}
                          >
                            {testCase.name}
                          </Link>
                          <span className="block text-xs text-muted-foreground">
                            {testCase.taxYear} ·{" "}
                            {new Date(testCase.createdAt).toLocaleDateString(
                              "en-GB",
                            )}
                          </span>
                        </TableCell>
                        <TableCell>{testCase.documentCount ?? 0}</TableCell>
                        <TableCell>
                          {testCase.latestRunStatus ? (
                            <Badge
                              variant={
                                testCase.latestRunStatus === "completed"
                                  ? "success"
                                  : testCase.latestRunStatus === "failed"
                                    ? "destructive"
                                    : "secondary"
                              }
                            >
                              {testCase.latestRunStatus}
                            </Badge>
                          ) : (
                            "None"
                          )}
                        </TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {testCase.latestPromptVersionIds
                            ? Object.values(testCase.latestPromptVersionIds)
                                .map((id) => id.slice(0, 8))
                                .join(", ")
                            : "None"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
              <AdminTablePagination
                page={page}
                pageSize={pageSize}
                total={total}
                onPageChange={onPage}
                onPageSizeChange={onPageSizeChange}
                disabled={busy}
              />
            </CardContent>
          </Card>
        </div>
      )}
      {detail && (
        <div className="min-w-0 space-y-4">
          <Button
            variant="ghost"
            size="sm"
            render={<Link href="/admin/ai-testing" />}
          >
            <ArrowLeft aria-hidden="true" />
            Back to cases
          </Button>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{detail.testCase.name}</h2>
            <Badge variant="warning">Test</Badge>
            <span className="text-sm text-muted-foreground">
              {detail.testCase.taxYear}
            </span>
            <Button
              className="ml-auto"
              variant="destructive"
              size="sm"
              disabled={busy}
              onClick={() => setDeleteOpen(true)}
            >
              {isDeleting ? "Retry deletion" : "Delete test case"}
            </Button>
          </div>
          {isDeleting && (
            <p role="status" className="text-sm text-destructive">
              Deletion is in progress. Uploads and new runs are blocked until
              cleanup finishes.
            </p>
          )}
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Private documents</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {onToggleBatch && detail.documents.length > 0 && (
                <fieldset className="space-y-2">
                  <legend className="text-sm font-medium">
                    Batches to test
                  </legend>
                  <p className="text-xs text-muted-foreground">
                    Select complete batches, up to 100 PDFs per run.
                  </p>
                  {[
                    ...new Set(
                      detail.documents.map((document) => document.batchId),
                    ),
                  ].map((batchId) => (
                    <label
                      key={batchId}
                      htmlFor={`test-batch-${batchId}`}
                      className="flex items-center gap-2 text-sm"
                    >
                      <Checkbox
                        id={`test-batch-${batchId}`}
                        checked={
                          !selectedBatchIds ||
                          selectedBatchIds.includes(batchId)
                        }
                        disabled={busy || isDeleting}
                        onCheckedChange={() => onToggleBatch(batchId)}
                      />
                      Include batch {batchId.slice(0, 8)} (
                      {
                        detail.documents.filter(
                          (document) => document.batchId === batchId,
                        ).length
                      }{" "}
                      PDFs)
                    </label>
                  ))}
                </fieldset>
              )}
              {detail.documents.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  Upload a PDF to start a test run.
                </p>
              ) : (
                <div className="space-y-1">
                  {detail.documents.map((document) => (
                    <div
                      key={document.id}
                      className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm"
                    >
                      <Badge variant="outline">
                        {document.type.replace("_", " ")}
                      </Badge>
                      <span className="font-medium">{document.name}</span>
                      <span className="text-xs text-muted-foreground">
                        {document.id.slice(0, 8)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <form onSubmit={upload} className="space-y-3 border-t pt-3">
                <FileDropzone
                  aria-label="Add PDF copies"
                  prompt="Add PDF copies"
                  accept="application/pdf,.pdf"
                  multiple
                  disabled={busy || isDeleting}
                  onFiles={(selected) => {
                    const additions = Array.from(selected ?? []);
                    setFiles((current) => {
                      const key = (file: File) =>
                        `${file.name}:${file.size}:${file.lastModified}`;
                      const seen = new Set(
                        current.map((item) => key(item.file)),
                      );
                      const unique = additions.filter((file) => {
                        if (seen.has(key(file))) return false;
                        seen.add(key(file));
                        return true;
                      });
                      return [
                        ...current,
                        ...unique.map((file) => ({
                          id: crypto.randomUUID(),
                          file,
                          type: "bank" as const,
                        })),
                      ];
                    });
                  }}
                />
                {files.map((item, index) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 text-sm"
                  >
                    <span className="min-w-0 truncate">{item.file.name}</span>
                    <select
                      aria-label={`Document type for ${item.file.name}`}
                      className="h-8 rounded-lg border border-input bg-background px-2"
                      value={item.type}
                      onChange={(event) =>
                        setFiles((current) =>
                          current.map((file, position) =>
                            position === index
                              ? {
                                  ...file,
                                  type: event.target.value as TestDocumentType,
                                }
                              : file,
                          ),
                        )
                      }
                    >
                      <option value="bank">Bank</option>
                      <option value="credit_card">Credit card</option>
                      <option value="cis">CIS</option>
                    </select>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-label={`Remove ${item.file.name}`}
                      onClick={() =>
                        setFiles((current) =>
                          current.filter((file) => file.id !== item.id),
                        )
                      }
                    >
                      Remove
                    </Button>
                  </div>
                ))}
                <Button
                  type="submit"
                  variant="outline"
                  size="sm"
                  disabled={busy || isDeleting || files.length === 0}
                >
                  Upload {files.length || ""} PDF{files.length === 1 ? "" : "s"}
                </Button>
              </form>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-sm">Saved runs</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Button
                size="sm"
                disabled={
                  busy ||
                  isDeleting ||
                  selectedCount === 0 ||
                  selectedCount > 100
                }
                onClick={onRun}
              >
                Run published prompts
              </Button>
              {detail.runs.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No runs saved yet.
                </p>
              ) : (
                detail.runs.map((run) => (
                  <div
                    key={run.id}
                    className="flex flex-wrap items-center gap-2 rounded-md border p-2 text-sm"
                  >
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => onSelectRun(run.id)}
                    >
                      Run {run.id.slice(0, 8)}
                    </Button>
                    <Badge
                      variant={
                        run.status === "completed"
                          ? "success"
                          : run.status === "failed"
                            ? "destructive"
                            : "secondary"
                      }
                    >
                      {run.status}
                    </Badge>
                    <span className="text-xs text-muted-foreground">
                      {run.documentIds.length} files
                    </span>
                    {["queued", "running"].includes(run.status) && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy || isDeleting}
                        onClick={() => onResume(run.id)}
                      >
                        Resume
                      </Button>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
          {selectedRunId && <RunDetail runId={selectedRunId} />}
        </div>
      )}
      {/* Creation stays modal so the case list can use the full content width. */}
      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!busy) setCreateOpen(open);
        }}
      >
        <DialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>New test case</DialogTitle>
            <DialogDescription>
              Add an internal name and tax year for this private test case.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={create} className="space-y-3">
            <label
              htmlFor="ai-test-case-name"
              className="block space-y-1 text-sm"
            >
              Internal name
              <Input
                id="ai-test-case-name"
                value={name}
                maxLength={80}
                minLength={3}
                required
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label className="block space-y-1 text-sm">
              Tax year
              <select
                className="flex h-8 w-full rounded-lg border border-input bg-background px-2 text-sm"
                value={taxYear}
                onChange={(event) => setTaxYear(event.target.value)}
              >
                {TAX_YEAR_OPTIONS.map((year) => (
                  <option key={year}>{year}</option>
                ))}
              </select>
            </label>
            {createError && (
              <p role="alert" className="text-sm text-destructive">
                Could not create the case. Your entries are kept; try again.
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setCreateOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={busy}>
                Create case
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {detail?.testCase.name}?</DialogTitle>
            <DialogDescription>
              This permanently removes the private PDF copies and saved run
              contents. Minimal audit and prompt publication facts remain.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                if (await onDelete()) {
                  setDeleteOpen(false);
                  setFiles([]);
                }
              }}
            >
              {isDeleting ? "Retry cleanup" : "Confirm deletion"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
