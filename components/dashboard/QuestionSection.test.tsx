// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { QuestionSection } from "./QuestionSection";
import {
  FormValidationField,
  QuestionsFormNavigation,
  useFormValidation,
} from "./QuestionsFormNavigation";

afterEach(cleanup);

function ExternalValidation({ reveal }: { reveal?: () => void }) {
  useFormValidation(() => [
    { target: "runner-field", message: "Enter your turnover.", reveal },
  ]);
  return null;
}
it.each([false, true])(
  "reveals a closed field registered by a different component (explicit reveal: %s)",
  async (explicit) => {
    const reveal = vi.fn();
    render(
      <QuestionsFormNavigation formHref="/form">
        <ExternalValidation reveal={explicit ? reveal : undefined} />
        <QuestionSection title="Other questions">
          <FormValidationField id="runner-field">
            <label htmlFor="turnover">Turnover</label>
            <input id="turnover" />
          </FormValidationField>
        </QuestionSection>
        <a href="/form">Continue to Form</a>
      </QuestionsFormNavigation>,
    );
    const trigger = screen.getByRole("button", {
      name: "Toggle Other questions",
    });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(
      screen.getByRole("link", { name: "Continue to Form" }),
    );
    await waitFor(() =>
      expect(trigger.getAttribute("aria-expanded")).toBe("true"),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByLabelText("Turnover")),
    );
    if (explicit) expect(reveal).toHaveBeenCalled();
  },
);
