// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import { StatementOpenerProvider } from "./StatementOpener";
import { TransactionLedger } from "./TransactionLedger";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  lineKey: "k1",
  merchantKey: "screwfix",
  date: "2025-04-12",
  description: "SCREWFIX 402",
  amountPence: 4820,
  category: "materials",
  workUsePercent: 100,
  source: "suggested",
  sourceFileIndex: 0,
  ...over,
});

describe("TransactionLedger", () => {
  it("renders one row per payment with its date, narrative, amount and category", () => {
    render(
      <TransactionLedger
        rows={[row(), row({ lineKey: "k2", amountPence: 31000 })]}
      />,
    );
    expect(screen.getAllByTestId("ledger-row")).toHaveLength(2);
    expect(screen.getByText("£48.20")).toBeTruthy();
    expect(screen.getByText("£310.00")).toBeTruthy();
    expect(screen.getAllByText("Materials")).toHaveLength(2);
  });

  it("says WHO decided each row: we suggested it, your group answer, or you", () => {
    render(
      <TransactionLedger
        rows={[
          row({ lineKey: "a", source: "suggested" }),
          row({ lineKey: "b", source: "bulk" }),
          row({ lineKey: "c", source: "line" }),
        ]}
      />,
    );
    expect(screen.getByText("We suggested this")).toBeTruthy();
    expect(screen.getByText("From your group answer")).toBeTruthy();
    expect(screen.getByText("You changed this")).toBeTruthy();
  });

  it("renders the narrative as TEXT, never as markup", () => {
    render(
      <TransactionLedger rows={[row({ description: "<b>SCREWFIX</b>" })]} />,
    );
    expect(screen.getByText("<b>SCREWFIX</b>")).toBeTruthy();
    expect(document.querySelector("[data-testid='ledger-row'] b")).toBeNull();
  });

  it("offers a Statement button only for a row with a sourceFileIndex", () => {
    // Mounted through the REAL StatementOpenerProvider, mirroring
    // GroupLines.test.tsx: without an opener in the tree the button never
    // renders at all (see the "offers none outside a provider" test below),
    // so a test asserting visibility from sourceFileIndex alone needs a real
    // opener present, exactly as GroupLines' own equivalent test does.
    render(
      <StatementOpenerProvider leadId="lead-1" batchId="batch-1">
        <TransactionLedger
          rows={[
            row({ lineKey: "a", sourceFileIndex: 0 }),
            row({ lineKey: "b", sourceFileIndex: null }),
          ]}
        />
      </StatementOpenerProvider>,
    );
    // ⚠️ A BUTTON, not a link: there is no URL until one is minted, the bucket
    // is private and minting is an audited disclosure. Base UI's Button also
    // stamps role="button", so querying by link role would find nothing.
    expect(screen.getAllByRole("button", { name: /statement/i })).toHaveLength(
      1,
    );
  });

  // THE CASE THE ORIGINAL BRIEF HAD BACKWARDS: a row with a known source file
  // still must not offer a dead control. GroupLines' StatementLink renders
  // nothing with no opener in the tree, and this component now matches that
  // rule rather than gating on sourceFileIndex alone.
  it("offers no Statement button outside a provider, even for sourceFileIndex 0", () => {
    render(
      <TransactionLedger rows={[row({ lineKey: "a", sourceFileIndex: 0 })]} />,
    );
    expect(screen.queryByRole("button", { name: /statement/i })).toBeNull();
  });

  it("shows a work share only when it is not 100%, since 100 explains nothing", () => {
    render(
      <TransactionLedger
        rows={[
          row({ lineKey: "a", workUsePercent: 100 }),
          row({ lineKey: "b", workUsePercent: 50 }),
        ]}
      />,
    );
    expect(screen.getByText("50% for work")).toBeTruthy();
    expect(screen.queryByText("100% for work")).toBeNull();
  });

  it("narrows to one group when given an initialFilter of that merchantKey", () => {
    render(
      <TransactionLedger
        rows={[
          row({ lineKey: "a" }),
          row({ lineKey: "b", merchantKey: "shell", description: "SHELL" }),
        ]}
        initialFilter={{ merchantKey: "shell" }}
      />,
    );
    expect(screen.getAllByTestId("ledger-row")).toHaveLength(1);
    expect(screen.getByText("SHELL")).toBeTruthy();
  });

  it("keeps the narrative column from being crushed at phone width", () => {
    render(<TransactionLedger rows={[row()]} />);
    const narrative = screen.getByTestId("ledger-row-description");
    // `GroupLines` needed both of these: without them the description is the
    // only flexible column, absorbs every pixel the other four do not want,
    // and wraps character by character into a ribbon (Gabriel, 10 Sep 2026).
    expect(narrative.className).toContain("min-w-");
    expect(narrative.className).toContain("break-words");
  });
});
