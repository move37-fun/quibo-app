// @vitest-environment jsdom

/**
 * The single live region for a failed submit.
 *
 * What it replaces: one `role="alert"` per field, which on the prepare-to-post form
 * meant roughly nineteen assertive announcements inserted at once. A screen reader
 * either interrupts itself over that repeatedly or drops most of it.
 *
 * Note on timing: react-hook-form 7.80 defers `setFocus` into a `setTimeout`, so every
 * focus assertion here has to wait. A synchronous check reads `document.body` and looks
 * identical to a broken ref.
 */

import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { type FieldErrors, type Resolver, useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { FormErrorSummary } from "@/components/forms/FormErrorSummary";
import { TextField } from "@/components/forms/TextField";
import { Form } from "@/components/ui/form";

type Values = { a: string; b: string; c: string };

/**
 * Two fields share a message so the grouping is exercised; the third differs. Typed as
 * `Resolver<Values>` rather than inline — an inline arrow infers the loose `FieldValues`
 * and will not satisfy `useForm<Values>`.
 */
const resolver: Resolver<Values> = (values) => {
  // Built by assignment rather than by spreading conditionals: the spread form widens
  // each key and trips FieldErrors' index signature.
  const errors: FieldErrors<Values> = {};
  if (!values.a) errors.a = { type: "required", message: "Answer this." };
  if (!values.b) errors.b = { type: "required", message: "Answer this." };
  if (!values.c) errors.c = { type: "required", message: "Enter your name." };
  // ResolverResult is a discriminated union: a failed resolve carries errors and NO
  // values, a successful one carries values and NO errors. Returning both at once
  // fails to match either arm.
  return Object.keys(errors).length > 0
    ? { values: {}, errors }
    : { values, errors: {} };
};

function Harness() {
  const form = useForm<Values>({
    // The summary owns focus; RHF's default would race it.
    shouldFocusError: false,
    defaultValues: { a: "", b: "", c: "" },
    resolver,
  });
  return (
    <Form {...form}>
      <form onSubmit={form.handleSubmit(() => {})}>
        <FormErrorSummary />
        <TextField control={form.control} name="a" label="A" />
        <TextField control={form.control} name="b" label="B" />
        <TextField control={form.control} name="c" label="C" />
        <button type="submit">Send</button>
      </form>
    </Form>
  );
}

const submit = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Send" }));
  return await screen.findByRole("alert");
};

afterEach(cleanup);

describe("FormErrorSummary", () => {
  it("shows nothing before a submit is attempted", () => {
    render(<Harness />);
    expect(screen.queryByRole("alert")).toBe(null);
  });

  it("is the only live region on the form", async () => {
    // The whole point: three failing fields, one announcement.
    render(<Harness />);
    await submit();
    expect(screen.getAllByRole("alert").length).toBe(1);
  });

  it("groups identical messages and counts them", async () => {
    // Eleven separate "Please answer Yes or No." rows would be a list nobody can
    // navigate, which is the real shape of a blank TR2 submit.
    render(<Harness />);
    const summary = await submit();
    expect(summary.textContent).toContain("Answer this. (2)");
    expect(summary.textContent).toContain("Enter your name.");
    // Two groups, not three errors.
    expect(summary.querySelectorAll("li").length).toBe(2);
  });

  it("says how many answers need attention", async () => {
    render(<Harness />);
    const summary = await submit();
    expect(summary.textContent).toMatch(/3 answers need/);
  });

  it("takes focus, so the customer is told the submit failed", async () => {
    render(<Harness />);
    const summary = await submit();
    await waitFor(() => {
      expect(document.activeElement).toBe(summary);
    });
  });

  it("sends focus to the first field behind a grouped message", async () => {
    render(<Harness />);
    await submit();
    fireEvent.click(screen.getByRole("button", { name: /Answer this\./ }));

    const label = screen.getByText("A", { selector: "label" });
    await waitFor(() => {
      expect((document.activeElement as HTMLElement)?.id).toBe(
        label.getAttribute("for"),
      );
    });
  });

  it("re-announces a second failed submit, not just the first", async () => {
    // submitCount, not isSubmitted: isSubmitted stays true after the first attempt, so
    // a customer who fixes one answer and resubmits would get silence.
    render(<Harness />);
    const summary = await submit();
    (document.activeElement as HTMLElement)?.blur();
    expect(document.activeElement).not.toBe(summary);

    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getByRole("alert"));
    });
  });
});
