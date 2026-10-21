// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LedgerRow } from "@/lib/dispositions/ledger";
import { PaymentSelection } from "./PaymentSelection";
import { StatementOpenerProvider } from "./StatementOpener";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

afterEach(cleanup);

const fetchMock = vi.fn();
afterEach(() => fetchMock.mockReset());

const row = (over: Partial<LedgerRow> = {}): LedgerRow => ({
  lineKey: "a",
  merchantKey: "merchant",
  date: "2025-08-12",
  description: "Work payment",
  amountPence: 4200,
  category: "materials",
  workUsePercent: 80,
  groupWorkUsePercent: 80,
  source: "line",
  sourceFileIndex: null,
  notEditableReason: null,
  ...over,
});

describe("PaymentSelection private-use guidance", () => {
  it("updates the whole row before a selected-line save resolves", () => {
    const onSelectionChange = vi.fn(() => new Promise<boolean>(() => {}));
    render(
      <PaymentSelection
        rows={[row({ category: null, workUsePercent: 0 })]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        claimConfirmed={false}
        selectedLineKeys={new Set()}
        onSelectionChange={onSelectionChange}
      />,
    );

    const checkbox = screen.getByLabelText(/Count Work payment/);
    const name = screen.getByText("Work payment").closest("div.font-medium");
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
      <PaymentSelection
        rows={[row()]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        selectedLineKeys={new Set(["a"])}
        onSelectionChange={() => new Promise<boolean>(() => {})}
      />,
    );

    const checkbox = screen.getByLabelText(/Count Work payment/);
    fireEvent.click(checkbox);
    expect(checkbox.getAttribute("aria-checked")).toBe("false");
    expect(
      screen.getByText("Work payment").closest("div.font-medium")?.className,
    ).toContain("line-through");
    expect(
      screen.getAllByRole("cell")[3].firstElementChild?.className,
    ).toContain("opacity-60");
  });

  it("lets a new van merchant tick another payment before its first save finishes", async () => {
    let finishFirst: ((saved: boolean) => void) | undefined;
    const onSave = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValue(true);
    const onConfirm = vi.fn(async () => true);
    render(
      <PaymentSelection
        rows={[
          row({ lineKey: "a", category: null, source: "suggested" }),
          row({
            lineKey: "b",
            category: null,
            source: "suggested",
            description: "Second payment",
          }),
        ]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        confirmationAnswered={false}
        onSave={onSave}
        onConfirm={onConfirm}
      />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Count Work payment/ }),
    );
    expect(onSave).toHaveBeenCalledTimes(1);
    const second = screen.getByRole("checkbox", {
      name: /Count Second payment/,
    });
    expect(second.hasAttribute("data-disabled")).toBe(false);
    fireEvent.click(second);
    expect(second.getAttribute("aria-checked")).toBe("true");
    expect(onSave).toHaveBeenCalledTimes(1);
    await act(async () => {
      finishFirst?.(true);
    });
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(2));
    expect(onSave.mock.calls[1][0]).toEqual([
      expect.objectContaining({ lineKey: "b", category: "motor_and_fuel" }),
    ]);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it("keeps the first saved van payment when the queued payment save fails", async () => {
    let finishFirst: ((saved: boolean) => void) | undefined;
    const onSave = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            finishFirst = resolve;
          }),
      )
      .mockResolvedValue(false);
    render(
      <PaymentSelection
        rows={[
          row({ lineKey: "a", category: null, source: "suggested" }),
          row({
            lineKey: "b",
            category: null,
            source: "suggested",
            description: "Second payment",
          }),
        ]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        confirmationAnswered={false}
        onSave={onSave}
        onConfirm={async () => true}
      />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Count Work payment/ }),
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Count Second payment/ }),
    );
    await act(async () => {
      finishFirst?.(true);
    });
    await waitFor(() =>
      expect(screen.getByRole("alert").textContent).toMatch(/couldn't save/),
    );
    expect(
      screen
        .getByRole("checkbox", { name: /Count Work payment/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen
        .getByRole("checkbox", { name: /Count Second payment/ })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });
  it("uses the table header checkbox to select and clear every editable payment", async () => {
    const onSelectionChange = vi.fn(async () => true);
    const rows = [
      row({ lineKey: "a", category: null }),
      row({ lineKey: "b", category: null, description: "Second payment" }),
    ];
    const { rerender } = render(
      <PaymentSelection
        rows={rows}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        selectedLineKeys={new Set(["a"])}
        onSelectionChange={onSelectionChange}
      />,
    );

    const header = within(
      screen.getByRole("columnheader", { name: "Select payment" }),
    ).getByRole("checkbox", { name: "Select all payments" });
    expect(header.getAttribute("aria-checked")).toBe("mixed");
    expect(header.querySelector(".lucide-minus")).toBeTruthy();
    fireEvent.click(header);
    expect(
      screen
        .getByRole("checkbox", { name: /Count Second payment/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(
      screen.getByText("Second payment").closest("div.font-medium")?.className,
    ).not.toContain("line-through");
    await waitFor(() =>
      expect(onSelectionChange).toHaveBeenCalledWith(["a", "b"]),
    );

    rerender(
      <PaymentSelection
        rows={rows}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        selectedLineKeys={new Set(["a", "b"])}
        onSelectionChange={onSelectionChange}
      />,
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: "Deselect all payments" }),
    );
    await waitFor(() => expect(onSelectionChange).toHaveBeenLastCalledWith([]));
    expect(screen.queryByRole("button", { name: "Tick all" })).toBeNull();
  });
  it("uses the one van share for a selected line even if its old line share was 100%", async () => {
    const onSave = vi.fn(async () => true);
    render(
      <PaymentSelection
        rows={[
          row({ category: null, workUsePercent: 100, groupWorkUsePercent: 70 }),
        ]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByLabelText(/Count Work payment/));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith([
        expect.objectContaining({
          category: "motor_and_fuel",
          workUsePercent: 70,
        }),
      ]),
    );
  });
  it("restores the group work share when an excluded van payment is selected", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    vi.stubGlobal("fetch", fetchMock);
    render(
      <PaymentSelection
        rows={[
          row({ category: null, workUsePercent: 0, groupWorkUsePercent: 75 }),
        ]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
      />,
    );

    fireEvent.click(screen.getByLabelText(/Count Work payment/));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      edits: [{ category: "motor_and_fuel", workUsePercent: 75 }],
    });
    expect(screen.getByText("£31.50 counted")).toBeTruthy();
    expect(
      screen.getByText("Work payment").closest("div.font-medium")?.className,
    ).not.toContain("line-through");
  });

  it("confirms an unanswered travel merchant when a payment is ticked", async () => {
    const onConfirm = vi.fn(async () => true);
    const onSave = vi.fn(async () => true);
    render(
      <PaymentSelection
        rows={[
          row({ category: null, source: "suggested" }),
          row({
            lineKey: "b",
            description: "Other stay",
            category: null,
            source: "suggested",
          }),
        ]}
        category="travel_and_subsistence"
        ownership={{ kind: "token", token: "tok" }}
        confirmationAnswered={false}
        onConfirm={onConfirm}
        onSave={onSave}
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Confirm these payments" }),
    ).toBeNull();
    fireEvent.click(screen.getByLabelText(/Count Work payment/));
    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
    expect(onSave).toHaveBeenCalledWith([
      expect.objectContaining({
        lineKey: "a",
        category: "travel_and_subsistence",
      }),
      expect.objectContaining({ lineKey: "b", category: null }),
    ]);
  });

  it("leaves an untouched van merchant unticked without a confirmation button", () => {
    const onConfirm = vi.fn(async () => true);
    render(
      <PaymentSelection
        rows={[row({ category: null, source: "suggested" })]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        confirmationAnswered={false}
        onConfirm={onConfirm}
      />,
    );
    expect(onConfirm).not.toHaveBeenCalled();
    expect(
      screen.queryByText(/payments ticked|Nothing here is ticked/),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: /Confirm these payments|Yes, that is right/,
      }),
    ).toBeNull();
  });

  it("accepts a van merchant automatically when its first payment is ticked", async () => {
    const onConfirm = vi.fn(async () => true);
    const onSave = vi.fn(async () => true);
    render(
      <PaymentSelection
        rows={[
          row({ lineKey: "a", category: null, source: "suggested" }),
          row({ lineKey: "b", category: null, source: "suggested" }),
        ]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        confirmationAnswered={false}
        onConfirm={onConfirm}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getAllByLabelText(/Count Work payment/)[0]);
    await waitFor(() => expect(onConfirm).toHaveBeenCalledOnce());
    expect(onSave).toHaveBeenCalledWith([
      expect.objectContaining({ lineKey: "a", category: "motor_and_fuel" }),
      expect.objectContaining({ lineKey: "b", category: null }),
    ]);
  });

  it("saves a zero claim without another merchant answer when the last van payment is unticked", async () => {
    const onConfirm = vi.fn(async () => true);
    const onSave = vi.fn(async () => true);
    render(
      <PaymentSelection
        rows={[row({ category: "motor_and_fuel" })]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        confirmationAnswered
        onConfirm={onConfirm}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByLabelText(/Count Work payment/));
    await waitFor(() => expect(onSave).toHaveBeenCalledOnce());
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onSave).toHaveBeenCalledWith([
      expect.objectContaining({ lineKey: "a", category: null }),
    ]);
  });

  it("shows counted money within the amount column as the payment tick changes", () => {
    render(
      <PaymentSelection
        rows={[row({ category: null, source: "suggested" })]}
        category="travel_and_subsistence"
        ownership={{ kind: "token", token: "tok" }}
        onSave={async () => true}
      />,
    );

    const table = screen.getByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent?.trim()),
    ).toEqual([
      "Select payment",
      "Date",
      "As printed on your statement",
      "Source",
      "Amount",
    ]);
    const cells = within(table).getAllByRole("cell");
    expect(cells).toHaveLength(5);
    expect(cells[1].textContent).toBe("12 Aug 25");
    expect(within(cells[4]).getByText("£42.00")).toBeTruthy();
    expect(within(cells[4]).getByText("£0.00 counted")).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Count Work payment/));
    expect(within(cells[4]).getByText("£42.00 counted")).toBeTruthy();
  });

  it("does not label a ticked payment as counted before its merchant is confirmed", () => {
    render(
      <PaymentSelection
        rows={[row()]}
        category="motor_and_fuel"
        claimConfirmed={false}
        ownership={{ kind: "token", token: "tok" }}
      />,
    );
    expect(
      within(screen.getAllByRole("cell")[4]).getByText("£0.00 counted"),
    ).toBeTruthy();
  });

  it("restores the merchant work share when a previously excluded van payment is ticked", async () => {
    const onSave = vi.fn(async () => true);
    render(
      <PaymentSelection
        rows={[
          row({ category: null, workUsePercent: 0, groupWorkUsePercent: 80 }),
        ]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
        onSave={onSave}
      />,
    );

    fireEvent.click(screen.getByLabelText(/Count Work payment/));
    expect(
      within(screen.getAllByRole("cell")[4]).getByText("£33.60 counted"),
    ).toBeTruthy();
    expect(onSave).toHaveBeenCalledWith([
      expect.objectContaining({
        category: "motor_and_fuel",
        workUsePercent: 80,
      }),
    ]);
  });

  it("does not call an excluded payment's zero work share 100% private use for the whole list", () => {
    render(
      <PaymentSelection
        rows={[
          row({ lineKey: "excluded", category: null, workUsePercent: 0 }),
          row({ lineKey: "included" }),
        ]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
      />,
    );
    expect(
      screen.getByText(/Private use is taken off work payments/),
    ).toBeTruthy();
    expect(screen.queryByText(/100% private use/)).toBeNull();
  });

  it("does not assign one payment's private-use percentage to other payments", () => {
    render(
      <PaymentSelection
        rows={[
          row({ lineKey: "one", workUsePercent: 80 }),
          row({ lineKey: "two", workUsePercent: 60 }),
        ]}
        category="motor_and_fuel"
        ownership={{ kind: "token", token: "tok" }}
      />,
    );
    expect(
      screen.getByText(/Private use is taken off work payments/),
    ).toBeTruthy();
    expect(screen.queryByText(/Your \d+% private use/)).toBeNull();
  });

  it("does not promise a private-use share on travel payments, which are counted individually", () => {
    render(
      <PaymentSelection
        rows={[row({ workUsePercent: 60, groupWorkUsePercent: 60 })]}
        category="travel_and_subsistence"
        ownership={{ kind: "token", token: "tok" }}
      />,
    );
    expect(screen.queryByText(/Private use is taken off/)).toBeNull();
  });

  it("keeps the finance cue, header selection, and statement opener together", () => {
    render(
      <StatementOpenerProvider
        ownership={{ kind: "token", token: "tok" }}
        batchId="batch"
      >
        <PaymentSelection
          rows={[
            row({
              lineKey: "finance",
              description: "BLACK HORSE FINANCE",
              sourceFileIndex: 0,
            }),
            row({ lineKey: "fuel", description: "Petrol station" }),
          ]}
          category="motor_and_fuel"
          ownership={{ kind: "token", token: "tok" }}
        />
      </StatementOpenerProvider>,
    );

    expect(screen.getByText("Finance")).toBeTruthy();
    expect(
      screen.getByRole("checkbox", { name: "Deselect all payments" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Statement" })).toBeTruthy();
    expect(
      screen
        .getByLabelText(/Count BLACK HORSE FINANCE/)
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});
