// @vitest-environment jsdom

/**
 * The react-hook-form binding for a segmented question row. The assertion that carries
 * the weight is that an UNANSWERED field selects nothing — see the constraint in
 * PrepareReturnForm about pre-selected answers on a signed return.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import {
  CHOICE_UNANSWERED,
  ChoiceRow,
} from "@/components/file-help/fields/ChoiceRow";
import { Form } from "@/components/ui/form";

const QUESTION = "Did this business cease before 6 April 2026?";

function Harness({
  onValues,
  hint,
}: {
  onValues?: (v: string) => void;
  hint?: string | null;
}) {
  const form = useForm<{ ceased: string }>({
    defaultValues: { ceased: CHOICE_UNANSWERED },
  });
  const value = form.watch("ceased");
  onValues?.(value);
  return (
    <Form {...form}>
      <ChoiceRow
        control={form.control}
        name="ceased"
        question={QUESTION}
        hint={hint}
      />
    </Form>
  );
}

afterEach(cleanup);

describe("ChoiceRow", () => {
  it("asks the question as the group's accessible name", () => {
    render(<Harness />);
    expect(screen.getByRole("radiogroup", { name: QUESTION })).toBeTruthy();
  });

  it("selects nothing while the field is unanswered", () => {
    render(<Harness />);
    const checked = screen
      .getAllByRole("radio")
      .filter((r) => r.getAttribute("aria-checked") === "true");
    expect(checked).toEqual([]);
  });

  it("offers No before Yes, matching the printed form", () => {
    render(<Harness />);
    expect(screen.getAllByRole("radio")).toEqual([
      screen.getByRole("radio", { name: "No" }),
      screen.getByRole("radio", { name: "Yes" }),
    ]);
  });

  it("can be focused by react-hook-form, so a failed submit can reach it", async () => {
    // Without a forwarded ref, RHF's setFocus/shouldFocusError silently does nothing on
    // this control — and an unanswered tax question is exactly what a failed submit
    // needs to take the customer to.
    //
    // `waitFor` is required, not defensive: react-hook-form 7.80 defers setFocus into a
    // setTimeout (`e.focus && setTimeout(() => { e.focus() })` in its bundle), so a
    // synchronous assertion here reads document.body every time and looks exactly like
    // a missing ref.
    let focusIt: (() => void) | undefined;
    function FocusHarness() {
      const form = useForm<{ ceased: string }>({
        defaultValues: { ceased: CHOICE_UNANSWERED },
      });
      focusIt = () => form.setFocus("ceased");
      return (
        <Form {...form}>
          <ChoiceRow control={form.control} name="ceased" question={QUESTION} />
        </Form>
      );
    }
    render(<FocusHarness />);
    focusIt?.();

    const group = screen.getByRole("radiogroup", { name: QUESTION });
    await waitFor(() => {
      expect(group.contains(document.activeElement)).toBe(true);
    });
    // Focus lands on a radio, not the group: the group is a <div role="radiogroup">
    // with no tabIndex, and arrow-key navigation only works from an item.
    expect(document.activeElement?.getAttribute("role")).toBe("radio");
  });

  it("writes the chosen answer into the form", () => {
    let latest = "";
    render(
      <Harness
        onValues={(v) => {
          latest = v;
        }}
      />,
    );
    fireEvent.click(screen.getByRole("radio", { name: "Yes" }));
    expect(latest).toBe("yes");
  });

  it("renders no hint when it isn't given one", () => {
    const { container } = render(<Harness />);
    expect(container.querySelector('[data-slot="choice-hint"]')).toBeNull();
  });

  it("shows a hint UNDER the question, without changing what is asked", () => {
    const hint = "Yes only if you are formally in business with someone.";
    const { container } = render(<Harness hint={hint} />);

    expect(
      container.querySelector('[data-slot="choice-hint"]')?.textContent,
    ).toBe(hint);
    // The heading is HMRC's printed wording and must survive intact — the subbie is
    // matching it against the form in their hand, and paraphrasing a tax question
    // changes what is being asked.
    expect(screen.getByText(QUESTION)).toBeTruthy();
    // And the hint must NOT join the group's accessible name, or a screen reader
    // reads a paragraph before every answer.
    expect(
      screen
        .getByRole("radiogroup", { name: QUESTION })
        .getAttribute("aria-label"),
    ).toBe(QUESTION);
  });
});
