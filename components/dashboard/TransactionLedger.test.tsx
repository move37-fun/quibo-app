// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { StatementOpenerProvider } from "./StatementOpener";
import { TransactionLedger } from "./TransactionLedger";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** The proof a token-journey mount would send. Read by the write path only. */
const TOKEN_OWNERSHIP: CaseOwnership = { kind: "token", token: "tok-good" };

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
  // Editable by default: the fixture's group is a `proposed` one, which is the
  // only kind whose claim actually reads a per-line decision. The decline path
  // gets its own tests below.
  lineEditable: true,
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

  it("offers no correction control at all without a proof of ownership", () => {
    render(<TransactionLedger rows={[row()]} />);
    expect(screen.queryByRole("button", { name: "Change this" })).toBeNull();
  });
});

/**
 * ⚠️ `onSave` IS THE TEST SEAM, not a second production write path — see the
 * component's module doc. Every test here drives the real control and inspects
 * the payload the route would have received.
 */
describe("TransactionLedger — correcting one payment", () => {
  const open = () => {
    fireEvent.click(screen.getByRole("button", { name: "Change this" }));
  };

  it("posts ONE edit for the row the subbie changed, carrying its own line key", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn(async () => true);
    render(
      <TransactionLedger
        rows={[
          row({ lineKey: "a", description: "SCREWFIX" }),
          row({ lineKey: "b", description: "SHELL" }),
        ]}
        ownership={TOKEN_OWNERSHIP}
        onSave={onSave}
      />,
    );
    // The SECOND row's control, so a payload keyed on the first would fail.
    fireEvent.click(screen.getAllByRole("button", { name: "Change this" })[1]);
    fireEvent.change(screen.getByLabelText("What was this payment for?"), {
      target: { value: "other" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // ⛔ NOTHING IS SENT INSIDE THE UNDO WINDOW. The row changes at once; the
    // write is what the window defers.
    expect(onSave).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledWith([
      expect.objectContaining({ lineKey: "b" }),
    ]);
  });

  /**
   * ⚠️ ASYMMETRIC, 30/70 — never 50/50, which is invariant under inversion and
   * so cannot tell a work share from a private one. `work_use_percent` holds
   * WORK use, so 30 typed must be 30 posted.
   */
  it("sends the WORK share exactly as typed once the undo window closes", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn(async () => true);
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={onSave}
      />,
    );
    open();
    fireEvent.change(screen.getByLabelText("What was this payment for?"), {
      target: { value: "tools_and_equipment" },
    });
    fireEvent.change(screen.getByLabelText("How much of it was for work?"), {
      target: { value: "30" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onSave).toHaveBeenCalledWith([
      {
        lineKey: "a",
        merchantKey: "screwfix",
        category: "tools_and_equipment",
        workUsePercent: 30,
      },
    ]);
  });

  it("updates the row optimistically, before the write is even sent", () => {
    vi.useFakeTimers();
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", category: "materials" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    open();
    fireEvent.change(screen.getByLabelText("What was this payment for?"), {
      target: { value: "other" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByText("Other")).toBeTruthy();
    // And it says so in the customer's own words: this is now their decision.
    expect(screen.getByText("You changed this")).toBeTruthy();
  });

  /**
   * ⛔ UNDO CANCELS THE SEND; IT NEVER REVERSES ONE. `transaction_dispositions`
   * is append-only, so an undo that posted the previous values back would have
   * to stamp them `decidedBy: "line"` — the tag that EXEMPTS a row from
   * `reconcileGroupLines`' group-share cap. See `UNDO_WINDOW_MS`.
   */
  it("writes NOTHING at all when the subbie undoes inside the window", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn(async () => true);
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", category: "materials" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={onSave}
      />,
    );
    open();
    fireEvent.change(screen.getByLabelText("What was this payment for?"), {
      target: { value: "other" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(onSave).not.toHaveBeenCalled();
    // And the row is back to what the server said.
    expect(screen.getByText("Materials")).toBeTruthy();
    expect(screen.getByText("We suggested this")).toBeTruthy();
  });

  it("offers an undo bar, never a confirm dialog", () => {
    vi.useFakeTimers();
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    // Nothing to undo before a change, and no dialog in the way of making one.
    expect(screen.queryByTestId("ledger-undo")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    open();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(screen.getByTestId("ledger-undo")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  /**
   * ⚠️ REVERTING ON FAILURE IS NOT OPTIONAL. Leaving the optimistic row up
   * after a failed write leaves the screen showing a correction the return does
   * not carry, with nothing to say so.
   */
  it("reverts the row and says so when the write fails", async () => {
    vi.useFakeTimers();
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", category: "materials" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => false)}
      />,
    );
    open();
    fireEvent.change(screen.getByLabelText("What was this payment for?"), {
      target: { value: "other" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByTestId("ledger-save-error")).toBeTruthy();
    expect(screen.getByText("Materials")).toBeTruthy();
  });

  it("records a not-for-the-business line as claiming nothing, never as fully work-use", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn(async () => true);
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", category: "materials" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={onSave}
      />,
    );
    open();
    fireEvent.change(screen.getByLabelText("What was this payment for?"), {
      target: { value: "not_business" },
    });
    // The share control goes with it: a line claiming nothing has no share.
    expect(screen.queryByLabelText("How much of it was for work?")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onSave).toHaveBeenCalledWith([
      expect.objectContaining({ category: null, workUsePercent: 0 }),
    ]);
  });

  it("refuses to save a share outside 0..100 rather than coercing one", () => {
    vi.useFakeTimers();
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    open();
    fireEvent.change(screen.getByLabelText("How much of it was for work?"), {
      target: { value: "500" },
    });
    expect(
      screen.getByRole("button", { name: "Save" }).hasAttribute("disabled"),
    ).toBe(true);
  });

  /**
   * ADDITION 3. Only `applyAnswers`' `proposed` branch reads per-line
   * decisions, so a rescued or unplaceable group would store an edit and claim
   * group-wide regardless. The subbie must be able to tell WHY there is no
   * control, not merely find one missing.
   */
  it("DECLINES to offer the control, with a reason, on a group claimed as a whole", () => {
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", lineEditable: false })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    expect(screen.queryByRole("button", { name: "Change this" })).toBeNull();
    expect(screen.getByTestId("ledger-row-not-editable").textContent).toContain(
      "as a whole",
    );
  });

  it("sends an outstanding edit rather than dropping it when a second row is changed", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn(
      async (_edits: readonly { lineKey: string }[]) => true,
    );
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a" }), row({ lineKey: "b" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Change this" })[0]);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // ⚠️ Index 1: saving row a closes its control, so row a's "Change this"
    // is back at index 0 and row b's is the second one. Re-editing the SAME
    // row would not exercise the flush at all.
    fireEvent.click(screen.getAllByRole("button", { name: "Change this" })[1]);
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[0][0]).toEqual([
      expect.objectContaining({ lineKey: "a" }),
    ]);
    expect(onSave.mock.calls[1][0]).toEqual([
      expect.objectContaining({ lineKey: "b" }),
    ]);
  });

  // ⚠️ FLUSH, NEVER DISCARD. The subbie has already seen the row change, so
  // navigating away inside the window must commit rather than silently drop it.
  it("sends an outstanding edit when the ledger unmounts inside the window", async () => {
    vi.useFakeTimers();
    const onSave = vi.fn(async () => true);
    const view = render(
      <TransactionLedger
        rows={[row({ lineKey: "a" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={onSave}
      />,
    );
    open();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).not.toHaveBeenCalled();
    await act(async () => {
      view.unmount();
    });
    expect(onSave).toHaveBeenCalledTimes(1);
  });
});
