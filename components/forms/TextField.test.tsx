// @vitest-environment jsdom

/**
 * The label assertion is the one that carries weight. Every field on the prepare-return
 * form used to be placeholder-only with an `aria-label`, which reads fine to a screen
 * reader and disappears the moment the customer starts typing — so `getByLabelText`
 * would have passed against the old markup too. These assert a real <label> element
 * wired to the input by `for`/`id`, which is what actually changed.
 */

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { TextField } from "@/components/forms/TextField";
import { Form } from "@/components/ui/form";

function Harness({
  onValues,
  ...props
}: {
  onValues?: (v: string) => void;
  description?: string;
  placeholder?: string;
  inputMode?: "numeric";
}) {
  const form = useForm<{ postcode: string }>({
    defaultValues: { postcode: "" },
  });
  onValues?.(form.watch("postcode"));
  return (
    <Form {...form}>
      <TextField
        control={form.control}
        name="postcode"
        label="Postcode"
        {...props}
      />
    </Form>
  );
}

/** The <label> element itself, and the input its `for` points at. */
function labelled(text: string) {
  const label = screen.getByText(text, { selector: "label" });
  const input = document.getElementById(label.getAttribute("for") ?? "");
  return { label, input };
}

afterEach(cleanup);

describe("TextField", () => {
  it("renders a real <label> wired to the input", () => {
    render(<Harness />);
    const { input } = labelled("Postcode");
    expect(input?.tagName).toBe("INPUT");
  });

  it("uses the stock Input, with no size axis of its own", () => {
    // This asserted `data-size="lg"` until 1 Sep 2026, when Input went back to the
    // registry's single height. The assertion is kept rather than deleted because
    // re-introducing a size prop is precisely the change that made `lg` mean 36px
    // on a Button and 44px on an Input.
    render(<Harness />);
    expect(labelled("Postcode").input?.getAttribute("data-size")).toBeNull();
  });

  it("writes what is typed into the form", () => {
    let latest = "";
    render(
      <Harness
        onValues={(v) => {
          latest = v;
        }}
      />,
    );
    fireEvent.change(labelled("Postcode").input as HTMLInputElement, {
      target: { value: "NE1 4ST" },
    });
    expect(latest).toBe("NE1 4ST");
  });

  it("passes a caller's own input props through", () => {
    render(<Harness placeholder="e.g. NE1 4ST" inputMode="numeric" />);
    const input = labelled("Postcode").input as HTMLInputElement;
    expect(input.getAttribute("placeholder")).toBe("e.g. NE1 4ST");
    expect(input.getAttribute("inputmode")).toBe("numeric");
  });

  it("renders a description only when given one", () => {
    const { unmount } = render(<Harness />);
    expect(
      screen.queryByText("If you work from home, use your home postcode."),
    ).toBe(null);
    unmount();
    render(
      <Harness description="If you work from home, use your home postcode." />,
    );
    expect(
      screen.getByText("If you work from home, use your home postcode."),
    ).toBeTruthy();
  });
});
