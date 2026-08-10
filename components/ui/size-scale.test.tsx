// @vitest-environment jsdom

/**
 * The customer flow needs larger controls than base-nova's dense h-8 default. Before
 * this variant existed, every call site patched it with className="h-11 w-full", which
 * grew the box while padding, font size and icon size stayed at their h-8 values — the
 * stretched look this variant exists to fix.
 *
 * These assert the `data-size` contract, not Tailwind class strings: the classes are
 * keyed off the attribute, so the attribute is the API.
 */

import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import "../../test/dom-stubs";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

afterEach(cleanup);

describe("the lg size scale", () => {
  it("defaults Input to the dense size", () => {
    render(<Input aria-label="dense" />);
    expect(screen.getByLabelText("dense").getAttribute("data-size")).toBe(
      "default",
    );
  });

  it("marks a large Input", () => {
    render(<Input size="lg" aria-label="large" />);
    expect(screen.getByLabelText("large").getAttribute("data-size")).toBe("lg");
  });

  it("marks a large Textarea", () => {
    render(<Textarea size="lg" aria-label="large area" />);
    expect(screen.getByLabelText("large area").getAttribute("data-size")).toBe(
      "lg",
    );
  });

  it("marks a large SelectTrigger", () => {
    render(
      <Select>
        <SelectTrigger size="lg" aria-label="large select">
          <SelectValue placeholder="Pick one" />
        </SelectTrigger>
      </Select>,
    );
    expect(
      screen.getByLabelText("large select").getAttribute("data-size"),
    ).toBe("lg");
  });
});
