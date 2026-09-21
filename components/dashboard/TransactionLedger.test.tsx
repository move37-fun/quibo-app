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
  // Correctable by default: the fixture's group is one `applyAnswers` would
  // actually read a per-line decision for. The two decline paths get their
  // own tests below.
  notEditableReason: null,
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
   * ⛔ SAVE WITH NOTHING CHANGED MUST POST WHAT THE ROW SAYS, AND THE ROW MUST
   * SAY WHAT THE CLAIM USES.
   *
   * This is the seam that shipped an over-claim. `resolveGroupLines` gives an
   * undecided line `workUsePercent: 100`, meaning "we have no row" — not "the
   * customer said 100". The ledger seeded its share input from that, so opening
   * one row and pressing Save WITHOUT TOUCHING ANYTHING posted 100 back as a
   * `decidedBy: "line"` row, which `reconcileGroupLines` deliberately EXEMPTS
   * from the group-share cap. An EE group of six £100 payments under a
   * 40%-private apportionment became 5×£100×0.6 + £100×1.0 = £400 against the
   * group path's £360.
   *
   * The fix is upstream, in `buildLedger`: `LedgerRow.workUsePercent` is now the
   * RECONCILED share, so seeding from the row is safe. This test pins the
   * component half — that Save sends the row's own figure and invents nothing.
   *
   * ⚠️ SAY PLAINLY WHAT THIS DOES AND DOES NOT CATCH. It would have PASSED
   * against the broken build, because the component always seeded from the row;
   * what was wrong was the row. The load-bearing regression guard is
   * `lib/dispositions/ledger.test.ts`'s "the share it shows is the share the
   * claim uses". This test is here so that the component half cannot later
   * regress into inventing a seed of its own and leave that suite still green.
   *
   * ⚠️ 60, NEVER 50. A half-and-half share is invariant under the work/private
   * inversion, so it would pass against an implementation that had the two the
   * wrong way round.
   */
  it("posts the row's OWN share when the subbie saves without changing anything", async () => {
    vi.useFakeTimers();
    // Typed `readonly unknown[]` because `LedgerEdit` is deliberately
    // module-private to TransactionLedger.tsx; the payload is asserted on
    // below rather than exporting a type purely for a test.
    const onSave = vi.fn(async (_edits: readonly unknown[]) => true);
    render(
      <TransactionLedger
        rows={[
          row({
            lineKey: "a",
            category: "phone_and_internet",
            // What `buildLedger` now hands down for an undecided line in a
            // group whose apportionment is 40% private.
            workUsePercent: 60,
            source: "suggested",
          }),
        ]}
        ownership={TOKEN_OWNERSHIP}
        onSave={onSave}
      />,
    );
    open();
    // No change to either control — the exact gesture that used to over-claim.
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    const edits = onSave.mock.calls[0][0] as readonly {
      workUsePercent: number;
      category: string | null;
    }[];
    expect(edits).toHaveLength(1);
    expect(edits[0].workUsePercent).toBe(60);
    expect(edits[0].category).toBe("phone_and_internet");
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

  /**
   * ⛔ IT MUST NOT CLAIM A SAVE. Nothing has been written while the bar is up:
   * the write is what the undo window defers. Saying "Saved" and then losing
   * the edit to a closed tab is a lie the subbie acts on, and for a "not for
   * the business" correction it leaves spend claimed they believe they removed.
   */
  it("does not say the change has been SAVED while nothing has been written", () => {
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
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByTestId("ledger-undo").textContent).not.toMatch(/saved/i);
  });

  it("asks the confirmation surface to recompute after the write lands", async () => {
    vi.useFakeTimers();
    const onSaved = vi.fn();
    const onUnsettledChange = vi.fn();
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
        onSaved={onSaved}
        onUnsettledChange={onUnsettledChange}
      />,
    );
    open();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onUnsettledChange).toHaveBeenCalledWith(1);

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onSaved).toHaveBeenCalledOnce();
    expect(onUnsettledChange).toHaveBeenLastCalledWith(-1);
  });

  /**
   * ⚠️ THE EXITS REACT CANNOT SEE: a reload, a closed tab, a typed URL. The
   * unmount flush does not run for those, so the deferred write would simply be
   * lost after the UI had already shown the change. Follows the repo's existing
   * `beforeunload` guard on the prepare-return form rather than a second shape.
   */
  it("warns on beforeunload while an edit is waiting, and stops once it is not", () => {
    vi.useFakeTimers();
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    // Nothing pending: the page must not nag someone who has changed nothing.
    const before = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(before);
    expect(before.defaultPrevented).toBe(false);

    open();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    const during = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(during);
    expect(during.defaultPrevented).toBe(true);

    // Undone: there is nothing left to lose, so the warning goes with it.
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    const after = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(false);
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
        rows={[row({ lineKey: "a", notEditableReason: "decided_as_a_whole" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    expect(screen.queryByRole("button", { name: "Change this" })).toBeNull();
    expect(screen.getByTestId("ledger-row-not-editable").textContent).toContain(
      "as a whole",
    );
  });

  /**
   * ⚠️ A DIFFERENT SENTENCE, NOT THE SAME ONE. A merchant we have never
   * classified is a different fact from one decided as a whole, and telling a
   * subbie the second when the first is true sends them looking for an answer
   * they have not been asked for.
   */
  it("gives a merchant we have never classified its OWN reason", () => {
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", notEditableReason: "not_classified" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    expect(screen.queryByRole("button", { name: "Change this" })).toBeNull();
    const said = screen.getByTestId("ledger-row-not-editable").textContent;
    expect(said).toContain("sorted this merchant out yet");
    expect(said).not.toContain("as a whole");
  });

  /**
   * Design item #6 ("Merchant and line-item polish"), testing item 7: the
   * refusal wraps instead of overflowing its row. Asserted on both classes
   * separately, since a wrong implementation could add the wrapping class
   * while forgetting to drop `shrink-0`.
   */
  it("wraps the not-editable sentence instead of letting it overflow its row", () => {
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", notEditableReason: "decided_as_a_whole" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    const el = screen.getByTestId("ledger-row-not-editable");
    expect(el.className).not.toContain("shrink-0");
    expect(el.className).toContain("whitespace-normal");
    expect(el.className).toContain("break-words");
  });

  /**
   * Testing item 8: the refusal's pointer control targets the CARD this
   * ledger is mounted inside (`ownerCardId`), not the row's own
   * `merchantKey` — see the vehicle-aggregation test below for why those two
   * are NOT interchangeable (fix round 1 targeted `merchantKey` directly and
   * was silently dead on exactly that shape).
   */
  it("points the decided-as-a-whole refusal's control at the ledger's owning card", () => {
    render(
      <TransactionLedger
        rows={[
          row({
            lineKey: "a",
            merchantKey: "shell",
            notEditableReason: "decided_as_a_whole",
          }),
        ]}
        ownership={TOKEN_OWNERSHIP}
        ownerCardId="shell"
        onSave={vi.fn(async () => true)}
      />,
    );
    // Rendered via `render={<a href=... />}`, so it announces as a link, not
    // a button (components/ui/button.tsx resolves the role from the href).
    const link = screen.getByRole("link", { name: "Go to that question" });
    expect(link.getAttribute("href")).toBe("#shell");
  });

  /**
   * A vehicle-aggregated `ExpenseCard`'s id is the VEHICLE's own id, never
   * any one member merchant's — the card aggregates several merchant groups
   * (fuel, garage, insurer, DVLA). `ownerCardId` and `row.merchantKey`
   * genuinely differ here, so this fails against the round-1 code that
   * pointed at `row.merchantKey` directly, and it is the shape that made the
   * control dead exactly where a `decided_as_a_whole` refusal is most likely
   * (an apportioned vehicle group).
   */
  it("targets the owning card, not the row's own merchant key, when the two differ (vehicle aggregation)", () => {
    render(
      <TransactionLedger
        rows={[
          row({
            lineKey: "a",
            merchantKey: "shell",
            notEditableReason: "decided_as_a_whole",
          }),
        ]}
        ownership={TOKEN_OWNERSHIP}
        ownerCardId="vehicle-1"
        onSave={vi.fn(async () => true)}
      />,
    );
    const link = screen.getByRole("link", { name: "Go to that question" });
    expect(link.getAttribute("href")).toBe("#vehicle-1");
    expect(link.getAttribute("href")).not.toBe("#shell");
  });

  it("offers no pointer control on a merchant we have never classified — there is nothing yet to point at", () => {
    render(
      <TransactionLedger
        rows={[row({ lineKey: "a", notEditableReason: "not_classified" })]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    expect(
      screen.queryByRole("link", { name: "Go to that question" }),
    ).toBeNull();
  });

  it("offers no pointer control when this mount has no single owning card to point at", () => {
    // Mirrors AuthorizationSummary's two production mounts, which omit
    // `ownerCardId` deliberately: its ledger groups by tax category and can
    // span several merchant groups, even several different cards, in one
    // mount, so there is no single id to supply. A dead control is worse
    // than none (fix round 1) — so absence suppresses the control, it does
    // not fall back to `row.merchantKey`.
    render(
      <TransactionLedger
        rows={[
          row({
            lineKey: "a",
            merchantKey: "shell",
            notEditableReason: "decided_as_a_whole",
          }),
        ]}
        ownership={TOKEN_OWNERSHIP}
        onSave={vi.fn(async () => true)}
      />,
    );
    expect(
      screen.queryByRole("link", { name: "Go to that question" }),
    ).toBeNull();
  });

  /**
   * The href alone is a static target; this is the behaviour it names.
   * Stands in for the card `ExpenseCardView` renders elsewhere on the page
   * — `TransactionLedger` has no import on it, so the click handler's own
   * `data-card-id` walk is what has to find the stand-in. Uses a
   * vehicle-shaped `ownerCardId` that differs from the row's own
   * `merchantKey`, so this cannot pass by accident against the round-1 code
   * that walked to `row.merchantKey`.
   */
  it("focuses the owning card's own question control when it is already mounted", () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div data-card-id="vehicle-1"><div data-slot="field"><input id="vehicle-target" /></div></div>',
    );
    try {
      render(
        <TransactionLedger
          rows={[
            row({
              lineKey: "a",
              merchantKey: "shell",
              notEditableReason: "decided_as_a_whole",
            }),
          ]}
          ownership={TOKEN_OWNERSHIP}
          ownerCardId="vehicle-1"
          onSave={vi.fn(async () => true)}
        />,
      );
      fireEvent.click(
        screen.getByRole("link", { name: "Go to that question" }),
      );
      expect(document.activeElement).toBe(
        document.getElementById("vehicle-target"),
      );
    } finally {
      document.querySelector('[data-card-id="vehicle-1"]')?.remove();
    }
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

/**
 * ⚠️ FIX ROUND 1 REVERSAL (M1): bulk edits now go through the SAME
 * pending/undo window a single-row edit does — reconsidered and overruled
 * after the first pass shipped an immediate send. Every test below therefore
 * uses fake timers and advances past `UNDO_WINDOW_MS` before asserting a
 * write landed, exactly like the "correcting one payment" suite above.
 *
 * TWO DELIBERATE CORRECTIONS TO THE BRIEF'S LITERAL TEST CODE, both kept
 * rather than pasted verbatim (unrelated to the fix round, carried over from
 * the first pass):
 *
 *  1. Every render below passes `ownership={TOKEN_OWNERSHIP}`. Without it (as
 *     the brief's own snippets have it) `editable` is false — exactly the
 *     invariant the module doc states ("Absent means READ-ONLY: no control is
 *     offered at all") and the "offers no correction control at all without a
 *     proof of ownership" test above already pins — so no selection checkbox
 *     would ever render and every one of these tests would fail immediately
 *     at its first `getByTestId("ledger-select-…")`. Loosening that gate for
 *     bulk edit alone, instead, would let a genuinely read-only mount show a
 *     working "Set all" bar with no way to save it.
 *  2. The bulk category option is queried as "Phone & internet" — the REAL
 *     label in `config/expense-categories.ts` — not the brief's "Phone and
 *     internet", which does not exist anywhere in the codebase and would
 *     never match an accessible name computed from that config.
 */
describe("TransactionLedger bulk edit", () => {
  const threeRows = [
    row({ lineKey: "a" }),
    row({ lineKey: "b" }),
    row({ lineKey: "c" }),
  ];

  const stubFetch = (ok: boolean) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ ok }), { status: ok ? 200 : 500 }),
      );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  /**
   * A `fetch` stub whose responses are resolved by hand, one call at a time —
   * used only by the M2 double-failure test below, which needs to guarantee a
   * precise ordering (one request's failure landing before the other's is
   * even sent) that a plain `mockResolvedValue` cannot promise.
   */
  const controllableFetch = () => {
    const resolvers: Array<(response: Response) => void> = [];
    const fetchMock = vi.fn(
      () => new Promise<Response>((resolve) => resolvers.push(resolve)),
    );
    vi.stubGlobal("fetch", fetchMock);
    return {
      fetchMock,
      resolveNext: (ok: boolean) => {
        const resolve = resolvers.shift();
        if (!resolve) throw new Error("no pending fetch call to resolve");
        resolve(
          new Response(JSON.stringify({ ok }), { status: ok ? 200 : 500 }),
        );
      },
    };
  };

  const selectRows = (...keys: string[]) => {
    for (const key of keys) {
      fireEvent.click(screen.getByTestId(`ledger-select-${key}`));
    }
  };

  it("sets several rows to one category in ONE request, once its undo window closes", async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(true);
    render(<TransactionLedger rows={threeRows} ownership={TOKEN_OWNERSHIP} />);
    selectRows("a", "c");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));

    // ⛔ NOTHING IS SENT INSIDE THE UNDO WINDOW — same rule as a single-row
    // edit, now that a bulk change shares its machinery.
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.edits).toHaveLength(2);
    expect(
      body.edits.map((e: { lineKey: string }) => e.lineKey).sort(),
    ).toEqual(["a", "c"]);
  });

  it("stamps decidedBy 'line' for a multi-select, since the subbie picked the rows", async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(true);
    render(<TransactionLedger rows={threeRows} ownership={TOKEN_OWNERSHIP} />);
    selectRows("a", "b");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });

    // ⚠️ 'line', NOT 'bulk'. 'bulk' means "this came from answering a whole
    // group", which is what the provenance label promises the subbie. Ticking
    // two rows by hand is two line decisions, and labelling them 'bulk' would
    // tell them their group answer did something it did not do.
    //
    // ⚠️ THIS ASSERTION IS WEAK ON ITS OWN, AND THAT IS WORTH SAYING PLAINLY:
    // `LedgerEdit` carries no `decidedBy` field at all today, so
    // `edit.decidedBy ?? "line"` is trivially `"line"` for ANY payload this
    // component could possibly send — it cannot fail. It becomes a real
    // regression guard the day someone adds a `decidedBy` to `LedgerEdit`.
    // The load-bearing proof that a bulk edit reads as "line" rather than
    // "bulk" is structural, not this assertion: the route
    // (`app/api/dashboard/dispositions/route.ts`) stamps every write
    // `decidedBy: "line"` unconditionally, and this component's optimistic
    // overlay renders `source: "line"` for anything it holds regardless of
    // how it got there — see the module doc's "MULTI-SELECT" section.
    expect(fetchMock).toHaveBeenCalled();
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    for (const edit of body.edits)
      expect(edit.decidedBy ?? "line").toBe("line");
  });

  it("clears the selection as soon as the bulk change is applied, before the write even lands", () => {
    vi.useFakeTimers();
    stubFetch(true);
    render(<TransactionLedger rows={threeRows} ownership={TOKEN_OWNERSHIP} />);
    selectRows("a", "b");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    expect(screen.getByText(/2 selected/i)).toBeTruthy();
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));

    // Same rule as a single-row edit closing its control on Save: the
    // selection bar is replaced by the undo bar AT ONCE, well before the
    // deferred write is ever sent (nothing has been advanced yet).
    expect(screen.queryByText(/2 selected/i)).toBeNull();
    expect(screen.getByTestId("ledger-undo")).toBeTruthy();
  });

  it("says how many payments changed, and never claims a completed save", () => {
    vi.useFakeTimers();
    stubFetch(true);
    render(<TransactionLedger rows={threeRows} ownership={TOKEN_OWNERSHIP} />);
    selectRows("a", "b");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));

    // ⛔ IT MUST NOT SAY "SAVED" — same rule Task 11 pinned for a single row.
    // Nothing has been written yet: the write is what the undo window defers.
    const bar = screen.getByTestId("ledger-undo");
    expect(bar.textContent).toContain("Changed 2 payments.");
    expect(bar.textContent).not.toMatch(/saved/i);
  });

  it("writes NOTHING for a bulk change when the subbie undoes inside the window", async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(true);
    render(<TransactionLedger rows={threeRows} ownership={TOKEN_OWNERSHIP} />);
    selectRows("a", "b");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));

    await act(async () => {
      vi.advanceTimersByTime(60_000);
    });
    expect(fetchMock).not.toHaveBeenCalled();
    // Every row is back to what the server said.
    expect(screen.getAllByText("We suggested this")).toHaveLength(3);
  });

  it("reverts a bulk change and says so when the deferred write fails, exactly like a single row", async () => {
    vi.useFakeTimers();
    stubFetch(false);
    render(<TransactionLedger rows={threeRows} ownership={TOKEN_OWNERSHIP} />);
    selectRows("a", "b");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));

    // The optimistic change is visible at once...
    expect(screen.getAllByText("Phone & internet")).toHaveLength(2);
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    // ...and reverted once the deferred write actually fails, with the same
    // error text the single-row path uses.
    expect(screen.getByTestId("ledger-save-error").textContent).toMatch(
      /couldn't save/i,
    );
    expect(screen.queryByText("Phone & internet")).toBeNull();
    expect(screen.getAllByText("We suggested this")).toHaveLength(3);
  });

  /**
   * C2, carried from earlier tasks' reviews and not in the brief's literal
   * test list: select-all must filter a row the case has decided as a whole,
   * because the route 409s the WHOLE batch if it contains one. There is no
   * checkbox for such a row at all, so it can never be swept in — filtering at
   * selection time rather than re-checking at submit time.
   */
  it("SELECT ALL skips a row the case decided as a whole", async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(true);
    render(
      <TransactionLedger
        rows={[
          row({ lineKey: "a" }),
          row({ lineKey: "b", notEditableReason: "decided_as_a_whole" }),
          row({ lineKey: "c" }),
        ]}
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    // Nothing to sweep the non-editable row WITH: it never gets a checkbox.
    expect(screen.queryByTestId("ledger-select-b")).toBeNull();

    fireEvent.click(screen.getByTestId("ledger-select-all"));
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(
      body.edits.map((e: { lineKey: string }) => e.lineKey).sort(),
    ).toEqual(["a", "c"]);
  });

  /**
   * The pending-edit interaction this task's brief asks to be decided
   * deliberately: a single-row edit still waiting out its undo window must
   * not be silently dropped by a bulk action that fires before the window
   * closes. It is flushed — sent in its own request — immediately, while the
   * bulk write itself still waits out its OWN, freshly-started undo window
   * rather than sending straight away.
   */
  it("flushes an outstanding single-row edit before starting the bulk batch's own undo window", async () => {
    vi.useFakeTimers();
    const fetchMock = stubFetch(true);
    render(<TransactionLedger rows={threeRows} ownership={TOKEN_OWNERSHIP} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Change this" })[1]);
    fireEvent.change(screen.getByLabelText("What was this payment for?"), {
      target: { value: "other" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    // Still inside its own undo window: nothing sent yet.
    expect(fetchMock).not.toHaveBeenCalled();

    selectRows("a", "c");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));

    // Starting the bulk batch flushes "b" IMMEDIATELY (its window is
    // cancelled), before the bulk batch's own window has even started
    // counting down.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).edits).toEqual([
      expect.objectContaining({ lineKey: "b" }),
    ]);

    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(
      JSON.parse(fetchMock.mock.calls[1][1].body)
        .edits.map((e: { lineKey: string }) => e.lineKey)
        .sort(),
    ).toEqual(["a", "c"]);
  });

  /**
   * M2 (fix round 1): the bulk rollback used to be a captured Map SNAPSHOT
   * restored whole on failure, which could resurrect an edit a DIFFERENT,
   * concurrently-failing `flush` had already correctly removed. This
   * reproduces exactly that interleaving — a flushed single-row write fails
   * FIRST, then a bulk write covering different rows fails too — with a
   * hand-resolved fetch stub so the ordering is guaranteed rather than
   * hoped-for, and asserts the overlay ends up containing NEITHER edit.
   */
  it("a flushed single-row failure and a failing bulk write revert only their own rows", async () => {
    vi.useFakeTimers();
    const { fetchMock, resolveNext } = controllableFetch();
    render(<TransactionLedger rows={threeRows} ownership={TOKEN_OWNERSHIP} />);

    fireEvent.click(screen.getAllByRole("button", { name: "Change this" })[1]);
    fireEvent.change(screen.getByLabelText("What was this payment for?"), {
      target: { value: "other" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // Bulk-set "a" and "c" before b's window closes: this flushes "b"
    // immediately (cancelling its window) and starts a NEW window for the
    // bulk batch — "b"'s request is already in flight at this point.
    selectRows("a", "c");
    fireEvent.click(screen.getByRole("button", { name: /set all/i }));
    fireEvent.click(screen.getByRole("option", { name: "Phone & internet" }));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Resolve "b"'s request as a failure and let its revert land FIRST —
    // well before the bulk batch has sent anything at all.
    await act(async () => {
      resolveNext(false);
    });

    // Now let the bulk batch's own window close and its write fail too.
    await act(async () => {
      vi.advanceTimersByTime(6000);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveNext(false);
    });

    // A snapshot-restore bug would have this bulk failure's rollback
    // resurrect "b"'s edit, which its OWN flush had already correctly
    // removed a moment earlier. Neither survives: every row reads its
    // original "We suggested this" provenance, and none reads "You changed
    // this".
    expect(screen.getAllByText("We suggested this")).toHaveLength(3);
    expect(screen.queryByText("You changed this")).toBeNull();
  });
});
