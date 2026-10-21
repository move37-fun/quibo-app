// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "@/test/dom-stubs";
import { CorpusTab } from "./CorpusTab";
import type { CorpusReportRow } from "./types";

afterEach(cleanup);

const statuses = [
  "passed",
  "failed",
  "unreviewed",
  "blocked",
  "known_defect",
] as const;
const reports: CorpusReportRow[] = statuses.map((status, index) => ({
  id: `report-${index}`,
  scenario_id: `scenario-${status}`,
  fixture_version: "v2",
  case_id: `case-${index}`,
  run_id: `run-${index}`,
  status,
  created_at: "2026-10-14T12:00:00Z",
  updated_at: "2026-10-14T12:00:00Z",
  report: {
    scenarioId: `scenario-${status}`,
    status,
    executor: "live",
    caseIds: [`case-${index}`],
    runIds: [`run-${index}`],
    sourceHashes: { "inputs/bank.pdf": "a".repeat(64) },
    modelCalls: 2,
    artifacts: [],
    actual: {
      modelVersions: ["claude-test"],
      promptVersions: { bank_parse: "prompt-2" },
    },
    diffs:
      status === "failed"
        ? [
            {
              path: "/documents/0/parsed/transactions/0/description",
              expected: "Safe merchant",
              actual: '<img src=x onerror="window.injected=1">',
              sourcePath: "inputs/bank.pdf",
              kind: "changed",
            },
          ]
        : [],
  },
}));

it("shows every status, source JSON Pointer and versions, and opens the linked case", () => {
  const openCase = vi.fn();
  render(
    <CorpusTab
      reports={reports}
      total={reports.length}
      page={0}
      pageSize={10}
      onPageSizeChange={vi.fn()}
      loading={false}
      error={null}
      onPage={vi.fn()}
      onOpenCase={openCase}
    />,
  );
  for (const status of statuses)
    expect(screen.getByText(`scenario-${status}`)).toBeTruthy();
  fireEvent.click(
    screen.getByRole("button", { name: "Inspect scenario-failed" }),
  );
  expect(
    screen.getAllByText("/documents/0/parsed/transactions/0/description"),
  ).toHaveLength(2);
  expect(screen.getByText("inputs/bank.pdf")).toBeTruthy();
  expect(screen.getByText("claude-test")).toBeTruthy();
  expect(screen.getByText("bank_parse: prompt-2")).toBeTruthy();
  expect(screen.getByText("2 model calls")).toBeTruthy();
  expect(document.querySelector("img")).toBeNull();
  expect(
    screen.getByText(/Actual: <img src=x onerror="window.injected=1">/),
  ).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open linked case" }));
  expect(openCase).toHaveBeenCalledWith("case-1", "run-1");
});

it("shows loading, empty, and API error states", () => {
  const view = render(
    <CorpusTab
      reports={[]}
      total={0}
      page={0}
      pageSize={10}
      onPageSizeChange={vi.fn()}
      loading
      error={null}
      onPage={vi.fn()}
      onOpenCase={vi.fn()}
    />,
  );
  expect(screen.getByText("Loading corpus reports…")).toBeTruthy();
  view.rerender(
    <CorpusTab
      reports={[]}
      total={0}
      page={0}
      pageSize={10}
      onPageSizeChange={vi.fn()}
      loading={false}
      error="Reports unavailable"
      onPage={vi.fn()}
      onOpenCase={vi.fn()}
    />,
  );
  expect(screen.getByRole("alert").textContent).toContain(
    "Reports unavailable",
  );
  view.rerender(
    <CorpusTab
      reports={[]}
      total={0}
      page={0}
      pageSize={10}
      onPageSizeChange={vi.fn()}
      loading={false}
      error={null}
      onPage={vi.fn()}
      onOpenCase={vi.fn()}
    />,
  );
  expect(screen.getByText("No corpus reports yet.")).toBeTruthy();
});
