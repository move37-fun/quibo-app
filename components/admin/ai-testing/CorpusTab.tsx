"use client";

import { useState } from "react";
import {
  AdminTable as Table,
  AdminTableRow as TableRow,
} from "@/components/admin/AdminTable";
import type { HeaderDirection } from "@/components/admin/AdminTableHeader";
import {
  AdminTableHead,
  AdminTableHeader,
} from "@/components/admin/AdminTableHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { TableBody, TableCell } from "@/components/ui/table";
import type { CorpusReportRow } from "./types";

const PAGE_SIZE = 50;

function metadata(report: CorpusReportRow): {
  modelVersions: string[];
  promptVersions: string[];
} {
  const actual = report.report.actual as Record<string, unknown> | null;
  const models = actual?.modelVersions;
  const prompts = actual?.promptVersions;
  return {
    modelVersions: Array.isArray(models)
      ? models.filter((item): item is string => typeof item === "string")
      : [],
    promptVersions:
      prompts && typeof prompts === "object" && !Array.isArray(prompts)
        ? Object.entries(prompts)
            .filter(
              (entry): entry is [string, string] =>
                typeof entry[1] === "string",
            )
            .map(([kind, version]) => `${kind}: ${version}`)
        : [],
  };
}

export function CorpusTab({
  reports,
  sort,
  onSort,
  total,
  page,
  loading,
  error,
  onPage,
  onOpenCase,
}: {
  reports: CorpusReportRow[];
  sort?: string | null;
  onSort?: (sort: string | null) => void;
  total: number;
  page: number;
  loading: boolean;
  error: string | null;
  onPage: (page: number) => void;
  onOpenCase: (caseId: string, runId: string | null) => void;
}) {
  const headerProps = (column: string) => {
    const direction: HeaderDirection =
      sort === `${column}:asc`
        ? "asc"
        : sort === `${column}:desc`
          ? "desc"
          : false;
    return {
      direction,
      disabled: loading,
      onSort: onSort
        ? () =>
            onSort(
              direction === "asc"
                ? `${column}:desc`
                : direction === "desc"
                  ? null
                  : `${column}:asc`,
            )
        : undefined,
    };
  };
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = reports.find((item) => item.id === selectedId) ?? null;
  return (
    <div className="space-y-4">
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {loading ? (
        <p className="text-sm text-muted-foreground">Loading corpus reports…</p>
      ) : reports.length === 0 ? (
        <p className="text-sm text-muted-foreground">No corpus reports yet.</p>
      ) : (
        <Card>
          <CardContent className="overflow-x-auto pt-6">
            <Table
              columns={[
                "scenario",
                "result",
                "executor",
                "fixture",
                "difference",
                "calls",
              ]}
            >
              <AdminTableHeader>
                <TableRow>
                  <AdminTableHead {...headerProps("scenario_id")}>
                    Scenario
                  </AdminTableHead>
                  <AdminTableHead {...headerProps("status")}>
                    Result
                  </AdminTableHead>
                  <AdminTableHead>Executor</AdminTableHead>
                  <AdminTableHead {...headerProps("fixture_version")}>
                    Fixture
                  </AdminTableHead>
                  <AdminTableHead>First difference</AdminTableHead>
                  <AdminTableHead>Model calls</AdminTableHead>
                </TableRow>
              </AdminTableHeader>
              <TableBody>
                {reports.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>
                      <button
                        type="button"
                        className="text-left font-medium text-primary hover:underline"
                        onClick={() => setSelectedId(row.id)}
                        aria-label={`Inspect ${row.scenario_id}`}
                      >
                        {row.scenario_id}
                      </button>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          row.status === "failed" || row.status === "blocked"
                            ? "destructive"
                            : "secondary"
                        }
                      >
                        {row.status}
                      </Badge>
                    </TableCell>
                    <TableCell>{row.report.executor}</TableCell>
                    <TableCell>
                      {row.fixture_version} ·{" "}
                      {Object.values(row.report.sourceHashes)[0]?.slice(
                        0,
                        12,
                      ) ?? "No hash"}
                    </TableCell>
                    <TableCell className="max-w-64 truncate">
                      {row.report.diffs[0]?.path ?? "No differences"}
                    </TableCell>
                    <TableCell>{row.report.modelCalls}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {selected && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">{selected.scenario_id}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-3">
              <Badge>{selected.status}</Badge>
              <span>{selected.report.modelCalls} model calls</span>
              <span>Executor: {selected.report.executor}</span>
            </div>
            <div>
              <p className="font-medium">Source documents</p>
              <ul className="list-disc pl-5">
                {Object.entries(selected.report.sourceHashes).map(
                  ([path, sha]) => (
                    <li key={path}>
                      {path} <code className="break-all">{sha}</code>
                    </li>
                  ),
                )}
              </ul>
            </div>
            <div>
              <p className="font-medium">Model versions</p>
              {metadata(selected).modelVersions.length ? (
                metadata(selected).modelVersions.map((version) => (
                  <p key={version}>{version}</p>
                ))
              ) : (
                <p className="text-muted-foreground">No model run recorded.</p>
              )}
            </div>
            <div>
              <p className="font-medium">Prompt versions</p>
              {metadata(selected).promptVersions.length ? (
                metadata(selected).promptVersions.map((version) => (
                  <p key={version}>{version}</p>
                ))
              ) : (
                <p className="text-muted-foreground">
                  No prompt version recorded.
                </p>
              )}
            </div>
            <div>
              <p className="font-medium">Differences</p>
              {selected.report.diffs.length ? (
                <ul className="space-y-2">
                  {selected.report.diffs.map((diff) => (
                    <li
                      key={JSON.stringify(diff)}
                      className="rounded border p-2"
                    >
                      <code className="break-all">{diff.path}</code>
                      {diff.sourcePath && <p>Source: {diff.sourcePath}</p>}
                      <p>Expected: {JSON.stringify(diff.expected)}</p>
                      <p>
                        Actual:{" "}
                        {typeof diff.actual === "string"
                          ? diff.actual
                          : JSON.stringify(diff.actual)}
                      </p>
                    </li>
                  ))}
                </ul>
              ) : (
                <p>No differences.</p>
              )}
            </div>
            <Button
              variant="outline"
              onClick={() => onOpenCase(selected.case_id, selected.run_id)}
            >
              Open linked case
            </Button>
          </CardContent>
        </Card>
      )}
      <div className="flex gap-2">
        <Button
          variant="outline"
          disabled={loading || page === 0}
          onClick={() => onPage(page - 1)}
        >
          Previous
        </Button>
        <Button
          variant="outline"
          disabled={loading || (page + 1) * PAGE_SIZE >= total}
          onClick={() => onPage(page + 1)}
        >
          Next
        </Button>
        <span className="self-center text-sm text-muted-foreground">
          {total} reports
        </span>
      </div>
    </div>
  );
}
