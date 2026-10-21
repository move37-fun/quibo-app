// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import type { CaseOwnership } from "@/lib/upload/case-ownership";
import { PaymentInclusion } from "./PaymentInclusion";
import { StatementOpenerProvider } from "./StatementOpener";

const refresh = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  refresh.mockClear();
});

const TOKEN_OWNERSHIP: CaseOwnership = { kind: "token", token: "tok-good" };

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  lineKey: "k1",
  merchantKey: "screwfix",
  date: "2025-04-12",
  description: "SCREWFIX 402",
  amountPence: 4820,
  category: "materials",
  workUsePercent: 100,
  groupWorkUsePercent: 100,
  source: "bulk",
  sourceFileIndex: 0,
  notEditableReason: null,
  ...over,
});

const stubFetch = (ok: boolean) => {
  const fetchMock = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ ok }), { status: ok ? 200 : 500 }),
    );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("PaymentInclusion", () => {
  it("updates the whole row before a selected-line save resolves", () => {
    const onSelectionChange = vi.fn(() => new Promise<boolean>(() => {}));
    render(
      <PaymentInclusion
        rows={[row({ category: null, workUsePercent: 0 })]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
        claimConfirmed={false}
        selectedLineKeys={new Set()}
        onSelectionChange={onSelectionChange}
      />,
    );

    const checkbox = screen.getByLabelText(/Count SCREWFIX 402/);
    const name = screen.getByText("SCREWFIX 402").parentElement;
    expect(name?.className).toContain("line-through");
    fireEvent.click(checkbox);
    expect(checkbox.getAttribute("aria-checked")).toBe("true");
    expect(name?.className).not.toContain("line-through");
    expect(
      screen.getAllByRole("cell")[3].firstElementChild?.className,
    ).not.toContain("opacity-60");
    expect(screen.getByText("£0.00 counted")).toBeTruthy();
  });

  it("mutes a checked payment immediately when unticked", () => {
    render(
      <PaymentInclusion
        rows={[row()]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
        selectedLineKeys={new Set(["k1"])}
        onSelectionChange={() => new Promise<boolean>(() => {})}
      />,
    );

    const checkbox = screen.getByLabelText(/Count SCREWFIX 402/);
    fireEvent.click(checkbox);
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByText("SCREWFIX 402").parentElement?.className).toContain(
      "line-through",
    );
    expect(
      screen.getAllByRole("cell")[3].firstElementChild?.className,
    ).toContain("opacity-60");
  });
  it("places a mixed select-all checkbox in the table header", async () => {
    const onSelectionChange = vi.fn(async () => true);
    render(
      <PaymentInclusion
        rows={[
          row({ lineKey: "a" }),
          row({ lineKey: "b", description: "Second payment" }),
        ]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
        selectedLineKeys={new Set(["a"])}
        onSelectionChange={onSelectionChange}
      />,
    );
    const header = within(
      screen.getByRole("columnheader", { name: "Select payment" }),
    ).getByRole("checkbox", { name: "Select all payments" });
    expect(header.getAttribute("aria-checked")).toBe("mixed");
    fireEvent.click(header);
    expect(
      screen
        .getByRole("checkbox", { name: /Count Second payment/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen.getByText("Second payment").parentElement?.className,
    ).not.toContain("line-through");
    await vi.waitFor(() =>
      expect(onSelectionChange).toHaveBeenCalledWith(["a", "b"]),
    );
    expect(screen.queryByRole("button", { name: "Tick all" })).toBeNull();
  });
  it("shows counted money within the amount column and updates it when unticked", () => {
    render(
      <PaymentInclusion
        rows={[row({ workUsePercent: 60, groupWorkUsePercent: 60 })]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
        onSave={async () => true}
      />,
    );

    const table = screen.getByRole("table");
    const cells = within(table).getAllByRole("cell");
    expect(within(table).getAllByRole("columnheader")).toHaveLength(5);
    expect(cells).toHaveLength(5);
    expect(within(cells[4]).getByText("£48.20")).toBeTruthy();
    expect(within(cells[4]).getByText("£28.92 counted")).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Count SCREWFIX 402/));
    expect(within(cells[4]).getByText("£0.00 counted")).toBeTruthy();
  });

  it("shows zero counted while the merchant's work answer is still missing", () => {
    render(
      <PaymentInclusion
        rows={[row()]}
        category="materials"
        claimConfirmed={false}
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    expect(
      within(screen.getAllByRole("cell")[4]).getByText("£0.00 counted"),
    ).toBeTruthy();
  });

  it("starts CHECKED from the row's own category — mounting must never itself shrink an accepted claim", () => {
    render(
      <PaymentInclusion
        rows={[row({ category: "materials" })]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    expect(
      screen.getByLabelText(/Count SCREWFIX 402/).getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("starts UNCHECKED for a payment already excluded (category null)", () => {
    render(
      <PaymentInclusion
        rows={[row({ category: null, workUsePercent: 0, source: "line" })]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    expect(
      screen.getByLabelText(/Count SCREWFIX 402/).getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("unticking posts category:null, workUsePercent:0 and refreshes on success", async () => {
    const fetchMock = stubFetch(true);
    render(
      <PaymentInclusion
        rows={[row()]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    fireEvent.click(screen.getByLabelText(/Count SCREWFIX 402/));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/dashboard/dispositions");
    const body = JSON.parse(init.body);
    expect(body.edits).toEqual([
      {
        lineKey: "k1",
        merchantKey: "screwfix",
        category: null,
        workUsePercent: 0,
      },
    ]);
    expect(refresh).toHaveBeenCalledOnce();
  });

  /**
   * ⛔ THE REGRESSION GUARD. A re-tick must restore the GROUP's real share
   * (`groupWorkUsePercent`), never a guessed 100 and never the row's own
   * frozen `workUsePercent` — which, for an already-excluded "line" row, is
   * 0, and would silently zero the payment right back out even though the
   * checkbox shows ticked.
   */
  it("re-ticking an excluded payment restores the GROUP's real share, not the row's own frozen 0", async () => {
    const fetchMock = stubFetch(true);
    render(
      <PaymentInclusion
        rows={[
          row({
            category: null,
            workUsePercent: 0,
            groupWorkUsePercent: 60,
            source: "line",
          }),
        ]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    fireEvent.click(screen.getByLabelText(/Count SCREWFIX 402/));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.edits).toEqual([
      {
        lineKey: "k1",
        merchantKey: "screwfix",
        category: "materials",
        workUsePercent: 60,
      },
    ]);
  });

  it("reverts the checkbox and shows an error when the save fails", async () => {
    const fetchMock = stubFetch(false);
    render(
      <PaymentInclusion
        rows={[row()]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    fireEvent.click(screen.getByLabelText(/Count SCREWFIX 402/));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect((await screen.findByRole("alert")).textContent).toMatch(
      /couldn't save that payment/,
    );
    expect(
      screen.getByLabelText(/Count SCREWFIX 402/).getAttribute("aria-checked"),
    ).toBe("true");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("disables the checkbox for a payment the group answer decides as a whole", () => {
    render(
      <PaymentInclusion
        rows={[row({ notEditableReason: "decided_as_a_whole" })]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    expect(
      screen.getByLabelText(/Count SCREWFIX 402/).hasAttribute("data-disabled"),
    ).toBe(true);
    expect(
      within(
        screen.getByRole("columnheader", { name: "Select payment" }),
      ).queryByRole("checkbox"),
    ).toBeNull();
  });

  it("keeps the same header checkbox disabled while selection saves, then unlocks it", () => {
    const onSave = vi.fn(async () => true);
    const props = {
      rows: [row({ lineKey: "a" }), row({ lineKey: "b" })],
      category: "materials" as const,
      ownership: TOKEN_OWNERSHIP,
      onSave,
    };
    const { rerender } = render(<PaymentInclusion {...props} />);
    const header = within(
      screen.getByRole("columnheader", { name: "Select payment" }),
    ).getByRole("checkbox");
    rerender(<PaymentInclusion {...props} selectionLocked />);
    expect(
      within(
        screen.getByRole("columnheader", { name: "Select payment" }),
      ).getByRole("checkbox"),
    ).toBe(header);
    expect(header.hasAttribute("data-disabled")).toBe(true);
    fireEvent.click(header);
    expect(onSave).not.toHaveBeenCalled();
    rerender(<PaymentInclusion {...props} />);
    expect(
      within(
        screen.getByRole("columnheader", { name: "Select payment" }),
      ).getByRole("checkbox"),
    ).toBe(header);
    expect(header.hasAttribute("data-disabled")).toBe(false);
  });

  it("ticks or unticks every correctable payment in one batched request", async () => {
    const fetchMock = stubFetch(true);
    render(
      <PaymentInclusion
        rows={[row({ lineKey: "a" }), row({ lineKey: "b" })]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Deselect all payments" }),
    );
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.edits).toHaveLength(2);
    expect(
      body.edits.every((e: { category: unknown }) => e.category === null),
    ).toBe(true);
  });

  it("uses the merchant's All personal answer when Untick all clears the group", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const onDeclineMerchant = vi.fn().mockResolvedValue(true);
    render(
      <PaymentInclusion
        rows={[row({ lineKey: "a" }), row({ lineKey: "b" })]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
        onSave={onSave}
        onDeclineMerchant={onDeclineMerchant}
      />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Deselect all payments" }),
    );
    await vi.waitFor(() => expect(onDeclineMerchant).toHaveBeenCalledOnce());
    expect(onSave).not.toHaveBeenCalled();
  });

  it("declines the merchant when the last individual payment is unticked", async () => {
    const onSave = vi.fn().mockResolvedValue(true);
    const onDeclineMerchant = vi.fn().mockResolvedValue(true);
    render(
      <PaymentInclusion
        rows={[row({ lineKey: "a" }), row({ lineKey: "b" })]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
        onSave={onSave}
        onDeclineMerchant={onDeclineMerchant}
      />,
    );
    const payments = screen.getAllByLabelText(
      /Count SCREWFIX 402.*a work payment/,
    );
    fireEvent.click(payments[0]);
    await vi.waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    fireEvent.click(payments[1]);
    await vi.waitFor(() => expect(onDeclineMerchant).toHaveBeenCalledOnce());
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("offers no bulk buttons with only one correctable payment", () => {
    render(
      <PaymentInclusion
        rows={[row()]}
        category="materials"
        ownership={TOKEN_OWNERSHIP}
      />,
    );
    expect(screen.queryByRole("button", { name: "Tick all" })).toBeNull();
  });

  it("offers a Statement button only for a row with a sourceFileIndex, inside a real opener", () => {
    render(
      <StatementOpenerProvider
        ownership={{ kind: "session", leadId: "lead-1" }}
        batchId="batch-1"
      >
        <PaymentInclusion
          rows={[
            row({ lineKey: "a", sourceFileIndex: 0 }),
            row({ lineKey: "b", sourceFileIndex: null }),
          ]}
          category="materials"
          ownership={TOKEN_OWNERSHIP}
        />
      </StatementOpenerProvider>,
    );
    expect(screen.getAllByRole("button", { name: "Statement" })).toHaveLength(
      1,
    );
  });
});
