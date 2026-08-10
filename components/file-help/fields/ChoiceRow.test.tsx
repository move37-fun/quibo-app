// @vitest-environment jsdom

/**
 * The react-hook-form binding for a segmented question row. The assertion that carries
 * the weight is that an UNANSWERED field selects nothing — see the constraint in
 * PrepareReturnForm about pre-selected answers on a signed return.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../../test/dom-stubs";
import {
  CHOICE_UNANSWERED,
  ChoiceRow,
} from "@/components/file-help/fields/ChoiceRow";
import { Form } from "@/components/ui/form";

const QUESTION = "Did this business cease before 6 April 2026?";

function Harness({ onValues }: { onValues?: (v: string) => void }) {
  const form = useForm<{ ceased: string }>({
    defaultValues: { ceased: CHOICE_UNANSWERED },
  });
  const value = form.watch("ceased");
  onValues?.(value);
  return (
    <Form {...form}>
      <ChoiceRow control={form.control} name="ceased" question={QUESTION} />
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
    const names = screen
      .getAllByRole("radio")
      .map((r) => r.textContent?.trim());
    expect(names).toEqual(["No", "Yes"]);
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
});
