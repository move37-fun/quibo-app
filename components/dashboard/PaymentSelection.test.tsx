// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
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

    fireEvent.click(screen.getByRole("checkbox", { name: /Work payment2025/ }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({
      edits: [{ category: "motor_and_fuel", workUsePercent: 75 }],
    });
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

  it("keeps the finance cue, bulk controls, and statement opener together", () => {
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
    expect(screen.getByRole("button", { name: "Tick all" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Untick all" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Statement" })).toBeTruthy();
    expect(
      screen
        .getByLabelText(/Count BLACK HORSE FINANCE/)
        .getAttribute("aria-checked"),
    ).toBe("true");
  });
});
