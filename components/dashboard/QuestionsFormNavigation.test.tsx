// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import {
  ConfirmAnswersAction,
  ConfirmAnswersButton,
  QuestionsFormNavigation,
} from "./QuestionsFormNavigation";

afterEach(cleanup);

it.each([0, 1])(
  "shows loading on both confirm buttons until navigation completes (button %i)",
  async (index) => {
    let finish!: () => void;
    const loading = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const confirm = vi.fn(() => loading);
    render(
      <QuestionsFormNavigation>
        <ConfirmAnswersAction onConfirm={confirm} />
        <ConfirmAnswersButton onConfirm={confirm} />
        <ConfirmAnswersButton />
      </QuestionsFormNavigation>,
    );
    const buttons = screen.getAllByRole("button", { name: "Confirm answers" });
    fireEvent.click(buttons[index]);
    for (const button of buttons) {
      expect(button.getAttribute("aria-busy")).toBe("true");
      expect(button.hasAttribute("disabled")).toBe(true);
      expect(button.querySelector('[data-slot="spinner"]')).not.toBeNull();
    }
    fireEvent.click(buttons[1 - index]);
    expect(confirm).toHaveBeenCalledOnce();
    await act(async () => {
      finish();
      await loading;
    });
    for (const button of buttons) {
      expect(button.getAttribute("aria-busy")).toBe("false");
      expect(button.hasAttribute("disabled")).toBe(false);
      expect(button.querySelector('[data-slot="spinner"]')).toBeNull();
    }
  },
);
