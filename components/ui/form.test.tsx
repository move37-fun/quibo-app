// @vitest-environment jsdom

/**
 * FormControl is what wires a control to its label, description and error text. It was
 * built on Radix's Slot; this asserts the wiring survives the move to Base UI's
 * useRender, because a broken aria-describedby is invisible on screen.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";

function Harness({ error }: { error?: string }) {
  const form = useForm<{ nickname: string }>({
    defaultValues: { nickname: "" },
    // Seed the error directly rather than driving a submit — the assertion is about
    // wiring, not about validation.
    errors: error
      ? { nickname: { type: "manual", message: error } }
      : undefined,
  });
  return (
    <Form {...form}>
      <FormField
        control={form.control}
        name="nickname"
        render={({ field }) => (
          <FormItem>
            <FormLabel>Nickname</FormLabel>
            <FormControl>
              <Input {...field} />
            </FormControl>
            <FormDescription>What your mates call you.</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </Form>
  );
}

afterEach(cleanup);

describe("FormControl", () => {
  it("gives the control the id its label points at", () => {
    render(<Harness />);
    const input = screen.getByLabelText("Nickname");
    expect(input.id).toBeTruthy();
    expect(screen.getByText("Nickname").getAttribute("for")).toBe(input.id);
  });

  it("describes the control by its description when valid", () => {
    render(<Harness />);
    const input = screen.getByLabelText("Nickname");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    expect(describedBy).toBe(screen.getByText("What your mates call you.").id);
  });

  it("adds the message to aria-describedby and flags invalid when errored", () => {
    render(<Harness error="Tell us your nickname." />);
    const input = screen.getByLabelText("Nickname");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    const describedBy = input.getAttribute("aria-describedby") ?? "";
    expect(describedBy).toContain(
      screen.getByText("What your mates call you.").id,
    );
    expect(describedBy).toContain(
      screen.getByText("Tell us your nickname.").id,
    );
  });
});
