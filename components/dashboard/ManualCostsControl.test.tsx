// @vitest-environment jsdom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type ManualCostItem,
  validateManualCostAnswer,
} from "@/lib/expense-form/manual-costs";
import type { AnswerDraft } from "@/lib/live-questions/types";
import { chooseSelectOption } from "@/test/select-option";
import { ManualCostsControl } from "./ManualCostsControl";

const RADIO: ManualCostItem = {
  id: "8144c76d-b41b-4494-8142-61891d95ef3f",
  label: "Site radio",
  group: "tools_and_equipment",
  category: "tools_and_equipment",
  month: "2025-09",
  workPence: 4_500,
};

const VAN_COSTS: readonly ManualCostItem[] = [
  {
    ...RADIO,
    id: "8144c76d-b41b-4494-8142-61891d95ef40",
    label: "Van fuel",
    group: "van",
    category: "motor_and_fuel",
  },
  {
    ...RADIO,
    id: "8144c76d-b41b-4494-8142-61891d95ef41",
    label: "Van insurance",
    group: "van",
    category: "motor_and_fuel",
  },
];

const props = {
  items: [] as readonly ManualCostItem[],
  taxYear: "2025/26",
  manualVanEligible: false,
  onSave: vi.fn(async () => true),
  onSaved: vi.fn(),
  onJumpToManualCost: vi.fn(),
};

async function select(label: string, option: string) {
  chooseSelectOption(screen.getByRole("combobox", { name: label }), option);
}

afterEach(cleanup);

describe("ManualCostsControl", () => {
  it("explains the icon-only delete action on focus while keeping a specific accessible name", async () => {
    render(<ManualCostsControl {...props} items={[RADIO]} />);
    const deleteButton = screen.getByRole("button", {
      name: "Delete Site radio",
    });
    expect(deleteButton.textContent).toBe("");
    deleteButton.focus();
    expect(await screen.findByText("Delete")).toBeTruthy();
  });

  it("does not restore a deleted cost from an older server refresh", async () => {
    const onSave = vi.fn(async () => true);
    const view = render(
      <ManualCostsControl {...props} items={[RADIO]} onSave={onSave} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Delete Site radio" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Site radio" })).toBeNull(),
    );
    view.rerender(<ManualCostsControl {...props} items={[]} onSave={onSave} />);
    view.rerender(
      <ManualCostsControl {...props} items={[RADIO]} onSave={onSave} />,
    );
    expect(screen.queryByRole("button", { name: "Site radio" })).toBeNull();
    expect(onSave).toHaveBeenCalledExactlyOnceWith({
      questionId: "additional_expenses",
      kind: "additional_expenses",
      items: [],
    });
  });

  it("removes every stale van item in one valid save when the vehicle method changes", async () => {
    const onSave = vi.fn(async (answer: AnswerDraft) =>
      validateManualCostAnswer(answer, "2025/26", [], []),
    );
    render(
      <ManualCostsControl
        {...props}
        items={[RADIO, ...VAN_COSTS]}
        onSave={onSave}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Add cost" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(
      screen
        .getByRole("button", { name: "Delete Site radio" })
        .hasAttribute("disabled"),
    ).toBe(true);
    await userEvent.click(
      screen.getByRole("button", { name: "Remove all added van costs" }),
    );
    expect(onSave).toHaveBeenCalledExactlyOnceWith({
      questionId: "additional_expenses",
      kind: "additional_expenses",
      items: [RADIO],
    });
    expect(screen.queryByText("Van fuel")).toBeNull();
    expect(screen.queryByText("Van insurance")).toBeNull();
    expect(screen.getByText("Site radio")).toBeTruthy();
  });

  it("adds the HTML's four-field cost as one saved answer", async () => {
    const onSave = vi.fn(async () => true);
    render(<ManualCostsControl {...props} onSave={onSave} />);
    await userEvent.type(
      screen.getByRole("textbox", { name: "What was it?" }),
      "Public liability insurance",
    );
    await select("Which group?", "Professional fees");
    await select("When?", "September 2025");
    await userEvent.type(
      screen.getByRole("spinbutton", { name: "How much?" }),
      "120.00",
    );
    await userEvent.click(screen.getByRole("button", { name: "Add cost" }));
    expect(onSave).toHaveBeenCalledWith({
      questionId: "additional_expenses",
      kind: "additional_expenses",
      items: [
        expect.objectContaining({
          id: expect.any(String),
          label: "Public liability insurance",
          group: "professional_fees",
          category: "professional_fees",
          month: "2025-09",
          workPence: 12_000,
        }),
      ],
    });
  });

  it("enables Add cost only for a complete cost within the amount limits", async () => {
    const onSave = vi.fn(async () => true);
    render(<ManualCostsControl {...props} onSave={onSave} />);
    const button = screen.getByRole("button", { name: "Add cost" });
    const name = screen.getByRole("textbox", { name: "What was it?" });
    const amount = screen.getByRole("spinbutton", { name: "How much?" });

    expect(button.hasAttribute("disabled")).toBe(true);
    await userEvent.type(name, "Site radio");
    expect(button.hasAttribute("disabled")).toBe(true);
    await userEvent.type(amount, "0");
    expect(button.hasAttribute("disabled")).toBe(true);
    await userEvent.clear(amount);
    await userEvent.type(amount, "1000000.01");
    expect(button.hasAttribute("disabled")).toBe(true);
    await userEvent.clear(amount);
    await userEvent.type(amount, "45.00");
    expect(button.hasAttribute("disabled")).toBe(false);

    await userEvent.click(button);
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1));
    expect(button.hasAttribute("disabled")).toBe(true);
  });

  it("keeps saved order under plain headings while moving and deleting costs", async () => {
    const onSave = vi.fn(async () => true);
    const ladder: ManualCostItem = {
      ...RADIO,
      id: "f74d603e-738c-4d7b-8151-4bcf2e6d9cb5",
      label: "Ladder",
      month: "2026-02",
      workPence: 12_000,
    };
    render(
      <ManualCostsControl {...props} items={[RADIO, ladder]} onSave={onSave} />,
    );
    const table = screen.getByRole("table");
    const rows = within(table).getAllByRole("row").slice(1);
    expect(within(rows[0]).getByText("Site radio")).toBeTruthy();
    expect(within(rows[1]).getByText("Ladder")).toBeTruthy();
    expect(table.querySelector("[aria-sort]")).toBeNull();
    for (const heading of [
      "What you added",
      "Which group",
      "When",
      "How much",
    ]) {
      expect(
        within(table).getByRole("columnheader", { name: heading }),
      ).toBeTruthy();
      expect(within(table).queryByRole("button", { name: heading })).toBeNull();
    }
    expect(screen.getByText("2 costs · £165.00")).toBeTruthy();
    await select("Which group Site radio belongs to", "Other work costs");
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({
            id: RADIO.id,
            group: "other",
            category: "other",
          }),
          ladder,
        ],
      }),
    );
    expect(within(table).getAllByRole("row").slice(1)[0].textContent).toContain(
      "Site radio",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "Delete Ladder" }),
    );
    expect(onSave).toHaveBeenLastCalledWith(
      expect.objectContaining({
        items: [expect.objectContaining({ id: RADIO.id })],
      }),
    );
    expect(screen.getByText("1 cost · £45.00")).toBeTruthy();
  });

  it("keeps attempted values and blocks another write while a save is pending", async () => {
    let finish: (value: boolean) => void = () => {};
    const onSave = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          finish = resolve;
        }),
    );
    render(<ManualCostsControl {...props} items={[RADIO]} onSave={onSave} />);
    await userEvent.type(
      screen.getByRole("textbox", { name: "What was it?" }),
      "Ladder",
    );
    await userEvent.type(
      screen.getByRole("spinbutton", { name: "How much?" }),
      "0",
    );
    expect(
      screen.getByRole("button", { name: "Add cost" }).hasAttribute("disabled"),
    ).toBe(true);
    expect(onSave).not.toHaveBeenCalled();
    await userEvent.clear(
      screen.getByRole("spinbutton", { name: "How much?" }),
    );
    await userEvent.type(
      screen.getByRole("spinbutton", { name: "How much?" }),
      "12.00",
    );
    await userEvent.click(screen.getByRole("button", { name: "Add cost" }));
    expect(
      screen
        .getByRole("button", { name: "Delete Site radio" })
        .hasAttribute("disabled"),
    ).toBe(true);
    finish(false);
    expect(await screen.findByRole("alert")).toHaveProperty(
      "textContent",
      expect.stringMatching(/couldn't save/i),
    );
    expect(
      (
        screen.getByRole("textbox", {
          name: "What was it?",
        }) as HTMLInputElement
      ).value,
    ).toBe("Ladder");
  });
});
